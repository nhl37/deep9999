/**
 * 缓冲路由回归样例。
 *
 * 跑法：
 *   node --experimental-strip-types scripts/buffer-scenarios.mjs
 *
 * 相关性现在完全由模型打分，本地只做费用与集合式裁决。这里不复制任何判定逻辑，
 * 直接调用 deep9999-core/src/buffer-policy.ts 的真实实现：
 * pickByScoreAndCost / compressCostTokens / bufferTimepoints / bufferCost / capacityRatio。
 * 改了阈值或费用公式之后跑一遍，能立刻看出哪几条翻了。
 */
import {
  bufferCost,
  bufferTimepoints,
  capacityRatio,
  compressCostTokens,
  newBufferCost,
  pickByScoreAndCost
} from '../../../deep9999-core/src/buffer-policy.ts'

const NOW = 1_700_000_000_000

/** 造一份候选：分数、费用、是否当前、更新时间都由用例给。 */
function item(id, score, cost, options = {}) {
  return {
    id,
    score,
    cost,
    isCurrent: options.isCurrent ?? false,
    updatedAt: options.updatedAt ?? NOW,
    isNew: options.isNew ?? false
  }
}

const cases = [
  {
    note: '只有一份在最高分 1 分内 → 直接选',
    ranked: [item('a', 9, 50_000), item('b', 7, 1_000)],
    expect: 'a'
  },
  {
    note: '并列第一、费用相同 → 当前缓冲优先',
    ranked: [item('old', 8, 40_000), item('cur', 8, 40_000, { isCurrent: true })],
    expect: 'cur'
  },
  {
    note: '并列第一、费用相同、都不是当前 → 最近更新优先',
    ranked: [
      item('older', 8, 40_000, { updatedAt: NOW - 10_000 }),
      item('newer', 8, 40_000, { updatedAt: NOW })
    ],
    expect: 'newer'
  },
  {
    note: '更便宜的第二名只省 10k（<20k）→ 选第一组',
    ranked: [item('first', 9, 60_000), item('other', 8, 50_000)],
    expect: 'first'
  },
  {
    note: '更便宜的第二名省 25k，但不到第一名的 30%（30k）→ 选第一组',
    ranked: [item('first', 9, 100_000), item('other', 8, 75_000)],
    expect: 'first'
  },
  {
    note: '更便宜的第二名省 40k 且 ≥30%（30k）→ 改选',
    ranked: [item('first', 9, 100_000), item('other', 8, 60_000)],
    expect: 'other'
  },
  {
    note: '并列第一多份时，first 取组内费用最低者',
    ranked: [
      item('topA', 9, 120_000),
      item('topB', 9, 70_000),
      item('other', 8, 30_000)
    ],
    // first=topB(70k)，other 省 40k 且 ≥30%（21k）→ 改选 other
    expect: 'other'
  },
  {
    note: '新建也在候选集合里，且费用明显更低时可以胜出',
    ranked: [
      item('huge', 9, 120_000),
      item('__new__', 8, 50_000, { isNew: true })
    ],
    expect: '__new__'
  },
  {
    note: '分差 2 分 → 不进入费用比较',
    ranked: [item('best', 9, 200_000), item('far', 7, 1_000)],
    expect: 'best'
  }
]

let failed = 0
console.log('缓冲费用裁决回归样例\n')
console.log('结果  期望      样例')
console.log('─'.repeat(78))
for (const test of cases) {
  const pick = pickByScoreAndCost(test.ranked)
  const ok = pick.chosen?.id === test.expect
  if (!ok) failed += 1
  console.log(
    `${ok ? '  ok ' : ' FAIL'}  ${String(pick.chosen?.id).padEnd(9)} ${test.note}`
  )
  if (!ok) {
    console.log(`       期望 ${test.expect}；裁决：${pick.reason}`)
  }
}

console.log('\n压缩时间点')
const timepoints = [
  ['DeepSeek', bufferTimepoints('deepseek', 'deepseek-chat'), { t1Hours: 8, t2Hours: 15 }],
  ['OpenAI', bufferTimepoints('openai', 'gpt-4o'), { t1Hours: 0.5, t2Hours: 5 }],
  ['Gemini', bufferTimepoints('gemini', 'gemini-pro'), { t1Hours: 0.5, t2Hours: 5 }],
  ['Claude', bufferTimepoints('anthropic', 'claude-sonnet'), { t1Hours: 5 / 60, t2Hours: 5 / 60 }],
  ['未知', bufferTimepoints('other', 'x'), { t1Hours: 5 / 60, t2Hours: 5 / 60 }]
]
for (const [name, actual, expected] of timepoints) {
  const ok =
    Math.abs(actual.t1Hours - expected.t1Hours) < 1e-9 &&
    Math.abs(actual.t2Hours - expected.t2Hours) < 1e-9
  if (!ok) failed += 1
  console.log(
    `${ok ? '  ok ' : ' FAIL'}  ${name.padEnd(8)} ${actual.t1Hours}h / ${actual.t2Hours}h`
  )
}

console.log('\n压缩费用（DeepSeek 8h / 15h，缓冲 120k）')
const ds = bufferTimepoints('deepseek')
const compressCases = [
  [8, 120_000, 0, 'T1 内不压'],
  [10, 120_000, 8_000, 'T1–T2 且 >96k'],
  [10, 80_000, 0, 'T1–T2 但 ≤96k'],
  [16, 80_000, 16_000, '超过 T2 必压'],
  [16, 120_000, 16_000, '超过 T2 必压（大缓冲同价）']
]
for (const [hours, tokens, expected, note] of compressCases) {
  const actual = compressCostTokens(hours, tokens, ds)
  const ok = actual === expected
  if (!ok) failed += 1
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${hours}h/${Math.round(tokens / 1000)}k → ${actual}（${note}）`)
}

// 两个时间点相同时中间区间为空：Claude 5min/5min，6 分钟就该按第二档。
const claude = bufferTimepoints('anthropic')
const gapCost = compressCostTokens((6 / 60), 120_000, claude)
const gapOk = gapCost === 16_000
if (!gapOk) failed += 1
console.log(`${gapOk ? '  ok ' : ' FAIL'}  Claude 6 分钟 → ${gapCost}（T1=T2，无中间区间）`)

console.log('\n费用与容量')
const costCases = [
  [
    '已有缓冲：未读 + 0.6×缓冲 + 压缩',
    bufferCost({ unreadTokens: 10_000, bufferTokens: 50_000, compressCost: 8_000 }),
    48_000
  ],
  ['新建：全部文件 + 20k', newBufferCost(30_000), 50_000],
  ['容量 250k → 10%', capacityRatio(250_000), 0.1],
  ['容量 700k → 100%', capacityRatio(700_000), 1]
]
for (const [note, actual, expected] of costCases) {
  const ok = Math.abs(actual - expected) < 1e-9
  if (!ok) failed += 1
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${actual}（期望 ${expected}）· ${note}`)
}

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 条不符合预期`}`)
process.exit(failed === 0 ? 0 : 1)
