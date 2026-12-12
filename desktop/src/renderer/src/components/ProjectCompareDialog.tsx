import { useEffect, useMemo, useState } from 'react'
import { Columns2, FileCode2, RefreshCw, X } from 'lucide-react'
import type {
  FileVersion,
  ProjectCompareEntry,
  ProjectCompareListResult,
  ProjectCompareScope,
  ProjectCompareStatus
} from '@shared/types'

const STATUS_LABEL: Record<ProjectCompareStatus, string> = {
  same: '一致',
  modified: '已修改',
  deleted: '已删除',
  // 该版本快照里没有、现在磁盘上有：这是那之后新建的文件，不是删除。
  added: '该版本后新增',
  unrecorded: '未记录'
}

/** 顶部筛选：默认只看差异，可切到全部文件。 */
type CompareFilter = 'diff' | 'all' | 'touched' | 'same'

const FILTERS: Array<{ id: CompareFilter; label: string }> = [
  { id: 'diff', label: '仅差异' },
  { id: 'all', label: '全部文件' },
  { id: 'touched', label: '本版本改动' },
  { id: 'same', label: '仅一致' }
]

/** 一次渲染多少行：几千个文件全塞进 DOM 会把对话框拖死。 */
const PAGE_SIZE = 300

interface ProjectCompareDialogProps {
  projectRoot: string
  /** 对比基准：指定这次版本记录（只用它的 id，正文按需取）。 */
  version: FileVersion
  onView: (row: ProjectCompareEntry) => void
  onClose: () => void
}

/**
 * 全项目对比：当前磁盘上的全部文件 ↔ 指定版本提交里的全部文件。
 *
 * 文件清单与状态由主进程一次算完（git ls-tree / ls-files / diff），
 * 点开某一行时才去取两侧内容，不在打开对话框时把整个项目读进内存。
 */
export default function ProjectCompareDialog({
  projectRoot,
  version,
  onView,
  onClose
}: ProjectCompareDialogProps): React.JSX.Element {
  const [result, setResult] = useState<ProjectCompareListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<ProjectCompareScope>('software')
  const [filter, setFilter] = useState<CompareFilter>('all')
  const [limit, setLimit] = useState(PAGE_SIZE)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setLimit(PAGE_SIZE)
    window.api.version
      .compareProject(projectRoot, version.id, scope)
      .then((next) => {
        if (!cancelled) {
          setResult(next)
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setResult(null)
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [projectRoot, version.id, scope])

  const entries = result?.entries ?? []
  const counts = result?.counts
  const touchedCount = useMemo(
    () => entries.filter((entry) => entry.touchedByVersion).length,
    [entries]
  )
  const diffCount = counts
    ? counts.modified + counts.deleted + counts.added + counts.unrecorded
    : 0

  const filtered = useMemo(() => {
    if (filter === 'diff') {
      return entries.filter((entry) => entry.status !== 'same')
    }
    if (filter === 'same') {
      return entries.filter((entry) => entry.status === 'same')
    }
    if (filter === 'touched') {
      return entries.filter((entry) => entry.touchedByVersion)
    }
    return entries
  }, [entries, filter])
  const visible = filtered.slice(0, limit)

  const countOf = (id: CompareFilter): number => {
    if (!result) {
      return 0
    }
    if (id === 'all') {
      return entries.length
    }
    if (id === 'touched') {
      return touchedCount
    }
    if (id === 'same') {
      return result.counts.same
    }
    return diffCount
  }

  const emptyHint = (): string => {
    if (filter === 'diff') {
      if (touchedCount > 0) {
        return `这个版本改过的 ${touchedCount} 个文件现在与磁盘一致；切到「本版本改动」可以看到它们。`
      }
      return '当前项目文件与该版本一致，没有发现变更。'
    }
    if (filter === 'touched') {
      return '这个版本没有记录改动文件。'
    }
    if (filter === 'same') {
      return '没有与该版本内容一致的文件。'
    }
    return '没有可对比的文件。'
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal project-compare-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">
            <Columns2 size={15} />
            <span>项目整体对比</span>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={15} />
          </button>
        </div>

        <div className="modal-sub">
          <span className="muted">当前项目文件 ↔ 版本 {version.id.slice(0, 8)}</span>
          {loading ? (
            <span className="muted small">
              <RefreshCw size={11} className="spin" /> 正在对比…
            </span>
          ) : result ? (
            <span className="muted small">
              共 {entries.length} 个文件 · 有差异 {diffCount} 个
            </span>
          ) : null}
        </div>

        <div className="project-compare-scope">
          <span className="muted small">范围</span>
          <button
            type="button"
            className={`project-compare-chip${scope === 'software' ? ' active' : ''}`}
            title="从这个版本到最新之间，所有版本改过的文件"
            onClick={() => {
              setScope('software')
              setFilter('all')
              setLimit(PAGE_SIZE)
            }}
          >
            只看软件改动的文件
            {result ? (
              <span className="project-compare-chip-count">{result.softwareFileCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            className={`project-compare-chip${scope === 'project' ? ' active' : ''}`}
            title="版本树里的全部文件 ↔ 磁盘全部文件，含老仓库文件与历史删除"
            onClick={() => {
              setScope('project')
              setLimit(PAGE_SIZE)
            }}
          >
            整个项目
          </button>
        </div>

        {result ? (
          <div className="project-compare-filters">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`project-compare-chip${filter === item.id ? ' active' : ''}`}
                onClick={() => {
                  setFilter(item.id)
                  setLimit(PAGE_SIZE)
                }}
              >
                {item.label}
                <span className="project-compare-chip-count">{countOf(item.id)}</span>
              </button>
            ))}
          </div>
        ) : null}

        {result && result.scope === 'software' ? (
          <div className="project-compare-note">
            只对比这个版本到最新之间，所有版本改过的 {result.softwareFileCount} 个文件；历史版本会包含之后版本的改动。
          </div>
        ) : null}
        {result && !result.baselineComplete ? (
          <div className="project-compare-note">
            这个版本存在独立版本仓库里，只记录了 AI 改过的文件；其余文件没有该版本的内容可对比，
            状态显示为「未记录」。
          </div>
        ) : null}
        {result?.truncated ? (
          <div className="project-compare-note">文件太多，只列出前 {entries.length} 个。</div>
        ) : null}

        <div className="project-compare-body">
          {error ? <div className="project-compare-empty">对比失败：{error}</div> : null}
          {!error && !loading && filtered.length === 0 ? (
            <div className="project-compare-empty">{emptyHint()}</div>
          ) : null}
          {visible.map((row) => (
            <button
              key={row.path}
              type="button"
              className={`project-compare-row ${row.status}`}
              title={`${row.path}\n点击查看「当前文件 ↔ 该版本内容」差异`}
              onClick={() => onView(row)}
            >
              <FileCode2 size={12} className="response-file-icon" />
              <span className="project-compare-path">{row.path}</span>
              {row.touchedByVersion ? (
                <span className="project-compare-touched" title="这个文件在本版本里被改过">
                  本版本
                </span>
              ) : null}
              <span className={`project-compare-status ${row.status}`}>
                {STATUS_LABEL[row.status]}
              </span>
            </button>
          ))}
          {filtered.length > visible.length ? (
            <button
              type="button"
              className="btn project-compare-more"
              onClick={() => setLimit(limit + PAGE_SIZE)}
            >
              显示更多（还有 {filtered.length - visible.length} 个）
            </button>
          ) : null}
        </div>

        <div className="modal-foot">
          <span className="muted small">
            基准是该版本提交里的内容；点文件查看差异，此对比只读。
          </span>
          <div className="modal-actions">
            <button className="btn" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
