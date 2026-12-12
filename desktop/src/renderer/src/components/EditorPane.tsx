import { tr, tf } from '@shared/i18n'
import Editor, { type OnMount } from '@monaco-editor/react'
import { FileCode2, FolderOpen, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { editor as MonacoApi } from 'monaco-editor'
import type { EditorTab } from '../types'
import { useMonacoTheme } from '../use-theme'

type MonacoEditor = Parameters<OnMount>[0]

interface EditorPaneProps {
  tabs: EditorTab[]
  activePath: string | null
  hasProject: boolean
  onActivate: (path: string) => void
  onClose: (path: string) => void
  onChange: (path: string, value: string) => void
  onOpenFolder: () => void
  /** 收起整个代码子窗口。 */
  onClosePane: () => void
  /** 由外层统一渲染标签栏时，组件内不再重复画一行。 */
  hideTabs?: boolean
  /** 打开文件后要定位并标记的行；token 变化时即使同一文件也会重新定位。 */
  reveal?: RevealRequest | null
}

interface RevealRequest {
  path: string
  /** 第一处行号，用于光标位置。 */
  line: number
  /** 引用里提到的全部行号（`a.ts:45,46`）；缺省时只标记 line。 */
  lines?: number[]
  token: number
}

/** 整行标记：淡黄底 + 左侧竖条，颜色跟随主题（见 styles.css）。 */
const MARK_OPTIONS = {
  isWholeLine: true,
  className: 'editor-line-mark',
  linesDecorationsClassName: 'editor-line-mark-gutter'
}

/** 把请求里的行号收敛成合法、去重、升序；超出文件实际行数的丢掉。 */
function targetLines(editor: MonacoEditor, request: RevealRequest): number[] {
  const max = editor.getModel()?.getLineCount() ?? 0
  if (!max) {
    return []
  }
  const raw = request.lines?.length ? request.lines : [request.line]
  const wanted = raw
    .map((value) => Math.round(value))
    .filter((value) => value >= 1 && value <= max)
  return [...new Set(wanted)].sort((a, b) => a - b)
}

/** 面板展开后布局还会再变一段时间的窗口，超过就不再抢滚动。 */
const STABLE_WINDOW_MS = 1200

/** 目标行是否真的落在视口里；滚动被布局重排清零时这里会是 false。 */
function isLineVisible(editor: MonacoEditor, line: number): boolean {
  const ranges = editor.getVisibleRanges()
  if (ranges.length === 0) {
    return false
  }
  return ranges.some((range) => line >= range.startLineNumber && line <= range.endLineNumber)
}

/**
 * 真正滚动 + 标记。
 * 容器刚显示时高度还是 0，这时 revealLineInCenter 会被静默丢掉；
 * 布局随后再变（面板从 0 展开到实际宽度）也会把滚动清零，所以滚完还要确认目标行可见。
 */
function applyReveal(
  editor: MonacoEditor,
  collectionRef: { current: MonacoApi.IEditorDecorationsCollection | null },
  request: RevealRequest
): 'ok' | 'retry' {
  if (editor.getLayoutInfo().height <= 0) {
    return 'retry'
  }
  const lines = targetLines(editor, request)
  if (lines.length === 0) {
    return 'retry'
  }
  const marks = lines.map((line) => ({
    range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
    options: MARK_OPTIONS
  }))
  collectionRef.current?.clear()
  collectionRef.current = editor.createDecorationsCollection(marks)
  editor.revealRangeInCenter({
    startLineNumber: lines[0],
    startColumn: 1,
    endLineNumber: lines[lines.length - 1],
    endColumn: 1
  })
  editor.setPosition({ lineNumber: lines[0], column: 1 })
  if (!isLineVisible(editor, lines[0])) {
    return 'retry'
  }
  editor.focus()
  return 'ok'
}

export default function EditorPane({
  tabs,
  activePath,
  hasProject,
  onActivate,
  onClose,
  onChange,
  onOpenFolder,
  onClosePane,
  hideTabs = false,
  reveal = null
}: EditorPaneProps): React.JSX.Element {
  const active = tabs.find((tab) => tab.path === activePath) ?? null
  const activePathKey = active?.path ?? null
  const monacoTheme = useMonacoTheme()
  const editorRef = useRef<MonacoEditor | null>(null)
  /** 当前这批整行标记；下次跳转时替换，切文件因编辑器重建自动消失。 */
  const marksRef = useRef<MonacoApi.IEditorDecorationsCollection | null>(null)
  /** 上次成功应用时的 token 与布局尺寸：布局随后再变就要重新对齐。 */
  const appliedRef = useRef<{ token: number; width: number; height: number } | null>(null)
  /** 待执行的定位动作，编辑器布局变化时用它提前重试。 */
  const retryRef = useRef<(() => void) | null>(null)
  /** 成功之后的布局校正：面板展开等重排会让滚动失效。 */
  const settleRef = useRef<(() => void) | null>(null)

  // 切换文件时 Editor 会按 key 重建，所以定位只能挂在 layout 就绪之后。
  const handleMount: OnMount = (editor) => {
    editorRef.current = editor
    marksRef.current = null
    // 新编辑器实例上没有旧标记，允许同一个 token 重新标一次。
    appliedRef.current = null
    editor.onDidLayoutChange(() => settleRef.current?.())
    retryRef.current?.()
  }

  // 只跟随揭示请求和文件路径：正文编辑会换 active 对象，不能因此反复滚动。
  useEffect(() => {
    if (!reveal || !activePathKey || reveal.path !== activePathKey) {
      return
    }
    let cancelled = false
    let timer = 0
    let tries = 0
    const startedAt = Date.now()
    const attempt = (): void => {
      if (cancelled) {
        return
      }
      const editor = editorRef.current
      if (editor) {
        try {
          if (applyReveal(editor, marksRef, reveal) === 'ok') {
            const layout = editor.getLayoutInfo()
            appliedRef.current = { token: reveal.token, width: layout.width, height: layout.height }
            retryRef.current = null
            return
          }
        } catch {
          // 编辑器还没 ready，等下一次 layout 变化或重试
        }
      }
      // 面板刚展开时高度要等一两次测量，最多重试 ~5s，不做无限轮询。
      if (tries++ < 80) {
        timer = window.setTimeout(attempt, 60)
      }
    }
    retryRef.current = attempt
    // 布局变化：还没成功就继续试；成功过但尺寸变了（面板展开 0→实际宽度）就重新对齐。
    settleRef.current = () => {
      if (cancelled) {
        return
      }
      const editor = editorRef.current
      const record = appliedRef.current
      if (!editor || !record || record.token !== reveal.token) {
        attempt()
        return
      }
      const layout = editor.getLayoutInfo()
      if (layout.width === record.width && layout.height === record.height) {
        return
      }
      if (Date.now() - startedAt > STABLE_WINDOW_MS) {
        return
      }
      appliedRef.current = null
      tries = 0
      window.clearTimeout(timer)
      attempt()
    }
    attempt()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      retryRef.current = null
      settleRef.current = null
    }
  }, [reveal, activePathKey])

  return (
    <div className="editor-pane">
      {hideTabs ? null : (
      <div className="tabs">
        {tabs.map((tab) => {
          const dirty = tab.content !== tab.savedContent
          const name = tab.path.split('/').pop() ?? tab.path
          return (
            <div
              key={tab.path}
              className={`tab${tab.path === activePath ? ' active' : ''}`}
              title={tab.path}
              onClick={() => onActivate(tab.path)}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  onClose(tab.path)
                }
              }}
            >
              <FileCode2 size={13} className="icon-file" />
              <span className="tab-name">{name}</span>
              {dirty ? <span className="dirty-dot" /> : null}
              <button
                className="tab-close"
                title={tr('关闭')}
                onClick={(event) => {
                  event.stopPropagation()
                  onClose(tab.path)
                }}
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
        <button className="tabs-pane-close" title={tr('收起代码窗口')} onClick={onClosePane}>
          <X size={13} />
        </button>
      </div>
      )}
      <div className="editor-body">
        {active ? (
          <>
            <div className="breadcrumb">{active.path}</div>
            <div className="monaco-wrap">
              <Editor
                key={active.path}
                path={active.path}
                language={active.language}
                value={active.content}
                theme={monacoTheme}
                onMount={handleMount}
                onChange={(value) => onChange(active.path, value ?? '')}
                options={{
                  fontSize: 13,
                  fontFamily:
                    "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
                  minimap: { enabled: false },
                  automaticLayout: true,
                  scrollBeyondLastLine: false,
                  smoothScrolling: true,
                  cursorBlinking: 'smooth',
                  tabSize: 2,
                  renderWhitespace: 'selection',
                  padding: { top: 10, bottom: 10 },
                  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 }
                }}
              />
            </div>
          </>
        ) : (
          <div className="welcome">
            <div className="welcome-logo">D9</div>
            <h1>{tr('Deep9999 工作台')}</h1>
            <p className="muted">
              {tr('AI 编程助手，支持项目浏览、代码编辑、工具调用与差异应用。')}
            </p>
            <div className="welcome-actions">
              <button className="btn primary" onClick={onOpenFolder}>
                <FolderOpen size={15} /> {tr('打开项目文件夹')}
              </button>
            </div>
            {!hasProject ? (
              <p className="muted small">{tr('打开一个文件夹后，可以在这里查看和编辑代码。')}</p>
            ) : (
              <div className="shortcuts">
                <div>
                  <kbd>Ctrl</kbd> + <kbd>O</kbd> {tr('打开文件夹')}
                </div>
                <div>
                  <kbd>Ctrl</kbd> + <kbd>S</kbd> {tr('保存当前文件')}
                </div>
                <div>
                  <kbd>Ctrl</kbd> + <kbd>N</kbd> {tr('新建会话')}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
