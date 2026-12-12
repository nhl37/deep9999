/**
 * parseLocatorOutput 的容错自检：不改主流程，只验证「模型输出不完美时能不能救回来」。
 *
 * 实测 9B 有两种固定失败形态，都必须救：
 * 1. 漏最外层 `}`：`{"results":[...]}]`（done_reason=stop，自己写完就停）
 * 2. 输出被截断在中途
 */
import { parseLocatorOutput, repairJson } from '../../../deep9999-core/src/skills/builtin/code-locator'

const CASES: Array<{ name: string; text: string; expect: number }> = [
  {
    name: '标准输出',
    text: '{"results":[{"path":"src/a.ts","startLine":1,"endLine":9,"symbol":"f"}]}',
    expect: 1
  },
  {
    name: '漏最外层反花括号',
    text: '{"results":[{"path":"src/a.ts","startLine":1,"endLine":9,"symbol":"f"}]}]',
    expect: 1
  },
  {
    name: 'Markdown 栅栏包裹',
    text: '```json\n{"results":[{"path":"src/a.ts","startLine":1,"endLine":9}]}\n```',
    expect: 1
  },
  {
    name: '截断在数组中途',
    text: '{"results":[{"path":"src/a.ts","startLine":1,"endLine":9}',
    expect: 1
  },
  {
    name: '前面带一句解释',
    text: '我找到了这些位置：\n{"results":[{"path":"src/a.ts","startLine":3,"endLine":7}]}\n以上。',
    expect: 1
  },
  {
    name: '真的空结果',
    text: '{"results":[]}',
    expect: 0
  },
  {
    name: '完全不是 JSON',
    text: '抱歉，我没有找到相关代码。',
    expect: 0
  },
  {
    name: '字符串里含括号',
    text: '{"results":[{"path":"src/a.ts","startLine":1,"endLine":2,"snippet":"if (a) { b() }"}]}',
    expect: 1
  }
]

let pass = 0
for (const item of CASES) {
  const got = parseLocatorOutput(item.text, 3).length
  const ok = got === item.expect
  if (ok) {
    pass++
  }
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${item.name.padEnd(18)} 期望 ${item.expect} 实得 ${got}${
      ok ? '' : `  repaired=${repairJson(item.text).slice(0, 120)}`
    }`
  )
}
console.log(`\n${pass}/${CASES.length} 通过`)
if (pass !== CASES.length) {
  process.exitCode = 1
}
