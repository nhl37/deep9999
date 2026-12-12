import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import type { ModificationLogEntry } from '@shared/types'
import { tr } from '@shared/i18n'

interface ModificationLogPanelProps {
  /** 当前项目根目录：修改日志按项目隔离，只展示本项目的归档。 */
  projectRoot: string | null
  /** 外部定位到的归档 id：该行高亮并滚到可视（项目信息的修改记录点过来时用）。 */
  activeId?: string | null
  /** 点开一条日志：只读预览归档问答，首次追问时才创建缓冲。 */
  onOpen: (entry: ModificationLogEntry) => void
}

/** 左侧「修改日志」页：归档后的问答摘要，点开先只读预览，发送追问后才载入缓冲。 */
export default function ModificationLogPanel({
  projectRoot,
  activeId = null,
  onOpen
}: ModificationLogPanelProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<ModificationLogEntry[]>([])
  /** 被定位的那一行：列表刷新后把它滚到可视区，用户一眼能看到落在哪。 */
  const activeRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let disposed = false
    void window.api.modificationLog
      .list(query, 100, projectRoot)
      .then((list) => {
        if (!disposed) {
          setEntries(list)
        }
      })
      .catch(() => {
        if (!disposed) {
          setEntries([])
        }
      })
    return () => {
      disposed = true
    }
  }, [query, projectRoot])

  useEffect(() => {
    if (activeId) {
      activeRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeId, entries])

  return (
    <div className="session-modification">
      <label className="session-modification-search">
        <Search size={12} />
        <input
          value={query}
          placeholder={tr('搜索标题 / 问题 / 总结 / 版本号')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="session-modification-list">
        {entries.length === 0 ? (
          <p className="muted small pad">{tr('没有匹配的归档日志')}</p>
        ) : null}
        {entries.map((entry) => {
          const rounds = entry.turns?.length ?? 1
          return (
            <div
              key={entry.id}
              ref={entry.id === activeId ? activeRef : undefined}
              className={`session-modification-row${entry.id === activeId ? ' active' : ''}`}
              role="button"
              tabIndex={0}
              title={tr('点击预览归档问答，发送消息后才会创建缓冲')}
              onClick={() => onOpen(entry)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onOpen(entry)
                }
              }}
            >
              <div className="session-main">
                <span className="session-title">{entry.title}</span>
                <span className="session-meta">
                  {new Date(entry.at).toLocaleString('zh-CN')} · {rounds} {tr('轮')} ·{' '}
                  {entry.archivedBy === 'auto-expired'
                    ? tr('超期归档')
                    : entry.archivedBy === 'auto-modification'
                      ? tr('修改后归档')
                      : tr('手动归档')}
                  {entry.versionIds.length ? (
                    <>
                      {' '}
                      · {tr('版本')} {entry.versionIds.join('、')}
                    </>
                  ) : null}
                </span>
              </div>
              <ArrowUpRight className="session-modification-open" size={12} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
