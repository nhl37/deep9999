import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Settings2,
  X
} from 'lucide-react'
import type { GitEnvStatus, GitInstallProgress, GitSource } from '@shared/types'
import { tr } from '@shared/i18n'
import { AiConfigHelp } from './AiConfigHelp'

/**
 * 版本面板顶部的 git 状态条。
 *
 * 存在的理由：没装 git 时版本功能静默失效，界面只显示「还没有版本记录」，
 * 用户会以为是产品坏了。这里把原因摆出来，并给一条能走通的路：
 * Windows 一键装（MinGit，不需要管理员权限），其它系统给命令。
 *
 * 装好之后不消失，而是缩成一行小字（版本 + 来源 + 设置入口），
 * 因为「换一份 git 用」也要有地方点。
 */
function sourceLabel(source: GitSource): string {
  if (source === 'override') {
    return tr('手动指定')
  }
  if (source === 'bundled') {
    return tr('软件自带')
  }
  return tr('系统')
}

export default function GitSetupBar({ onReady }: { onReady?: () => void }) {
  const [env, setEnv] = useState<GitEnvStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<GitInstallProgress | null>(null)
  const [manualPath, setManualPath] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const refresh = async (): Promise<void> => {
    const status = await window.api.git.status()
    setEnv(status)
    if (status.found) {
      setOpen(false)
      onReady?.()
    }
  }

  useEffect(() => {
    void refresh()
    return window.api.git.onProgress((next) => {
      setProgress(next)
      if (next.phase === 'done') {
        setInstalling(false)
      }
    })
    // 只在挂载时拉一次；之后由按钮和进度事件驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!env) {
    return null
  }

  const copy = async (command: string): Promise<void> => {
    await navigator.clipboard.writeText(command)
    setCopied(command)
    window.setTimeout(() => setCopied(null), 1600)
  }

  const install = async (): Promise<void> => {
    setInstalling(true)
    setError(null)
    setProgress(null)
    const result = await window.api.git.install()
    setInstalling(false)
    if (!result.ok) {
      setError(result.error ?? tr('安装失败'))
      return
    }
    await refresh()
  }

  const saveManual = async (): Promise<void> => {
    setError(null)
    const status = await window.api.git.setPath(manualPath.trim() || null)
    setEnv(status)
    if (!status.found) {
      setError(`${tr('这个路径跑不起来 git：')}${manualPath.trim() || tr('（空）')}`)
      return
    }
    setOpen(false)
    onReady?.()
  }

  const percent =
    progress?.phase === 'download' && progress.total
      ? Math.min(100, Math.round(((progress.received ?? 0) / progress.total) * 100))
      : 0

  const phaseText = (): string => {
    if (!installing) {
      return ''
    }
    if (!progress || progress.phase === 'resolve') {
      return tr('正在准备下载…')
    }
    if (progress.phase === 'download') {
      return percent > 0 ? `${tr('下载中')} ${percent}%` : tr('下载中…')
    }
    if (progress.phase === 'extract') {
      return tr('解压中…')
    }
    return tr('完成')
  }

  return (
    <div className={env.found ? 'git-setup-bar ready' : 'git-setup-bar'}>
      {env.found ? (
        <div className="git-setup-head">
          <Check size={12} className="git-ok" />
          <span className="muted small">
            Git {env.version} · {sourceLabel(env.source)}
          </span>
          <button className="git-setup-toggle quiet" onClick={() => setOpen((prev) => !prev)}>
            <Settings2 size={11} /> {tr('设置')}
          </button>
        </div>
      ) : (
        <div className="git-setup-head">
          <AlertTriangle size={13} />
          <span>
            {tr('版本功能需要 Git，当前检测不到。')}
            <span className="muted small">
              {' '}
              {tr('没有它，改文件后不会生成可回滚的版本。')}
            </span>
          </span>
          <button className="git-setup-toggle" onClick={() => setOpen((prev) => !prev)}>
            {open ? tr('收起') : tr('安装 / 设置')}
          </button>
        </div>
      )}

      {open && (
        <div className="git-setup-body">
          {!env.found && env.canAutoInstall && (
            <div className="git-setup-row">
              <button
                className="git-setup-primary"
                onClick={() => void install()}
                disabled={installing}
              >
                {installing ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                {installing ? phaseText() : tr('一键安装 Git（约 45MB）')}
              </button>
              <span className="muted small">
                {tr('下发到软件目录，不需要管理员权限，不改系统 PATH。')}
              </span>
            </div>
          )}

          {installing && progress?.phase === 'download' && percent > 0 && (
            <div className="git-setup-progress">
              <div style={{ width: `${percent}%` }} />
            </div>
          )}

          {!env.found && (
            <div className="git-setup-hints">
              <div className="muted small">
                {env.canAutoInstall
                  ? tr('也可以用系统的包管理器安装：')
                  : tr('在终端里执行下面这条命令：')}
              </div>
              {env.hints
                .filter((hint) => env.canAutoInstall || hint.current)
                .map((hint) => (
                  <div className="git-setup-hint" key={hint.os}>
                    <span className="git-setup-os">{hint.os}</span>
                    <code>{hint.command}</code>
                    <button
                      className="icon-btn"
                      onClick={() => void copy(hint.command)}
                      title={tr('复制')}
                    >
                      {copied === hint.command ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  </div>
                ))}
              {env.hints.find((hint) => hint.current)?.needsPassword && (
                <div className="muted small">{tr('这条命令会要求输入系统密码。')}</div>
              )}
            </div>
          )}

          <div className="git-setup-manual">
            <div className="muted small">
              {env.found
                ? tr('换一份 git？填它的完整路径，留空则恢复自动查找：')
                : tr('已经装好但没被找到？直接指定 git 的完整路径：')}
            </div>
            <div className="git-setup-manual-row">
              <input
                className="git-setup-input"
                value={manualPath}
                onChange={(event) => setManualPath(event.target.value)}
                placeholder={
                  env.platform === 'win32'
                    ? 'C:\\Program Files\\Git\\cmd\\git.exe'
                    : '/usr/bin/git'
                }
              />
              <button className="git-setup-secondary" onClick={() => void saveManual()}>
                {tr('使用这个')}
              </button>
            </div>
            <div className="muted small">
              {tr('当前：')}
              {env.binary}
            </div>
          </div>

          {error && (
            <div className="git-setup-error">
              <X size={12} /> {error}
            </div>
          )}

          <AiConfigHelp topic="git" detail={error ?? undefined} />

          <div className="git-setup-foot">
            <span className="muted small">{tr('改完点这里重新检测：')}</span>
            <button className="git-setup-secondary" onClick={() => void refresh()}>
              <RefreshCw size={12} /> {tr('重新检测')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
