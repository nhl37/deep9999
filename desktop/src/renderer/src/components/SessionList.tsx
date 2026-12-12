import { BellRing, CheckCheck, CircleAlert, Loader2, Minimize2, Trash2 } from 'lucide-react'
import { useState, useEffect } from 'react'
import type { CollectedAnswer, ModificationLogEntry, Session } from '@shared/types'
import { tr } from '@shared/i18n'
import { sessionBufferTokens } from '@shared/tokens'
import CollectedList from './CollectedList'
import ModificationLogPanel from './ModificationLogPanel'

interface SessionListProps {
  sessions: Session[]
  activeId: string | null
  /** 修改日志按项目隔离：只展示当前项目归档的问答。 */
  projectRoot: string | null
  /** 正在回答的缓冲：行内转圈，切到别的会话也能看到它在跑。 */
  runningIds: Set<string>
  /** 正在等用户确认的缓冲：显示提醒图标而不是转圈。 */
  awaitingIds: Set<string>
  /** 回答结束 / 需要确认但还没点开的缓冲。 */
  notices: Record<string, { kind: 'done' | 'confirm' | 'error' }>
  onSelect: (session: Session) => void
  /** 历史缓冲删除：确认后直接从列表移除，不再走归档。 */
  onDelete: (session: Session) => void
  /** 手动压缩：把已完成的轮次压成问答对，丢掉工具结果/思考等旧载荷。 */
  onCompact: (session: Session) => void
  /** 点开一条修改日志：只读预览归档问答，首次追问时才创建缓冲。 */
  onOpenModification: (entry: ModificationLogEntry) => void
  /** 外部（项目信息的修改记录）要求切到「修改日志」并选中某条归档。 */
  logFocus?: { id: string; token: number } | null
  /** 收录的 AI 回答：跨项目集中查看，作为「历史」里的第三个子页签。 */
  collected: CollectedAnswer[]
  collectedActiveId: string | null
  onOpenCollected: (entry: CollectedAnswer) => void
  onRemoveCollected: (entry: CollectedAnswer) => void
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
  return `${date.getMonth() + 1}/${date.getDate()}`
}

/** 缓冲大小：10.5k / 860 这种紧凑写法，侧栏一行放得下。 */
function formatBufferSize(tokens: number): string {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
}

export default function SessionList({
  sessions,
  activeId,
  projectRoot,
  runningIds,
  awaitingIds,
  notices,
  onSelect,
  onDelete,
  onCompact,
  onOpenModification,
  logFocus,
  collected,
  collectedActiveId,
  onOpenCollected,
  onRemoveCollected
}: SessionListProps): React.JSX.Element {
  /** 三个视图共用一块面板：上面切「可用缓冲 / 归档日志 / 收录」，下面列表跟着换。 */
  const [scope, setScope] = useState<'sessions' | 'log' | 'collected'>('sessions')
  const isLog = scope === 'log'
  const isCollected = scope === 'collected'
  /** 外部要求定位某条归档：直接切到「归档日志」子页签，高亮交给面板。 */
  useEffect(() => {
    if (logFocus) {
      setScope('log')
    }
  }, [logFocus?.id, logFocus?.token])
  return (
    <div className="session-list">
      <div className="session-scope" role="tablist">
        <button
          role="tab"
          aria-selected={scope === 'sessions'}
          className={`scope-pill${scope === 'sessions' ? ' active' : ''}`}
          onClick={() => setScope('sessions')}
        >
          {tr('可用缓冲')} {sessions.length}
        </button>
        <button
          role="tab"
          aria-selected={isLog}
          className={`scope-pill${isLog ? ' active' : ''}`}
          onClick={() => setScope('log')}
        >
          {tr('归档日志')}
        </button>
        <button
          role="tab"
          aria-selected={isCollected}
          className={`scope-pill${isCollected ? ' active' : ''}`}
          onClick={() => setScope('collected')}
          title={tr('收录的 AI 回答，跨项目集中查看')}
        >
          {tr('收录')} {collected.length}
        </button>
      </div>
      {isLog ? (
        <ModificationLogPanel
          projectRoot={projectRoot}
          activeId={logFocus?.id ?? null}
          onOpen={onOpenModification}
        />
      ) : isCollected ? (
        <CollectedList
          entries={collected}
          activeId={collectedActiveId}
          onOpen={onOpenCollected}
          onRemove={onRemoveCollected}
        />
      ) : (
        <div className="tree-scroll">
          <>
            {sessions.length === 0 ? <p className="muted small pad">{tr('还没有缓冲记录')}</p> : null}
            {sessions.map((session) => {
              // 真实缓冲大小：优先用上一次请求返回的 promptTokens（含 system/tools/历史/工具结果），
              // 没有调用记录时才退回本地估算。历史压缩已移除，这个值只会随对话增长。
              const bufferTokens = sessionBufferTokens(session)
              const rounds = session.messages.filter((message) => message.role === 'user').length
              const awaiting = awaitingIds.has(session.id)
              const running = runningIds.has(session.id)
              const notice = notices[session.id]
              // 等待确认时用提示图标；否则按完成 / 失败 / 未读显示右侧标记
              const flag: 'confirm' | 'error' | 'done' | null = awaiting
                ? 'confirm'
                : notice?.kind ?? null
              return (
                <div
                  key={session.id}
                  className={`session-row${activeId === session.id ? ' active' : ''}${
                    running || awaiting ? ' running' : ''
                  }${flag ? ` notice-${flag}` : ''}`}
                  onClick={() => onSelect(session)}
                >
                  <div className="session-main">
                    <span className="session-title">
                      {running && !awaiting ? (
                        <span className="session-spin" title={tr('AI 正在回答')}>
                          <Loader2 size={11} className="spin" />
                        </span>
                      ) : null}
                      {session.title}
                    </span>
                    <span
                      className="session-meta"
                      title={`${rounds} 轮提问（按用户消息计）；上次请求 ${bufferTokens} tokens（真实值，含系统提示与工具）`}
                    >
                      {formatTime(session.updatedAt)} · {rounds} {tr('轮')} ·{' '}
                      {formatBufferSize(bufferTokens)} tokens
                    </span>
                  </div>
                  {flag ? (
                    <span
                      className={`session-flag ${flag}`}
                      title={
                        flag === 'confirm'
                          ? '等你确认'
                          : flag === 'error'
                            ? '回答失败'
                            : '回答已完成，点开查看'
                      }
                    >
                      {flag === 'confirm' ? (
                        <BellRing size={13} />
                      ) : flag === 'error' ? (
                        <CircleAlert size={13} />
                      ) : (
                        <CheckCheck size={13} />
                      )}
                    </span>
                  ) : null}
                  <button
                    className="icon-btn"
                    title={tr('缓冲数据能提高 AI 推理能力、减少费用，但缓冲过大也会增加费用；点此手动压缩')}
                    onClick={(event) => {
                      event.stopPropagation()
                      onCompact(session)
                    }}
                  >
                    <Minimize2 size={13} />
                  </button>
                  <button
                    className="icon-btn danger-hover"
                    title={tr('删除：确认后直接从列表移除，不归档')}
                    onClick={(event) => {
                      event.stopPropagation()
                      onDelete(session)
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )
            })}
          </>
        </div>
      )}
    </div>
  )
}
