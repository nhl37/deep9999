import { tr, tf } from '@shared/i18n'
import { useState } from 'react'
import { DiffEditor } from '@monaco-editor/react'
import { FileDiff, FolderLock, Globe2, RefreshCw, Terminal, Wallet, X } from 'lucide-react'
import type {
  ApprovalRequest,
  BrowserApprovalRequest,
  OutsideWriteApprovalRequest,
  SkillWriteApprovalRequest,
  WritePermissionApprovalRequest
} from '@shared/types'
import { languageFromPath } from '../language'
import { useMonacoTheme } from '../use-theme'

interface ApprovalDialogProps {
  request: ApprovalRequest
  onDecide: (approved: boolean, paths?: string[], scope?: 'once' | 'operation') => void
  /** 勾选「不显示此画面」并确认后调用：关闭设置里的「修改前必须确认」。 */
  onDisableWriteConfirm?: () => void
}

/** 明显的破坏性/外传命令，弹窗里用醒目颜色提示，由用户自行决定是否放行。 */
const HIGH_RISK_COMMAND =
  /(^|[;&|]\s*|\n)\s*(sudo\s|rm\s+-[rf]|git\s+(push|reset\s+--hard|clean\s+-fd)|dd\s+if=|mkfs|shutdown|reboot|kill\s+-9)|curl[^\n]*\|\s*(ba)?sh/i

/** 技能自带写工具的授权：默认建议目录可编辑，用户只能收窄。 */
function SkillWriteApproval({
  request,
  onDecide
}: {
  request: SkillWriteApprovalRequest
  onDecide: (approved: boolean, paths?: string[]) => void
}): React.JSX.Element {
  const [paths, setPaths] = useState(() => {
    const initial = request.suggestedPaths.length ? request.suggestedPaths : ['']
    return initial.map((path) => path || '.').join('\n')
  })

  const decide = (approved: boolean): void => {
    const list = paths
      .split('\n')
      .map((path) => path.trim())
      .filter(Boolean)
      .map((path) => (path === '.' ? '' : path))
    onDecide(approved, approved ? list : undefined)
  }

  return (
    <div className="modal-backdrop">
      <div className="modal skill-write-approval-modal">
        <div className="modal-head">
          <div className="modal-title">
            <FolderLock size={16} />
            <span>{tr('技能请求写入权限')}</span>
          </div>
          <button className="icon-btn" onClick={() => decide(false)} title={tr('拒绝授权')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-sub">
          <code>
            {request.skillName} · {request.tool}
          </code>
          <span className="badge">{tr('写授权')}</span>
        </div>
        {request.reason ? <div className="approval-reason">目的：{request.reason}</div> : null}
        <div className="approval-scope">
          <div className="approval-scope-label">{tr('项目允许写入的目录（不可扩大）')}</div>
          <div className="write-scope-list">
            {request.allowedPaths.map((path) => (
              <span className="write-scope-chip" key={path || '.'}>
                <code>{path || '项目根目录'}</code>
              </span>
            ))}
          </div>
        </div>
        <label className="approval-scope">
          <span className="approval-scope-label">
            {tr('本次授权目录（一行一个，相对项目根或 @关联项目/子路径）')}
          </span>
          <textarea
            className="approval-paths-input"
            rows={Math.min(6, Math.max(3, paths.split('\n').length + 1))}
            value={paths}
            onChange={(event) => setPaths(event.target.value)}
          />
        </label>
        <div className="modal-foot">
          <span className="muted small">
            {tr('授权只对这组工具和当前项目生效，可在「设置 → 技能」中撤销；写入时仍会再次校验项目写权限目录。')}
          </span>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => decide(false)}>
              {tr('拒绝授权')}
            </button>
            <button className="btn primary" disabled={!paths.trim()} onClick={() => decide(true)}>
              {tr('允许写入')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 关联项目只读：一键开启写权限，随后原地恢复刚才中断的写入。 */
function WritePermissionApproval({
  request,
  onDecide
}: {
  request: WritePermissionApprovalRequest
  onDecide: (approved: boolean) => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)

  const enableAndContinue = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.api.project.setAssociationWritable(request.projectRoot, request.targetRoot, true)
      onDecide(true)
    } catch {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal shell-approval-modal">
        <div className="modal-head">
          <div className="modal-title">
            <FolderLock size={16} />
            <span>{tr('关联项目需要写权限')}</span>
          </div>
          <button className="icon-btn" onClick={() => onDecide(false)} title={tr('暂不修改')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-sub">
          <code>@{request.label}</code>
          <span className="badge">{tr('只读')}</span>
        </div>
        <div className="approval-reason">
          {tr('AI 准备写入')} <code>{request.path}</code>，但关联项目「{request.label}」当前是只读的。
        </div>
        <div className="approval-scope">
          <div className="approval-scope-label">{tr('项目路径')}</div>
          <code>{request.targetRoot}</code>
        </div>
        <div className="modal-foot">
          <span className="muted small">
            {tr('点击「开启写入并继续」会立即把该关联项目改为可写，并从刚才中断处继续执行，不会重新询问模型。')}
          </span>
          <div className="modal-actions">
            <button className="btn ghost" disabled={busy} onClick={() => onDecide(false)}>
              {tr('暂不修改')}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => void enableAndContinue()}
            >
              {tr('开启写入并继续')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function BrowserApproval({
  request,
  onDecide
}: {
  request: BrowserApprovalRequest
  onDecide: (approved: boolean) => void
}): React.JSX.Element {
  const labels: Record<BrowserApprovalRequest['action'], [string, string]> = {
    open: ['打开网页', '允许打开'],
    snapshot: ['读取页面', '允许读取'],
    click: ['点击网页控件', '允许点击'],
    type: ['输入网页文本', '允许输入'],
    press: ['按下网页按键', '允许按键'],
    close: ['关闭页面', '允许关闭']
  }
  const [title, action] = labels[request.action]
  return (
    <div className="modal-backdrop">
      <div className="modal shell-approval-modal browser-approval-modal">
        <div className="modal-head">
          <div className="modal-title">
            <Globe2 size={16} />
            <span>AI 请求{title}</span>
          </div>
          <button className="icon-btn" onClick={() => onDecide(false)} title={tr('拒绝操作')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-sub">
          <code>{request.origin}</code>
          <span className="badge">{tr('浏览器')}</span>
        </div>
        <div className="browser-approval-details">
          <div><span>{tr('页面')}</span><code>{request.url}</code></div>
          {request.target ? <div><span>{tr('控件')}</span><code>{request.target}</code></div> : null}
          {request.text !== undefined ? (
            <div><span>{tr('输入内容')}</span><pre>{request.text || '（空文本）'}</pre></div>
          ) : null}
          {request.key ? <div><span>{tr('按键')}</span><kbd>{request.key}</kbd></div> : null}
        </div>
        <div className="modal-foot">
          <span className="muted small">
            {tr('浏览器使用隔离会话，不继承你的登录状态。打开页面会记住当前项目的 origin 授权；点击、输入和按键每次都需确认。')}
          </span>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => onDecide(false)}>{tr('拒绝')}</button>
            <button className="btn primary" onClick={() => onDecide(true)}>{action}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 项目外写入授权：用户选只放行这一次，还是本次操作内同目录都不再询问。 */
function OutsideWriteApproval({
  request,
  onDecide
}: {
  request: OutsideWriteApprovalRequest
  onDecide: (approved: boolean, paths?: string[], scope?: 'once' | 'operation') => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const decide = (approved: boolean, scope?: 'once' | 'operation'): void => {
    setBusy(true)
    onDecide(approved, undefined, approved ? scope ?? 'once' : undefined)
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-head">
          <div className="modal-title">
            <FolderLock size={16} />
            <span>{tr('项目外写入授权')}</span>
          </div>
          <button
            className="icon-btn"
            disabled={busy}
            onClick={() => decide(false)}
            title={tr('拒绝')}
          >
            <X size={15} />
          </button>
        </div>
        <div className="modal-sub">
          <code>{request.path}</code>
          <span className="badge">{request.exists ? tr('覆盖文件') : tr('新建文件')}</span>
        </div>
        <div className="approval-reason">
          {tr('这个位置不在当前项目的可写目录内。读取不受限制，写入需要你明确授权。')}
        </div>
        {request.reason ? (
          <div className="approval-reason">{tr('目的')}：{request.reason}</div>
        ) : null}
        <div className="modal-foot">
          <span className="muted small">
            {tr(
              '选「本次操作都允许」后，本次提问里同一目录下的后续写入不再询问；下次提问仍会重新确认。'
            )}
          </span>
          <div className="modal-actions">
            <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>
              {tr('拒绝')}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => decide(true, 'once')}>
              {tr('仅本次允许')}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => decide(true, 'operation')}
            >
              {tr('本次操作都允许')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function ApprovalDialog({
  request,
  onDecide,
  onDisableWriteConfirm
}: ApprovalDialogProps): React.JSX.Element {
  const monacoTheme = useMonacoTheme()
  const [busy, setBusy] = useState(false)
  /** 只在本次点「允许写入」时生效：勾上就先关掉后续确认，再写入这一个文件。 */
  const [skipNext, setSkipNext] = useState(false)

  const decide = async (approved: boolean, scope?: 'once' | 'operation'): Promise<void> => {
    setBusy(true)
    if (approved && skipNext) {
      onDisableWriteConfirm?.()
    }
    onDecide(approved, undefined, scope)
  }

  if (request.kind === 'continue_rounds') {
    const who = request.scope === 'main' ? '主 AI' : `辅助 AI（${request.label ?? '技能'}）`
    return (
      <div className="modal-backdrop">
        <div className="modal">
          <div className="modal-head">
            <div className="modal-title">
              <RefreshCw size={16} />
              <span>{tr('工具轮数已达上限')}</span>
            </div>
            <button className="icon-btn" onClick={() => void decide(false)} title={tr('停下来')}>
              <X size={15} />
            </button>
          </div>
          <div className="modal-sub">
            <span>{who}</span>
            <span className="badge">{request.rounds} 轮</span>
            {request.costText ? <span className="badge">{request.costText}</span> : null}
          </div>
          <div className="approval-reason">
            {who}已连续调用工具 {request.rounds} 轮，达到设置里的「最大工具轮数」。
          </div>
          <p className="muted small">
            继续会给它同样 {request.rounds} 轮并重新计数，每一轮都要付一次模型调用；
            停下来则让它基于已有结果直接给出结论，缺失的信息会在回答里说明。
            上限在「设置 → 通用」里调整。
          </p>
          <div className="modal-foot">
            <span className="muted small">{tr('继续与否都不会改动已经拿到的工具结果。')}</span>
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => void decide(false)}>
                {tr('停下来出结论')}
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void decide(true)}>
                继续 {request.rounds} 轮
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (request.kind === 'cost_alert') {
    const who = request.scope === 'main' ? '主 AI' : `辅助 AI（${request.label ?? '技能'}）`
    const limit = Number(request.limit)
    const spent = Number(request.spent)
    // 下一档按「累计 ÷ 门槛」往下推，和主进程 acknowledgeCost 的口径一致。
    const next = limit > 0 ? (Math.floor(spent / limit) + 1) * limit : 0
    return (
      <div className="modal-backdrop">
        <div className="modal">
          <div className="modal-head">
            <div className="modal-title">
              <Wallet size={16} />
              <span>{tr('费用提醒')}</span>
            </div>
            <button className="icon-btn" onClick={() => void decide(false)} title={tr('停下来')}>
              <X size={15} />
            </button>
          </div>
          <div className="modal-sub">
            <span>{who}</span>
            <span className="badge">累计 ¥{request.spent}</span>
          </div>
          <div className="approval-reason">
            费用累计已经花费 ¥{request.spent}，超过提醒上限 ¥{request.limit}。
          </div>
          <p className="muted small">
            这是主 AI 与所有辅助 AI 的合计花费。继续会接着往下跑，累计金额不清零，
            下次在 ¥{next.toFixed(2)} 时再提醒；
            停下来则让它基于已有结果直接给出结论，缺失的信息会在回答里说明。
            上限在「设置 → 通用」里调整。
          </p>
          <div className="modal-foot">
            <span className="muted small">{tr('已经拿到的工具结果不会因为停下来而丢失。')}</span>
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => void decide(false)}>
                {tr('停下来出结论')}
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void decide(true)}>
                {tr('继续')}
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (request.kind === 'skill_write') {
    return <SkillWriteApproval request={request} onDecide={onDecide} />
  }

  if (request.kind === 'write_permission') {
    return <WritePermissionApproval request={request} onDecide={onDecide} />
  }

  if (request.kind === 'outside_write') {
    return <OutsideWriteApproval request={request} onDecide={onDecide} />
  }

  if (request.kind === 'browser_action') {
    return <BrowserApproval request={request} onDecide={onDecide} />
  }

  if (request.kind === 'shell') {
    const highRisk = HIGH_RISK_COMMAND.test(request.command)
    return (
      <div className="modal-backdrop">
        <div className="modal shell-approval-modal">
          <div className="modal-head">
            <div className="modal-title">
              <Terminal size={16} />
              <span>{tr('AI 请求执行命令')}</span>
            </div>
            <button className="icon-btn" onClick={() => void decide(false)} title={tr('拒绝执行')}>
              <X size={15} />
            </button>
          </div>
          <div className="modal-sub">
            <code>{request.cwd || '项目根目录'}</code>
            <span className="badge">Shell</span>
          </div>
          {request.reason ? <div className="approval-reason">目的：{request.reason}</div> : null}
          {highRisk ? (
            <div className="approval-danger">
              {tr('注意：这是破坏性或对外操作命令，请逐字核对后再决定是否允许执行。')}
            </div>
          ) : null}
          <pre className="shell-command">
            <code>{request.command}</code>
          </pre>
          <div className="modal-foot">
            <span className="muted small">
              {tr('命令将在上述目录以你的本机用户权限执行，不会传入已保存的 API Key；超时或输出过长会被自动终止/截断。')}
              {tr('选「本次操作都允许」后，本次提问里同一目录的后续命令不再询问。')}
            </span>
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => void decide(false)}>
                {tr('拒绝执行')}
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => void decide(true, 'once')}>
                {tr('仅本次允许')}
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void decide(true, 'operation')}
              >
                {tr('本次操作都允许')}
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const isPatch = request.kind === 'patch_file'
  const isNew = !isPatch && request.oldContent.length === 0

  return (
    <div className="modal-backdrop">
      <div className="modal approval-modal">
        <div className="modal-head">
          <div className="modal-title">
            <FileDiff size={16} />
            <span>{request.fileChange ? '补充修改文件' : 'AI 请求写入文件'}</span>
          </div>
          <button className="icon-btn" onClick={() => void decide(false)} title={tr('暂不修改')}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-sub">
          <code>{request.path}</code>
          <span className="badge">{isPatch ? '局部修改' : isNew ? '新建文件' : '修改文件'}</span>
        </div>
        {request.reason ? <div className="approval-reason">目的：{request.reason}</div> : null}
        <div className="diff-wrap">
          <DiffEditor
            original={request.oldContent}
            modified={request.newContent}
            language={languageFromPath(request.path)}
            theme={monacoTheme}
            options={{
              readOnly: true,
              renderSideBySide: true,
              automaticLayout: true,
              minimap: { enabled: false },
              fontSize: 12.5,
              scrollBeyondLastLine: false
            }}
          />
        </div>
        <label className="approval-skip-confirm">
          <input
            type="checkbox"
            checked={skipNext}
            onChange={(event) => setSkipNext(event.target.checked)}
          />
          <span className="approval-skip-text">
            <span className="approval-skip-title">{tr('不显示此画面，下次直接修改')}</span>
            <span className="muted small">
              {tr('勾选后点「允许写入」会关闭写入确认；可在「设置 → 通用设置 → 修改前必须确认」里恢复')}
            </span>
          </span>
        </label>
        <div className="modal-foot">
          <span className="muted small">
            {request.fileChange
              ? '如果刚才误点了「暂不修改」，可在这里确认补上。'
              : '确认后才会真正写入磁盘，暂不修改可在最终列表中补充。'}
          </span>
          <div className="modal-actions">
            <button className="btn ghost" disabled={busy} onClick={() => void decide(false)}>
              {tr('暂不修改')}
            </button>
            <button className="btn primary" disabled={busy} onClick={() => void decide(true)}>
              {tr('允许写入')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
