import { useEffect, useMemo, useRef, useState } from 'react'
import { Bug, Clipboard, Trash2, X } from 'lucide-react'
import type { DebugState } from '@shared/types'

interface DebugDrawerProps {
  onClose: () => void
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void
}

export default function DebugDrawer({ onClose, onToast }: DebugDrawerProps): React.JSX.Element {
  const [log, setLog] = useState('')
  const [verbose, setVerbose] = useState(false)
  const [autoScroll, setAutoScroll] = useState(true)
  const areaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let disposed = false
    void window.api.debug.get().then((state: DebugState) => {
      if (!disposed) {
        setLog(state.text)
        setVerbose(state.verboseSse)
      }
    })
    const unsubscribe = window.api.debug.onLine((line) => {
      setLog((prev) => {
        const next = `${prev}${line}\n`
        return next.length > 400_000 ? next.slice(next.length - 300_000) : next
      })
    })
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (autoScroll && areaRef.current) {
      areaRef.current.scrollTop = areaRef.current.scrollHeight
    }
  }, [log, autoScroll])

  const copyAll = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(log)
      onToast('调试日志已复制', 'success')
    } catch {
      onToast('复制失败', 'error')
    }
  }

  const toggleVerbose = async (next: boolean): Promise<void> => {
    setVerbose(next)
    await window.api.debug.setVerboseSse(next)
  }

  const title = useMemo(() => 'AI 通信调试', [])

  return (
    <div className="debug-drawer">
      <div className="debug-head">
        <div className="debug-title">
          <Bug size={14} />
          <span>{title}</span>
        </div>
        <div className="debug-actions">
          <label className="check-inline">
            <input
              type="checkbox"
              checked={verbose}
              onChange={(event) => void toggleVerbose(event.target.checked)}
            />
            SSE 原始数据
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(event) => setAutoScroll(event.target.checked)}
            />
            自动滚动
          </label>
          <button
            className="mini-btn"
            onClick={() => {
              void window.api.debug.clear().then(() => setLog(''))
            }}
          >
            <Trash2 size={12} /> 清空
          </button>
          <button className="mini-btn" onClick={() => void copyAll()}>
            <Clipboard size={12} /> 复制全部
          </button>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={14} />
          </button>
        </div>
      </div>
      <textarea ref={areaRef} className="debug-log" readOnly value={log} spellCheck={false} />
    </div>
  )
}
