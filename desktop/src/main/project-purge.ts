import { existsSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  ProjectDataUsage,
  ProjectDataUsageItem,
  ProjectPurgeResult
} from '@shared/types'
import { debugLog } from '@core/debug-log'
import { countVersionSummaries } from '@core/git-versions'
import { projectDataDir } from '@core/store'
import { gitInRepo, repoContext, type RepoContext } from './git-repo'

/**
 * 删除项目的本地数据与版本信息。
 *
 * 数据目录是 `<userData>/<项目名>-<hash8>/`（core 的 projectDataDir 规则），
 * 里面装会话、请求原文、检索缓冲、扫描报告、修改日志、归档索引、关键字归类。
 * 版本信息不属于这个目录：它可能在用户自己的仓库里（native），也可能在
 * `<userData>/repos/<hash16>.git`（external），所以要单独清。
 *
 * 两件事都不可撤销，调用方必须先拿到用户的显式确认。
 */

const BRANCH = 'ai/deep9999'
const MARKER = '[deep9999]'
const TAG_PREFIX = 'ai'

async function dirSize(path: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0
  let files = 0
  const walk = async (target: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await readdir(target, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const next = join(target, entry.name)
      if (entry.isDirectory()) {
        await walk(next)
        continue
      }
      try {
        bytes += (await stat(next)).size
        files += 1
      } catch {
        // 读不到大小就不计，不影响清单本身。
      }
    }
  }
  await walk(path)
  return { bytes, files }
}

/** 仓库定位与 git 执行统一在 git-repo 里；这里保留旧名字，调用点不必改。 */
async function git(
  context: RepoContext,
  args: string[],
  options?: { input?: string; allowFail?: boolean }
): Promise<string> {
  return gitInRepo(context, args, { ...options, label: '版本清理' })
}

/** 版本 tag 名，与 core 的 versionTagName 保持一致：子项目带目录名，避免同仓库撞号。 */
function versionTagPrefix(context: RepoContext): string {
  if (!context.prefix) {
    return `${TAG_PREFIX}-v`
  }
  const dir = basename(context.prefix.replace(/\/+$/, ''))
  return dir ? `${TAG_PREFIX}-${dir}-v` : `${TAG_PREFIX}-v`
}

async function isAiCommit(context: RepoContext, hash: string): Promise<boolean> {
  const body = await git(context, ['log', '-1', '--format=%B', hash], { allowFail: true })
  return body.includes(MARKER)
}

/** 提交改动的文件是否全部落在本项目范围内；仓库根项目（prefix 为空）一律算本项目。 */
async function commitInsidePrefix(context: RepoContext, hash: string): Promise<boolean> {
  if (!context.prefix) {
    return true
  }
  const raw = await git(
    context,
    ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', hash],
    { allowFail: true }
  )
  const paths = raw
    .split('\x00')
    .map((path) => path.trim())
    .filter(Boolean)
  return paths.length > 0 && paths.every((path) => path.startsWith(context.prefix))
}

/**
 * 把本项目的提交从 ai/deep9999 分支上剔除，其它项目的提交原样保留。
 *
 * 按旧→新重写 parent 链：被剔除的提交把自己的父提交「让」给子提交，保留的提交用
 * 原 commit 对象重写（author / committer / 时间 / message 都不变），
 * 最后 update-ref 带旧值做一次 CAS，避免和并发的写盘抢同一个分支。
 * 返回 true 表示分支被改写（即还有别的项目的提交被保留下来）。
 */
async function rewriteBranchWithoutProject(context: RepoContext): Promise<boolean> {
  const branchRef = `refs/heads/${BRANCH}`
  const tip = (
    await git(context, ['rev-parse', '--verify', `${branchRef}^{commit}`], {
      allowFail: true
    })
  ).trim()
  if (!tip) {
    return false
  }
  const list = (
    await git(context, ['rev-list', '--reverse', '--topo-order', tip], { allowFail: true })
  )
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  /** 保留的提交：旧 hash → 重写后的 hash。 */
  const mapped = new Map<string, string>()
  /** 剔除的提交：旧 hash → 它最近保留的祖先（空串表示成了新的根）。 */
  const replacedParent = new Map<string, string>()
  const resolveParent = (hash: string): string => mapped.get(hash) ?? replacedParent.get(hash) ?? ''
  let newTip = ''
  let dropped = 0
  for (const hash of list) {
    const parents = (
      await git(context, ['rev-list', '--parents', '-n', '1', hash], { allowFail: true })
    )
      .trim()
      .split(/\s+/)
      .slice(1)
      .filter(Boolean)
    if ((await isAiCommit(context, hash)) && (await commitInsidePrefix(context, hash))) {
      dropped += 1
      replacedParent.set(hash, parents.length ? resolveParent(parents[0]) : '')
      continue
    }
    const raw = await git(context, ['cat-file', 'commit', hash], { allowFail: true })
    if (!raw) {
      continue
    }
    const split = raw.indexOf('\n\n')
    const header = split >= 0 ? raw.slice(0, split) : raw
    const body = split >= 0 ? raw.slice(split + 2) : ''
    const lines = header.split('\n').filter((line) => !line.startsWith('parent '))
    const nextParents = parents.map(resolveParent).filter(Boolean)
    const rewritten =
      [lines[0], ...nextParents.map((parent) => `parent ${parent}`), ...lines.slice(1)].join('\n') +
      '\n\n' +
      body
    const created = (
      await git(context, ['hash-object', '-t', 'commit', '-w', '--stdin'], {
        input: rewritten,
        allowFail: true
      })
    ).trim()
    if (created) {
      mapped.set(hash, created)
      newTip = created
    }
  }
  if (!dropped) {
    return false
  }
  if (!newTip) {
    // 分支上全是本项目的提交：分支本身没有保留价值，直接删掉。
    await git(context, ['update-ref', '-d', branchRef, tip], { allowFail: true })
    return true
  }
  await git(context, ['update-ref', branchRef, newTip, tip], { allowFail: true })
  return true
}

/** 删除本项目的全部版本信息；返回删掉了多少个版本。 */
export async function clearProjectVersions(root: string): Promise<number> {
  const context = await repoContext(root)
  let removed = 0
  try {
    removed = countVersionSummaries(root)
  } catch {
    removed = 0
  }
  if (context.mode === 'external') {
    if (existsSync(context.gitDir)) {
      await rm(context.gitDir, { recursive: true, force: true })
    }
    debugLog.info(`[项目] 已删除独立版本仓库 ${context.gitDir}（${removed} 个版本）`)
    return removed
  }
  // tag 是「v 号在 git 里」的索引，先按本项目的 tag 前缀清掉，再改分支。
  const prefix = versionTagPrefix(context)
  const tags = (await git(context, ['tag', '-l', `${prefix}*`], { allowFail: true }))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  for (const tag of tags) {
    await git(context, ['tag', '-d', tag], { allowFail: true })
  }
  const shared = await rewriteBranchWithoutProject(context)
  debugLog.info(
    `[项目] 已清理 ${root} 的版本：${removed} 个提交、${tags.length} 个 tag${shared ? '（分支已重写，其它项目版本保留）' : ''}`
  )
  return removed
}

/** 该项目在本地还有哪些数据：删除前展示清单用。 */
export async function projectDataUsage(root: string): Promise<ProjectDataUsage> {
  const dir = projectDataDir(root)
  const items: ProjectDataUsageItem[] = []
  if (existsSync(dir)) {
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      entries = []
    }
    for (const entry of entries) {
      const size = await dirSize(join(dir, entry.name))
      items.push({
        name: entry.name,
        bytes: size.bytes,
        files: size.files
      })
    }
  }
  items.sort((a, b) => b.bytes - a.bytes)
  let versionCount = 0
  try {
    versionCount = countVersionSummaries(root)
  } catch {
    versionCount = 0
  }
  let versionShared = false
  if (versionCount > 0) {
    try {
      const context = await repoContext(root)
      versionShared = context.mode === 'native' && Boolean(context.prefix)
    } catch {
      versionShared = false
    }
  }
  return {
    dir,
    exists: existsSync(dir),
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    items,
    versionCount,
    versionShared
  }
}

/** 删除项目数据目录；versions 为 true 时连版本信息一起清。 */
export async function purgeProjectData(
  root: string,
  versions: boolean
): Promise<ProjectPurgeResult> {
  const usage = await projectDataUsage(root)
  let removedBytes = 0
  let removedItems = 0
  if (usage.exists) {
    removedBytes = usage.totalBytes
    removedItems = usage.items.length
    await rm(usage.dir, { recursive: true, force: true })
  }
  let versionsRemoved = false
  if (versions && usage.versionCount > 0) {
    try {
      await clearProjectVersions(root)
      versionsRemoved = true
    } catch (error) {
      debugLog.error('[项目] 版本清理失败', error)
      throw new Error(
        `项目数据已删除，但版本清理失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  return { dir: usage.dir, removedBytes, removedItems, versionsRemoved }
}
