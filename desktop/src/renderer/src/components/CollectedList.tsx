import { Star, Trash2 } from 'lucide-react'
import type { CollectedAnswer } from '@shared/types'
import { tr } from '@shared/i18n'

interface CollectedListProps {
  entries: CollectedAnswer[]
  activeId?: string | null
  onOpen: (entry: CollectedAnswer) => void
  onRemove: (entry: CollectedAnswer) => void
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
})

/** 左侧「收录」页：所有项目收藏的回答按项目分组，点击打开完整内容。 */
export default function CollectedList({
  entries,
  activeId = null,
  onOpen,
  onRemove
}: CollectedListProps): React.JSX.Element {
  return (
    <div className="collected-pane">
      <div className="collected-head">
        <div className="collected-head-title">
          <Star size={14} />
          <span>{tr('收录')}</span>
          <span className="badge">{entries.length}</span>
        </div>
        <span className="muted small">{tr('收藏的 AI 回答，跨项目集中查看')}</span>
      </div>

      {entries.length === 0 ? (
        <div className="collected-empty">
          <Star size={22} />
          <p>{tr('还没有收录任何回答')}</p>
          <span className="muted small">{tr('点 AI 回答右上角的星标，就能把这条回答收进这里。')}</span>
        </div>
      ) : (
        <div className="collected-scroll">
          {entries.map((entry) => (
            <article
              key={entry.id}
              className={`collected-item${activeId === entry.id ? ' active' : ''}`}
            >
              <button
                type="button"
                className="collected-item-main"
                onClick={() => onOpen(entry)}
                title={entry.question || entry.answer.slice(0, 200)}
              >
                <span className="collected-item-question">
                  {entry.question || tr('（未记录提问）')}
                </span>
                <span className="collected-item-meta">
                  {timeFormat.format(entry.createdAt)} · {entry.sessionTitle}
                </span>
              </button>
              <button
                type="button"
                className="collected-item-remove"
                title={tr('取消收录')}
                onClick={() => onRemove(entry)}
              >
                <Trash2 size={12} />
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
