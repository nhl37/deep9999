import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  RefreshCw
} from 'lucide-react'
import type { FileEntry } from '@shared/types'
import { tr, tf } from '@shared/i18n'

interface FileTreeProps {
  root: string | null
  activePath: string | null
  refreshKey: number
  onOpen: (path: string) => void
  onOpenFolder: () => void
  onRefresh: () => void
  onViewInfo: () => void
  onError: (message: string) => void
}

export default function FileTree({
  root,
  activePath,
  refreshKey,
  onOpen,
  onOpenFolder,
  onRefresh,
  onViewInfo,
  onError
}: FileTreeProps): React.JSX.Element {
  const [cache, setCache] = useState<Record<string, FileEntry[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ '': true })
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [filter, setFilter] = useState('')
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!contextMenu) {
      return
    }
    const close = (): void => setContextMenu(null)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close()
      }
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  const load = useCallback(
    async (path: string): Promise<void> => {
      if (!root) {
        return
      }
      setLoading((prev) => ({ ...prev, [path]: true }))
      try {
        const entries = await window.api.project.readDir(path, root)
        setCache((prev) => ({ ...prev, [path]: entries }))
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error))
      } finally {
        setLoading((prev) => ({ ...prev, [path]: false }))
      }
    },
    [onError, root]
  )

  useEffect(() => {
    setCache({})
    setExpanded({ '': true })
    if (root) {
      void load('')
    }
  }, [root, refreshKey, load])

  const toggle = useCallback(
    (entry: FileEntry): void => {
      if (!entry.isDir) {
        onOpen(entry.path)
        return
      }
      const next = !expanded[entry.path]
      setExpanded((prev) => ({ ...prev, [entry.path]: next }))
      if (next && !cache[entry.path]) {
        void load(entry.path)
      }
    },
    [cache, expanded, load, onOpen]
  )

  const rows = useMemo(() => {
    const result: React.JSX.Element[] = []
    const needle = filter.trim().toLowerCase()
    const walk = (dir: string, depth: number): void => {
      for (const entry of cache[dir] ?? []) {
        if (needle && !entry.name.toLowerCase().includes(needle)) {
          continue
        }
        const isOpen = Boolean(expanded[entry.path])
        result.push(
          <button
            key={entry.path}
            className={`tree-row${activePath === entry.path ? ' active' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            title={entry.path}
            onClick={() => toggle(entry)}
          >
            {entry.isDir ? (
              isOpen ? (
                <ChevronDown size={13} className="tree-chevron" />
              ) : (
                <ChevronRight size={13} className="tree-chevron" />
              )
            ) : (
              <span className="tree-chevron" />
            )}
            {entry.isDir ? (
              isOpen ? (
                <FolderOpen size={14} className="icon-folder" />
              ) : (
                <Folder size={14} className="icon-folder" />
              )
            ) : (
              <FileText size={14} className="icon-file" />
            )}
            <span className="tree-name">{entry.name}</span>
            {loading[entry.path] ? <span className="tree-loading" /> : null}
          </button>
        )
        if (entry.isDir && isOpen) {
          walk(entry.path, depth + 1)
        }
      }
    }
    if (root) {
      walk('', 0)
    }
    return result
  }, [activePath, cache, expanded, filter, loading, root, toggle])

  if (!root) {
    return (
      <div className="empty-side">
        <Folder size={28} />
        <p>{tr('还没有打开项目')}</p>
        <button className="btn primary" onClick={onOpenFolder}>
          {tr('打开文件夹')}
        </button>
      </div>
    )
  }

  return (
    <div
      className="file-tree"
      onContextMenu={(event) => {
        event.preventDefault()
        setContextMenu({ x: event.clientX, y: event.clientY })
      }}
    >
      <div className="tree-toolbar">
        <button className="icon-btn" title={tr('查看变更信息')} onClick={onViewInfo}>
          <ListTree size={14} />
        </button>
        <button className="icon-btn" title={tr('刷新')} onClick={onRefresh}>
          <RefreshCw size={14} />
        </button>
      </div>
      <input
        className="tree-filter"
        placeholder={tr('按名称过滤…')}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div className="tree-scroll">{rows}</div>
      {contextMenu ? (
        <div
          className="tree-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              setContextMenu(null)
              onViewInfo()
            }}
          >
            <ListTree size={14} /> {tr('查看变更信息')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
