import { useEffect, useMemo, useState } from 'react'
import { Maximize2, X } from 'lucide-react'
import type { ToolUi } from '../types'
import { THEME_CHANGE_EVENT } from '@shared/theme'
import { tr } from '@shared/i18n'
import MermaidDiagram from './MermaidDiagram'

/**
 * 回答正文里的图：直接读项目 .chartlab/data 下的 registerChart(...) 数据内联画出来。
 *
 * 为什么不复用 .chartlab/index.html：那是浏览器里的独立页面，用户得离开应用去看。
 * 也不引 echarts：桌面端没有这个依赖，为一个卡片装一个图表库不划算，四种 preset
 * 用 SVG/DOM 画得出来，而且坐标完全可控（ECharts 力导向在窄容器里会挤成一团）。
 */

interface ChartNode {
  name: string
  group?: string
  state?: string
}

interface ChartEdge {
  source: string
  target: string
  kind?: string
}

interface ChainHop {
  label: string
  sub?: string
  state?: string
}

interface ChainRow {
  entryNote?: string
  hops?: ChainHop[]
}

interface ChartLegendItem {
  label: string
  color?: string
  fill?: string
  type?: string
}

interface ChartData {
  id?: string
  title?: string
  note?: string
  verdict?: string
  preset?: string
  legend?: ChartLegendItem[]
  chains?: Array<ChainRow | ChainHop[]>
  ambiguous?: Array<{ label: string; sub?: string; count?: number }>
  nodes?: ChartNode[]
  edges?: ChartEdge[]
  rows?: Array<{ label: string; value: number }>
  /** mermaid preset：完整源码，交给 MermaidDiagram 渲染。 */
  code?: string
}

const PRESET_LABEL: Record<string, string> = {
  chain: '调用链',
  bridge: '业务 ↔ 代码',
  graph: '结构关系',
  bars: '数值对比',
  mermaid: 'Mermaid 图'
}

/**
 * 图内取色。SVG 的 fill/stroke 不认 CSS 变量，这里用一个 getter 对象按当前主题
 * 实时读变量：卡片和放大窗口共用同一套，深浅主题切换后不会靠色。
 */
const inkVar = (name: string, fallback: string): string =>
  typeof document === 'undefined'
    ? fallback
    : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

const INK = {
  get strong() { return inkVar('--text-strong', '#f4f5f7') },
  get text() { return inkVar('--text', '#d2d4d8') },
  get sub() { return inkVar('--muted', '#8b8e95') },
  get code() { return inkVar('--chart-muted', '#b0b4bb') },
  get edge() { return inkVar('--chart-edge', '#7c8087') },
  get edgeStrong() { return inkVar('--chart-edge-strong', '#e6e8ec') },
  get line() { return inkVar('--chart-line', '#5a5d63') },
  get accent() { return inkVar('--chart-accent', '#b9bdc4') },
  get accentLight() { return inkVar('--chart-accent-light', '#d6d9de') },
  get bar() { return inkVar('--accent', '#c8ccd2') },
  get warn() { return inkVar('--warn', '#f0c35c') }
}

/**
 * 图里的词是写给改代码的人看的（索引、落点、上溯、顶部没接通…），读图的却是使用者。
 * 这里统一换成「他做了什么、我在图上看到的是什么」的说法：换不掉的只在下方「怎么读」
 * 里解释一次，不要求使用者先学会术语。
 */
const PLAIN_TEXT: Array<[RegExp, string]> = [
  [
    /顶部(?:没|未)接通（[^）]*）/g,
    '往上找不到调用它的地方（页面里直接引用、按钮点击这类，代码解析追不到，也不代表它就是入口）'
  ],
  [/顶部(?:没|未)接通/g, '往上找不到调用它的地方'],
  [/索引里找不到调用者/g, '代码里没有谁调用它'],
  [/处上溯到入口：/g, '处能一路追到接口入口：'],
  [/处追不了（/g, '处确定不了（'],
  [/同名定义/g, '同名函数（几个文件里都有这个名字）'],
  [/未验证 import/g, '跨文件只按名字对上、没核对引用关系'],
  [/索引/g, '代码解析'],
  [/语法树/g, '源码解析'],
  [/落点/g, '改动点'],
  [/纯资源/g, '图片等非代码文件'],
  [/未支持的语言/g, '暂不支持解析的语言'],
  [/JSX 引用/g, '页面模板里直接引用'],
  [/实心橙=/g, '橙色实心点='],
  [/橙虚线=/g, '橙色空心虚线点='],
  [/灰=再往上。/g, '灰点=再往上。'],
  [/实线边=/g, '实线（同一文件里的调用）='],
  [/虚线边=/g, '虚线（跨文件按名字对上、没核对引用）=']
]

/**
 * 索引给的展示名常带所属对象（`ChartDeck.load`），而代码里写的是 `load`。
 * 图上按代码里的写法显示，完整展示名放在悬停提示里，免得「对不上」。
 */
function bareName(id: string): string {
  const index = id.lastIndexOf('.')
  return index > 0 ? id.slice(index + 1) : id
}

function plain(text: string | undefined): string {
  if (!text) {
    return ''
  }
  return PLAIN_TEXT.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text)
}

/** 「怎么读这张图」：一行/一个点代表什么、英文是什么，说一次就够。 */
const PRESET_GUIDE: Record<string, string> = {
  chain:
    '每一行是一条调用链，不是一个文件：从左往右是「谁调用了谁」，最右边的橙点是这次改动的函数，它左边是调用它的地方。图上的英文就是代码里的函数名（写法与代码一致，去掉所属对象前缀），下面的小字是它在哪个文件的第几行；悬停可以看到完整写法。',
  bridge:
    '左边一列是业务上的说法，右边一列是代码里的位置；虚线表示只是名字对得上、没有核对引用关系。',
  graph: '每个圆点是一个函数，箭头表示调用方向；橙色是这次改动涉及的地方。',
  bars: '横条越长代表数值越大。',
  mermaid: '按 Mermaid 语法画的图，可点开放大；图型由源码决定（如 gitGraph 的分支演进、sequenceDiagram 的时序）。'
}

/** 技能出的图：每份带自己的文件名，从 chart_explain 的回执里认出来。 */
const CHART_FILE_RE = /\.chartlab\/data\/([a-z0-9][a-z0-9-]*\.js)/g
/** 写盘钩子产出的落点图前缀：正文不再显示（它按索引猜改动点，会猜错）。 */
const CHANGE_PATH_PREFIX = '.chartlab/data/07-change-path-'

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

/** 文件内容是 `// 注释` + `registerChart({...});`，只取其中的对象部分。 */
function parseChart(text: string): ChartData | null {
  const at = text.indexOf('registerChart(')
  if (at < 0) {
    return null
  }
  const start = text.indexOf('{', at)
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) {
    return null
  }
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    const record = asRecord(parsed)
    return record ? (record as ChartData) : null
  } catch {
    return null
  }
}

function hopsOf(row: ChainRow | ChainHop[]): ChainHop[] {
  return Array.isArray(row) ? row : (row.hops ?? [])
}

function entryNoteOf(row: ChainRow | ChainHop[]): string {
  if (Array.isArray(row)) {
    return '主 AI 给出的路径 · 边未经索引核实'
  }
  return row.entryNote ?? ''
}

function dotStyle(state: string | undefined): { background: string; border: string } {
  if (state === 'changed') {
    return { background: INK.accent, border: INK.accentLight }
  }
  if (state === 'affected') {
    return { background: 'transparent', border: INK.accentLight }
  }
  return { background: 'transparent', border: INK.sub }
}

/** chain：线性路径用 DOM 排，不用画布——坐标从语义直接来，不会被容器裁掉。 */
function ChainBody({ chart }: { chart: ChartData }): React.JSX.Element {
  const rows = chart.chains ?? []
  if (rows.length === 0) {
    return <div style={{ padding: '10px 12px', fontSize: 11.5, color: 'var(--muted)' }}>{tr('这次改动不在任何一条已知调用链上。')}</div>
  }
  return (
    <div style={{ padding: '2px 12px 12px', overflowX: 'auto' }}>
      {rows.map((row, index) => {
        const hops = hopsOf(row)
        const entry = entryNoteOf(row)
        return (
          <div
            key={index}
            style={{
              paddingTop: index > 0 ? 10 : 0,
              marginTop: index > 0 ? 10 : 0,
              borderTop: index > 0 ? '1px dashed var(--border-soft)' : undefined
            }}
          >
            {entry ? (
              <div style={{ fontSize: 11, lineHeight: 1.5, color: 'var(--muted)', marginBottom: 4 }}>
                {plain(entry)}
              </div>
            ) : null}
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              {hops.map((hop, i) => {
                const dot = dotStyle(hop.state)
                return (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start' }}>
                    {i > 0 ? (
                      <span
                        aria-hidden
                        style={{ width: 30, height: 2, marginTop: 18, background: INK.line, flex: 'none' }}
                      />
                    ) : null}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 3,
                        minWidth: 92,
                        maxWidth: 150,
                        textAlign: 'center'
                      }}
                      title={hop.label}
                    >
                      <i
                        style={{
                          width: 11,
                          height: 11,
                          marginTop: 8,
                          borderRadius: '50%',
                          border: `2px ${hop.state === 'affected' ? 'dashed' : 'solid'} ${dot.border}`,
                          background: dot.background
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11.5,
                          lineHeight: 1.3,
                          wordBreak: 'break-all',
                          color: hop.state === 'changed' ? INK.accentLight : 'var(--text)',
                          fontWeight: hop.state === 'changed' ? 600 : 400
                        }}
                      >
                        {bareName(hop.label)}
                      </span>
                      {hop.sub ? (
                        <em style={{ fontSize: 10, fontStyle: 'normal', color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                          {hop.sub}
                        </em>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
      {(chart.ambiguous ?? []).map((item) => (
        <div key={item.label} style={{ marginTop: 10, fontSize: 11, color: 'var(--muted)' }}>
          {item.label}（{item.sub}）这个名字在代码里有 {item.count} 处定义，再往上就不是同一个函数了，所以没画
        </div>
      ))}
    </div>
  )
}

/** bridge：左列业务说法、右列代码坐标，中间连曲线；端点按行高算，不依赖 DOM 测量。 */
function BridgeBody({ chart }: { chart: ChartData }): React.JSX.Element {
  const nodes = chart.nodes ?? []
  const left = nodes.filter((node) => node.group === 'business')
  const right = nodes.filter((node) => node.group !== 'business')
  if (left.length === 0 || right.length === 0) {
    return <ChainBody chart={chart} />
  }
  const rowH = 32
  const pad = 18
  const width = 660
  const height = Math.max(left.length, right.length) * rowH + pad * 2
  const leftX = 210
  const rightX = 450
  const yOf = (list: ChartNode[], name: string): number => {
    const index = list.findIndex((node) => node.name === name)
    return (index < 0 ? 0 : index) * rowH + pad + rowH / 2
  }
  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', width: '100%', height: 'auto' }}>
      {(chart.edges ?? []).map((edge, index) => {
        const from = yOf(left, edge.source)
        const to = yOf(right, edge.target)
        const mid = (leftX + rightX) / 2
        return (
          <path
            key={index}
            d={`M${leftX} ${from} C${mid} ${from},${mid} ${to},${rightX} ${to}`}
            fill="none"
            stroke={edge.kind === 'confirmed' ? INK.edgeStrong : INK.warn}
            strokeWidth={edge.kind === 'confirmed' ? 2.4 : 1.6}
            strokeDasharray={edge.kind === 'confirmed' ? undefined : '5 5'}
            opacity={0.85}
          />
        )
      })}
      {left.map((node, index) => (
        <g key={`l-${node.name}`}>
          <circle cx={leftX - 8} cy={pad + index * rowH + rowH / 2} r={5} fill={INK.sub} />
          <text
            x={leftX - 20}
            y={pad + index * rowH + rowH / 2 + 4}
            textAnchor="end"
            fontSize={12.5}
            fontWeight={600}
            fill={INK.strong}
          >
            {node.name}
          </text>
        </g>
      ))}
      {right.map((node, index) => (
        <g key={`r-${node.name}`}>
          <circle cx={rightX + 8} cy={pad + index * rowH + rowH / 2} r={5} fill={INK.code} />
          <text
            x={rightX + 20}
            y={pad + index * rowH + rowH / 2 + 4}
            fontSize={12}
            fill={INK.code}
            fontFamily="ui-monospace,SFMono-Regular,Menlo,monospace"
          >
            {node.name}
          </text>
        </g>
      ))}
    </svg>
  )
}

/** graph：环形布局。力导向要迭代收敛，短容器里一定挤成一团，环至少每次长得一样。 */
function GraphBody({ chart }: { chart: ChartData }): React.JSX.Element {
  const nodes = chart.nodes ?? []
  if (nodes.length === 0) {
    return <div style={{ padding: '10px 12px', fontSize: 11.5, color: 'var(--muted)' }}>{tr('这张图没有节点。')}</div>
  }
  const width = 660
  const height = 400
  const radius = Math.min(width, height) / 2 - 78
  const positions = new Map<string, { x: number; y: number }>()
  nodes.forEach((node, index) => {
    const angle = (Math.PI * 2 * index) / nodes.length - Math.PI / 2
    positions.set(node.name, {
      x: width / 2 + radius * Math.cos(angle),
      y: height / 2 + radius * Math.sin(angle)
    })
  })
  const markerId = `chart-arrow-${(chart.id ?? 'graph').replace(/[^a-zA-Z0-9-]/g, '')}`
  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', width: '100%', height: 'auto' }}>
      <defs>
        <marker id={markerId} markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
          <path d="M0 0 L8 4 L0 8 z" fill={INK.edge} />
        </marker>
      </defs>
      {(chart.edges ?? []).map((edge, index) => {
        const from = positions.get(edge.source)
        const to = positions.get(edge.target)
        if (!from || !to) {
          return null
        }
        return (
          <line
            key={index}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke={INK.edge}
            strokeWidth={1.4}
            strokeDasharray={edge.kind === 'inferred' ? '5 5' : undefined}
            markerEnd={`url(#${markerId})`}
            opacity={0.75}
          />
        )
      })}
      {nodes.map((node) => {
        const point = positions.get(node.name)
        if (!point) {
          return null
        }
        const dot = dotStyle(node.state)
        return (
          <g key={node.name}>
            <circle
              cx={point.x}
              cy={point.y}
              r={6}
              fill={dot.background}
              stroke={dot.border}
              strokeWidth={2}
            />
            <text x={point.x} y={point.y - 12} textAnchor="middle" fontSize={11.5} fill={INK.text}>
              {node.name}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function BarsBody({ chart }: { chart: ChartData }): React.JSX.Element {
  const rows = (chart.rows ?? []).slice().sort((a, b) => b.value - a.value)
  if (rows.length === 0) {
    return <div style={{ padding: '10px 12px', fontSize: 11.5, color: 'var(--muted)' }}>{tr('这张图没有数据。')}</div>
  }
  const max = Math.max(...rows.map((row) => Math.abs(row.value)), 1)
  return (
    <div style={{ padding: '4px 12px 12px' }}>
      {rows.map((row) => (
        <div key={row.label} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
          <span
            style={{ width: 132, flex: 'none', fontSize: 11.5, color: 'var(--muted)', textAlign: 'right' }}
            title={row.label}
          >
            {row.label}
          </span>
          <span
            style={{
              height: 10,
              borderRadius: 3,
              background: INK.bar,
              width: `${Math.max(3, (Math.abs(row.value) / max) * 100)}%`,
              maxWidth: '62%'
            }}
          />
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{row.value}</span>
        </div>
      ))}
    </div>
  )
}

function ChartBody({ chart }: { chart: ChartData }): React.JSX.Element {
  // mermaid 透传：复用聊天正文那套渲染器，图型完全由源码决定。
  if (chart.preset === 'mermaid') {
    return <MermaidDiagram code={chart.code ?? ''} />
  }
  if (chart.preset === 'bridge') {
    return <BridgeBody chart={chart} />
  }
  if (chart.preset === 'graph') {
    return <GraphBody chart={chart} />
  }
  if (chart.preset === 'bars') {
    return <BarsBody chart={chart} />
  }
  return <ChainBody chart={chart} />
}

/** 结论按「；」拆成几行：一行一条，比一整段挤在标题下面好读。 */
function ChartSummary({ chart }: { chart: ChartData }): React.JSX.Element | null {
  const parts = plain(chart.verdict)
    .split('；')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) {
    return null
  }
  return (
    <ul style={{ margin: '0 12px 6px', padding: 0, listStyle: 'none' }}>
      {parts.map((part, index) => (
        <li
          key={index}
          style={{
            position: 'relative',
            paddingLeft: 12,
            fontSize: 11.5,
            lineHeight: 1.55,
            color: 'var(--text)'
          }}
        >
          <span
            aria-hidden
            style={{
              position: 'absolute',
              left: 2,
              top: 7,
              width: 4,
              height: 4,
              borderRadius: '50%',
              background: 'var(--muted)'
            }}
          />
          {part}
        </li>
      ))}
    </ul>
  )
}

/** 图例 + 「怎么读」+ 出处说明：颜色什么意思、一行代表什么、英文是什么，都写在这里。 */
function ChartGuide({ chart }: { chart: ChartData }): React.JSX.Element {
  const legend = chart.legend ?? []
  const guide = PRESET_GUIDE[chart.preset ?? 'chain'] ?? PRESET_GUIDE.chain
  const note = plain(chart.note)
  return (
    <div style={{ padding: '7px 12px 10px', borderTop: '1px dashed var(--border-soft)', marginTop: 6 }}>
      {legend.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginBottom: 5 }}>
          {legend.map((item) => (
            <span
              key={item.label}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: 'var(--text)' }}
            >
              <i
                aria-hidden
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: '50%',
                  border: `2px ${item.type === 'dashed' ? 'dashed' : 'solid'} ${item.color ?? INK.sub}`,
                  background: item.fill && item.fill !== '#fff' ? item.fill : 'transparent'
                }}
              />
              {plain(item.label)}
            </span>
          ))}
        </div>
      ) : null}
      <div style={{ fontSize: 10.5, lineHeight: 1.55, color: 'var(--muted)' }}>{guide}</div>
      {note ? (
        <div style={{ marginTop: 4, fontSize: 10.5, lineHeight: 1.55, color: 'var(--muted)' }}>{note}</div>
      ) : null}
    </div>
  )
}

interface ChartDeckProps {
  projectRoot: string
  /** 本轮的模型调用：从 chart_explain 的回执里认出技能这次写了哪些图。 */
  tools: ToolUi[]
  /** 回答还在生成时先不读：工具回执要等这一轮结束才完整。 */
  ready: boolean
}

export default function ChartDeck({
  projectRoot,
  tools,
  ready
}: ChartDeckProps): React.JSX.Element | null {
  const [charts, setCharts] = useState<ChartData[]>([])
  const [zoom, setZoom] = useState<ChartData | null>(null)
  const [, forceThemeRefresh] = useState(0)
  useEffect(() => {
    const onTheme = (): void => forceThemeRefresh((n) => n + 1)
    window.addEventListener(THEME_CHANGE_EVENT, onTheme)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme)
  }, [])

  /** 技能自己写的图：各有一份文件，从 chart_explain 的回执里认出来。 */
  const skillFiles = useMemo(() => {
    const files: string[] = []
    for (const tool of tools) {
      for (const match of (tool.result ?? '').matchAll(CHART_FILE_RE)) {
        const path = `.chartlab/data/${match[1]}`
        if (!files.includes(path)) {
          files.push(path)
        }
      }
    }
    // 落点图不进正文：它按索引猜改动点，猜错时会把没改过的函数画成改动点。
    return files.filter((path) => !path.startsWith(CHANGE_PATH_PREFIX))
  }, [tools])

  const skillKey = skillFiles.join('|')

  useEffect(() => {
    if (!ready || skillFiles.length === 0) {
      setCharts([])
      return
    }
    let cancelled = false
    const load = async (): Promise<void> => {
      const loaded: ChartData[] = []
      for (const path of skillFiles) {
        try {
          const data = parseChart((await window.api.project.readFile(path, projectRoot)).content)
          if (data) {
            loaded.push(data)
          }
        } catch {
          // 图没写出来或被删了：跳过，不影响正文。
        }
      }
      if (!cancelled) {
        setCharts(loaded)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
    // skillFiles 由 skillKey 代表：同一批文件不因为数组引用变化重读一遍。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRoot, ready, skillKey])

  useEffect(() => {
    if (!zoom) {
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setZoom(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom])

  if (charts.length === 0) {
    return null
  }

  return (
    <>
      {charts.map((chart, index) => (
        <div
          key={`${chart.id ?? 'chart'}-${index}`}
          className="chart-deck-skin"
          style={{
            marginTop: 10,
            borderRadius: 10,
            overflow: 'hidden'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '9px 12px 4px' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>
              {chart.title || '说明图'}
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--muted)', border: '1px solid var(--border-soft)', borderRadius: 5, padding: '0 5px' }}>
              {PRESET_LABEL[chart.preset ?? ''] ?? '图'}
            </span>
            <button
              className="icon-btn"
              style={{ marginLeft: 'auto' }}
              title="放大查看"
              onClick={(event) => {
                event.stopPropagation()
                setZoom(chart)
              }}
            >
              <Maximize2 size={12} />
            </button>
          </div>
          <ChartSummary chart={chart} />
          <ChartBody chart={chart} />
          <ChartGuide chart={chart} />
        </div>
      ))}

      {zoom ? (
        <div className="modal-backdrop" onClick={() => setZoom(null)}>
          <div
            className="modal"
            style={{ width: '92vw', maxWidth: 1480, height: '88vh', display: 'flex', flexDirection: 'column' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <div className="modal-title">
                <Maximize2 size={15} />
                <span>{zoom.title || '说明图'}</span>
              </div>
              <button className="icon-btn" onClick={() => setZoom(null)} title="关闭（Esc）">
                <X size={15} />
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
              <div style={{ paddingTop: 10 }}>
                <ChartSummary chart={zoom} />
              </div>
              <div className="chart-deck-skin" style={{ padding: 16, borderRadius: 8, margin: '0 14px' }}>
                <ChartBody chart={zoom} />
              </div>
              <ChartGuide chart={zoom} />
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
