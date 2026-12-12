import { useState } from 'react'
import { Clock, Copy, File as FileIcon, HardDrive, X } from 'lucide-react'
import type { FileStat } from '@shared/types'
import { tr, tfr } from '@shared/i18n'

interface FileInfoPaneProps {
  stat: FileStat
  onClose: () => void
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
}

function formatTime(ms: number): string {
  if (!ms) {
    return tr('未知')
  }
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`
}

export default function FileInfoPane({
  stat,
  onClose,
  onToast
}: FileInfoPaneProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const name = stat.path.split('/').pop() ?? stat.path

  const copy = async (text: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
      onToast(tfr(`已复制${tr(label)}`), 'success')
    } catch {
      onToast(tr('复制失败'), 'error')
    }
  }

  return (
    <div className="editor-pane file-info-pane">
      <div className="tabs">
        <div className="tab active" title={stat.path}>
          <FileIcon size={13} className="icon-file" />
          <span className="tab-name">{name}</span>
          <button className="tab-close" title={tr('关闭')} onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>
      <div className="file-info-body">
        <div className="file-info-hero">
          <div className="file-info-icon">
            <FileIcon size={26} />
          </div>
          <div className="file-info-hero-text">
            <div className="file-info-name">{name}</div>
            <div className="file-info-kind">
              {tr(stat.kind)} · {tr('无法以文本方式打开')}
            </div>
          </div>
        </div>

        <dl className="file-info-list">
          <div>
            <dt>{tr('项目内路径')}</dt>
            <dd>
              <code>{stat.path}</code>
            </dd>
          </div>
          <div>
            <dt>{tr('完整路径')}</dt>
            <dd>
              <code>{stat.absolutePath}</code>
            </dd>
          </div>
          <div>
            <dt>
              <HardDrive size={12} /> {tr('大小')}
            </dt>
            <dd>{formatSize(stat.size)}</dd>
          </div>
          <div>
            <dt>
              <Clock size={12} /> {tr('最后修改')}
            </dt>
            <dd>{formatTime(stat.mtimeMs)}</dd>
          </div>
          <div>
            <dt>{tr('类型')}</dt>
            <dd>
              {tr(stat.kind)}
              {stat.language !== 'plaintext' ? ` · ${stat.language}` : ''}
            </dd>
          </div>
        </dl>

        <div className="file-info-actions">
          <button className="btn ghost" onClick={() => void copy(stat.path, '项目内路径')}>
            <Copy size={13} /> {copied ? tr('已复制') : tr('复制路径')}
          </button>
        </div>

        <p className="muted small file-info-note">
          {stat.tooLarge
            ? tr('文件超过编辑器的文本读取上限（5MB），为节省内存只显示元数据。')
            : tr('这是二进制文件，编辑器不做文本解码；如需查看内容请用系统中对应的应用打开。')}
        </p>
      </div>
    </div>
  )
}
