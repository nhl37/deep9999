import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  ListTree,
  Maximize2,
  MessageSquare,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  X
} from 'lucide-react'
import { tfr, tr } from '@shared/i18n'
import type {
  AppSettings,
  ModificationLogEntry,
  ProjectChainBranch,
  ProjectFileGraphView,
  ProjectFileHistoryEntry,
  ProjectInfoFilters,
  ProjectInfoUpdateResult,
  ProjectOutlineSymbol,
  ProjectOutlineView,
  ProjectSymbolChain
} from '@shared/types'
import {
  collectInfoFiles,
  normalizeInfoPath,
  parseProjectInfoTree,
  type InfoTreeNode
} from '../project-info-tree'
import { buildLogIndex } from '../modification-match'

/** 业务摘要文档相对项目根的固定路径；按钮打开与「还没有摘要」判断共用。 */
export const BUSINESS_DOC_PATH = 'docs/deep9999-business-summary.md'

/** 骨架里被改动的行区间。App 从本轮 fileChanges 的 edits 位置算出来传进来。 */
export type ChangedRanges = Array<[number, number]>

/**
 * 这一轮的改动落在关联项目里。
 *
 * 关联项目的内容不混进当前项目的清单 / 骨架 / 修改记录（它们各有自己的仓库与
 * 项目信息），面板只在「文件修改」视角顶部提示一行，点按钮才切过去看。
 */
export interface ForeignChangeNotice {
  /** 关联项目根目录。 */
  root: string
  /** 关联项目名：关联列表里查不到时回落到目录名。 */
  name: string
  /** 这一轮在该关联项目里改过的文件（相对该项目根）。 */
  paths: string[]
}

/**
 * 外部（聊天里的文件修改行、左侧版本记录）发来的定位请求：
 * 打开项目信息面板，直接选中那个文件并展开对应那一条修改记录。
 */
export interface ProjectFocus {
  path?: string
  /** 本轮改动的多个文件（聊天里点「项目信息」时一次带全部）。 */
  paths?: string[]
  /** 聊天里某次 fileChange 的 id。 */
  changeId?: string
  /** 版本记录的 id。 */
  versionId?: string
  /** 同一个目标重复点击也要能重新定位。 */
  token: number
}

interface ProjectInfoPaneProps {
  result: ProjectInfoUpdateResult
  settings: AppSettings
  modelName: string
  projectRoot: string
  /** 会话累计被 AI 改过的文件（相对路径）：没定位到具体某一轮时用它。 */
  changedPaths: string[]
  /** 当前缓冲标识：切缓冲后旧文件不属于新缓冲，选中状态必须清掉。 */
  sessionKey: string
  /** 文件 → 被改动的行区间（会话累计），用于骨架里标出改到的符号。 */
  changedRanges: Record<string, ChangedRanges>
  /**
   * 当前聚焦的那一轮改过的文件。传了就只标这一轮；空数组表示该轮没有落盘改动，
   * 与「没定位轮次」是两种语义。
   */
  roundPaths?: string[] | null
  /** 当前这一轮的行区间，配合 roundPaths 使用。 */
  roundRanges?: Record<string, ChangedRanges> | null
  /**
   * 当前这一轮的全项目修改记录 id：传了就只列这一轮的记录，
   * 与 roundPaths 一起决定「文件修改」视角的范围。
   */
  roundChangeIds?: string[] | null
  /** 面板内视角：项目信息（清单 / 费用 / 业务摘要）或文件修改（改动 + 修改记录）。 */
  view: 'info' | 'changes'
  onViewChange: (view: 'info' | 'changes') => void
  onSettingsSaved: (settings: AppSettings) => void
  onResult: (result: ProjectInfoUpdateResult) => void
  onOpenFile: (path: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
  /** 来自聊天文件修改 / 版本列表的定位请求。 */
  focus?: ProjectFocus | null
  /** 跳到左侧版本列表并定位到某个版本。 */
  onLocateVersion: (versionId: string) => void
  /**
   * 点开一条修改记录：切到左侧「修改日志」并选中对应归档，聊天区保持原样。
   * 传的是这一条记录背后的全部落盘记录（同一功能可能改了几个文件）。
   */
  onOpenHistory: (entries: ProjectFileHistoryEntry[]) => void
  /** 当前这一轮落在关联项目里的改动：只提示，不自动切项目。 */
  foreignChanges?: ForeignChangeNotice[]
  /** 用户点提示条上的按钮时才切到那个关联项目。 */
  onSwitchProject?: (root: string) => void
}

const numberFormatter = new Intl.NumberFormat('zh-CN')
const currencyFormatter = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  minimumFractionDigits: 4,
  maximumFractionDigits: 6
})

function formatCurrency(value: number): string {
  if (value > 0 && value < 0.0001) {
    return '< ¥0.0001'
  }
  return currencyFormatter.format(value)
}

function baseName(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? path : path.slice(index + 1)
}

function parentDirs(path: string): string[] {
  const parts = normalizeInfoPath(path).split('/')
  const dirs: string[] = []
  for (let index = 1; index < parts.length; index++) {
    dirs.push(parts.slice(0, index).join('/'))
  }
  return dirs
}

export default function ProjectInfoPane({
  result,
  settings,
  modelName,
  projectRoot,
  changedPaths,
  changedRanges,
  sessionKey,
  roundPaths,
  roundRanges,
  roundChangeIds,
  view,
  onViewChange,
  onSettingsSaved,
  onResult,
  onOpenFile,
  onToast,
  focus,
  onLocateVersion,
  onOpenHistory,
  foreignChanges = [],
  onSwitchProject
}: ProjectInfoPaneProps): React.JSX.Element {
  const [filters, setFilters] = useState<ProjectInfoFilters>(settings.projectInfo)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  /**
   * 「功能修改记录」区块：头部按钮不再切到另一个画面，只在同一根滚动条里滚下去，
   * 顺手闪一下区块边框，让用户知道落点在哪。
   */
  const historyRef = useRef<HTMLDivElement | null>(null)
  const [historyJump, setHistoryJump] = useState(0)
  const [historyFlash, setHistoryFlash] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const initedRef = useRef(false)

  useEffect(() => {
    setFilters(settings.projectInfo)
  }, [settings.projectInfo])

  const tree = useMemo(() => parseProjectInfoTree(result.content), [result.content])
  const changedSet = useMemo(
    () => new Set(changedPaths.map((path) => normalizeInfoPath(path))),
    [changedPaths]
  )
  /** 只标某一轮时的集合；null 表示没定位到轮次。 */
  const roundSet = useMemo(
    () => (roundPaths ? new Set(roundPaths.map((path) => normalizeInfoPath(path))) : null),
    [roundPaths]
  )
  /** 树上色、顶部计数、改动文件列表、版本记录、骨架区间统一走这一份。 */
  const activeSet = roundSet ?? changedSet
  const activeRanges = roundPaths ? (roundRanges ?? {}) : changedRanges
  /** 回到概览：切到信息视角、清空选中文件并滚回顶部（原来点头部标题的行为）。 */
  const goOverview = (): void => {
    onViewChange('info')
    setSelected(null)
    historyRef.current?.closest('.pi-detail')?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const changedSignature = useMemo(() => [...activeSet].sort().join('|'), [activeSet])

  /**
   * 切缓冲后先清空选中文件，必须排在「自动选第一个改动文件」之前：
   * 否则新缓冲会让 current 保留旧文件，右侧继续显示上一个缓冲的文件信息。
   */
  useEffect(() => {
    setSelected(null)
  }, [sessionKey])

  // 首次拿到清单先展开第一层目录，之后交给用户与「改动自动展开」控制。
  useEffect(() => {
    if (!tree.nodes.length || initedRef.current) {
      return
    }
    initedRef.current = true
    const next = new Set<string>()
    for (const node of tree.nodes) {
      if (node.kind === 'dir') {
        next.add(node.path)
      }
    }
    setExpanded(next)
  }, [tree])

  // 需求①：文件被改后，只展开改动文件所在的目录，其余目录收起。
  useEffect(() => {
    if (!changedSignature) {
      return
    }
    const next = new Set<string>()
    for (const path of changedSignature.split('|')) {
      for (const dir of parentDirs(path)) {
        next.add(dir)
      }
    }
    setExpanded(next)
    setSelected((current) => current ?? changedSignature.split('|')[0])
  }, [changedSignature, sessionKey])

  const focusSet = useMemo(
    () => new Set((focus?.paths ?? []).map((path) => normalizeInfoPath(path))),
    [focus?.token, focus?.paths]
  )

  // 外部定位请求（聊天里的文件修改 / 版本记录）：切到那个文件，只展开它所在的目录。
  useEffect(() => {
    const requested = focus?.paths?.length ? focus.paths : focus?.path ? [focus.path] : []
    if (!requested.length) {
      return
    }
    const targets = requested.map((path) => normalizeInfoPath(path))
    setSelected(targets[0])
    setExpanded(new Set(targets.flatMap((path) => parentDirs(path))))
  }, [focus?.token, focus?.path, focus?.paths])

  /**
   * 「文件修改」视角的左侧清单：只留改动文件（含外部定位进来的文件）与其所在目录，
   * 其余分支整枝剪掉，目录计数因此变成「该目录下改过几个文件」。
   */
  const displayNodes = useMemo(() => {
    if (view !== 'changes') {
      return tree.nodes
    }
    const keep = new Set<string>([...activeSet, ...focusSet])
    if (!keep.size) {
      return []
    }
    const prune = (list: InfoTreeNode[]): InfoTreeNode[] =>
      list.flatMap((node) => {
        if (node.kind !== 'dir') {
          return keep.has(node.path) ? [node] : []
        }
        const children = prune(node.children)
        return children.length ? [{ ...node, children }] : []
      })
    return prune(tree.nodes)
  }, [view, tree, activeSet, focusSet])

  // 切到「文件修改」时展开改动文件所在目录，免得剪枝后文件被折叠目录藏起来。
  useEffect(() => {
    if (view !== 'changes' || !changedSignature) {
      return
    }
    const next = new Set<string>()
    for (const path of changedSignature.split('|')) {
      for (const dir of parentDirs(path)) {
        next.add(dir)
      }
    }
    setExpanded(next)
  }, [view, changedSignature])

  // 头部「功能修改记录」：滚到区块位置（不换画面），并短暂高亮边框。
  useEffect(() => {
    if (!historyJump) {
      return
    }
    setHistoryFlash(true)
    const scrollTimer = window.setTimeout(() => {
      historyRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }, 60)
    const flashTimer = window.setTimeout(() => setHistoryFlash(false), 2200)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(flashTimer)
    }
  }, [historyJump])

  const updateFilter = (key: keyof ProjectInfoFilters, value: string): void => {
    setFilters((prev) => ({ ...prev, [key]: value }))
  }

  const copyContent = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(result.content)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    setError('')
    try {
      const saved = await window.api.settings.save({ ...settings, projectInfo: filters })
      onSettingsSaved(saved)
      const updated = await window.api.project.updateInfo(projectRoot)
      onResult(updated)
      onToast(tr('文件清单已更新'), 'success')
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : String(refreshError))
    } finally {
      setRefreshing(false)
    }
  }

  const toggleDir = (path: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }

  const renderNodes = (list: InfoTreeNode[], depth: number): React.JSX.Element[] =>
    list.flatMap((node) => {
      const isChanged = activeSet.has(node.path) || focusSet.has(node.path)
      const isActive = selected === node.path
      const indent = 8 + depth * 12
      const className = [
        'pi-node',
        isActive ? 'active' : '',
        isChanged ? 'changed' : ''
      ]
        .filter(Boolean)
        .join(' ')
      if (node.kind === 'dir') {
        const open = expanded.has(node.path)
        return [
          <button
            key={node.path}
            className={className}
            style={{ paddingLeft: indent }}
            onClick={() => toggleDir(node.path)}
            title={node.path}
          >
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {open ? <FolderOpen size={12} className="pi-dir" /> : <Folder size={12} className="pi-dir" />}
            <span className="pi-name">{node.name}</span>
            {node.children.length ? <span className="pi-count">{node.children.length}</span> : null}
          </button>,
          ...(open ? renderNodes(node.children, depth + 1) : [])
        ]
      }
      return [
        <button
          key={node.path}
          className={className}
          style={{ paddingLeft: indent + 12 }}
          onClick={() => setSelected(node.path)}
          onDoubleClick={() => onOpenFile(node.path)}
          title={node.note ? `${node.path} — ${node.note}` : node.path}
        >
          <FileCode2 size={12} className="pi-file" />
          <span className="pi-name">{node.name}</span>
          {isChanged ? <span className="pi-dot changed" /> : null}
        </button>
      ]
    })

  const fileTotal = tree.fileCount || collectInfoFiles(tree.nodes).length
  const changedFiles = useMemo(
    () => collectInfoFiles(tree.nodes).filter((node) => activeSet.has(node.path)),
    [tree, activeSet]
  )

  return (
    <div className="editor-pane project-info-pane" aria-label={tr('变更信息')}>
      <div className="pi-head">
        {/* 「变更信息」字样只留在 tab 上；这里只放视角切换 + 文件总数，改动计数只留视角按钮那一处。 */}
        <div className="pi-view-switch" role="tablist" aria-label={tr('变更信息视角')}>
          <button
            type="button"
            className={`pi-head-btn${view === 'info' ? ' active' : ''}`}
            title={tr('回到概览：Token 估算、过滤规则、业务摘要与清单原文')}
            onClick={goOverview}
          >
            <ListTree size={12} />
            {tr('概览')}
          </button>
          <button
            type="button"
            className={`pi-head-btn${view === 'changes' ? ' active' : ''}`}
            onClick={() => {
              onViewChange('changes')
              // 从「概览」切回来时详情区是空的：默认打开第一个改动文件，
              // 文件关系图、改动行不用再点一次才出现。
              const first = [...activeSet].sort()[0]
              if (first) {
                setSelected((current) => current ?? first)
              }
            }}
          >
            <FileCode2 size={12} />
            {tr('文件修改')}
            {activeSet.size ? <span className="pi-count">{activeSet.size}</span> : null}
          </button>
          <span className="pi-head-meta">
            {view === 'changes'
              ? tfr(`${numberFormatter.format(activeSet.size)} 个改动文件`)
              : tfr(`${numberFormatter.format(fileTotal)} 个文件`)}
          </span>
        </div>
        <div className="pi-head-actions">
          {view === 'changes' ? (
          <button
            className="pi-head-btn"
            title={tr('向下滚动到「功能修改记录」：一行一个功能，点开看对应问答')}
            onClick={() => {
              setSelected(null)
              setHistoryJump((prev) => prev + 1)
            }}
          >
            <MessageSquare size={12} />
            {tr('功能修改记录')}
          </button>
          ) : null}
        </div>
      </div>

      <div className="pi-body">
        <aside className="pi-tree" aria-label={tr('文件清单')}>
          {tree.nodes.length === 0 ? (
            <div className="pi-empty">{tr('尚未生成文件清单，可到「概览」里点「重新更新」生成。')}</div>
          ) : view === 'changes' && displayNodes.length === 0 ? (
            <div className="pi-empty">
              {activeSet.size
                ? tr('改动文件不在当前文件清单里，可到「概览」里点「重新更新」更新清单。')
                : tr('当前没有改动文件，「文件修改」只列改过的文件。')}
            </div>
          ) : (
            renderNodes(displayNodes, 0)
          )}
        </aside>

        <section className="pi-detail">
          <div
            className={`pi-section-stack pi-overview-stack${historyFlash ? ' flash' : ''}`}
            hidden={Boolean(selected)}
          >
            <ProjectOverview
              result={result}
              filters={filters}
              modelName={modelName}
              onOpenDoc={onOpenFile}
              changedFiles={changedFiles}
              refreshing={refreshing}
              error={error}
              copyState={copyState}
              mode={view}
              onFilter={updateFilter}
              onRefresh={() => void refresh()}
              onCopy={() => void copyContent()}
              onSelectFile={setSelected}
              foreignChanges={foreignChanges}
              onSwitchProject={onSwitchProject}
            />
            {view === 'changes' ? (
              <div ref={historyRef} className={`pi-history-anchor${historyFlash ? ' flash' : ''}`}>
                <ProjectHistory
                  root={projectRoot}
                  changed={activeSet}
                  roundChangeIds={roundChangeIds}
                  onSelectFile={setSelected}
                  onLocateVersion={onLocateVersion}
                  onOpenHistory={onOpenHistory}
                  onToast={onToast}
                />
              </div>
            ) : null}
          </div>
          {selected ? (
            <FileInsight
              key={selected}
              root={projectRoot}
              path={selected}
              tags={tree.tags.get(selected)}
              changed={activeSet.has(selected)}
              changedRanges={view === 'changes' ? (activeRanges[selected] ?? []) : []}
              mode={view}
              onOpenFile={onOpenFile}
              onToast={onToast}
              focus={focus}
              roundChangeIds={roundChangeIds}
              onLocateVersion={onLocateVersion}
              onOpenHistory={onOpenHistory}
            />
          ) : null}
        </section>
      </div>
    </div>
  )
}

interface ProjectOverviewProps {
  result: ProjectInfoUpdateResult
  filters: ProjectInfoFilters
  modelName: string
  onOpenDoc: (path: string) => void
  changedFiles: InfoTreeNode[]
  refreshing: boolean
  error: string
  copyState: 'idle' | 'copied' | 'failed'
  /** 两个视角各管一段：清单 / 业务摘要属于项目信息，改动文件属于文件修改。 */
  mode: 'info' | 'changes'
  onFilter: (key: keyof ProjectInfoFilters, value: string) => void
  onRefresh: () => void
  onCopy: () => void
  onSelectFile: (path: string) => void
  /** 这一轮落在关联项目里的改动（只在「文件修改」视角顶部提示）。 */
  foreignChanges: ForeignChangeNotice[]
  onSwitchProject?: (root: string) => void
}

function ProjectOverview({
  result,
  filters,
  modelName,
  onOpenDoc,
  changedFiles,
  refreshing,
  error,
  copyState,
  mode,
  onFilter,
  onRefresh,
  onCopy,
  onSelectFile,
  foreignChanges,
  onSwitchProject
}: ProjectOverviewProps): React.JSX.Element {
  return (
    <div className="pi-section-stack">
      {mode === 'changes' ? (
        <div className="pi-block pi-block-first">
          <div className="pi-block-title first">
            <FileCode2 size={13} />
            {tr('本轮改动过的文件')}
          </div>
          {foreignChanges.length ? (
            <div className="pi-foreign">
              {foreignChanges.map((group) => (
                <div className="pi-foreign-row" key={group.root}>
                  <Share2 size={12} className="pi-foreign-icon" />
                  {onSwitchProject ? (
                    <button
                      type="button"
                      className="btn ghost pi-foreign-switch"
                      title={tr('切换到该关联项目，在它自己的变更信息里查看改动')}
                      onClick={() => onSwitchProject(group.root)}
                    >
                      {tfr(`切换到「${group.name}」`)}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {changedFiles.length === 0 ? (
            <div className="pi-muted">
              {foreignChanges.length
                ? tr('本轮当前项目没有文件改动；改动都在关联项目里，点上面的按钮切过去查看。')
                : tr('本轮还没有文件改动。AI 写入文件后，这里会自动列出并展开所在目录。')}
            </div>
          ) : (
            <div className="pi-chip-row">
              {changedFiles.map((node) => (
                <button key={node.path} className="pi-chip changed" onClick={() => onSelectFile(node.path)}>
                  <FileCode2 size={11} />
                  {node.name}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {mode === 'info' ? (
        <>
      <div className="pi-block pi-block-first">
        <div className="pi-block-title first">
          <GitBranch size={13} />
          {tr('清单过滤规则')}
        </div>
        <div className="pi-filter-group">
          <div className="pi-filter-group-title">{tr('AI 扫描忽略文件')}</div>
          <div className="pi-filters">
            <label>
              <span>{tr('路径')}</span>
              <input
                value={filters.ignorePaths}
                placeholder="build,src/**/generated"
                disabled={refreshing}
                onChange={(event) => onFilter('ignorePaths', event.target.value)}
              />
            </label>
            <label>
              <span>{tr('文件')}</span>
              <input
                value={filters.ignoreFiles}
                placeholder="*.min.js,Secret.java"
                disabled={refreshing}
                onChange={(event) => onFilter('ignoreFiles', event.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="pi-filter-group">
          <div className="pi-filter-group-title">{tr('项目信息收录类型')}</div>
          <div className="pi-filters">
            <input
              aria-label={tr('项目信息收录类型')}
              value={filters.includeExtensions}
              placeholder={tr('多个扩展名用逗号分隔，留空=全部')}
              disabled={refreshing}
              onChange={(event) => onFilter('includeExtensions', event.target.value)}
            />
          </div>
        </div>
        <button
          className="btn primary pi-refresh"
          disabled={refreshing}
          onClick={onRefresh}
          title={tr('保存过滤配置并重新生成文件清单；业务摘要与文件备注不会被改动')}
        >
          <RefreshCw size={13} className={refreshing ? 'spinning' : ''} />
          {refreshing ? tr('更新中…') : tr('重新更新')}
        </button>
        <div className="pi-muted small">
          {tr('「路径 / 文件」是 AI 扫描和代码定位时直接忽略的目标；AI 只在命中批量垃圾（至少 3 个不同文件）时自动补充，也可以在这里或让 AI 直接修改。')}
        </div>
        <div className="pi-muted small">
          {tr('「项目信息收录类型」只决定哪些扩展名进入文件清单，留空表示全部；「重新更新」只刷新文件清单，业务摘要与文件备注不会被改动。')}
        </div>
      </div>

      <div className="pi-block-title">
        <Sparkles size={13} />
        {tr('Token 与费用（按文件清单估算）')}
      </div>
      <div className="pi-cards">
        <div className="pi-card">
          <span>{tr('文件 / 目录')}</span>
          <strong>
            {numberFormatter.format(result.fileCount)} / {numberFormatter.format(result.directoryCount)}
          </strong>
        </div>
        <div className="pi-card">
          <span>{tr('字符数')}</span>
          <strong>{numberFormatter.format(result.characterCount)}</strong>
        </div>
        <div className="pi-card">
          <span>{tr('预计输入 Tokens')}</span>
          <strong>{numberFormatter.format(result.estimatedTokens)}</strong>
        </div>
        <div className="pi-card cost">
          <span>{tr('预计费用 · 缓存未命中')}</span>
          <strong>{formatCurrency(result.estimatedCost)}</strong>
        </div>
        <div className="pi-card">
          <span>{tr('预计费用 · 缓存命中')}</span>
          <strong>{formatCurrency(result.estimatedCachedCost)}</strong>
        </div>
        <div className="pi-card">
          <span>{tr('当前计费模型')}</span>
          <strong className="model-name">{modelName}</strong>
        </div>
      </div>

      <div className="pi-block">
        <div className="pi-block-title">
          <FileText size={13} />
          {tr('整理文档')}
        </div>
        <div className="pi-doc-links">
          <button type="button" className="btn ghost small" onClick={() => onOpenDoc(BUSINESS_DOC_PATH)}>
            {tr('业务摘要')}
          </button>
        </div>
        <div className="pi-muted small">
          {tr('业务摘要独立存放在项目根目录 docs。')}
        </div>
      </div>

      <details className="pi-source">
        <summary className="pi-block-title as-button">
          <ChevronRight size={13} />
          {tr('变更信息原文（Token 估算依据）')}
          <span className="pi-muted small">
            {tfr(`${numberFormatter.format(result.characterCount)} 字符`)}
          </span>
          <button
            type="button"
            className="btn ghost small pi-source-copy"
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onCopy()
            }}
          >
            {copyState === 'copied' ? <Check size={13} /> : <Copy size={13} />}
            {copyState === 'copied' ? tr('已复制') : copyState === 'failed' ? tr('复制失败') : tr('复制')}
          </button>
        </summary>
        <pre className="pi-source-body" tabIndex={0}>
          {result.content}
        </pre>
      </details>
        </>
      ) : null}

      {error ? <div className="pi-error">{error}</div> : null}
    </div>
  )
}

/** 一条功能：同一个功能描述下的全部改动（跨文件合并）。 */
interface FeatureGroup {
  key: string
  /** 主功能名：组内第一个不是「未命名需求」的功能描述。 */
  label: string
  /** 组内出现过的全部功能名：同一条归档里改了几件事时，悬停标签能看到全部。 */
  labels: string[]
  /** 这一组所属的归档日志 id；匹配不到归档的老记录为空。 */
  logId?: string
  at: number
  files: string[]
  edits: number
  lines: number
  entries: ProjectFileHistoryEntry[]
  /** 展开后按问答渲染：同一轮改动多个文件只算一条问答，不再一条文件重复一遍。 */
  qas: QaGroup[]
}

/** 一条问答：同一轮回答里改了几个文件都归到这一条下面，正文只渲染一次。 */
interface QaGroup {
  key: string
  question: string
  answer: string
  sessionTitle: string
  at: number
  files: string[]
  versionId?: string
  applied: boolean
}


interface ProjectHistoryProps {
  root: string
  /**
   * 本轮改动过的文件：既用来在记录行里标出文件名，也用来把列表限定在这些文件上——
   * 「文件修改」视角只列改过的文件，不铺全项目历史。
   */
  changed: Set<string>
  /** 定位到某一轮时只列这一轮的记录（change.id 集合）；null 表示看全项目历史。 */
  roundChangeIds?: string[] | null
  onSelectFile: (path: string) => void
  onLocateVersion: (versionId: string) => void
  onOpenHistory: (entries: ProjectFileHistoryEntry[]) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

/** 全项目的功能修改记录：一行一条功能描述，点它打开对应的归档日志。 */
function ProjectHistory({
  root,
  changed,
  roundChangeIds,
  onSelectFile,
  onLocateVersion,
  onOpenHistory,
  onToast
}: ProjectHistoryProps): React.JSX.Element {
  const [entries, setEntries] = useState<ProjectFileHistoryEntry[] | null>(null)
  /** 本项目最近一批归档日志：只用来判断一条记录属于哪条归档，列表本身不渲染它。 */
  const [logs, setLogs] = useState<ModificationLogEntry[]>([])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    setBusy(true)
    setEntries(null)
    setLogs([])
    // 归档日志与历史记录并发取：日志拿不到只影响分组口径（退回按问答分组），不影响列表本身。
    void window.api.modificationLog
      .list('', 500, root)
      .then((list) => {
        if (alive) {
          setLogs(list)
        }
      })
      .catch(() => {
        if (alive) {
          setLogs([])
        }
      })
    window.api.project
      .historyAll(root)
      .then((value) => {
        if (alive) {
          setEntries(value)
        }
      })
      .catch((failure: unknown) => {
        if (alive) {
          setEntries([])
          onToast(failure instanceof Error ? failure.message : String(failure), 'error')
        }
      })
      .finally(() => {
        if (alive) {
          setBusy(false)
        }
      })
    return () => {
      alive = false
    }
  }, [root])

  /**
   * 定位到某一轮时只列这一轮的记录：id 就是该轮落盘记录的 change.id，
   * 不依赖会话当前状态，归档里的同一条也能对上。
   */
  const scoped = useMemo(() => {
    const all = entries ?? []
    if (roundChangeIds) {
      const keep = new Set(roundChangeIds)
      return all.filter((entry) => keep.has(entry.id))
    }
    // 没定位到某一轮时只留当前改动文件的记录：列表与「本轮改动过的文件」保持一致，
    // 不再把整个项目的历史功能全铺出来。
    return all.filter((entry) => changed.has(normalizeInfoPath(entry.path)))
  }, [entries, roundChangeIds, changed])

  /**
   * 每条记录属于哪条归档日志：同一条归档里的多个功能合成一张卡片，
   * 点开也只会落到那一条日志上（与 App 里打开归档的匹配口径一致）。
   */
  const logIndex = useMemo(() => buildLogIndex(logs, scoped), [logs, scoped])

  /**
   * 以功能为单位归并：同一个功能描述（intent）合成一条，文件与问答都挂在它下面。
   * 定位到某一轮时改以「问答」为单位：一轮里改了几个文件都挂在同一条问答下面，
   * 否则一轮的 N 个文件会各自渲染一遍同样的问答。
   */
  const groups = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const unnamed = tr('未命名需求')
    const roundMode = Boolean(roundChangeIds)
    const map = new Map<string, FeatureGroup>()
    for (const entry of scoped) {
      const label = (entry.intent ?? entry.reason ?? '').trim() || unnamed
      if (keyword) {
        const hit =
          label.toLowerCase().includes(keyword) ||
          entry.path.toLowerCase().includes(keyword) ||
          entry.question.toLowerCase().includes(keyword)
        if (!hit) {
          continue
        }
      }
      const qaKey = `${entry.sessionId}|${entry.at}|${entry.question}`
      // 分组以归档为单位：同一条归档日志里的多个功能合成一张卡片。
      // 定位到某一轮时仍按问答分组（一轮可能跨多条归档）；匹配不到归档的老记录也退回问答。
      const logId = roundMode ? undefined : logIndex.get(entry.id)
      const groupKey = roundMode ? qaKey : logId ? `log:${logId}` : qaKey
      let group = map.get(groupKey)
      if (group) {
        group.entries.push(entry)
        if (!group.files.includes(entry.path)) {
          group.files.push(entry.path)
        }
        if (!group.labels.includes(label)) {
          group.labels.push(label)
        }
        group.edits += entry.edits
        group.lines += entry.lines
        group.at = Math.max(group.at, entry.at)
        if (group.label === unnamed && label !== unnamed) {
          group.label = label
        }
      } else {
        group = {
          key: groupKey,
          label,
          labels: [label],
          logId,
          at: entry.at,
          files: [entry.path],
          edits: entry.edits,
          lines: entry.lines,
          entries: [entry],
          qas: []
        }
        map.set(groupKey, group)
      }
      const qa = group.qas.find((item) => item.key === qaKey)
      if (qa) {
        if (!qa.files.includes(entry.path)) {
          qa.files.push(entry.path)
        }
        if (entry.answer.length > qa.answer.length) {
          qa.answer = entry.answer
        }
        qa.versionId = qa.versionId ?? entry.versionId
        qa.applied = qa.applied || entry.status === 'applied'
      } else {
        group.qas.push({
          key: qaKey,
          question: entry.question,
          answer: entry.answer,
          sessionTitle: entry.sessionTitle,
          at: entry.at,
          files: [entry.path],
          versionId: entry.versionId,
          applied: entry.status === 'applied'
        })
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at)
  }, [scoped, query, roundChangeIds, logIndex])

  /** 去重后的问答总数：一轮改 5 个文件也只算 1 次问答。 */
  const qaCount = useMemo(
    () => groups.reduce((sum, group) => sum + group.qas.length, 0),
    [groups]
  )

  const files = useMemo(() => new Set(scoped.map((entry) => entry.path)), [scoped])

  return (
    <div className="pi-block pi-history-all">
      <div className="pi-block-title first">
        <MessageSquare size={13} />
        {roundChangeIds ? tr('本轮修改记录') : tr('功能修改记录')}
        <span className="pi-muted small">
          {roundChangeIds
            ? ''
            : `${tfr(`${numberFormatter.format(groups.length)} 条归档`)} · `}
          {tfr(`${numberFormatter.format(files.size)} 个文件`)} ·{' '}
          {tfr(`${numberFormatter.format(qaCount)} 次问答`)}
        </span>
      </div>
      <div className="pi-history-tools">
        <label className="pi-search">
          <Search size={12} />
          <input
            value={query}
            placeholder={tr('按文件名或功能描述过滤')}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button className="icon-btn" title={tr('清空')} onClick={() => setQuery('')}>
              <X size={11} />
            </button>
          ) : null}
        </label>
        {busy ? <span className="pi-muted small">{tr('读取中…')}</span> : null}
      </div>
      {!entries ? (
        <div className="pi-muted">{tr('读取中…')}</div>
      ) : groups.length === 0 ? (
        <div className="pi-muted">
          {scoped.length === 0
            ? roundChangeIds
              ? tr('这一轮没有可展示的修改记录。')
              : entries && entries.length
                ? tr('当前没有改过的文件，「文件修改」只列改过的文件。')
                : tr('这个项目还没有 AI 修改记录。')
            : tr('没有匹配的功能修改记录。')}
        </div>
      ) : (
        <div className="pi-history pi-history-scroll">
          {groups.map((group) => {
            const versionId = [...group.entries].reverse().find((entry) => entry.versionId)?.versionId
            const open = (): void => onOpenHistory(group.entries)
            return (
              <div key={group.key} className="pi-history-item">
                <div className="pi-history-row">
                  <div
                    className="pi-history-main"
                    role="button"
                    tabIndex={0}
                    title={tr('点击打开这条修改的归档日志：左侧切到「归档日志」并选中该条')}
                    onClick={open}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        open()
                      }
                    }}
                  >
                    <span
                      className={`pi-tag ${
                        group.entries.some((entry) => entry.status === 'applied') ? 'changed' : ''
                      }`}
                      title={group.labels.length > 1 ? group.labels.join('、') : undefined}
                    >
                      {group.label}
                    </span>
                    {group.labels.length > 1 ? (
                      <span className="pi-tag-more" title={group.labels.join('、')}>
                        {`+${group.labels.length - 1}`}
                      </span>
                    ) : null}
                    <span className="pi-muted small pi-history-meta">
                      {new Date(group.at).toLocaleDateString('zh-CN')} ·{' '}
                      {tfr(`${group.files.length} 个文件`)} ·{' '}
                      {tfr(`${group.entries.length} 次修改`)}
                      {group.lines === 0
                        ? ''
                        : group.lines > 0
                          ? tfr(` +${group.lines} 行`)
                          : tfr(` ${group.lines} 行`)}
                    </span>
                    <span className="pi-history-open">
                      <ArrowUpRight size={11} />
                      {tr('打开归档')}
                    </span>
                  </div>
                  <button
                    className="icon-btn pi-history-locate"
                    disabled={!versionId}
                    title={
                      versionId
                        ? tr('在左侧版本列表里定位这次修改')
                        : tr('这条记录来自旧版本，没有关联版本')
                    }
                    onClick={() => {
                      if (versionId) {
                        onLocateVersion(versionId)
                      }
                    }}
                  >
                    <GitBranch size={13} />
                  </button>
                </div>
                {roundChangeIds ? null : (
                <div className="pi-history-files">
                  <span className="pi-history-files-label">{tr('修改文件')}</span>
                  {group.files.map((path) => (
                    <button
                      key={path}
                      className={`pi-history-file${changed.has(path) ? ' changed' : ''}`}
                      title={tr('在右侧打开这个文件的详情')}
                      onClick={() => onSelectFile(path)}
                    >
                      <FileCode2 size={11} />
                      {path}
                    </button>
                  ))}
                </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** 一条问答：同一文件在同一轮被改多次也只渲染一遍，补丁数合起来。 */
interface FileQaGroup {
  key: string
  label: string
  question: string
  answer: string
  sessionTitle: string
  at: number
  edits: number
  lines: number
  /** 这条问答下的全部记录 id：外部定位命中任一条就算命中它。 */
  ids: string[]
  versionId?: string
  applied: boolean
}

interface FileInsightProps {
  root: string
  path: string
  tags?: string[]
  changed: boolean
  changedRanges: ChangedRanges
  /** 视角：info 看功能/业务描述与关系图，changes 看改动行与该文件的修改记录。 */
  mode: 'info' | 'changes'
  onOpenFile: (path: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
  /** 外部定位请求：自动展开命中的那一条修改记录。 */
  focus?: ProjectFocus | null
  /** 定位到某一轮时只列这一轮的记录（change.id 集合）；null 表示看该文件全部历史。 */
  roundChangeIds?: string[] | null
  /** 跳到左侧版本列表并定位。 */
  onLocateVersion: (versionId: string) => void
  /** 点开一条修改记录：切到左侧「修改日志」并选中对应归档，聊天区保持原样。 */
  onOpenHistory: (entries: ProjectFileHistoryEntry[]) => void
}

function FileInsight({
  root,
  path,
  tags = [],
  changed,
  changedRanges,
  mode,
  onOpenFile,
  onToast,
  focus,
  roundChangeIds,
  onLocateVersion,
  onOpenHistory
}: FileInsightProps): React.JSX.Element {
  const [outline, setOutline] = useState<ProjectOutlineView | null>(null)
  const [outlineBusy, setOutlineBusy] = useState(true)
  const [history, setHistory] = useState<ProjectFileHistoryEntry[] | null>(null)
  const [graph, setGraph] = useState<ProjectFileGraphView | null>(null)
  const [graphBusy, setGraphBusy] = useState(false)
  /** 函数名下方就地展开的调用传导，按符号名缓存一次解析结果。 */
  const [chains, setChains] = useState<Record<string, ProjectSymbolChain>>({})
  const [chainOpen, setChainOpen] = useState<string | null>(null)
  const [chainBusy, setChainBusy] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  /**
   * 历史记录按问答归并：同一文件在同一轮被改多次会生成多条记录，
   * 逐条渲染就会出现「同一条问答显示很多遍」。
   */
  const historyQas = useMemo<FileQaGroup[]>(() => {
    const scoped = roundChangeIds
      ? (history ?? []).filter((entry) => roundChangeIds.includes(entry.id))
      : (history ?? [])
    const unnamed = tr('未命名需求')
    const map = new Map<string, FileQaGroup>()
    for (const entry of scoped) {
      const key = `${entry.sessionId}|${entry.at}|${entry.question}`
      const label = (entry.intent ?? entry.reason ?? '').trim() || unnamed
      const qa = map.get(key)
      if (qa) {
        qa.ids.push(entry.id)
        qa.edits += entry.edits
        qa.lines += entry.lines
        qa.applied = qa.applied || entry.status === 'applied'
        qa.versionId = qa.versionId ?? entry.versionId
        if (entry.answer.length > qa.answer.length) {
          qa.answer = entry.answer
        }
        if (qa.label === unnamed && label !== unnamed) {
          qa.label = label
        }
      } else {
        map.set(key, {
          key,
          label,
          question: entry.question,
          answer: entry.answer,
          sessionTitle: entry.sessionTitle,
          at: entry.at,
          edits: entry.edits,
          lines: entry.lines,
          ids: [entry.id],
          versionId: entry.versionId,
          applied: entry.status === 'applied'
        })
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at)
  }, [history, roundChangeIds])

  useEffect(() => {
    let alive = true
    setOutlineBusy(true)
    setChains({})
    setChainOpen(null)
    setChainBusy(null)
    window.api.project
      .outline(path, root)
      .then((value) => {
        if (alive) {
          setOutline(value)
        }
      })
      .catch((failure: unknown) => {
        if (alive) {
          onToast(failure instanceof Error ? failure.message : String(failure), 'error')
        }
      })
      .finally(() => {
        if (alive) {
          setOutlineBusy(false)
        }
      })
    if (mode === 'changes') {
      window.api.project
        .fileHistory(path, root)
        .then((value) => {
          if (alive) {
            setHistory(value)
          }
        })
        .catch(() => {
          if (alive) {
            setHistory([])
          }
        })
    } else {
      setHistory([])
    }
    return () => {
      alive = false
    }
  }, [path, root, mode])

  const symbolChanged = (symbol: ProjectOutlineSymbol): boolean =>
    changedRanges.some(([start, end]) => symbol.start <= end && symbol.end >= start)

  const toggleSection = (key: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  // 关系图不再等用户点按钮：打开文件就算一次，避免「经常看不到」。
  // 文件信息视角和文件修改视角都要显示关系图，这里不再按 mode 提前返回。
  useEffect(() => {
    let alive = true
    setGraph(null)
    setGraphBusy(true)
    window.api.project
      .fileGraph(path, root)
      .then((value) => {
        if (alive) {
          setGraph(value)
        }
      })
      .catch(() => {
        if (alive) {
          setGraph(null)
        }
      })
      .finally(() => {
        if (alive) {
          setGraphBusy(false)
        }
      })
    return () => {
      alive = false
    }
  }, [path, root])

  const loadGraph = async (): Promise<void> => {
    setGraphBusy(true)
    try {
      setGraph(await window.api.project.fileGraph(path, root))
    } catch (failure) {
      onToast(failure instanceof Error ? failure.message : String(failure), 'error')
    } finally {
      setGraphBusy(false)
    }
  }

  // 点函数名就地展开/收起它自己的调用传导：算过的直接复用，不重复解析。
  const toggleChain = async (symbol: string): Promise<void> => {
    if (chainOpen === symbol) {
      setChainOpen(null)
      return
    }
    setChainOpen(symbol)
    if (chains[symbol]) {
      return
    }
    setChainBusy(symbol)
    try {
      const value = await window.api.project.symbolChain(path, symbol, root)
      setChains((prev) => ({ ...prev, [symbol]: value }))
    } catch (failure) {
      onToast(failure instanceof Error ? failure.message : String(failure), 'error')
    } finally {
      setChainBusy((current) => (current === symbol ? null : current))
    }
  }

  return (
    <div className="pi-insight">
      <div className="pi-insight-head">
        <div className="pi-insight-title">
          <strong title={path}>{baseName(path)}</strong>
          {changed ? <span className="pi-tag changed">{tr('本轮改动')}</span> : null}
        </div>
        <button className="btn ghost small" onClick={() => onOpenFile(path)}>
          <FolderOpen size={13} />
          {tr('打开文件')}
        </button>
      </div>
      {mode === 'info' ? (
        <>
      <div className="pi-block">
        <div className="pi-block-title">
          <Sparkles size={13} />
          {tr('标签')}
        </div>
        <div className={tags.length ? 'pi-note' : 'pi-muted'}>
          {tags.length ? tags.join(' · ') : tr('这个文件还没有标签，可在问答下方点「整理摘要」。')}
        </div>
      </div>
        </>
      ) : null}

      <div className="pi-block">
        <div className="pi-block-title">
          <Share2 size={13} />
          {tr('与其它文件的关系')}
          <button className="btn ghost small" disabled={graphBusy} onClick={() => void loadGraph()}>
            {graphBusy ? tr('分析中…') : tr('重新分析')}
          </button>
        </div>
        {graphBusy && !graph ? (
          <div className="pi-muted">{tr('按语法树索引分析这个文件调用了谁、又被谁调用…')}</div>
        ) : !graph ? (
          <div className="pi-muted">{tr('暂时拿不到关系图，可点「重新分析」重试。')}</div>
        ) : graph.edges.length === 0 ? (
          <div className="pi-muted">{tr('索引里没有和这个文件相关的跨文件调用。')}</div>
        ) : (
          <FileGraphView graph={graph} onOpenFile={onOpenFile} />
        )}
      </div>

      <div className="pi-block">
        <button className="pi-block-title as-button" onClick={() => toggleSection('outline')}>
          {collapsed.has('outline') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          {tr('结构骨架')}
          {outline ? (
            <span className="pi-muted small">
              {tfr(`${outline.symbols.length} 个符号 · 共 ${outline.totalLines} 行`)}
            </span>
          ) : null}
        </button>
        {collapsed.has('outline') ? null : outlineBusy ? (
          <div className="pi-muted">{tr('解析中…')}</div>
        ) : !outline || outline.symbols.length === 0 ? (
          <div className="pi-muted">{outline?.message ?? tr('这个文件没有可解析的结构。')}</div>
        ) : (
          <div className="pi-symbols">
            {outline.symbols.map((symbol) => {
              const open = chainOpen === symbol.name
              const value = chains[symbol.name]
              return (
                <div key={`${symbol.name}-${symbol.start}`}>
                  <button
                    className={`pi-symbol${symbolChanged(symbol) ? ' changed' : ''}${open ? ' open' : ''}`}
                    onClick={() => void toggleChain(symbol.name)}
                    title={open ? tr('收起调用传导') : tr('在函数名下方展开它的调用传导')}
                  >
                    {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                    <span className={`pi-kind kind-${symbol.kind}`}>{symbol.kind}</span>
                    <span className="pi-symbol-name">
                      {symbol.owner ? `${symbol.owner}.` : ''}
                      {symbol.name}
                    </span>
                    <span className="pi-symbol-line">
                      {symbol.start}-{symbol.end}
                    </span>
                  </button>
                  {open ? (
                    <div className="pi-symbol-chain">
                      {chainBusy === symbol.name ? (
                        <div className="pi-muted">{tr('解析中…')}</div>
                      ) : value ? (
                        <SymbolChainBody chain={value} />
                      ) : (
                        <div className="pi-muted">{tr('没能解析出调用链，可再点一次重试。')}</div>
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {mode === 'changes' ? (
      <div className="pi-block">
        <div className="pi-block-title">
          <MessageSquare size={13} />
          {tr('本文件的修改记录')}
          {historyQas.length ? (
            <span className="pi-muted small">{tfr(`${historyQas.length} 次问答`)}</span>
          ) : null}
        </div>
        {!history ? (
          <div className="pi-muted">{tr('读取中…')}</div>
        ) : historyQas.length === 0 ? (
          <div className="pi-muted">
            {roundChangeIds ? tr('这一轮没有改这个文件。') : tr('这个文件还没有被 AI 改过。')}
          </div>
        ) : (
          <div className="pi-history">
            {historyQas.map((qa) => {
              const highlighted = Boolean(
                (focus?.changeId && qa.ids.includes(focus.changeId)) ||
                  (focus?.versionId && qa.versionId === focus.versionId)
              )
              /** 点卡片：把这一组记录交给上层，由上层找出对应归档并在左侧与聊天区打开。 */
              const openArchive = (): void =>
                onOpenHistory((history ?? []).filter((entry) => qa.ids.includes(entry.id)))
              return (
                <div
                  key={qa.key}
                  className={`pi-history-item${highlighted ? ' focused' : ''}`}
                >
                  <div className="pi-history-row">
                    <div
                      className="pi-history-main"
                      role="button"
                      tabIndex={0}
                      title={tr('点击打开这条修改的归档日志：左侧切到「归档日志」并选中该条')}
                      onClick={openArchive}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          openArchive()
                        }
                      }}
                    >
                      <span className={`pi-tag ${qa.applied ? 'changed' : ''}`}>
                        {qa.label}
                      </span>
                      <span className="pi-muted small pi-history-meta">
                        {new Date(qa.at).toLocaleDateString('zh-CN')}
                      </span>
                      <span className="pi-history-open">
                        <ArrowUpRight size={11} />
                        {tr('打开归档')}
                      </span>
                    </div>
                    <button
                      className="icon-btn pi-history-locate"
                      disabled={!qa.versionId}
                      title={
                        qa.versionId
                          ? tr('在左侧版本列表里定位这次修改')
                          : tr('这条记录来自旧版本，没有关联版本')
                      }
                      onClick={() => {
                        if (qa.versionId) {
                          onLocateVersion(qa.versionId)
                        }
                      }}
                    >
                      <GitBranch size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      ) : null}

    </div>
  )
}

function ChainBranch({ branch, depth }: { branch: ProjectChainBranch; depth: number }): React.JSX.Element {
  return (
    <div className="pi-chain-branch">
      <div className="pi-chain-node" style={{ paddingLeft: depth * 14 }}>
        {depth > 0 ? <span className="pi-chain-arrow">↳</span> : null}
        <strong>{branch.name}</strong>
        <span className="pi-dim">
          {branch.file}:{branch.start}
        </span>
      </div>
      {branch.children.map((child, index) => (
        <ChainBranch key={`${child.file}-${child.start}-${index}`} branch={child} depth={depth + 1} />
      ))}
    </div>
  )
}

/** 函数名下方就地展开的调用传导正文（原底部那个独立区块搬到这里）。 */
function SymbolChainBody({ chain }: { chain: ProjectSymbolChain }): React.JSX.Element {
  return (
    <div className="pi-chain">
      <div className="pi-chain-meta">
        {chain.status === 'ok'
          ? tfr(`被调用 ${chain.callCount} 次`)
          : chain.status === 'high-frequency'
            ? tfr(`高频调用 ${chain.callCount} 次，入口太多，不再逐层展开`)
            : chain.status === 'no-def'
              ? tr('源码里没有这个符号的定义')
              : tr('未能解析出调用链')}
      </div>
      {chain.root ? <ChainBranch branch={chain.root} depth={0} /> : null}
      {chain.business.length ? (
        <div className="pi-business chain">
          <div className="pi-block-title small">{tr('相关业务')}</div>
          <ul>
            {chain.business.map((note, index) => (
              <li key={`${index}-${note.slice(0, 8)}`}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** 关系图布局：本文件在中心，其余文件按调用关系绕一圈。 */
function graphLayout(
  graph: ProjectFileGraphView,
  width: number,
  height: number,
  radius: number
): {
  center: string
  limited: string[]
  width: number
  height: number
  positions: Map<string, { x: number; y: number }>
} {
  const center = graph.path
  const others: string[] = []
  for (const edge of graph.edges) {
    const other = edge.source === center ? edge.target : edge.source
    if (other !== center && !others.includes(other)) {
      others.push(other)
    }
  }
  const limited = others.slice(0, 18)
  const cx = width / 2
  const cy = height / 2
  const positions = new Map<string, { x: number; y: number }>()
  positions.set(center, { x: cx, y: cy })
  limited.forEach((path, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(1, limited.length) - Math.PI / 2
    positions.set(path, {
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius
    })
  })
  return { center, limited, width, height, positions }
}

/** 关系图画布：内联缩略图与放大视图共用，只差尺寸与箭头 marker 的 id 前缀。 */
function GraphSvg({
  graph,
  width,
  height,
  radius,
  idPrefix,
  onOpenFile
}: {
  graph: ProjectFileGraphView
  width: number
  height: number
  radius: number
  idPrefix: string
  onOpenFile: (path: string) => void
}): React.JSX.Element {
  const layout = useMemo(
    () => graphLayout(graph, width, height, radius),
    [graph, width, height, radius]
  )
  const arrowOut = `${idPrefix}-arrow-out`
  const arrowIn = `${idPrefix}-arrow-in`
  return (
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label={tr('文件关系图')}>
        <defs>
          <marker id={arrowOut} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" fill="var(--muted)" />
          </marker>
          <marker id={arrowIn} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" fill="var(--ok)" />
          </marker>
        </defs>
        {graph.edges.map((edge, index) => {
          const from = layout.positions.get(edge.source)
          const to = layout.positions.get(edge.target)
          if (!from || !to) {
            return null
          }
          const outgoing = edge.source === layout.center
          return (
            <line
              key={`${edge.source}-${edge.target}-${index}`}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              className={outgoing ? 'pi-edge out' : 'pi-edge in'}
              markerEnd={outgoing ? `url(#${arrowOut})` : `url(#${arrowIn})`}
            />
          )
        })}
        {[layout.center, ...layout.limited].map((path) => {
          const point = layout.positions.get(path)
          if (!point) {
            return null
          }
          const isCenter = path === layout.center
          return (
            <g
              key={path}
              className={isCenter ? 'pi-node-g center' : 'pi-node-g'}
              onClick={(event) => {
                if (!isCenter) {
                  // 点节点是打开文件，不要顺手把放大视图也弹出来。
                  event.stopPropagation()
                  onOpenFile(path)
                }
              }}
            >
              <circle cx={point.x} cy={point.y} r={isCenter ? 9 : 6} />
              <text x={point.x} y={point.y - (isCenter ? 14 : 11)} textAnchor="middle">
                {baseName(path)}
              </text>
            </g>
          )
        })}
      </svg>
  )
}

/** 关系图：内联缩略图点一下就放大铺满一屏，放大后点节点或按 Esc 退回。 */
function FileGraphView({
  graph,
  onOpenFile
}: {
  graph: ProjectFileGraphView
  onOpenFile: (path: string) => void
}): React.JSX.Element {
  const [zoom, setZoom] = useState(false)

  useEffect(() => {
    if (!zoom) {
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setZoom(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom])

  const openFromZoom = (path: string): void => {
    setZoom(false)
    onOpenFile(path)
  }
  const summary = tfr(`${graph.edges.length} 条文件关系 · 索引 ${graph.symbols} 个定义`)

  return (
    <div className="pi-graph">
      <div
        className="pi-graph-canvas"
        role="button"
        tabIndex={0}
        title={tr('点击放大关系图')}
        onClick={() => setZoom(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setZoom(true)
          }
        }}
      >
        <GraphSvg
          graph={graph}
          width={660}
          height={380}
          radius={140}
          idPrefix="pi"
          onOpenFile={onOpenFile}
        />
        <span className="pi-graph-zoom-hint">
          <Maximize2 size={11} />
          {tr('放大')}
        </span>
      </div>
      <div className="pi-graph-legend">
        <span className="pi-legend out">{tr('这个文件调用别人')}</span>
        <span className="pi-legend in">{tr('别人调用这个文件')}</span>
        {graph.edges.reduce((count, edge) => count + edge.symbols.length, 0) > 0 ? (
          <span className="pi-muted small">
            {summary}
            {graph.failures.length ? ` · ${graph.failures[0]}` : ''}
          </span>
        ) : null}
      </div>

      {zoom ? (
        <div className="pi-graph-zoom-backdrop" onClick={() => setZoom(false)}>
          <div className="pi-graph-zoom" onClick={(event) => event.stopPropagation()}>
            <div className="pi-graph-zoom-head">
              <strong>
                <Share2 size={13} /> {tr('文件关系图')} · {baseName(graph.path)}
              </strong>
              <span className="pi-muted small">{summary}</span>
              <button className="icon-btn" title={tr('关闭放大视图')} onClick={() => setZoom(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="pi-graph-zoom-body">
              <GraphSvg
                graph={graph}
                width={1180}
                height={760}
                radius={300}
                idPrefix="pi-zoom"
                onOpenFile={openFromZoom}
              />
            </div>
            <div className="pi-graph-zoom-foot">
              <span className="pi-legend out">{tr('这个文件调用别人')}</span>
              <span className="pi-legend in">{tr('别人调用这个文件')}</span>
              <span className="pi-muted small">{tr('点节点打开对应文件；按 Esc 关闭')}</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
