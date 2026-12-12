/**
 * 智能搜索「送达体量」回归样例。
 *
 * 为什么要有它：搜索命中行落进巨型容器时，旧逻辑会「补齐到符号边界」把整个函数搬回来。
 * 实测两次真实回答各白花 37.7KB / 30.8KB（命中只占 1%），CSS 的大分区更夸张（28KB）。
 * 这里用真实源码重放那三次查询，断言送出体量落在阈值内。
 *
 * 跑法（cwd 在 desktop/）：
 *   ./node_modules/.bin/esbuild scripts/search-delivery-scenarios.mts --bundle --platform=node \
 *     --format=cjs --outfile=.tmp/search-delivery.cjs \
 *     --alias:@shared=../packages/shared --alias:electron=./scripts/electron-stub.cjs
 *   node .tmp/search-delivery.cjs
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { projectService } from '../../../deep9999-core/src/project'
import { configureRuntime } from '../../../deep9999-core/src/store'
import { searchFilesAutoLocate } from '../../../deep9999-core/src/search-auto-locator'
import { DEFAULT_READ_POLICY, type AutoSearchArgs } from '../../../deep9999-core/src/tools'

const cwd = process.cwd()
const root = existsSync(resolve(cwd, 'desktop')) ? cwd : resolve(cwd, '..')
// core 的数据目录由宿主注入，脚本里指向临时目录，避免写到真实 userData。
configureRuntime({ userDataDir: resolve(cwd, '.tmp/search-delivery-data'), appPath: cwd })
projectService.open(root)

function delivery(written: string[]) {
  const set = new Set(written)
  return {
    wasSent: () => false,
    markSent: () => {},
    hasWhole: () => false,
    hasOutline: () => false,
    wasWritten: (path: string) => set.has(path),
    markOutline: () => {},
    markDelivered: () => {}
  }
}

interface Scenario {
  label: string
  args: AutoSearchArgs
  /** 本轮 patch 过的文件。 */
  written: string[]
  /** 旧逻辑实测送出字符数，用于打印对比。 */
  before: number
  /** 断言上限。 */
  maxChars: number
  /** 必须出现 / 必须不出现的片段。 */
  includes?: string[]
  excludes?: string[]
}

const scenarios: Scenario[] = [
  {
    label: 'auxSteps @ ipc.ts：命中落进 registerIpc(827 行) + executeRun(459 行)',
    args: {
      mode: 'keyword',
      query: '',
      path: 'desktop/src/main/ipc.ts',
      keywords: ['auxSteps'],
      regex: false,
      caseSensitive: false,
      maxResults: 3,
      expand: 'auto',
      contextLines: 3
    },
    written: [],
    before: 37_746,
    maxChars: 20_000,
    // 1462/1475 以前被命中行上限丢掉，切块要能覆盖到。
    includes: ['registerIpc', 'executeRun', '命中块']
  },
  {
    label: 'businessAdded @ src：project-notes.ts 本轮刚写过（原来整份重发）',
    args: {
      mode: 'keyword',
      query: '',
      path: 'desktop/src',
      keywords: ['businessAdded'],
      regex: false,
      caseSensitive: false,
      maxResults: 3,
      expand: 'auto',
      contextLines: 3
    },
    written: ['deep9999-core/src/project-notes.ts'],
    before: 30_837,
    maxChars: 14_000,
    includes: ['本轮刚写过'],
    excludes: ['【直接整读】deep9999-core/src/project-notes.ts']
  },
  {
    label: '.msg-notes @ styles.css：CSS 大分区 chat(1684 行)',
    args: {
      mode: 'keyword',
      query: '',
      path: 'desktop/src/renderer/src/styles.css',
      keywords: ['.msg-notes'],
      regex: false,
      caseSensitive: false,
      maxResults: 3,
      expand: 'auto',
      contextLines: 3
    },
    written: [],
    before: 28_093,
    maxChars: 8_000
  }
]

async function main(): Promise<void> {
  let failed = 0
  for (const item of scenarios) {
    const result = await searchFilesAutoLocate(
      item.args,
      {
        projectRoot: root,
        maxFileReadKB: 512,
        policy: DEFAULT_READ_POLICY,
        wholeFile: delivery(item.written)
      },
      new AbortController().signal
    )
    const content = result.content
    const chars = content.length
    const problems: string[] = []
    if (chars > item.maxChars) {
      problems.push(`送出 ${chars} 字符，超过上限 ${item.maxChars}`)
    }
    for (const needle of item.includes ?? []) {
      if (!content.includes(needle)) {
        problems.push(`缺少「${needle}」`)
      }
    }
    for (const needle of item.excludes ?? []) {
      if (content.includes(needle)) {
        problems.push(`不该出现「${needle}」`)
      }
    }
    const pct = ((1 - chars / item.before) * 100).toFixed(0)
    const flag = problems.length === 0 ? 'PASS' : 'FAIL'
    console.log(
      `${flag}  ${item.label}\n      ${item.before} → ${chars} 字符（−${pct}%，≈${Math.round(chars / 3.2)} tok）`
    )
    for (const problem of problems) {
      console.log(`      ! ${problem}`)
    }
    if (problems.length > 0) {
      failed++
    }
  }

  console.log(failed === 0 ? '\n全部通过' : `\n${failed} 条未通过`)
  process.exitCode = failed === 0 ? 0 : 1
}

void main()
