import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type {
  ProjectCompareEntry,
  ProjectCompareFileResult,
  ProjectCompareListResult,
  ProjectCompareScope,
  ProjectCompareStatus
} from '@shared/types'
import { gitInRepo, repoContext, type RepoContext } from './git-repo'

/**
 * 全项目对比：当前磁盘上的所有文件 ↔ 指定版本的完整提交树。
 *
 * 版本本身是 git 提交（父提交树 + 本轮改动），所以 `ls-tree -r <commit>` 就是该版本时刻
 * 的全项目快照。差异不靠 `git diff` 判断：AI 提交会 `add -f` 把 .gitignore 里的文件也写进
 * 树，而工作区里这些文件可能根本没进索引，`git diff` 会把它们全报成「已删除」。
 * 这里改成「磁盘上到底有没有 + 内容 sha 是否相同」，只有点开某个文件时才去 `git show` 取正文。
 *
 * external 模式（项目没有自己的仓库，版本存在 userData 下的独立仓库）时树里只有 AI 改过的
 * 文件，其余文件没有基准，状态标为 unrecorded 并在结果里声明 baselineComplete=false。
 */

/** 版本提交所在分支（与 core 的 git-versions BRANCH 一致）。 */
const VERSION_BRANCH = 'ai/deep9999'
/** 版本提交的固定标记：只有带它的提交才算软件自己写的。 */
const VERSION_MARKER = '[deep9999]'

/** 一次最多回多少条：几万个文件塞进渲染层会把对话框拖死。 */
const MAX_ENTRIES = 5000

/** 读文件算 sha 的并发数：只影响速度，不累积内存。 */
const HASH_CONCURRENCY = 16

/**
 * 依赖、缓存、回收站目录：即使没写进 .gitignore 也不参与对比。
 * 两侧用同一份规则，否则 node_modules 里几万个文件会把真正的差异埋掉。
 */
const EXCLUDED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '.Trash-0',
  '.appimage-extract',
  'backup',
  'coverage',
  '.next',
  '.turbo',
  '.cache',
  '.tmp'
])

function isExcluded(projectPath: string): boolean {
  return projectPath.split('/').some((segment) => EXCLUDED_SEGMENTS.has(segment))
}

function pathspec(context: RepoContext): string[] {
  return context.prefix ? ['--', context.prefix] : []
}

function toProjectPath(context: RepoContext, repoPath: string): string | null {
  if (!context.prefix) {
    return repoPath
  }
  if (!repoPath.startsWith(context.prefix)) {
    return null
  }
  return repoPath.slice(context.prefix.length)
}

function toRepoPath(context: RepoContext, projectPath: string): string {
  return context.prefix + projectPath.split(sep).join('/')
}

function absoluteOf(root: string, projectPath: string): string | null {
  const base = resolve(root)
  const absolute = resolve(base, projectPath)
  if (absolute !== base && !absolute.startsWith(`${base}${sep}`)) {
    return null
  }
  return absolute
}

/** git 的 blob 标识：sha1("blob <字节数>\0" + 内容)。用原始字节算，与提交里的 blob 对齐。 */
function gitBlobSha(buffer: Buffer): string {
  return createHash('sha1').update(`blob ${buffer.length}\x00`).update(buffer).digest('hex')
}

async function resolveCommit(context: RepoContext, versionId: string): Promise<string> {
  const commit = (
    await gitInRepo(context, ['rev-parse', '--verify', `${versionId}^{commit}`], { allowFail: true })
  ).trim()
  if (!commit) {
    throw new Error('找不到这个版本对应的提交，它可能已被清理')
  }
  return commit
}

/** 该版本提交树里的全部文件：项目内路径 → blob sha。 */
async function baselineFiles(
  context: RepoContext,
  commit: string
): Promise<Map<string, string>> {
  const raw = await gitInRepo(context, ['ls-tree', '-r', '-z', commit, ...pathspec(context)], {
    allowFail: true
  })
  const files = new Map<string, string>()
  for (const record of raw.split('\x00')) {
    const tab = record.indexOf('\t')
    if (tab < 0) {
      continue
    }
    // 格式：<mode> SP <type> SP <sha>；只要 blob，tree 与 commit 不在 -r 输出里。
    const [mode, type, sha] = record.slice(0, tab).split(' ')
    if (type !== 'blob' || !sha || mode === '120000') {
      // 符号链接不参与内容对比。
      continue
    }
    const projectPath = toProjectPath(context, record.slice(tab + 1))
    if (projectPath && !isExcluded(projectPath)) {
      files.set(projectPath, sha)
    }
  }
  return files
}

/** 当前磁盘上参与对比的文件：跟踪的 + 未忽略的未跟踪文件（.gitignore 自动生效）。 */
async function currentPaths(context: RepoContext): Promise<Set<string>> {
  const raw = await gitInRepo(
    context,
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', ...pathspec(context)],
    { allowFail: true }
  )
  const paths = new Set<string>()
  for (const record of raw.split('\x00')) {
    if (!record) {
      continue
    }
    const projectPath = toProjectPath(context, record)
    if (projectPath && !isExcluded(projectPath)) {
      paths.add(projectPath)
    }
  }
  return paths
}

/** 本版本自己改动过的文件，用于「本版本改动」筛选。 */
async function touchedPaths(context: RepoContext, commit: string): Promise<Set<string>> {
  const raw = await gitInRepo(
    context,
    ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', commit, ...pathspec(context)],
    { allowFail: true }
  )
  const paths = new Set<string>()
  for (const record of raw.split('\x00')) {
    if (!record) {
      continue
    }
    const projectPath = toProjectPath(context, record)
    if (projectPath && !isExcluded(projectPath)) {
      paths.add(projectPath)
    }
  }
  return paths
}

/**
 * 从这个版本到最新版本之间，所有 AI 版本改过的文件并集（含本版本）。
 * 选历史版本时文件数会变大：它之后的版本改过的文件也算进来。
 */
async function cumulativeTouchedPaths(
  context: RepoContext,
  commit: string
): Promise<Set<string>> {
  const tip = (
    await gitInRepo(context, ['rev-parse', '--verify', `${VERSION_BRANCH}^{commit}`], {
      allowFail: true
    })
  ).trim()
  if (!tip) {
    return touchedPaths(context, commit)
  }
  // <commit>^..<tip> 含本版本；本版本是根提交时没有父，改从根到 tip。
  const parent = (
    await gitInRepo(context, ['rev-parse', '--verify', `${commit}^`], { allowFail: true })
  ).trim()
  const range = parent ? `${parent}..${tip}` : tip
  const raw = await gitInRepo(
    context,
    [
      'log',
      '--name-only',
      '-r',
      '-z',
      '--format=',
      '--no-renames',
      '--fixed-strings',
      `--grep=${VERSION_MARKER}`,
      range,
      ...pathspec(context)
    ],
    { allowFail: true }
  )
  const paths = new Set<string>()
  for (const record of raw.split('\x00')) {
    if (!record) {
      continue
    }
    const projectPath = toProjectPath(context, record)
    if (projectPath && !isExcluded(projectPath)) {
      paths.add(projectPath)
    }
  }
  return paths.size ? paths : touchedPaths(context, commit)
}

/** 并发读磁盘内容算 sha；读不到（文件不在 / 无权限）记为 null。 */
async function diskHashes(
  root: string,
  paths: string[]
): Promise<Map<string, string | null>> {
  const hashes = new Map<string, string | null>()
  for (let index = 0; index < paths.length; index += HASH_CONCURRENCY) {
    const batch = paths.slice(index, index + HASH_CONCURRENCY)
    const computed = await Promise.all(
      batch.map(async (projectPath) => {
        const absolute = absoluteOf(root, projectPath)
        if (!absolute) {
          return null
        }
        try {
          return gitBlobSha(await readFile(absolute))
        } catch {
          return null
        }
      })
    )
    batch.forEach((projectPath, offset) => hashes.set(projectPath, computed[offset]))
  }
  return hashes
}

function emptyCounts(): Record<ProjectCompareStatus, number> {
  return { same: 0, modified: 0, deleted: 0, added: 0, unrecorded: 0 }
}

/** 列表排序：真正改过的排前面，一致的文件沉到最后。 */
const STATUS_ORDER: Record<ProjectCompareStatus, number> = {
  modified: 0,
  deleted: 1,
  added: 2,
  unrecorded: 3,
  same: 4
}

export async function listProjectCompare(
  root: string,
  versionId: string,
  scope: ProjectCompareScope = 'software'
): Promise<ProjectCompareListResult> {
  if (!root || !versionId) {
    throw new Error('对比参数不正确')
  }
  const context = await repoContext(root)
  const commit = await resolveCommit(context, versionId)
  const [baseline, current, touched, cumulative] = await Promise.all([
    baselineFiles(context, commit),
    currentPaths(context),
    touchedPaths(context, commit),
    cumulativeTouchedPaths(context, commit)
  ])
  // software：从这个版本到最新之间所有版本改过的文件（历史版本会更大）；project：整个项目。
  const inScope = (path: string): boolean => scope === 'project' || cumulative.has(path)
  // native 模式的树是全项目快照；external 只有 AI 碰过的文件，其余文件没有基准。
  const baselineComplete = context.mode === 'native'
  const hashes = await diskHashes(root, [...baseline.keys()].filter(inScope))
  const entries: ProjectCompareEntry[] = []
  const counts = emptyCounts()

  for (const [path, recordedSha] of baseline) {
    if (!inScope(path)) {
      continue
    }
    const currentSha = hashes.get(path) ?? null
    // software 模式只看软件当前参与的文件：迁走/删掉的老路径不再列出，
    // 「已删除」只在整个项目范围内才有意义。
    if (scope === 'software' && currentSha === null) {
      continue
    }
    const status: ProjectCompareStatus =
      currentSha === null ? 'deleted' : currentSha === recordedSha ? 'same' : 'modified'
    entries.push({
      path,
      status,
      baselineExisted: true,
      currentExisted: status !== 'deleted',
      touchedByVersion: touched.has(path)
    })
  }

  for (const path of current) {
    if (baseline.has(path) || !inScope(path)) {
      continue
    }
    // 该版本没记录这个文件时，native 模式能确定是版本之后新增的；external 模式无从判断。
    const status: ProjectCompareStatus = baselineComplete ? 'added' : 'unrecorded'
    entries.push({
      path,
      status,
      baselineExisted: false,
      currentExisted: true,
      touchedByVersion: touched.has(path)
    })
  }

  entries.sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.path.localeCompare(b.path)
  )
  for (const entry of entries) {
    counts[entry.status] += 1
  }
  const truncated = entries.length > MAX_ENTRIES
  return {
    versionId,
    scope,
    // 与实际列出的文件一致。
    softwareFileCount: entries.length,
    entries: truncated ? entries.slice(0, MAX_ENTRIES) : entries,
    counts,
    baselineComplete,
    truncated
  }
}

/** 点开某一行时取两侧内容：该版本提交里的内容 + 当前磁盘内容。 */
export async function readProjectCompareFile(
  root: string,
  versionId: string,
  projectPath: string
): Promise<ProjectCompareFileResult> {
  if (!root || !versionId || !projectPath) {
    throw new Error('对比参数不正确')
  }
  const context = await repoContext(root)
  const commit = await resolveCommit(context, versionId)
  const repoPath = toRepoPath(context, projectPath)
  // 用 ls-tree 判存在，避免把「空文件」和「不存在」混为一谈。
  const listing = (
    await gitInRepo(context, ['ls-tree', commit, '--', repoPath], { allowFail: true })
  ).trim()
  const baselineExisted = Boolean(listing)
  const baselineContent = baselineExisted
    ? await gitInRepo(context, ['show', `${commit}:${repoPath}`], { allowFail: true })
    : ''

  let currentExisted = false
  let currentContent = ''
  const absolute = absoluteOf(root, projectPath)
  if (absolute) {
    try {
      currentContent = await readFile(absolute, 'utf8')
      currentExisted = true
    } catch {
      // 二进制 / 超大文件读不出正文时仍要说明文件在不在。
      currentExisted = existsSync(absolute)
    }
  }

  return {
    path: projectPath,
    baselineContent,
    baselineExisted,
    currentContent,
    currentExisted
  }
}
