import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import {
  attachmentPrompt,
  formatAttachmentSize,
  imageDataUrl,
  MAX_ATTACHMENTS
} from '@shared/attachments'
import type {
  AppSettings,
  AskWriteTarget,
  AttachmentReadResult,
  ChatAttachment,
  ChatAttachmentImage,
  CompressionRecord,
  RequirementItem,
  ResponseStyle,
  RoleDef,
  StoredFileChange
} from '@shared/types'
import type { ChatItem, OpenFileHandler, Toast } from '../types'
import { getMainProfile, isProfileConfigured } from '@shared/model-config'
import { tr, tf, tfr } from '@shared/i18n'
import { COMPACT_REASON_LABELS } from '@shared/compact'
import '../chat-composer.css'
import DefaultMessageView from './DefaultMessageView'
import ImageViewer from './ImageViewer'
import RequirementList from './RequirementList'
import { askQuestionsOf, buildAskAnswer, isConfirmPick } from '../ask-answer'
import { setComposerInsert } from '../composer-bridge'
import { setScrollHoldHandler } from '../scroll-guard'

interface ChatPanelProps {
  /** 当前会话 id：切会话时把折叠状态复位为「全部展开」。 */
  sessionId?: string | null
  settings: AppSettings
  messages: ChatItem[]
  /** 当前缓冲的压缩留痕：按时间插回压缩位置，说明为什么压、压掉多少。 */
  compactions?: CompressionRecord[]
  /** 台账核对发现已不可读的文件：只提示，不代表缓冲被压缩。 */
  unreadableFiles?: { at: number; paths: string[] } | null
  /** 修改日志只读预览提示：显示在消息区顶部，发送消息后才落地成缓冲。 */
  previewNotice?: { title: string; detail: string } | null
  streaming: boolean
  /** 当前项目里其它正在进行、但用户没在看的问答。 */
  activeAnswers: Array<{ runId: string; question: string }>
  onReturn: (runId: string) => void
  projectRoot: string | null
  hasProject: boolean
  onSend: (
    text: string,
    attachments: ChatAttachment[],
    answeringAsk?: boolean,
    responseStyle?: ResponseStyle,
    selectionOnly?: boolean,
    writeConfirmed?: boolean,
    /** 输入框 /persona 指定的角色 id；有值时后端不再判断角色。 */
    answerRole?: string
  ) => Promise<boolean>
  onStop: () => void
  /** 在输入框右下角切换模型/思考强度后，把保存结果回传 App，下一次发送才会用新配置。 */
  onSettingsChange: (settings: AppSettings) => void
  onNewChat: () => void
  /** 打开/切换项目文件夹，供空对话和空项目引导使用。 */
  onOpenFolder: () => void
  /** 代码子窗口是否已展开，用于切换按钮的图标与提示。 */
  editorOpen: boolean
  /** 展开/收起右侧代码子窗口。 */
  onToggleEditor: () => void
  onApplyCode: (path: string, code: string) => void
  /** 在项目内打开文件，可带上定位行；用于扫描报告和回答里的文件引用。 */
  onOpenFile: OpenFileHandler
  onApplyFileChange: (change: StoredFileChange) => void
  onFileChangeView: (change: StoredFileChange) => void
  /** 点文件名：右侧项目信息里看这个文件（含与其它文件的关系图）。 */
  onShowFileInfo: (change: StoredFileChange) => void
  onCompareCurrent: (change: StoredFileChange, target: 'before' | 'after') => void
  /** 在右侧项目信息里定位本轮改动的这些文件（带回答 id）。 */
  onFocusProjectRound: (changes: StoredFileChange[], messageId: string) => void
  onToast: (text: string, tone?: Toast['tone']) => void
  /** 这条回答是否已收录，决定星标按钮的选中态。 */
  isAnswerCollected?: (item: ChatItem) => boolean
  /** 收录 / 取消收录某条回答。 */
  onCollectAnswer?: (item: ChatItem) => void
  /** 删除一组完整问答：提问及其回答会同时从缓冲和修改日志移除。 */
  onDeleteQa?: (item: ChatItem) => void
  /** 选中选项时如果需要先开写权限（只读关联项目），直接交给 App 改可写。 */
  onEnableAssociationWrite?: (target: AskWriteTarget) => void
  /** 从「收录」跳回原对话时定位到提问那一行；token 变化即重新定位。 */
  focusMessageAt?: { createdAt: number; token: number } | null
  /** App 侧在删除缓冲等操作后把焦点拉回输入框；真正的聚焦实现由本组件挂上。 */
  composerFocusRef?: { current: (() => void) | null }
}

/** 输入框上方的自动测试进度；有 summary 表示刚跑完、只剩两秒展示。 */
interface TestProgress {
  stepTitle: string
  startedAt: number
  finished: number
  failed: number
  summary?: { passed: number; total: number }
}

/** 从粘贴事件里取出图片文件并转成 data URL；没有图片时返回 null。 */
async function clipboardImageDataUrl(data?: DataTransfer): Promise<string | null> {
  const file = data
    ? Array.from(data.files ?? []).find((item) => item.type.startsWith('image/'))
    : undefined
  if (!file) {
    return null
  }
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

/**
 * 解析输入框开头的角色前缀 `/persona 角色名：正文`（空格 / 中英文冒号都可）。
 * 角色名可能带空格，先按名字长度倒序匹配，避免短名字抢先命中。
 */
function matchPersona(
  text: string,
  roles: RoleDef[]
): { role: RoleDef; rest: string } | null {
  const trimmed = text.replace(/^\s+/, '')
  if (!/^\/persona\s+/i.test(trimmed)) {
    return null
  }
  const body = trimmed.slice(trimmed.indexOf(' ')).trimStart()
  const candidates = [...roles].sort((a, b) => b.name.length - a.name.length)
  for (const role of candidates) {
    for (const token of [role.name, role.id]) {
      if (body === token) {
        return { role, rest: '' }
      }
      // 角色名后面可以是空格，也可以是中英文冒号（选中角色时写入「：」）。
      if (body.startsWith(token)) {
        const separator = body[token.length]
        if (separator === ' ' || separator === ':' || separator === '：') {
          return { role, rest: body.slice(token.length + 1).trimStart() }
        }
      }
    }
  }
  return null
}

/** 聊天流里的一条压缩提示：说清为什么压、压掉多少，别让人以为工具卡片是被吞了。 */
function CompactNotice({ record }: { record: CompressionRecord }): React.JSX.Element {
  const label = COMPACT_REASON_LABELS[record.reason] ?? record.reason
  // 外部修改只说文件名，标题已经把「有文件被外部修改」讲清楚了
  const detail =
    record.reason === 'external-change'
      ? (record.detail ?? '').replace(/^文件改动：/, '')
      : (record.detail ?? '')
  return (
    <div className="chat-compact-notice">
      <Layers size={12} className="chat-compact-icon" />
      <span className="chat-compact-title">
        {tr('可用缓冲已压缩')} · {tr(label)}
      </span>
      {detail ? <span className="chat-compact-detail">{detail}</span> : null}
      <span className="chat-compact-meta">
        {record.before === record.after
          ? `${record.before} ${tr('条消息')}（${tr('仅清理工具明细')}）`
          : `${record.before} → ${record.after} ${tr('条消息')}`}{' '}
        · {new Date(record.at).toLocaleString('zh-CN')}
      </span>
    </div>
  )
}

export default function ChatPanel({
  settings,
  sessionId = null,
  messages,
  compactions,
  unreadableFiles,
  previewNotice,
  streaming,
  activeAnswers,
  onReturn,
  projectRoot,
  hasProject,
  onSend,
  onStop,
  onSettingsChange,
  onNewChat,
  onOpenFolder,
  editorOpen,
  onToggleEditor,
  onApplyCode,
  onOpenFile,
  onApplyFileChange,
  onFileChangeView,
  onShowFileInfo,
  onCompareCurrent,
  onFocusProjectRound,
  onToast,
  isAnswerCollected,
  onCollectAnswer,
  onDeleteQa,
  onEnableAssociationWrite,
  focusMessageAt,
  composerFocusRef
}: ChatPanelProps): React.JSX.Element {
  /** 当前生效的主模型（含「主模型名留空时由辅助模型代替」的回退）。 */
  const mainProfile = getMainProfile(settings)
  /**
   * 项目规则（原「项目提示词」）：按项目目录落盘，聊天页顶部一条横条就能看和改，
   * 不用再开项目设置弹窗。切项目时重读，未保存的草稿不跟着串项目。
   */
  const [rulesOpen, setRulesOpen] = useState(false)
  const [rulesDraft, setRulesDraft] = useState('')
  const [rulesSaved, setRulesSaved] = useState('')
  const [rulesBusy, setRulesBusy] = useState(false)
  const [rulesError, setRulesError] = useState('')
  useEffect(() => {
    let mounted = true
    setRulesOpen(false)
    setRulesError('')
    if (!projectRoot) {
      setRulesDraft('')
      setRulesSaved('')
      return
    }
    void window.api.projectPrompt
      .read(projectRoot)
      .then((text) => {
        if (mounted) {
          setRulesDraft(text)
          setRulesSaved(text)
        }
      })
      .catch(() => {
        if (mounted) {
          setRulesDraft('')
          setRulesSaved('')
        }
      })
    return () => {
      mounted = false
    }
  }, [projectRoot])
  const saveRules = async (): Promise<void> => {
    if (!projectRoot) {
      return
    }
    setRulesBusy(true)
    setRulesError('')
    try {
      const saved = await window.api.projectPrompt.save(projectRoot, rulesDraft)
      setRulesDraft(saved)
      setRulesSaved(saved)
      onToast(tr('项目规则已保存'))
    } catch (saveError) {
      setRulesError(saveError instanceof Error ? saveError.message : String(saveError))
    } finally {
      setRulesBusy(false)
    }
  }
  /** 关闭浮层：丢弃未保存的草稿，回到磁盘上那份。 */
  const closeRules = (): void => {
    setRulesOpen(false)
    setRulesDraft(rulesSaved)
    setRulesError('')
  }
  useEffect(() => {
    if (!rulesOpen) {
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        closeRules()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [rulesOpen, rulesSaved])
  /** 按钮悬停提示里的一行摘要：没写过说「未设置」，写过给首行前 40 字加总字数。 */
  const rulesSummary = rulesSaved
    ? `${rulesSaved.split('\n')[0].slice(0, 40)}${
        rulesSaved.length > 40 || rulesSaved.includes('\n') ? '…' : ''
      } · ${rulesSaved.length} ${tr('字')}`
    : tr('未设置')
  /**
   * 压缩提示按用户感官归位：压缩都发生在「提问落库之前」，所以挂在它之后的第一条
   * 用户消息上，渲染在该消息上方——用户看到的是「这轮提问前压缩了什么」。
   * 后面还没有用户消息的（如手动压缩后还没再问）留到聊天流末尾。
   */
  const compactionSlots = useMemo(() => {
    const before = new Map<string, CompressionRecord[]>()
    const trailing: CompressionRecord[] = []
    const sorted = [...(compactions ?? [])].sort((a, b) => a.at - b.at)
    for (const record of sorted) {
      let anchor: ChatItem | null = null
      for (const item of messages) {
        if (item.role !== 'user' || item.createdAt <= record.at) {
          continue
        }
        if (!anchor || item.createdAt < anchor.createdAt) {
          anchor = item
        }
      }
      if (!anchor) {
        trailing.push(record)
        continue
      }
      const list = before.get(anchor.id) ?? []
      list.push(record)
      before.set(anchor.id, list)
    }
    return { before, trailing }
  }, [compactions, messages])
  /**
   * 右下角下拉列的是「主 AI 可选的模型」，不是配置清单：同一个模型只占一项。
   * 主模型与辅助模型填了同一个模型名时（默认都是 deepseek-flash），下拉里也只出现一次。
   * 同一模型存在多份配置时优先用 role === 'pro' 的那份——思考强度、单价都是按主 AI 配好的。
   */
  const modelChoices = useMemo(() => {
    const byModel = new Map<
      string,
      { key: string; profileId: string; label: string; main: boolean }
    >()
    for (const profile of settings.profiles) {
      // 只列已配置的模型（有模型名、能拿到 Key）；空占位项不进下拉。
      if (!isProfileConfigured(settings, profile)) {
        continue
      }
      const model = profile.model.trim()
      const key = `${profile.provider}:${model}`
      const picked = byModel.get(key)
      if (picked && (picked.main || profile.role !== 'pro')) {
        continue
      }
      byModel.set(key, {
        key,
        profileId: profile.id,
        // 本地 Ollama 与云端撞上同名模型时，用后缀区分
        label: profile.provider === 'ollama' ? `${model}（本地）` : model,
        main: profile.role === 'pro'
      })
    }
    return [...byModel.values()]
  }, [settings.profiles])
  /** 当前主模型在下拉里对应的那一项；模型名留空时是一个不可选的「回退」项。 */
  const currentModelKey = `${mainProfile.provider}:${mainProfile.model.trim()}`
  const [text, setText] = useState('')
  /** 输入框以 / 开头时的角色候选菜单：选中后写入 `/persona 角色名：`。 */
  const [personaIndex, setPersonaIndex] = useState(0)
  const [personaClosed, setPersonaClosed] = useState(false)
  const personaQuery = useMemo(() => {
    const trimmed = text.replace(/^\s+/, '')
    if (!trimmed.startsWith('/')) {
      return null
    }
    const rest = trimmed.slice(1)
    // 已经带空格说明前缀写完了（或选了角色），不再弹菜单。
    return /\s/.test(rest) ? null : rest
  }, [text])
  const personaOptions = useMemo(() => {
    if (personaQuery === null) {
      return [] as RoleDef[]
    }
    // `/persona` 是前缀本身，不作为过滤词。
    const query = personaQuery.replace(/^persona/i, '').trim().toLowerCase()
    return settings.roles.filter(
      (role) =>
        role.enabled &&
        (!query ||
          role.name.toLowerCase().includes(query) ||
          role.id.toLowerCase().includes(query))
    )
  }, [personaQuery, settings.roles])
  const personaMenuOpen =
    personaQuery !== null && !personaClosed && !streaming && personaOptions.length > 0
  /** 回答风格：跟着用户走，下一轮仍保持；只存在本机界面层。 */
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>(() => {
    try {
      return window.localStorage.getItem('deep9999.chat.responseStyle') === 'rigorous'
        ? 'rigorous'
        : 'creative'
    } catch {
      return 'creative'
    }
  })
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [previewImage, setPreviewImage] = useState<ChatAttachmentImage | null>(null)
  const [attachBusy, setAttachBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** 是否全局折叠所有回答：默认展开，切会话时复位，只有用户点折叠按钮才收起。 */
  const [answersCollapsed, setAnswersCollapsed] = useState(false)
  const [expandedAnswers, setExpandedAnswers] = useState<Set<string>>(() => new Set())
  /** 正常模式（未全局折叠）下被单独收起的回答：点提问那一行切换。只在内存里。 */
  const [collapsedAnswers, setCollapsedAnswers] = useState<Set<string>>(() => new Set())
  /**
   * AI 提问卡片里点选的选项：messageId → 题号 → 选项。
   * 只在内存里，和输入框文字一起由发送按钮提交，发完清空。
   * 放在这里而不是卡片里，是因为发送按钮在输入框旁边。
   */
  const [askPicks, setAskPicks] = useState<Record<string, Record<number, string>>>({})
  /** 刚发出的提问：等这一轮 AI 回答出现后自动展开，避免新回答默认折叠。 */
  const pendingExpandRef = useRef(false)
  /** 上一帧还在流式生成的消息 id：用来发现「回答刚完成」那一刻。 */
  const streamingIdsRef = useRef<Set<string>>(new Set())
  const [modelBusy, setModelBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  /**
   * 是否跟随到底部。用 ref 而不是 state：开关变化不该触发重渲染，
   * 更不该出现在贴底 effect 的依赖里（否则一开就再跳一次，和用户滚动拉锯）。
   */
  const stickRef = useRef(true)
  /** 刚由代码设置的滚动位置：紧随其后的那次 scroll 事件要忽略，不能当成用户滚动。 */
  const suppressScrollRef = useRef(false)
  /**
   * 用户手动展开/收起回答前记下的 scrollTop：这类布局变化不该把视口甩到底部，
   * 渲染完成后按这个值还原，让人留在原地。
   */
  const holdScrollRef = useRef<number | null>(null)
  /**
   * 用户展开/收起后的一小段抑制窗口：内容变高会连发几次 ResizeObserver，
   * 一次性布尔标记吃不干净，按时间窗挡更稳。
   */
  const skipStickUntilRef = useRef(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  /** 一次发送还在等 App 确认受理时为 true，避免重复 Enter 把同一句话发两遍。 */
  const sendingRef = useRef(false)

  /** 贴到底部；标记这次是程序性滚动，避免它派发的 scroll 事件反写跟随状态。 */
  const scrollToBottom = useCallback((): void => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    // 已经在底部：不用再滚，也别留下抑制标记，否则会吞掉用户下一次真实滚动事件
    if (element.scrollHeight - element.scrollTop - element.clientHeight <= 1) {
      return
    }
    suppressScrollRef.current = true
    element.scrollTop = element.scrollHeight
  }, [])

  /**
   * 展开/收起前记下当前滚动位置：用户点的是中间某条回答，不该因为内容变高就贴到底部。
   * 原本没在底部时同时停跟随，避免后续几次高度变化再把视口拽走。
   */
  const holdScrollPosition = useCallback((): void => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    holdScrollRef.current = element.scrollTop
    skipStickUntilRef.current = performance.now() + 600
    if (element.scrollHeight - element.scrollTop - element.clientHeight > 4) {
      stickRef.current = false
    }
    // 工具卡、费用明细这类展开不经过下面的 useLayoutEffect，
    // 这里补一帧：万一滚动位置已被贴底逻辑改过，就按记录值还原。
    requestAnimationFrame(() => {
      const held = holdScrollRef.current
      const now = scrollRef.current
      if (held === null || !now) {
        return
      }
      holdScrollRef.current = null
      if (now.scrollTop !== held) {
        suppressScrollRef.current = true
        now.scrollTop = held
      }
    })
  }, [])

  /** 工具卡、费用明细、思考过程这些块散在子组件里，注册一份实现让它们展开前喊一声。 */
  useEffect(() => {
    setScrollHoldHandler(holdScrollPosition)
    return () => setScrollHoldHandler(null)
  }, [holdScrollPosition])

  /** 从「收录」跳回原对话：滚到提问那一行并短暂高亮，避免只切到会话却找不到位置。 */
  useEffect(() => {
    if (!focusMessageAt) {
      return
    }
    const element = scrollRef.current
    if (!element) {
      return
    }
    const target = element.querySelector<HTMLElement>(
      `[data-message-at="${focusMessageAt.createdAt}"]`
    )
    if (!target) {
      return
    }
    stickRef.current = false
    suppressScrollRef.current = true
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    target.classList.add('message-focus')
    const timer = window.setTimeout(() => target.classList.remove('message-focus'), 1800)
    return () => window.clearTimeout(timer)
  }, [focusMessageAt])
  /**
   * 自动测试进度：宿主执行计划时只把每步进度发到 tests:event，聊天界面此前没人订阅，
   * 跑几分钟界面一动不动，看起来像卡死。这里补一条进度，跑完保留两秒再消失。
   */
  const [testProgress, setTestProgress] = useState<TestProgress | null>(null)
  const testClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 进度条上的秒数：每秒 tick 一次触发重渲染，渲染时再算与 startedAt 的差值。 */
  const [, setTestClock] = useState(0)

  /** 订阅测试计划进度；只认当前项目的事件，别的项目跑测试不该串进来。 */
  useEffect(() => {
    if (!projectRoot) {
      setTestProgress(null)
      return
    }
    const off = window.api.tests.onEvent((event) => {
      if (event.root !== projectRoot) {
        return
      }
      if (event.phase === 'step-start') {
        setTestProgress((current) => {
          // 上一轮刚跑完（还留着 summary）说明是新的一次运行，计时与计数都从头开始
          if (!current || current.summary) {
            return { stepTitle: event.title, startedAt: Date.now(), finished: 0, failed: 0 }
          }
          return { ...current, stepTitle: event.title }
        })
      } else if (event.phase === 'step-done') {
        setTestProgress((current) =>
          current
            ? {
                ...current,
                stepTitle: '',
                finished: current.finished + 1,
                failed: current.failed + (event.result.status === 'failed' ? 1 : 0)
              }
            : current
        )
      } else if (event.phase === 'done') {
        const total = event.summary.results.length
        const passed = event.summary.results.filter((item) => item.status === 'passed').length
        setTestProgress((current) => ({
          stepTitle: '',
          startedAt: current?.startedAt ?? Date.now(),
          finished: total,
          failed: total - passed,
          summary: { passed, total }
        }))
        if (testClearTimer.current) {
          clearTimeout(testClearTimer.current)
        }
        testClearTimer.current = setTimeout(() => setTestProgress(null), 2000)
      }
    })
    return () => {
      off()
      if (testClearTimer.current) {
        clearTimeout(testClearTimer.current)
        testClearTimer.current = null
      }
    }
  }, [projectRoot])

  useEffect(() => {
    if (!testProgress || testProgress.summary) {
      return
    }
    const timer = setInterval(() => setTestClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [testProgress])

  /**
   * 原生 window.confirm 关掉后 Chromium 有时把焦点留在空处（输入框点不动，切出窗口再回来才恢复），
   * 所以对外暴露一个显式聚焦入口，让 App 在删除缓冲后主动把焦点还给输入框。
   */
  useEffect(() => {
    if (!composerFocusRef) {
      return
    }
    composerFocusRef.current = () => {
      textareaRef.current?.focus({ preventScroll: true })
    }
    return () => {
      composerFocusRef.current = null
    }
  }, [composerFocusRef])

  /** 设置页、Git 状态条等处的「让 AI 配置」把预置问题写到这里。 */
  useEffect(() => {
    setComposerInsert((value) => {
      setText(value)
      requestAnimationFrame(() => {
        const element = textareaRef.current
        if (!element) {
          return
        }
        element.focus({ preventScroll: true })
        element.selectionStart = element.selectionEnd = value.length
      })
    })
    return () => setComposerInsert(null)
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem('deep9999.chat.responseStyle', responseStyle)
    } catch {
      // 隐私模式下存不住就算了，本轮仍能正常发送。
    }
  }, [responseStyle])

  // 只跟 messages：流式时每个 token 都会贴底一次。是否贴底由 stickRef 决定，
  // 不放进依赖——否则开关一变又会多跳一次。
  useLayoutEffect(() => {
    // 新内容进来就恢复正常贴底，别让上一次展开留下的抑制窗口拖到流式里
    skipStickUntilRef.current = 0
    if (stickRef.current) {
      scrollToBottom()
    }
  }, [messages, scrollToBottom])

  /**
   * 展开/收起回答是用户主动操作：还原到操作前的滚动位置，
   * 不让这次高度变化把整块对话区甩到底部。
   */
  useLayoutEffect(() => {
    const held = holdScrollRef.current
    if (held === null) {
      return
    }
    holdScrollRef.current = null
    const element = scrollRef.current
    if (!element) {
      return
    }
    suppressScrollRef.current = true
    skipStickUntilRef.current = performance.now() + 600
    element.scrollTop = held
  }, [answersCollapsed, expandedAnswers, collapsedAnswers])

  /**
   * 正文高度还会异步变化：mermaid 渲染完、图表卡片插入、图片加载都会改高度，
   * 这些都不经过 messages，光靠上面的 effect 会漏，表现为内容被顶出视口。
   * 这里补一次：高度变了且仍在跟随，就贴回底部。
   */
  useEffect(() => {
    const flow = scrollRef.current?.firstElementChild
    if (!flow) {
      return
    }
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (performance.now() < skipStickUntilRef.current) {
        // 用户刚展开/收起过，这次高度变化不该贴底
        return
      }
      if (!stickRef.current) {
        return
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(scrollToBottom)
    })
    observer.observe(flow)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [scrollToBottom])

  /**
   * 输入内容变多时自动加高输入框，上限由 .composer textarea 的 max-height 兜住。
   * 必须先复位成 auto 再读 scrollHeight：否则浏览器会把「已设置的高度」当成内容高度，
   * 框只会停在第一次撑开的值上，永远不再长高。
   */
  const resizeComposer = useCallback((): void => {
    const element = textareaRef.current
    if (!element) {
      return
    }
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [])

  useEffect(() => {
    resizeComposer()
  }, [text, resizeComposer])

  useEffect(() => {
    // max-height 用 vh 表达，窗口高度变化后要重新算一次，避免残留旧高度
    window.addEventListener('resize', resizeComposer)
    return () => window.removeEventListener('resize', resizeComposer)
  }, [resizeComposer])

  useEffect(() => {
    // 切换会话（窗口）时回到默认为「全部展开」：单条收起不跨会话保留。
    setAnswersCollapsed(false)
    setExpandedAnswers(new Set())
    setCollapsedAnswers(new Set())
  }, [sessionId])

  const toggleAnswersCollapsed = useCallback((): void => {
    setExpandedAnswers(new Set())
    // 全局切换后回到「全局为准」，单条的收起记录不再保留
    setCollapsedAnswers(new Set())
    if (answersCollapsed) {
      // 折叠 → 展开：整段对话一下子变长，直接贴到底部看最新内容
      holdScrollRef.current = null
      skipStickUntilRef.current = 0
      stickRef.current = true
      requestAnimationFrame(scrollToBottom)
    } else {
      // 展开 → 折叠：留在原地，别把正在看的位置带走
      holdScrollPosition()
    }
    setAnswersCollapsed((current) => !current)
  }, [answersCollapsed, holdScrollPosition, scrollToBottom])

  /** 展开/收起某一条回答：两个集合互斥维护，全局折叠模式下也照常生效。 */
  const setAnswerExpanded = useCallback(
    (id: string, expanded: boolean): void => {
      // 展开和收起都留在原地：用户点的是这一条，视口不该被甩到最底部
      holdScrollPosition()
      setExpandedAnswers((previous) => {
        const next = new Set(previous)
        if (expanded) {
          next.add(id)
        } else {
          next.delete(id)
        }
        return next
      })
      setCollapsedAnswers((previous) => {
        const next = new Set(previous)
        if (expanded) {
          next.delete(id)
        } else {
          next.add(id)
        }
        return next
      })
    },
    [holdScrollPosition]
  )

  /**
   * 最后一条仍在等用户点选项的回答：折叠全部时它保持展开，
   * 免得 AI 反问的候选答案被折起来、用户不知道它在等回答。
   * 只看末条，历史里那些已经答过的反问照常折叠。
   */
  const pendingAsk = useMemo(() => {
    const last = messages[messages.length - 1]
    return last?.role === 'assistant' && last.askUser ? last : null
  }, [messages])
  const pendingAskId = pendingAsk?.id ?? null

  /** 提问 id → 紧随其后的那条回答 id：点提问那一行就切换这条回答。 */
  const answerIdByUser = useMemo(() => {
    const map = new Map<string, string>()
    let lastUserId: string | null = null
    for (const message of messages) {
      if (message.role === 'user') {
        lastUserId = message.id
      } else if (lastUserId && !map.has(lastUserId)) {
        map.set(lastUserId, message.id)
      }
    }
    return map
  }, [messages])
  /** 提问 id → 紧随其后的回答消息：收藏星标挂在提问气泡上，收藏的仍是这条回答。 */
  const answerItemByUser = useMemo(() => {
    const byId = new Map(messages.map((message) => [message.id, message]))
    const map = new Map<string, ChatItem>()
    for (const [userId, answerId] of answerIdByUser) {
      const answer = byId.get(answerId)
      if (answer) {
        map.set(userId, answer)
      }
    }
    return map
  }, [messages, answerIdByUser])
  /** 已确认的提问：它后面紧跟着用户回答；发送后不随 askPicks 清空而变回待确认。 */
  const confirmedAskIds = useMemo(() => {
    const ids = new Set<string>()
    messages.forEach((message, index) => {
      const next = messages[index + 1]
      if (message.role === 'assistant' && message.askUser && next?.role === 'user') {
        ids.add(message.id)
      }
    })
    return ids
  }, [messages])
  /** 历史消息可能没存角色名：用默认启用角色兜底，别显示成「AI 助手」。 */
  const defaultRoleName = useMemo(() => {
    const role = settings.roles.find((item) => item.enabled) ?? settings.roles[0]
    return role?.name ?? ''
  }, [settings.roles])
  /** 回答 id → 对应提问原文，供「整理摘要」按钮交给辅助模型。 */
  const questionByAnswer = useMemo(() => {
    const map = new Map<string, string>()
    const byId = new Map(messages.map((message) => [message.id, message]))
    for (const [userId, answerId] of answerIdByUser) {
      const question = byId.get(userId)
      if (question) {
        map.set(answerId, question.content)
      }
    }
    return map
  }, [messages, answerIdByUser])
  /**
   * 最后一条回答的 id：折叠模式下它默认展开。
   * 流式期间 MessageView 靠 streaming 豁免显示，完成那一刻若改由「在不在 expandedAnswers 里」决定，
   * 整条会在回答完成时突然消失（正文、思考过程、工具卡一起没了，滚动也跟着跳）。
   * 这条默认展开后，完成前后可见性一致。
   */
  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'assistant') {
        return messages[index].id
      }
    }
    return null
  }, [messages])
  /**
   * 「当前还没有缓冲」只在本次启动后提示一次：
   * 首次提问必然是新建缓冲，提示一次足够；否则每次新建缓冲都挂一条，一直占着费用行。
   * 只在最新一条回答上判定，避免历史消息先把这次机会用掉。
   */
  const noBufferHintShownRef = useRef(false)
  const [noBufferHintId, setNoBufferHintId] = useState<string | null>(null)
  useEffect(() => {
    if (noBufferHintShownRef.current || !lastAssistantId) {
      return
    }
    const last = messages.find((message) => message.id === lastAssistantId)
    if (!last || last.streaming || !last.cost) {
      return
    }
    if (!last.aux?.steps.some((step) => step.kind === 'routing' && step.bufferMiss)) {
      return
    }
    noBufferHintShownRef.current = true
    setNoBufferHintId(last.id)
  }, [messages, lastAssistantId])
  /**
   * 这条回答此刻是否收起。优先级：最后一条永不收起 > 手动收起 > 手动展开 > 全局折叠。
   * 只看用户意图与全局开关，不看 streaming——否则回答一完成折叠状态就翻转。
   */
  const isAnswerCollapsed = useCallback(
    (id: string): boolean => {
      // 最新一条回答永远展开：它下面没有新内容兜底，收起来会让页面看着像没回答。
      if (id === lastAssistantId) {
        return false
      }
      if (collapsedAnswers.has(id)) {
        return true
      }
      if (expandedAnswers.has(id)) {
        return false
      }
      return answersCollapsed && id !== lastAssistantId
    },
    [answersCollapsed, collapsedAnswers, expandedAnswers, lastAssistantId]
  )
  /** 这条回答此刻是否完整显示：待回答的反问永远展开，其余与折叠判定取反。 */
  const answerExpandedOf = useCallback(
    (id: string): boolean => id === pendingAskId || !isAnswerCollapsed(id),
    [isAnswerCollapsed, pendingAskId]
  )
  /** 还等着回答的这道题里已点了几项：有选项就能发，不必在输入框里打字。 */
  const pendingPickCount = useMemo(() => {
    if (!pendingAsk) {
      return 0
    }
    return Object.values(askPicks[pendingAsk.id] ?? {}).filter(Boolean).length
  }, [pendingAsk, askPicks])

  /**
   * 回答完成那一刻不能改变可见性：流式期间 MessageView 靠 streaming 豁免显示，
   * 完成后改由「是否收起」决定，一旦判成收起，整条回答（正文、工具卡、思考过程）
   * 会在完成的瞬间凭空消失，看起来就像自动收缩。
   * 这里把刚跑完的这条标成展开、并撒掉它的手动收起记录，完成前后保持一致。
   */
  useLayoutEffect(() => {
    const current = new Set(messages.filter((item) => item.streaming).map((item) => item.id))
    const finished = [...streamingIdsRef.current].filter((id) => !current.has(id))
    streamingIdsRef.current = current
    if (finished.length === 0) {
      return
    }
    setExpandedAnswers((previous) => {
      const next = new Set(previous)
      for (const id of finished) {
        next.add(id)
      }
      return next
    })
    setCollapsedAnswers((previous) => {
      if (!finished.some((id) => previous.has(id))) {
        return previous
      }
      const next = new Set(previous)
      for (const id of finished) {
        next.delete(id)
      }
      return next
    })
  }, [messages])

  useEffect(() => {
    if (!pendingExpandRef.current) {
      return
    }
    const last = messages[messages.length - 1]
    if (last?.role !== 'assistant') {
      return
    }
    pendingExpandRef.current = false
    // 新提问的回答默认展开；此前手动展开过的旧回答不再占用展开状态
    setExpandedAnswers(new Set([last.id]))
  }, [messages])

  /**
   * 输入框右下角的模型下拉：选中即写回设置并回传 App。
   * 只改本地 state 的话，下一次发送仍会用 App 里旧的 settingsRef。
   * 思考强度不在这里改——它按「设置 → 主 AI」里的选择生效，聊天界面只负责选模型。
   */
  const changeProfile = useCallback(
    async (profileId: string): Promise<void> => {
      setModelBusy(true)
      try {
        const current = await window.api.settings.get()
        onSettingsChange(
          await window.api.settings.save({ ...current, selectedProfileId: profileId })
        )
      } catch (error) {
        onToast(error instanceof Error ? error.message : String(error), 'error')
      } finally {
        setModelBusy(false)
      }
    },
    [onSettingsChange, onToast]
  )

  /**
   * 需求列表：独立落盘到 userData/requirements.json，不跟 settings 一起保存。
   * 没打开项目时退回最近项目，避免重启后停在空项目上就看不到条目。
   */
  const requirementRoot = projectRoot ?? settings.recentProject ?? ''
  const [requirements, setRequirements] = useState<RequirementItem[]>([])
  const [requirementsLoaded, setRequirementsLoaded] = useState(false)
  /** 关联关系变化时由主进程广播，用来触发重读（切项目不走这里）。 */
  const [requirementsVersion, setRequirementsVersion] = useState(0)
  /** 读盘失败要提示，但不能因为 onToast 换引用就重读一遍。 */
  const requirementsToastRef = useRef(onToast)

  useEffect(
    () => window.api.requirements.onChanged(() => setRequirementsVersion((value) => value + 1)),
    []
  )

  useEffect(() => {
    requirementsToastRef.current = onToast
  }, [onToast])

  /** 切项目后重读该项目的条目；失败也要结束「加载中」，否则旧数据迁移一直不跑。 */
  useEffect(() => {
    let alive = true
    setRequirementsLoaded(false)
    window.api.requirements
      .read(requirementRoot)
      .then((list) => {
        if (!alive) {
          return
        }
        setRequirements(list)
        setRequirementsLoaded(true)
      })
      .catch((error: unknown) => {
        if (!alive) {
          return
        }
        setRequirements([])
        setRequirementsLoaded(true)
        requirementsToastRef.current(error instanceof Error ? error.message : String(error), 'error')
      })
    return () => {
      alive = false
    }
  }, [requirementRoot, requirementsVersion])

  /**
   * 需求列表按项目存进 userData/requirements.json：只替换当前项目那一段。
   * 不走 settings 的整份保存，否则别处用旧快照保存设置就会把条目一起抹掉。
   */
  const persistRequirements = useCallback(
    async (next: RequirementItem[]): Promise<void> => {
      try {
        setRequirements(await window.api.requirements.save(requirementRoot, next))
      } catch (error) {
        onToast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [requirementRoot, onToast]
  )

  const applyReadResult = useCallback(
    (result: AttachmentReadResult): void => {
      setAttachments((previous) => {
        const seen = new Set(previous.map((item) => item.path))
        const next = previous.slice()
        for (const attachment of result.attachments) {
          if (next.length >= MAX_ATTACHMENTS) {
            onToast(`最多添加 ${MAX_ATTACHMENTS} 个附件，其余已忽略`, 'info')
            break
          }
          if (seen.has(attachment.path)) {
            continue
          }
          seen.add(attachment.path)
          next.push(attachment)
        }
        return next
      })
      for (const error of result.errors) {
        onToast(error, 'error')
      }
      if (result.attachments.some((item) => item.kind === 'text' && item.truncated)) {
        onToast('部分文本附件内容过长，已截断后再发送给模型', 'info')
      }
      if (result.attachments.some((item) => item.kind === 'image' && item.resized)) {
        onToast('图片已压缩后再发送给模型，以节省 token', 'info')
      }
    },
    [onToast]
  )

  const pickFiles = async (): Promise<void> => {
    if (attachBusy) {
      return
    }
    setAttachBusy(true)
    try {
      applyReadResult(await window.api.attachments.pick(projectRoot))
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setAttachBusy(false)
    }
  }

  const readDroppedFiles = async (paths: string[]): Promise<void> => {
    if (attachBusy || paths.length === 0) {
      return
    }
    setAttachBusy(true)
    try {
      applyReadResult(await window.api.attachments.readPaths(paths, projectRoot))
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setAttachBusy(false)
    }
  }

  /** 粘贴到的内容若是图片/文件，就自动转成附件（与回形针、拖放走同一条读取链路）。 */
  const pasteAttachments = async (data?: DataTransfer): Promise<void> => {
    if (attachBusy) {
      return
    }
    setAttachBusy(true)
    try {
      // 截图工具的位图优先从渲染层拿：部分 Linux 截图工具不会让主进程 clipboard.readImage() 读到。
      const dataUrl = await clipboardImageDataUrl(data)
      const result = dataUrl
        ? await window.api.attachments.readImage(dataUrl, tr('粘贴的图片'))
        : await window.api.attachments.readClipboard(projectRoot)
      applyReadResult(result)
      if (result.attachments.length === 0 && result.errors.length === 0) {
        onToast('剪贴板里没有可添加的文件或图片', 'info')
      }
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setAttachBusy(false)
    }
  }

  const removeAttachment = (id: string): void => {
    setAttachments((previous) => previous.filter((item) => item.id !== id))
  }

  /** 再点一次同一个选项等于取消：允许只选其中几题，剩下的在输入框里补。 */
  const pickAsk = (
    messageId: string,
    index: number,
    option: string,
    writeTarget?: AskWriteTarget
  ): void => {
    // 只对「设为可写并继续」这种选项生效：勾上即改可写，但不自动发送。
    if (writeTarget) {
      onEnableAssociationWrite?.(writeTarget)
    }
    setAskPicks((previous) => {
      const current = { ...(previous[messageId] ?? {}) }
      if (current[index] === option) {
        delete current[index]
      } else {
        current[index] = option
      }
      return { ...previous, [messageId]: current }
    })
  }

  /**
   * 发送：只有 App 确认受理（返回 true）才清空输入框与附件。
   * 没配模型时 App 会先弹「现在配置」，这时草稿必须留在框里，不能让用户重打一遍。
   */
  /**
   * 选中角色后把前缀写进输入框；角色名后跟中文冒号，光标停在冒号后。
   * 发送时会解析这个前缀，正文里不会出现 /persona。
   */
  const choosePersona = (role: RoleDef): void => {
    const value = `/persona ${role.name}：`
    setText(value)
    setPersonaClosed(true)
    requestAnimationFrame(() => {
      const element = textareaRef.current
      if (!element) {
        return
      }
      element.focus({ preventScroll: true })
      element.selectionStart = element.selectionEnd = value.length
    })
  }

  const send = (value?: string, answeringAsk = false): void => {
    const raw = value ?? text
    // 输入框开头的 /persona 前缀：命中启用角色时剥掉前缀，并把它作为本轮指定角色。
    const persona = matchPersona(raw, settings.roles.filter((role) => role.enabled))
    const typed = (persona?.rest ?? raw).trim()
    // 点过的选项和输入框里手打的内容都要发：前者按「问题N：x」拼成一行，
    // 后者另起一行标成「补充：」，模型才分得清哪句是选项、哪句是用户自己的话。
    const picked = pendingAsk
      ? buildAskAnswer(askQuestionsOf(pendingAsk.askUser), askPicks[pendingAsk.id] ?? {})
      : ''
    const composed = picked ? (typed ? `${picked}\n补充：${typed}` : picked) : typed
    const payload = composed || (attachments.length > 0 ? attachmentPrompt(attachments) : '')
    if (!payload || streaming || sendingRef.current) {
      return
    }
    if (answersCollapsed) {
      // 折叠模式下，提问后让这一轮回答默认展开，历史回答保持折叠
      pendingExpandRef.current = true
      setExpandedAnswers(new Set())
    }
    /**
     * 发送是主动提交新内容：立刻打开跟随，不等 onSend 返回。
     * onSend 内部 setRuns 会插入提问和空回答，那一次渲染必须按「贴底」处理，
     * 否则用户往上翻过历史时，刚发出的提问会落在视口外看不到。
     */
    const wasSticking = stickRef.current
    stickRef.current = true
    holdScrollRef.current = null
    skipStickUntilRef.current = 0
    sendingRef.current = true
    void (async () => {
      try {
        /**
         * 写文件授权只看按钮：上一轮提问标了 confirmWrite，且用户点中了确认选项
         * （true=第一个选项；序号数组=列出的任一项）。
         * 手打「确认修改」不产生这个标记，引擎会拒绝写工具。
         * 从正文补出来的确认框没有 confirmWrite 标记，点中「确认修改」这一项时手动放行。
         */
        const writeConfirmed = pendingAsk
          ? askQuestionsOf(pendingAsk.askUser).some((question, index) =>
              isConfirmPick(question, askPicks[pendingAsk.id]?.[index])
            )
          : false
        const accepted = await onSend(
          payload,
          attachments,
          picked.length > 0 || answeringAsk,
          responseStyle,
          // 纯点选确认：选了选项但没手打、没附件，后端据此跳过旁路辅助 AI。
          picked.length > 0 && !typed && attachments.length === 0,
          writeConfirmed,
          persona?.role.id
        )
        if (!accepted) {
          // 没发出去（未配模型 / 辅助模型未就绪 / 缓冲正忙等）：草稿与附件原样保留，跟随状态还原
          stickRef.current = wasSticking
          return
        }
        setText('')
        // 保留已提交提问的选项记录：卡片要一直显示「已确认」和选中态，不再回红色待确认
        setAttachments([])
        setPreviewImage(null)
        setDragging(false)
        // 兜一帧：消息节点挂载、图片/图表测量都可能晚于这次渲染
        requestAnimationFrame(scrollToBottom)
      } finally {
        sendingRef.current = false
      }
    })()
  }

  return (
    <div className="chat-panel">
      <div className="chat-head">
        <div className="chat-tools">
          <button
            className="btn primary chat-new-btn"
            onClick={onNewChat}
            title={tr('新建会话')}
          >
            <Plus size={12} /> {tr('新建会话')}
          </button>
          <button
            className={`btn ghost chat-rules-btn${rulesOpen ? ' active' : ''}`}
            type="button"
            disabled={!projectRoot}
            title={
              projectRoot
                ? `${tr('项目规则')} · ${rulesSummary}`
                : tr('打开项目后可设置项目规则')
            }
            onClick={() => {
              if (rulesOpen) {
                closeRules()
                return
              }
              setRulesDraft(rulesSaved)
              setRulesError('')
              setRulesOpen(true)
            }}
          >
            <FileText size={12} /> {tr('项目规则')}
            {rulesSaved ? <span className="chat-rules-dot" /> : null}
          </button>
          <button
            className={`icon-btn${answersCollapsed ? ' active' : ''}`}
            onClick={toggleAnswersCollapsed}
            title={
              answersCollapsed
                ? '展开全部回答（恢复显示 AI 回答）'
                : '折叠全部回答（只显示你的问题）'
            }
          >
            {answersCollapsed ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}
          </button>
          <button
            className={`icon-btn${editorOpen ? ' active' : ''}`}
            title={editorOpen ? '收起代码窗口' : '展开代码窗口（查看文件 / 变更对比）'}
            onClick={onToggleEditor}
          >
            {editorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
        </div>
      </div>

      {activeAnswers.length > 0 ? (
        <div className="active-answer-banner">
          <span className="active-answer-text">
            {activeAnswers.length === 1
              ? tr('AI 正在回答：')
              : `${activeAnswers.length} ${tr('个问题正在回答')}：`}
            <strong>{activeAnswers[0].question}</strong>
            {activeAnswers.length > 1 ? (
              <span className="muted small">（+{activeAnswers.length - 1}）</span>
            ) : null}
          </span>
          <button className="btn ghost" onClick={() => onReturn(activeAnswers[0].runId)}>
            <ArrowLeft size={13} /> {tr('返回当前问题')}
          </button>
        </div>
      ) : null}

      {rulesOpen && projectRoot ? (
        <>
          <div className="project-rules-backdrop" onClick={closeRules} />
          <div
            className="project-rules-popover"
            role="dialog"
            aria-label={tr('项目规则AI提示词')}
          >
            <div className="project-rules-popover-head">
              <FileText size={13} className="project-rules-icon" />
              <span className="project-rules-title">{tr('项目规则AI提示词')}</span>
              <span className="muted small">
                {rulesSaved ? `${rulesSaved.length} ${tr('字')}` : tr('未设置')}
              </span>
              <button
                className="icon-btn project-rules-close"
                type="button"
                title={tr('关闭')}
                onClick={closeRules}
              >
                <X size={14} />
              </button>
            </div>
            <span className="muted small">
              {tr('保存后追加到系统提示末尾，只影响当前项目；改动后下一轮会压缩本项目的旧缓冲。')}
            </span>
            <textarea
              className="project-rules-textarea"
              rows={8}
              autoFocus
              placeholder={tr('例如：回答本项目问题时，优先举测试文件里的例子…')}
              value={rulesDraft}
              onChange={(event) => setRulesDraft(event.target.value)}
            />
            <div className="project-rules-actions">
              <button
                className="btn primary"
                type="button"
                disabled={rulesBusy || rulesDraft === rulesSaved}
                onClick={() => void saveRules()}
              >
                {rulesBusy ? tr('保存中…') : tr('保存')}
              </button>
              <button className="btn ghost" type="button" onClick={closeRules}>
                {tr('取消')}
              </button>
              {rulesDraft !== rulesSaved ? (
                <span className="muted small">{tr('有未保存的改动')}</span>
              ) : null}
              {rulesError ? <span className="form-error">{rulesError}</span> : null}
            </div>
          </div>
        </>
      ) : null}

      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={(event) => {
          if (suppressScrollRef.current) {
            // 这是上面自己滚的，别把它当成用户操作
            suppressScrollRef.current = false
            return
          }
          const element = event.currentTarget
          const distance = element.scrollHeight - element.scrollTop - element.clientHeight
          // 只有真到底才恢复跟随；离底超过 80px 视为在往回看，停跟随。
          if (distance < 4) {
            stickRef.current = true
          } else if (distance > 80) {
            stickRef.current = false
          }
        }}
        onWheel={(event) => {
          // 用户主动往上滚：立刻停跟随，别等下一个 token 把视口拽回底部（来回抖动就是这么来的）。
          if (event.deltaY < 0) {
            stickRef.current = false
          }
        }}
      >
        {previewNotice ? (
          <div className="chat-preview-notice">
            <strong>{previewNotice.title}</strong>
            <span>{previewNotice.detail}</span>
          </div>
        ) : null}
        <div className="chat-flow">
          {messages.length === 0 ? (
            <div className="chat-empty">
              <div className="chat-empty-icon">
                <Sparkles size={22} />
              </div>
              <h2>{tr('开始与 AI 结对编程')}</h2>
              {/* 对话为空时只留打开文件夹入口，不再给快捷问法按钮 */}
              <div className="chat-empty-actions">
                <button className="btn primary" onClick={onOpenFolder}>
                  <FolderOpen size={14} /> {tr('打开项目文件夹')}
                </button>
              </div>
              {!hasProject ? (
                <p className="muted small chat-empty-hint">
                  {tr('打开一个文件夹后，AI 才能读取项目文件并直接改代码。')}
                </p>
              ) : null}
            </div>
          ) : (
            messages.map((item) => {
              // 收藏星标挂在提问气泡上：收藏目标仍是它后面那条回答。
              const collectTarget =
                item.role === 'user' && !answerItemByUser.get(item.id)?.streaming
                  ? answerItemByUser.get(item.id)
                  : undefined
              const answerId = answerIdByUser.get(item.id)
              const notices = compactionSlots.before.get(item.id) ?? []
              return (
                <Fragment key={item.id}>
                {notices.map((record, index) => (
                  <CompactNotice key={`compact-${item.id}-${index}`} record={record} />
                ))}
                <DefaultMessageView
                  key={item.id}
                  item={item}
                  defaultRoleName={defaultRoleName}
                  projectRoot={projectRoot}
                  onApplyCode={onApplyCode}
                  onOpenFile={onOpenFile}
                  onApplyFileChange={onApplyFileChange}
                  onViewChange={onFileChangeView}
                  onShowFileInfo={onShowFileInfo}
                  onCompareCurrent={onCompareCurrent}
                  onFocusProjectRound={onFocusProjectRound}
                  onToast={onToast}
                  answerCollapsed={item.id !== pendingAskId && isAnswerCollapsed(item.id)}
                  answerHidden={answerId ? isAnswerCollapsed(answerId) : false}
                  onToggleAnswerRow={
                    answerId && answerId !== lastAssistantId
                      ? () => {
                          setAnswerExpanded(answerId, !answerExpandedOf(answerId))
                        }
                      : undefined
                  }
                  askPicks={askPicks[item.id]}
                  askConfirmed={confirmedAskIds.has(item.id)}
                  showNoBufferHint={noBufferHintId === item.id}
                  onAskPick={(index, option, writeTarget) =>
                pickAsk(item.id, index, option, writeTarget)
              }
                  collected={collectTarget ? (isAnswerCollected?.(collectTarget) ?? false) : false}
                  onCollectAnswer={
                    collectTarget && onCollectAnswer
                      ? () => onCollectAnswer(collectTarget)
                      : undefined
                  }
                  onDeleteQa={
                    onDeleteQa && !streaming && answerItemByUser.has(item.id)
                      ? () => onDeleteQa(item)
                      : undefined
                  }
                />
                </Fragment>
              )
            })
          )}
          {compactionSlots.trailing.map((record, index) => (
            <CompactNotice key={`compact-tail-${index}`} record={record} />
          ))}
          {unreadableFiles && unreadableFiles.paths.length > 0 ? (
            <div className="chat-compact-notice">
              <Layers size={12} className="chat-compact-icon" />
              <span className="chat-compact-title">{tr('文件已不可读')}</span>
              <span className="chat-compact-detail">
                {tr('关联项目已移除或路径失效，已剔除对应台账（缓冲未压缩）：')}
                {unreadableFiles.paths.slice(0, 5).join('、')}
                {unreadableFiles.paths.length > 5 ? ` 等 ${unreadableFiles.paths.length} 个文件` : ''}
              </span>
              <span className="chat-compact-meta">
                {new Date(unreadableFiles.at).toLocaleString('zh-CN')}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className={`composer${dragging ? ' dragging' : ''}`}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false)
          }
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          const paths = Array.from(event.dataTransfer.files)
            .map((file) => (file as File & { path?: string }).path)
            .filter((value): value is string => Boolean(value))
          if (paths.length === 0) {
            onToast('无法识别拖入的文件路径，请点击回形针按钮选择附件', 'error')
            return
          }
          void readDroppedFiles(paths)
        }}
      >
        {attachments.length > 0 ? (
          <div className="attachment-list">
            {attachments.map((attachment) => (
              <span
                key={attachment.id}
                className={`attachment-chip${attachment.kind === 'image' ? ' image' : ''}`}
                title={`${attachment.path}${
                  attachment.kind === 'image'
                    ? `\n图片 ${attachment.width}×${attachment.height}${attachment.resized ? '（已压缩）' : ''}\n点击查看原图`
                    : attachment.truncated
                      ? '\n（内容过长，已截断）'
                      : ''
                }`}
              >
                {attachment.kind === 'image' ? (
                  <button
                    type="button"
                    className="attachment-preview"
                    title={tr('查看图片')}
                    onClick={() => setPreviewImage(attachment)}
                  >
                    <img className="attachment-thumb" src={imageDataUrl(attachment)} alt="" />
                    <span className="attachment-name">{attachment.displayPath}</span>
                  </button>
                ) : (
                  <>
                    <Paperclip size={11} />
                    <span className="attachment-name">{attachment.displayPath}</span>
                  </>
                )}
                <span className="attachment-size">{formatAttachmentSize(attachment.size)}</span>
                <button
                  type="button"
                  className="attachment-remove"
                  title={tr('移除附件')}
                  onClick={() => removeAttachment(attachment.id)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {testProgress ? (
          <div
            className={`test-progress${testProgress.summary ? ' done' : ''}`}
            title={tr('自动测试由本机执行，不耗模型额度')}
          >
            {testProgress.summary ? (
              <span className="test-progress-mark">✔</span>
            ) : (
              <Loader2 size={12} className="spin" />
            )}
            <span className="test-progress-text">
              {testProgress.summary
                ? `自动测试完成 · ${testProgress.summary.passed}/${testProgress.summary.total} 通过`
                : `自动测试运行中${testProgress.stepTitle ? ` · ${testProgress.stepTitle}` : ''} · 已完成 ${testProgress.finished} 步${testProgress.failed > 0 ? ` · ${testProgress.failed} 步失败` : ''} · ${Math.max(
                    0,
                    Math.round((Date.now() - testProgress.startedAt) / 1000)
                  )}s`}
            </span>
            {testProgress.summary ? null : (
              <span className="test-progress-tail">结果会追加到这条回答末尾</span>
            )}
          </div>
        ) : null}
        {/* 需求列表：随手记下要提的事，之后点一下填回输入框 */}
        <RequirementList
          items={requirements}
          ready={requirementsLoaded}
          onChange={(next) => void persistRequirements(next)}
          currentText={text}
          onPick={(value) => {
            // 选中即替换输入框内容，并把光标放到末尾方便接着改
            setText(value)
            requestAnimationFrame(() => {
              const element = textareaRef.current
              if (!element) {
                return
              }
              element.focus({ preventScroll: true })
              element.selectionStart = element.selectionEnd = value.length
            })
          }}
          onRecorded={() => setText('')}
          onToast={onToast}
        />
        <div className="composer-input">
          <textarea
            ref={textareaRef}
            value={text}
            rows={3}
            placeholder={
              streaming
                ? tr('正在生成，可点击停止…')
                : tr('向 AI 描述你的需求\n输入 / 选择角色')
            }
          onChange={(event) => {
            setText(event.target.value)
            setPersonaClosed(false)
            setPersonaIndex(0)
          }}
          onPaste={(event) => {
            const data = event.clipboardData
            if (!data) {
              return
            }
            const types = Array.from(data.types)
            const files = Array.from(data.files ?? [])
            // 截图（未保存成文件）在 Chromium 里是 Files 里的 image/*，个别环境只给 image/* 类型。
            const hasImage =
              files.some((file) => file.type.startsWith('image/')) ||
              types.some((type) => type.startsWith('image/'))
            const hasFiles = files.length > 0 || types.includes('Files')
            // 文件管理器复制文件时给的是 text/uri-list，只有全是本地 file:// 才当附件。
            const uris = types.includes('text/uri-list')
              ? data
                  .getData('text/uri-list')
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter((line) => line !== '' && !line.startsWith('#'))
              : []
            const onlyLocalFiles = uris.length > 0 && uris.every((uri) => uri.startsWith('file://'))
            // 有可粘贴的文字就继续走默认粘贴，除非贴的是图片或本地文件。
            const hasText = data.getData('text/plain').trim() !== ''
            if (!onlyLocalFiles && !hasImage && (hasText || !hasFiles)) {
              return
            }
            event.preventDefault()
            void pasteAttachments(data)
          }}
          onKeyDown={(event) => {
            // 角色候选菜单打开时，方向键/Enter/Esc 只操作菜单，不发送。
            if (personaMenuOpen) {
              if (event.key === 'Escape') {
                event.preventDefault()
                setPersonaClosed(true)
                return
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const delta = event.key === 'ArrowDown' ? 1 : -1
                setPersonaIndex(
                  (current) =>
                    (current + delta + personaOptions.length) % personaOptions.length
                )
                return
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                choosePersona(personaOptions[Math.min(personaIndex, personaOptions.length - 1)])
                return
              }
            }
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
              return
            }
            // 只有裸 Enter 发送；Ctrl/Cmd/Shift/Alt + Enter 一律换行。
            if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
              event.preventDefault()
              send()
              return
            }
            // 显式插入换行，避免不同平台对 Ctrl+Enter 的默认行为不一致。
            event.preventDefault()
            const el = event.currentTarget
            const start = el.selectionStart
            const end = el.selectionEnd
            setText(`${text.slice(0, start)}\n${text.slice(end)}`)
            requestAnimationFrame(() => {
              el.selectionStart = el.selectionEnd = start + 1
            })
          }}
          />
          {personaMenuOpen ? (
            <div className="composer-persona-menu" role="listbox">
              <div className="composer-persona-head">{tr('选择本轮角色')}</div>
              {personaOptions.map((role, index) => (
                <button
                  type="button"
                  key={role.id}
                  role="option"
                  aria-selected={index === personaIndex}
                  className={`composer-persona-item${index === personaIndex ? ' active' : ''}`}
                  // 用 mousedown 防止点击时 textarea 先失焦，选中后光标仍在输入框。
                  onMouseDown={(event) => {
                    event.preventDefault()
                    choosePersona(role)
                  }}
                >
                  <span className="composer-persona-name">{tr(role.name)}</span>
                  <span className="composer-persona-desc">{tr(role.description)}</span>
                </button>
              ))}
            </div>
          ) : null}
          {/* 快捷键说明贴着输入框右下角，不占底部操作栏的位置 */}
          {streaming ? null : (
            <span className="composer-keyhint">{tr('Enter 发送 · Shift/Ctrl+Enter 换行')}</span>
          )}
        </div>
        <div className="composer-foot">
          <div className="composer-foot-left">
            <button
              type="button"
              className="icon-btn"
              disabled={attachBusy || streaming}
              title={tfr(`添加附件（图片/文本/代码，最多 ${MAX_ATTACHMENTS} 个，也可直接拖入）`)}
              onClick={() => void pickFiles()}
            >
              <Paperclip size={14} />
            </button>
            {/* 修改方式固定为「先确认再修改」：恒打勾、点不动，只用来说明软件不会未经确认就改文件。 */}
            <label
              className="modify-lock"
              title={tr(
                '修改方式固定为「先确认再修改」：AI 先给出方案与关键节点，等你确认后才改文件；这里只读展示，不能关闭'
              )}
            >
              <input type="checkbox" checked readOnly disabled />
              <span>{tr('先确认再修改')}</span>
            </label>
          </div>
          <div className="composer-foot-right">
            <div className="style-switch" role="group" aria-label={tr('回答风格')}>
              <button
                type="button"
                className={`style-pill${responseStyle === 'rigorous' ? ' active' : ''}`}
                disabled={streaming}
                title={tr(`态度严谨：Temperature ${mainProfile.temperature} · Top P ${mainProfile.topP}`)}
                onClick={() => setResponseStyle('rigorous')}
              >
                {tr('态度严谨')}
              </button>
              <button
                type="button"
                className={`style-pill${responseStyle === 'creative' ? ' active' : ''}`}
                disabled={streaming}
                title={tr(`思维发散：Temperature ${mainProfile.creativeTemperature} · Top P ${mainProfile.creativeTopP}`)}
                onClick={() => setResponseStyle('creative')}
              >
                {tr('思维发散')}
              </button>
            </div>
            <span className="style-separator" aria-hidden="true" />
            <select
              className="model-pill model-pill-model"
              title={tr('主 AI 使用哪个模型：选中后立即写入设置，对之后的提问生效（思考强度在「设置 → 主 AI」里调）')}
              value={currentModelKey}
              disabled={modelBusy || modelChoices.length === 0}
              onChange={(event) => {
                const choice = modelChoices.find((item) => item.key === event.target.value)
                if (choice) {
                  void changeProfile(choice.profileId)
                }
              }}
            >
              {modelChoices.length === 0 ? (
                <option value={currentModelKey}>{tr('未配置模型')}</option>
              ) : modelChoices.some((choice) => choice.key === currentModelKey) ? null : (
                <option value={currentModelKey}>
                  {`${mainProfile.model || tr('未配置')}${mainProfile.model.trim() ? tr('（未配置 Key）') : ''}`}
                </option>
              )}
              {modelChoices.map((choice) => (
                <option key={choice.key} value={choice.key}>
                  {tr(choice.label)}
                </option>
              ))}
            </select>
            {streaming ? (
              <button className="btn danger" onClick={onStop}>
                <Square size={13} /> {tr('停止')}
              </button>
            ) : (
              <button
                className="btn primary"
                disabled={!text.trim() && attachments.length === 0 && pendingPickCount === 0}
                title={pendingPickCount > 0 ? tr('发送已点选的选项') : undefined}
                onClick={() => send()}
              >
                <Send size={13} /> {tr('发送')}
              </button>
            )}
          </div>
        </div>
        {dragging ? <div className="composer-drop-hint">{tr('松开鼠标，将文件添加为附件')}</div> : null}
      </div>
      {previewImage ? (
        <ImageViewer
          src={imageDataUrl(previewImage)}
          name={previewImage.name}
          onClose={() => setPreviewImage(null)}
        />
      ) : null}
    </div>
  )
}
