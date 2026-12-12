import { useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Minus,
  Paperclip,
  Star,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import { formatAttachmentSize, imageDataUrl } from '@shared/attachments'
import type {
  AskWriteTarget,
  BufferCandidateScore,
  ChatStageName,
  ChatStageStatus,
  StoredFileChange
} from '@shared/types'
import { tr, tfr } from '@shared/i18n'
import type { ChatItem, OpenFileHandler, Toast, ToolUi } from '../types'
import { askQuestionsOf, isConfirmOption, stripRepeatedAsk } from '../ask-answer'
import { holdChatScroll } from '../scroll-guard'
import { formatCost, formatDuration } from '../format'
import Markdown from './Markdown'
import ResponseFileList from './ResponseFileList'
import ChartDeck from './ChartDeck'
import ImageViewer from './ImageViewer'

const MAIN_STAGES: ChatStageName[] = ['reason', 'execute']

const STAGE_LABELS: Array<{ stage: ChatStageName; label: string }> = [
  { stage: 'prepare', label: '整理' },
  { stage: 'reason', label: '推理' },
  { stage: 'execute', label: '执行' },
  { stage: 'finalize', label: '记录' }
]

const STAGE_STATUS_LABELS: Record<ChatStageStatus, string> = {
  pending: '等待中',
  running: '进行中',
  completed: '已完成',
  skipped: '已跳过',
  failed: '失败',
  cancelled: '已取消'
}

const TOOL_LABELS: Record<string, string> = {
  get_project_info: '变更信息',
  get_project_structure: '项目结构',
  list_files: '浏览目录',
  read_file: '读取文件',
  file_read_full: '读取整份',
  file_read_line: '读取片段',
  file_read_struct: '按符号读取',
  file_read_structinfo: '文件结构',
  outline: '文件骨架',
  search_files: '搜索代码',
  files_search_auto_locate: '智能搜索',
  delegate_agent: '子 Agent',
  file_write_patch: '局部修改',
  file_write_full: '写入文件',
  run_shell: '执行命令',
  download_file: '下载文件',
  version_list: '查看版本',
  version_rollback: '回滚版本'
}

function toolLabel(tool: ToolUi): string {
  return tr(TOOL_LABELS[tool.name] ?? tool.name)
}

/** 工具条只显示一眼能看懂的目标，不再展开参数与完整输出。 */
function toolSummary(tool: ToolUi): string {
  if (!tool.args) {
    return ''
  }
  try {
    const args = JSON.parse(tool.args) as Record<string, unknown>
    switch (tool.name) {
      case 'read_file':
      case 'file_read_line':
      case 'file_read_struct':
      case 'file_read_structinfo':
      case 'outline':
      case 'file_read_full':
      case 'file_write_patch':
      case 'file_write_full':
      case 'download_file':
        return String(args.path ?? '')
      case 'list_files':
        return String(args.path ?? tr('项目根目录'))
      case 'search_files':
        return String(args.query ?? '')
      case 'files_search_auto_locate': {
        // keyword 模式没有 query，标题用关键词列表。
        const query = String(args.query ?? '').trim()
        if (query) {
          return query
        }
        return Array.isArray(args.keywords) ? args.keywords.join(' ') : ''
      }
      case 'delegate_agent':
        return String(args.task ?? '')
      case 'run_shell': {
        const command = String(args.command ?? '')
        const cwd = String(args.cwd ?? '').trim()
        return cwd ? `${cwd} $ ${command}` : command
      }
      default:
        return ''
    }
  } catch {
    return tool.args.slice(0, 80)
  }
}

function StageIcon({ status }: { status: ChatStageStatus }): React.JSX.Element {
  if (status === 'running') return <Loader2 size={10} className="spin" />
  if (status === 'completed') return <Check size={10} />
  if (status === 'skipped') return <Minus size={10} />
  if (status === 'failed' || status === 'cancelled') return <X size={10} />
  return <Circle size={7} />
}

/** 路由打分只展示最终选中的结果，不再展开候选列表与决策过程。 */
function RoutingSummary({ candidates }: { candidates: BufferCandidateScore[] }): React.JSX.Element | null {
  const chosen = candidates.find((candidate) => candidate.chosen)
  if (!chosen) {
    return null
  }
  return (
    <div className="default-route-list">
      <div className="default-route-row chosen">
        <span className="default-route-title">
          {chosen.title}
        </span>
        <span className="default-route-score">
          {chosen.model === undefined ? tr('未打分') : `${chosen.model}/10`}
        </span>
        <Check size={11} />
      </div>
    </div>
  )
}

interface DefaultMessageViewProps {
  item: ChatItem
  onApplyCode: (path: string, code: string) => void
  onOpenFile: OpenFileHandler
  onApplyFileChange: (change: StoredFileChange) => void
  onViewChange: (change: StoredFileChange) => void
  /** 点文件名：右侧项目信息里看这个文件（含与其它文件的关系图）。 */
  onShowFileInfo?: (change: StoredFileChange) => void
  onCompareCurrent: (change: StoredFileChange, target: 'before' | 'after') => void
  onFocusProjectRound?: (changes: StoredFileChange[], messageId: string) => void
  onToast: (text: string, tone?: Toast['tone']) => void
  answerCollapsed?: boolean
  answerHidden?: boolean
  onToggleAnswerRow?: () => void
  askPicks?: Record<number, string>
  /** 历史消息没存角色名时的兜底：当前默认启用角色。 */
  defaultRoleName?: string
  /** 这道提问已经提交过：按钮保持选中且不能再点，徽标显示「已确认」。 */
  askConfirmed?: boolean
  onAskPick?: (index: number, option: string, writeTarget?: AskWriteTarget) => void
  projectRoot?: string | null
  collected?: boolean
  onCollectAnswer?: (item: ChatItem) => void
  onDeleteQa?: () => void
  /** 本次启动后是否还要在这条回答上提示「当前还没有缓冲」（只在首条提示一次）。 */
  showNoBufferHint?: boolean
}

export default function DefaultMessageView({
  item,
  onApplyCode,
  onOpenFile,
  onApplyFileChange,
  onViewChange,
  onShowFileInfo,
  onCompareCurrent,
  onFocusProjectRound,
  onToast,
  answerCollapsed = false,
  answerHidden = false,
  onToggleAnswerRow,
  askPicks = {},
  defaultRoleName = '',
  askConfirmed = false,
  onAskPick,
  projectRoot = null,
  collected = false,
  onCollectAnswer,
  onDeleteQa,
  showNoBufferHint = false
}: DefaultMessageViewProps): React.JSX.Element | null {
  const [showThinking, setShowThinking] = useState(false)
  const [toolsExpanded, setToolsExpanded] = useState(false)
  const [previewImage, setPreviewImage] = useState<{ src: string; name: string } | null>(null)
  const askQuestions = askQuestionsOf(item.askUser)
  const displayContent = stripRepeatedAsk(item.content, askQuestions)
  const routing = item.aux?.steps.find((step) => step.kind === 'routing' && step.scoring)

  if (item.role === 'user') {
    const toggleAnswerRow = (event: React.MouseEvent<HTMLDivElement>): void => {
      if (!onToggleAnswerRow) {
        return
      }
      if ((event.target as HTMLElement).closest('button, a, img')) {
        return
      }
      if (window.getSelection()?.toString()) {
        return
      }
      onToggleAnswerRow()
    }
    return (
      <div
        className={`msg user${onToggleAnswerRow ? ' answer-toggle' : ''}`}
        data-message-at={item.createdAt}
        data-message-id={item.id}
        onClick={onToggleAnswerRow ? toggleAnswerRow : undefined}
        title={onToggleAnswerRow ? tr('点击展开/收起这条回答') : undefined}
      >
        {onCollectAnswer || onDeleteQa ? (
          <div className="msg-head">
            <span className="msg-head-actions">
              {onCollectAnswer ? (
                <button
                  className={`icon-btn${collected ? ' collected' : ''}`}
                  onClick={() => onCollectAnswer(item)}
                  title={
                    collected
                      ? tr('已收录，点击取消')
                      : tr('收录这条回答，可在左侧「收录」里随时查看')
                  }
                >
                  <Star size={13} fill={collected ? 'currentColor' : 'none'} />
                </button>
              ) : null}
              {onDeleteQa ? (
                <button
                  className="icon-btn danger-hover"
                  onClick={onDeleteQa}
                  title={tr('删除这组问答，缓冲和归档日志一并移除')}
                >
                  <Trash2 size={13} />
                </button>
              ) : null}
            </span>
          </div>
        ) : null}
        {item.attachments?.length ? (
          <div className="msg-attachments">
            {item.attachments.map((attachment) => {
              const image =
                attachment.kind === 'image'
                  ? item.images?.find((imageItem) => imageItem.id === attachment.id)
                  : undefined
              const title = `${attachment.path}${
                attachment.kind === 'image'
                  ? tfr(`\n图片 ${attachment.width}×${attachment.height}${attachment.resized ? '（已压缩）' : ''}${image ? '\n点击查看原图' : ''}`)
                  : attachment.truncated
                    ? tfr('\n（内容过长，已截断）')
                    : ''
              }`
              if (image) {
                return (
                  <button
                    key={attachment.id}
                    type="button"
                    className="msg-attachment image"
                    title={title}
                    onClick={() =>
                      setPreviewImage({ src: imageDataUrl(image), name: image.name })
                    }
                  >
                    <img className="attachment-thumb" src={imageDataUrl(image)} alt="" />
                    {attachment.displayPath}
                    <span className="attachment-size">{formatAttachmentSize(attachment.size)}</span>
                  </button>
                )
              }
              return (
                <span key={attachment.id} className="msg-attachment" title={title}>
                  {attachment.kind === 'image' ? (
                    <ImageIcon size={10} />
                  ) : (
                    <Paperclip size={10} />
                  )}
                  {attachment.displayPath}
                  <span className="attachment-size">{formatAttachmentSize(attachment.size)}</span>
                </span>
              )
            })}
          </div>
        ) : null}
        <div className="user-text">{item.content}</div>
        {onToggleAnswerRow ? (
          <span className="user-toggle-hint">
            {answerHidden ? tr('展开回答') : tr('收起回答')}
            {answerHidden ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
          </span>
        ) : null}
        {previewImage ? (
          <ImageViewer
            src={previewImage.src}
            name={previewImage.name}
            onClose={() => setPreviewImage(null)}
          />
        ) : null}
      </div>
    )
  }

  if (answerCollapsed && !item.streaming) {
    return null
  }

  const hasThinking =
    item.stages.length > 0 ||
    Boolean(item.reasoning) ||
    Boolean(routing) ||
    item.aux?.steps.some((step) => step.kind === 'routing')

  return (
    <div className="msg assistant" data-message-at={item.createdAt} data-message-id={item.id}>
      <div className="msg-head">
        <span className="avatar ai-avatar">
          <Bot size={13} />
        </span>
        <span>{tr(item.roleName || defaultRoleName || 'AI 助手')}</span>
        <span className="msg-head-actions">
          {item.streaming ? <Loader2 size={13} className="spin" /> : null}
        </span>
      </div>

      {hasThinking ? (
        <div className="reasoning">
          <button
            className="reasoning-toggle"
            onClick={() => {
              holdChatScroll()
              setShowThinking((value) => !value)
            }}
          >
            {showThinking ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {tr('思考过程')}
            {item.streaming && !item.content ? <Loader2 size={12} className="spin" /> : null}
          </button>
          {showThinking ? (
            <div className="reasoning-body">
              {item.stages.length > 0 ? (
                <ol className="stage-flow" aria-label={tr('token 优化流程')}>
                  {STAGE_LABELS.filter(({ stage }) => MAIN_STAGES.includes(stage)).map(
                    ({ stage, label }) => {
                      const state = item.stages.find((itemStage) => itemStage.stage === stage)
                      const status = state?.status ?? 'pending'
                      return (
                        <li
                          key={stage}
                          className={`stage-flow-item ${status}`}
                          title={`${tr(label)}：${tr(STAGE_STATUS_LABELS[status])}`}
                        >
                          <span className="stage-flow-icon"><StageIcon status={status} /></span>
                          <span>{tr(label)}</span>
                        </li>
                      )
                    }
                  )}
                </ol>
              ) : null}
              {routing ? (
                <div className="default-routing">
                  <div className="default-routing-head">
                    <span>{tr('路由打分')}</span>
                    <span className="default-routing-branch">
                      {routing.scoring?.branch?.split(' · ')[0]}
                    </span>
                  </div>
                  <RoutingSummary candidates={routing.scoring?.candidates ?? []} />
                </div>
              ) : null}
              {item.reasoning ? <pre className="reasoning-text">{item.reasoning}</pre> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {item.notices.map((notice, index) => {
        const testing = item.streaming && notice.message.startsWith('自动测试运行中')
        return (
          <div key={index} className={`notice${notice.warning ? ' warning' : ''}`}>
            {testing ? <Loader2 size={13} className="spin" /> : <AlertTriangle size={13} />}
            <span>{notice.message}</span>
          </div>
        )
      })}

      {item.tools.length > 0 ? (
        <div className="default-tool-bars">
          {item.tools.length > 1 ? (
            <button
              type="button"
              className="default-tools-toggle"
              onClick={() => {
                holdChatScroll()
                setToolsExpanded((value) => !value)
              }}
              title={toolsExpanded ? tr('收起执行步骤') : tr('展开全部执行步骤')}
            >
              {toolsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              {tr('执行步骤')} · {item.tools.length}
            </button>
          ) : null}
          {(toolsExpanded ? item.tools : item.tools.slice(-1)).map((tool) => {
            const failed = tool.done && tool.success === false
            return (
              <div
                className={`default-tool-bar${failed ? ' failed' : ''}${tool.done ? '' : ' running'}`}
                key={tool.callId}
                title={toolLabel(tool)}
              >
                <span className="default-tool-icon">
                  {tool.done ? (
                    failed ? <X size={11} /> : <Check size={11} />
                  ) : (
                    <Loader2 size={11} className="spin" />
                  )}
                </span>
                <Wrench size={11} className="default-tool-wrench" />
                <span className="default-tool-name">{toolLabel(tool)}</span>
                <span className="default-tool-summary">{toolSummary(tool)}</span>
                {tool.elapsedMs ? (
                  <span className="default-tool-time">{formatDuration(tool.elapsedMs)}</span>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}

      {displayContent ? (
        <div className="msg-content">
          <Markdown
            content={displayContent}
            onApplyCode={onApplyCode}
            onToast={onToast}
            onOpenFile={onOpenFile}
            streaming={item.streaming}
          />
        </div>
      ) : item.streaming ? (
        <div className="thinking">
          <Loader2 size={14} className="spin" /> {tr('正在生成…')}
        </div>
      ) : null}

      {projectRoot ? (
        <ChartDeck projectRoot={projectRoot} tools={item.tools} ready={!item.streaming} />
      ) : null}

      {!item.streaming && askQuestions.some((question) => question.options.length > 0) ? (
        <div className="ask-card">
          <div className="ask-card-header">
            <span className="ask-card-icon" aria-hidden="true">
              <ListChecks size={18} />
            </span>
            <div className="ask-card-heading">
              <div className="ask-card-title">{tr('请确认选择')}</div>
              <span className="ask-options-hint">
                {tr('每个问题选择一项，选好后点击发送，也可补充说明；需要切换角色时，直接在输入框输入 / 选择。')}
              </span>
            </div>
            <span className={`ask-card-status${askConfirmed ? ' ask-card-status-confirmed' : ''}`}>
              {tr(askConfirmed ? '已确认' : '待确认')}
            </span>
          </div>
          {askQuestions.map((question, index) =>
            question.options.length > 0 ? (
              <div className="ask-question" key={`${index}-${question.question}`}>
                <div className="ask-question-text">
                  <span>{question.question.trim() || tfr(`问题 ${index + 1}`)}</span>
                  <span className="ask-question-kind">{tr('单选')}</span>
                </div>
                <div className="ask-options">
                  {question.options.map((option, optionIndex) => {
                    const confirmOption = isConfirmOption(question, optionIndex)
                    return (
                      <button
                        key={option}
                        type="button"
                        className={`ask-option${confirmOption ? ' ask-option-confirm' : ''}${
                          askPicks[index] === option ? ' ask-option-selected' : ''
                        }${askConfirmed ? ' ask-option-locked' : ''}`}
                        aria-pressed={askPicks[index] === option}
                        aria-disabled={askConfirmed}
                        onClick={() => {
                          if (askConfirmed) {
                            return
                          }
                          onAskPick?.(
                            index,
                            option,
                            confirmOption ? question.writeTarget : undefined
                          )
                        }}
                        title={option}
                      >
                        <span className="ask-option-check" aria-hidden="true">
                          {askPicks[index] === option ? <Check size={11} strokeWidth={3} /> : null}
                        </span>
                        <span className="ask-option-label">{option}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null
          )}
        </div>
      ) : null}

      {item.error ? (
        <div className="msg-error">
          <AlertTriangle size={13} />
          <span>{item.error}</span>
        </div>
      ) : null}

      {item.cancelled ? <div className="muted small">{tr('（已停止生成）')}</div> : null}

      {!item.streaming && item.fileChanges?.length ? (
        <ResponseFileList
          changes={item.fileChanges}
          messageId={item.id}
          onApply={onApplyFileChange}
          onViewChange={onViewChange}
          onShowFileInfo={onShowFileInfo}
          onCompareCurrent={onCompareCurrent}
          onFocusRound={onFocusProjectRound}
        />
      ) : null}

      {!item.streaming && item.cost ? (
        <div className="default-total-cost" title={tr('本次主 AI 的总花费')}>
          <FileText size={11} />
          {tr('主花费')} {formatCost(item.cost.totalCost)}
          {item.cost.multiplier && item.cost.multiplier > 1 ? (
            <span
              className="default-peak-tag"
              title={tr('高峰计价')}
            >
              {tr('(高峰)')}
            </span>
          ) : null}
          {showNoBufferHint ? ` ${tr('（当前还没有缓冲）')}` : ''}
        </div>
      ) : null}
    </div>
  )
}
