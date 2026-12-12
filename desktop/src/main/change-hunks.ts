import type { ChangedFile } from '@core/change-path'

/**
 * 把一次写盘拆成「真正变了的行 → 若干连续段」。
 *
 * 原来用的是 estimateChangedRange（只认公共前缀/后缀）：同一文件里改了好几处时，
 * 它给出的区间会从第一处一直横跨到最后一处，中间没动过的函数全被包进来。而图上
 * 「改动点」的选法是「与这个区间相交的定义，定义越短越优先」，于是图上冒出夹在
 * 中间、根本没改的小函数——看上去就是「函数名对不上」。
 *
 * 这里改为真正的行级 diff（LCS 求最长公共子序列）：只有确实变了的行才进区间；
 * 段与段隔得远就各算一处，让「包含该段的定义」自然收敛到被改的那个函数本身。
 */

/** LCS 表的单元格上限。超过就退化成「整段都算改动」——宁可粗一点，不能卡住主进程。 */
const MAX_DIFF_CELLS = 4_000_000

/** 两段之间只隔这么多行没变，仍算同一处修改。 */
const MERGE_GAP = 3

/** 单文件最多留几段：段太多会占掉「每轮最多 6 条链」的名额。 */
const MAX_HUNKS_PER_FILE = 3

type Hunk = [number, number]

function wholeRange(from: number, to: number): Hunk[] {
  return from <= to ? [[from, to]] : []
}

/** 把新文件里变了的行，合并成若干段（行号 1 起）。 */
function diffHunks(before: string[], after: string[]): Hunk[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1
  }
  let endBefore = before.length - 1
  let endAfter = after.length - 1
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore -= 1
    endAfter -= 1
  }
  // 纯删除：新文件里没有需要标的行，调用方会退回按文件取种子。
  if (endAfter < start) {
    return []
  }
  const rows = endBefore - start + 1
  const cols = endAfter - start + 1
  if (rows <= 0 || rows * cols > MAX_DIFF_CELLS) {
    return wholeRange(start + 1, endAfter + 1)
  }

  const width = cols + 1
  const table = new Int32Array((rows + 1) * width)
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        before[start + i] === after[start + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }

  const hunks: Hunk[] = []
  /** 变更行按顺序进来，间隔小就并进上一段。 */
  const push = (line: number): void => {
    const last = hunks[hunks.length - 1]
    if (last && line - last[1] <= MERGE_GAP + 1) {
      last[1] = line
    } else {
      hunks.push([line, line])
    }
  }

  let i = 0
  let j = 0
  while (i < rows && j < cols) {
    if (before[start + i] === after[start + j]) {
      i += 1
      j += 1
      continue
    }
    // 旧文件多出来的那一行：这段被删掉了，新文件这边不占行号。
    if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      i += 1
      continue
    }
    push(start + j + 1)
    j += 1
  }
  while (j < cols) {
    push(start + j + 1)
    j += 1
  }
  return hunks
}

/**
 * 一次写盘 → 若干 {@link ChangedFile}（同一文件可能出现多条，各带自己的改动段）。
 *
 * 没有任何变更行时返回 `lines: 0` 的单条，让调用方照旧退回文件级种子。
 */
export function changeHunks(file: string, before: string, after: string): ChangedFile[] {
  const hunks = diffHunks(before.split('\n'), after.split('\n'))
  if (hunks.length === 0) {
    return [{ file, lines: 0 }]
  }
  const picked =
    hunks.length <= MAX_HUNKS_PER_FILE
      ? hunks
      : hunks
          .slice()
          .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
          .slice(0, MAX_HUNKS_PER_FILE)
          .sort((a, b) => a[0] - b[0])
  return picked.map(([from, to]) => ({
    file,
    lines: to - from + 1,
    hunk: [from, to] as [number, number]
  }))
}
