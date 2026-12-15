import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  BellRing,
  Bug,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  FileCode2,
  FolderOpen,
  FolderTree,
  GitBranch,
  History,
  Database,
  ImagePlus,
  Info,
  Link2,
  ListTree,
  Loader2,
  Lock,
  LockOpen,
  MessageSquare,
  PanelLeft,
  Puzzle,
  Settings,
  X,
  ZoomIn
} from 'lucide-react'
import type {
  AppLanguage,
  AppSettings,
  AppTheme,
  ApprovalRequest,
  AskWriteTarget,
  AuxStep,
  AuxTurn,
  BalanceAlert,
  ChatAttachment,
  ChatEvent,
  ChatStage,
  ChatStageName,
  ChatStageStatus,
  CollectedAnswer,
  ContactCategory,
  ContactMessage,
  FileStat,
  FileVersion,
  ModificationLogEntry,
  ProjectDataUsage,
  ProjectFileChange,
  ProjectFileHistoryEntry,
  ProjectAssociation,
  ProjectCompareEntry,
  ProjectInfo,
  ProjectInfoUpdateResult,
  ProjectState,
  ResponseStyle,
  Session,
  StoredFileChange,
  StoredMessage,
  UiPluginInfo,
  VersionFile
} from '@shared/types'
import { estimateHistoryTokens } from '@shared/tokens'
import ChatPanel from './components/ChatPanel'
import DebugDrawer from './components/DebugDrawer'
import DiffPane from './components/DiffPane'
import ApprovalDialog from './components/ApprovalDialog'
import RetrievalBufferDialog from './components/RetrievalBufferDialog'
import {
  ConfirmDialogHost,
  confirmDialog,
  multiChoiceDialog,
  type ConfirmItem
} from './components/ConfirmDialog'
import EditorPane from './components/EditorPane'
import FileInfoPane from './components/FileInfoPane'
import FileTree from './components/FileTree'
import ProjectInfoPane, {
  BUSINESS_DOC_PATH,
  type ChangedRanges,
  type ForeignChangeNotice
} from './components/ProjectInfoPane'
import ProjectCompareDialog from './components/ProjectCompareDialog'
import ProjectSettingsDialog from './components/ProjectSettingsDialog'
import SessionList from './components/SessionList'
import SettingsDialog, { type SettingsPage } from './components/SettingsDialog'
import CollectedAnswerDialog from './components/CollectedAnswerDialog'
import VersionList from './components/VersionList'
import { matchModificationLog } from './modification-match'
import { attachmentMeta, isImageAttachment } from '@shared/attachments'
import {
  activeAuxiliaryProfiles,
  getFunctionProfile,
  getMainProfile,
  isAuxiliaryFunctionDisabled,
  isProfileConfigured,
  mainProfileOf
} from '@shared/model-config'
import { applyTheme, cachedTheme, watchSystemTheme } from '@shared/theme'
import { applyUiLanguage, tr, tfr } from '@shared/i18n'
import { languageFromPath } from './language'
import { toChatItem } from './message-item'
import { askQuestionsOf } from './ask-answer'
import PluginSurface, { type PluginRichBridge } from './components/PluginSurface'
import type { ChatItem, DiffRequest, EditorTab, OpenFileTarget, Toast } from './types'

type SidebarTab = 'files' | 'sessions' | 'versions'

/** 与主进程一致：比较收录回答与消息正文前统一换行和首尾空白。 */
function normalizeCollectedAnswer(answer: string): string {
  return answer.replace(/\r\n/g, '\n').trim()
}

/**
 * 收录用的快照文本：正文为空的反问回答，把问题与选项拼成文本，
 * 保证每条 AI 回答都能收录，且快照打开后仍能看到当时问的内容。
 */
function collectibleAnswerOf(item: ChatItem): string {
  if (item.content.trim()) {
    return item.content
  }
  return askQuestionsOf(item.askUser)
    .map((question, index) => {
      const title = question.question.trim() || `问题 ${index + 1}`
      const options = question.options.map((option) => `- ${option}`).join('\n')
      return options ? `${title}\n${options}` : title
    })
    .filter(Boolean)
    .join('\n\n')
}

/** 从代码片段找它在文件里的起始行：先按前三行整段比对，失败再退回首行子串匹配。 */
function findSnippetLine(content: string, snippet: string): number | undefined {
  const wanted = snippet
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 2)
    .slice(0, 3)
  if (wanted.length === 0) {
    return undefined
  }
  const lines = content.split('\n')
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    if (wanted.every((want, offset) => lines[i + offset].trim() === want)) {
      return i + 1
    }
  }
  const index = lines.findIndex((line) => line.includes(wanted[0]))
  return index >= 0 ? index + 1 : undefined
}

/** 右侧子窗口的面板：项目信息常驻，文件 / 差异 / 文件信息与它同级。 */
type PaneTab = 'project-info' | 'file' | 'diff' | 'file-info' | `plugin:${string}`

/** 辅助步骤事件按 id 覆盖更新；与会话里保存的 aux.steps 保持同一形状。 */
function upsertAuxStep(steps: AuxStep[], step: AuxStep): AuxStep[] {
  const index = steps.findIndex((item) => item.id === step.id)
  if (index < 0) {
    return [...steps, step]
  }
  const next = steps.slice()
  next[index] = step
  return next
}

/** 这些提示属于辅助流程，只进辅助记录，不占主对话的位置。 */
function isAuxNotice(message: string): boolean {
  return (
    message.startsWith('历史缓冲快速决策失败') ||
    message.startsWith('本地 Ollama 不可用，历史缓冲') ||
    message.includes('快速扫描') ||
    message.startsWith('已将本轮业务结论') ||
    message.startsWith('本地 Ollama 不可用，项目笔记')
  )
}

interface ProjectWorkspace {
  tabs: EditorTab[]
  activePath: string | null
  treeKey: number
  updatingInfo: boolean
  projectInfoResult: ProjectInfoUpdateResult | null
  sessionId: string | null
  messages: ChatItem[]
  /** 是否已经从磁盘恢复过该项目的缓冲（按项目记忆），避免重复恢复覆盖用户正在进行的操作。 */
  loaded: boolean
}

/**
 * 一次进行中的问答。
 *
 * 消息实时存在这里而不是项目的 workspace：多个问题可以同时跑，各自有自己的
 * 缓冲；用户切走再切回来时直接从这里取，不需要等主进程落盘。
 */
interface RunState {
  runId: string
  projectRoot: string | null
  sessionId: string | null
  question: string
  messages: ChatItem[]
  /** 正在等用户确认（审批弹窗 / 向用户反问）。 */
  awaiting: boolean
}

/** 回答结束（或需要确认）但用户当时没在看这条缓冲，留一个标记。 */
type RunNoticeKind = 'done' | 'confirm' | 'error'

interface RunNotice {
  kind: RunNoticeKind
  projectRoot: string | null
}

function createProjectWorkspace(): ProjectWorkspace {
  return {
    tabs: [],
    activePath: null,
    treeKey: 0,
    updatingInfo: false,
    projectInfoResult: null,
    sessionId: null,
    messages: [],
    loaded: false
  }
}

const EMPTY_PROJECT_WORKSPACE = createProjectWorkspace()

const STAGE_ORDER: ChatStageName[] = ['prepare', 'reason', 'execute', 'finalize']

function initialStages(model?: string): ChatStage[] {
  return STAGE_ORDER.map((stage): ChatStage => ({
    stage,
    status: stage === 'prepare' ? 'running' : 'pending',
    ...(stage === 'prepare' && model ? { model } : {})
  }))
}

function updateStage(stages: ChatStage[], event: {
  stage: ChatStageName
  status: ChatStageStatus
  model?: string
  detail?: string
}): ChatStage[] {
  const base = stages.length === STAGE_ORDER.length
    ? stages
    : STAGE_ORDER.map((stage): ChatStage => stages.find((item) => item.stage === stage) ?? { stage, status: 'pending' })
  return STAGE_ORDER.map((stage) => {
    const current = base.find((item) => item.stage === stage) ?? { stage, status: 'pending' }
    if (stage === event.stage) {
      return { ...current, ...event }
    }
    if (event.status === 'running' && current.status === 'running') {
      return { ...current, status: 'completed' }
    }
    return current
  })
}

function finishStages(stages: ChatStage[], status: 'completed' | 'failed' | 'cancelled'): ChatStage[] {
  const base = stages.length > 0 ? stages : initialStages()
  if (status === 'completed') {
    return STAGE_ORDER.map((stage) => ({
      ...(base.find((item) => item.stage === stage) ?? { stage, status: 'pending' as const }),
      status: base.find((item) => item.stage === stage)?.status === 'skipped' ? 'skipped' : 'completed'
    }))
  }
  const currentIndex = base.findIndex((item) => item.status === 'running')
  const pendingIndex = base.findIndex((item) => item.status === 'pending')
  const targetIndex = currentIndex >= 0 ? currentIndex : pendingIndex >= 0 ? pendingIndex : base.length - 1
  return base.map((item, index) => index === targetIndex ? { ...item, status } : item)
}

function chatModelMeta(settings: AppSettings, mainModel: string): string {
  const auxiliary = activeAuxiliaryProfiles(settings)
    .map((profile) => profile.model)
    .filter(Boolean)
  return `主 AI · ${mainModel}${auxiliary.length ? ` · 辅助 AI · ${auxiliary.join(' / ')}` : ''}`
}

function stagesFromRecord(
  record: StoredMessage | undefined,
  fallback: ChatStage[],
  status: 'completed' | 'failed' | 'cancelled'
): ChatStage[] {
  const saved = record?.stages
  return finishStages(saved?.length ? saved : fallback, status)
}

function restoreMessage(message: StoredMessage, index: number): ChatItem {
  return { ...toChatItem(message, index), stages: message.stages ?? [] }
}

/**
 * 修改日志只读预览：按归档条目拼出问答消息，不写 sessions.json。
 * 归档里有 turns 时逐轮展开（首问、中间追问、确认、最终回答都在同一份预览里）。
 * 只读预览在用户真正发送后才由主进程还原成缓冲。
 */
function modificationPreviewMessages(entry: ModificationLogEntry): ChatItem[] {
  const question = entry.question || entry.title
  const notes: string[] = []
  if (entry.summary) {
    notes.push(`- 修改摘要：${entry.summary}`)
  }
  if (entry.versionIds.length) {
    notes.push(`- 版本：${entry.versionIds.join('、')}`)
  }
  const paths = [...new Set(entry.changes.map((change) => change.path))]
  if (paths.length) {
    notes.push(
      `- 涉及文件：${paths.slice(0, 20).join('、')}${paths.length > 20 ? ` 等 ${paths.length} 个` : ''}`
    )
  }
  const answer = notes.length
    ? `${entry.answer}\n\n---\n\n**归档信息**\n${notes.join('\n')}`
    : entry.answer
  const base = {
    reasoning: '',
    tools: [],
    stages: [],
    notices: [],
    streaming: false
  }
  const turns = entry.turns ?? []
  if (turns.length > 0) {
    return turns.flatMap((turn, index) => {
      const last = index === turns.length - 1
      return [
        {
          ...base,
          id: `log-${entry.id}-q${index}`,
          role: 'user' as const,
          content: turn.question,
          createdAt: turn.at - 1
        },
        {
          ...base,
          id: `log-${entry.id}-a${index}`,
          role: 'assistant' as const,
          // 最后一轮用带归档附注的那份，中间的追问按原文展示。
          content: last ? answer : turn.answer,
          createdAt: turn.at
        }
      ]
    })
  }
  return [
    {
      ...base,
      id: `log-${entry.id}-q`,
      role: 'user',
      content: question,
      createdAt: entry.at - 1
    },
    {
      ...base,
      id: `log-${entry.id}-a`,
      role: 'assistant',
      content: answer,
      createdAt: entry.at
    }
  ]
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 数据清单里的大小：带单位，用户不用自己算字节。 */
function formatDataSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

/** 「联系我们」的问题分类：值必须与服务器 D9ContactController 的校验集合一致。 */
const CONTACT_CATEGORY_OPTIONS: Array<[ContactCategory, string]> = [
  ['FEEDBACK', '问题反馈'],
  ['CONSULT', '咨询/建议'],
  ['COOPERATION', '投资/合作'],
  ['OUTSOURCE', '开发/外包'],
  ['AI_INTEGRATION', 'AI集成'],
  ['OTHER', '其他']
]

/**
 * 会话气泡上的时间。
 *
 * <p>服务端给的是不带时区的 ISO 串（业务时区 Asia/Shanghai），直接截取显示，
 * 不做本地时区换算：客服看到的时间与用户看到的一致，不会因为跨时区差几小时。</p>
 */
function contactTime(value: string): string {
  const text = String(value ?? '')
  if (text.length < 16) {
    return text
  }
  return `${text.slice(5, 10).replace('-', '/')} ${text.slice(11, 16)}`
}

function contactCategoryLabel(value: ContactCategory): string {
  return CONTACT_CATEGORY_OPTIONS.find(([item]) => item === value)?.[1] ?? '其他'
}

/** 「联系我们」里待发送的截图：base64 走主进程上传，preview 是本地预览用的 data URL。 */
interface ContactImageDraft {
  id: string
  name: string
  mime: string
  base64: string
  preview: string
}

const CONTACT_MAX_IMAGES = 3
const CONTACT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
const CONTACT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

export default function App(): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  /** 只有调试模式才显示检索缓冲、AI 调试等调试入口；默认按发布模式处理。 */
  const debugMode = settings?.appMode === 'debug'
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [project, setProject] = useState<ProjectInfo | null>(null)
  const [associations, setAssociations] = useState<ProjectAssociation[]>([])
  const [workspaces, setWorkspaces] = useState<Record<string, ProjectWorkspace>>({})
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [ready, setReady] = useState(false)
  /** 启动后默认停在「历史」：用户多数是接着上次的问答继续。 */
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('sessions')
  /** 侧边导航宽度：可手动拖调整，启动时恢复上次的宽度。 */
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('deep9999.sidebar.width'))
      return Number.isFinite(saved) && saved > 0 ? Math.min(560, Math.max(180, saved)) : 264
    } catch {
      return 264
    }
  })
  /** 左侧导航是否收起：收起后对话区占满整行，顶栏按钮可再展开；状态存本地。 */
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('deep9999.sidebar.collapsed') === '1'
    } catch {
      return false
    }
  })
  const [sessions, setSessions] = useState<Session[]>([])
  const [standaloneChat, setStandaloneChat] = useState<Pick<ProjectWorkspace, 'sessionId' | 'messages'>>({
    sessionId: null,
    messages: []
  })
  const [runs, setRuns] = useState<Record<string, RunState>>({})
  /** 未查看的完成 / 待确认提醒，key 是缓冲 id。 */
  const [notices, setNotices] = useState<Record<string, RunNotice>>({})
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 设置画面打开时落在哪一页：未配置模型的引导进来时直接到「模型设置」。 */
  const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsPage>('main')
  const [uiPlugins, setUiPlugins] = useState<UiPluginInfo[]>([])
  /** 按需打开的右侧插件标签：openOnDemand 的插件被请求后才出现在标签栏。 */
  const [openedPanelPlugins, setOpenedPanelPlugins] = useState<string[]>([])
  /** 被用户主动关闭的右侧插件：常驻插件也从标签栏隐藏，重新 openPanel 时恢复；持久化到本地。 */
  const [dismissedPanelPlugins, setDismissedPanelPlugins] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('deep9999.uiPlugins.dismissedPanels')
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : []
    } catch {
      return []
    }
  })
  /** 「变更信息」标签被关闭：等新的文件改动或需要定位时再恢复。 */
  const [projectInfoClosed, setProjectInfoClosed] = useState(false)
  /** 主聊天插件是本机界面选择；为空时使用内置 ChatPanel。 */
  const [activeChatPluginId, setActiveChatPluginId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('deep9999.uiPlugins.activeChat') || null
    } catch {
      return null
    }
  })
  const selectChatPlugin = useCallback((id: string | null): void => {
    setActiveChatPluginId(id)
    try {
      if (id) {
        window.localStorage.setItem('deep9999.uiPlugins.activeChat', id)
      } else {
        window.localStorage.removeItem('deep9999.uiPlugins.activeChat')
      }
    } catch {
      // 本地存储不可用时仍保持本次运行的选择。
    }
  }, [])
  /** 设置画面里改了配色 / 语言还没保存时的预览值：立刻应用，关闭或保存后清空。 */
  const [appearancePreview, setAppearancePreview] = useState<{
    theme?: AppTheme
    language?: AppLanguage
  }>({})
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  const [diff, setDiff] = useState<DiffRequest | null>(null)
  const [approval, setApproval] = useState<ApprovalRequest | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [contactOpen, setContactOpen] = useState(false)
  const [contactMessage, setContactMessage] = useState('')
  const [contactCategory, setContactCategory] = useState<ContactCategory>('CONSULT')
  const [contactSending, setContactSending] = useState(false)
  const [contactError, setContactError] = useState('')
  const [contactRemaining, setContactRemaining] = useState<number | null>(null)
  /** 「联系我们」的整段会话：消息只存服务端，每次打开窗口重新拉，不落本地。 */
  const [contactMessages, setContactMessages] = useState<ContactMessage[]>([])
  const [contactLoading, setContactLoading] = useState(false)
  /** 客服回复的未读数：顶栏联系按钮上的小红点，启动 / 跨天首次激活时由主进程推来。 */
  const [contactUnread, setContactUnread] = useState(0)
  /** 待随下一条消息发出的截图；内存截图与选择的图片文件都走这里。 */
  const [contactImages, setContactImages] = useState<ContactImageDraft[]>([])
  const [contactPreview, setContactPreview] = useState<string | null>(null)
  const contactFileRef = useRef<HTMLInputElement | null>(null)
  const [aboutOpen, setAboutOpen] = useState(false)
  /** 余额报警：DeepSeek 账户余额低于设置金额时由主进程推来，展示到关闭为止。 */
  const [balanceAlert, setBalanceAlert] = useState<BalanceAlert | null>(null)
  /** 子 AI 检索缓冲查看器：按当前主缓冲查看每次智能搜索的原始请求与返回。 */
  const [retrievalDialogOpen, setRetrievalDialogOpen] = useState(false)
  /** 收录列表：回答快照跨项目集中保存；viewingCollected 是正在查看的那条。 */
  const [collected, setCollected] = useState<CollectedAnswer[]>([])
  const [viewingCollected, setViewingCollected] = useState<CollectedAnswer | null>(null)
  /**
   * 修改日志只读预览：点开日志先看归档问答，不建缓冲、不写 sessions.json。
   * 只有用户首次发送时才材料化成缓冲，避免每点一次日志就多一份历史副本。
   */
  const [logPreview, setLogPreview] = useState<{
    entry: ModificationLogEntry
    projectRoot: string | null
    messages: ChatItem[]
  } | null>(null)
  /**
   * 从项目信息的修改记录点过来时要选中的归档：左侧切到「修改日志」，
   * 列表里高亮并滚到这一条。token 让同一条反复点也能重新定位。
   */
  const [logFocus, setLogFocus] = useState<{ id: string; token: number } | null>(null)
  const [collectedFocus, setCollectedFocus] = useState<{
    createdAt: number
    token: number
  } | null>(null)
  /** 代码窗口是附属子窗口：AI 对话区占满主区域，代码按需在右侧展开。 */
  const [editorOpen, setEditorOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('deep9999.editor.open') === '1'
    } catch {
      return false
    }
  })
  const editorOpenRef = useRef(editorOpen)
  /** 输入框聚焦通道：ChatPanel 挂上真正的 focus 实现，删除缓冲后用它把焦点拉回来。 */
  const composerFocusRef = useRef<(() => void) | null>(null)
  const [editorWidth, setEditorWidth] = useState(640)
  /** 右侧面板当前选中的 tab；项目信息永远是第一个、关不掉。 */
  const [paneTab, setPaneTab] = useState<PaneTab>('project-info')
  /**
   * 右侧项目信息当前只标哪一轮改动：点某条回答的「查看所有修改」直接指定，
   * 改动自动弹出面板时取最近一次落盘的回答；null 表示还没定位过。
   */
  const [activeRoundId, setActiveRoundId] = useState<string | null>(null)
  /**
   * 项目信息面板内部的两个视角：「项目信息」只看清单 / 费用 / 业务摘要，
   * 「文件修改」只看改动文件与修改记录，两边的区块不再混在同一根滚动条里。
   */
  const [projectInfoView, setProjectInfoView] = useState<'info' | 'changes'>('info')
  /**
   * 外部发来的定位请求：聊天里的文件修改行、左侧版本记录点「项目信息」时，
   * 让右侧面板直接选中那个文件并展开对应那一条修改记录。
   */
  const [infoFocus, setInfoFocus] = useState<{
    path?: string
    /** 本轮改动的全部文件（聊天里点「项目信息」时一次带全）。 */
    paths?: string[]
    changeId?: string
    versionId?: string
    token: number
  } | null>(null)
  /** 反向请求：项目信息里点「版本定位」，让左侧版本列表滚到那个版本。 */
  const [versionFocus, setVersionFocus] = useState<{ id: string; token: number } | null>(null)
  /** 打开文件后让编辑器定位并标记的行；token 让同一文件连续定位也能重新滚动。 */
  const [editorReveal, setEditorReveal] = useState<{
    path: string
    line: number
    /** 引用里提到的全部行号（`a.ts:45,46`），编辑器会逐行标记。 */
    lines?: number[]
    token: number
  } | null>(null)
  /** 非文本文件（二进制/超大）在右侧显示的信息面板；与编辑器、差异视图三者互斥。 */
  const [fileInfo, setFileInfo] = useState<{ stat: FileStat } | null>(null)
  const [versions, setVersions] = useState<FileVersion[]>([])
  /** 版本总数是单独数的（一次 git log），不随首屏/翻页条数变化。 */
  const [versionTotal, setVersionTotal] = useState(0)
  const [versionLoadingMore, setVersionLoadingMore] = useState(false)
  const [versionBusy, setVersionBusy] = useState(false)
  /** 删除项目数据 / 版本时的等待遮罩文案；null 表示不显示。 */
  const [purgeBusy, setPurgeBusy] = useState<string | null>(null)
  const [projectCompareVersion, setProjectCompareVersion] = useState<FileVersion | null>(null)
  /**
   * 「文件修改」面板顶部的关联项目提示：只提示，不自动切项目。
   * 存的是当前这一轮落在关联项目里的改动；切换项目时清空。
   */
  const [foreignNotice, setForeignNotice] = useState<Array<{
    root: string
    paths: string[]
  }> | null>(null)

  const workspace = project
    ? workspaces[project.root] ?? EMPTY_PROJECT_WORKSPACE
    : workspaces[''] ?? EMPTY_PROJECT_WORKSPACE
  const { tabs, activePath, treeKey, updatingInfo, projectInfoResult } = workspace
  const panelPlugins = useMemo(
    () =>
      uiPlugins.filter(
        (plugin) =>
          plugin.enabled &&
          plugin.slots.includes('panel.right') &&
          // 系统面板只有中文文案；英文界面改用内置的「变更信息」面板，保证文案跟随语言。
          !(plugin.system === true && settings?.language === 'en')
      ),
    [uiPlugins, settings?.language]
  )
  /** 系统默认插件提供的「变更信息」面板：内置面板让位给它。 */
  const systemPanelPlugin = panelPlugins.find((plugin) => plugin.system === true) ?? null
  /** 标签栏只画常驻插件和被请求打开过的按需插件；用户关闭过的先隐藏。 */
  const visiblePanelPlugins = useMemo(
    () =>
      panelPlugins.filter(
        (plugin) =>
          !dismissedPanelPlugins.includes(plugin.id) &&
          (!plugin.openOnDemand || openedPanelPlugins.includes(plugin.id))
      ),
    [dismissedPanelPlugins, openedPanelPlugins, panelPlugins]
  )
  const activeChatPlugin =
    uiPlugins.find(
      (plugin) =>
        plugin.id === activeChatPluginId && plugin.enabled && plugin.slots.includes('chat.main')
    ) ?? null
  const activePanePlugin = paneTab.startsWith('plugin:')
    ? visiblePanelPlugins.find((plugin) => paneTab === `plugin:${plugin.id}`) ?? null
    : null
  /**
   * 当前该渲染哪块插件面板：正常是激活的插件标签；
   * 文件视图里没有任何文件时也交给系统面板，别停在空白欢迎页。
   */
  const panePlugin =
    activePanePlugin ??
    (systemPanelPlugin &&
    !dismissedPanelPlugins.includes(systemPanelPlugin.id) &&
    paneTab === 'file' &&
    tabs.length === 0
      ? systemPanelPlugin
      : null)
  /** 有项目或已启用右侧插件时都可展开；插件 iframe 只在对应标签激活后挂载。 */
  const hasEditorContent =
    (Boolean(project) && !projectInfoClosed) || visiblePanelPlugins.length > 0 || tabs.length > 0
  /** 插件请求打开右侧面板：按需插件先进入标签栏，再激活并展开右侧窗口。 */
  const openPanelPlugin = useCallback(
    (pluginId: string): boolean => {
      const plugin = uiPlugins.find(
        (item) => item.id === pluginId && item.enabled && item.slots.includes('panel.right')
      )
      if (!plugin) {
        return false
      }
      setDismissedPanelPlugins((current) => current.filter((id) => id !== pluginId))
      setOpenedPanelPlugins((current) =>
        current.includes(pluginId) ? current : [...current, pluginId]
      )
      setEditorOpen(true)
      setPaneTab(`plugin:${pluginId}`)
      return true
    },
    [uiPlugins]
  )
  const closePanelPlugin = useCallback(
    (pluginId: string): void => {
      setOpenedPanelPlugins((current) => current.filter((id) => id !== pluginId))
      setDismissedPanelPlugins((current) =>
        current.includes(pluginId) ? current : [...current, pluginId]
      )
      // 系统面板就是「变更信息」：关掉后切到文件，别回落到底部已隐藏的内置面板。
      if (pluginId === systemPanelPlugin?.id) {
        setProjectInfoClosed(true)
      }
      setPaneTab((current) =>
        current === `plugin:${pluginId}`
          ? pluginId === systemPanelPlugin?.id || !project
            ? 'file'
            : 'project-info'
          : current
      )
    },
    [project, systemPanelPlugin]
  )
  /** 打开「变更信息」：有系统面板时用插件，否则退回内置面板。 */
  const openInfoPane = useCallback((): void => {
    if (systemPanelPlugin) {
      setPaneTab(`plugin:${systemPanelPlugin.id}`)
      setDismissedPanelPlugins((current) => current.filter((id) => id !== systemPanelPlugin.id))
      setProjectInfoClosed(false)
      setEditorOpen(true)
      return
    }
    setPaneTab(project ? 'project-info' : 'file')
  }, [project, systemPanelPlugin])
  const closeProjectInfoTab = useCallback((): void => {
    setProjectInfoClosed(true)
  }, [])
  /** 关闭「变更信息」后不再让它占据当前视角，切到文件或插件标签。 */
  useEffect(() => {
    if (!projectInfoClosed || paneTab !== 'project-info') {
      return
    }
    const next: PaneTab =
      tabs.length > 0 ? 'file' : visiblePanelPlugins[0] ? `plugin:${visiblePanelPlugins[0].id}` : 'file'
    setPaneTab(next)
  }, [paneTab, projectInfoClosed, tabs.length, visiblePanelPlugins])
  /** 右侧窗口收起后再展开时恢复「变更信息」，避免关闭后没有入口。 */
  useEffect(() => {
    if (!editorOpen) {
      setProjectInfoClosed(false)
    }
  }, [editorOpen])
  const currentRoot = project?.root ?? null
  const baseSessionId = project ? workspace.sessionId : standaloneChat.sessionId
  const baseMessages = project ? workspace.messages : standaloneChat.messages
  /**
   * 当前视图是否正好是某次进行中的问答：是的话直接用它的实时消息。
   * 这样多个问题同时跑也不会互相覆盖，切回来还是原来那份输出。
   */
  const viewedRun =
    Object.values(runs).find(
      (run) => run.projectRoot === currentRoot && run.sessionId === baseSessionId
    ) ?? null
  const sessionId = viewedRun ? viewedRun.sessionId : baseSessionId
  /** 只在预览属于当前项目时生效：切项目后旧预览不再盖住聊天区。 */
  const preview =
    logPreview && logPreview.projectRoot === currentRoot ? logPreview : null
  // 只读预览优先于实时消息：点开日志就应该看到归档问答，而不是上一个缓冲的进行中回答。
  const messages = preview ? preview.messages : viewedRun ? viewedRun.messages : baseMessages
  /**
   * 真实会话消息（不含归档只读预览）：项目信息面板的「本轮」只按它推导。
   * 点一条修改记录只是打开归档预览看历史，右侧面板的范围与分组不该跟着变。
   */
  const liveMessages = viewedRun ? viewedRun.messages : baseMessages
  /**
   * 当前缓冲的压缩留痕：聊天区按时间把它插回压缩位置，说明为什么压、压掉多少。
   * 数据来自会话列表——压缩后主进程会广播 sessions:changed，这里跟着刷新。
   * 修改日志只读预览与当前缓冲无关，不显示压缩提示。
   */
  const compactNotices = useMemo(
    () =>
      preview ? [] : sessions.find((item) => item.id === sessionId)?.compressions ?? [],
    [preview, sessions, sessionId]
  )
  /**
   * 已收录回答的索引：会话 → 正文 → 收录记录。
   * 用正文而不是时间戳做键，实时消息与落库消息在刷新后仍能对应上。
   */
  const collectedIndex = useMemo(() => {
    const bySession = new Map<string, Map<string, CollectedAnswer>>()
    for (const entry of collected) {
      let byAnswer = bySession.get(entry.sessionId)
      if (!byAnswer) {
        byAnswer = new Map()
        bySession.set(entry.sessionId, byAnswer)
      }
      byAnswer.set(normalizeCollectedAnswer(entry.answer), entry)
    }
    return bySession
  }, [collected])
  /**
   * 本轮 AI 真正落盘的改动：项目信息面板据此给文件上色、自动展开所在目录，
   * 并在骨架里标出被改到的符号所在行区间。
   */
  const fileChangeDigest = useMemo(() => {
    const paths = new Set<string>()
    const ranges: Record<string, ChangedRanges> = {}
    /**
     * 关联项目里的改动：它们各有自己的仓库与项目信息，不能混进当前项目的
     * 路径集合（否则会用同名相对路径误标当前项目文件），只按「哪一轮改的」分堆，
     * 供面板顶部提示「这次改动在关联项目 X」。
     */
    const foreignByMessage = new Map<string, Array<{ root: string; paths: string[] }>>()
    const trimRoot = (root: string): string => root.replace(/[\\/]+$/, '')
    const ownRoot = currentRoot ? trimRoot(currentRoot) : null
    /**
     * 同一份数据按回答拆开：点某条回答的「查看所有修改」时，右侧只标那一条
     * 回答改过的文件与行区间，而不是会话累计。
     */
    /** changeIds 是这一轮落盘记录的 id，用来把「修改记录」也限定在同一轮。 */
    const byMessage = new Map<
      string,
      { paths: string[]; ranges: Record<string, ChangedRanges>; changeIds: string[] }
    >()
    for (const message of liveMessages) {
      const messagePaths = new Set<string>()
      const messageRanges: Record<string, ChangedRanges> = {}
      const messageChangeIds: string[] = []
      /** 这一条回答里各关联项目改过的文件。 */
      const messageForeign = new Map<string, Set<string>>()
      for (const change of message.fileChanges ?? []) {
        if (change.status !== 'applied') {
          continue
        }
        const path = change.path.replace(/\\/g, '/').replace(/^\.\//, '')
        // 关联项目的改动只记提示，不进当前项目的路径 / 区间 / 修改记录。
        if (ownRoot && change.projectRoot && trimRoot(change.projectRoot) !== ownRoot) {
          const root = trimRoot(change.projectRoot)
          const list = messageForeign.get(root) ?? new Set<string>()
          list.add(path)
          messageForeign.set(root, list)
          continue
        }
        paths.add(path)
        messagePaths.add(path)
        messageChangeIds.push(change.id)
        const after = change.snapshot?.after ?? change.newContent
        // 会话累计与本轮两份区间表同时写入，避免再遍历一遍。
        const lists = [
          ranges[path] ?? (ranges[path] = []),
          messageRanges[path] ?? (messageRanges[path] = [])
        ]
        const edits = change.edits ?? []
        if (edits.length === 0) {
          const wholeSpan: [number, number] = [1, Math.max(1, after.split('\n').length)]
          for (const list of lists) {
            list.push(wholeSpan)
          }
          continue
        }
        for (const edit of edits) {
          if (!edit.newText) {
            continue
          }
          const index = after.indexOf(edit.newText)
          if (index < 0) {
            continue
          }
          const start = after.slice(0, index).split('\n').length
          const editSpan: [number, number] = [
            start,
            start + Math.max(0, edit.newText.split('\n').length - 1)
          ]
          for (const list of lists) {
            list.push(editSpan)
          }
        }
      }
      byMessage.set(message.id, {
        paths: [...messagePaths],
        ranges: messageRanges,
        changeIds: messageChangeIds
      })
      if (messageForeign.size) {
        foreignByMessage.set(
          message.id,
          [...messageForeign].map(([root, list]) => ({ root, paths: [...list] }))
        )
      }
    }
    return { paths: [...paths], ranges, byMessage, foreignByMessage }
  }, [liveMessages, currentRoot])

  /** 最后一条真正落盘过改动的回答：改动自动弹出面板时，「本轮」就指它。 */
  const lastChangedMessageId = useMemo(() => {
    for (let index = liveMessages.length - 1; index >= 0; index -= 1) {
      const message = liveMessages[index]
      if ((message.fileChanges ?? []).some((change) => change.status === 'applied')) {
        return message.id
      }
    }
    return null
  }, [liveMessages])

  /**
   * 版本 id → 产生它的那条回答。
   * 只认当前项目的改动：关联项目的改动记在它自己的仓库里，不会出现在这个版本列表。
   */
  const versionRound = useMemo(() => {
    const ownRoot = currentRoot ? currentRoot.replace(/[\\/]+$/, '') : null
    const map = new Map<string, string>()
    for (const message of liveMessages) {
      for (const change of message.fileChanges ?? []) {
        if (change.status !== 'applied' || !change.versionId) {
          continue
        }
        if (
          ownRoot &&
          change.projectRoot &&
          change.projectRoot.replace(/[\\/]+$/, '') !== ownRoot
        ) {
          continue
        }
        map.set(change.versionId, message.id)
      }
    }
    return map
  }, [liveMessages, currentRoot])

  /** 点版本卡片上的「项目信息」时找出对应的那一轮，好顺带提示关联项目也有改动。 */
  const roundIdOfVersion = useCallback(
    (versionId: string): string | null => {
      const exact = versionRound.get(versionId)
      if (exact) {
        return exact
      }
      // 归档里的旧记录可能存的是短 id，两个方向都比一下。
      for (const [id, messageId] of versionRound) {
        if (id.startsWith(versionId) || versionId.startsWith(id)) {
          return messageId
        }
      }
      return null
    },
    [versionRound]
  )

  /** 当前视角对应的那一轮；没定位到（null）才回落到会话累计。 */
  const activeRound = activeRoundId ? (fileChangeDigest.byMessage.get(activeRoundId) ?? null) : null

  /** 文件一被改动就把项目信息直接拉到眼前；同一批改动只触发一次。 */
  const changedSignature = useMemo(() => {
    const own = [...fileChangeDigest.paths].sort().join('|')
    // 只改了关联项目时当前项目没有路径，靠关联项目的根目录也要能触发面板。
    const foreign = [...fileChangeDigest.foreignByMessage.keys()].sort().join(',')
    return own || foreign ? `${own}::${foreign}` : ''
  }, [fileChangeDigest])
  useEffect(() => {
    if (!changedSignature) {
      return
    }
    // 文件改动只更新标记，不主动弹面板：是否查看由用户点「查看所有修改」决定。
    setActiveRoundId(lastChangedMessageId)
    setProjectInfoView('changes')
    setForeignNotice(
      lastChangedMessageId
        ? (fileChangeDigest.foreignByMessage.get(lastChangedMessageId) ?? null)
        : null
    )
  }, [changedSignature, lastChangedMessageId, fileChangeDigest])

  // 切到别的会话、或原来定位的那条回答已不在列表里：轮次拉回最近一次改动。
  // 只看真实会话消息：点开归档预览不算切会话，轮次保持不变。
  useEffect(() => {
    if (activeRoundId && liveMessages.some((message) => message.id === activeRoundId)) {
      return
    }
    if (lastChangedMessageId) {
      setActiveRoundId(lastChangedMessageId)
    }
  }, [activeRoundId, liveMessages, lastChangedMessageId])

  const streaming = Boolean(viewedRun) && !preview
  /** 本项目的其它进行中问答（当前没在看）：顶部给一个「返回」入口。 */
  const parkedRuns = Object.values(runs).filter(
    (run) => run.projectRoot === currentRoot && run.sessionId !== baseSessionId
  )
  /** 当前缓冲的历史 token：5K 自动新建由主进程做；这里只用于 200K 的输入框提示。 */
  const historyTokens = useMemo(() => {
    const current = sessions.find((item) => item.id === sessionId)
    return current ? estimateHistoryTokens(current.messages) : 0
  }, [sessions, sessionId])

  /** 所有进行中 / 未读的问答：按项目聚合，用于侧栏转圈和项目名提醒。 */
  const runStates = useMemo(
    () => Object.values(runs),
    [runs]
  )
  const projectAlerts = useMemo(() => {    const map: Record<string, { running: number; confirm: number; done: number; error: number }> = {}
    const ensure = (root: string | null) => {
      const key = root ?? ''
      map[key] ??= { running: 0, confirm: 0, done: 0, error: 0 }
      return map[key]
    }
    for (const run of runStates) {
      const alert = ensure(run.projectRoot)
      if (run.awaiting) {
        alert.confirm += 1
      } else {
        alert.running += 1
      }
    }
    for (const notice of Object.values(notices)) {
      ensure(notice.projectRoot)[notice.kind] += 1
    }
    return map
  }, [runStates, notices])

  /** 侧栏里要转圈的缓冲：只算当前项目的（列表本来就只列当前项目）。 */
  const runningSessionIds = useMemo(() => {
    const ids = new Set<string>()
    for (const run of Object.values(runs)) {
      if (run.projectRoot === currentRoot && run.sessionId && !run.awaiting) {
        ids.add(run.sessionId)
      }
    }
    return ids
  }, [runs, currentRoot])

  /** 正在等用户确认（审批 / 反问）的缓冲：图标优先于转圈。 */
  const awaitingSessionIds = useMemo(() => {
    const ids = new Set<string>()
    for (const run of Object.values(runs)) {
      if (run.projectRoot === currentRoot && run.sessionId && run.awaiting) {
        ids.add(run.sessionId)
      }
    }
    return ids
  }, [runs, currentRoot])

  const runsRef = useRef<Record<string, RunState>>({})
  /** 当前视图（项目根 + 缓冲）：事件回来时判断「用户是否正在看这一轮」。 */
  const viewRef = useRef<{ root: string | null; sessionId: string | null }>({
    root: null,
    sessionId: null
  })
  /** 每轮辅助记录按 runId 暂存，路由切换缓冲后也能接上同一个 run。 */
  const auxRef = useRef<Record<string, AuxTurn>>({})
  // 用户最近一次「显式点选」的缓冲（点会话列表 / 点新建），发给主进程用于加权
  const anchorRef = useRef<{ sessionId: string | null; at: number } | null>(null)
  const settingsRef = useRef<AppSettings | null>(null)
  const projectRef = useRef<ProjectInfo | null>(project)
  const workspacesRef = useRef<Record<string, ProjectWorkspace>>({})
  const projectMenuRef = useRef<HTMLDivElement | null>(null)
  const sessionRootRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  useEffect(() => {
    projectRef.current = project
  }, [project])

  useEffect(() => {
    workspacesRef.current = workspaces
  }, [workspaces])

  useEffect(() => {
    runsRef.current = runs
  }, [runs])

  useEffect(() => {
    viewRef.current = { root: currentRoot, sessionId }
    // 切到一条正在跑的缓冲时，把后台累积的实时消息一次性同步给界面
    const live = Object.values(runsRef.current).some(
      (run) => run.projectRoot === currentRoot && run.sessionId === sessionId
    )
    if (live) {
      setRuns({ ...runsRef.current })
    }
  }, [currentRoot, sessionId])

  useEffect(() => {
    editorOpenRef.current = editorOpen
    try {
      window.localStorage.setItem('deep9999.editor.open', editorOpen ? '1' : '0')
    } catch {
      // 本地存储不可用时只影响记忆，不影响当前布局
    }
  }, [editorOpen])

  /** 没有任何内容时右侧子窗口保持关闭：启动时恢复的「打开」状态不该露出空白欢迎页。 */
  useEffect(() => {
    if (!hasEditorContent && editorOpen) {
      setEditorOpen(false)
    }
  }, [editorOpen, hasEditorContent])

  const updateWorkspace = useCallback(
    (root: string | null, updater: (current: ProjectWorkspace) => ProjectWorkspace): void => {
      const key = root ?? ''
      setWorkspaces((prev) => ({
        ...prev,
        [key]: updater(prev[key] ?? createProjectWorkspace())
      }))
    },
    []
  )

  /** 代码窗口是子窗口：任何内容（文件 / 差异 / 文件信息）出现时自动展开。 */
  const openEditorPane = useCallback((): void => {
    setEditorOpen(true)
  }, [])

  const showDiff = useCallback((request: DiffRequest | null): void => {
    setDiff(request)
    if (request) {
      setEditorOpen(true)
      setPaneTab('diff')
    }
  }, [])

  const showFileInfo = useCallback(
    (info: { stat: FileStat } | null): void => {
      setFileInfo(info)
      if (info) {
        setEditorOpen(true)
        setPaneTab('file-info')
      }
    },
    []
  )

  /** 关闭差异 / 文件信息面板：回到上一个文件，不收起子窗口（项目信息常驻）。 */
  const dismissSubPane = useCallback((): void => {
    setDiff(null)
    setFileInfo(null)
    const root = projectRef.current?.root
    const list = root ? workspacesRef.current[root]?.tabs ?? [] : []
    if (list.length > 0) {
      setPaneTab('file')
      return
    }
    // 没有文件可回就收起子窗口；面板只在用户主动查看时出现。
    setEditorOpen(false)
  }, [])

  const updateChat = useCallback(
    (updater: (current: Pick<ProjectWorkspace, 'sessionId' | 'messages'>) => Pick<ProjectWorkspace, 'sessionId' | 'messages'>): void => {
      const root = projectRef.current?.root
      if (root) {
        updateWorkspace(root, (current) => ({ ...current, ...updater(current) }))
      } else {
        setStandaloneChat(updater)
      }
    },
    [updateWorkspace]
  )

  const setSessionId = useCallback(
    (next: string | null | ((previous: string | null) => string | null)): void => {
      updateChat((current) => ({
        ...current,
        sessionId: typeof next === 'function' ? next(current.sessionId) : next
      }))
    },
    [updateChat]
  )

  const setMessages = useCallback(
    (next: ChatItem[] | ((previous: ChatItem[]) => ChatItem[])): void => {
      updateChat((current) => ({
        ...current,
        messages: typeof next === 'function' ? next(current.messages) : next
      }))
    },
    [updateChat]
  )

  /** 启动/切换项目只取头 20 条轻量元数据，不读任何文件内容。 */
  const refreshVersions = useCallback(async (rootOverride?: string | null): Promise<void> => {
    const root = rootOverride === undefined ? projectRef.current?.root : rootOverride
    if (!root) {
      setVersions([])
      setVersionTotal(0)
      return
    }
    try {
      const page = await window.api.version.list(root, 20, 0)
      setVersions(page.versions)
      setVersionTotal(page.total)
    } catch {
      setVersions([])
      setVersionTotal(0)
    }
  }, [])

  /** 列表底部按钮：每次追加 50 条。 */
  const loadMoreVersions = useCallback(async (): Promise<void> => {
    const root = projectRef.current?.root
    if (!root || versionLoadingMore || versions.length >= versionTotal) {
      return
    }
    setVersionLoadingMore(true)
    try {
      const page = await window.api.version.list(root, 50, versions.length)
      setVersions((previous) => [...previous, ...page.versions])
      setVersionTotal(page.total)
    } catch {
      // 加载失败时保留已有列表，用户可再次点击
    } finally {
      setVersionLoadingMore(false)
    }
  }, [versionLoadingMore, versions.length, versionTotal])

  /** 项目信息里定位到旧版本时，自动翻页直到它出现（或已无更多）。 */
  useEffect(() => {
    if (!versionFocus || versionLoadingMore || versions.length >= versionTotal) {
      return
    }
    const found = versions.some(
      (item) =>
        item.id === versionFocus.id ||
        item.id.startsWith(versionFocus.id) ||
        (versionFocus.id.length >= 6 && versionFocus.id.startsWith(item.id))
    )
    if (!found) {
      void loadMoreVersions()
    }
  }, [versionFocus, versions, versionTotal, versionLoadingMore, loadMoreVersions])

  /** 展开版本卡片时才读该版本的文件前后内容。 */
  const loadFullVersion = useCallback(async (id: string): Promise<FileVersion | null> => {
    try {
      return await window.api.version.get(id)
    } catch {
      return null
    }
  }, [])

  const applyProjectState = useCallback((state: ProjectState): void => {
    setProjects(state.projects)
    setProject(state.activeProject)
    setAssociations(state.associations ?? [])
    // 换了项目，上一轮的关联项目提示不再适用。
    setForeignNotice(null)
    setSettings((current) => current ? {
      ...current,
      recentProject: state.activeProject?.root ?? null,
      openedProjects: state.projects.map((item) => item.root)
    } : current)
    projectRef.current = state.activeProject
    void refreshVersions(state.activeProject?.root ?? null)
    setWorkspaces((prev) => {
      const next = { ...prev }
      for (const item of state.projects) {
        next[item.root] ??= createProjectWorkspace()
      }
      for (const root of Object.keys(next)) {
        if (root && !state.projects.some((item) => item.root === root)) {
          delete next[root]
        }
      }
      return next
    })
  }, [refreshVersions])

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info'): void => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, text, tone }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 3200)
  }, [])

  // 图片预览浮层：Esc 关闭，和点遮罩 / 关闭按钮一致
  useEffect(() => {
    if (!contactPreview) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setContactPreview(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [contactPreview])

  /**
   * 打开「联系我们」：每次打开都重新拉整段会话。
   * 消息只存服务端（不落本地），所以这里拿到的一定是客服最新回复。
   */
  const openContact = useCallback(async (): Promise<void> => {
    setContactOpen(true)
    setContactError('')
    setContactLoading(true)
    try {
      const thread = await window.api.contact.thread()
      setContactMessages(thread.items)
      setContactRemaining(thread.quota.remaining)
      // 拉取时服务端已把客服回复标成已读，红点跟着清零
      setContactUnread(0)
    } catch (error) {
      setContactError(error instanceof Error ? error.message : String(error))
    } finally {
      setContactLoading(false)
    }
  }, [])

  /**
   * 把选择的文件 / 粘贴的截图读成 base64 放进待发送列表。
   * 校验在前端先做一遍，用户能立刻看到哪张不符合；主进程还会再校验一次。
   */
  const appendContactImages = async (files: File[]): Promise<void> => {
    const remaining = CONTACT_MAX_IMAGES - contactImages.length
    if (remaining <= 0) {
      setContactError(tfr(`每条消息最多 ${CONTACT_MAX_IMAGES} 张图片`))
      return
    }
    const accepted: File[] = []
    for (const file of files) {
      if (!CONTACT_IMAGE_MIMES.includes(file.type)) {
        setContactError(tr('仅支持 PNG / JPG / WebP / GIF 图片'))
        continue
      }
      if (file.size > CONTACT_MAX_IMAGE_BYTES) {
        setContactError(tr('单张图片不能超过 5MB'))
        continue
      }
      accepted.push(file)
    }
    if (!accepted.length) {
      return
    }
    if (accepted.length > remaining) {
      setContactError(tfr(`每条消息最多 ${CONTACT_MAX_IMAGES} 张图片`))
    }
    const drafts = await Promise.all(
      accepted.slice(0, remaining).map(
        (file) =>
          new Promise<ContactImageDraft | null>((resolve) => {
            const reader = new FileReader()
            reader.onload = () => {
              const result = typeof reader.result === 'string' ? reader.result : ''
              const comma = result.indexOf(',')
              if (comma < 0) {
                resolve(null)
                return
              }
              resolve({
                id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
                name: file.name || 'image',
                mime: file.type,
                base64: result.slice(comma + 1),
                preview: result
              })
            }
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(file)
          })
      )
    )
    const valid = drafts.filter((item): item is ContactImageDraft => item !== null)
    if (valid.length) {
      setContactImages((prev) => [...prev, ...valid].slice(0, CONTACT_MAX_IMAGES))
    }
  }

  const sendContactMessage = async (): Promise<void> => {
    const content = contactMessage.trim()
    const hasImages = contactImages.length > 0
    if ((!content && !hasImages) || contactSending) {
      if (!content && !hasImages) setContactError(tr('留言内容不能为空'))
      return
    }
    setContactSending(true)
    setContactError('')
    try {
      // 先把截图逐张传上去换文件名，再随消息一起发送；任何一张失败都不发消息
      const uploaded: string[] = []
      for (const image of contactImages) {
        const result = await window.api.contact.uploadImage(image.name, image.mime, image.base64)
        uploaded.push(result.fileName)
      }
      const result = await window.api.contact.send(content, contactCategory, uploaded)
      setContactMessage('')
      setContactImages([])
      setContactRemaining(result.remaining)
      // 服务端把刚写入的那条一起回传，直接追加气泡，不用再拉一次整段会话
      const created = result.message
      if (created) {
        setContactMessages((prev) => [...prev, created])
      }
      toast(tfr(`消息已发送，今天还可发送 ${result.remaining} 条`), 'success')
    } catch (error) {
      setContactError(error instanceof Error ? error.message : String(error))
    } finally {
      setContactSending(false)
    }
  }

  const refreshSessions = useCallback(async (rootOverride?: string | null): Promise<void> => {
    const root = rootOverride === undefined ? projectRef.current?.root ?? null : rootOverride
    sessionRootRef.current = root
    try {
      const list = await window.api.sessions.list(root)
      // 丢弃过期结果：切换项目后旧项目的缓冲请求可能后返回
      if (sessionRootRef.current === root) {
        setSessions(list)
      }
    } catch {
      // 忽略：会话列表刷新失败不阻塞主流程
    }
  }, [])

  const restoreRef = useRef<Set<string>>(new Set())

  /** 切到某个项目时恢复「该项目上次停留的缓冲」；没有记录则回退到该项目最近更新的缓冲。 */
  const restoreProjectChat = useCallback(
    async (root: string): Promise<void> => {
      if (restoreRef.current.has(root)) {
        return
      }
      const current = workspacesRef.current[root]
      if (current?.loaded || current?.sessionId || current?.messages.length) {
        return
      }
      /**
       * 该项目还有问答在跑：直接把视图接到那一轮上，
       * 不要用磁盘上的旧缓冲盖掉正在生成的输出。
       */
      const live = Object.values(runsRef.current).find((run) => run.projectRoot === root)
      if (live) {
        updateWorkspace(root, (item) => ({
          ...item,
          loaded: true,
          sessionId: live.sessionId
        }))
        return
      }
      restoreRef.current.add(root)
      try {
        const remembered = settingsRef.current?.lastSessions?.[root]
        let target: Session | null = null
        if (remembered) {
          const found = await window.api.sessions.get(remembered)
          if (found && (found.projectRoot ?? null) === root) {
            target = found
          }
        } else if (remembered === undefined) {
          // 旧版本没有按项目记录过，退化成「该项目最近更新的缓冲」，升级后也不会突然空屏
          const list = await window.api.sessions.list(root)
          target = list[0] ?? null
        }
        const latest = workspacesRef.current[root]
        if (latest?.sessionId || latest?.messages.length) {
          // 恢复期间用户已经开始新对话，只标记已加载，不覆盖当前内容
          updateWorkspace(root, (item) => ({ ...item, loaded: true }))
          return
        }
        const restored = target ? target.messages.map(restoreMessage) : []
        updateWorkspace(root, (item) => ({
          ...item,
          loaded: true,
          sessionId: target?.id ?? null,
          messages: restored
        }))
      } catch {
        updateWorkspace(root, (item) => ({ ...item, loaded: true }))
      } finally {
        restoreRef.current.delete(root)
      }
    },
    [updateWorkspace]
  )

  // 切换项目后：刷新该项目的缓冲列表，并自动调取该项目上次停留的缓冲
  useEffect(() => {
    const root = project?.root ?? null
    void refreshSessions(root)
    if (root) {
      void restoreProjectChat(root)
    }
  }, [project?.root, refreshSessions, restoreProjectChat])

  const handleTreeError = useCallback(
    (message: string): void => toast(message, 'error'),
    [toast]
  )

  const reloadTab = useCallback(
    async (root: string, path: string): Promise<void> => {
      const target = workspacesRef.current[root]?.tabs.find((tab) => tab.path === path)
      if (!target || target.content !== target.savedContent) {
        return
      }
      try {
        const file = await window.api.project.readFile(path, root)
        updateWorkspace(root, (current) => ({
          ...current,
          tabs: current.tabs.map((tab) =>
            tab.path === path
              ? {
                  ...tab,
                  content: file.content,
                  savedContent: file.content,
                  language: file.language
                }
              : tab
          )
        }))
      } catch {
        // 文件可能已被删除
      }
    },
    [updateWorkspace]
  )

  useEffect(() => {
    void (async () => {
      try {
        const [loadedSettings, loadedProjects, loadedUiPlugins] = await Promise.all([
          window.api.settings.get(),
          window.api.project.get(),
          window.api.uiPlugins.list()
        ])
        setSettings(loadedSettings)
        setUiPlugins(loadedUiPlugins)
        applyProjectState(loadedProjects)
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      } finally {
        setReady(true)
      }
    })()
  }, [applyProjectState, toast])

  useEffect(() => window.api.settings.onChanged(setSettings), [])
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'deep9999.uiPlugins.dismissedPanels',
        JSON.stringify(dismissedPanelPlugins)
      )
    } catch {
      // 本地存储不可用时只在本次运行生效。
    }
  }, [dismissedPanelPlugins])
  useEffect(
    () =>
      window.api.uiPlugins.onChanged((plugins) => {
        setUiPlugins(plugins)
        // 只丢弃已卸载的插件；用户主动关闭的面板要在插件列表刷新后保持关闭。
        const available = new Set(plugins.map((plugin) => plugin.id))
        setDismissedPanelPlugins((current) => current.filter((id) => available.has(id)))
      }),
    []
  )

  // 系统默认插件的面板就绪后接管「变更信息」：内置面板让位，只留插件这一份。
  // 用户主动关掉的面板保持关闭；只有文件视图里没有任何文件时才回到面板，不停在空白欢迎页。
  useEffect(() => {
    if (!ready || !systemPanelPlugin || dismissedPanelPlugins.includes(systemPanelPlugin.id)) {
      return
    }
    if (paneTab === 'project-info' || (paneTab === 'file' && tabs.length === 0)) {
      setPaneTab(`plugin:${systemPanelPlugin.id}`)
    }
  }, [ready, systemPanelPlugin, paneTab, tabs.length, dismissedPanelPlugins])

  // 禁用、卸载或清单损坏时回退默认聊天，不让失效 iframe 留在主区域。
  useEffect(() => {
    if (ready && activeChatPluginId && !activeChatPlugin) {
      selectChatPlugin(null)
    }
  }, [activeChatPlugin, activeChatPluginId, ready, selectChatPlugin])

  // 无项目时插件窗口也可单独使用；失效插件标签切回仍可用的面板。
  useEffect(() => {
    if (!ready) {
      return
    }
    const isPluginTab = paneTab.startsWith('plugin:')
    if (isPluginTab && activePanePlugin) {
      return
    }
    if (!project && visiblePanelPlugins[0]) {
      setPaneTab(`plugin:${visiblePanelPlugins[0].id}`)
    } else if (
      isPluginTab &&
      systemPanelPlugin &&
      !dismissedPanelPlugins.includes(systemPanelPlugin.id)
    ) {
      openInfoPane()
    } else if (isPluginTab) {
      // 面板插件不可用（切换语言后系统面板退出）时回到「变更信息」，不留空白。
      openInfoPane()
    }
  }, [
    activePanePlugin,
    dismissedPanelPlugins,
    openInfoPane,
    paneTab,
    project,
    ready,
    systemPanelPlugin,
    visiblePanelPlugins
  ])

  // 收录列表由主进程保存，增删后广播刷新；启动时先拉一次。
  useEffect(() => {
    const load = (): void => {
      void window.api.collections
        .list()
        .then(setCollected)
        .catch(() => setCollected([]))
    }
    load()
    return window.api.collections.onChanged(load)
  }, [])

  // 主题写入 html[data-theme]，CSS 变量据此切换；跟随系统时额外监听系统偏好。
  // 设置画面里的改动还没保存时先用预览值，保存或关闭后回落到已保存值。
  // 设置还没读到时用上次生效的配色，避免首帧先按深色画、读到浅色设置后再闪一下。
  const effectiveTheme =
    appearancePreview.theme ?? settings?.theme ?? cachedTheme() ?? 'light'
  useEffect(() => {
    applyTheme(effectiveTheme)
    return watchSystemTheme(effectiveTheme, () => applyTheme(effectiveTheme))
  }, [effectiveTheme])

  // 语言写入 html[data-lang]；同步调用，保证本次渲染的子组件读到新语言。
  // 放在 return 前而非 effect，是因为 tr() 从模块变量读取，effect 晚于子树渲染。
  applyUiLanguage(appearancePreview.language ?? settings?.language ?? 'zh')

  /**
   * 结束一轮问答：把消息落回对应项目的缓冲，并给出「完成 / 待确认 / 失败」提醒。
   * 用户当时没在看这条缓冲时才留提醒，免得自己刚看完还弹图标。
   */
  const finishRun = useCallback(
    (runId: string, notice?: RunNoticeKind): void => {
      const run = runsRef.current[runId]
      if (!run) {
        return
      }
      const current = viewRef.current
      const viewing = current.root === run.projectRoot && current.sessionId === run.sessionId
      const nextRuns = { ...runsRef.current }
      delete nextRuns[runId]
      runsRef.current = nextRuns
      setRuns(nextRuns)
      delete auxRef.current[runId]
      if (viewing) {
        if (run.projectRoot) {
          updateWorkspace(run.projectRoot, (item) => ({
            ...item,
            loaded: true,
            sessionId: run.sessionId,
            messages: run.messages
          }))
        } else {
          setStandaloneChat({ sessionId: run.sessionId, messages: run.messages })
        }
      }
      if (run.sessionId) {
        const sessionKey = run.sessionId
        setNotices((prev) => {
          const next = { ...prev }
          if (notice && !viewing) {
            next[sessionKey] = { kind: notice, projectRoot: run.projectRoot }
          } else {
            delete next[sessionKey]
          }
          return next
        })
      }
    },
    [updateWorkspace]
  )

  const handleChatEvent = useCallback((event: ChatEvent): void => {
    const runId = event.runId
    const assistantId = `assistant-${runId}`

    /**
     * 更新运行态。只有「用户正看着这一轮」或显式 force 时才推给 React：
     * 多个问答并发时，后台那几轮每来一个 token 都重渲染整个界面没有意义，
     * 消息本身一直写在 ref 里，切回来时一次性同步。
     */
    const patchRun = (updater: (run: RunState) => RunState, force = false): void => {
      const current = runsRef.current[runId]
      if (!current) {
        return
      }
      const next = { ...runsRef.current, [runId]: updater(current) }
      runsRef.current = next
      const viewing =
        viewRef.current.root === current.projectRoot &&
        viewRef.current.sessionId === current.sessionId
      if (force || viewing) {
        setRuns(next)
      }
    }

    const update = (updater: (item: ChatItem) => ChatItem): void => {
      patchRun((run) => ({
        ...run,
        messages: run.messages.map((item) => (item.id === assistantId ? updater(item) : item))
      }))
    }

    const updateAux = (updater: (current: AuxTurn) => AuxTurn): void => {
      const current = auxRef.current[runId] ?? { steps: [] }
      const next = updater(current)
      auxRef.current = { ...auxRef.current, [runId]: next }
      update((item) => ({ ...item, aux: next }))
    }

    const run = runsRef.current[runId]
    if (!run) {
      return
    }
    /** 后台项目结束一轮时不要去刷新当前项目的列表，切回去时会自己刷。 */
    const refreshIfCurrent = (root: string | null): void => {
      if (root === (projectRef.current?.root ?? null)) {
        void refreshSessions()
      }
    }
    const viewing = viewRef.current.root === run.projectRoot && viewRef.current.sessionId === run.sessionId

    if (event.type === 'started') {
      // 这一轮可能刚打开项目：run 的 projectRoot 还是发送时的 null。
      // 不跟着改，后续每个流式事件都会因「不在当前视图」被丢掉，界面看起来像卡死。
      const startedRoot = event.projectRoot ?? null
      const currentRun = runsRef.current[runId] ?? run
      if (startedRoot !== currentRun.projectRoot) {
        const next = { ...runsRef.current, [runId]: { ...currentRun, projectRoot: startedRoot } }
        runsRef.current = next
        setRuns(next)
        void window.api.sessions.setActive(startedRoot, event.sessionId)
        refreshIfCurrent(startedRoot)
      }
      /**
       * 用户没用 /persona 指定角色时，起始角色名只是默认兜底（第一个启用角色），
       * 真正角色要等「用户行为判断」的 aux_step.answerRoleName 才有。
       * 这里先用上一轮的真实角色占位，避免思考期间先显示「普通回答」、结束才翻成「编程高手」。
       */
      const previousRoleName = [...run.messages]
        .reverse()
        .find((item) => item.id !== assistantId && item.roleName)?.roleName
      const placeholder = event.roleProvisional && previousRoleName ? previousRoleName : event.roleName
      if (placeholder) {
        update((item) => ({ ...item, roleName: placeholder }))
      }
      const current = settingsRef.current
      const preparation =
        current && !isAuxiliaryFunctionDisabled(current, 'projectAnalyzer')
          ? getFunctionProfile(current, 'projectAnalyzer')
          : undefined
      update((item) => ({
        ...item,
        meta: current ? chatModelMeta(current, event.model) : `主 AI · ${event.model}`,
        stages: item.stages.length > 0 ? item.stages : initialStages(preparation?.model)
      }))
      return
    }
    if (event.type === 'stage') {
      update((item) => ({
        ...item,
        stages: updateStage(item.stages, {
          stage: event.stage,
          status: event.status,
          model: event.model,
          detail: event.detail
        })
      }))
      return
    }

    switch (event.type) {
      case 'buffer_decision':
        updateAux((current) => ({
          ...current,
          steps: upsertAuxStep(current.steps, {
            id: 'routing',
            kind: 'routing',
            label: '缓冲路由',
            detail: event.message,
            status: 'running'
          })
        }))
        break
      case 'aux_step':
        updateAux((current) => ({
          ...current,
          steps: upsertAuxStep(current.steps, event.step)
        }))
        if (event.step.answerRoleName) {
          update((item) => ({ ...item, roleName: event.step.answerRoleName }))
        }
        break
      case 'aux_io':
        updateAux((current) => ({
          ...current,
          ios: [...(current.ios ?? []).filter((io) => io.id !== event.io.id), event.io]
        }))
        break
      case 'aux_summary':
        updateAux((current) => ({
          ...current,
          scanSummary: event.summary,
          ...(event.reportPath ? { scanReportPath: event.reportPath } : {})
        }))
        break
      case 'buffer_selected': {
        // 缓冲切换本身不额外弹提示：落点已经写在「缓冲路由」步骤的 detail 里
        // （沿用 / 改选 / 新建 + 目标缓冲标题），这里只切换会话视图。
        const mergedAux: AuxTurn = auxRef.current[runId] ?? { steps: [] }
        auxRef.current = { ...auxRef.current, [runId]: mergedAux }
        const assistant = run.messages.find((item) => item.id === assistantId)
        const nextAssistant: ChatItem = assistant
          ? {
              ...assistant,
              content: '',
              reasoning: '',
              tools: [],
              aux: mergedAux,
              notices: [],
              streaming: true
            }
          : {
              id: assistantId,
              role: 'assistant',
              content: '',
              reasoning: '',
              tools: [],
              stages: [],
              aux: mergedAux,
              notices: [],
              streaming: true,
              createdAt: Date.now()
            }
        const nextMessages = [...event.messages.map(restoreMessage), nextAssistant]
        patchRun((current) => ({ ...current, sessionId: event.sessionId, messages: nextMessages }))
        // 只有用户正守在这条缓冲上时才跟着切；后台跑的问答不抢当前视图。
        if (viewing) {
          if (run.projectRoot) {
            updateWorkspace(run.projectRoot, (current) => ({
              ...current,
              loaded: true,
              sessionId: event.sessionId
            }))
          } else {
            setStandaloneChat((current) => ({ ...current, sessionId: event.sessionId }))
          }
        }
        // 路由自动新建/切换了缓冲，同步记到对应项目上
        void window.api.sessions.setActive(run.projectRoot, event.sessionId)
        refreshIfCurrent(run.projectRoot)
        break
      }
      case 'reasoning_delta':
        update((item) => ({ ...item, reasoning: item.reasoning + event.text }))
        break
      case 'content_delta':
        update((item) => ({ ...item, content: item.content + event.text }))
        break
      case 'tool_started':
        if (event.source === 'aux') {
          break
        }
        update((item) => ({
          ...item,
          tools: [
            ...item.tools,
            {
              callId: event.callId,
              name: event.name,
              args: event.arguments,
              done: false,
              status: 'running'
            }
          ]
        }))
        break
      case 'tool_progress':
        update((item) => ({
          ...item,
          tools: item.tools.map((tool) =>
            tool.callId === event.callId ? { ...tool, progress: event.progress } : tool
          )
        }))
        break
      case 'tool_finished':
        if (event.source === 'aux') {
          break
        }
        update((item) => ({
          ...item,
          tools: item.tools.map((tool) =>
            tool.callId === event.callId
              ? {
                  ...tool,
                  done: true,
                  success: event.success,
                  result: event.result,
                  elapsedMs: event.elapsedMs,
                  status: 'finished'
                }
              : tool
          )
        }))
        break
      case 'notice':
        if (isAuxNotice(event.message)) {
          break
        }
        update((item) => ({
          ...item,
          notices: [...item.notices, { message: event.message, warning: event.warning }]
        }))
        break
      case 'completed':
        update((item) => ({
          ...item,
          content: event.content || item.content,
          reasoning: event.reasoning || item.reasoning,
          roleId: event.roleId ?? item.roleId,
          roleName: event.roleName ?? item.roleName,
          tools: event.tools.map((tool) => ({
            callId: tool.callId,
            name: tool.name,
            args: tool.arguments,
            result: tool.result,
            success: tool.success,
            elapsedMs: tool.elapsedMs,
            done: tool.status !== 'running',
            status: tool.status,
            ...(item.tools.find((entry) => entry.callId === tool.callId)?.progress
              ? { progress: item.tools.find((entry) => entry.callId === tool.callId)?.progress }
              : {})
          })),
          fileChanges: event.fileChanges,
          usage: event.usage,
          cost: event.cost,
          modelCalls: event.modelCalls,
          aux: auxRef.current[runId] ?? item.aux,
          askUser: event.askUser,
          stages: finishStages(item.stages, 'completed'),
          finishReason: event.finishReason,
          streaming: false
        }))
        // 以反问结束时提醒等级更高：用户需要回来点一个选项。
        finishRun(runId, event.askUser ? 'confirm' : 'done')
        refreshIfCurrent(run.projectRoot)
        break
      case 'failed':
        update((item) => ({
          ...item,
          content: event.record?.content || item.content,
          reasoning: event.record?.reasoning || item.reasoning,
          roleId: event.record?.roleId ?? item.roleId,
          roleName: event.record?.roleName ?? item.roleName,
          tools: (event.record ? restoreMessage(event.record, 0).tools : item.tools).map((tool) => {
            const previous = item.tools.find((entry) => entry.callId === tool.callId)?.progress
            return previous ? { ...tool, progress: previous } : tool
          }),
          fileChanges: event.record?.fileChanges ?? item.fileChanges,
          usage: event.record?.usage ?? item.usage,
          cost: event.record?.cost ?? item.cost,
          modelCalls: event.record?.modelCalls ?? item.modelCalls,
          aux: event.record?.aux ?? auxRef.current[runId] ?? item.aux,
          stages: stagesFromRecord(event.record, item.stages, 'failed'),
          finishReason: event.record?.finishReason ?? item.finishReason,
          streaming: false,
          error: event.message
        }))
        finishRun(runId, 'error')
        refreshIfCurrent(run.projectRoot)
        break
      case 'cancelled':
        update((item) => ({
          ...item,
          content: event.record?.content || item.content,
          reasoning: event.record?.reasoning || item.reasoning,
          roleId: event.record?.roleId ?? item.roleId,
          roleName: event.record?.roleName ?? item.roleName,
          tools: (event.record ? restoreMessage(event.record, 0).tools : item.tools).map((tool) => {
            const previous = item.tools.find((entry) => entry.callId === tool.callId)?.progress
            return previous ? { ...tool, progress: previous } : tool
          }),
          fileChanges: event.record?.fileChanges ?? item.fileChanges,
          usage: event.record?.usage ?? item.usage,
          cost: event.record?.cost ?? item.cost,
          modelCalls: event.record?.modelCalls ?? item.modelCalls,
          aux: event.record?.aux ?? auxRef.current[runId] ?? item.aux,
          stages: stagesFromRecord(event.record, item.stages, 'cancelled'),
          finishReason: event.record?.finishReason ?? item.finishReason,
          streaming: false,
          cancelled: true
        }))
        finishRun(runId)
        // 只关掉属于这一轮的确认框，别的问答可能正在等用户点确认。
        setApproval((current) => (current && current.runId === runId ? null : current))
        refreshIfCurrent(run.projectRoot)
        break
      default:
        break
    }
  }, [finishRun, refreshSessions, updateWorkspace])

  /**
   * 打开 / 切换项目后提示可关联的项目：上一个项目 + 前缀相同的同级文件夹，合成一次提醒。
   * 只负责弹窗与三个按钮：问不问由这里决定，关联与否交给用户点选。
   */
  const promptExternalProjects = useCallback(
    async (
      root?: string | null,
      options?: {
        previous?: { root: string; name: string } | null
        currentName?: string
        linked?: string[]
      }
    ): Promise<void> => {
      if (!root) {
        return
      }
      /** 上一个项目「互相关联」那一项的 key：绝对路径不会长成这样，不会和真实候选冲突。 */
      const previousKey = '__previous_project__'
      try {
        const refs = await window.api.project.externalRefs(root)
        const previous = options?.previous ?? null
        const linked = new Set(options?.linked ?? [])
        const linkPrevious = !!previous && previous.root !== root && !linked.has(previous.root)
        const items: ConfirmItem[] = [
          ...(linkPrevious && previous
            ? [
                {
                  key: previousKey,
                  label: `${previous.name}（${tr('与当前项目互相关联')}）`,
                  detail: `${previous.root} · ${tfr(
                    `把「${previous.name}」和「${options?.currentName ?? '当前项目'}」互相设为关联项目`
                  )}`
                }
              ]
            : []),
          ...refs.map((ref) => ({
            key: ref.root,
            label: ref.name,
            detail: `${ref.root} · ${ref.evidence}`
          }))
        ]
        if (items.length === 0) {
          return
        }
        const { choice, selected } = await multiChoiceDialog({
          title: tfr(`发现 ${items.length} 个可关联项目`),
          message: tr('添加关联可以让多个文件夹作为一个项目处理.(勾选要添加的)'),
          items,
          confirmLabel: tr('添加项目关联'),
          cancelLabel: tr('取消'),
          extraLabel: tr('不再提示')
        })
        if (choice === 'extra') {
          await window.api.project.dismissExternalPrompt(root)
          toast(tr('该项目已不再提示'), 'info')
          return
        }
        if (choice !== 'confirm') {
          return
        }
        if (selected.length === 0) {
          toast(tr('未选择任何项目'), 'info')
          return
        }
        // 上一个项目走双向关联，其余前缀相同的文件夹走只读关联；两者都选就依次执行。
        if (linkPrevious && previous && selected.includes(previousKey)) {
          const next = await window.api.project.associate(previous.root, root)
          applyProjectState(next)
        }
        const otherRoots = selected.filter((key) => key !== previousKey)
        if (otherRoots.length > 0) {
          const next = await window.api.project.associateExternal(root, otherRoots)
          applyProjectState(next)
        }
        toast(tfr(`已关联 ${selected.length} 个项目（只读）`), 'success')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [applyProjectState, toast]
  )

  const openProject = useCallback(async (): Promise<void> => {
    const previous = projectRef.current
    try {
      const state = await window.api.project.open()
      if (state) {
        applyProjectState(state)
        setProjectMenuOpen(false)
        const opened = state.activeProject
        toast(`已打开 ${opened?.name ?? '项目'}`, 'success')
        // 上一个项目互相关联 + 前缀相同的同级文件夹，合成同一次提醒，不再连弹两个框。
        await promptExternalProjects(opened?.root, {
          previous: previous && opened && previous.root !== opened.root ? previous : null,
          currentName: opened?.name,
          linked: state.associations.map((item) => item.root)
        })
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [applyProjectState, promptExternalProjects, toast])

  const switchProject = useCallback(async (root: string): Promise<void> => {
    setProjectMenuOpen(false)
    if (root === projectRef.current?.root) {
      return
    }
    try {
      const state = await window.api.project.switchTo(root)
      applyProjectState(state)
      await promptExternalProjects(root)
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [applyProjectState, promptExternalProjects, toast])

  /** 提示条上的关联项目名：关联列表里查不到时回落到目录名。 */
  const foreignNotices = useMemo<ForeignChangeNotice[]>(
    () =>
      (foreignNotice ?? []).map((group) => {
        const associated = associations.find((item) => item.root === group.root)
        const opened = projects.find((item) => item.root === group.root)
        const fallback = group.root.split(/[\\/]/).filter(Boolean).pop() ?? group.root
        return { ...group, name: associated?.name ?? opened?.name ?? fallback }
      }),
    [foreignNotice, associations, projects]
  )

  /**
   * 关闭项目后问是否连本地数据一起删。
   * 三次询问（清单 → 不可恢复 → 是否删版本）都在真删之前问完，最后只下发一次 purgeData，
   * 避免出现「数据已删、版本询问被中断」的半完成状态。
   */
  const offerPurgeProjectData = useCallback(
    async (root: string, name: string): Promise<void> => {
      // 统计与删除都可能要跑上百次 git（主进程已改异步），界面这边先挂个等待框，
      // 让用户看到在做事，而不是以为卡死了。
      const nextPaint = (): Promise<void> =>
        new Promise((resolve) => requestAnimationFrame(() => resolve()))
      let usage: ProjectDataUsage | null = null
      setPurgeBusy('正在统计项目数据…')
      try {
        await nextPaint()
        usage = await window.api.project.dataUsage(root)
      } catch {
        usage = null
      } finally {
        setPurgeBusy(null)
      }
      // 统计出 0 字节（只剩空目录）且没有版本时不必打扰用户；还有版本才继续问。
      if (!usage || !usage.exists || (usage.totalBytes === 0 && usage.versionCount === 0)) {
        return
      }
      const confirmed = await confirmDialog({
        title: '删除项目数据',
        message: [
          `「${name}」在本地还有 ${formatDataSize(usage.totalBytes)} 数据。`,
          '',
          `目录：${usage.dir}`,
          '工程文件不会被删除；版本信息下一步单独询问。'
        ].join('\n'),
        confirmLabel: '删除数据…'
      })
      if (!confirmed) {
        return
      }
      const again = await confirmDialog({
        title: '不可恢复',
        message: '这些数据删除后无法恢复，也无法撤销。\n确认继续？',
        danger: true,
        confirmLabel: '确认删除'
      })
      if (!again) {
        return
      }
      let versions = false
      if (usage.versionCount > 0) {
        versions = await confirmDialog({
          title: '是否删除版本信息',
          message: [
            `该项目有 ${usage.versionCount} 个 AI 版本${usage.versionShared ? '（与其它项目共用同一个仓库分支）' : ''}。`,
            '删除后无法回滚，版本列表里也再也找不到。',
            '',
            '「删除版本」= 一起清掉；「保留版本」= 只删上面的数据。'
          ].join('\n'),
          danger: true,
          confirmLabel: '删除版本',
          cancelLabel: '保留版本'
        })
      }
      setPurgeBusy(versions ? '正在删除项目数据与版本信息…' : '正在删除项目数据…')
      try {
        await nextPaint()
        const result = await window.api.project.purgeData(root, versions)
        toast(
          `已删除 ${formatDataSize(result.removedBytes)} 项目数据${result.versionsRemoved ? '（含版本）' : ''}`,
          'success'
        )
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      } finally {
        setPurgeBusy(null)
      }
    },
    [toast]
  )

  const closeProject = useCallback(async (root: string): Promise<void> => {
    const target = projects.find((item) => item.root === root)
    const targetWorkspace = workspacesRef.current[root]
    if (targetWorkspace?.tabs.some((tab) => tab.content !== tab.savedContent)) {
      const confirmed = await confirmDialog({
        title: tr('关闭项目'),
        message: `「${target?.name ?? '项目'}」有未保存的修改，确定关闭吗？`,
        danger: true
      })
      if (!confirmed) {
        return
      }
    }
    if (Object.values(runsRef.current).some((run) => run.projectRoot === root)) {
      toast(tr('该项目的问答还在进行，完成后再关闭'), 'info')
      return
    }
    try {
      const state = await window.api.project.close(root)
      applyProjectState(state)
      // 项目关掉了，它名下的未读提醒也该一起收走
      setNotices((prev) => {
        const next = { ...prev }
        for (const [sessionKey, notice] of Object.entries(next)) {
          if (notice.projectRoot === root) {
            delete next[sessionKey]
          }
        }
        return next
      })
      setProjectMenuOpen(false)
      toast(`已关闭 ${target?.name ?? '项目'}`, 'success')
      // 关掉之后才问要不要删本地数据：清单里的字节数在项目还开着时也能算，但删除本身要先关。
      await offerPurgeProjectData(root, target?.name ?? '项目')
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [applyProjectState, offerPurgeProjectData, projects, toast])

  /** 项目下拉框里的快速关联：一键把列表中的项目挂到当前项目下（只读）。 */
  const quickAssociate = useCallback(
    async (root: string, name: string): Promise<void> => {
      const current = projectRef.current
      if (!current || root === current.root) {
        return
      }
      try {
        const state = await window.api.project.associate(current.root, root)
        applyProjectState(state)
        toast(tfr(`已快速关联「${name}」（只读，可在项目设置里改为可写）`), 'success')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [applyProjectState, toast]
  )

  /** 已打开、但还没关联到当前项目的其它项目：项目下拉菜单里的提示条就靠它。 */
  const unassociatedProjects = useMemo<ProjectInfo[]>(
    () =>
      project
        ? projects.filter(
            (item) =>
              item.root !== project.root && !associations.some((assoc) => assoc.root === item.root)
          )
        : [],
    [projects, project, associations]
  )

  /** 提示条上的「全部关联」：把提示里那几个项目一次性挂到当前项目下（只读）。 */
  const associateAllOpened = useCallback(async (): Promise<void> => {
    const current = projectRef.current
    if (!current || unassociatedProjects.length === 0) {
      return
    }
    try {
      let state: ProjectState | null = null
      for (const item of unassociatedProjects) {
        // 逐个关联：主进程一次只处理一个，最后用最后一份状态刷界面，避免多次重渲染。
        state = await window.api.project.associate(current.root, item.root)
      }
      if (state) {
        applyProjectState(state)
      }
      toast(
        tfr(`已关联 ${unassociatedProjects.length} 个项目（只读，可在项目设置里改为可写）`),
        'success'
      )
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [applyProjectState, toast, unassociatedProjects])

  /** 选项里的「设为可写并继续」：直接把只读关联项目改成可写，不自动发送。 */
  const enableAssociationWrite = useCallback(
    async (target: AskWriteTarget): Promise<void> => {
      try {
        const state = await window.api.project.setAssociationWritable(
          target.projectRoot,
          target.targetRoot,
          true
        )
        applyProjectState(state)
        toast(tfr(`已把关联项目「${target.label}」设为可写`), 'success')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [applyProjectState, toast]
  )

  // 顶栏按钮只读查看；重新生成文件清单请在弹窗里点「重新更新」。
  // reveal=false 只刷新清单、不弹面板（切项目预读用）。
  const viewProjectInfo = useCallback(async (reveal = true): Promise<void> => {
    const root = projectRef.current?.root
    if (!root || workspacesRef.current[root]?.updatingInfo) {
      return
    }
    updateWorkspace(root, (current) => ({ ...current, updatingInfo: true }))
    try {
      const result = await window.api.project.readInfo(root)
      if (reveal) {
        setProjectInfoClosed(false)
        setEditorOpen(true)
        openInfoPane()
      }
      updateWorkspace(root, (current) => ({ ...current, projectInfoResult: result }))
      if (!result.fileCount) {
        toast(tr('变更信息尚未生成，可在右侧面板中点击「重新更新」。'), 'info')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      updateWorkspace(root, (current) => ({ ...current, updatingInfo: false }))
    }
  }, [openInfoPane, toast, updateWorkspace])

  /** 聊天里的文件修改行 / 左侧版本记录 → 右侧项目信息定位。 */
  const focusProjectInfo = useCallback(
    (target: { path?: string; paths?: string[]; changeId?: string; versionId?: string }): void => {
      setProjectInfoClosed(false)
      setEditorOpen(true)
      openInfoPane()
      // 定位请求都是为了看某次修改，直接切到「文件修改」视角。
      setProjectInfoView('changes')
      setInfoFocus({ ...target, token: Date.now() })
    },
    [openInfoPane]
  )

  /** 项目信息里的「版本定位」→ 左侧版本导航滚到那个版本。 */
  const locateVersion = useCallback(
    (versionId: string): void => {
      setSidebarTab('versions')
      setVersionFocus({ id: versionId, token: Date.now() })
      // 归档里的旧记录可能指向还没拉进内存的版本：缺了就重新拉一次列表，否则永远滚不到。
      const known = versions.some(
        (version) =>
          version.id === versionId ||
          version.id.startsWith(versionId) ||
          (versionId.length >= 6 && versionId.startsWith(version.id))
      )
      if (!known) {
        void refreshVersions()
      }
    },
    [refreshVersions, versions]
  )

  /** 每个项目只自动读一次清单：失败时不因状态回落而反复重试。 */
  const infoAutoReadRef = useRef<string | null>(null)

  /** 每个项目只读一次清单（只读，不重建）；是否展开面板由用户点「查看变更信息」决定。 */
  useEffect(() => {
    const root = project?.root
    if (!root || infoAutoReadRef.current === root) {
      return
    }
    infoAutoReadRef.current = root
    if (!workspace.updatingInfo && !workspace.projectInfoResult) {
      void viewProjectInfo(false)
    }
  }, [project, viewProjectInfo, workspace.projectInfoResult, workspace.updatingInfo])

  const newChat = useCallback((): void => {
    // 明确点了「新建」：这就是「我要一份新缓冲」的信号，别再去复用历史
    anchorRef.current = { sessionId: null, at: Date.now() }
    setLogPreview(null)
    updateChat((current) => ({
      ...current,
      sessionId: null,
      messages: []
    }))
    const root = projectRef.current?.root ?? null
    if (root) {
      updateWorkspace(root, (current) => ({ ...current, loaded: true }))
    }
    // 空白缓冲也算「当前停留的缓冲」，否则切项目回来会被自动恢复成旧的会话
    void window.api.sessions.setActive(root, null)
  }, [updateChat, updateWorkspace])

  /** 需要用户确认：把该轮标记为「等确认」，人不在这个项目时也要能看见提醒。 */
  const handleApproval = useCallback((request: ApprovalRequest): void => {
    setApproval(request)
    const run = runsRef.current[request.runId]
    if (!run) {
      return
    }
    const next = { ...runsRef.current, [run.runId]: { ...run, awaiting: true } }
    runsRef.current = next
    setRuns(next)
    const viewing =
      viewRef.current.root === run.projectRoot && viewRef.current.sessionId === run.sessionId
    if (!viewing && run.sessionId) {
      const sessionKey = run.sessionId
      setNotices((prev) => ({
        ...prev,
        [sessionKey]: { kind: 'confirm', projectRoot: run.projectRoot }
      }))
    }
  }, [])

  useEffect(() => {
    const offProject = window.api.project.onChanged(applyProjectState)
    const offFile = window.api.project.onFileChanged((change: ProjectFileChange) => {
      updateWorkspace(change.root, (current) => ({ ...current, treeKey: current.treeKey + 1 }))
      void reloadTab(change.root, change.path)
      toast(tfr(`文件已更新：${change.path}`), 'info')
    })
    const offInfoUpdated = window.api.project.onInfoUpdated(({ root, result }) => {
      updateWorkspace(root, (current) => ({ ...current, projectInfoResult: result }))
    })
    const offSessions = window.api.sessions.onChanged(() => {
      void refreshSessions()
    })
    // 压缩会就地改写会话内容：正在看的缓冲要重新读盘，否则工具条/思考仍留在界面上。
    const offCompacted = window.api.sessions.onCompacted((sessionId) => {
      if (viewRef.current.sessionId !== sessionId) {
        return
      }
      if (Object.values(runsRef.current).some((run) => run.sessionId === sessionId)) {
        return
      }
      void window.api.sessions.get(sessionId).then((session) => {
        if (!session || viewRef.current.sessionId !== sessionId) {
          return
        }
        const messages = session.messages.map(restoreMessage)
        if (viewRef.current.root) {
          updateWorkspace(viewRef.current.root, (current) => ({ ...current, messages }))
        } else {
          setStandaloneChat({ sessionId, messages })
        }
      })
    })
    const offVersions = window.api.version.onChanged(() => {
      void refreshVersions()
    })
    const offChat = window.api.chat.onEvent(handleChatEvent)
    const offBalance = window.api.balance.onAlert((alert) => setBalanceAlert(alert))
    const offApproval = window.api.chat.onApproval(handleApproval)
    const offBufferSwitch = window.api.chat.onBufferSwitch((request) => {
      const high = request.level === 'high'
      const switching = request.mode === 'switch'
      void confirmDialog({
        title: switching ? '路由建议切换缓冲' : high ? '发现高度相似的缓冲' : '发现可能的缓冲',
        message: switching
          ? `缓冲名：${request.bufferTitle}\n` +
            `缓冲大小：${request.contentSize} tokens（缓冲内容，只增不减）\n` +
            (request.ageLabel ? `缓冲时间：${request.ageLabel}\n` : '') +
            (request.reason ? `切换理由：${request.reason}\n` : '') +
            '\n确认切换会离开当前缓冲、接着该缓冲的历史回答；取消则留在当前缓冲。'
          : `缓冲名：${request.bufferTitle}\n` +
            `缓冲大小：${request.contentSize} tokens（缓冲内容，只增不减）\n` +
            `上次请求：${request.size} tokens（含系统提示、工具与临时文件）\n` +
            `缓冲时间：${request.ageLabel}\n` +
            `模型相关度：${request.score.toFixed(1)} 分\n\n` +
            '切换会接着该缓冲的历史回答；继续新建则从空缓冲开始。',
        confirmLabel: '切换到该缓冲',
        cancelLabel: switching ? '留在当前缓冲' : '继续新建',
        success: true
      }).then((useExisting) => {
        void window.api.chat.resolveBufferSwitch(request.requestId, useExisting)
      })
    })
    const offMenu = window.api.app.onMenu((action) => {
      if (action === 'openFolder') {
        void openProject()
      } else if (action === 'newChat') {
        newChat()
      } else if (action === 'settings') {
        setSettingsOpen(true)
      } else if (action === 'contact') {
        void openContact()
      } else if (action === 'about') {
        setAboutOpen(true)
      }
    })
    // 启动 / 跨天首次激活时主进程拉到的未读数：只更新红点，不动已打开窗口里的气泡
    const offContact = window.api.contact.onUnread((unread) => setContactUnread(unread))
    return () => {
      offProject()
      offFile()
      offInfoUpdated()
      offSessions()
      offCompacted()
      offVersions()
      offChat()
      offBalance()
      offApproval()
      offBufferSwitch()
      offMenu()
      offContact()
    }
  }, [applyProjectState, handleApproval, handleChatEvent, newChat, openContact, openProject, refreshSessions, refreshVersions, reloadTab, toast, updateWorkspace])

  // 切缓冲/新建缓冲后，上一个缓冲的文件定位请求不能带过来，否则「文件信息」会跳到旧文件。
  useEffect(() => {
    setInfoFocus(null)
  }, [sessionId, currentRoot])

  useEffect(() => {
    if (!projectMenuOpen) {
      return
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (!projectMenuRef.current?.contains(event.target as Node)) {
        setProjectMenuOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setProjectMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [projectMenuOpen])

  const openFile = useCallback(
    async (path: string, target?: OpenFileTarget): Promise<void> => {
      const root = projectRef.current?.root
      if (!root) {
        toast(tr('请先打开项目文件夹'), 'info')
        return
      }
      const tabsOf = workspacesRef.current[root]?.tabs ?? []
      const cleanPath = path.replace(/\\/g, '/').replace(/^\.\//, '')
      // 只给文件名时，用已打开标签里的同名文件兜底；唯一匹配才用，避免开错文件。
      let targetPath = cleanPath
      if (!cleanPath.includes('/')) {
        const matches = tabsOf.filter(
          (tab) => tab.path === cleanPath || tab.path.endsWith(`/${cleanPath}`)
        )
        if (matches.length === 1) {
          targetPath = matches[0].path
        }
      }
      const locate = (content: string): number | undefined =>
        target?.line ?? (target?.snippet ? findSnippetLine(content, target.snippet) : undefined)
      // 引用里写了多行（`a.ts:45,46`）时这些行都要标出来；只有 snippet 时退化成单行。
      const marks = target?.lines?.length ? target.lines : undefined
      const openTab = tabsOf.find((tab) => tab.path === targetPath)
      if (openTab) {
        showFileInfo(null)
        showDiff(null)
        openEditorPane()
        setPaneTab('file')
        updateWorkspace(root, (current) => ({
          ...current,
          tabs: [openTab],
          activePath: openTab.path
        }))
        const line = locate(openTab.content)
        setEditorReveal(line ? { path: openTab.path, line, lines: marks, token: Date.now() } : null)
        return
      }
      const isReport = targetPath.startsWith('userData:')
      try {
        const file = isReport
          ? await window.api.project.readReport(targetPath)
          : await window.api.project.readFile(targetPath, root)
        // 单文件窗口：切换文件时丢掉旧标签，只有一个文件窗口。
        const dirty = tabsOf.find((tab) => tab.content !== tab.savedContent)
        if (dirty) {
          const confirmed = await confirmDialog({
            title: tr('关闭文件'),
            message: `「${dirty.path}」有未保存的修改，切换后这些修改会丢失，确定继续吗？`,
            danger: true
          })
          if (!confirmed) {
            return
          }
        }
        showFileInfo(null)
        showDiff(null)
        openEditorPane()
        setPaneTab('file')
        updateWorkspace(root, (current) => ({
          ...current,
          tabs: [
            {
              path: file.path,
              content: file.content,
              savedContent: file.content,
              language: file.language
            }
          ],
          activePath: file.path
        }))
        const line = locate(file.content)
        setEditorReveal(line ? { path: file.path, line, lines: marks, token: Date.now() } : null)
      } catch (error) {
        if (isReport) {
          toast(error instanceof Error ? error.message : String(error), 'error')
          return
        }
        // 文本打开失败（二进制 / 超大 / 已删除）：不弹错误提示，改为在右侧显示文件信息
        try {
          const stat = await window.api.project.stat(targetPath, root)
          showDiff(null)
          showFileInfo({ stat })
        } catch (statError) {
          // 业务摘要文档还没生成不是错误：给「还没有」的提示，不弹路径不存在的报错。
          if (targetPath === BUSINESS_DOC_PATH) {
            toast(tr('现在还没有业务摘要'), 'info')
            return
          }
          toast(statError instanceof Error ? statError.message : String(statError), 'error')
        }
      }
    },
    [openEditorPane, toast, updateWorkspace]
  )


  const closeTab = useCallback(
    async (path: string): Promise<void> => {
      const root = projectRef.current?.root
      if (!root) {
        return
      }
      const list = workspacesRef.current[root]?.tabs ?? []
      const target = list.find((tab) => tab.path === path)
      if (!target) {
        return
      }
      if (target.content !== target.savedContent) {
        const confirmed = await confirmDialog({
          title: tr('关闭文件'),
          message: `「${path}」有未保存的修改，确定关闭吗？`,
          danger: true
        })
        if (!confirmed) {
          return
        }
      }
      const index = list.findIndex((tab) => tab.path === path)
      const remaining = list.filter((tab) => tab.path !== path)
      updateWorkspace(root, (current) => ({
        ...current,
        tabs: remaining,
        activePath: current.activePath === path
          ? remaining[Math.min(index, remaining.length - 1)]?.path ?? null
          : current.activePath
      }))
      // 文件全关掉后：未被用户关闭的「变更信息」面板接管，否则收起子窗口。
      if (remaining.length === 0) {
        if (systemPanelPlugin && !dismissedPanelPlugins.includes(systemPanelPlugin.id)) {
          openInfoPane()
        } else {
          setEditorOpen(false)
        }
      }
    },
    [dismissedPanelPlugins, openInfoPane, systemPanelPlugin, updateWorkspace]
  )

  const saveActive = useCallback(async (): Promise<void> => {
    const root = projectRef.current?.root
    if (!root) {
      return
    }
    const workspaceState = workspacesRef.current[root]
    const target = workspaceState?.tabs.find((tab) => tab.path === workspaceState.activePath)
    if (!target) {
      return
    }
    if (target.content === target.savedContent) {
      toast(tr('文件没有修改'), 'info')
      return
    }
    const snapshot = target.content
    try {
      await window.api.project.writeFile(target.path, snapshot, root)
      updateWorkspace(root, (current) => ({
        ...current,
        tabs: current.tabs.map((tab) =>
          tab.path === target.path ? { ...tab, savedContent: snapshot } : tab
        )
      }))
      toast(tfr(`已保存 ${target.path}`), 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [toast, updateWorkspace])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveActive()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saveActive])

  const selectSession = useCallback(async (session: Session): Promise<void> => {
    // 切到真实缓冲：修改日志的只读预览不再占用聊天区。
    setLogPreview(null)
    // 用户主动点开这份缓冲：把它记为「锚定」，下一条消息的路由会优先用它
    anchorRef.current = { sessionId: session.id, at: Date.now() }
    updateChat((current) => ({
      ...current,
      sessionId: session.id,
      messages: session.messages.map(restoreMessage)
    }))
    const root = session.projectRoot ?? null
    if (root) {
      updateWorkspace(root, (current) => ({ ...current, loaded: true }))
    }
    // 点开即视为已读，清掉完成 / 待确认的图标
    setNotices((prev) => {
      if (!prev[session.id]) {
        return prev
      }
      const next = { ...prev }
      delete next[session.id]
      return next
    })
    // 记住这个项目当前停留的缓冲，切走再切回来直接恢复到这里
    void window.api.sessions.setActive(root, session.id)
    setSidebarTab('sessions')
  }, [updateChat, updateWorkspace])

  /** 打开一条修改日志：只读预览归档问答，不建缓冲；发送时才材料化。 */
  const openModificationLog = useCallback((entry: ModificationLogEntry): void => {
    setLogPreview({
      entry,
      projectRoot: projectRef.current?.root ?? null,
      messages: modificationPreviewMessages(entry)
    })
    setViewingCollected(null)
    setSidebarTab('sessions')
  }, [])

  /**
   * 项目信息里点一条修改记录：找到它对应的归档日志，左侧导航切到「修改日志」
   * 并选中这一条。聊天区保持原样，不加载归档问答（要预览走左侧「修改日志」列表）。
   */
  const openHistoryLog = useCallback(
    async (entries: ProjectFileHistoryEntry[]): Promise<void> => {
      const root = projectRef.current?.root ?? null
      try {
        let entry: ModificationLogEntry | null = null
        // 先按版本号精确查（日志检索覆盖 versionIds），命中就不必拉整份列表。
        const versionId = entries.find((item) => item.versionId)?.versionId
        if (versionId) {
          const hits = await window.api.modificationLog.list(versionId, 20, root)
          entry = matchModificationLog(hits, entries)
        }
        if (!entry) {
          const logs = await window.api.modificationLog.list('', 500, root)
          entry = matchModificationLog(logs, entries)
        }
        if (!entry) {
          toast(tr('这条修改记录还没有归档日志'), 'info')
          return
        }
        // 导航收起时用户看不到「修改日志」，先展开再切页签。
        setSidebarCollapsed(false)
        setViewingCollected(null)
        setLogFocus({ id: entry.id, token: Date.now() })
        setSidebarTab('sessions')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [toast]
  )

  /** 从收录列表移除一条；删除动作先确认，避免误点把收藏清掉。 */
  const removeCollected = useCallback(
    async (entry: CollectedAnswer): Promise<void> => {
      const confirmed = await confirmDialog({
        title: tr('取消收录'),
        message: '把这条回答从收录列表里移除？原对话不受影响。',
        confirmLabel: tr('移除'),
        danger: true
      })
      if (!confirmed) {
        return
      }
      try {
        const list = await window.api.collections.remove(entry.id)
        setCollected(list)
        setViewingCollected((current) => (current?.id === entry.id ? null : current))
        toast(tr('已取消收录'), 'success')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [toast]
  )

  /**
   * 收录 / 取消收录一条回答：存回答快照 + 前一条提问，
   * 这样即使原会话之后被压缩或归档，收录里仍能看到当时的内容。
   */
  const toggleCollectAnswer = useCallback(
    (item: ChatItem): void => {
      if (item.role !== 'assistant') {
        return
      }
      const answer = collectibleAnswerOf(item)
      if (!answer.trim()) {
        toast(tr('这条回答没有可收录的内容'), 'info')
        return
      }
      if (!sessionId) {
        toast(tr('当前对话还没有保存成会话，暂时不能收录'), 'info')
        return
      }
      const existing = collectedIndex
        .get(sessionId)
        ?.get(normalizeCollectedAnswer(answer))
      if (existing) {
        void removeCollected(existing)
        return
      }
      const index = messages.findIndex((message) => message.id === item.id)
      let questionItem: ChatItem | undefined
      for (let cursor = (index >= 0 ? index : messages.length) - 1; cursor >= 0; cursor--) {
        if (messages[cursor].role === 'user') {
          questionItem = messages[cursor]
          break
        }
      }
      const title = sessions.find((session) => session.id === sessionId)?.title ?? '未命名会话'
      void window.api.collections
        .add({
          sessionId,
          sessionTitle: title,
          projectRoot: project?.root ?? null,
          projectName: project?.name ?? null,
          question: questionItem?.content ?? '',
          answer,
          model: item.meta
        })
        .then((list) => {
          setCollected(list)
          toast(tr('已经添加收录列表。'), 'success')
        })
        .catch((error: unknown) =>
          toast(error instanceof Error ? error.message : String(error), 'error')
        )
    },
    [collectedIndex, messages, project, removeCollected, sessionId, sessions, toast]
  )

  /** 删除一组完整问答：先落盘清理缓冲、台账与修改日志，再同步界面。 */
  const deleteQa = useCallback(
    (item: ChatItem): void => {
      if (preview || !sessionId || item.role !== 'user') {
        return
      }
      void confirmDialog({
        title: tr('删除这组问答'),
        message: tr('这条提问和它的回答会同时从缓冲与归档日志里移除，无法撤销。'),
        confirmLabel: tr('删除'),
        danger: true
      }).then((confirmed) => {
        if (!confirmed) {
          return
        }
        void window.api.sessions
          .deleteQa(sessionId, item.createdAt)
          .then((deleted) => {
            if (!deleted) {
              toast(tr('删除失败：这组问答已经不在缓冲里'), 'error')
              return
            }
            updateChat((current) => {
              const start = current.messages.findIndex((message) => message.id === item.id)
              if (start < 0) {
                return current
              }
              let end = start + 1
              while (end < current.messages.length && current.messages[end].role !== 'user') {
                end++
              }
              return {
                ...current,
                messages: [...current.messages.slice(0, start), ...current.messages.slice(end)]
              }
            })
            void refreshSessions(project?.root ?? null)
            toast(tr('已删除这组问答'), 'success')
          })
          .catch((error: unknown) =>
            toast(error instanceof Error ? error.message : String(error), 'error')
          )
      })
    },
    [preview, project, refreshSessions, sessionId, toast, updateChat]
  )

  /** 从收录快照跳回原对话：必要时先切项目，再恢复会话并定位到那条提问。 */
  const openCollectedSource = useCallback(
    async (entry: CollectedAnswer): Promise<void> => {
      try {
        // 先确认原会话还在：不在就留在收录快照里，不白切一次项目。
        const session = await window.api.sessions.get(entry.sessionId)
        if (!session) {
          toast(tr('原会话已归档或删除，只能查看收录时的快照'), 'info')
          return
        }
        const targetRoot = entry.projectRoot ?? null
        const current = projectRef.current?.root ?? null
        if (targetRoot !== current) {
          if (!targetRoot) {
            toast(tr('这条收录不属于任何项目，只能在这里查看快照'), 'info')
            return
          }
          const state = await window.api.project.switchTo(targetRoot)
          applyProjectState(state)
        }
        anchorRef.current = { sessionId: session.id, at: Date.now() }
        const restored = session.messages.map(restoreMessage)
        // 按正文找回原回答（时间戳在实时/落库两种状态下并不一致），再定位到它前面的提问。
        const answer = normalizeCollectedAnswer(entry.answer)
        let answerIndex = restored.findIndex(
          (message) =>
            message.role === 'assistant' && normalizeCollectedAnswer(message.content) === answer
        )
        if (answerIndex < 0 && answer.length > 0) {
          const head = answer.slice(0, 120)
          answerIndex = restored.findIndex(
            (message) =>
              message.role === 'assistant' &&
              normalizeCollectedAnswer(message.content).includes(head)
          )
        }
        // 这条问答已从缓冲删除：不再切过去，留在快照里看完整内容。
        if (answerIndex < 0) {
          toast(tr('这条问答已从缓冲删除，只能查看收录时的快照'), 'info')
          return
        }
        let focusAt = restored[answerIndex].createdAt
        for (let cursor = answerIndex - 1; cursor >= 0; cursor--) {
          if (restored[cursor].role === 'user') {
            focusAt = restored[cursor].createdAt
            break
          }
        }
        if (targetRoot) {
          updateWorkspace(targetRoot, (workspaceItem) => ({
            ...workspaceItem,
            loaded: true,
            sessionId: session.id,
            messages: restored
          }))
        } else {
          setStandaloneChat({ sessionId: session.id, messages: restored })
        }
        setNotices((prev) => {
          if (!prev[session.id]) {
            return prev
          }
          const next = { ...prev }
          delete next[session.id]
          return next
        })
        void window.api.sessions.setActive(targetRoot, session.id)
        setViewingCollected(null)
        setSidebarTab('sessions')
        // token 保证同一行再次定位时也会重新滚动/高亮。
        if (focusAt) {
          setCollectedFocus({ createdAt: focusAt, token: Date.now() })
        }
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [applyProjectState, toast, updateWorkspace]
  )

  /** 切到某次仍在进行的问答：跨项目时先切项目，再回到它的缓冲。 */
  const returnToActiveAnswer = useCallback(
    async (runId?: string): Promise<void> => {
      const run = runId
        ? runsRef.current[runId]
        : Object.values(runsRef.current).find((item) => item.projectRoot === currentRoot)
      if (!run) {
        return
      }
      if ((projectRef.current?.root ?? null) !== run.projectRoot) {
        if (!run.projectRoot) {
          toast(tr('这条问答没有关联项目'), 'info')
          return
        }
        try {
          const state = await window.api.project.switchTo(run.projectRoot)
          applyProjectState(state)
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error')
          return
        }
      }
      if (run.projectRoot) {
        updateWorkspace(run.projectRoot, (current) => ({
          ...current,
          loaded: true,
          sessionId: run.sessionId
        }))
      } else {
        setStandaloneChat((current) => ({ ...current, sessionId: run.sessionId }))
      }
      setSidebarTab('sessions')
    },
    [applyProjectState, currentRoot, toast, updateWorkspace]
  )

  const deleteSession = useCallback(
    async (session: Session): Promise<void> => {
      if (Object.values(runsRef.current).some((run) => run.sessionId === session.id)) {
        toast(tr('这个缓冲正在回答，完成后才能删除'), 'info')
        return
      }
      if (
        !(await confirmDialog({
          title: tr('删除缓冲'),
          message: tfr(`删除会话「${session.title}」？删除后不可恢复，也不会归档。`),
          confirmLabel: tr('删除'),
          danger: true
        }))
      ) {
        return
      }
      await window.api.sessions.remove(session.id)
      await refreshSessions()
      if (sessionId === session.id) {
        updateChat((current) => ({
          ...current,
          sessionId: null,
          messages: []
        }))
        // 当前缓冲被删除了，标记为空白状态，避免下次恢复时又跳回最近的历史会话
        void window.api.sessions.setActive(projectRef.current?.root ?? null, null)
      }
      // 确认框关掉后焦点可能停在按钮上，删除结束后把焦点还给输入框（两拍兜底，等列表重排完）。
      requestAnimationFrame(() => {
        composerFocusRef.current?.()
      })
      window.setTimeout(() => composerFocusRef.current?.(), 60)
    },
    [refreshSessions, sessionId, toast, updateChat]
  )

  /** 可用缓冲列表里的手动压缩：复用现有手动压缩入口，压完刷新列表里的体量。 */
  const compactSession = useCallback(
    async (session: Session): Promise<void> => {
      if (Object.values(runsRef.current).some((run) => run.sessionId === session.id)) {
        toast(tr('这个缓冲正在回答，完成后才能压缩'), 'info')
        return
      }
      try {
        await window.api.sessions.compact(session.id, 'manual')
        await refreshSessions()
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [refreshSessions, toast]
  )

  const sendMessage = useCallback(
    async (
      text: string,
      attachments: ChatAttachment[] = [],
      answeringAsk = false,
      responseStyle: ResponseStyle = 'creative',
      selectionOnly = false,
      writeConfirmed = false,
      answerRole?: string
    ): Promise<boolean> => {
      const current = settingsRef.current
      if (!current) {
        return false
      }
      const profile = getMainProfile(current)
      if (!profile.model.trim() || !profile.apiKey.trim()) {
        // 首次使用最常见：还没有可用的模型。给一条明确的「现在配置」入口，
        // 确认后直接把设置开到「模型设置」并展开待填 Key 的 DeepSeek 配置。
        const goConfigure = await confirmDialog({
          title: tr('还没有配置 AI 模型'),
          message: tr('您还没有配置 AI 模型，是否现在配置？'),
          confirmLabel: tr('现在配置'),
          cancelLabel: tr('稍后再说')
        })
        if (goConfigure) {
          setSettingsInitialPage('models')
          setSettingsOpen(true)
        }
        // 没发出去：输入框保留草稿，用户配好模型回来接着发
        return false
      }
      // 委托模式下检索与子 Agent 都交给辅助 AI：辅助模型没配好先提醒，避免主 AI 直接失能。
      if (current.toolMode === 'delegated') {
        const auxUnready = (['codeLocating', 'subAgent'] as const).some(
          (fn) =>
            !isAuxiliaryFunctionDisabled(current, fn) &&
            !isProfileConfigured(current, getFunctionProfile(current, fn))
        )
        if (auxUnready) {
          toast(
            tr(
              '委托模式下辅助 AI 还没配好：请在「设置 → 辅助 AI」选择已配置模型，或到「模型设置」填好 Key'
            ),
            'error'
          )
          setSettingsOpen(true)
          return false
        }
      }

      const projectRoot = projectRef.current?.root ?? null
      /**
       * 修改日志只读预览：直到用户真正发送才落地成缓冲。
       * 主进程按 sourceLogId 复用已有缓冲，同一日志不会再产生第二份历史。
       */
      let workingSessionId = sessionId
      let workingBaseMessages = baseMessages
      if (preview) {
        try {
          const materialized = await window.api.modificationLog.materialize(
            preview.entry.id,
            projectRoot
          )
          if (!materialized) {
            setLogPreview(null)
            toast(tr('这条归档日志已不存在'), 'info')
            return false
          }
          workingSessionId = materialized.id
          workingBaseMessages = materialized.messages.map(restoreMessage)
          await refreshSessions()
          await selectSession(materialized)
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error')
          return false
        }
      }
      /**
       * 并发的边界是「缓冲」：不同缓冲可以同时跑，同一条缓冲必须串行，
       * 否则两轮回答会往同一份历史上各写一遍，上下文互相污染。
       */
      if (
        Object.values(runsRef.current).some(
          (run) => run.projectRoot === projectRoot && run.sessionId === workingSessionId
        )
      ) {
        toast(tr('这个缓冲正在回答，请先停止或等它完成'), 'info')
        return false
      }

      const runId = newId()
      const now = Date.now()
      const nextMessages: ChatItem[] = [
        ...workingBaseMessages,
        {
          id: `user-${runId}`,
          role: 'user',
          content: text,
          reasoning: '',
          tools: [],
          stages: [],
          notices: [],
          streaming: false,
          attachments: attachments.map(attachmentMeta),
          images: attachments.filter(isImageAttachment),
          createdAt: now
        },
        {
          id: `assistant-${runId}`,
          role: 'assistant',
          content: '',
          reasoning: '',
          tools: [],
          stages: [],
          aux: { steps: [] },
          notices: [],
          streaming: true,
          meta: chatModelMeta(current, profile.model),
          createdAt: now
        }
      ]
      auxRef.current = { ...auxRef.current, [runId]: { steps: [] } }
      const runState: RunState = {
        runId,
        projectRoot,
        sessionId: workingSessionId,
        question: text,
        messages: nextMessages,
        awaiting: false
      }
      const nextRuns = { ...runsRef.current, [runId]: runState }
      runsRef.current = nextRuns
      setRuns(nextRuns)

      // 已受理：立刻把 true 交回输入框让它清空草稿，网络往返放后台继续。
      void (async () => {
      try {
        // 锚定只对紧接着的这一条消息生效，发完就作废
        const anchor = anchorRef.current
        anchorRef.current = null
        const response = await window.api.chat.send({
          runId,
          sessionId: workingSessionId,
          profileId: profile.id,
          projectRoot,
          text,
          attachments,
          responseStyle,
          anchor: anchor ?? undefined,
          answeringAsk,
          selectionOnly,
          writeConfirmed,
          // 输入框 /persona 指定了角色时，后端不再让辅助 AI 判断角色。
          answerRole,
          // 让缓冲路由避开正在回答的缓冲，别把新问题并进别人还在写的会话
          busySessionIds: Object.values(runsRef.current)
            .map((run) => run.sessionId)
            .filter((id): id is string => Boolean(id) && id !== workingSessionId)
        })
        if (response.sessionId) {
          const running = runsRef.current[runId]
          if (running && running.sessionId !== response.sessionId) {
            const next = { ...runsRef.current, [runId]: { ...running, sessionId: response.sessionId } }
            runsRef.current = next
            setRuns(next)
            if (
              viewRef.current.root === running.projectRoot &&
              viewRef.current.sessionId === running.sessionId
            ) {
              if (running.projectRoot) {
                updateWorkspace(running.projectRoot, (item) => ({
                  ...item,
                  sessionId: response.sessionId
                }))
              } else {
                setStandaloneChat((item) => ({ ...item, sessionId: response.sessionId }))
              }
            }
          }
        }
        void refreshSessions()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const running = runsRef.current[runId]
        if (running) {
          const next = {
            ...runsRef.current,
            [runId]: {
              ...running,
              awaiting: false,
              messages: running.messages.map((item) =>
                item.id === `assistant-${runId}`
                  ? {
                      ...item,
                      streaming: false,
                      stages: finishStages(item.stages, 'failed'),
                      error: message
                    }
                  : item
              )
            }
          }
          runsRef.current = next
          setRuns(next)
          finishRun(runId, 'error')
        }
        toast(message, 'error')
      }
      })()
      return true
    },
    [
      baseMessages,
      finishRun,
      preview,
      refreshSessions,
      selectSession,
      sessionId,
      setStandaloneChat,
      toast,
      updateWorkspace
    ]
  )

  const stopStreaming = useCallback((): void => {
    // 视图里的那一轮优先；没在看任何一轮时，停本项目的最后一轮（最近发起的）。
    const localRuns = Object.values(runsRef.current).filter(
      (item) => item.projectRoot === currentRoot
    )
    const run = viewedRun ?? localRuns[localRuns.length - 1]
    if (!run) {
      return
    }
    setApproval((current) => (current && current.runId === run.runId ? null : current))
    void window.api.chat.cancel(run.runId)
  }, [currentRoot, viewedRun])

  const applyCode = useCallback(
    async (path: string, code: string): Promise<void> => {
      const root = projectRef.current?.root
      if (!root) {
        toast(tr('请先打开项目文件夹'), 'error')
        return
      }
      const workspaceState = workspacesRef.current[root]
      const target = workspaceState?.tabs.find((tab) => tab.path === path)
      let oldContent = target?.content
      if (oldContent === undefined) {
        try {
          oldContent = (await window.api.project.readFile(path, root)).content
        } catch {
          oldContent = ''
        }
      }
      showDiff({
        path,
        oldContent,
        newContent: code,
        language: target?.language ?? languageFromPath(path),
        title: '应用 AI 代码'
      })
    },
    [toast]
  )

  const applyDiff = useCallback(
    async (request: DiffRequest): Promise<void> => {
      const root = projectRef.current?.root
      if (!root) {
        throw new Error('请先打开项目文件夹')
      }
      await window.api.project.writeFile(request.path, request.newContent, root)
      updateWorkspace(root, (current) => {
        const exists = current.tabs.some((tab) => tab.path === request.path)
        return {
          ...current,
          tabs: exists
            ? current.tabs.map((tab) =>
                tab.path === request.path
                  ? { ...tab, content: request.newContent, savedContent: request.newContent }
                  : tab
              )
            : [
                ...current.tabs,
                {
                  path: request.path,
                  content: request.newContent,
                  savedContent: request.newContent,
                  language: request.language
                }
              ],
          activePath: request.path,
          treeKey: current.treeKey + 1
        }
      })
      showDiff(null)
      showFileInfo(null)
      toast(tfr(`已写入 ${request.path}`), 'success')
    },
    [toast, updateWorkspace]
  )

  const showSnapshotDiff = useCallback(
    (
      path: string,
      before: string,
      after: string,
      existedBefore: boolean,
      existedAfter: boolean,
      title: string
    ): void => {
      showDiff({
        path,
        oldContent: before,
        newContent: after,
        language: languageFromPath(path),
        title,
        readOnly: true,
        leftLabel: existedBefore ? '修改前' : '修改前（文件不存在）',
        rightLabel: existedAfter ? '修改后' : '修改后（文件已删除）',
        note: '左侧为修改前内容，右侧为修改后内容；此窗口只读，不会影响项目文件。'
      })
    },
    []
  )

  const openChangeDiff = useCallback(
    (change: StoredFileChange): void => {
      const before = change.snapshot?.before ?? change.oldContent
      const after = change.snapshot?.after ?? change.newContent
      const existedBefore = change.snapshot?.existedBefore ?? change.oldContent.length > 0
      const existedAfter = change.snapshot?.existedAfter ?? change.newContent.length > 0
      if (!before && !after) {
        toast(tr('这条记录没有保存修改内容，无法查看'), 'error')
        return
      }
      showSnapshotDiff(change.path, before, after, existedBefore, existedAfter, '查看修改内容')
    },
    [showSnapshotDiff, toast]
  )

  /**
   * 点聊天里的文件名：在右侧项目信息里看这个文件本身，不是看对比。
   * 复用面板里现成的文件视图（含「与其它文件的关系」图），不另做一套。
   */
  const openFileInsight = useCallback(
    (change: StoredFileChange): void => {
      openInfoPane()
      // openInfoPane 在有系统插件面板时会切到插件，这里强制回到项目信息。
      setPaneTab(project ? 'project-info' : 'file')
      // 关系图只在「项目信息」视角渲染（文件修改视角只给改动与历史）。
      setProjectInfoView('info')
      setInfoFocus({ path: change.path, token: Date.now() })
    },
    [openInfoPane, project]
  )

  const openVersionDiff = useCallback(
    (_version: FileVersion, file: VersionFile): void => {
      showSnapshotDiff(
        file.path,
        file.before,
        file.after,
        file.existedBefore,
        file.existedAfter,
        '查看版本修改内容'
      )
    },
    [showSnapshotDiff]
  )

  const compareWithCurrent = useCallback(
    async (root: string, path: string, snapshot: string, target: 'before' | 'after'): Promise<void> => {
      let current = ''
      let existed = false
      try {
        current = (await window.api.project.readFile(path, root)).content
        existed = true
      } catch {
        current = ''
        existed = false
      }
      showDiff({
        path,
        oldContent: current,
        newContent: snapshot,
        language: languageFromPath(path),
        title: `当前文件 ↔ ${target === 'before' ? '修改前' : '修改后'}版本`,
        readOnly: true,
        leftLabel: existed ? '当前文件（磁盘）' : '当前文件（已不存在）',
        rightLabel: target === 'before' ? '该版本修改前' : '该版本修改后',
        note: '左侧是当前磁盘上的内容，右侧是该版本保存的快照；此窗口只读。'
      })
    },
    []
  )

  const compareChangeCurrent = useCallback(
    (change: StoredFileChange, target: 'before' | 'after'): void => {
      const snapshot =
        target === 'before'
          ? (change.snapshot?.before ?? change.oldContent)
          : (change.snapshot?.after ?? change.newContent)
      void compareWithCurrent(change.projectRoot, change.path, snapshot, target)
    },
    [compareWithCurrent]
  )

  const compareVersionCurrent = useCallback(
    (version: FileVersion, file: VersionFile, target: 'before' | 'after'): void => {
      void compareWithCurrent(
        version.projectRoot,
        file.path,
        target === 'before' ? file.before : file.after,
        target
      )
    },
    [compareWithCurrent]
  )

  /** 打开「项目整体对比」：用当前磁盘内容逐文件对比指定版本。 */
  const openProjectCompare = useCallback(
    (version: FileVersion): void => {
      if (!projectRef.current?.root) {
        toast(tr('请先打开项目文件夹'), 'error')
        return
      }
      setProjectCompareVersion(version)
    },
    [toast]
  )

  const openProjectCompareFile = useCallback(
    async (row: ProjectCompareEntry): Promise<void> => {
      const root = projectRef.current?.root
      const version = projectCompareVersion
      if (!root || !version) {
        return
      }
      try {
        const file = await window.api.version.compareProjectFile(root, version.id, row.path)
        showDiff({
          path: file.path,
          oldContent: file.currentContent,
          newContent: file.baselineContent,
          language: languageFromPath(file.path),
          title: `当前文件 ↔ 版本 ${version.id.slice(0, 8)}`,
          readOnly: true,
          leftLabel: file.currentExisted ? '当前文件（磁盘）' : '当前文件（已不存在）',
          rightLabel: file.baselineExisted
            ? `${version.id.slice(0, 8)} 版本记录`
            : `${version.id.slice(0, 8)} 版本里没有这个文件`,
          note: '左侧是当前磁盘上的内容，右侧是该版本提交里保存的内容；此窗口只读。'
        })
        setProjectCompareVersion(null)
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [projectCompareVersion, showDiff, toast]
  )

  const handleRollback = useCallback(
    async (version: FileVersion, paths: string[], target: 'before' | 'after'): Promise<void> => {
      const affected = paths.length > 0 ? paths : version.files.map((file) => file.path)
      if (affected.length === 0) {
        return
      }
      const label = target === 'before' ? '修改前' : '修改后'
      const confirmed = await confirmDialog({
        title: tr('回滚版本'),
        message: `确定把 ${affected.length} 个文件恢复到「${version.question.slice(0, 24) || '未命名问答'}」的${label}吗？\n\n本次回滚也会记录成新版本，之后仍然可以撤销。`,
        danger: true
      })
      if (!confirmed) {
        return
      }
      setVersionBusy(true)
      try {
        const result = await window.api.version.rollback({
          versionId: version.id,
          paths: paths.length > 0 ? paths : undefined,
          target
        })
        const count = result.restoredPaths.length + result.deletedPaths.length
        toast(
          count === 0
            ? `文件已经是${label}的状态，无需回滚`
            : `已回滚 ${count} 个文件到${label}${result.rollbackVersionId ? `（新版本 ${result.rollbackVersionId.slice(0, 8)}）` : ''}`,
          count === 0 ? 'info' : 'success'
        )
        await refreshVersions(version.projectRoot)
        void refreshSessions()
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      } finally {
        setVersionBusy(false)
      }
    },
    [refreshSessions, refreshVersions, toast]
  )

  const updateFileChange = useCallback(
    (updated: StoredFileChange): void => {
      const replace = (items: ChatItem[]): ChatItem[] =>
        items.map((item) => ({
          ...item,
          fileChanges: item.fileChanges?.map((change) =>
            change.id === updated.id ? updated : change
          )
        }))
      setMessages(replace)
      const nextRuns = Object.fromEntries(
        Object.entries(runsRef.current).map(([id, run]) => [
          id,
          {
            ...run,
            messages: replace(run.messages)
          }
        ])
      )
      runsRef.current = nextRuns
      setRuns(nextRuns)
    },
    [setMessages]
  )

  /**
   * 确认画面上勾了「不显示此画面，下次直接修改」：写进设置，之后的文件写入直接落盘。
   * 只关闭文件写入确认，编辑/删除类 shell / 浏览器 / 技能授权仍逐条确认。
   */
  const disableWriteConfirm = useCallback((): void => {
    void (async () => {
      try {
        const latest = await window.api.settings.get()
        if (!latest.confirmFileWrites) {
          return
        }
        const saved = await window.api.settings.save({ ...latest, confirmFileWrites: false })
        setSettings(saved)
        toast(tr('已关闭写入确认：之后的修改会直接写入文件，可在「设置 → 通用设置」里恢复'), 'info')
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    })()
  }, [toast])

  const requestFileChange = useCallback((change: StoredFileChange): void => {
    if (change.status === 'applied') {
      return
    }
    setApproval({
      approvalId: `deferred:${change.id}`,
      runId: '',
      kind: change.kind,
      path: change.path,
      oldContent: change.oldContent,
      newContent: change.newContent,
      reason: change.reason,
      fileChange: change
    })
  }, [])

  const decideApproval = useCallback(
    async (approved: boolean, paths?: string[], scope?: 'once' | 'operation'): Promise<void> => {
      const request = approval
      setApproval(null)
      if (!request) {
        return
      }
      // 用户已经做了决定：这一轮从「等确认」回到正常回答。
      const deciding = request.runId ? runsRef.current[request.runId] : undefined
      if (deciding?.awaiting) {
        const next = {
          ...runsRef.current,
          [deciding.runId]: { ...deciding, awaiting: false }
        }
        runsRef.current = next
        setRuns(next)
      }
      if (request.kind === 'shell') {
        // 把「仅本次 / 本次操作」的范围一并回传主进程，否则「本次操作都允许」会退化成只放行一次。
        await window.api.chat.approve(request.approvalId, approved, undefined, scope)
        return
      }
      /**
       * 轮数超限：主 AI 与辅助 AI 共用一条通道。
       * 同意后引擎会把计数清零再给一整份预算，这里只负责把决定回传。
       */
      if (request.kind === 'continue_rounds') {
        await window.api.chat.approve(request.approvalId, approved)
        return
      }
      /** 费用提醒：同样只回传决定，累计金额由主进程自己推进档位。 */
      if (request.kind === 'cost_alert') {
        await window.api.chat.approve(request.approvalId, approved)
        return
      }
      if (request.kind === 'write_permission') {
        await window.api.chat.approve(request.approvalId, approved)
        return
      }
      // 项目外写入授权：把「仅本次 / 本次操作」的范围一并回传主进程。
      if (request.kind === 'outside_write') {
        await window.api.chat.approve(request.approvalId, approved, undefined, scope)
        return
      }
      if (request.kind === 'skill_write') {
        await window.api.chat.approve(request.approvalId, approved, paths)
        return
      }
      if (request.kind === 'browser_action') {
        await window.api.chat.approve(request.approvalId, approved)
        return
      }
      if (request.fileChange) {
        if (!approved) {
          return
        }
        try {
          const updated = await window.api.chat.applyFileChange(request.fileChange)
          updateFileChange(updated)
          toast(tfr(`已补充修改 ${updated.path}`), 'success')
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          updateFileChange({ ...request.fileChange, status: 'failed', error: message })
          toast(message, 'error')
        }
        return
      }
      await window.api.chat.approve(request.approvalId, approved)
    },
    [approval, toast, updateFileChange]
  )

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      // 只认主键：右键/中键按下不该进入拖动
      if (event.button !== 0) {
        return
      }
      event.preventDefault()
      const handle = event.currentTarget
      const pointerId = event.pointerId
      const startX = event.clientX
      const startWidth = editorWidth
      let done = false
      // 唯一清理出口：任何结束路径都走这里，且只生效一次
      function cleanup(): void {
        if (done) {
          return
        }
        done = true
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
        window.removeEventListener('blur', onUp)
        handle.removeEventListener('lostpointercapture', onUp)
        document.body.classList.remove('resizing')
        try {
          handle.releasePointerCapture(pointerId)
        } catch {
          // 已经释放或从未真正捕获：忽略
        }
      }
      function onMove(moveEvent: PointerEvent): void {
        // pointerup 丢在窗口外或右侧面板里时靠这里自愈：鼠标已松开就不再跟随
        if (moveEvent.pointerType === 'mouse' && moveEvent.buttons === 0) {
          cleanup()
          return
        }
        // AI 区占左侧主区域、代码子窗口在右侧：向左拖 = 加宽代码窗口
        const width = startWidth + (startX - moveEvent.clientX)
        setEditorWidth(Math.min(1180, Math.max(360, width)))
      }
      function onUp(): void {
        cleanup()
      }
      // 指针锁在手柄上：光标掠过右侧面板或移出窗口时，pointerup 仍会回到这里
      try {
        handle.setPointerCapture(pointerId)
      } catch {
        // 不支持捕获时仍有 window 监听 + buttons 兜底
      }
      document.body.classList.add('resizing')
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
      window.addEventListener('blur', onUp)
      handle.addEventListener('lostpointercapture', onUp)
    },
    [editorWidth]
  )

  /** 拖动侧边导航与 AI 区之间的细条：向右拖 = 加宽导航。 */
  const startSidebarResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) {
        return
      }
      event.preventDefault()
      const handle = event.currentTarget
      const pointerId = event.pointerId
      const startX = event.clientX
      const startWidth = sidebarWidth
      let latest = startWidth
      let done = false
      // 唯一清理出口：顺手把宽度落盘，只生效一次
      function cleanup(): void {
        if (done) {
          return
        }
        done = true
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
        window.removeEventListener('blur', onUp)
        handle.removeEventListener('lostpointercapture', onUp)
        document.body.classList.remove('resizing')
        try {
          handle.releasePointerCapture(pointerId)
        } catch {
          // 已经释放或从未真正捕获：忽略
        }
        try {
          window.localStorage.setItem('deep9999.sidebar.width', String(latest))
        } catch {
          // 存储不可用时只影响下次启动的默认宽度
        }
      }
      function onMove(moveEvent: PointerEvent): void {
        // pointerup 丢在窗口外时靠这里自愈：鼠标已松开就不再跟随
        if (moveEvent.pointerType === 'mouse' && moveEvent.buttons === 0) {
          cleanup()
          return
        }
        latest = Math.min(560, Math.max(180, startWidth + (moveEvent.clientX - startX)))
        setSidebarWidth(latest)
      }
      function onUp(): void {
        cleanup()
      }
      // 指针锁在手柄上：光标移出窗口后松手也能收到 pointerup
      try {
        handle.setPointerCapture(pointerId)
      } catch {
        // 不支持捕获时仍有 window 监听 + buttons 兜底
      }
      document.body.classList.add('resizing')
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
      window.addEventListener('blur', onUp)
      handle.addEventListener('lostpointercapture', onUp)
    },
    [sidebarWidth]
  )

  /** 收起状态和宽度一样记在本地，下次启动保持用户上次的选择。 */
  useEffect(() => {
    try {
      window.localStorage.setItem('deep9999.sidebar.collapsed', sidebarCollapsed ? '1' : '0')
    } catch {
      // 存储不可用时只影响下次启动的默认状态
    }
  }, [sidebarCollapsed])

  const isAnswerCollected = useCallback(
    (item: ChatItem): boolean =>
      Boolean(
        !preview &&
          item.role === 'assistant' &&
          !item.streaming &&
          sessionId &&
          collectedIndex
            .get(sessionId)
            ?.has(normalizeCollectedAnswer(collectibleAnswerOf(item)))
      ),
    [collectedIndex, preview, sessionId]
  )
  const collectedAnswerIds = useMemo(
    () =>
      messages
        .filter((item) => isAnswerCollected(item))
        .map((item) => item.id),
    [isAnswerCollected, messages]
  )
  /** 插件聊天页与默认页共用同一组宿主能力，避免插件另造一套发送/落盘逻辑。 */
  const pluginRich = useMemo<PluginRichBridge>(
    () => ({
      // 这个对象只在 ready 后真正被插件消费，此时 settings 一定已加载。
      settings: settings as AppSettings,
      compactions: compactNotices,
      historyTokens: preview ? 0 : historyTokens,
      previewNotice: preview
        ? {
            title: tr('归档日志只读预览'),
            detail: tr('这份归档问答还没有载入缓冲，发送消息后才会创建/续接缓冲。')
          }
        : null,
      activeAnswers: parkedRuns.map((run) => ({ runId: run.runId, question: run.question })),
      editorOpen,
      collectedAnswerIds,
      focusMessageAt: collectedFocus,
      hasProject: Boolean(project),
      onSend: sendMessage,
      onStop: stopStreaming,
      onNewChat: newChat,
      onReturn: (runId) => void returnToActiveAnswer(runId),
      onSettingsChange: setSettings,
      onOpenFolder: () => void openProject(),
      onToggleEditor: () => setEditorOpen((value) => !value),
      onApplyCode: (path, code) => void applyCode(path, code),
      onApplyFileChange: requestFileChange,
      onFileChangeView: openChangeDiff,
      onShowFileInfo: openFileInsight,
      onCompareCurrent: compareChangeCurrent,
      onFocusProjectRound: (_changes, messageId) => {
        const round = fileChangeDigest.byMessage.get(messageId)
        const paths = round?.paths ?? []
        setActiveRoundId(messageId)
        setForeignNotice(fileChangeDigest.foreignByMessage.get(messageId) ?? null)
        focusProjectInfo({ path: paths[0], paths })
      },
      onCollectAnswer: toggleCollectAnswer,
      onDeleteQa: deleteQa,
      onEnableAssociationWrite: (target) => void enableAssociationWrite(target),
      requestDiff: (targetSessionId) => window.api.chat.requestDiff(targetSessionId),
      openPanel: openPanelPlugin,
      distillManual: (root, question, answer) =>
        window.api.project.distillManual(root, question, answer),
      attachments: {
        pick: (root) => window.api.attachments.pick(root),
        readPaths: (paths, root) => window.api.attachments.readPaths(paths, root),
        readImage: (dataUrl) => window.api.attachments.readImage(dataUrl),
        readClipboard: (root) => window.api.attachments.readClipboard(root)
      },
      tests: { onEvent: (callback) => window.api.tests.onEvent(callback) }
    }),
    [
      applyCode,
      collectedAnswerIds,
      collectedFocus,
      compactNotices,
      compareChangeCurrent,
      deleteQa,
      editorOpen,
      enableAssociationWrite,
      fileChangeDigest,
      focusProjectInfo,
      historyTokens,
      newChat,
      openChangeDiff,
      openFileInsight,
      openPanelPlugin,
      openProject,
      parkedRuns,
      preview,
      project,
      requestFileChange,
      returnToActiveAnswer,
      sendMessage,
      setSettings,
      settings,
      stopStreaming,
      toggleCollectAnswer
    ]
  )

  if (!ready || !settings) {
    return (
      <div className="loading-screen">
        <div className="welcome-logo">D9</div>
        <p className="muted">{tr('正在启动 Deep9999…')}</p>
      </div>
    )
  }

  const activeFile = tabs.find((tab) => tab.path === activePath) ?? null
  const selectedProfile = mainProfileOf(settings)

  /**
   * 项目名旁边的小状态：有人等你确认 > 还在回答 > 失败 > 完成未读。
   * 切到别的工程后，这个图标就是「另一个项目里有事」的唯一提示。
   */
  const projectBadge = (root: string): React.JSX.Element | null => {
    const alert = projectAlerts[root]
    if (!alert) {
      return null
    }
    if (alert.confirm > 0) {
      return (
        <span className="proj-alert confirm" title={`${alert.confirm} 个问答在等你确认`}>
          <BellRing size={12} />
        </span>
      )
    }
    if (alert.running > 0) {
      return (
        <span className="proj-alert running" title={`${alert.running} 个问答正在回答`}>
          <Loader2 size={12} className="spin" />
        </span>
      )
    }
    if (alert.error > 0) {
      return (
        <span className="proj-alert error" title={`${alert.error} 个问答失败`}>
          <CircleAlert size={12} />
        </span>
      )
    }
    if (alert.done > 0) {
      return (
        <span className="proj-alert done" title={`${alert.done} 个问答已完成，尚未查看`}>
          <CheckCheck size={12} />
        </span>
      )
    }
    return null
  }

  /** 其它项目里还没处理的事：当前项目干净时，用它兜住“切走了就忘了”。 */
  const otherProjectAlerts = projects
    .filter((item) => item.root !== (project?.root ?? null))
    .map((item) => {
      const alert = projectAlerts[item.root]
      const pending = alert ? alert.confirm + alert.running + alert.error + alert.done : 0
      return { name: item.name, pending, alert }
    })
    .filter((item) => item.pending > 0)
  const otherProjectTitle = otherProjectAlerts
    .map((item) => {
      const alert = item.alert
      if (!alert) {
        return item.name
      }
      if (alert.confirm > 0) {
        return `${item.name}：等你确认`
      }
      if (alert.running > 0) {
        return `${item.name}：正在回答`
      }
      if (alert.error > 0) {
        return `${item.name}：有回答失败`
      }
      return `${item.name}：有回答未查看`
    })
    .join('；')

  const effectiveProModel = getMainProfile(settings).model || '未配置'

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">D9</span>
          <span className="brand-name">Deep9999</span>
        </div>
        <button
          className={`icon-btn${sidebarCollapsed ? '' : ' active'}`}
          title={tr(sidebarCollapsed ? '展开左侧导航' : '收起左侧导航')}
          onClick={() => setSidebarCollapsed((value) => !value)}
        >
          <PanelLeft size={16} />
        </button>
        <button className="btn ghost" onClick={() => void openProject()}>
          <FolderOpen size={14} /> {tr('打开文件夹')}
        </button>
        {project ? (
          <div className="project-switcher" ref={projectMenuRef}>
            <button
              className={`project-chip${projectMenuOpen ? ' open' : ''}`}
              title={project.root}
              onClick={() => setProjectMenuOpen((value) => !value)}
            >
              <span>{project.name}</span>
              {projectBadge(project.root) ??
                (otherProjectAlerts.length > 0 ? (
                  <span className="proj-alert other" title={otherProjectTitle}>
                    {otherProjectAlerts.length}
                  </span>
                ) : null)}
              <ChevronDown size={13} />
            </button>
            {projectMenuOpen ? (
              <div className="project-menu">
                {unassociatedProjects.length > 0 ? (
                  <div className="project-menu-hint">
                    <div className="project-menu-hint-text">
                      {tfr(
                        `还有 ${unassociatedProjects.length} 个已打开项目没关联到当前项目，关联后 AI 才能读写它们的代码。`
                      )}
                    </div>
                    <div className="project-menu-hint-actions">
                      <button
                        className="project-menu-hint-btn"
                        onClick={() => void associateAllOpened()}
                      >
                        <Link2 size={12} /> {tr('全部关联（只读）')}
                      </button>
                      <button
                        className="project-menu-hint-btn"
                        onClick={() => {
                          setProjectMenuOpen(false)
                          setProjectSettingsOpen(true)
                        }}
                      >
                        <Settings size={12} /> {tr('设置关联…')}
                      </button>
                    </div>
                  </div>
                ) : null}
                <div className="project-menu-label">{tr('已打开的项目')}</div>
                {projects.map((item) => (
                  <div
                    className={`project-menu-item${item.root === project.root ? ' active' : ''}`}
                    key={item.root}
                  >
                    <button
                      className="project-menu-select"
                      title={item.root}
                      onClick={() => void switchProject(item.root)}
                    >
                      <span className="project-menu-check">
                        {item.root === project.root ? <Check size={13} /> : null}
                      </span>
                      <span className="project-menu-name">{item.name}</span>
                      {item.root !== project.root ? projectBadge(item.root) : null}
                      {(() => {
                        const assoc = associations.find((entry) => entry.root === item.root)
                        return assoc ? (
                          <span
                            className={`project-menu-assoc${assoc.writable ? ' writable' : ''}`}
                            title={`已关联（${assoc.writable ? '可写' : '只读'}）；在「项目设置 → 关联项目」中调整`}
                          >
                            {assoc.writable ? <LockOpen size={13} /> : <Lock size={13} />}
                          </span>
                        ) : null
                      })()}
                    </button>
                    {item.root !== project.root &&
                    !associations.some((entry) => entry.root === item.root) ? (
                      <button
                        className="project-menu-quick-assoc"
                        title={`快速关联「${item.name}」到当前项目（只读）`}
                        onClick={() => void quickAssociate(item.root, item.name)}
                      >
                        <Link2 size={13} />
                      </button>
                    ) : null}
                    <button
                      className="project-menu-close"
                      title={`关闭 ${item.name}`}
                      onClick={() => void closeProject(item.root)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
                <button
                  className="project-menu-open"
                  onClick={() => {
                    setProjectMenuOpen(false)
                    setProjectSettingsOpen(true)
                  }}
                >
                  <Settings size={14} /> {tr('项目设置…')}
                </button>
                <div className="project-menu-separator" />
                <button className="project-menu-open" onClick={() => void openProject()}>
                  <FolderOpen size={14} /> {tr('打开文件夹…')}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <span className="muted small">{tr('未打开项目')}</span>
        )}
        <div className="topbar-spacer" />
        <button
          className="icon-btn"
          title={tr('设置')}
          onClick={() => {
            setSettingsInitialPage('main')
            setSettingsOpen(true)
          }}
        >
          <Settings size={16} />
        </button>
        {debugMode ? (
          <>
            <button
              className="icon-btn"
              title={tr('检索缓冲')}
              disabled={!sessionId}
              onClick={() => setRetrievalDialogOpen(true)}
            >
              <Database size={16} />
            </button>
            <button
              className={`icon-btn${debugOpen ? ' active' : ''}`}
              title={tr('AI 调试')}
              onClick={() => setDebugOpen((value) => !value)}
            >
              <Bug size={16} />
            </button>
          </>
        ) : null}
        <button
          className="icon-btn contact-btn"
          title={tr('联系我们')}
          onClick={() => void openContact()}
        >
          <MessageSquare size={16} />
          {contactUnread > 0 ? (
            <span className="contact-badge">{contactUnread > 9 ? '9+' : contactUnread}</span>
          ) : null}
        </button>
      </header>

      {balanceAlert ? (
        <div className="balance-alert" role="alert">
          <BellRing size={15} />
          <span>
            {tfr(
              `DeepSeek 余额 ¥${balanceAlert.balance.toFixed(2)}，已低于报警金额 ¥${balanceAlert.limit.toFixed(2)}，请及时充值。`
            )}
          </span>
          <button
            className="icon-btn"
            title={tr('关闭')}
            onClick={() => setBalanceAlert(null)}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      <div className="workspace">
        <aside
          className={`sidebar${sidebarCollapsed ? ' collapsed' : ''}`}
          style={
            {
              width: sidebarCollapsed ? 0 : sidebarWidth,
              '--sidebar-w': `${sidebarWidth}px`
            } as CSSProperties
          }
        >
          <div className="side-tabs">
            <button
              className={`side-tab${sidebarTab === 'files' ? ' active' : ''}`}
              onClick={() => setSidebarTab('files')}
            >
              <FolderTree size={14} />
              {tr('文件')}
            </button>
            <button
              className={`side-tab${sidebarTab === 'sessions' ? ' active' : ''}`}
              onClick={() => setSidebarTab('sessions')}
            >
              <History size={14} />
              {tr('需求')}
            </button>
            <button
              className={`side-tab${sidebarTab === 'versions' ? ' active' : ''}`}
              onClick={() => setSidebarTab('versions')}
              title={tr('按问答记录的文件版本，可单文件或批量回滚')}
            >
              <GitBranch size={14} />
              {tr('版本')}
            </button>
          </div>
          {sidebarTab === 'files' ? (
            <FileTree
              root={project?.root ?? null}
              activePath={activePath}
              refreshKey={treeKey}
              onOpen={(path) => void openFile(path)}
              onOpenFolder={() => void openProject()}
              onRefresh={() => updateWorkspace(project?.root ?? null, (current) => ({ ...current, treeKey: current.treeKey + 1 }))}
              onViewInfo={() => void viewProjectInfo()}
              onError={handleTreeError}
            />
          ) : sidebarTab === 'sessions' ? (
            <SessionList
              sessions={sessions}
              activeId={sessionId}
              projectRoot={project?.root ?? null}
              runningIds={runningSessionIds}
              awaitingIds={awaitingSessionIds}
              notices={notices}
              onSelect={(session) => void selectSession(session)}
              onDelete={(session) => void deleteSession(session)}
              onCompact={(session) => void compactSession(session)}
              onOpenModification={(entry) => void openModificationLog(entry)}
              logFocus={logFocus}
              collected={collected}
              collectedActiveId={viewingCollected?.id ?? null}
              onOpenCollected={setViewingCollected}
              onRemoveCollected={(entry) => void removeCollected(entry)}
            />
          ) : sidebarTab === 'versions' ? (
            <VersionList
              projectRoot={project?.root ?? null}
              versions={versions}
              total={versionTotal}
              loadingMore={versionLoadingMore}
              onLoadMore={() => void loadMoreVersions()}
              onLoadFull={(id) => loadFullVersion(id)}
              busy={versionBusy}
              onRefresh={() => void refreshVersions()}
              onViewChange={openVersionDiff}
              onCompareCurrent={compareVersionCurrent}
              onCompareProject={openProjectCompare}
              onRollback={(version, paths, target) => void handleRollback(version, paths, target)}
              focus={versionFocus}
              onFocusInfo={(version) => {
                // 版本卡片只列当前项目的文件；同一轮里若还改了关联项目，顺手给个提示。
                const roundId = roundIdOfVersion(version.id)
                setForeignNotice(
                  roundId ? (fileChangeDigest.foreignByMessage.get(roundId) ?? null) : null
                )
                focusProjectInfo({
                  path: version.files[0]?.path,
                  versionId: version.id
                })
              }}
            />
          ) : null}
        </aside>

        {sidebarCollapsed ? null : (
          <div
            className="sidebar-resizer"
            onPointerDown={startSidebarResize}
            title={tr('拖动调整导航宽度')}
          />
        )}

        <div className="chat-column">
          {activeChatPlugin ? (
            <div className="plugin-chat-shell">
              <div className="plugin-chat-toolbar">
                <span title={activeChatPlugin.id}>
                  <Puzzle size={13} />
                  {activeChatPlugin.name}
                </span>
                <div className="row-gap">
                  <button
                    className="btn ghost"
                    disabled={!hasEditorContent}
                    onClick={() => setEditorOpen((value) => !value)}
                  >
                    {editorOpen ? tr('收起右侧窗口') : tr('展开右侧窗口')}
                  </button>
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setSettingsInitialPage('plugins')
                      setSettingsOpen(true)
                    }}
                  >
                    {tr('管理插件')}
                  </button>
                  <button className="btn ghost" onClick={() => selectChatPlugin(null)}>
                    {tr('恢复默认聊天')}
                  </button>
                </div>
              </div>
              <PluginSurface
                key={`${activeChatPlugin.id}:${activeChatPlugin.installedAt}`}
                plugin={activeChatPlugin}
                slot="chat.main"
                theme={effectiveTheme}
                language={settings.language}
                project={project ? { name: project.name, root: project.root } : null}
                sessionId={sessionId}
                messages={messages}
                streaming={streaming}
                rich={pluginRich}
                onSend={sendMessage}
                onOpenFile={(path, target) => void openFile(path, target)}
                onToast={toast}
              />
            </div>
          ) : (
          <ChatPanel
            settings={settings}
            sessionId={sessionId}
            messages={messages}
            compactions={compactNotices}
            unreadableFiles={
              preview
                ? null
                : (sessions.find((item) => item.id === sessionId)?.unreadableFiles ?? null)
            }
            streaming={streaming}
            previewNotice={
              preview
                ? {
                    title: tr('归档日志只读预览'),
                    detail: tr('这份归档问答还没有载入缓冲，发送消息后才会创建/续接缓冲。')
                  }
                : null
            }
            activeAnswers={parkedRuns.map((run) => ({ runId: run.runId, question: run.question }))}
            onReturn={(runId) => void returnToActiveAnswer(runId)}
            projectRoot={project?.root ?? null}
            hasProject={Boolean(project)}
            editorOpen={editorOpen}
            onToggleEditor={() => setEditorOpen((value) => !value)}
            onSend={sendMessage}
            onStop={stopStreaming}
            onSettingsChange={setSettings}
            onNewChat={newChat}
            onOpenFolder={() => void openProject()}
            onApplyCode={(path, code) => void applyCode(path, code)}
            onOpenFile={(path, target) => void openFile(path, target)}
            onApplyFileChange={requestFileChange}
            onFileChangeView={openChangeDiff}
            onShowFileInfo={openFileInsight}
            onCompareCurrent={compareChangeCurrent}
            onFocusProjectRound={(_changes, messageId) => {
              // 定位到具体某一轮：右侧只标这条回答改过的当前项目文件，
              // 落在关联项目里的改动只给提示。
              const round = fileChangeDigest.byMessage.get(messageId)
              const paths = round?.paths ?? []
              setActiveRoundId(messageId)
              setForeignNotice(fileChangeDigest.foreignByMessage.get(messageId) ?? null)
              focusProjectInfo({ path: paths[0], paths })
            }}
            isAnswerCollected={(item) =>
              Boolean(
                !preview &&
                  item.role === 'assistant' &&
                  !item.streaming &&
                  sessionId &&
                  collectedIndex
                    .get(sessionId)
                    ?.has(normalizeCollectedAnswer(collectibleAnswerOf(item)))
              )
            }
            onCollectAnswer={preview ? undefined : toggleCollectAnswer}
            onDeleteQa={preview ? undefined : deleteQa}
            onEnableAssociationWrite={(target) => void enableAssociationWrite(target)}
            focusMessageAt={collectedFocus}
            composerFocusRef={composerFocusRef}
            onToast={toast}
          />
          )}
        </div>

        {editorOpen && hasEditorContent ? (
          <>
            <div
              className="splitter"
              onPointerDown={startResize}
              title={tr('拖动调整代码窗口宽度')}
            />
            <div className="editor-column" style={{ width: editorWidth }}>
              <div className="tabs">
                {project && !projectInfoClosed && !systemPanelPlugin ? (
                  <div
                    className={`tab${paneTab === 'project-info' ? ' active' : ''}`}
                    title={tr('变更信息常驻：文件改动、骨架、关系与问答都在这里')}
                    onClick={() => openInfoPane()}
                  >
                    <ListTree size={13} className="icon-file" />
                    <span className="tab-name">{tr('变更信息')}</span>
                    <button
                      className="tab-close"
                      title={tr('关闭')}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeProjectInfoTab()
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : null}
                {visiblePanelPlugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className={`tab${activePanePlugin?.id === plugin.id ? ' active' : ''}`}
                    title={`${plugin.panelTitle ?? plugin.name} · ${plugin.id}`}
                    onClick={() => setPaneTab(`plugin:${plugin.id}`)}
                  >
                    <Puzzle size={13} className="icon-file" />
                    <span className="tab-name">{plugin.panelTitle ?? plugin.name}</span>
                    <button
                      className="tab-close"
                      title={tr('关闭')}
                      onClick={(event) => {
                        event.stopPropagation()
                        closePanelPlugin(plugin.id)
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                {tabs.map((tab) => {
                  const dirty = tab.content !== tab.savedContent
                  const name = tab.path.split('/').pop() ?? tab.path
                  return (
                    <div
                      key={tab.path}
                      className={`tab${paneTab === 'file' && tab.path === activePath ? ' active' : ''}`}
                      title={tab.path}
                      onClick={() => {
                        setPaneTab('file')
                        updateWorkspace(project?.root ?? null, (current) => ({
                          ...current,
                          activePath: tab.path
                        }))
                      }}
                      onAuxClick={(event) => {
                        if (event.button === 1) {
                          closeTab(tab.path)
                        }
                      }}
                    >
                      <FileCode2 size={13} className="icon-file" />
                      <span className="tab-name">{name}</span>
                      {dirty ? <span className="dirty-dot" /> : null}
                      <button
                        className="tab-close"
                        title={tr('关闭')}
                        onClick={(event) => {
                          event.stopPropagation()
                          closeTab(tab.path)
                        }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )
                })}
                {diff ? (
                  <div
                    className={`tab${paneTab === 'diff' ? ' active' : ''}`}
                    title={diff.path}
                    onClick={() => setPaneTab('diff')}
                  >
                    <GitBranch size={13} className="icon-file" />
                    <span className="tab-name">{tr('差异')}</span>
                    <button
                      className="tab-close"
                      title={tr('关闭')}
                      onClick={(event) => {
                        event.stopPropagation()
                        dismissSubPane()
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : null}
                {fileInfo ? (
                  <div
                    className={`tab${paneTab === 'file-info' ? ' active' : ''}`}
                    title={fileInfo.stat.path}
                    onClick={() => setPaneTab('file-info')}
                  >
                    <Info size={13} className="icon-file" />
                    <span className="tab-name">{tr('文件信息')}</span>
                    <button
                      className="tab-close"
                      title={tr('关闭')}
                      onClick={(event) => {
                        event.stopPropagation()
                        dismissSubPane()
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : null}
                <button
                  className="tabs-pane-close"
                  title={tr('收起代码窗口')}
                  onClick={() => setEditorOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>
              <div className="editor-column-body">
              {panePlugin ? (
                <PluginSurface
                  key={`${panePlugin.id}:${panePlugin.installedAt}`}
                  plugin={panePlugin}
                  slot="panel.right"
                  theme={effectiveTheme}
                  language={settings.language}
                  project={project ? { name: project.name, root: project.root } : null}
                  sessionId={sessionId}
                  messages={messages}
                  streaming={streaming}
                  rich={pluginRich}
                  onSend={sendMessage}
                  onOpenFile={(path, target) => void openFile(path, target)}
                  onToast={toast}
                  onClosePanel={() => closePanelPlugin(panePlugin.id)}
                  projectPanel={{
                    view: projectInfoView,
                    sessionKey: sessionId ?? 'new-buffer',
                    filters: settings.projectInfo,
                    modelName: selectedProfile?.name ?? effectiveProModel,
                    changedPaths: fileChangeDigest.paths,
                    changedRanges: fileChangeDigest.ranges,
                    roundPaths: activeRound ? activeRound.paths : null,
                    roundRanges: activeRound ? activeRound.ranges : null,
                    roundChangeIds: activeRound ? activeRound.changeIds : null,
                    focus: infoFocus,
                    foreignChanges: foreignNotices
                  }}
                  onOpenHistoryLog={(entries) => void openHistoryLog(entries as Parameters<typeof openHistoryLog>[0])}
                  onLocateVersion={locateVersion}
                  onSwitchProject={(root) => void switchProject(root)}
                />
              ) : paneTab === 'project-info' ? (
                project && projectInfoResult && settings ? (
                  <ProjectInfoPane
                    result={projectInfoResult}
                    sessionKey={sessionId ?? 'new-buffer'}
                    settings={settings}
                    modelName={selectedProfile?.name ?? effectiveProModel}
                    projectRoot={project.root}
                    changedPaths={fileChangeDigest.paths}
                    changedRanges={fileChangeDigest.ranges}
                    roundPaths={activeRound ? activeRound.paths : null}
                    roundRanges={activeRound ? activeRound.ranges : null}
                    roundChangeIds={activeRound ? activeRound.changeIds : null}
                    view={projectInfoView}
                    onViewChange={setProjectInfoView}
                    onSettingsSaved={setSettings}
                    onResult={(result) =>
                      updateWorkspace(project.root, (current) => ({
                        ...current,
                        projectInfoResult: result
                      }))
                    }
                    onOpenFile={(path) => void openFile(path)}
                    onToast={toast}
                    focus={infoFocus}
                    onLocateVersion={locateVersion}
                    onOpenHistory={(entries) => void openHistoryLog(entries)}
                    foreignChanges={foreignNotices}
                    onSwitchProject={(root) => void switchProject(root)}
                  />
                ) : (
                  <div className="pi-loading">
                    <Loader2 size={14} className="spinning" />
                    {tr('正在读取变更信息…')}
                  </div>
                )
              ) : paneTab === 'diff' && diff ? (
                <DiffPane
                  request={diff}
                  onClose={() => dismissSubPane()}
                  onApply={applyDiff}
                  onError={(message) => toast(message, 'error')}
                />
              ) : paneTab === 'file-info' && fileInfo ? (
                <FileInfoPane
                  stat={fileInfo.stat}
                  onClose={() => dismissSubPane()}
                  onToast={toast}
                />
              ) : (
                <EditorPane
                  tabs={tabs}
                  activePath={activePath}
                  hasProject={Boolean(project)}
                  onActivate={(path) => {
                    // 手动切标签后不再追着上一次的定位行跳。
                    setEditorReveal(null)
                    updateWorkspace(project?.root ?? null, (current) => ({
                      ...current,
                      activePath: path
                    }))
                  }}
                  onClose={closeTab}
                  onChange={(path, value) =>
                    updateWorkspace(project?.root ?? null, (current) => ({
                      ...current,
                      tabs: current.tabs.map((tab) =>
                        tab.path === path ? { ...tab, content: value } : tab
                      )
                    }))
                  }
                  onOpenFolder={() => void openProject()}
                  onClosePane={() => setEditorOpen(false)}
                  hideTabs
                  reveal={editorReveal}
                />
              )}
              </div>
            </div>
          </>
        ) : null}
      </div>

      {debugMode && debugOpen ? (
        <DebugDrawer onClose={() => setDebugOpen(false)} onToast={toast} />
      ) : null}

      <footer className="statusbar">
        <span className="status-item">
          <MessageSquare size={12} />
          {project ? project.root : '未打开项目'}
        </span>
        <span className="status-spacer" />
        {activeFile ? (
          <span className="status-item">
            {activeFile.path}
            {activeFile.content !== activeFile.savedContent ? ' *' : ''}
          </span>
        ) : null}
        <span className="status-item">
          {runStates.length ? `${runStates.length} 个问答进行中` : '就绪'}
        </span>
      </footer>

      {retrievalDialogOpen && sessionId ? (
        <RetrievalBufferDialog
          sessionId={sessionId}
          projectRoot={project?.root ?? null}
          onClose={() => setRetrievalDialogOpen(false)}
        />
      ) : null}

      {viewingCollected ? (
        <CollectedAnswerDialog
          entry={viewingCollected}
          onClose={() => setViewingCollected(null)}
          onRemove={(entry) => void removeCollected(entry)}
          onOpenSource={(entry) => void openCollectedSource(entry)}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsDialog
          settings={settings}
          projectRoot={project?.root ?? null}
          initialPage={settingsInitialPage}
          uiPlugins={uiPlugins}
          activeChatPluginId={activeChatPluginId}
          onUiPluginsChange={setUiPlugins}
          onActiveChatPluginChange={selectChatPlugin}
          onPreview={(patch) => setAppearancePreview((prev) => ({ ...prev, ...patch }))}
          onClose={() => {
            setAppearancePreview({})
            setSettingsInitialPage('main')
            setSettingsOpen(false)
          }}
          onSaved={(saved) => {
            setSettings(saved)
            setAppearancePreview({})
            setSettingsInitialPage('main')
            setSettingsOpen(false)
            toast(tr('设置已保存'), 'success')
          }}
        />
      ) : null}

      {projectSettingsOpen && project && settings ? (
        <ProjectSettingsDialog
          projectRoot={project.root}
          projectName={project.name}
          settings={settings}
          onSettingsSaved={setSettings}
          onClose={() => setProjectSettingsOpen(false)}
        />
      ) : null}

      {projectCompareVersion && project?.root ? (
        <ProjectCompareDialog
          projectRoot={project.root}
          version={projectCompareVersion}
          onView={(row) => {
            void openProjectCompareFile(row)
          }}
          onClose={() => setProjectCompareVersion(null)}
        />
      ) : null}

      {approval ? (
        <ApprovalDialog
          request={approval}
          onDecide={decideApproval}
          onDisableWriteConfirm={disableWriteConfirm}
        />
      ) : null}

      {contactOpen ? (
        <div className="modal-backdrop" onClick={() => setContactOpen(false)}>
          <div className="modal contact-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">
                <MessageSquare size={16} />
                <span>{tr('联系我们')}</span>
              </div>
              <button className="icon-btn" onClick={() => setContactOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="contact-body">
              <div className="contact-chat">
                {contactLoading ? (
                  <div className="contact-empty">{tr('正在加载会话…')}</div>
                ) : contactMessages.length === 0 ? (
                  <div className="contact-empty">
                    {tr('还没有消息。写下你的问题或合作意向，我们会在这里回复你。')}
                  </div>
                ) : (
                  contactMessages.map((item) => (
                    <div
                      key={`${item.role}-${item.id}`}
                      className={`contact-msg ${item.role === 'USER' ? 'user' : 'admin'}`}
                    >
                      {item.content ? (
                        <div className="contact-bubble">{item.content}</div>
                      ) : null}
                      {item.images?.length ? (
                        <div className="contact-bubble-images">
                          {item.images.map((url) => (
                            <button
                              key={url}
                              type="button"
                              className="contact-thumb"
                              title={tr('查看大图')}
                              onClick={() => setContactPreview(url)}
                            >
                              <img src={url} alt={tr('图片')} loading="lazy" />
                              <span className="contact-zoom-hint">
                                <ZoomIn size={18} />
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div className="contact-time">
                        {contactTime(item.createdAt)}
                        {item.role === 'ADMIN'
                          ? ` · ${item.adminName || tr('客服')}`
                          : item.category
                            ? ` · ${tr(contactCategoryLabel(item.category))}`
                            : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
              {/* 分类始终可选：每条消息都按当前选中项发送，发完保留选择方便连发 */}
              <label>{tr('问题分类')}</label>
              <div className="contact-categories" role="group" aria-label={tr('问题分类')}>
                {CONTACT_CATEGORY_OPTIONS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={contactCategory === value ? 'active' : ''}
                    onClick={() => setContactCategory(value)}
                  >
                    {tr(label)}
                  </button>
                ))}
              </div>
              {contactImages.length ? (
                <div className="contact-attachments">
                  {contactImages.map((image) => (
                    <div className="contact-attachment" key={image.id}>
                      <button
                        type="button"
                        className="contact-attachment-preview"
                        title={tr('查看大图')}
                        onClick={() => setContactPreview(image.preview)}
                      >
                        <img src={image.preview} alt={image.name} />
                        <span className="contact-zoom-hint">
                          <ZoomIn size={16} />
                        </span>
                      </button>
                      <button
                        type="button"
                        className="contact-attachment-remove"
                        title={tr('移除图片')}
                        disabled={contactSending}
                        onClick={(event) => {
                          event.stopPropagation()
                          setContactImages((prev) =>
                            prev.filter((item) => item.id !== image.id)
                          )
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="contact-input">
                <input
                  ref={contactFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  hidden
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                    // 清空 value：同一张图删掉后再选一次也要能触发 change
                    event.target.value = ''
                    if (files.length) {
                      void appendContactImages(files)
                    }
                  }}
                />
                <button
                  type="button"
                  className="icon-btn contact-attach-btn"
                  title={tr('添加图片（也可直接粘贴截图）')}
                  disabled={contactSending}
                  onClick={() => contactFileRef.current?.click()}
                >
                  <ImagePlus size={16} />
                </button>
                <textarea
                  id="contact-message"
                  autoFocus
                  maxLength={2000}
                  value={contactMessage}
                  placeholder={tr('输入消息，Enter 发送，Shift+Enter 换行')}
                  onChange={(event) => {
                    setContactMessage(event.target.value)
                    setContactError('')
                  }}
                  onPaste={(event) => {
                    // 截图粘贴：有图片文件就只收图片，普通文本照常粘贴
                    const files = Array.from(event.clipboardData.files).filter((file) =>
                      file.type.startsWith('image/')
                    )
                    if (files.length) {
                      event.preventDefault()
                      void appendContactImages(files)
                    }
                  }}
                  onKeyDown={(event) => {
                    // Enter 直接发、Shift+Enter 换行；中文输入法组字中的 Enter 不能当发送
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      void sendContactMessage()
                    }
                  }}
                />
                <button
                  className="btn primary"
                  disabled={
                    contactSending || (!contactMessage.trim() && contactImages.length === 0)
                  }
                  onClick={() => void sendContactMessage()}
                >
                  {contactSending ? tr('发送中…') : tr('发送')}
                </button>
              </div>
              <div className="contact-meta">
                <span>
                  {contactRemaining === null
                    ? tr('每个客户端每天最多发送 3 条消息')
                    : tfr(`今天还可发送 ${contactRemaining} 条`)}
                </span>
                <span>
                  {contactImages.length
                    ? tfr(`${contactImages.length} / ${CONTACT_MAX_IMAGES} 张图片 · `)
                    : ''}
                  {contactMessage.length} / 2000
                </span>
              </div>
              {contactError ? <div className="contact-error">{contactError}</div> : null}
              <button
                className="contact-about-link"
                onClick={() => {
                  setContactOpen(false)
                  setAboutOpen(true)
                }}
              >
                {tr('关于 Deep9999')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {contactPreview ? (
        <div className="contact-preview" onClick={() => setContactPreview(null)}>
          <img src={contactPreview} alt={tr('图片')} onClick={(event) => event.stopPropagation()} />
          <button
            type="button"
            className="icon-btn contact-preview-close"
            title={tr('关闭')}
            onClick={() => setContactPreview(null)}
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {aboutOpen ? (
        <div className="modal-backdrop" onClick={() => setAboutOpen(false)}>
          <div className="modal about-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">
                <Info size={16} />
                <span>{tr('关于 Deep9999')}</span>
              </div>
              <button className="icon-btn" onClick={() => setAboutOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="about-body">
              <div className="welcome-logo small">D9</div>
              <p>{tr('Deep9999 AI 编程工作台 · 桌面版')}</p>
              <div className="about-versions">
                <span>Electron {window.api.app.versions.electron}</span>
                <span>Chromium {window.api.app.versions.chrome}</span>
                <span>Node {window.api.app.versions.node}</span>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {purgeBusy ? (
        <div className="busy-overlay">
          <div className="busy-box">
            <Loader2 size={18} className="spin" />
            <span>{purgeBusy}</span>
          </div>
        </div>
      ) : null}

      <ConfirmDialogHost />

      <div className="toasts">
        {toasts.map((item) => (
          <div key={item.id} className={`toast ${item.tone}`}>
            {item.text}
          </div>
        ))}
      </div>
    </div>
  )
}
