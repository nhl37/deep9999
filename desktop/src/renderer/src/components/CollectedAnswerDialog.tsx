import { useEffect, useState } from 'react'
import { Check, Clipboard, FolderOpen, Star, Trash2, X } from 'lucide-react'
import type { CollectedAnswer } from '@shared/types'
import { tr } from '@shared/i18n'
import Markdown from './Markdown'

interface CollectedAnswerDialogProps {
  entry: CollectedAnswer
  onClose: () => void
  onRemove: (entry: CollectedAnswer) => void
  /** 切到原会话并定位到这条提问；原会话已被归档 / 删除时由调用方提示。 */
  onOpenSource: (entry: CollectedAnswer) => void
}

/** 收录详情：看完整回答（Markdown / 代码块可渲染），并可从快照跳回原对话。 */
export default function CollectedAnswerDialog({
  entry,
  onClose,
  onRemove,
  onOpenSource
}: CollectedAnswerDialogProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setCopied(false)
  }, [entry.id])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(entry.answer)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      // 复制失败时不打断阅读，用户可手动选择文本复制
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal collected-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">
            <Star size={15} />
            <span>{tr('收录的回答')}</span>
          </div>
          <button className="icon-btn" onClick={onClose} title={tr('关闭')}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-sub collected-sub">
          <span className={`collected-project${entry.projectRoot ? '' : ' none'}`}>
            {entry.projectName ?? tr('未关联项目')}
          </span>
          <span>{entry.sessionTitle}</span>
          <span className="muted">{new Date(entry.createdAt).toLocaleString('zh-CN')}</span>
          {entry.model ? <span className="muted">{entry.model}</span> : null}
        </div>

        <div className="collected-dialog-scroll">
          {entry.question ? (
            <div className="collected-question">
              <span className="collected-question-label">{tr('问')}</span>
              <p>{entry.question}</p>
            </div>
          ) : null}
          <div className="collected-answer">
            <Markdown content={entry.answer} mermaidSource />
          </div>
        </div>

        <div className="modal-foot">
          <button className="btn ghost collected-remove" onClick={() => onRemove(entry)}>
            <Trash2 size={14} /> {tr('取消收录')}
          </button>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => void copy()}>
              {copied ? <Check size={14} /> : <Clipboard size={14} />}
              {copied ? tr('已复制') : tr('复制回答')}
            </button>
            <button
              className="btn ghost"
              onClick={() => onOpenSource(entry)}
              title={tr('切换到原会话并定位到这条提问')}
            >
              <FolderOpen size={14} /> {tr('打开原对话')}
            </button>
            <button className="btn primary" onClick={onClose}>
              {tr('关闭')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
