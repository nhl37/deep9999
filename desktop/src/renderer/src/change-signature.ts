import type { StoredFileChange } from '@shared/types'

/**
 * 本轮改动的指纹，用来认「磁盘上那张落点图是不是这一轮的」。
 *
 * 落点图固定写在 `.chartlab/data/07-change-path-live.js` 一个文件里，而生成是写盘后
 * 延后 1.2 秒的异步动作。所以任何时刻去读，都可能读到上一轮留下的那张。
 * 主进程写图时把同样的指纹写进数据，渲染层对不上就继续等重算，等不到就不显示。
 *
 * 主进程里的实现是 `desktop/src/main/ipc.ts` 的 chartSignature()，两边算法必须一致。
 */

/** 与主进程 CHART_SOURCE_EXT 保持一致：只有源码文件才进落点图。 */
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|rb|php|cs)$/i

const CHART_DIR = '.chartlab/data'

function hashText(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  }
  return (hash >>> 0).toString(36)
}

export function changeSignature(changes: StoredFileChange[]): string {
  const parts = changes
    .filter((change) => SOURCE_EXT.test(change.path))
    .map((change) => `${change.path}\u0000${hashText(change.newContent ?? '')}`)
    .sort()
  return parts.length === 0 ? '' : `${parts.length}-${hashText(parts.join('\u0001'))}`
}

/**
 * 落点图的存档路径。
 *
 * live 文件每轮都被覆盖，历史回答只读它的话，下一轮改了别的文件、或者重启应用之后，
 * 自己那张图就永久变成别人的了。所以主进程写 live 时按指纹再存一份，渲染层优先读存档。
 */
export function chartArchivePath(signature: string): string {
  return signature ? `${CHART_DIR}/07-change-path-${signature}.js` : ''
}
