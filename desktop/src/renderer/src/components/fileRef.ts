/** 行号写法：单行 45、列举 45,46、区间 45-48；分隔符两侧允许空格。 */
const LINE_LIST = String.raw`\d+(?:[ \t]*[,，、~\-][ \t]*\d+)*`

/** 行内代码里的文件引用：`src/a.ts`、`a.ts:45`、`a.ts:45,46`、`a.ts#L45-L48`、`a.ts:12:3`。 */
export const FILE_REF_PATTERN = new RegExp(
  String.raw`^([^\s:?#]+?)(?::(${LINE_LIST})(?::\d+)?|#L(${LINE_LIST}))?$`
)

/** 代码块 `// file:` 头部：path、path:12、path:45,46、path#L12。 */
export const PATH_LINE_PATTERN = new RegExp(
  String.raw`^(.+?)(?::(${LINE_LIST})|#L(${LINE_LIST}))?$`
)

/**
 * 把 "45"、"45,46"、"45-48"、"45、46" 解析成行号数组。
 * 多个行号只在解析层收敛：点击时定位到第一处，其余行号只用于标题展示。
 */
export function parseLineSpec(spec: string | undefined): number[] {
  if (!spec) {
    return []
  }
  const lines: number[] = []
  const push = (value: number): void => {
    if (Number.isFinite(value) && value > 0 && !lines.includes(value)) {
      lines.push(value)
    }
  }
  for (const part of spec.split(/[,，、~]/)) {
    const piece = part.trim()
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(piece)
    if (range) {
      push(Number(range[1]))
      push(Number(range[2]))
      continue
    }
    push(Number(piece))
  }
  return lines
}
