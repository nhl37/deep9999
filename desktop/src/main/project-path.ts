import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 用户提供的项目路径校验。
 *
 * 只在「用户明确给出路径」时使用：卡片里点选的候选、或回答「我直接提供路径」之后手打的路径。
 * 第一轮提问不做任何路径猜测——用户的问题可能根本不需要项目。
 */

/** 路径是否是真实存在的目录；是则返回规范化绝对路径。 */
export function existingDirectory(candidate: string | null | undefined): string | null {
  const raw = (candidate ?? '').trim().replace(/^["'`]|["'`]$/g, '')
  if (!raw) {
    return null
  }
  // 只认绝对路径：没有打开项目时，相对路径没有可靠的基准目录。
  if (!raw.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(raw)) {
    return null
  }
  try {
    const absolute = resolve(raw)
    return existsSync(absolute) && statSync(absolute).isDirectory() ? absolute : null
  } catch {
    return null
  }
}

/** 从正文里挑出绝对路径候选（按空白、引号、中文标点切分），按出现顺序返回。 */
export function absolutePathCandidates(text: string): string[] {
  const matches =
    text.match(
      /(?:^|[\s"'`（(：:，,、；;])((?:\/|~\/)[^\s"'`）)，,、；;]+|[a-zA-Z]:[\\/][^\s"'`）)，,、；;]+)/g
    ) ?? []
  return matches
    .map((item) => item.replace(/^[\s"'`（(：:，,、；;]+/, '').trim())
    .filter(Boolean)
}

/** 正文里第一个真实存在的目录；没有就返回 null。 */
export function firstExistingDirectory(text: string): string | null {
  for (const candidate of absolutePathCandidates(text)) {
    const dir = existingDirectory(candidate)
    if (dir) {
      return dir
    }
  }
  return null
}
