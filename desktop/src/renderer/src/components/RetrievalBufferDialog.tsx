import { useEffect, useMemo, useState } from 'react'
import { Database, GitCompare, RefreshCw, X } from 'lucide-react'
import type { RetrievalRecord } from '@shared/types'
import { tr } from '@shared/i18n'

interface RetrievalBufferDialogProps {
  sessionId: string
  projectRoot: string | null
  onClose: () => void
}

type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(timestamp)
}

function pretty(record: RetrievalRecord): string {
  return JSON.stringify(record, null, 2)
}

/** 行级差异：上方是上一条，下方是当前条，便于看这次检索新增/丢了什么。 */
function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n')
  const b = after.split('\n')
  // 超大记录不做 LCS，直接整块标出，避免界面卡死。
  if (a.length * b.length > 600000) {
    return [
      ...a.map((text) => ({ kind: 'del' as const, text })),
      ...b.map((text) => ({ kind: 'add' as const, text }))
    ]
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  )
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: a[i] })
      i += 1
    } else {
      out.push({ kind: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < a.length) {
    out.push({ kind: 'del', text: a[i] })
    i += 1
  }
  while (j < b.length) {
    out.push({ kind: 'add', text: b[j] })
    j += 1
  }
  return out
}

export default function RetrievalBufferDialog({
  sessionId,
  projectRoot,
  onClose
}: RetrievalBufferDialogProps): React.JSX.Element {
  const [records, setRecords] = useState<RetrievalRecord[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [compare, setCompare] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const list = await window.api.retrievalBuffer.list(sessionId, projectRoot)
      setRecords(list)
      setError('')
      setSelectedId((current) =>
        current && list.some((record) => record.id === current)
          ? current
          : (list[list.length - 1]?.id ?? null)
      )
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // 缓冲切换时重新取；load 只依赖这两个入参。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, projectRoot])

  const selectedIndex = records.findIndex((record) => record.id === selectedId)
  const selected = selectedIndex >= 0 ? records[selectedIndex] : null
  const previous = selectedIndex > 0 ? records[selectedIndex - 1] : null
  const showCompare = compare && Boolean(previous)

  const diff = useMemo(
    () => (showCompare && selected && previous ? diffLines(pretty(previous), pretty(selected)) : []),
    [showCompare, selected, previous]
  )

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal buffer-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">
            <Database size={16} />
            <span>{tr('检索缓冲')}</span>
            <span className="badge">{records.length}</span>
          </div>
          <div className="retrieval-head-actions">
            <button
              className={`btn ghost${compare ? ' active' : ''}`}
              disabled={!selected || !previous}
              title={compare ? tr('回到原始数据') : tr('对比上一次')}
              onClick={() => setCompare((value) => !value)}
            >
              <GitCompare size={14} /> {compare ? tr('原始数据') : tr('对比上一次')}
            </button>
            <button className="icon-btn" title={tr('刷新')} onClick={() => void load()}>
              <RefreshCw size={14} />
            </button>
            <button className="icon-btn" onClick={onClose} title={tr('关闭')}>
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="buffer-dialog-body">
          <aside className="buffer-dialog-list">
            <div className="buffer-list-scroll">
              {!loading && records.length === 0 ? (
                <p className="muted small pad">{tr('还没有检索记录，主 AI 调用智能搜索后自动生成')}</p>
              ) : null}
              {error ? <p className="muted small pad">{error}</p> : null}
              {records.map((record, index) => (
                <button
                  key={record.id}
                  className={`buffer-list-item${record.id === selectedId ? ' active' : ''}`}
                  onClick={() => setSelectedId(record.id)}
                >
                  <span className="buffer-item-title" title={record.query}>
                    #{index + 1} · {record.mode === 'semantic' ? tr('语义') : tr('关键字')} ·{' '}
                    {record.query}
                  </span>
                  <span className="buffer-item-meta">
                    {formatTime(record.createdAt)} · {record.durationMs}ms · {record.rounds.length}{' '}
                    {tr('轮')}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          <section className="buffer-dialog-preview retrieval-detail">
            {selected ? (
              <>
                <div className="retrieval-meta">
                  <span>
                    {tr('问题')}：{selected.query}
                  </span>
                  <span>
                    {tr('模式')}：{selected.mode === 'semantic' ? tr('语义') : tr('关键字')}
                  </span>
                  <span>{tr('范围')}：{selected.scope || tr('整个项目')}</span>
                  <span>{tr('耗时')}：{selected.durationMs}ms</span>
                  <span>
                    {tr('带上历史')}：{selected.historyIds.length} {tr('条')}
                  </span>
                </div>
                {showCompare ? (
                  <div className="retrieval-scroll">
                    {diff.map((line, index) => (
                      <div
                        key={index}
                        className={`retrieval-diff-line${line.kind === 'same' ? '' : ` ${line.kind}`}`}
                      >
                        <span className="retrieval-diff-sign">
                          {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                        </span>
                        <span>{line.text}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="retrieval-raw">{pretty(selected)}</pre>
                )}
              </>
            ) : (
              <div className="empty-side">
                <Database size={22} />
                <p>{tr('选择左侧一条记录查看原始请求与返回')}</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
