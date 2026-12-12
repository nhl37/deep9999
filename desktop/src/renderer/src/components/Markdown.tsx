import { useMemo, useRef } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import CodeBlock from './CodeBlock'
import MermaidDiagram from './MermaidDiagram'
import UiPreview from './UiPreview'
import { FILE_REF_PATTERN, parseLineSpec } from './fileRef'
import type { OpenFileHandler, Toast } from '../types'

interface MarkdownProps {
  content: string
  /** 只有能写盘的宿主才传；不传时代码块只保留复制按钮。 */
  onApplyCode?: (path: string, code: string) => void
  onToast?: (text: string, tone?: Toast['tone']) => void
  /** 回答里出现文件引用时点开对应文件；没有这个回调就按普通文本渲染。 */
  onOpenFile?: OpenFileHandler
  /** 回答还在流式生成：透传给 mermaid 块，先不渲染图，避免高度反复塌陷。 */
  streaming?: boolean
  /** 图下方额外给一段可展开的 Mermaid 源码（修改日志等只读场景用）。 */
  mermaidSource?: boolean
}

/** 只认常见源码 / 文本 / 配置后缀，避免把 a.b 这类普通标识符误判成文件。 */
const FILE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'java', 'kt', 'kts',
  'groovy', 'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'scala',
  'sql', 'xml', 'gradle', 'properties', 'yml', 'yaml', 'json', 'md', 'txt', 'html', 'css',
  'scss', 'less', 'sh', 'bat', 'ini', 'cfg', 'conf', 'toml', 'lock', 'env'
])

/** 文件引用：行号取第一处用于定位，lines 保留全部行号供标题展示。 */
export interface FileRef {
  path: string
  line?: number
  lines?: number[]
}

function buildFileRef(path: string, spec: string | undefined): FileRef {
  const lines = parseLineSpec(spec)
  return { path, line: lines[0], lines: lines.length ? lines : undefined }
}

/**
 * 解析行内代码里的文件引用：`src/a.ts`、`a.ts:12`、`a.ts:45,46`、`a.ts:45-48`、`a.ts#L12`。
 * 返回 path + 可选行号；不像文件路径就返回 null。
 */
export function parseFileRef(text: string): FileRef | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }
  const match = FILE_REF_PATTERN.exec(trimmed)
  if (!match) {
    return null
  }
  const path = match[1].replace(/^\.\//, '')
  if (!path.includes('/')) {
    const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
    if (!ext || !FILE_EXTENSIONS.has(ext)) {
      return null
    }
  }
  return buildFileRef(path, match[2] ?? match[3])
}

/** 标题里原样展示全部行号，点击仍只定位第一处。 */
function refTitle(ref: FileRef): string {
  return ref.lines?.length ? `${ref.path}:${ref.lines.join(',')}` : ref.path
}

/** Markdown 链接指向相对路径时交给宿主打开，外部链接仍走浏览器。 */
function parseLinkPath(href: string | undefined): FileRef | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('#')) {
    return null
  }
  const [rawPath, rawLine] = href.split('#L')
  const path = rawPath.replace(/^\.\//, '')
  if (!path) {
    return null
  }
  return buildFileRef(path, rawLine)
}

export default function Markdown({
  content,
  onApplyCode,
  onToast,
  onOpenFile,
  streaming = false,
  mermaidSource = false
}: MarkdownProps): React.JSX.Element {
  /**
   * 回调统一走 ref：components 里的渲染函数身份必须稳定，否则父级任何一次 setState
   * （点「对比改前」「项目信息」等）都会重建 components，React 把 <MermaidDiagram> 当成
   * 另一个组件卸载重挂，流程图先消失再出现，CodeBlock 的按钮状态也跟着闪。
   */
  const propsRef = useRef({ onApplyCode, onToast, onOpenFile, streaming, mermaidSource })
  propsRef.current = { onApplyCode, onToast, onOpenFile, streaming, mermaidSource }

  const components = useMemo<Components>(
    () => ({
      pre: ({ children }) => <>{children}</>,
      code: ({ className, children }) => {
        const text = (Array.isArray(children) ? children.join('') : String(children ?? '')).replace(
          /\n$/,
          ''
        )
        const language = /language-([\w-]+)/.exec(className ?? '')?.[1] ?? ''
        // 修改方案里的流程图直接渲染成 SVG；出错时组件内部退回源码。
        if (language.toLowerCase() === 'mermaid') {
          // streaming 也从 ref 读：components 是空依赖缓存的，直接用闭包里的值会停在首帧
          return (
            <MermaidDiagram
              code={text}
              streaming={propsRef.current.streaming}
              showSource={propsRef.current.mermaidSource}
            />
          )
        }
        // 画面变化确认：渲染成按应用样式排出来的真实画面；流式未写完时先看源码，避免 iframe 反复重挂。
        if (language.toLowerCase() === 'ui' && !propsRef.current.streaming) {
          return <UiPreview code={text} />
        }
        if (language || text.includes('\n')) {
          return (
            <CodeBlock
              language={language}
              code={text}
              onApply={propsRef.current.onApplyCode}
              onToast={propsRef.current.onToast}
              onOpenFile={propsRef.current.onOpenFile}
            />
          )
        }
        const openFile = propsRef.current.onOpenFile
        const ref = openFile ? parseFileRef(text) : null
        if (ref && openFile) {
          return (
            <button
              type="button"
              className="inline-code file-ref"
              title={`打开 ${refTitle(ref)}`}
              onClick={() =>
                openFile(ref.path, ref.lines?.length ? { line: ref.lines[0], lines: ref.lines } : undefined)
              }
            >
              {children}
            </button>
          )
        }
        return <code className="inline-code">{children}</code>
      },
      a: ({ href, children }) => {
        const openFile = propsRef.current.onOpenFile
        const ref = openFile ? parseLinkPath(href) : null
        if (ref && openFile) {
          return (
            <button
              type="button"
              className="md-file-link"
              title={`打开 ${refTitle(ref)}`}
              onClick={() =>
                openFile(ref.path, ref.lines?.length ? { line: ref.lines[0], lines: ref.lines } : undefined)
              }
            >
              {children}
            </button>
          )
        }
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        )
      }
    }),
    []
  )

  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
