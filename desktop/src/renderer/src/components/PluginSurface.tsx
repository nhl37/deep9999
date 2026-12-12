import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import type {
  AppLanguage,
  AppSettings,
  AppTheme,
  ChatAttachment,
  CompressionRecord,
  RequestTextPair,
  StoredFileChange,
  UiPluginAppearance,
  UiPluginContext,
  UiPluginInfo,
  UiPluginMessage,
  UiPluginPermission,
  UiPluginProjectPanelContext,
  UiPluginSlot
} from '@shared/types'
import { isProfileConfigured } from '@shared/model-config'
import { THEME_CHANGE_EVENT } from '@shared/theme'
import type { AskWriteTarget } from '@shared/types'
import type { ChatItem, OpenFileHandler, OpenFileTarget, Toast } from '../types'
import { setComposerInsert } from '../composer-bridge'

/** 插件聊天页需要的宿主能力；缺省时插件只能使用基础 API。 */
export interface PluginRichBridge {
  settings: AppSettings
  compactions: CompressionRecord[]
  historyTokens: number
  previewNotice: { title: string; detail: string } | null
  activeAnswers: Array<{ runId: string; question: string }>
  editorOpen: boolean
  collectedAnswerIds: string[]
  focusMessageAt: { createdAt: number; token: number } | null
  hasProject: boolean
  onSend: (
    text: string,
    attachments: ChatAttachment[],
    answeringAsk?: boolean,
    responseStyle?: 'rigorous' | 'creative',
    selectionOnly?: boolean,
    writeConfirmed?: boolean
  ) => Promise<boolean>
  onStop: () => void
  onNewChat: () => void
  onReturn: (runId: string) => void
  onSettingsChange: (settings: AppSettings) => void
  onOpenFolder: () => void
  onToggleEditor: () => void
  onApplyCode: (path: string, code: string) => void
  onApplyFileChange: (change: StoredFileChange) => void
  onFileChangeView: (change: StoredFileChange) => void
  onCompareCurrent: (change: StoredFileChange, target: 'before' | 'after') => void
  onFocusProjectRound: (changes: StoredFileChange[], messageId: string) => void
  onCollectAnswer: (item: ChatItem) => void
  onDeleteQa: (item: ChatItem) => void
  onEnableAssociationWrite: (target: AskWriteTarget) => void
  requestDiff: (sessionId: string) => Promise<RequestTextPair | null>
  /** 打开指定的右侧面板插件标签；插件不存在时返回 false。 */
  openPanel: (pluginId: string) => boolean
  distillManual: (root: string, question: string, answer: string) => Promise<unknown>
  attachments: {
    pick: (root: string | null) => Promise<unknown>
    readPaths: (paths: string[], root: string | null) => Promise<unknown>
    readImage: (dataUrl: string) => Promise<unknown>
    readClipboard: (root: string | null) => Promise<unknown>
  }
  tests: { onEvent: (callback: (event: unknown) => void) => () => void }
}

interface PluginSurfaceProps {
  plugin: UiPluginInfo
  slot: UiPluginSlot
  theme: AppTheme
  language: AppLanguage
  project: { name: string; root: string } | null
  sessionId: string | null
  messages: ChatItem[]
  streaming: boolean
  /** 默认聊天页被替换时，让设置页的「让 AI 配置」仍能写进插件输入框。 */
  rich?: PluginRichBridge
  onSend: (
    text: string,
    attachments?: ChatAttachment[],
    answeringAsk?: boolean,
    responseStyle?: 'rigorous' | 'creative',
    selectionOnly?: boolean,
    writeConfirmed?: boolean
  ) => Promise<boolean>
  onOpenFile: OpenFileHandler
  onToast: (text: string, tone?: Toast['tone']) => void
  /** 右侧面板插件请求关闭自身：由宿主把该插件标签从标签栏隐藏。 */
  onClosePanel?: () => void
  /** 系统「变更信息」面板的宿主状态快照；仅 system 面板插件会用到。 */
  projectPanel?: UiPluginProjectPanelContext
  /** 面板里点修改记录 → 左侧归档日志定位。 */
  onOpenHistoryLog?: (entries: unknown[]) => void
  /** 面板里点版本按钮 → 左侧版本列表定位。 */
  onLocateVersion?: (versionId: string) => void
  /** 面板里点关联项目 → 切换项目。 */
  onSwitchProject?: (root: string) => void
}

interface PluginRequest {
  source: 'deep9999-plugin'
  apiVersion: 1
  instanceId: string
  type: 'ready' | 'request'
  requestId?: string
  method?: string
  params?: unknown
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^(?:[A-Za-z]*Error: )/, '')
}

function isPluginRequest(value: unknown): value is PluginRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const message = value as Partial<PluginRequest>
  return (
    message.source === 'deep9999-plugin' &&
    message.apiVersion === 1 &&
    (message.type === 'ready' || message.type === 'request')
  )
}

/** 插件只能访问当前项目的普通相对路径，不能借宿主 IPC 读取任意绝对路径。 */
function projectPathOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || value.includes('\\')) {
    throw new Error('文件路径必须是当前项目内的相对路径')
  }
  const path = value.trim()
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) {
    throw new Error('不能读取项目外的绝对路径')
  }
  const parts = path.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('文件路径不能包含空段、点或 ..')
  }
  return path
}

/** 只把模型配置发给插件，API Key 换成占位符；插件永远拿不到真实密钥。 */
function sanitizeSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    skillToolGrants: {},
    // 自定义工具可能带 Authorization 等密钥，不向插件页面下发配置本体。
    customTools: [],
    profiles: settings.profiles.map((profile) => ({
      ...profile,
      apiKey: isProfileConfigured(settings, profile) ? 'plugin-placeholder' : ''
    }))
  }
}

function toPluginMessage(item: ChatItem): UiPluginMessage {
  return {
    id: item.id,
    role: item.role,
    roleName: item.roleName,
    content: item.content,
    reasoning: item.reasoning,
    tools: item.tools.map((tool) => ({ ...tool })),
    fileChanges: item.fileChanges,
    attachments: item.attachments,
    images: item.images,
    notices: item.notices,
    stages: item.stages,
    streaming: item.streaming,
    error: item.error,
    cancelled: item.cancelled,
    usage: item.usage,
    cost: item.cost,
    modelCalls: item.modelCalls,
    aux: item.aux,
    askUser: item.askUser,
    finishReason: item.finishReason,
    meta: item.meta,
    createdAt: item.createdAt
  }
}

export default function PluginSurface({
  plugin,
  slot,
  theme,
  language,
  project,
  sessionId,
  messages,
  streaming,
  rich,
  onSend,
  onOpenFile,
  onToast,
  onClosePanel,
  projectPanel,
  onOpenHistoryLog,
  onLocateVersion,
  onSwitchProject
}: PluginSurfaceProps): React.JSX.Element {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const loadedRef = useRef(false)
  const [instanceId] = useState(() => crypto.randomUUID())
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reloadToken, setReloadToken] = useState(0)
  const permissions = useMemo(() => new Set(plugin.permissions), [plugin.permissions])
  const hasPermission = useCallback(
    (permission: UiPluginPermission): void => {
      if (!permissions.has(permission)) {
        throw new Error(`插件未声明 ${permission} 权限`)
      }
    },
    [permissions]
  )

  /**
   * 宿主外观接口：把当前主题的全部 CSS 变量读出来交给插件。
   * 读的是 html[data-theme] 生效后的计算值，所以必须等 applyTheme 写完之后再取，
   * 这里订阅 THEME_CHANGE_EVENT（applyTheme 会先改属性再派发），深浅色切换不会读到旧值。
   */
  const [appearance, setAppearance] = useState<UiPluginAppearance>()
  /** 插件 iframe 只有聊天面板那么大，真实窗口尺寸由宿主下发，预览类插件才能按原画布渲染。 */
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))
  useEffect(() => {
    const onResize = (): void => setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    if (!permissions.has('ui.theme')) {
      setAppearance(undefined)
      return
    }
    const collect = (): UiPluginAppearance => {
      const rootStyle = getComputedStyle(document.documentElement)
      const bodyStyle = getComputedStyle(document.body)
      const vars: Record<string, string> = {}
      for (let index = 0; index < rootStyle.length; index += 1) {
        const name = rootStyle[index]
        if (name.startsWith('--')) {
          vars[name] = rootStyle.getPropertyValue(name).trim()
        }
      }
      return {
        theme,
        vars,
        fontFamily: bodyStyle.fontFamily,
        fontSize: bodyStyle.fontSize,
        lineHeight: bodyStyle.lineHeight,
        colorScheme: rootStyle.colorScheme
      }
    }
    const refresh = (): void => setAppearance(collect())
    refresh()
    window.addEventListener(THEME_CHANGE_EVENT, refresh)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, refresh)
  }, [permissions, theme])

  const context = useMemo<UiPluginContext>(() => {
    const canReadChat = permissions.has('chat.read')
    return {
      apiVersion: 1,
      instanceId,
      slot,
      theme,
      ...(appearance ? { appearance } : {}),
      viewport: { width: viewport.width, height: viewport.height },
      language,
      streaming,
      project: permissions.has('project.read') && project ? { ...project } : null,
      hasProject: rich?.hasProject ?? Boolean(project),
      sessionId: canReadChat ? sessionId : null,
      messages: canReadChat ? messages.map(toPluginMessage) : undefined,
      settings: canReadChat && rich ? sanitizeSettings(rich.settings) : undefined,
      compactions: canReadChat ? rich?.compactions : undefined,
      historyTokens: canReadChat ? rich?.historyTokens : undefined,
      previewNotice: canReadChat ? (rich?.previewNotice ?? null) : undefined,
      activeAnswers: canReadChat ? rich?.activeAnswers : undefined,
      editorOpen: canReadChat ? rich?.editorOpen : undefined,
      collectedAnswerIds: canReadChat ? rich?.collectedAnswerIds : undefined,
      focusMessageAt: canReadChat ? (rich?.focusMessageAt ?? null) : undefined,
      projectPanel: permissions.has('project.read') ? projectPanel : undefined
    }
  }, [
    appearance,
    instanceId,
    language,
    messages,
    permissions,
    project,
    projectPanel,
    rich,
    sessionId,
    slot,
    streaming,
    theme,
    viewport
  ])
  const contextRef = useRef(context)
  contextRef.current = context

  const post = useCallback((message: Record<string, unknown>): void => {
    // 沙箱 iframe 是 opaque origin，不能用固定 origin；event.source 与 instanceId 共同校验回程。
    iframeRef.current?.contentWindow?.postMessage(message, '*')
  }, [])

  const sendInit = useCallback((): void => {
    post({
      source: 'deep9999-host',
      apiVersion: 1,
      type: 'init',
      instanceId,
      payload: contextRef.current
    })
  }, [instanceId, post])

  const handleRequest = useCallback(
    async (request: PluginRequest): Promise<void> => {
      if (request.type === 'ready') {
        sendInit()
        return
      }
      const requestId = request.requestId
      if (typeof requestId !== 'string' || !requestId || requestId.length > 100) {
        return
      }
      const params = (request.params ?? {}) as Record<string, unknown>
      try {
        const result = await (async (): Promise<unknown> => {
          switch (request.method) {
            case 'context.get':
              return contextRef.current
            case 'chat.send': {
              hasPermission('chat.send')
              if (typeof params['text'] !== 'string' || !params['text'].trim()) {
                throw new Error('chat.send 需要非空 text')
              }
              if (params['text'].length > 200_000) {
                throw new Error('单条插件消息不能超过 200000 字符')
              }
              const attachments = Array.isArray(params['attachments'])
                ? (params['attachments'].slice(0, 20) as ChatAttachment[])
                : []
              const style = params['responseStyle']
              if (style !== undefined && style !== 'rigorous' && style !== 'creative') {
                throw new Error('responseStyle 只支持 rigorous、creative')
              }
              return {
                accepted: await onSend(
                  params['text'].trim(),
                  attachments,
                  params['answeringAsk'] === true,
                  style as 'rigorous' | 'creative' | undefined,
                  params['selectionOnly'] === true,
                  params['writeConfirmed'] === true
                )
              }
            }
            case 'chat.stop':
              hasPermission('chat.send')
              rich?.onStop()
              return true
            case 'chat.new':
              hasPermission('chat.send')
              rich?.onNewChat()
              return true
            case 'chat.return': {
              hasPermission('chat.manage')
              if (typeof params['runId'] !== 'string' || !params['runId']) {
                throw new Error('chat.return 需要 runId')
              }
              rich?.onReturn(params['runId'])
              return true
            }
            case 'chat.setProfile': {
              hasPermission('settings.write')
              if (typeof params['profileId'] !== 'string' || !params['profileId']) {
                throw new Error('chat.setProfile 需要 profileId')
              }
              const current = await window.api.settings.get()
              const saved = await window.api.settings.save({
                ...current,
                selectedProfileId: params['profileId']
              })
              rich?.onSettingsChange(saved)
              return sanitizeSettings(saved)
            }
            case 'chat.collectAnswer': {
              hasPermission('chat.manage')
              const item = messages.find((entry) => entry.id === params['messageId'])
              if (!item) {
                throw new Error('找不到要收录的回答')
              }
              rich?.onCollectAnswer(item)
              return true
            }
            case 'chat.deleteQa': {
              hasPermission('chat.manage')
              const item = messages.find((entry) => entry.id === params['messageId'])
              if (!item) {
                throw new Error('找不到要删除的问答')
              }
              rich?.onDeleteQa(item)
              return true
            }
            case 'chat.enableAssociationWrite': {
              hasPermission('chat.manage')
              const target = params['target']
              if (!target || typeof target !== 'object') {
                throw new Error('chat.enableAssociationWrite 需要 target')
              }
              rich?.onEnableAssociationWrite(target as AskWriteTarget)
              return true
            }
            case 'chat.requestDiff': {
              hasPermission('buffer.read')
              if (!rich) {
                throw new Error('宿主未提供对比缓冲能力')
              }
              const targetSession =
                typeof params['sessionId'] === 'string' && params['sessionId']
                  ? params['sessionId']
                  : sessionId
              if (!targetSession) {
                throw new Error('当前没有可对比的会话')
              }
              return rich.requestDiff(targetSession)
            }
            case 'project.rulesGet': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.projectPrompt.read(project.root)
            }
            case 'project.rulesSave': {
              hasPermission('project.notes')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.projectPrompt.save(project.root, String(params['text'] ?? ''))
            }
            case 'project.readFile': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              const path = projectPathOf(params['path'])
              return window.api.project.readFile(path, project.root)
            }
            case 'project.infoOverview': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.readInfo(project.root)
            }
            case 'project.stat': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.stat(projectPathOf(params['path']), project.root)
            }
            case 'project.outline': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.outline(projectPathOf(params['path']), project.root)
            }
            case 'project.fileGraph': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.fileGraph(projectPathOf(params['path']), project.root)
            }
            case 'project.fileHistory': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.fileHistory(projectPathOf(params['path']), project.root)
            }
            case 'project.symbolChain': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              if (typeof params['symbol'] !== 'string' || !params['symbol']) {
                throw new Error('project.symbolChain 需要 symbol')
              }
              return window.api.project.symbolChain(
                projectPathOf(params['path']),
                params['symbol'],
                project.root
              )
            }
            case 'project.historyAll': {
              hasPermission('project.read')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.historyAll(project.root)
            }
            case 'modificationLog.list': {
              hasPermission('project.read')
              const query = typeof params['query'] === 'string' ? params['query'] : ''
              const limit = typeof params['limit'] === 'number' ? params['limit'] : 500
              return window.api.modificationLog.list(query, limit, project?.root ?? null)
            }
            case 'settings.getProjectInfo': {
              hasPermission('project.read')
              return (await window.api.settings.get()).projectInfo
            }
            case 'settings.saveProjectInfo': {
              hasPermission('settings.write')
              const filters = params['filters']
              if (!filters || typeof filters !== 'object') {
                throw new Error('settings.saveProjectInfo 需要 filters')
              }
              const current = await window.api.settings.get()
              const saved = await window.api.settings.save({
                ...current,
                projectInfo: filters as typeof current.projectInfo
              })
              rich?.onSettingsChange(saved)
              return saved.projectInfo
            }
            case 'project.updateInfo': {
              hasPermission('project.notes')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              return window.api.project.updateInfo(project.root)
            }
            case 'ui.locateVersion': {
              hasPermission('ui.control')
              if (typeof params['versionId'] !== 'string' || !params['versionId']) {
                throw new Error('ui.locateVersion 需要 versionId')
              }
              onLocateVersion?.(params['versionId'])
              return true
            }
            case 'ui.openHistoryLog': {
              hasPermission('ui.control')
              const entries = Array.isArray(params['entries']) ? params['entries'] : []
              onOpenHistoryLog?.(entries)
              return true
            }
            case 'ui.switchProject': {
              hasPermission('ui.control')
              if (typeof params['root'] !== 'string' || !params['root']) {
                throw new Error('ui.switchProject 需要 root')
              }
              onSwitchProject?.(params['root'])
              return true
            }
            case 'ui.copyText': {
              hasPermission('ui.notify')
              if (typeof params['text'] !== 'string') {
                throw new Error('ui.copyText 需要 text')
              }
              await navigator.clipboard.writeText(params['text'].slice(0, 2_000_000))
              return true
            }
            case 'project.distillManual': {
              hasPermission('project.notes')
              if (!project) {
                throw new Error('当前没有打开项目')
              }
              if (typeof params['question'] !== 'string' || typeof params['answer'] !== 'string') {
                throw new Error('project.distillManual 需要 question 和 answer')
              }
              if (!rich) {
                throw new Error('宿主未提供手册整理能力')
              }
              return rich.distillManual(project.root, params['question'], params['answer'])
            }
            case 'requirements.read':
              return window.api.requirements.read(project?.root ?? '')
            case 'requirements.save': {
              const items = Array.isArray(params['items']) ? params['items'] : []
              return window.api.requirements.save(project?.root ?? '', items)
            }
            case 'attachments.pick':
              hasPermission('attachments.read')
              if (!rich) {
                throw new Error('宿主未提供附件能力')
              }
              return rich.attachments.pick(project?.root ?? null)
            case 'attachments.readPaths': {
              hasPermission('attachments.read')
              if (!rich) {
                throw new Error('宿主未提供附件能力')
              }
              const paths = Array.isArray(params['paths'])
                ? params['paths'].filter((item): item is string => typeof item === 'string').slice(0, 50)
                : []
              return rich.attachments.readPaths(paths, project?.root ?? null)
            }
            case 'attachments.readImage':
              hasPermission('attachments.read')
              if (!rich) {
                throw new Error('宿主未提供附件能力')
              }
              if (typeof params['dataUrl'] !== 'string') {
                throw new Error('attachments.readImage 需要 dataUrl')
              }
              return rich.attachments.readImage(params['dataUrl'])
            case 'attachments.readClipboard':
              hasPermission('attachments.read')
              if (!rich) {
                throw new Error('宿主未提供附件能力')
              }
              return rich.attachments.readClipboard(project?.root ?? null)
            case 'ui.openFile': {
              hasPermission('ui.openFile')
              const path = projectPathOf(params['path'])
              const target = params['target']
              onOpenFile(path, (target && typeof target === 'object' ? target : undefined) as OpenFileTarget | undefined)
              return true
            }
            case 'ui.applyCode': {
              hasPermission('workspace.write')
              if (typeof params['path'] !== 'string' || typeof params['code'] !== 'string') {
                throw new Error('ui.applyCode 需要 path 和 code')
              }
              rich?.onApplyCode(params['path'], params['code'])
              return true
            }
            case 'ui.applyFileChange': {
              hasPermission('workspace.write')
              const change = params['change']
              if (!change || typeof change !== 'object') {
                throw new Error('ui.applyFileChange 需要 change')
              }
              rich?.onApplyFileChange(change as StoredFileChange)
              return true
            }
            case 'ui.viewChange': {
              hasPermission('ui.control')
              const change = params['change']
              if (!change || typeof change !== 'object') {
                throw new Error('ui.viewChange 需要 change')
              }
              rich?.onFileChangeView(change as StoredFileChange)
              return true
            }
            case 'ui.compareCurrent': {
              hasPermission('ui.control')
              const change = params['change']
              if (!change || typeof change !== 'object') {
                throw new Error('ui.compareCurrent 需要 change')
              }
              const target = params['target']
              if (target !== 'before' && target !== 'after') {
                throw new Error('ui.compareCurrent 的 target 只支持 before、after')
              }
              rich?.onCompareCurrent(change as StoredFileChange, target)
              return true
            }
            case 'ui.focusProjectRound': {
              hasPermission('ui.control')
              const changes = Array.isArray(params['changes'])
                ? (params['changes'] as StoredFileChange[])
                : []
              if (typeof params['messageId'] !== 'string' || !params['messageId']) {
                throw new Error('ui.focusProjectRound 需要 messageId')
              }
              rich?.onFocusProjectRound(changes, params['messageId'])
              return true
            }
            case 'ui.openFolder':
              hasPermission('ui.control')
              rich?.onOpenFolder()
              return true
            case 'ui.toggleEditor':
              hasPermission('ui.control')
              rich?.onToggleEditor()
              return true
            case 'ui.openPanel': {
              hasPermission('ui.control')
              if (typeof params['pluginId'] !== 'string' || !params['pluginId'].trim()) {
                throw new Error('ui.openPanel 需要 pluginId')
              }
              if (!rich?.openPanel(params['pluginId'])) {
                throw new Error('找不到可打开的右侧面板插件')
              }
              return true
            }
            case 'ui.closePanel': {
              hasPermission('ui.control')
              if (slot !== 'panel.right' || !onClosePanel) {
                throw new Error('ui.closePanel 只适用于右侧面板插件')
              }
              onClosePanel()
              return true
            }
            case 'ui.notify': {
              hasPermission('ui.notify')
              if (typeof params['text'] !== 'string' || !params['text'].trim()) {
                throw new Error('ui.notify 需要非空 text')
              }
              const tone = params['tone']
              if (tone !== undefined && tone !== 'info' && tone !== 'success' && tone !== 'error') {
                throw new Error('ui.notify 的 tone 只支持 info、success、error')
              }
              onToast(params['text'].slice(0, 500), tone ?? 'info')
              return true
            }
            case 'ui.getTheme': {
              hasPermission('ui.theme')
              if (!appearance) {
                throw new Error('宿主外观暂不可用')
              }
              return appearance
            }
            case 'storage.get': {
              const key = params['key']
              if (typeof key !== 'string' || !key) {
                throw new Error('storage.get 需要 key')
              }
              return window.api.uiPlugins.dataGet(plugin.id, key)
            }
            case 'storage.set': {
              const key = params['key']
              if (typeof key !== 'string' || !key) {
                throw new Error('storage.set 需要 key')
              }
              await window.api.uiPlugins.dataSet(plugin.id, key, params['value'] ?? null)
              return true
            }
            case 'roles.list':
              return window.api.uiPlugins.rolesList(plugin.id)
            case 'roles.add': {
              const role = params['role']
              if (!role || typeof role !== 'object' || Array.isArray(role)) {
                throw new Error('roles.add 需要 role 对象')
              }
              return window.api.uiPlugins.roleAdd(
                plugin.id,
                role as {
                  name: string
                  description?: string
                  prompt: string
                  promptEn?: string
                  tools?: string[]
                }
              )
            }
            case 'roles.remove': {
              const roleId = params['id']
              if (typeof roleId !== 'string' || !roleId) {
                throw new Error('roles.remove 需要 id')
              }
              await window.api.uiPlugins.roleRemove(plugin.id, roleId)
              return true
            }
            default:
              throw new Error(`不支持的插件 API：${String(request.method)}`)
          }
        })()
        post({
          source: 'deep9999-host',
          apiVersion: 1,
          type: 'response',
          instanceId,
          requestId,
          result
        })
      } catch (error) {
        post({
          source: 'deep9999-host',
          apiVersion: 1,
          type: 'response',
          instanceId,
          requestId,
          error: errorText(error)
        })
      }
    },
    [appearance, hasPermission, instanceId, messages, onClosePanel, onLocateVersion, onOpenFile, onOpenHistoryLog, onSend, onSwitchProject, onToast, permissions, post, project, rich, sendInit, sessionId, slot]
  )
  const requestHandlerRef = useRef(handleRequest)
  requestHandlerRef.current = handleRequest

  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      if (event.source !== iframeRef.current?.contentWindow) {
        return
      }
      const message: unknown = event.data
      if (!isPluginRequest(message) || message.instanceId !== instanceId) {
        return
      }
      void requestHandlerRef.current(message)
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [instanceId])

  // 合并高频流式上下文：每个 token 都整包 postMessage 会明显拖慢长会话。
  const contextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!loadedRef.current) {
      return
    }
    if (contextTimerRef.current) {
      clearTimeout(contextTimerRef.current)
    }
    contextTimerRef.current = setTimeout(() => {
      contextTimerRef.current = null
      post({
        source: 'deep9999-host',
        apiVersion: 1,
        type: 'event',
        instanceId,
        event: 'context.changed',
        payload: context
      })
    }, 80)
    return () => {
      if (contextTimerRef.current) {
        clearTimeout(contextTimerRef.current)
        contextTimerRef.current = null
      }
    }
  }, [context, instanceId, post])

  useEffect(() => {
    if (!rich || slot !== 'chat.main') {
      return
    }
    setComposerInsert((text) => {
      post({
        source: 'deep9999-host',
        apiVersion: 1,
        type: 'event',
        instanceId,
        event: 'composer.insert',
        payload: { text }
      })
    })
    return () => setComposerInsert(null)
  }, [instanceId, post, rich, slot])

  useEffect(() => {
    if (!rich || !permissions.has('tests.read')) {
      return
    }
    return rich.tests.onEvent((payload) => {
      post({
        source: 'deep9999-host',
        apiVersion: 1,
        type: 'event',
        instanceId,
        event: 'tests.event',
        payload
      })
    })
  }, [instanceId, permissions, post, rich])

  const src = useMemo(() => {
    const entry = plugin.entry.split('/').map(encodeURIComponent).join('/')
    // slot 通过查询串传给插件，便于同一个入口页区分自己渲染在聊天主区还是右侧面板。
    return `d9-plugin://${plugin.id}/${entry}?instanceId=${encodeURIComponent(instanceId)}&slot=${encodeURIComponent(slot)}`
  }, [instanceId, plugin.entry, plugin.id, slot])

  return (
    <div className="plugin-surface">
      <iframe
        key={reloadToken}
        ref={iframeRef}
        className="plugin-frame"
        src={src}
        title={`${plugin.name} · ${slot}`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        onLoad={() => {
          loadedRef.current = true
          setStatus('ready')
          sendInit()
        }}
        onError={() => {
          loadedRef.current = false
          setStatus('error')
        }}
      />
      {status === 'loading' ? (
        <div className="plugin-status">
          <Loader2 size={16} className="spinning" />
          <span>正在加载插件…</span>
        </div>
      ) : null}
      {status === 'error' ? (
        <div className="plugin-status plugin-status-error">
          <span>插件页面加载失败。请检查入口文件与静态资源路径。</span>
          <button
            className="btn ghost"
            onClick={() => {
              loadedRef.current = false
              setStatus('loading')
              setReloadToken((value) => value + 1)
            }}
          >
            <RefreshCw size={13} />
            重新加载
          </button>
        </div>
      ) : null}
    </div>
  )
}
