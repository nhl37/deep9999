/**
 * 从语法树算模块依赖，产出 `.chartlab/data/01-modules.js`。
 *
 * 为什么必须算：这张图以前是手写的，16 条边全凭印象，但图例写着「实线＝代码里算得出来」。
 * 那不是画得不准，是把猜测标成了事实。
 *
 * 两个仓都要索引：核心仓在 `../deep9999-core`，跟本项目平级，单个 root 扫不到。
 *
 * 用法：node chartlab-modules.mjs
 */
import { dirname, join, resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildProjectIndex, type ProjectIndex } from '../../../deep9999-core/src/code-index'
import { configureRuntime } from '../../../deep9999-core/src/store'

const here = dirname(fileURLToPath(import.meta.url))
const desktop = resolve(here, '..')
const ossRoot = resolve(desktop, '..')
const coreRoot = resolve(ossRoot, '..', 'deep9999-core')

configureRuntime({
  userDataDir: join(desktop, '.tmp/runtime'),
  appPath: desktop,
  resourcesPath: desktop
})

/** 索引里的 file 是相对 root 的，不是绝对路径——别再拿它去 relative()。 */
function fileMap(index: ProjectIndex, tag: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const [name, defs] of index.defs) {
    if (defs.length === 1) map.set(name, join(tag, defs[0].file))
  }
  return map
}

async function collect(root: string, tag: string) {
  const index = await buildProjectIndex(root)
  const own = fileMap(index, tag)
  const edges: Array<{ from: string; to: string }> = []
  for (const [callee, sites] of index.calls) {
    const target = own.get(callee)
    if (!target) continue
    for (const site of sites) {
      if (!site.file) continue
      const from = join(tag, site.file)
      if (from === target) continue
      edges.push({ from, to: target })
    }
  }
  return { index, own, edges }
}

const oss = await collect(ossRoot, 'oss')
const core = await collect(coreRoot, 'core')

const agg = new Map<string, number>()
for (const e of [...oss.edges, ...core.edges]) {
  agg.set(e.from + '>' + e.to, (agg.get(e.from + '>' + e.to) ?? 0) + 1)
}
// 核心仓索引看不见开源仓的符号，跨仓边要单独补一次。
for (const [callee, sites] of oss.index.calls) {
  const target = core.own.get(callee)
  if (!target) continue
  for (const site of sites) {
    if (!site.file) continue
    const key = join('oss', site.file) + '>' + target
    agg.set(key, (agg.get(key) ?? 0) + 1)
  }
}

/**
 * 跨进程的边一律丢掉。
 *
 * renderer 跑在浏览器上下文，碰不到 main 和 core；它看到的那些「调用」全部是
 * 同名误连（`project`、`format` 这类名字两边都有）。索引不读 import，验证不了，
 * 那就别画——画出来的每一条都会让人以为存在一条直连。
 */
function sameProcess(from: string, to: string): boolean {
  const proc = (p: string): string => {
    if (p.startsWith('core/')) return 'core'
    if (p.includes('/renderer/')) return 'ui'
    if (p.includes('/main/')) return 'main'
    return 'shared'
  }
  const a = proc(from)
  const b = proc(to)
  if (a === b) return true
  // main ↔ core 是真实的模块依赖；shared 谁都能引。
  if (a === 'main' && b === 'core') return true
  if (b === 'shared' || a === 'shared') return true
  return false
}

/** 测试脚本不是产品代码，它调 core 调得再多也不改变架构。 */
const isScript = (p: string): boolean => /\/scripts\/|\.mjs$/.test(p)

/** 只调一次就画一条线，图就退化成连线游戏。留 >= 3 次的边。 */
const MIN_WEIGHT = 3

const filtered = [...agg.entries()]
  .map(([key, n]) => {
    const [from, to] = key.split('>')
    return { from, to, n }
  })
  .filter((e) => !isScript(e.from) && !isScript(e.to) && sameProcess(e.from, e.to) && e.n >= MIN_WEIGHT)
  .sort((a, b) => b.n - a.n)

// 节点取「边总权重」最高的若干个，避免 60 个文件糊成一团。
const weight = new Map<string, number>()
for (const e of filtered) {
  weight.set(e.from, (weight.get(e.from) ?? 0) + e.n)
  weight.set(e.to, (weight.get(e.to) ?? 0) + e.n)
}
const MAX_NODES = 12
const picked = new Set(
  [...weight.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_NODES)
    .map(([name]) => name)
)
let kept = filtered.filter((e) => picked.has(e.from) && picked.has(e.to))

/**
 * 砍完边之后会剩下一批孤立节点：它的调用方没进 top 18，于是它在图上连一根线都没有。
 * 一个孤零零的点既解释不了任何事，还会被误读成「它不依赖任何东西」。
 * 所以最后按「还剩几条边」反向收窄节点集。
 */
const degree = new Map<string, number>()
for (const e of kept) {
  degree.set(e.from, (degree.get(e.from) ?? 0) + 1)
  degree.set(e.to, (degree.get(e.to) ?? 0) + 1)
}
for (const path of [...picked]) {
  if (!degree.has(path)) picked.delete(path)
}
kept = filtered.filter((e) => picked.has(e.from) && picked.has(e.to))

/** 后缀在图上不携带信息，去掉能省下三成标签宽度。 */
function label(path: string): string {
  const bare = path.replace(/^oss:/, '').replace(/^core:/, '')
  const parts = bare.split('/')
  return (parts[parts.length - 1] as string).replace(/\.(tsx?|jsx?|mjs)$/, '')
}

function group(path: string): string {
  if (path.startsWith('core/')) return 'core'
  if (path.includes('/renderer/')) return 'ui'
  if (path.includes('/packages/shared/')) return 'shared'
  if (path.includes('/main/')) return 'main'
  return 'client'
}

/** 文件全名可能重（index.ts、types.ts），重了就带上目录。 */
const seen = new Map<string, number>()
for (const name of picked) seen.set(label(name), (seen.get(label(name)) ?? 0) + 1)
const nameOf = (path: string): string => {
  const base = label(path)
  if ((seen.get(base) ?? 0) <= 1) return base
  const bare = path.replace(/^oss:|^core:/, '')
  const parts = bare.split('/')
  return parts.slice(-2).join('/')
}

const idOf = new Map<string, string>()
for (const path of picked) idOf.set(path, nameOf(path))

const nodes = [...picked].map((path) => ({
  name: idOf.get(path) as string,
  group: group(path),
  size: Math.min(44, 20 + Math.round(Math.sqrt(weight.get(path) ?? 1) * 4)),
  desc: path.replace(/^oss:/, 'deep9999/').replace(/^core:/, 'deep9999-core/')
}))

const edges = kept.map((e) => ({
  source: idOf.get(e.from) as string,
  target: idOf.get(e.to) as string,
  kind: 'computed' as const,
  weight: e.n
}))

const totalCalls = [...agg.values()].reduce((a, b) => a + b, 0)
const dropped = [...agg.keys()].length - kept.length

const data = {
  id: 'modules',
  title: '模块依赖',
  view: 'structure',
  preset: 'graph',
  wide: true,
  note:
    `文件级调用，从语法树算出来的（${picked.size} 个文件 · ${kept.length} 条边 · ${totalCalls} 次调用，` +
    `另外 ${dropped} 条被丢掉：跨进程的边索引看不到，画出来一定是错的）。` +
    '节点大小=被依赖的强度。核心仓与本仓分开索引后合并。',
  // 力导向在这个密度下标签必然叠在一起，试过 900/1500 都不行。
  // 环形布局每个节点位置固定，标签朝外，不会互相压。
  layout: 'circular',
  nodes,
  edges
}

const out = resolve(ossRoot, '.chartlab/data/01-modules.js')
writeFileSync(
  out,
  '// 由 desktop/scripts/chartlab-modules.mts 生成，勿手改。\n' +
    `// 索引：开源仓 ${oss.index.files} 文件 / 核心仓 ${core.index.files} 文件\n` +
    `registerChart(${JSON.stringify(data, null, 2)});\n`,
  'utf8'
)

console.log(`节点 ${picked.size} · 边 ${kept.length} · 总调用 ${totalCalls} · 丢掉 ${dropped}`)
console.log('前 8 条：')
for (const e of kept.slice(0, 8)) {
  console.log(` ${String(e.n).padStart(4)} ${idOf.get(e.from)} -> ${idOf.get(e.to)}`)
}
console.log('已写入', out)
