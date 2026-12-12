import { tr, tf } from '@shared/i18n'
import { useEffect, useState } from 'react'
import { Check, Copy, ListTree, RefreshCw, X } from 'lucide-react'
import type {
  AppSettings,
  ProjectInfoFilters,
  ProjectInfoUpdateResult
} from '@shared/types'

interface ProjectInfoDialogProps {
  result: ProjectInfoUpdateResult
  settings: AppSettings
  modelName: string
  projectRoot: string
  onSettingsSaved: (settings: AppSettings) => void
  onResult: (result: ProjectInfoUpdateResult) => void
  onClose: () => void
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

export default function ProjectInfoDialog({
  result,
  settings,
  modelName,
  projectRoot,
  onSettingsSaved,
  onResult,
  onClose
}: ProjectInfoDialogProps): React.JSX.Element {
  const [filters, setFilters] = useState<ProjectInfoFilters>(settings.projectInfo)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setFilters(settings.projectInfo)
  }, [settings.projectInfo])

  useEffect(() => {
    setCopyState('idle')
  }, [result.content])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : String(refreshError))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="editor-pane project-info-pane" aria-label={tr('变更信息')}>
      <div className="modal-head">
        <div className="modal-title">
          <ListTree size={15} />
          <span>{tr('变更信息')}</span>
        </div>
        <button className="icon-btn" onClick={onClose} title={tr('关闭')}>
          <X size={15} />
        </button>
      </div>

      <div className="project-info-scroll">
        <div className="project-info-stats">
          <div className="project-info-stat">
            <span>{tr('文件 / 目录')}</span>
            <strong>
              {numberFormatter.format(result.fileCount)} / {numberFormatter.format(result.directoryCount)}
            </strong>
          </div>
          <div className="project-info-stat">
            <span>{tr('字符数')}</span>
            <strong>{numberFormatter.format(result.characterCount)}</strong>
          </div>
          <div className="project-info-stat">
            <span>{tr('预计输入 Tokens')}</span>
            <strong>{numberFormatter.format(result.estimatedTokens)}</strong>
          </div>
          <div className="project-info-stat cost">
            <span>{tr('预计费用 · 缓存未命中')}</span>
            <strong>{formatCurrency(result.estimatedCost)}</strong>
          </div>
          <div className="project-info-stat">
            <span>{tr('预计费用 · 缓存命中')}</span>
            <strong>{formatCurrency(result.estimatedCachedCost)}</strong>
          </div>
          <div className="project-info-stat">
            <span>{tr('当前计费模型')}</span>
            <strong className="model-name">{modelName}</strong>
          </div>
        </div>

        <div className="project-info-filters">
          <label>
            <span>{tr('路径')}</span>
            <input
              value={filters.ignorePaths}
              placeholder={tr('例如 build,src/**/generated')}
              disabled={refreshing}
              onChange={(event) => updateFilter('ignorePaths', event.target.value)}
            />
          </label>
          <label>
            <span>{tr('文件')}</span>
            <input
              value={filters.ignoreFiles}
              placeholder={tr('例如 *.min.js,Secret.java')}
              disabled={refreshing}
              onChange={(event) => updateFilter('ignoreFiles', event.target.value)}
            />
          </label>
          <label>
            <span>{tr('项目信息收录类型')}</span>
            <input
              value={filters.includeExtensions}
              placeholder={tr('多个扩展名用逗号分隔，留空=全部')}
              disabled={refreshing}
              onChange={(event) => updateFilter('includeExtensions', event.target.value)}
            />
          </label>
          <button
            className="btn primary project-info-refresh"
            disabled={refreshing}
            onClick={() => void refresh()}
            title={tr('保存过滤配置并重新生成文件清单；AI 添加的业务摘要与文件备注不会被改动')}
          >
            <RefreshCw size={14} className={refreshing ? 'spinning' : ''} />
            {refreshing ? '更新中…' : '重新更新'}
          </button>
        </div>

        <div className="project-info-notice muted small">
          {tr('「路径 / 文件」是 AI 扫描和代码定位时直接忽略的目标；AI 只在命中批量垃圾（至少 3 个不同文件）时自动补充，也可以直接修改。')}
        </div>
        <div className="project-info-notice muted small">
          {tr('「项目信息收录类型」只决定哪些扩展名进入文件清单，留空表示全部；「重新更新」只刷新文件清单，业务摘要与文件备注不会被改动。')}
        </div>

        {error ? <div className="project-info-error">{error}</div> : null}

        <div className="project-info-meta">
          <div className="project-info-path" title={result.path}>
            {result.path}
          </div>
          <div className="muted small">
            单价：缓存未命中 ¥{result.inputPricePerMillion}/百万 Tokens，缓存命中 ¥
            {result.cachedInputPricePerMillion}/百万 Tokens
          </div>
        </div>

        <pre className="project-info-preview" tabIndex={0}>
          {result.content}
        </pre>
      </div>

      <div className="modal-foot project-info-foot">
        <span className="muted small project-info-tip">
          {tr('Token 为本地估算，费用按输入 Token 换算，实际扣费以服务商账单为准。')}
        </span>
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => void copyContent()}>
            {copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />}
            {copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制内容'}
          </button>
          <button className="btn primary" onClick={onClose}>
            {tr('关闭')}
          </button>
        </div>
      </div>
    </div>
  )
}
