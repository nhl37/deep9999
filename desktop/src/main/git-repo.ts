import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { gitEnv, resolveGit } from '@core/git-path'
import { userDataPath } from '@core/store'

/**
 * 版本仓库的定位与调用。
 *
 * 能复用用户自己的仓库就复用（native：git-dir 在项目或它的父目录里，提交树是全项目快照），
 * 否则退回 `<userData>/repos/<hash16>.git`（external：树里只有 AI 改过的文件）。
 * 这里只做与业务无关的探测与执行，清理版本（project-purge）与全项目对比（project-compare）共用。
 */
export interface RepoContext {
  mode: 'native' | 'external'
  workTree: string
  gitDir: string
  prefix: string
}

export function realpathOr(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * 异步跑一个子进程。
 *
 * 同步版（execFileSync）会把主进程整段占住，界面上就是「卡了一会」；
 * 异步版每次 spawn 之间让出事件循环，窗口始终可响应。
 */
export function execFileAsync(
  file: string,
  args: string[],
  input?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { encoding: 'utf8', env: gitEnv(), maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { stderr }))
          return
        }
        resolve({ stdout, stderr })
      }
    )
    if (input !== undefined) {
      child.stdin?.end(input)
    }
  })
}

/** 仅用于仓库探测：失败返回 null，不抛错。 */
export async function probe(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(resolveGit().binary, ['-C', cwd, ...args])
    return stdout.trim()
  } catch {
    return null
  }
}

/** 与 core 的 detectRepo 同一套判定：能复用用户仓库就复用，否则退回独立仓库。 */
export async function repoContext(root: string): Promise<RepoContext> {
  const top = await probe(root, ['rev-parse', '--show-toplevel'])
  if (!top) {
    return {
      mode: 'external',
      workTree: root,
      gitDir: join(
        userDataPath('repos'),
        `${createHash('sha256').update(root).digest('hex').slice(0, 16)}.git`
      ),
      prefix: ''
    }
  }
  const repoRoot = realpathOr(top)
  const gitDir = (await probe(root, ['rev-parse', '--absolute-git-dir'])) ?? join(repoRoot, '.git')
  const rawPrefix = (await probe(root, ['rev-parse', '--show-prefix'])) ?? ''
  const prefix = rawPrefix ? (rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`) : ''
  return { mode: 'native', workTree: repoRoot, gitDir: realpathOr(gitDir), prefix }
}

export async function gitInRepo(
  context: RepoContext,
  args: string[],
  options?: { input?: string; allowFail?: boolean; label?: string }
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      resolveGit().binary,
      ['-C', context.workTree, '--git-dir', context.gitDir, '--work-tree', context.workTree, ...args],
      options?.input
    )
    return stdout
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: Buffer | string }
    if (err.code === 'ENOENT') {
      throw new Error('未找到 git 可执行文件，版本功能不可用。请安装 git 后重启')
    }
    if (options?.allowFail) {
      return ''
    }
    const detail = typeof err.stderr === 'string' ? err.stderr : err.stderr?.toString('utf8')
    const label = options?.label ? `${options.label}：` : ''
    throw new Error(`${label}git ${args[0]} 失败${detail ? `：${detail.trim()}` : ''}`)
  }
}
