import { useMemo, useState } from 'react'
import { Check, Clipboard, FileDown } from 'lucide-react'
import hljs from 'highlight.js'
import 'highlight.js/styles/github-dark-dimmed.css'
import type { OpenFileHandler, Toast } from '../types'
import { PATH_LINE_PATTERN, parseLineSpec } from './fileRef'

interface CodeBlockProps {
  language: string
  code: string
  /** 只有能写盘的宿主（聊天区）才传；只读场景不传，头部就不出「应用」。 */
  onApply?: (path: string, code: string) => void
  onToast?: (text: string, tone?: Toast['tone']) => void
  /** 点代码块头部的路径打开文件；带 snippet 时由宿主在正文里找位置。 */
  onOpenFile?: OpenFileHandler
}

const FILE_HINT = /^\s*(?:\/\/|#|--|<!--)\s*file:\s*(.+?)\s*(?:-->)?\s*$/i

/** `// file:` 后面允许跟行号：path:12、path:45,46、path#L12。 */
function splitPathLine(value: string): {
  path: string
  line?: number
  lines?: number[]
} {
  const match = PATH_LINE_PATTERN.exec(value)
  if (!match) {
    return { path: value }
  }
  const lines = parseLineSpec(match[2] ?? match[3])
  return { path: match[1], line: lines[0], lines: lines.length ? lines : undefined }
}

export default function CodeBlock({
  language,
  code,
  onApply,
  onToast,
  onOpenFile
}: CodeBlockProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const parsed = useMemo(() => {
    const lines = code.split('\n')
    const match = FILE_HINT.exec(lines[0] ?? '')
    if (!match) {
      return {
        path: '',
        line: undefined as number | undefined,
        lines: undefined as number[] | undefined,
        body: code
      }
    }
    const ref = splitPathLine(match[1].trim().replace(/^["'`]|["'`]$/g, ''))
    return { path: ref.path, line: ref.line, lines: ref.lines, body: lines.slice(1).join('\n') }
  }, [code])

  const highlighted = useMemo(() => {
    const lang = language.toLowerCase()
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
      }
    } catch {
      // 回退到纯文本
    }
    return escapeHtml(code)
  }, [code, language])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      onToast?.('复制失败', 'error')
    }
  }

  // Markdown 输出是文档而不是代码，实线双层框太重，样式上换成单条虚线（见 styles.css .code-block--md）
  const isDoc = /^(markdown|md)$/i.test(language)

  return (
    <div className={isDoc ? 'code-block code-block--md' : 'code-block'}>
      <div className="code-head">
        <span className="code-lang">{language ? language.toUpperCase() : 'CODE'}</span>
        {parsed.path ? (
          onOpenFile ? (
            <button
              type="button"
              className="code-path clickable"
              title={`打开 ${parsed.lines?.length ? `${parsed.path}:${parsed.lines.join(',')}` : parsed.path}`}
              onClick={() =>
                onOpenFile(
                  parsed.path,
                  parsed.lines?.length
                    ? { line: parsed.lines[0], lines: parsed.lines }
                    : { snippet: parsed.body }
                )
              }
            >
              {parsed.lines?.length
                ? `${parsed.path}:${parsed.lines.join(',')}`
                : parsed.path}
            </button>
          ) : (
            <span className="code-path" title={parsed.path}>
              {parsed.path}
            </span>
          )
        ) : null}
        <span className="code-actions">
          <button className="mini-btn" onClick={() => void copy()} title="复制代码">
            {copied ? <Check size={12} /> : <Clipboard size={12} />}
            {copied ? '已复制' : '复制'}
          </button>
          {onApply ? (
            <button
              className="mini-btn"
              disabled={!parsed.path}
              title={parsed.path ? '与原文件对比后写入' : '代码第一行需写 // file: 相对路径'}
              onClick={() => onApply(parsed.path, parsed.body)}
            >
              <FileDown size={12} />
              应用
            </button>
          ) : null}
        </span>
      </div>
      <pre className="code-body">
        <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
    </div>
  )
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
