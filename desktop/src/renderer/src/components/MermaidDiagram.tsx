import { useEffect, useId, useState } from 'react'
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { tr } from '@shared/i18n'
import { THEME_CHANGE_EVENT } from '@shared/theme'

let renderSeq = 0
const initializedThemes = new Set<string>()
/** 单张图最长等待：超时按失败处理回显源码，不让界面永久卡在「正在渲染图…」。 */
const RENDER_TIMEOUT_MS = 8000
/** mermaid 不支持并发 render，排队串行执行，否则后一张会拿到前一张的测量容器。 */
let renderChain: Promise<unknown> = Promise.resolve()

/**
 * 已渲染好的 SVG 缓存：父级重渲染导致组件卸载重挂时（点「对比改前」「项目信息」等），
 * 首帧直接拿回图，不会再先闪一下「正在渲染图…」。key 带主题，切主题仍重新渲染。
 */
const SVG_CACHE_LIMIT = 50
const svgCache = new Map<string, string>()

function svgCacheKey(code: string, theme: string): string {
  return `${theme}\u0000${code}`
}

function readSvgCache(key: string): string {
  return svgCache.get(key) ?? ''
}

function writeSvgCache(key: string, svg: string): void {
  svgCache.delete(key)
  svgCache.set(key, svg)
  while (svgCache.size > SVG_CACHE_LIMIT) {
    const oldest = svgCache.keys().next().value
    if (oldest === undefined) {
      break
    }
    svgCache.delete(oldest)
  }
}

/**
 * 删除 mermaid 留在 body 上的临时测量节点。
 * 它在 render 期间存在，成功时由 mermaid 自己移除；抛错或卡住时会残留，
 * 因为没有定位父级、自带 position:absolute，就会贴在窗口左下角显示节点文字。
 */
function cleanupStray(id: string): void {
  if (typeof document === 'undefined') {
    return
  }
  for (const prefix of ['', 'd', 'i', 'm']) {
    document.getElementById(`${prefix}${id}`)?.remove()
  }
}

/** 启动后第一次渲染前清一次历史残留：已经贴在窗口上的碎块不用重启就会消失。 */
let straySwept = false
function sweepStray(): void {
  if (straySwept || typeof document === 'undefined') {
    return
  }
  straySwept = true
  for (const node of Array.from(document.body.children)) {
    if (node.id !== 'root' && /^[dim]?mermaid-/.test(node.id)) {
      node.remove()
    }
  }
}

/** mermaid 是重依赖：按需动态加载，避免拖慢聊天首屏。 */
async function renderMermaid(
  code: string,
  theme: 'dark' | 'default',
  id: string
): Promise<string> {
  sweepStray()
  const run = async (): Promise<string> => {
    const mermaid = (await import('mermaid')).default
    if (!initializedThemes.has(theme)) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // 语法错误时让 render 抛错、由我们自己显示源码，避免 mermaid 往页面里插错误图。
        suppressErrorRendering: true,
        theme
      })
      initializedThemes.add(theme)
    }
    try {
      const rendered = await Promise.race([
        mermaid.render(id, code),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new Error(tr('Mermaid 渲染超时'))), RENDER_TIMEOUT_MS)
        })
      ])
      return rendered.svg
    } finally {
      cleanupStray(id)
    }
  }
  const task = renderChain.then(run, run)
  renderChain = task.catch(() => undefined)
  return task
}

/** 聊天里渲染 ```mermaid 代码块；失败时退回显示源码，不让整条回答崩掉。 */
export default function MermaidDiagram({
  code,
  streaming = false,
  showSource = false
}: {
  code: string
  /** 回答还在流式生成：代码每帧都在变，先别渲染，避免图反复塌陷/撑开。 */
  streaming?: boolean
  /** 图下方额外给一段可展开的源码（只读场景用，聊天区默认不传）。 */
  showSource?: boolean
}): React.JSX.Element {
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [theme, setTheme] = useState<'dark' | 'default'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default'
  )
  const [svg, setSvg] = useState(() => readSvgCache(svgCacheKey(code, theme)))
  const [error, setError] = useState('')
  /** 放大弹层：1 表示铺满弹层宽度，往上是按倍率继续放大（横向滚动看细节）。 */
  const [zoom, setZoom] = useState(1)
  const [zoomed, setZoomed] = useState(false)

  useEffect(() => {
    if (!zoomed) {
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setZoomed(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomed])

  useEffect(() => {
    const onThemeChange = (): void => {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default')
    }
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange)
  }, [])

  useEffect(() => {
    // 流式期间代码还不完整：每变一次就清空重渲会让高度反复塌陷、撑开，
    // 视口跟着上下抖。等这一轮结束（streaming=false）再一次性渲染。
    if (streaming) {
      return
    }
    let cancelled = false
    const key = svgCacheKey(code, theme)
    const cached = readSvgCache(key)
    // 同一段图、同一主题已经渲染过：直接复用，不再清空重渲。
    if (cached) {
      setSvg(cached)
      setError('')
      return () => {
        cancelled = true
      }
    }
    renderSeq += 1
    const id = `mermaid-${baseId}-${renderSeq}`
    setSvg('')
    setError('')
    void renderMermaid(code, theme, id)
      .then((markup) => {
        if (!cancelled) {
          writeSvgCache(key, markup)
          setSvg(markup)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
      // 卸载后才渲染完的情况：超时兜底之后再清一次，防止临时节点留在 body 上。
      window.setTimeout(() => cleanupStray(id), RENDER_TIMEOUT_MS + 50)
    }
  }, [code, theme, baseId, streaming])

  if (error) {
    return (
      <div className="mermaid-block">
        <div className="mermaid-error" title={error}>
          {tr('Mermaid 渲染失败，已显示源码')}
        </div>
        <pre className="mermaid-source">
          <code>{code}</code>
        </pre>
      </div>
    )
  }
  if (!svg) {
    return (
      <div className="mermaid-block">
        {/* 固定占位高度：没有它时这块只有一行字，图渲染完高度暴涨，页面就跳一下 */}
        <div
          className="mermaid-loading"
          style={{
            minHeight: 180,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          {tr('正在渲染图…')}
        </div>
      </div>
    )
  }
  return (
    <div className="mermaid-block">
      <div
        className="mermaid-diagram"
        title={tr('点击放大')}
        onClick={() => {
          setZoom(1)
          setZoomed(true)
        }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {showSource ? (
        <details className="mermaid-source-toggle">
          <summary>{tr('查看源码')}</summary>
          <pre className="mermaid-source">
            <code>{code}</code>
          </pre>
        </details>
      ) : null}
      {zoomed ? (
        <div className="modal-backdrop" onClick={() => setZoomed(false)}>
          <div
            className="modal"
            style={{
              width: '92vw',
              maxWidth: 1480,
              height: '88vh',
              display: 'flex',
              flexDirection: 'column'
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <div className="modal-title">
                <Maximize2 size={15} />
                <span>{tr('流程图')}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  className="icon-btn"
                  title={tr('缩小')}
                  onClick={() => setZoom((v) => Math.max(0.5, Math.round((v - 0.25) * 100) / 100))}
                >
                  <ZoomOut size={15} />
                </button>
                <span style={{ fontSize: 11, color: 'var(--muted)', minWidth: 40, textAlign: 'center' }}>
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  className="icon-btn"
                  title={tr('放大')}
                  onClick={() => setZoom((v) => Math.min(4, Math.round((v + 0.25) * 100) / 100))}
                >
                  <ZoomIn size={15} />
                </button>
                <button className="icon-btn" title={tr('适应宽度')} onClick={() => setZoom(1)}>
                  <span style={{ fontSize: 11 }}>{tr('适应')}</span>
                </button>
                <button className="icon-btn" onClick={() => setZoomed(false)} title={tr('关闭（Esc）')}>
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="mermaid-zoom-body" onClick={() => setZoomed(false)}>
              <div
                className="mermaid-zoom"
                style={{ width: `${zoom * 100}%` }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
