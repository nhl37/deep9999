import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import { THEME_CHANGE_EVENT } from '@shared/theme'
import appCss from '../styles.css?inline'

/**
 * 画面变化确认用的「改后画面」：```ui 块里是界面的 HTML 结构，这里把它塞进
 * 独立 iframe，注入应用当前这套 styles.css，于是看到的就是按真实样式排出来的画面，
 * 而不是字符画的框。iframe 只给 allow-same-origin（允许父窗口量高度），不给
 * allow-scripts，块里的脚本、事件属性、外部资源一律不执行/不加载。
 */
interface UiPreviewProps {
  code: string
}

/** ```ui 块首行的画布声明：<!-- canvas: 360x80 --> 或 <!-- canvas: full -->；不写则按内容自适应高度。 */
function parseCanvasMeta(code: string): { width: number; height: number } | 'full' | null {
  const match = /^\s*<!--\s*canvas:\s*(full|\d{1,4}\s*[x×]\s*\d{1,4})\s*-->/i.exec(code)
  if (!match) return null
  const value = match[1].trim()
  if (/^full$/i.test(value)) return 'full'
  const [width, height] = value.split(/[x×]/).map((part) => Number(part.trim()))
  return width > 0 && height > 0 ? { width, height } : null
}

/** 预览文档的补丁：主样式里 body 是整屏布局（height:100%、overflow:hidden），预览里要还原成随内容增高。 */
const PREVIEW_CSS = `
html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; }
body { padding: 14px !important; background: transparent !important; }
* { cursor: default !important; }
::-webkit-scrollbar { width: 0; height: 0; }
/* 侧栏条目按真实侧栏宽度渲染，间距交给条目自身，避免再缩一圈导致更早折行 */
body.ui-preview-narrow { padding: 0 !important; }
/* 片段里的图标常写成空 <svg></svg>，没有尺寸会按默认 300×150 撑开，挤掉整行布局 */
svg:not([viewBox]):not([width]):not([height]) { width: 1em !important; height: 1em !important; background: none !important; border-radius: 0 !important; }
`

/** 真实窗口画布：保留应用整屏布局，按窗口尺寸渲染后整体缩放，不再随内容增高。 */
const CANVAS_CSS = `
* { cursor: default !important; }
::-webkit-scrollbar { width: 0; height: 0; }
svg:not([viewBox]):not([width]):not([height]) { width: 1em !important; height: 1em !important; background: none !important; border-radius: 0 !important; }
`

/** 这些块在应用里位于左侧栏：片段往往只写行本身，不按侧栏宽度排版就看不出折行与省略号。 */
const SIDEBAR_ROOT_CLASSES = new Set([
  'sidebar',
  'session-list',
  'session-row',
  'session-modification',
  'session-modification-list',
  'session-modification-row',
  'collected-scroll',
  'collected-group',
  'collected-item'
])

function isSidebarSnippet(code: string): boolean {
  const doc = new DOMParser().parseFromString(`<div id="__ui_preview_root">${code}</div>`, 'text/html')
  const first = doc.getElementById('__ui_preview_root')?.firstElementChild
  return first ? Array.from(first.classList).some((name) => SIDEBAR_ROOT_CLASSES.has(name)) : false
}

/** 侧栏当前宽度：跟用户拖动后的实际宽度一致，取不到就按默认 264。 */
function sidebarWidth(): number {
  const sidebar = document.querySelector('.sidebar')
  const width = sidebar ? Number.parseFloat(getComputedStyle(sidebar).getPropertyValue('--sidebar-w')) : NaN
  return Number.isFinite(width) && width > 0 ? width : 264
}

/** 只留静态界面：去掉能执行脚本/发外部请求的节点与属性，内联样式保留（表现改动要用）。 */
function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__ui_preview_root">${html}</div>`, 'text/html')
  const root = doc.getElementById('__ui_preview_root')
  if (!root) return ''
  root.querySelectorAll('script,iframe,object,embed,link,meta,base,audio,video,source,template').forEach((node) =>
    node.remove()
  )
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      if (name.startsWith('on') || ((name === 'href' || name === 'src' || name === 'action') && value.startsWith('javascript:'))) {
        el.removeAttribute(attr.name)
      }
    }
  })
  root.querySelectorAll('style').forEach((style) => {
    style.textContent = (style.textContent ?? '').replace(/@import[^;]*;/gi, '')
  })
  return root.innerHTML
}

function buildSrcDoc(code: string, theme: string, canvasMode: boolean): string {
  const themeAttr = theme ? ` data-theme="${theme}"` : ''
  const narrow = canvasMode ? 0 : isSidebarSnippet(code) ? sidebarWidth() : 0
  const bodyClass = narrow ? ' class="ui-preview-narrow"' : ''
  return [
    '<!doctype html>',
    `<html${themeAttr}><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">`,
    `<style>${appCss}</style><style>${canvasMode ? CANVAS_CSS : PREVIEW_CSS}</style>`,
    `</head><body${bodyClass}>${sanitize(code)}</body></html>`
  ].join('')
}

/** 片段是从整页里截的：补回外层容器、按需拍平固定浮层、给空 path 补坐标，否则预览会缺块/缺连线。 */
function prepareFrame(doc: Document, flatten: boolean): void {
  // 放大浮层单独摘出来写时没有外层 .pi-graph，边颜色/节点/尺寸样式都挂在它下面
  doc.querySelectorAll('.pi-graph-zoom-backdrop').forEach((el) => {
    if (el.closest('.pi-graph') || !el.parentNode) return
    const wrap = doc.createElement('div')
    wrap.className = 'pi-graph'
    el.parentNode.insertBefore(wrap, el)
    wrap.appendChild(el)
  })
  // 输入框片段常只写 .composer-input，缺 .composer 外层时 textarea 的 width:100%
  // 没有参照，会缩成浏览器默认宽度的一小条；补回外层容器按真实输入区宽度渲染。
  Array.from(doc.body.children).forEach((el) => {
    if (!el.classList.contains('composer-input') || el.closest('.composer')) return
    const wrap = doc.createElement('div')
    wrap.className = 'composer'
    el.parentNode?.insertBefore(wrap, el)
    wrap.appendChild(el)
  })
  // 固定定位不占文档高度，自适应模式里只剩标题；真实画布模式保持 fixed，和实际界面一致
  if (flatten) {
    doc.querySelectorAll<HTMLElement>('body *').forEach((el) => {
      if (doc.defaultView?.getComputedStyle(el).position !== 'fixed') return
      el.style.position = 'static'
      el.style.inset = 'auto'
      el.style.maxHeight = 'none'
      el.style.overflow = 'visible'
      el.querySelectorAll<HTMLElement>('*').forEach((child) => {
        child.style.maxHeight = 'none'
      })
    })
  }
  // 片段里的关系图常只写空 <path />，按节点坐标补直线：out 连出去，in 连回中心
  doc.querySelectorAll('svg').forEach((svg) => {
    const nodeGroups = Array.from(svg.querySelectorAll<SVGGElement>('.pi-node-g'))
    if (!nodeGroups.length) return
    const nodes = nodeGroups.map((group) => {
      const circle = group.querySelector('circle')
      return {
        center: group.classList.contains('center'),
        x: Number(circle?.getAttribute('cx') ?? 0),
        y: Number(circle?.getAttribute('cy') ?? 0)
      }
    })
    const center = nodes.find((node) => node.center) ?? nodes[0]
    const others = nodes.filter((node) => node !== center)
    if (!others.length) return
    let index = 0
    svg.querySelectorAll<SVGGElement>('.pi-edge').forEach((edge) => {
      const path = edge.querySelector('path')
      if (!path || path.getAttribute('d')) return
      const outgoing = edge.classList.contains('out')
      const other = others[index++ % others.length]
      const from = outgoing ? center : other
      const to = outgoing ? other : center
      path.setAttribute('d', `M${from.x} ${from.y}L${to.x} ${to.y}`)
      path.setAttribute('fill', 'none')
    })
  })
}

export default function UiPreview({ code }: UiPreviewProps): React.JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(24)
  const [showSource, setShowSource] = useState(false)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? '')
  /** 默认聊天界面就在主窗口里，直接取真实窗口尺寸作为画布。 */
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))

  useEffect(() => {
    const onTheme = (): void => setTheme(document.documentElement.dataset.theme ?? '')
    window.addEventListener(THEME_CHANGE_EVENT, onTheme)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme)
  }, [])

  useEffect(() => {
    const onResize = (): void =>
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  /** 块首行声明的画布尺寸优先；写 full 时用真实窗口尺寸；都没写则按内容测高。 */
  const meta = useMemo(() => parseCanvasMeta(code), [code])
  const canvas = useMemo(() => {
    if (meta === 'full') {
      return viewport.width > 0 && viewport.height > 0
        ? { width: viewport.width, height: viewport.height }
        : null
    }
    return meta
  }, [meta, viewport])
  const canvasMode = canvas !== null
  const [hostWidth, setHostWidth] = useState(0)
  useLayoutEffect(() => {
    const element = hostRef.current
    if (!element) return
    const update = (): void => setHostWidth(element.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [canvasMode])
  const scale = canvas && hostWidth > 0 ? Math.min(1, hostWidth / canvas.width) : 1

  const narrow = useMemo(() => (canvasMode ? 0 : isSidebarSnippet(code) ? sidebarWidth() : 0), [canvasMode, code])
  const srcDoc = useMemo(() => buildSrcDoc(code, theme, canvasMode), [canvasMode, code, theme])

  const measure = (): void => {
    const doc = frameRef.current?.contentDocument
    if (!doc) return
    try {
      prepareFrame(doc, !canvasMode)
    } catch {
      // 片段结构异常时按原样测量，至少不挡住预览
    }
    if (canvasMode) return
    const measured = Math.max(doc.body?.scrollHeight ?? 0, doc.documentElement?.scrollHeight ?? 0)
    if (measured > 0) setHeight(Math.min(Math.max(measured + 2, 24), 640))
  }

  return (
    <div
      className="ui-preview"
      ref={hostRef}
      style={!canvasMode && narrow ? { width: narrow, maxWidth: '100%' } : undefined}
    >
      <div className="ui-preview-head">
        <span className="ui-preview-label">{tr('画面预览')}</span>
        <button type="button" className="mini-btn" onClick={() => setShowSource((value) => !value)}>
          {showSource ? tr('查看画面') : tr('查看源码')}
        </button>
      </div>
      {showSource ? (
        <pre className="ui-preview-source"><code>{code}</code></pre>
      ) : canvas ? (
        <div className="ui-preview-canvas" style={{ height: Math.round(canvas.height * scale) }}>
          <iframe
            ref={frameRef}
            className="ui-preview-frame"
            title={tr('画面预览')}
            sandbox="allow-same-origin"
            srcDoc={srcDoc}
            onLoad={measure}
            style={{
              width: canvas.width,
              height: canvas.height,
              transform: `scale(${scale})`
            }}
          />
        </div>
      ) : (
        <iframe
          ref={frameRef}
          className="ui-preview-frame"
          title={tr('画面预览')}
          sandbox="allow-same-origin"
          srcDoc={srcDoc}
          onLoad={measure}
          style={{ height }}
        />
      )}
    </div>
  )
}
