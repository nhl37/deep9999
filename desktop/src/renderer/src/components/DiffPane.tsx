import { tr, tf } from '@shared/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DiffEditor, type DiffOnMount, type MonacoDiffEditor } from '@monaco-editor/react'
import { ChevronDown, ChevronUp, Crosshair, FileDiff, X } from 'lucide-react'
import type { DiffRequest } from '../types'
import { useMonacoTheme } from '../use-theme'

interface DiffPaneProps {
  request: DiffRequest
  onClose: () => void
  onApply?: (request: DiffRequest) => Promise<void>
  onError: (message: string) => void
}

interface DiffMark {
  /** 相对标记条高度的百分比，按真实像素偏移换算 */
  topPct: number
  heightPct: number
  kind: 'added' | 'removed'
  changeIndex: number
  lineNumber: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

const MIN_MARK_PCT = 0.45

const sameMarks = (a: DiffMark[], b: DiffMark[]): boolean =>
  a.length === b.length &&
  a.every((mark, index) => {
    const other = b[index]
    return (
      mark.topPct === other.topPct &&
      mark.heightPct === other.heightPct &&
      mark.kind === other.kind &&
      mark.changeIndex === other.changeIndex &&
      mark.lineNumber === other.lineNumber
    )
  })

/**
 * 单文件内嵌差异视图：直接占用右侧编辑区，inline 模式把增删放在同一列，
 * 不再弹独立窗口，避免「对比窗口」和编辑区来回抢焦点。
 */
export default function DiffPane({
  request,
  onClose,
  onApply,
  onError
}: DiffPaneProps): React.JSX.Element {
  const monacoTheme = useMonacoTheme()
  const [busy, setBusy] = useState(false)
  const [marks, setMarks] = useState<DiffMark[]>([])
  const [changeCount, setChangeCount] = useState(0)
  const [activeChange, setActiveChange] = useState(0)
  const isNew = request.oldContent.length === 0
  const name = request.path.split('/').pop() ?? request.path

  const editorRef = useRef<MonacoDiffEditor | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const revealedRef = useRef(false)
  const mountedRef = useRef(true)
  const timerRef = useRef<number | null>(null)
  const disposablesRef = useRef<Array<{ dispose(): void }>>([])

  const editorOptions = useMemo(
    () => ({
      readOnly: true,
      // 关键：不分左右两栏，增删都在同一文件视图里显示
      renderSideBySide: false,
      automaticLayout: true,
      renderOverviewRuler: false,
      minimap: { enabled: false },
      fontSize: 12.5,
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 }
    }),
    []
  )

  useEffect(() => {
    revealedRef.current = false
    setMarks([])
    setChangeCount(0)
    setActiveChange(0)
  }, [request])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const syncViewport = useCallback((): void => {
    const editor = editorRef.current
    const viewport = viewportRef.current
    if (!editor || !viewport) {
      return
    }
    const modified = editor.getModifiedEditor()
    const scrollHeight = Math.max(1, modified.getScrollHeight())
    const viewHeight = modified.getLayoutInfo().height
    viewport.style.top = `${(modified.getScrollTop() / scrollHeight) * 100}%`
    viewport.style.height = `${clamp((viewHeight / scrollHeight) * 100, 0, 100)}%`
  }, [])

  const recomputeMarks = useCallback((): void => {
    const editor = editorRef.current
    const bar = barRef.current
    if (!editor || !bar) {
      return
    }

    const modified = editor.getModifiedEditor()
    const changes = editor.getLineChanges() ?? []
    const model = modified.getModel()
    const lineCount = Math.max(1, model?.getLineCount() ?? 1)
    const scrollHeight = Math.max(1, modified.getScrollHeight())

    const topOf = (line: number): number =>
      modified.getTopForLineNumber(clamp(line, 1, lineCount), true)

    const rowHeight = (() => {
      const a = modified.getTopForLineNumber(1, false)
      const b = modified.getTopForLineNumber(Math.min(2, lineCount), false)
      return b > a ? b - a : 18
    })()

    const next: DiffMark[] = []
    const pushMark = (
      startLine: number,
      endLine: number,
      kind: 'added' | 'removed',
      changeIndex: number
    ): void => {
      const start = clamp(startLine, 1, lineCount)
      const end = clamp(Math.max(startLine, endLine), start, lineCount)
      const y1 = topOf(start)
      const y2 = end + 1 <= lineCount ? topOf(end + 1) : y1 + (end - start + 1) * rowHeight
      const heightPx = Math.max(rowHeight * 0.6, y2 - y1)
      next.push({
        topPct: clamp((y1 / scrollHeight) * 100, 0, 99.8),
        heightPct: Math.max(MIN_MARK_PCT, (heightPx / scrollHeight) * 100),
        kind,
        changeIndex,
        lineNumber: start
      })
    }

    changes.forEach((change, index) => {
      if (change.modifiedEndLineNumber > 0) {
        pushMark(
          change.modifiedStartLineNumber || 1,
          change.modifiedEndLineNumber,
          'added',
          index
        )
      }
      if (change.modifiedStartLineNumber === 0 && change.originalEndLineNumber > 0) {
        pushMark(
          change.originalStartLineNumber || 1,
          change.originalEndLineNumber,
          'removed',
          index
        )
      }
    })

    setMarks((prev) => (sameMarks(prev, next) ? prev : next))
    setChangeCount(changes.length)
    syncViewport()
  }, [syncViewport])

  const revealChange = useCallback(
    (index: number): void => {
      const editor = editorRef.current
      if (!editor) {
        return
      }
      const changes = editor.getLineChanges() ?? []
      if (changes.length === 0) {
        return
      }

      const target = clamp(index, 0, changes.length - 1)
      const change = changes[target]
      const modified = editor.getModifiedEditor()
      const lineCount = Math.max(1, modified.getModel()?.getLineCount() ?? 1)
      const line = clamp(
        change.modifiedStartLineNumber || change.originalStartLineNumber || 1,
        1,
        lineCount
      )

      editor.layout()
      const top = modified.getTopForLineNumber(line, true)
      const viewHeight = modified.getLayoutInfo().height
      modified.setScrollTop(Math.max(0, top - viewHeight * 0.2))
      modified.setPosition({ lineNumber: line, column: 1 })

      setActiveChange(target)
      syncViewport()
    },
    [syncViewport]
  )

  const handleMount: DiffOnMount = (editor): void => {
    editorRef.current = editor

    const onDiff = (): void => {
      if (!mountedRef.current || editorRef.current !== editor) {
        return
      }
      recomputeMarks()
      if (!revealedRef.current && (editor.getLineChanges()?.length ?? 0) > 0) {
        revealedRef.current = true
        requestAnimationFrame(() => requestAnimationFrame(() => revealChange(0)))
      }
    }

    disposablesRef.current.push(
      editor.getModifiedEditor().onDidScrollChange(() => syncViewport()),
      editor.onDidUpdateDiff(onDiff)
    )
    onDiff()
    timerRef.current = window.setTimeout(onDiff, 160)
  }

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) {
      return
    }
    const observer = new ResizeObserver(() => {
      requestAnimationFrame(recomputeMarks)
    })
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [recomputeMarks])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      disposablesRef.current.forEach((item) => item.dispose())
      disposablesRef.current = []
      editorRef.current = null
    }
  }, [])

  const handleBarClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const editor = editorRef.current
    const bar = barRef.current
    if (!editor || !bar) {
      return
    }
    const rect = bar.getBoundingClientRect()
    const ratio = clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1)
    const modified = editor.getModifiedEditor()
    const scrollHeight = Math.max(1, modified.getScrollHeight())
    const viewHeight = modified.getLayoutInfo().height
    modified.setScrollTop(
      clamp(ratio * scrollHeight - viewHeight / 2, 0, Math.max(0, scrollHeight - viewHeight))
    )
    syncViewport()
  }

  const apply = async (): Promise<void> => {
    if (!onApply) {
      return
    }
    setBusy(true)
    try {
      await onApply(request)
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="editor-pane diff-pane">
      <div className="tabs">
        <div className="tab active" title={request.path}>
          <FileDiff size={13} className="icon-file" />
          <span className="tab-name">{name}</span>
          <button className="tab-close" title={tr('关闭（Esc）')} onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="diff-pane-bar">
        <div className="diff-pane-heading">
          <span className="diff-pane-title">{request.title}</span>
          <span className="badge">
            {request.readOnly ? '只读对比' : isNew ? '新建文件' : '修改文件'}
          </span>
          <code className="diff-pane-path">{request.path}</code>
        </div>
        <div className="diff-pane-tools">
          {changeCount > 0 ? (
            <div className="diff-nav">
              <button
                className="icon-btn"
                disabled={activeChange <= 0}
                onClick={() => revealChange(activeChange - 1)}
                title={tr('上一处修改')}
              >
                <ChevronUp size={14} />
              </button>
              <span className="diff-nav-count">
                {Math.min(activeChange + 1, changeCount)} / {changeCount}
              </span>
              <button
                className="icon-btn"
                disabled={activeChange >= changeCount - 1}
                onClick={() => revealChange(activeChange + 1)}
                title={tr('下一处修改')}
              >
                <ChevronDown size={14} />
              </button>
              <button className="icon-btn" onClick={() => revealChange(0)} title={tr('回到第一处修改')}>
                <Crosshair size={14} />
              </button>
            </div>
          ) : (
            <span className="muted small">{tr('没有差异')}</span>
          )}
          {request.readOnly ? (
            <button className="btn ghost" onClick={onClose}>
              {tr('关闭')}
            </button>
          ) : (
            <>
              <button className="btn ghost" disabled={busy} onClick={onClose}>
                {tr('取消')}
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void apply()}>
                {busy ? '写入中…' : '写入文件'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="diff-wrap" ref={wrapRef}>
        <div className="diff-editor-host">
          <DiffEditor
            original={request.oldContent}
            modified={request.newContent}
            language={request.language}
            theme={monacoTheme}
            onMount={handleMount}
            options={editorOptions}
          />
        </div>
        <div
          className="diff-marker-bar"
          ref={barRef}
          onClick={handleBarClick}
          title={tr('点击跳转到对应位置')}
        >
          <div className="diff-marker-viewport" ref={viewportRef} />
          {marks.map((mark, index) => (
            <div
              key={`${mark.changeIndex}-${mark.kind}-${index}`}
              className={`diff-mark ${mark.kind}`}
              style={{ top: `${mark.topPct}%`, height: `${mark.heightPct}%` }}
              onClick={(event) => {
                event.stopPropagation()
                revealChange(mark.changeIndex)
              }}
              title={`第 ${mark.changeIndex + 1} 处修改 · 第 ${mark.lineNumber} 行`}
            />
          ))}
        </div>
      </div>

      <div className="diff-pane-foot muted small">
        {request.note ??
          (request.readOnly
            ? '内容来自历史快照，仅供查看，不会改动项目文件。'
            : '上方为原文件内容，新增/删除标记在行内显示；确认后写入项目文件。')}
      </div>
    </div>
  )
}
