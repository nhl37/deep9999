import type { LineDiffResult, LineDiffRow, LineDiffStats } from '@shared/types'

/**
 * 逐行文本对比。
 *
 * 用来回答「两次发给 AI 的内容差在哪」：左=上一次真实请求原文，右=最新一次。
 * 只做行级 LCS，不追求最小编辑距离——请求原文动辄几千行，够看出断点就行。
 */

/** LCS 表超过这个格数就不建表了：逐行对齐虽然不精确，但不会把内存吃光。 */
const MAX_DIFF_CELLS = 4_000_000

/** 每个差异点前后各留几行上下文，中间相同的行折叠成一条。 */
const CONTEXT = 3

export function lineDiff(left: string[], right: string[], context = CONTEXT): LineDiffResult {
  // 先剥掉首尾完全相同的行，中间那一段才需要真正算 LCS。
  let start = 0
  const maxStart = Math.min(left.length, right.length)
  while (start < maxStart && left[start] === right[start]) {
    start += 1
  }
  let end = 0
  while (end < maxStart - start && left[left.length - 1 - end] === right[right.length - 1 - end]) {
    end += 1
  }

  const leftMid = left.slice(start, left.length - end)
  const rightMid = right.slice(start, right.length - end)
  const rows: LineDiffRow[] = []
  for (let index = 0; index < start; index += 1) {
    rows.push({ type: 'same', leftNo: index + 1, rightNo: index + 1, text: left[index] })
  }
  rows.push(
    ...(leftMid.length * rightMid.length > MAX_DIFF_CELLS
      ? zipRows(leftMid, rightMid, start)
      : lcsRows(leftMid, rightMid, start))
  )
  for (let index = 0; index < end; index += 1) {
    rows.push({
      type: 'same',
      leftNo: left.length - end + index + 1,
      rightNo: right.length - end + index + 1,
      text: left[left.length - end + index]
    })
  }
  return { rows: collapse(rows, context), stats: collectStats(rows) }
}

/** 规模太大时的降级：逐行对齐，位置偏了但差异行一条都不会漏。 */
function zipRows(a: string[], b: string[], offset: number): LineDiffRow[] {
  const rows: LineDiffRow[] = []
  const max = Math.max(a.length, b.length)
  for (let index = 0; index < max; index += 1) {
    const left = a[index]
    const right = b[index]
    if (left === right && left !== undefined) {
      rows.push({ type: 'same', leftNo: offset + index + 1, rightNo: offset + index + 1, text: left })
      continue
    }
    if (left !== undefined) {
      rows.push({ type: 'del', leftNo: offset + index + 1, rightNo: null, text: left })
    }
    if (right !== undefined) {
      rows.push({ type: 'add', leftNo: null, rightNo: offset + index + 1, text: right })
    }
  }
  return rows
}

function lcsRows(a: string[], b: string[], offset: number): LineDiffRow[] {
  const n = a.length
  const m = b.length
  const width = m + 1
  // 倒着填表：(i,j) 存「a[i..] 与 b[j..] 的 LCS 长度」，回溯时从 (0,0) 往前走。
  const table = new Int32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  const rows: LineDiffRow[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ type: 'same', leftNo: offset + i + 1, rightNo: offset + j + 1, text: a[i] })
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      rows.push({ type: 'del', leftNo: offset + i + 1, rightNo: null, text: a[i] })
      i += 1
    } else {
      rows.push({ type: 'add', leftNo: null, rightNo: offset + j + 1, text: b[j] })
      j += 1
    }
  }
  while (i < n) {
    rows.push({ type: 'del', leftNo: offset + i + 1, rightNo: null, text: a[i] })
    i += 1
  }
  while (j < m) {
    rows.push({ type: 'add', leftNo: null, rightNo: offset + j + 1, text: b[j] })
    j += 1
  }
  return rows
}

/** 把连续的 same 段压成「⋯ 相同 N 行」，首尾各留 context 行。 */
function collapse(rows: LineDiffRow[], context: number): LineDiffRow[] {
  const out: LineDiffRow[] = []
  let index = 0
  while (index < rows.length) {
    if (rows[index].type !== 'same') {
      out.push(rows[index])
      index += 1
      continue
    }
    let end = index
    while (end < rows.length && rows[end].type === 'same') {
      end += 1
    }
    const run = end - index
    const head = Math.min(context, run)
    const tail = Math.min(context, run)
    if (run <= head + tail) {
      out.push(...rows.slice(index, end))
    } else {
      out.push(...rows.slice(index, index + head))
      // 折叠段的行号区间要留住：只写「相同 N 行」，界面上看不出中间藏了几轮对话，
      // 很容易误判成「左侧根本没有消息」。
      const hidden = rows.slice(index + head, end - tail)
      const leftFrom = hidden[0]?.leftNo ?? null
      const leftTo = hidden[hidden.length - 1]?.leftNo ?? null
      const rightFrom = hidden[0]?.rightNo ?? null
      const rightTo = hidden[hidden.length - 1]?.rightNo ?? null
      const span =
        leftFrom !== null && leftTo !== null
          ? `（左 ${leftFrom}–${leftTo} 行 / 右 ${rightFrom ?? '-'}–${rightTo ?? '-'} 行）`
          : ''
      out.push({
        type: 'skip',
        leftNo: leftFrom,
        rightNo: rightFrom,
        text: `⋯ 相同 ${hidden.length} 行${span}`,
        skipLeft: leftFrom !== null && leftTo !== null ? [leftFrom, leftTo] : undefined,
        skipRight: rightFrom !== null && rightTo !== null ? [rightFrom, rightTo] : undefined
      })
      out.push(...rows.slice(end - tail, end))
    }
    index = end
  }
  return out
}

function collectStats(rows: LineDiffRow[]): LineDiffStats {
  let same = 0
  let del = 0
  let add = 0
  let firstIndex = -1
  rows.forEach((row, index) => {
    if (row.type === 'same') {
      same += 1
      return
    }
    if (row.type === 'del') {
      del += 1
    } else if (row.type === 'add') {
      add += 1
    }
    if (firstIndex < 0) {
      firstIndex = index
    }
  })
  if (firstIndex < 0) {
    return { same, del, add, firstLeft: null, firstRight: null }
  }
  // 差异行可能只属于一侧：另一侧的行号取相邻最近的那条，界面上才能同时给出左右位置。
  let firstLeft: number | null = null
  for (let index = firstIndex; index >= 0; index -= 1) {
    if (rows[index].leftNo !== null) {
      firstLeft = rows[index].leftNo
      break
    }
  }
  let firstRight: number | null = null
  for (let index = firstIndex; index < rows.length; index += 1) {
    if (rows[index].rightNo !== null) {
      firstRight = rows[index].rightNo
      break
    }
  }
  return { same, del, add, firstLeft, firstRight }
}
