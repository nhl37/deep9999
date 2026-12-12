import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  FileCode2,
  ListTree,
  RefreshCw,
  Redo2,
  Undo2
} from 'lucide-react'
import type { FileVersion, VersionFile } from '@shared/types'
import { tr, tf, tfr } from '@shared/i18n'
import GitSetupBar from './GitSetupBar'

interface VersionListProps {
  projectRoot: string | null
  versions: FileVersion[]
  /** 全量版本数，单独统计，不随已加载条数变化。 */
  total: number
  loadingMore: boolean
  onLoadMore: () => void
  /** 展开卡片时按 id 读取该版本的文件前后内容。 */
  onLoadFull: (id: string) => Promise<FileVersion | null>
  busy: boolean
  onRefresh: () => void
  onViewChange: (version: FileVersion, file: VersionFile) => void
  onCompareCurrent: (
    version: FileVersion,
    file: VersionFile,
    target: 'before' | 'after'
  ) => void
  onRollback: (version: FileVersion, paths: string[], target: 'before' | 'after') => void
  /** 用当前磁盘全部文件对比指定版本的全部文件。 */
  onCompareProject: (version: FileVersion) => void
  /** 从项目信息面板点「版本定位」发来的跳转请求。 */
  focus?: { id: string; token: number } | null
  /** 把这次版本记录对应的修改状态显示到右侧项目信息里。 */
  onFocusInfo: (version: FileVersion) => void
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(timestamp)
}

function kindLabel(kind: FileVersion['kind']): string {
  if (kind === 'rollback') {
    return tr('回滚')
  }
  if (kind === 'manual') {
    return tr('补充修改')
  }
  if (kind === 'external') {
    return tr('外部更改')
  }
  return tr('问答')
}

export default function VersionList({
  projectRoot,
  versions,
  total,
  loadingMore,
  onLoadMore,
  onLoadFull,
  busy,
  onRefresh,
  onViewChange,
  onCompareCurrent,
  onRollback,
  onCompareProject,
  focus,
  onFocusInfo
}: VersionListProps): React.JSX.Element {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  /** 列表里的版本只有路径，展开时才按 id 取该文件的前后内容。 */
  const [fullVersions, setFullVersions] = useState<Record<string, FileVersion>>({})
  /** 滚到底部才显示「加载更多」，避免一进页面就被按钮占位置。 */
  const [atBottom, setAtBottom] = useState(false)
  /** 刚被定位到的版本：短暂高亮，再平滑滚到视野中间。 */
  const [highlight, setHighlight] = useState<string | null>(null)
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map())
  /** 版本列表自己的滚动容器：定位时直接算 scrollTop，比 scrollIntoView 稳。 */
  const listRef = useRef<HTMLDivElement | null>(null)
  /** 已经定位成功的请求 token：之后 versions 再变化也不重复跳。 */
  const settled = useRef<number>(-1)

  useEffect(() => {
    if (!focus || settled.current === focus.token) {
      return
    }
    // 归档里存的是短 hash（列表里也只显示前 8 位），完整 id 与前缀两种都要认。
    const target =
      versions.find((version) => version.id === focus.id)?.id ??
      versions.find(
        (version) =>
          version.id.startsWith(focus.id) ||
          (focus.id.length >= 6 && focus.id.startsWith(version.id))
      )?.id
    if (!target) {
      // 版本列表还没拉到这条记录对应的版本：等 versions 变化后再定位。
      return
    }
    setExpanded((prev) => (prev.has(target) ? prev : new Set(prev).add(target)))
    setHighlight(target)
    const scrollToCard = (): boolean => {
      const card = cardRefs.current.get(target)
      const host = listRef.current
      if (!card || !host) {
        return false
      }
      const cardRect = card.getBoundingClientRect()
      const hostRect = host.getBoundingClientRect()
      const offset = cardRect.top - hostRect.top - (host.clientHeight - cardRect.height) / 2
      if (Math.abs(offset) > 4) {
        host.scrollTo({ top: Math.max(0, host.scrollTop + offset), behavior: 'smooth' })
      }
      return true
    }
    // 切页签、展开卡片都在同几帧里改变布局，只滚一次经常落空：分三拍重试。
    const timers = [0, 120, 320].map((delay) =>
      window.setTimeout(() => {
        if (scrollToCard()) {
          settled.current = focus.token
        }
      }, delay)
    )
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer)
      }
    }
  }, [focus?.token, focus?.id, versions])

  // 高亮 3 秒后自动褪掉（和定位分开，避免重试时把它提前清掉）。
  useEffect(() => {
    if (!highlight) {
      return
    }
    const timer = window.setTimeout(() => setHighlight(null), 3000)
    return () => window.clearTimeout(timer)
  }, [highlight])

  // 列表长度变化后重新判断是否已在底部（追加 50 条后按钮不该突然消失）。
  useEffect(() => {
    const host = listRef.current
    if (!host) {
      return
    }
    setAtBottom(host.scrollTop + host.clientHeight >= host.scrollHeight - 24)
  }, [versions.length])

  const toggle = (id: string): void => {
    const opening = !expanded.has(id)
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
    if (opening && !fullVersions[id]) {
      void onLoadFull(id).then((full) => {
        if (full) {
          setFullVersions((previous) => ({ ...previous, [id]: full }))
        }
      })
    }
  }

  if (!projectRoot) {
    return <div className="version-empty">{tr('打开项目文件夹后，这里会按问答记录文件版本。')}</div>
  }

  if (versions.length === 0) {
    return (
      <div className="version-pane">
        <GitSetupBar onReady={onRefresh} />
        <div className="version-empty">
          <div>{tr('这个项目还没有版本记录。')}</div>
          <div className="muted small">
            {tr('让 AI 修改文件后，每次问答都会生成一个可回滚的版本。旧会话可在聊天下方的文件修改里直接点「回到改前 / 回到改后」。')}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="version-pane">
      <GitSetupBar onReady={onRefresh} />
      <div
        className="version-list"
      ref={listRef}
      onScroll={(event) => {
        const host = event.currentTarget
        setAtBottom(host.scrollTop + host.clientHeight >= host.scrollHeight - 24)
      }}
    >
      <div className="version-list-head">
        <span>
          {tfr(`共 ${total} 个版本`)}
          <span className="muted small"> {tr('· 每个问答一个版本')}</span>
        </span>
        <div className="version-head-actions">
          <button
            className="icon-btn"
            onClick={onRefresh}
            disabled={busy}
            title={tr('刷新版本列表')}
          >
            <RefreshCw size={13} className={busy ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {versions.map((version) => {
        const isOpen = expanded.has(version.id)
        const full = fullVersions[version.id] ?? version
        const ready = Boolean(fullVersions[version.id])
        return (
          <section
            className={`version-card${highlight === version.id ? ' focused' : ''}`}
            key={version.id}
            ref={(node) => {
              if (node) {
                cardRefs.current.set(version.id, node)
              } else {
                cardRefs.current.delete(version.id)
              }
            }}
          >
            <button className="version-card-head" onClick={() => toggle(version.id)}>
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="version-card-main">
                <span className="version-title">
                  {version.ordinal ? <span className="version-no">{`v${version.ordinal}`}</span> : null}
                  <span
                    className="version-question"
                    title={version.intent ? `${version.intent}\n${version.question}` : version.question}
                  >
                    {version.intent || version.question || tr('未命名问答')}
                  </span>
                </span>
                <span className="version-meta">
                  <code title={version.id}>{version.id.slice(0, 8)}</code> · {formatTime(version.createdAt)} ·{' '}
                  {tfr(`${version.files.length} 个文件`)} ·{' '}
                  <span className={`version-kind ${version.kind}`}>{kindLabel(version.kind)}</span>
                </span>
              </span>
              <span
                className="version-card-compare"
                role="button"
                tabIndex={0}
                title={tr('用当前项目全部文件对比这个版本的全部文件')}
                onClick={(event) => {
                  event.stopPropagation()
                  onCompareProject(version)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    event.stopPropagation()
                    onCompareProject(version)
                  }
                }}
              >
                <Columns2 size={12} />
              </span>
              <span
                className="version-card-info"
                role="button"
                tabIndex={0}
                title={tr('在右侧变更信息里查看这次修改')}
                onClick={(event) => {
                  event.stopPropagation()
                  onFocusInfo(version)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    event.stopPropagation()
                    onFocusInfo(version)
                  }
                }}
              >
                <ListTree size={12} />
              </span>
            </button>

            {isOpen ? (
              <div className="version-files">
                {!ready ? (
                  <div className="muted small version-loading">{tr('正在读取版本内容…')}</div>
                ) : (
                  <>
                    {full.files.map((file) => (
                      <div className="version-file" key={file.path}>
                        <div className="version-file-top">
                          <FileCode2 size={12} className="response-file-icon" />
                          <button
                            type="button"
                            className="version-file-path"
                            disabled={busy}
                            title={tfr(`${file.path}\n点击查看该文件的修改前 → 修改后差异`)}
                            onClick={() => onViewChange(full, file)}
                          >
                            {file.path}
                          </button>
                          {file.existedBefore ? null : <span className="badge">{tr('新建')}</span>}
                        </div>
                        <div className="version-file-actions">
                          <button
                            className="mini-btn"
                            disabled={busy}
                            onClick={() => onCompareCurrent(full, file, 'before')}
                            title={tr('用当前文件与该版本的修改前内容对比')}
                          >
                            <Columns2 size={12} />
                            {tr('对比改前')}
                          </button>
                          <button
                            className="mini-btn"
                            disabled={busy}
                            onClick={() => onCompareCurrent(full, file, 'after')}
                            title={tr('用当前文件与该版本的修改后内容对比')}
                          >
                            <Columns2 size={12} />
                            {tr('对比改后')}
                          </button>
                          <button
                            className="mini-btn rollback-before"
                            disabled={busy}
                            onClick={() => onRollback(full, [file.path], 'before')}
                            title={tr('只把这个文件恢复到修改前')}
                          >
                            <Undo2 size={12} />
                            {tr('回到改前')}
                          </button>
                          <button
                            className="mini-btn rollback-after"
                            disabled={busy}
                            onClick={() => onRollback(full, [file.path], 'after')}
                            title={tr('只把这个文件恢复到修改后')}
                          >
                            <Redo2 size={12} />
                            {tr('回到改后')}
                          </button>
                        </div>
                      </div>
                    ))}
                    <div className="version-batch">
                      <div className="version-batch-row">
                        <button
                          className="mini-btn rollback-before"
                          disabled={busy}
                          onClick={() => onRollback(full, [], 'before')}
                          title={tr('把该版本的全部文件恢复到修改前')}
                        >
                          <Undo2 size={12} />
                          {tr('全部回到修改前')}
                        </button>
                        <button
                          className="mini-btn rollback-after"
                          disabled={busy}
                          onClick={() => onRollback(full, [], 'after')}
                          title={tr('把该版本的全部文件恢复到修改后')}
                        >
                          <Redo2 size={12} />
                          {tr('全部回到修改后')}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </section>
        )
      })}

      {versions.length < total ? (
        <div className="version-more">
          {atBottom ? (
            <button className="btn ghost" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? tr('加载中…') : tr('加载更多（50 条）')}
            </button>
          ) : null}
          <span className="muted small">
            {tr('已显示')} {versions.length}/{total}
          </span>
        </div>
      ) : null}
      </div>
    </div>
  )
}
