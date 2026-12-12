/**
 * 把「这次改了什么」放回调用路径上，产出一张 chartlab 能直接渲染的图。
 *
 * 用法：
 *   node change-path-report.mjs <项目根> --files a.ts,b.ts
 *   node change-path-report.mjs <项目根> --files a.ts:120-160
 *   node change-path-report.mjs <项目根> --from-git
 *
 * 产物：.chartlab/data/07-change-path-live.js（覆盖写）
 *
 * 为什么是覆盖写：这张图描述「当前这一次改动」，留一堆历史版本会让人不知道该看哪张。
 * 要看历史去翻版本号，不靠图。
 *
 * 数据映射在 core/src/chart-data.ts：运行时写盘钩子用的是同一份，
 * 否则手动跑一张、自动跑一张，两张都叫「这次改动」，并排就必然对不上。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { buildChangeChart } from '../../../deep9999-core/src/chart-data'
import type { ChangedFile } from '../../../deep9999-core/src/change-path'
import { configureRuntime } from '../../../deep9999-core/src/store'

const argv = process.argv.slice(2)
const root = resolve(argv[0] ?? process.cwd())
const filesArg = argv.includes('--files') ? argv[argv.indexOf('--files') + 1] : ''
const fromGit = argv.includes('--from-git')

/** `--from-git` 只认源码：快照、产物、构建目录进了链，真正的改动就被埋掉了。 */
const SOURCE_EXT =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|c|h|cpp|swift|scala|vue|svelte)$/i
const SKIP_DIR =
  /(^|\/)(node_modules|out|dist|build|release|coverage|backup|\.git|\.idea|\.aiplugin|\.workbuddy|\.chartlab|\.screenshots)\//

configureRuntime({
  userDataDir: join(root, 'desktop/.tmp/runtime'),
  // appPath 必须是带 node_modules 的那一层，索引要靠它 require typescript
  appPath: join(root, 'desktop'),
  resourcesPath: join(root, 'desktop')
})

/**
 * 改动清单。三种给法：
 *   --files a.ts         只知道文件（种子退化成按文件取）
 *   --files a.ts:120-160 带行号，能定位到具体函数
 *   --from-git           解析 git diff -U0 的 @@ 头，自动带行号
 */
function readChangedFiles(): ChangedFile[] {
  if (filesArg) {
    return filesArg
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const match = item.match(/^(.*):(\d+)-(\d+)$/)
        if (match) {
          return {
            file: relative(root, resolve(root, match[1])),
            lines: Number(match[3]) - Number(match[2]) + 1,
            hunk: [Number(match[2]), Number(match[3])] as [number, number]
          }
        }
        return { file: relative(root, resolve(root, item)), lines: 0 }
      })
  }
  if (fromGit) {
    // --relative：仓库根往往在项目之上（本仓就在 /home/nhl/ai），不加这一项，
    // diff 给的路径是相对仓库根的，一条都对不上索引里的 file 字段。
    // maxBuffer 放大：删几百个文件的 diff 就能过百万字符，默认 1MB 直接 ENOBUFS，
    // 而且报错里看不出是缓冲区的问题。
    const out = execFileSync('git', ['diff', '-U0', '--relative', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
    const byFile = new Map<string, ChangedFile>()
    let current = ''
    for (const line of out.split('\n')) {
      if (line.startsWith('+++ b/')) {
        current = line.slice(6)
        // 只认源码。否则删掉的 .idea / .aiplugin 快照会挤满链，把真正的改动盖掉。
        if (!SOURCE_EXT.test(current) || SKIP_DIR.test(current)) {
          current = ''
          continue
        }
        if (!byFile.has(current)) {
          byFile.set(current, { file: current, lines: 0 })
        }
        continue
      }
      // @@ -1,2 +3,4 @@ → 新文件从第 3 行起，共 4 行
      const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
      if (!hunk || !current) {
        continue
      }
      const start = Number(hunk[1])
      const size = Number(hunk[2] ?? 1)
      const item = byFile.get(current)!
      item.lines += size
      item.hunk = item.hunk
        ? [Math.min(item.hunk[0], start), Math.max(item.hunk[1], start + size - 1)]
        : [start, start + size - 1]
    }
    return [...byFile.values()]
  }
  return []
}

async function main(): Promise<void> {
  const changed = readChangedFiles()
  if (changed.length === 0) {
    console.error('没有改动文件。用 --files a.ts,b.ts 或 --from-git 指定。')
    process.exit(1)
  }

  const { graph, data } = await buildChangeChart(root, changed)

  const out = resolve(root, '.chartlab/data/07-change-path-live.js')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(
    out,
    `// 由 scripts/change-path-report.mjs 生成，勿手改。\n` +
      `// 输入：${changed.map((item) => item.file).join(', ')}\n` +
      `registerChart(${JSON.stringify(data, null, 2)});\n`,
    'utf8'
  )

  console.log('—'.repeat(56))
  console.log(graph.verdict)
  console.log('索引：', graph.stats)
  for (const chain of graph.chains) {
    const head = chain.entryKind === 'ipc' ? '入口' : '断点'
    console.log(`  [${head}] ${chain.nodes.join(' → ')}`)
  }
  for (const item of graph.ambiguous) {
    console.log(`  [追不了] ${item.id}（${item.count} 处同名定义）`)
  }
  if (graph.unscanned.length > 0) {
    console.log('索引里没有定义：', graph.unscanned.map((item) => item.file).join(', '))
  }
  console.log('已写入', out)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
