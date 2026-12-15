import { createHash, randomUUID } from 'node:crypto'
import { setMaxListeners } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, shell } from 'electron'
import { windowBackgroundColor } from '@shared/theme'
import type {
  AppSettings,
  ApprovalDecision,
  ApprovalInput,
  ApprovalRequest,
  AuxIO,
  AuxStep,
  AuxTurn,
  BufferSwitchRequest,
  ChatEvent,
  ChatSendRequest,
  ChatSendResponse,
  ClickRecordState,
  ClickReplayResult,
  CostBreakdown,
  ManualGuide,
  ModelCallDetail,
  ModelProfile,
  ModifyMode,
  OllamaProgress,
  ProjectDataUsage,
  ProjectCompareScope,
  ProjectFileChange,
  ProjectChainBranch,
  ProjectFileHistoryEntry,
  ProjectFileGraphView,
  ProjectInfoUpdateResult,
  ProjectOutlineView,
  ProjectSymbolChain,
  ManualDigestResult,
  ProjectNoteDigest,
  ProjectState,
  ProjectPurgeResult,
  PromptEntry,
  BufferScoring,
  BufferAction,
  Session,
  StoredFileChange,
  StoredMessage,
  StoredToolCall,
  TestPlanFile,
  TestPlanStep,
  TestRunEvent,
  TestRunSummary,
  Usage,
  VersionRollbackRequest,
  VersionSnapshotRollbackRequest,
  VersionSnapshotsRollbackRequest,
  RequestTextPair,
  WindowControlState,
  CompactReason,
  CollectedAnswerInput,
  ContactSendResponse,
  ContactThread,
  ContactCategory,
  ContactMessage,
  ContactUploadResult,
  RetrievalRound,
  AnswerRole,
  RoleDef,
  ToolView
} from '@shared/types'
import { EMPTY_USAGE } from '@shared/types'
import { extractAskFromText } from '@shared/ask-reply'
import { AUTO_COMPACT_BUFFER_TOKENS, bufferFootprintTokens } from '@shared/tokens'
import type { BrowserApprovalInput } from '@shared/browser'
import {
  cloudFallbackFor,
  getFunctionProfile,
  getMainProfile,
  isAuxiliaryFunctionDisabled,
  withInheritedApiKey
} from '@shared/model-config'
import {
  ROLE_ALL_TOOLS,
  buildMainRoleSystemPrompt,
  buildOutputFormatChangeNotice,
  buildOutputInstruction,
  defaultRoleId,
  mainRoleTurnNotice,
  outputFormatSignature,
  roleById
} from '@shared/defaults'
import { addUsage, calculateCost, sumCosts } from '@core/cost'
import { detectUnassociatedExternalProjects } from '@core/external-projects'
import { existingDirectory, firstExistingDirectory } from './project-path'
import { dismissExternalPrompt, isExternalPromptDismissed } from './external-prompts'
import { detectGitEnv, installBundledGit } from '@core/git-env'
import { setGitOverride } from '@core/git-path'
import { listPrompts } from '@core/prompts'
import {
  buildAttachmentContext,
  imageAttachments,
  normalizeIncomingAttachments,
  pickAttachments,
  readAttachmentFiles,
  readClipboardAttachments,
  readClipboardImageData
} from './attachments'
import { attachmentMeta, attachmentPrompt } from '@shared/attachments'
import { browserManager } from './browser/manager'
import {
  addPluginRole,
  getPluginData,
  installUiPlugin,
  installUiPluginFromPath,
  createUiPluginProject,
  listPluginRoles,
  listUiPlugins,
  openUiPluginFolder,
  removePluginRole,
  removeUiPlugin,
  setPluginData,
  setUiPluginEnabled
} from './ui-plugins'
import { customToolExecs, customToolNames, customToolViews, pluginToolNames } from './custom-tools'
import { pluginHostTools } from './plugin-host-tools'
import { changePathToChartData, withChartFile } from '@core/chart-data'
import { buildChangePath } from '@core/change-path'
import { changeHunks } from './change-hunks'
import {
  listRequirementsGroup,
  migrateFromSettings,
  moveRequirementsGroup,
  saveRequirementsGroup
} from './requirements'
import { readProjectPrompt, saveProjectPrompt } from './project-prompts'
import { debugLog } from '@core/debug-log'
import {
  decideBuffer,
  type ArchiveLogCandidate,
  type BufferDecision
} from '@core/buffer-router'
import { extractKeywords, type KeywordPlan } from '@core/project-analyzer'
import { buildAnalyzerRules } from '@core/project-analyzer-rules'
import { setAuxOutputLanguage } from '@core/output-language'
import { bufferTimepoints, questionIntent } from '@core/buffer-policy'
import { externallyChangedFiles, type ExternalFileCheck } from '@core/buffer-compress'
import {
  buildScanEvidenceContext,
  persistScanReport,
  scanContext,
  type ContextScanResult
} from '@core/context-scanner'
import { EngineFailure, runChat } from '@core/engine'
import { chargeCost, createCostGuard } from '@core/cost-guard'
import { fetchModelIds } from '@core/model-list'
import { openProjectDialog } from './project-dialog'
import { createReadTracker } from '@core/read-tracker'
import { refreshDirProfile } from '@core/dir-profile'
import { makeDirJudge } from '@core/dir-profile-judge'
import { allSkills, approveSkill, readSkillAudit, revokeSkill, skillViews } from '@core/skills'
import { resolveSkillExposure } from '@core/skills/exposure'
import { runCodeLocator } from '@core/skills/builtin/code-locator'
import { runSubAgent } from '@core/skills/builtin/sub-agent'
import { searchFilesAutoLocate } from '@core/search-auto-locator'
import { isReadOnlyShellCommand } from '@core/shell'
import { buildBufferDiff } from './buffer-diff'
import { lineDiff } from './line-diff'
import {
  flattenArchive,
  readRequestArchive,
  storedMessageToArchiveMessages,
  writeRequestArchive
} from './request-archive'
import {
  buildTestPlan,
  changedProjectPaths,
  describeTestPlanPreparation,
  executeTestRun,
  formatTestRunResult,
  isTypecheckCommand,
  loadTestProfileView,
  prepareTestRun,
  writeTestPlan,
  type PreparedTestRun
} from '@core/test-plan'
import { AUX_ONLY_TOOL_NAMES, RUN_VERIFY_TOOL, type LocateArgs, type ReadPolicy, type RunTestPlanArgs } from '@core/tools'
import {
  cancelRecord,
  clickScriptDir,
  isClickScriptPath,
  listClickScripts,
  probeEngine as probeClickReplay,
  readClickScript,
  removeClickScript,
  replayClicks,
  recordSessionActive,
  setClickScriptLaunch,
  startRecord,
  stopRecord
} from './click-replay'
import type { DelegatedAgentResult } from '@core/skills/types'
import type { CostGuard } from '@core/cost-guard'
import type { ReadTracker } from '@core/read-tracker'
import { ensureUserSkillsDir } from '@core/skills/user'
import { resolveMainToolNames, toolModeStaticNotice, toolModeTurnNotice } from '@core/tools/modes'
import { toolRegistry } from '@core/tools/registry'
import {
  needsRuntimeFacts,
  needsWritePermission,
  type PreflightQuestion
} from '@core/failure-preflight'
import { prepareHistory } from './history'
import { distillProjectNotes } from '@core/project-notes'
import { BUSINESS_DOC, readDoc } from '@core/project-docs'
import { projectService } from '@core/project'
import {
  hasProjectInfo,
  numberedProjectInfo,
  projectInfoStructureKey,
  readProjectInfoResult,
  updateProjectInfo
} from '@core/project-info'
import { buildOutline } from '@core/file-outline'
import { buildProjectIndex } from '@core/code-index'
import { buildCallChains, type ChainBranch } from '@core/call-chain'
import { forgetProjectArchive, mergeFileHistory, readFileHistory } from './project-history'
import { projectDataUsage, purgeProjectData } from './project-purge'
import { listProjectCompare, readProjectCompareFile } from './project-compare'
import { userDataPath } from '@core/store'
import {
  cancelOllamaDownload,
  deployOllama,
  getOllamaDownloadState,
  getOllamaStatus,
  pullOllamaModel,
  setOllamaProgressSink
} from './ollama'
import {
  appendContextToLastUser,
  appendMessage,
  archiveSessionById,
  autoArchiveLatestWriteQa,
  compactSessionById,
  createSession,
  createSessionFromModification,
  adoptNoProjectSessions,
  deleteSessionQa,
  findSessionByFileChangeId,
  forgetProjectSessions,
  getSession,
  listAllSessions,
  listSessions,
  moveSessionToProject,
  removeSession,
  setFileChangeVersion,
  dropFileLedgerEntries,
  updateFileChangeStatus,
  updateSessionDigest,
  updateSessionExposedSkills,
  updateSessionLastPromptTokens,
  updateSessionOutputFormatSignature,
  updateSessionSendFrom,
  updateSessionSystemPromptSignature,
  updateSessionToolSignature,
  updateSessionUnreadableFiles
} from './sessions'
import {
  appendRetrievalRecord,
  listRetrievalRecords,
  removeRetrievalBuffer,
  retrievalHistoryFor
} from './retrieval-buffers'
import { checkBalanceAlert } from './balance'
import {
  addCollectedAnswer,
  listCollectedAnswers,
  removeCollectedAnswer
} from './collections'
import {
  collectSessionQaRecords,
  formatModificationLogBrief,
  getModificationLogEntry,
  listModificationLog
} from '@core/modification-log'
import {
  countVersionSummaries,
  formatVersionStoreBrief,
  getVersion,
  inspectVersionStore,
  isVersionTopic,
  listVersions,
  recordChatVersion,
  recordExternalChanges,
  rollbackSnapshot,
  rollbackSnapshots,
  rollbackVersion
} from '@core/git-versions'
import {
  forgetActiveSession,
  getSettings,
  refreshPluginRoles,
  rememberActiveSession,
  saveSettings
} from './settings'

const runs = new Map<string, { controller: AbortController; projectRoot: string | null }>()
const approvals = new Map<
  string,
  { runId: string; resolve: (decision: ApprovalDecision) => void }
>()
/** 缓冲切换确认：requestId -> 等待用户选择的 resolve 与超时定时器。 */
const bufferSwitches = new Map<
  string,
  { resolve: (useExisting: boolean) => void; timer: NodeJS.Timeout }
>()
let windowGetter: () => BrowserWindow | null = () => null

/**
 * 项目信息生成的去重表：多个问答同时首启时共用一个任务，
 * 避免两个 run 各扫一遍目录、各花一次钱。
 */
const projectInfoTasks = new Map<string, Promise<ProjectInfoUpdateResult>>()

/** 面板里的路径统一成「相对项目根、正斜杠、无 ./ 前缀」。 */
function panelPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim()
}

/** 独立业务摘要文档里跟这个符号/文件相关的条目，用于把代码和业务说法对上。 */
function businessNotesFor(root: string, keywords: string[]): string[] {
  const words = keywords.map((word) => word.trim().toLowerCase()).filter(Boolean)
  const notes: string[] = []
  for (const raw of readDoc(root, BUSINESS_DOC).split('\n')) {
    const note = raw.trim()
    if (!note.startsWith('- ')) {
      continue
    }
    const text = note.slice(2).trim()
    if (!text || text === '无') {
      continue
    }
    const lowered = text.toLowerCase()
    if (words.some((word) => lowered.includes(word))) {
      notes.push(text)
      if (notes.length >= 6) {
        break
      }
    }
  }
  return notes
}

function ensureProjectInfo(
  root: string,
  build: () => Promise<ProjectInfoUpdateResult>
): Promise<ProjectInfoUpdateResult> {
  const existing = projectInfoTasks.get(root)
  if (existing) {
    return existing
  }
  const task = build().finally(() => {
    projectInfoTasks.delete(root)
  })
  projectInfoTasks.set(root, task)
  return task
}

function window(): BrowserWindow | null {
  return windowGetter()
}

function send(channel: string, payload: unknown): void {
  const target = window()
  if (target && !target.isDestroyed()) {
    target.webContents.send(channel, payload)
  }
}

/** 窗口全屏/最大化状态：顶栏按钮的图标与文案靠它同步。 */
function windowState(): WindowControlState {
  const win = window()
  return {
    fullScreen: win?.isFullScreen() ?? false,
    maximized: win?.isMaximized() ?? false
  }
}

/**
 * 窗口状态变了（按钮、快捷键或窗口管理器改的）就推给渲染层。
 * 必须在 createWindow 里绑窗口事件后调用：那时 windowGetter 还没拿到窗口。
 */
export function broadcastWindowState(win: BrowserWindow): void {
  if (win.isDestroyed()) {
    return
  }
  win.webContents.send('window:state', {
    fullScreen: win.isFullScreen(),
    maximized: win.isMaximized()
  })
}

function sendEvent(event: ChatEvent): void {
  send('chat:event', event)
}

/**
 * 用户明确跳过的语法包：本次应用运行内不再反复弹窗，重启后会自动重试下载。
 * 不落盘，避免一次拒绝变成永久关闭。
 */
const skippedParserIds = new Set<string>()

/**
 * 语法解析器缺失时的用户确认。
 *
 * 快速扫描、关键字检索、语义定位的调用链生成都走这里：三条路必须给出同一种行为。
 * 之前这段逻辑只内联在快速扫描里，另外两条路拿不到回调，缺解析器时就静默不画调用链——
 * 主 AI 看到的结果取决于它碰巧用了哪个工具。
 */
async function confirmParserInstall(
  specs: import('@core/parser-manager').LanguageSpec[],
  emit: (event: ChatEvent) => void,
  runId: string
): Promise<boolean> {
  const pending = specs.filter((spec) => !skippedParserIds.has(spec.id))
  if (pending.length === 0) {
    return false
  }
  const labels = pending.map((spec) => spec.label).join('、')
  const totalMB = (pending.reduce((sum, spec) => sum + spec.sizeKB, 0) / 1024).toFixed(1)
  const step: AuxStep = {
    id: 'scan-parser',
    kind: 'scan',
    label: '语法解析器',
    detail: `${labels} 解析器自动下载失败，等待确认是否重试`,
    status: 'running'
  }
  emit({ type: 'aux_step', runId, step })
  let response = 1
  try {
    const result = await dialog.showMessageBox({
      type: 'question',
      buttons: ['重试下载', '跳过'],
      defaultId: 0,
      cancelId: 1,
      title: '语法解析器下载失败',
      message: `项目里的 ${labels} 代码需要语法解析器才能生成调用链，自动下载未成功。`,
      detail:
        `是否重试下载？合计约 ${totalMB} MB。跳过不影响主 AI 回答，只是本次不生成这些语言的调用链；` +
        '重启应用后会自动重试。',
      noLink: true
    })
    response = result.response
  } catch (error) {
    debugLog.info(`[调用链] 询问语法包安装失败：${String(error)}`)
  }
  if (response !== 0) {
    for (const spec of pending) {
      skippedParserIds.add(spec.id)
    }
  }
  emit({
    type: 'aux_step',
    runId,
    step: {
      ...step,
      status: response === 0 ? 'completed' : 'skipped',
      detail:
        response === 0
          ? `${labels}：用户已同意重试下载`
          : `${labels}：已跳过，本次不生成该语言调用链`
    }
  })
  return response === 0
}

/** 同一个辅助步骤的后续事件覆盖前一条（例如扫描从 running 变 completed）。 */
function upsertAuxStep(steps: AuxStep[], step: AuxStep): void {
  const index = steps.findIndex((item) => item.id === step.id)
  if (index >= 0) {
    steps[index] = step
  } else {
    steps.push(step)
  }
}

/**
 * 记一条辅助模型轮次。同一个 id 重复到达表示覆盖（同一步骤续轮），
 * 其余按到达顺序排列——界面上的「第 N 轮」就是这个顺序。
 */
function upsertAuxIo(list: AuxIO[], io: AuxIO): void {
  const index = list.findIndex((item) => item.id === io.id)
  if (index >= 0) {
    list[index] = io
  } else {
    list.push(io)
  }
}

/**
 * 把若干个轮次挂到某个步骤上并重新下发这一步。
 * 步骤可能已经以 completed 发出（扫描的结论、笔记的内容都要等子 AI 跑完才有），
 * 所以这里是以「补挂」的形式覆盖同 id 的那一条。
 */
function attachAuxIos(
  steps: AuxStep[],
  stepId: string,
  ioIds: string[],
  runId: string
): void {
  if (ioIds.length === 0) {
    return
  }
  const step = steps.find((item) => item.id === stepId)
  if (!step) {
    return
  }
  const next: AuxStep = { ...step, ioIds: [...new Set([...(step.ioIds ?? []), ...ioIds])] }
  upsertAuxStep(steps, next)
  sendEvent({ type: 'aux_step', runId, step: next })
}

/**
 * 轮次落库的单段上限。界面照常显示全文，这里只防止会话文件被逐轮原文撑爆：
 * 辅助 AI 的输入带着整段系统提示，一轮就上万字，几十轮就会让 sessions.json 翻倍。
 * 调到 60k：调试提示词时能直接复制完整输入，只有极端长轮次才会带截断标记。
 */
const AUX_IO_STORE_CHARS = 60000

function clipAuxText(text: string): string {
  return text.length > AUX_IO_STORE_CHARS
    ? `${text.slice(0, AUX_IO_STORE_CHARS)}\n…（已截断，原文 ${text.length} 字）`
    : text
}

function persistAuxIo(io: AuxIO): AuxIO {
  return {
    ...io,
    rounds: io.rounds.map((round) => ({
      ...round,
      input: clipAuxText(round.input),
      output: clipAuxText(round.output)
    }))
  }
}

/**
 * 设置里的读文件策略。只服务探索层：drillMinLines 控制骨架钻取深度。
 * 整读与否由主 AI 自己判断，不再按文件大小拦截。
 */
function readPolicyOf(settings: AppSettings): ReadPolicy {
  return {
    drillMinLines: settings.outlineDrillMinLines
  }
}

/**
 * 当前项目的写权限目录：绝对项原样保留；
 * 相对项按「项目名/子路径」解析，项目名可以是当前项目，也可以是关联项目。
 * 未配置时返回 undefined，表示不限制写入目录（读取始终不受限）。
 */
function writeAllowedRootsFor(root: string | null, settings: AppSettings): string[] | undefined {
  if (!root) {
    return undefined
  }
  const configured = settings.writeAllowPathsByProject?.[root]
  if (!configured || configured.length === 0) {
    return undefined
  }
  const projectName = root.split('/').filter(Boolean).pop() ?? ''
  const associations = projectService.getAssociations(root)
  return configured.map((item) => {
    if (item.startsWith('/')) {
      return item
    }
    const slash = item.indexOf('/')
    const head = slash >= 0 ? item.slice(0, slash) : item
    const rest = slash >= 0 ? item.slice(slash + 1) : ''
    if (projectName && head === projectName) {
      return rest ? `${root}/${rest}` : root
    }
    const assoc = associations.find((entry) => entry.name === head)
    if (assoc) {
      return rest ? `${assoc.root}/${rest}` : assoc.root
    }
    return `${root}/${item}`
  })
}

/**
 * 技能执行上下文（工具权限、审批、费用账本）。
 *
 * 抽出来是因为现在有**两个阶段**要跑辅助 AI：prepare 阶段的快速扫描定位，
 * 和执行阶段的主循环。两边的写权限、审批弹窗、费用账本必须同一套口径，
 * 否则「扫描阶段烧的钱」进不了主 AI 的费用提醒，用户看到的余额就是假的。
 */
function makeSkillToolExec(options: {
  runId: string
  settings: AppSettings
  projectRoot: string | null
  costGuard: CostGuard
  signal: AbortSignal
  /** 事件出口。调用方传自己的 emit 时，子技能的逐轮输入输出才会被记进这一轮。 */
  emit?: (event: ChatEvent) => void
}) {
  const { settings, projectRoot } = options
  return {
    runId: options.runId,
    projectRoot,
    writeAllowedRoots: writeAllowedRootsFor(projectRoot, settings),
    refreshWriteRoots: () => writeAllowedRootsFor(projectRoot, getSettings()),
    outsideWriteRoots: new Set<string>(),
    shellApprovedRoots: new Set<string>(),
    shellEnabled: settings.shellEnabled,
    shellTimeoutSec: settings.shellTimeoutSec,
    shellMaxOutputKB: settings.shellMaxOutputKB,
    maxFileReadKB: settings.maxFileReadKB,
    readPolicy: readPolicyOf(settings),
    signal: options.signal,
    emit: options.emit ?? sendEvent,
    requestApproval: (approval: ApprovalInput) => requestApproval(options.runId, approval),
    costGuard: options.costGuard,
    browserSettings: settings.browser,
    saveBrowserOrigin,
    onFileWritten: broadcastFileChanged,
    skillToolGrants: projectRoot ? settings.skillToolGrants[projectRoot] : undefined,
    saveSkillToolGrant: (qualifiedName: string, paths: string[]) =>
      saveSkillToolGrant(projectRoot, qualifiedName, paths)
  }
}

/**
 * 跨轮定位缓存。
 *
 * 同一套检索参数 + 命中的文件 hash 全未变时，结论仍然成立：直接复用上次的
 * 文件:行区间，不再启动定位子模型。实测同一目标跨轮重复定位会各付一次冷启动
 * （系统提示 + 多轮工具），缓存命中时这部分模型调用降为 0。
 * 只缓存在进程内存里，写盘改文件会让 hash 校验失效，不需要额外的失效逻辑。
 */
interface LocateCacheEntry {
  projectRoot: string
  content: string
  files: Array<{ path: string; hash: string }>
}
const LOCATE_CACHE_MAX = 40
const locateCache = new Map<string, LocateCacheEntry>()

function locateArgsKey(args: LocateArgs, projectRoot: string): string {
  const purposes = args.purposes
    .map((item) =>
      [
        item.purpose,
        item.plan ?? '',
        item.query ?? '',
        item.keywords.map((keyword) => keyword.toLowerCase()).sort().join(','),
        item.scope ?? ''
      ].join('|')
    )
    .join('||')
  return [
    projectRoot,
    args.query.trim(),
    args.keywords.map((keyword) => keyword.toLowerCase()).sort().join(','),
    args.scope ?? '',
    String(args.maxResults),
    purposes
  ].join('\n')
}

function readLocateCache(key: string, projectRoot: string): DelegatedAgentResult | null {
  const entry = locateCache.get(key)
  if (!entry) {
    return null
  }
  const valid =
    entry.projectRoot === projectRoot &&
    entry.files.length > 0 &&
    entry.files.every((file) => {
      try {
        return projectService.contentHash(file.path, projectRoot) === file.hash
      } catch {
        return false
      }
    })
  if (!valid) {
    locateCache.delete(key)
    return null
  }
  // 命中后挪到队尾，Map 的插入顺序就当作 LRU。
  locateCache.delete(key)
  locateCache.set(key, entry)
  return {
    content: entry.content,
    tools: [],
    usage: { ...EMPTY_USAGE },
    cost: calculateCost(
      EMPTY_USAGE,
      { inputPricePerMillion: 0, cachedInputPricePerMillion: 0, outputPricePerMillion: 0 },
      'locate-cache'
    ),
    modelCalls: []
  }
}

function saveLocateCache(key: string, projectRoot: string, result: DelegatedAgentResult): void {
  const locations = result.locations
  if (!locations || locations.length === 0 || !result.content.trim()) {
    return
  }
  const files: Array<{ path: string; hash: string }> = []
  for (const path of [...new Set(locations.map((item) => item.path))].slice(0, 8)) {
    try {
      files.push({ path, hash: projectService.contentHash(path, projectRoot) })
    } catch {
      // 关联项目被移除或文件已不在：这次结果不做缓存，避免用错误的 hash 复用。
      return
    }
  }
  if (files.length === 0) {
    return
  }
  if (locateCache.size >= LOCATE_CACHE_MAX) {
    const oldest = locateCache.keys().next().value
    if (oldest !== undefined) {
      locateCache.delete(oldest)
    }
  }
  locateCache.set(key, { projectRoot, content: result.content, files })
}

/** 定位子 AI 的调用器：设置里的模型、允许工具、轮数预算都在这里收口。 */
function makeLocateRunner(options: {
  settings: AppSettings
  profile: ModelProfile
  fallbackProfile?: ModelProfile
  projectRoot: string | null
  toolExec: ReturnType<typeof makeSkillToolExec>
  readTracker: ReadTracker
}): (args: LocateArgs, signal: AbortSignal) => Promise<DelegatedAgentResult> {
  return async (args, callSignal) => {
    const projectRoot = options.projectRoot
    const cacheKey = projectRoot ? locateArgsKey(args, projectRoot) : ''
    if (projectRoot && cacheKey) {
      const cached = readLocateCache(cacheKey, projectRoot)
      if (cached) {
        return cached
      }
    }
    const result = await runCodeLocator(args, {
      projectRoot: options.projectRoot,
      associates: projectService.getAssociations(options.projectRoot),
      profile: options.profile,
      fallbackProfile: options.fallbackProfile,
      allowedTools: options.settings.skillTools['code-locator'],
      toolExec: { ...options.toolExec, signal: callSignal },
      readTracker: options.readTracker,
      signal: callSignal,
      roundLimit: options.settings.maxToolRounds
    })
    if (projectRoot && cacheKey) {
      saveLocateCache(cacheKey, projectRoot, result)
    }
    return result
  }
}

/**
 * 自动测试恒开，每轮注入系统提示的强制指令。
 * 统一走 run_verify（本地确定性执行，零模型调用）；宿主不再重复跑一遍，
 * 只在主 AI 本轮没跑过时兜底。
 */
export function buildAutoTestNotice(language: 'zh' | 'en' = 'zh'): string {
  return language === 'en'
    ? [
        '[Auto-test · default on] Auto-test is always on, and it all goes through run_verify (local, deterministic, no AI credits). Before writing files this turn, classify the change by what it can render: (1) browser-renderable UI — an Electron app directory, a Web project whose ROOT package.json has a dev/start/serve/preview script, or a static site with index.html at the root (served by the built-in static server and opened in the local Chromium) — gets a page step and is auto-testable through it (plus the browser step, which replays .aitest/browser.json click/type flows when that file exists). Java/Python/Go services, sub-directory Web apps with neither a root package.json nor a root index.html, and embedded Chromium WebViews get no page step at all (url / cdpPort have nowhere to land) — treat them as class (3); (2) native GUI windows (Swing/JavaFX/Qt/GTK without WebView) cannot be auto-verified — never run the page step on them; (3) non-UI changes only need build; (4) mobile apps — Android (AndroidManifest.xml / build.gradle) or HarmonyOS (oh-package.json5 / build-profile.json5 / hvigorw) are auto-testable on an emulator or connected device via the device step; an iOS Swift Package (Package.swift) is auto-testable headlessly on Linux/macOS via the unit step running swift test, while an Xcode project needs macOS + Xcode and cannot be auto-verified on Linux. Decide the test route from this class before editing.',
        'After editing, call run_verify once. For class (1) and (3), pass verify:true — it runs the build first and then, only if the plan contains page / browser / device steps, runs them in the same call, with the page check reusing that build. Never call build and page separately. For class (1) also pass this turn\'s page assertions inside the page object: page.expectText (text that must appear on the first screen), page.absentText (text that must not appear), page.expect (selectors that must be visible), e.g. {verify:true, page:{expectText:["New chat"]}}. When the change targets window behavior (e.g. start fullscreen), add page.window ({"fullscreen":true} / {"maximized":true}) — it launches a visible window and asserts the real main-process state; only apps that report window state (Deep9999 launched by the check) support it, and an unreported state fails. The page object is only valid when the page step runs (ids includes page or verify:true); passing it with ids that exclude page is a parameter error. The page step only enters the plan when this turn touches UI files, so on a clean tree or a backend-only change verify may run build alone — that is a normal result: do not retry to force a page check, and do not claim the UI was verified. Fix any failed step and re-run until it passes. If .aitest/browser.json exists, verify:true also replays it after the page check; when a click/type flow is needed, write that file from the page report\'s interactive elements. This runs locally and costs no AI credits.',
        'For class (4) mobile apps: run run_verify({ ids:["device"] }) first — when .aitest/mobile/android.json or .aitest/mobile/harmony.json does not exist yet, the device step launches the app and returns the real UI tree (id / text / desc) as a snapshot instead of failing. Use that snapshot to write the test content to the file (launch / tap / input / swipe / back / wait / assert; selectors only, no coordinates), then run run_verify({ ids:["device"] }) again to execute it on the emulator or a connected device. When several devices are attached the tool has no selector for them — ask the user to keep only one connected instead of retrying. For an iOS Swift Package, call run_verify({ ids:["unit"] }) to run swift test headlessly (the Swift toolchain must be installed). If no device/toolchain is available, say plainly that it was not verified — never pretend it ran.',
        'For class (2), pass ids ["build"] only. Do not run the page step and do not claim the UI was verified. State plainly in your answer that the native GUI could not be auto-verified this turn; build plus log checks are the only local evidence available.',
        'This is the turn\'s only test: once you have called run_verify the host will not run the plan again for you. Run only build, the page step where allowed, the browser step, the device step for Android / HarmonyOS, and the unit step for an iOS Swift Package (swift test); do not run other unit / e2e / http-smoke / log-assert yourself.',
        'Only say a check passed after you have seen its real result. Do not invent or predict test results, and do not write an "auto test result" block. Test progress and results are already shown in the tab: do not restate pass counts, and do not add closing lines like "changes made; typecheck and page check passed (2/2)". Answer only with what changed or the actual conclusion.'
      ].join('\n')
    : [
        '【自动测试·AI 低成本测试】自动测试默认开启，统一走 run_verify（本地确定性执行，不耗 AI 额度）。动手写代码前，先按「本轮改动能渲染成什么」分类，再定测法：①网页类界面——「Electron 应用目录」「项目根 package.json 含 dev/start/serve/preview 的 Web」，以及「根目录有 index.html 的静态站点（无需 package.json，自查会用内置静态服务 + 本机 Chromium 打开真实页面）」——都会生成 page 步骤，可用它自动测；Java/Python/Go 服务、根目录既没有 package.json 也没有 index.html 的子目录 Web、内嵌 Chromium WebView 都拿不到 page 步骤（传 url / cdpPort 也没用），按③处理；项目有 .aitest/browser.json 时还会跑 browser 步骤回放点击/输入流程；②原生 GUI 窗口（Swing/JavaFX/Qt/GTK，无 WebView）无法自动验证，不要对它跑 page 步骤；③非界面改动只需 build；④移动端应用——Android（AndroidManifest.xml / build.gradle）或 HarmonyOS（oh-package.json5 / build-profile.json5 / hvigorw）——可用 device 步骤在模拟器/真机上自动验证；iOS 的纯 Swift Package（Package.swift）可在 Linux/macOS 上用 unit 步骤跑 swift test 做无界面验证，Xcode 工程需要 macOS + Xcode，Linux 上无法自动验证。先分类再改。',
        '改完文件只调用一次 run_verify：①③传 verify:true——它先构建，计划里有 page / browser / device 步骤才接着跑，页面用本次构建产物；不要拆成 build 一次、page 一次。①再在 page 对象里带本轮测试项：page.expectText（首屏必须出现的文案）、page.absentText（首屏不得出现的文案）、page.expect（必须可见的元素选择器），例如 {verify:true, page:{expectText:["新建会话"]}}。改到窗口行为（如启动即全屏）时加 page.window（{"fullscreen":true} / {"maximized":true}）：它以可见窗口启动并读主进程真实状态，只有会回报窗口状态的应用（自查拉起的 Deep9999）支持，取不到判失败。page 对象只在 page 步骤真的会跑时有效（ids 含 page 或 verify:true）；ids 明确不含 page 还传 page 会报参数错误。page 步骤只在本次改动涉及界面时才进计划，干净工作区或纯后端改动上 verify 可能只出构建——这是正常结果，不要为凑页面反复调用，也不要声称查过页面。项目有 .aitest/browser.json 时 verify 会在 page 后接着回放；需要点击/输入流程时，用 page 报告里的可交互元素写这个文件。哪步判失败就按那步修，修完再跑到通过。',
        '属于④移动端应用时：先调 run_verify({ ids:["device"] })——还没有 .aitest/mobile/android.json 或 .aitest/mobile/harmony.json 时，device 步骤会启动 App 并返回真实界面快照（节点 id / text / desc），不会直接判失败。用这份快照把测试内容写入对应文件（launch / tap / input / swipe / back / wait / assert，只用选择器，不用坐标），再调 run_verify({ ids:["device"] }) 在模拟器或真机上执行。连了多台设备时工具没有选择参数，先让用户只留一台，别反复重试。iOS 纯 Swift Package 调 run_verify({ ids:["unit"] }) 无界面跑 swift test（需已安装 Swift 工具链）。设备或工具链不可用就明说未验证，不要假装跑过。',
        '属于②时只传 ids:["build"]，不要跑 page 步骤，也不要声称验证过界面；在回答里明说本轮原生 GUI 无法自动验证，本地只有编译和日志这些证据。',
        '这是本轮唯一的测试：你跑过 run_verify 宿主就不再重复跑，所以别把它留给别人兜底——没跑就等于本轮没验证。你自己只跑 build、允许范围内的 page 步骤、browser 步骤、Android / HarmonyOS 的 device 步骤，以及 iOS 纯 Swift Package 的 unit（swift test），不跑其他 unit / e2e / http-smoke / log-assert。',
        '测试结果必须以工具真实返回为准，只写「已通过」之前先确认结果，不要编造或预测结果，也不要自己写「自动测试结果」段落。测试过程与结果已由选项卡展示：回答里不要再复述通过数量，也不要加「类型检查与页面自查（N/N）通过」这类收尾句，只讲改了什么或真实结论。'
      ].join('\n')
}

/**
 * 输入框「先确认再修改 / 自动分析」注入系统提示的指令。
 *
 * 方案确认走 ask_user：它会让本轮立即结束，用户点「确认修改」后的下一轮才真正动手，
 * 不会出现「方案和写盘在同一轮里抢跑」。这条规则必须显式压过默认提示词第 9 条末句
 * （写入弹窗可以代替口头确认），否则开着写入确认时模型会直接改文件、跳过方案。
 * 方案恒以 Mermaid 为主、文字最少（没有开关：画图是固定要求）。
 * 「自动分析」不注入任何提示：默认行为就是直接分析修改，多一段说明只会多花 token。
 */
export function buildModifyNotice(mode: ModifyMode, language: 'zh' | 'en' = 'zh'): string {
  if (mode === 'auto') {
    return ''
  }
  const isEn = language === 'en'
  const nodeLine = isEn
    ? '1. Explain the key nodes only (entry / input / output / location / key intermediate interfaces / intermediates / data format / UI layout); when an investigation needs a reason, keep it concise too; say nothing or as little as possible about non-key content.'
    : '1. 重点说明关键节点（入口 / 输入 / 输出 / 位置 / 关键中间接口 / 中间物 / 数据格式 / 画面排版布局）；调查问题需要说明原因时也要精炼；其余内容非重点，不说或少说。'
  const planLine = isEn
    ? 'The plan must appear in the final reply body (use Markdown for UI layout; Mermaid fenced with ```mermaid; pick the diagram type by content: gitGraph for branches/versions/commits, sequenceDiagram for call order or interactions, flowchart TD/LR for steps or conditions); draw all supplementary details into the diagram too, and use prose only as a last resort; never keep it only in the reasoning.'
    : '方案必须写在最终回答正文里（画面排版用 Markdown；Mermaid 用 ```mermaid 围栏，按内容选图型：分支/版本/提交演进用 gitGraph，调用顺序/交互用 sequenceDiagram，步骤/条件分支用 flowchart TD/LR）；所有补充说明也优先画进图里，最后才考虑文字描述；不要只写进思考过程。'
  return isEn
    ? [
        '[Modify mode · confirm first] Before any write to disk, present the plan; start editing only after the user confirms.',
        `${nodeLine} ${planLine}`,
        '3. When an intermediate is persisted data: for a new one write the data design; for a change write the change points; omit it if none applies.',
        '4. End the plan with one ask_user confirmation question with a single option "Confirm changes"; ask_user carries only the question and option — do not repeat the option in the reply body.',
        '5. Pure Q&A and read-only analysis need no plan. This rule overrides the last sentence of default rule 9: even when write confirmation is enabled, you must present the plan and wait for confirmation.',
        '6. If the plan involves deleting data or files, list all items to be deleted in the plan and confirm all of them together in the same ask_user question as rule 4 (never ask about them one by one); do not delete anything until the user explicitly agrees.'
      ].join('\n')
    : [
        '【修改方式·先确认再修改】任何写盘改动之前，先给方案，用户确认后再动手。',
        `${nodeLine}${planLine}`,
        '3. 中间物是数据保存时：新建要写清数据设计，变更要写清变更点，如果没有则不必说明。',
        '4. 方案末尾用 ask_user 提一个确认问题，且只给一个选项「确认修改」；ask_user 只放问题和选项，正文不要重复选项文字。',
        '5. 纯问答、只读分析不出方案。本规则优先于默认规范第 9 条末句：即使写入确认已开启，也必须先出方案并等确认。',
        '6. 方案里涉及数据或文件删除时，把全部待删项列进方案，并和规则 4 的确认合并成同一个 ask_user 一次性确认（不要一项一项分别问）；用户未明确同意前不得删除。'
      ].join('\n')
}

function auxTotals(steps: AuxStep[]): { usage: Usage; cost: CostBreakdown } {
  let usage: Usage = { ...EMPTY_USAGE }
  for (const step of steps) {
    if (step.usage) {
      usage = addUsage(usage, step.usage)
    }
  }
  const costs = steps
    .map((step) => step.cost)
    .filter((cost): cost is CostBreakdown => Boolean(cost))
  return { usage, cost: sumCosts(costs) }
}

/**
 * 回答上一轮确认（点 ask_user 选项）时沿用上一轮的角色。
 * 这条路径不跑用户行为判断，若按默认角色走会掉到「第一个启用的角色」（内置普通回答），
 * 角色提示词与工具清单一起换掉，确认修改反而调不到写工具。
 * 只看最后一条 assistant 消息：用户点的选项就是它给的。roleId 是老消息没有时的兜底。
 */
function inheritedAnswerRoleId(
  history: StoredMessage[],
  roles: RoleDef[],
  fallback: string
): string {
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]
    if (message.role !== 'assistant') {
      continue
    }
    const byId = roleById(roles, message.roleId)
    if (byId?.enabled) {
      return byId.id
    }
    const byName =
      message.roleName && roles.find((role) => role.enabled && role.name === message.roleName)
    if (byName) {
      return byName.id
    }
    break
  }
  return fallback
}

/**
 * 编程 / 运维角色已改由系统插件提供，id 是 `plugin:xxx:coder` 这类形式。
 * 按后缀识别，扫描闸门与本地改判都走这里，不能只认字面量 coder。
 */
function providedRoleId(roles: RoleDef[], kind: 'coder' | 'ops'): string {
  const found = roles.find((role) => role.id === kind || role.id.endsWith(`:${kind}`))
  return found?.id ?? kind
}

/** 用户对附件内容提出修改动作：本地据此判定这是项目实现修改。 */
const LOCAL_MODIFY_WORDS = /(删除|删掉|删了|去掉|去除|移除|修改|改成|改为|调整|替换|更换|重命名|隐藏|新增|添加)/
/** 运维特征词：与用户行为判断里的运维角色描述保持一致。 */
const LOCAL_OPS_WORDS =
  /(安装|卸载|升级|端口|进程|服务器|环境变量|依赖|docker|容器|防火墙|权限|日志|命令行|shell|nginx|mysql|redis)/i

/**
 * 角色选择（模型给两个候选及分数）：
 * 第一、第二分差 >2 → 选第一；否则本地加强判断；
 * 最高分 ≤6 → 沿用上一轮角色，没有则普通回答。
 * 模型没给分数时保持旧行为，直接听第一候选。
 */
function decideAnswerRole(options: {
  roleScore: number | undefined
  secondRole: AnswerRole | undefined
  secondScore: number | undefined
  modelRole: AnswerRole
  text: string
  hasAttachments: boolean
  history: StoredMessage[]
  roles: RoleDef[]
}): { role: AnswerRole; branch: string } {
  const { roleScore, secondRole, secondScore, roles, modelRole } = options
  const firstScore = roleScore ?? 0
  const runnerUpScore = secondRole ? secondScore ?? 0 : 0
  // 第一候选明显领先，直接采用。
  if (roleScore !== undefined && firstScore - runnerUpScore > 2) {
    return { role: modelRole, branch: '模型第一候选（分差 >2）' }
  }
  // 两个候选都不可靠：沿用上一轮角色，没有则普通回答。
  if (roleScore !== undefined && Math.max(firstScore, runnerUpScore) <= 6) {
    const general = roleById(roles, 'general')?.id ?? defaultRoleId(roles)
    return {
      role: inheritedAnswerRoleId(options.history, roles, general),
      branch: '最高分 ≤6，沿用上一轮角色'
    }
  }
  // 分差 ≤2 且至少一个候选可信：本地加强判断。
  let local = modelRole
  if (options.hasAttachments && LOCAL_MODIFY_WORDS.test(options.text)) {
    local = providedRoleId(roles, 'coder')
  } else if (LOCAL_OPS_WORDS.test(options.text)) {
    local = providedRoleId(roles, 'ops')
  }
  return {
    role: local,
    branch: local === modelRole ? '本地复核（维持第一候选）' : '本地加强判断'
  }
}

/** 「要不要打开项目」提问里的固定文案；主进程靠它识别上一轮是不是问过项目。 */
const PROJECT_ASK_MARK = '还没有打开项目'
const PROJECT_ASK_OPEN_DIALOG = '左上角 我自己点击 打开文件夹'
const PROJECT_ASK_PROVIDE_PATH = '我直接提供路径'
const PROJECT_ASK_SKIP = '继续不打开项目，直接回答'

type ProjectAskOption =
  | { kind: 'self' }
  | { kind: 'provide' }
  | { kind: 'skip' }
  | { kind: 'path'; path: string }

/** 识别用户点的是项目确认卡片的哪个选项；不是这张卡片的回答返回 null。 */
function matchProjectAskOption(text: string): ProjectAskOption | null {
  const value = text.trim()
  if (!value) {
    return null
  }
  if (value.startsWith(PROJECT_ASK_OPEN_DIALOG)) {
    return { kind: 'self' }
  }
  if (value.startsWith(PROJECT_ASK_PROVIDE_PATH)) {
    return { kind: 'provide' }
  }
  if (value.startsWith(PROJECT_ASK_SKIP)) {
    return { kind: 'skip' }
  }
  // 「打开 /home/...」：辅助 AI 从用户原话里摘出的候选，本地还要再校验一次。
  if (value.startsWith('打开 ') && value.length > 3) {
    return { kind: 'path', path: value.slice(3).trim() }
  }
  return null
}

/** 上一轮是不是在问「要不要打开项目」；只有这时用户手打的路径才自动打开。 */
function awaitingProjectPath(messages: Array<{ role: string; content: string }>): boolean {
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  return Boolean(lastAssistant?.content.includes(PROJECT_ASK_MARK))
}

/** 「我直接提供路径」：不调模型，回一张追问卡片等用户发路径。 */
function projectPathFollowUp(): PreflightQuestion {
  return {
    question: `${PROJECT_ASK_MARK}。把项目路径发给我，我收到就打开。`,
    options: [PROJECT_ASK_SKIP],
    auxDetail: '等待项目路径，未扫描'
  }
}

/** 「左上角 我自己点击 打开文件夹」：不弹框，只提示用户自己去左上角打开。 */
function projectSelfOpenNotice(): PreflightQuestion {
  return {
    question: `${PROJECT_ASK_MARK}。请点左上角「打开文件夹」选好项目，再重新发送你的问题；也可以先不打开，我按现有信息回答。`,
    options: [PROJECT_ASK_SKIP],
    auxDetail: '等待用户在左上角打开项目，未扫描'
  }
}

/** 辅助 AI 判断「不给项目答不好」时发出的项目确认卡片。 */
function buildProjectAskQuestion(hint?: string): PreflightQuestion {
  const hintDir = existingDirectory(hint)
  return {
    question: `${PROJECT_ASK_MARK}：这一问要看项目代码。先打开项目吗？不打开我就直接按现有信息回答。`,
    options: [
      ...(hintDir ? [`打开 ${hintDir}`] : []),
      PROJECT_ASK_OPEN_DIALOG,
      PROJECT_ASK_PROVIDE_PATH,
      PROJECT_ASK_SKIP
    ],
    auxDetail: '等待确认是否打开项目，未扫描'
  }
}

function broadcastProject(): void {
  send('project:changed', projectService.getState())
}

function broadcastFileChanged(root: string, path: string): void {
  send('project:fileChanged', { root, path } satisfies ProjectFileChange)
}

/** 让一次问答中实际写入的文件成为可回滚的版本，并回写版本 ID 到会话记录。 */
function recordTurnVersion(
  sessionId: string,
  runId: string | null,
  question: string,
  projectRoot: string | null,
  changes: StoredFileChange[]
): void {
  if (!projectRoot) {
    return
  }
  // 关联项目的改动归属各自的根：版本库、回滚与提交都必须落在文件真正所在的仓库。
  const groups = new Map<string, StoredFileChange[]>()
  for (const change of changes) {
    // 项目外写入没有对应仓库（path 是绝对路径），不参与版本快照与回滚。
    if (isAbsolute(change.path)) {
      continue
    }
    const root = change.projectRoot || projectRoot
    if (!projectService.hasProject(root)) {
      continue
    }
    const list = groups.get(root) ?? []
    list.push(change)
    groups.set(root, list)
  }
  for (const [root, group] of groups) {
    const version = recordChatVersion({ projectRoot: root, sessionId, runId, question, changes: group })
    // 图不依赖版本号，只依赖「刚写了哪些文件的哪些行」，所以放在版本判断之前。
    scheduleChangeChart(root, group)
    if (!version) {
      debugLog.info(
        `[版本] ${root} 本轮未生成版本（${group.length} 条文件修改），回滚将按文件修改记录的内容直接恢复`
      )
      continue
    }
    for (const change of group) {
      if (change.versionId === version.id) {
        setFileChangeVersion(change.id, version.id)
      }
    }
  }
  if (groups.size > 0) {
    send('version:changed', null)
  }
}

/** 索引只关心源码：改样式表、改配置改不出一条调用链来。 */
const CHART_SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|rb|php|cs)$/i

function hashText(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  }
  return (hash >>> 0).toString(36)
}

/**
 * 这一轮改动的指纹。
 *
 * 落点图固定写 `07-change-path-live.js` 一个文件，写盘是延后 1.2 秒的异步动作，
 * 所以磁盘上永远可能躺着上一轮那张图。渲染层拿这个指纹核对，对不上就继续等重算，
 * 等不到就不显示——把上一轮的图当成这一轮的，比不显示更糟。
 * 前端 `desktop/src/renderer/src/change-signature.ts` 里是同一套算法，两边必须一致。
 */
function chartSignature(changes: StoredFileChange[]): string {
  const parts = changes.map((change) => `${change.path}\u0000${hashText(change.newContent ?? '')}`).sort()
  // 用 '-' 不用 ':'：这个值要当存档文件名，Windows 上冒号非法。
  return parts.length === 0 ? '' : `${parts.length}-${hashText(parts.join('\u0001'))}`
}

const chartTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** 落点图存档保留份数：每轮一份，不限制就会在项目里越堆越多。 */
const CHART_ARCHIVE_KEEP = 40

function pruneChartArchives(dir: string): void {
  try {
    const names = readdirSync(dir).filter((name) => /^07-change-path-\d+-[a-z0-9]+\.js$/.test(name))
    if (names.length <= CHART_ARCHIVE_KEEP) {
      return
    }
    const aged = names
      .map((name) => {
        try {
          return { name, at: statSync(join(dir, name)).mtimeMs }
        } catch {
          return { name, at: 0 }
        }
      })
      .sort((a, b) => a.at - b.at)
    for (const item of aged.slice(0, aged.length - CHART_ARCHIVE_KEEP)) {
      try {
        unlinkSync(join(dir, item.name))
      } catch {
        // 删不掉不影响出图
      }
    }
  } catch {
    // 目录列不出来就算了，图仍然能用
  }
}

/**
 * 写盘后重算「这次改动落在路径的哪里」。
 *
 * 这张图不该由主 AI 决定画不画：输入就是刚写下去的文件和行号，让它参与只会多一轮
 * 工具调用加一份被转述过的数据。挂在这里，主 AI 的 token 消耗是 0。
 *
 * 代价是索引要重扫一遍，所以三条约束：
 * - 1.2 秒内的多次写盘合并成一次（连续改几个文件只扫最后一遍）；
 * - 延后 1.2 秒，不挡本轮回答的渲染；
 * - 失败只记日志——图坏了不能让版本落盘和回滚跟着坏；
 * - 项目里已经有 .chartlab/index.html 才写。写盘钩子不经过授权弹窗，
 *   不能在用户没启用图表的项目里凭空造一个点开头的目录。
 */
function scheduleChangeChart(root: string, changes: StoredFileChange[]): void {
  const chartRoot = join(root, '.chartlab')
  if (!existsSync(join(chartRoot, 'index.html'))) {
    return
  }
  const sourceChanges = changes.filter((change) => CHART_SOURCE_EXT.test(change.path))
  /**
   * 一个文件可能改了多处：逐段拆开，每段各自定位改动点。
   *
   * 只取一头一尾夹出来的大区间的话，中间没动过的函数也会落在区间里，
   * 图上就会出现「显示的是没改过的函数」。
   */
  const changed = sourceChanges.flatMap((change) =>
    changeHunks(change.path, change.oldContent ?? '', change.newContent ?? '')
  )
  if (changed.length === 0) {
    return
  }
  const signature = chartSignature(sourceChanges)
  const existing = chartTimers.get(root)
  if (existing) {
    clearTimeout(existing)
  }
  chartTimers.set(
    root,
    setTimeout(() => {
      chartTimers.delete(root)
      void buildChangePath(root, changed)
        .then((graph) => {
          const data = changePathToChartData(graph, sourceChanges.length)
          // 同一文件拆了多段，core 的「N 个文件改动」会把段数当文件数，改回真实值。
          if (typeof data.verdict === 'string') {
            data.verdict = data.verdict.replace(/^\d+ 个文件/, `${sourceChanges.length} 个文件`)
          }
          // 多段可能落到同一个同名定义上，去重后再显示。
          if (Array.isArray(data.ambiguous)) {
            const seen = new Set<string>()
            data.ambiguous = (data.ambiguous as Array<{ label?: string; sub?: string }>).filter(
              (item) => {
                const key = `${item.label ?? ''}|${item.sub ?? ''}`
                if (seen.has(key)) {
                  return false
                }
                seen.add(key)
                return true
              }
            )
          }
          const out = join(root, '.chartlab/data/07-change-path-live.js')
          mkdirSync(dirname(out), { recursive: true })
          const text =
            '// 由应用在写盘后自动生成，勿手改。\n' +
            `registerChart(${JSON.stringify({ ...data, signature, builtAt: Date.now() }, null, 2)});\n`
          writeFileSync(out, text, 'utf8')
          // 同一张图按指纹再存一份：live 每轮都被覆盖，历史回答要能找回自己那张。
          if (signature) {
            writeFileSync(join(root, `.chartlab/data/07-change-path-${signature}.js`), text, 'utf8')
            pruneChartArchives(dirname(out))
          }
          // 图文件写了但 manifest 没登记，页面上一样看不见。
          const manifestPath = join(chartRoot, 'data/manifest.js')
          let manifest = ''
          try {
            manifest = readFileSync(manifestPath, 'utf8')
          } catch {
            manifest = ''
          }
          const next = withChartFile(manifest, '07-change-path-live.js')
          if (next !== manifest) {
            writeFileSync(manifestPath, next, 'utf8')
          }
        })
        .catch((error: unknown) => {
          debugLog.info(`[图] ${root} 改动落点生成失败：${String(error)}`)
        })
    }, 1200)
  )
}

function persistProjects(): ProjectState {
  const state = projectService.getState()
  mergeSettings({
    recentProject: state.activeProject?.root ?? null,
    openedProjects: state.projects.map((project) => project.root),
    projectAssociations: projectService.getAssociationMap()
  })
  return state
}

function mergeSettings(patch: Partial<AppSettings>): AppSettings {
  return saveSettings({ ...getSettings(), ...patch })
}

/**
 * 需求列表按关联组共享：取与 root 连通的所有项目根（含自身）。
 * 关联是双向记录的，这里按无向图展开：A 关联 B、B 关联 C 时三者是同一组。
 */
function requirementGroup(root: string): string[] {
  const norm = (value: string): string => value.replace(/[\\/]+$/, '')
  const seed = (root ?? '').trim() || (projectService.getState().activeProject?.root ?? '')
  if (!seed) {
    return []
  }
  const neighbors = new Map<string, Set<string>>()
  const display = new Map<string, string>()
  const link = (a: string, b: string): void => {
    const left = norm(a)
    const right = norm(b)
    if (!left || !right || left === right) {
      return
    }
    display.set(left, a)
    display.set(right, b)
    if (!neighbors.has(left)) {
      neighbors.set(left, new Set())
    }
    if (!neighbors.has(right)) {
      neighbors.set(right, new Set())
    }
    neighbors.get(left)?.add(right)
    neighbors.get(right)?.add(left)
  }
  for (const [owner, list] of Object.entries(projectService.getAssociationMap())) {
    for (const item of list) {
      link(owner, item.root)
    }
  }
  const seedKey = norm(seed)
  display.set(seedKey, seed)
  const seen = new Set<string>([seedKey])
  const queue = [seedKey]
  const group = [seed]
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const next of neighbors.get(current) ?? []) {
      if (seen.has(next)) {
        continue
      }
      seen.add(next)
      group.push(display.get(next) ?? next)
      queue.push(next)
    }
  }
  return group
}

/** 每个项目同一时间只允许一个测试计划在跑。 */
const activeTestRuns = new Set<string>()

/** 每个项目最近的 AI 手动操作指引：面板没打开时也能在下次打开后补上。 */
const manualGuides = new Map<string, Record<string, ManualGuide>>()

function sendTestEvent(event: TestRunEvent): void {
  window()?.webContents.send('tests:event', event)
}

const CONTACT_SITE = 'https://deep9999.com'
const CONTACT_URL = `${CONTACT_SITE}/api/public/contact/d9/messages`
const CONTACT_IMAGES_URL = `${CONTACT_SITE}/api/public/contact/d9/images`
const CONTACT_MEDIA_BASE = `${CONTACT_SITE}/contact-media/`
const CONTACT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const CONTACT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const CONTACT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
const CONTACT_CATEGORIES: ContactCategory[] = [
  'FEEDBACK',
  'CONSULT',
  'COOPERATION',
  'OUTSOURCE',
  'AI_INTEGRATION',
  'OTHER'
]

/** 每个安装实例使用稳定且不可猜的标识；每日三条最终由服务端按此标识强制计数。 */
function contactClientId(): string {
  const file = join(app.getPath('userData'), 'contact-client.json')
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { clientId?: unknown }
    if (typeof saved.clientId === 'string' && CONTACT_ID_PATTERN.test(saved.clientId)) {
      return saved.clientId
    }
  } catch {
    // 首次启动或本地文件损坏时重新生成，服务器仍以收到的合法标识计数。
  }
  const clientId = randomUUID()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ clientId }), { encoding: 'utf8', mode: 0o600 })
  return clientId
}

async function sendContactMessage(
  content: string,
  category: ContactCategory,
  images?: string[]
): Promise<ContactSendResponse> {
  const message = typeof content === 'string' ? content.trim() : ''
  const files = Array.isArray(images) ? images.slice(0, 3) : []
  if (!message && files.length === 0) {
    throw new Error('留言内容不能为空')
  }
  if (message.length > 2000) {
    throw new Error('留言内容不能超过 2000 字')
  }
  const safeCategory = CONTACT_CATEGORIES.includes(category) ? category : 'OTHER'
  const data = await contactRequest(CONTACT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: contactClientId(),
      content: message,
      category: safeCategory,
      appVersion: app.getVersion(),
      platform: process.platform,
      images: files
    })
  })
  const result = data as ContactSendResponse
  return result.message ? { ...result, message: withContactImageUrls(result.message) } : result
}

/** 服务端只存文件名，界面要的是能直接渲染的完整地址。 */
function withContactImageUrls(message: ContactMessage): ContactMessage {
  if (!message.images?.length) {
    return message
  }
  return {
    ...message,
    images: message.images.map((name) => `${CONTACT_MEDIA_BASE}${encodeURIComponent(name)}`)
  }
}

/**
 * 上传一张截图：选文件与内存截图都先读成 base64 再交给这里。
 * 校验放在主进程，渲染层即使绕过前端限制也传不进非图片或超大文件。
 */
async function uploadContactImage(
  name: string,
  mime: string,
  base64: string
): Promise<ContactUploadResult> {
  const safeMime = typeof mime === 'string' ? mime.toLowerCase() : ''
  if (!CONTACT_IMAGE_MIMES.includes(safeMime)) {
    throw new Error('仅支持 PNG / JPG / WebP / GIF 图片')
  }
  const buffer = Buffer.from(typeof base64 === 'string' ? base64 : '', 'base64')
  if (!buffer.length) {
    throw new Error('图片内容为空')
  }
  if (buffer.length > CONTACT_MAX_IMAGE_BYTES) {
    throw new Error('单张图片不能超过 5MB')
  }
  const form = new FormData()
  form.append('clientId', contactClientId())
  form.append('file', new Blob([buffer], { type: safeMime }), name || 'image')
  const data = (await contactRequest(CONTACT_IMAGES_URL, {
    method: 'POST',
    body: form
  }, 30_000)) as ContactUploadResult
  return data
}

/**
 * 联系消息接口的公共请求：超时、离线文案、code 校验只写一份。
 * 发送和拉会话走同一个域名同一个错误口径，用户看到的提示才一致。
 */
async function contactRequest(
  url: string,
  init?: RequestInit,
  timeoutMs = 15_000
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch {
    throw new Error('无法连接 deep9999.com，请检查网络后重试')
  }
  const payload = (await response.json().catch(() => null)) as {
    code?: number
    message?: string
    data?: unknown
  } | null
  if (!response.ok || payload?.code !== 0 || payload.data === undefined) {
    throw new Error(payload?.message || `联系消息请求失败（HTTP ${response.status}）`)
  }
  return payload.data
}

/**
 * 拉一次整段会话。
 *
 * @param markRead 打开窗口时为 true（服务端顺手把客服回复标成已读）；启动 / 跨天同步为 false，
 *                 否则主进程每拉一次就把未读红点清掉，红点永远亮不起来
 */
async function fetchContactThread(markRead = true): Promise<ContactThread> {
  const url = `${CONTACT_URL}?clientId=${encodeURIComponent(contactClientId())}`
    + `&limit=200&read=${markRead}`
  const thread = (await contactRequest(url)) as ContactThread
  return {
    ...thread,
    items: thread.items.map(withContactImageUrls)
  }
}

/** 启动 / 跨天同步：只更新未读数，不改已读标记；拉不到就静默（联系入口不是主流程）。 */
export async function syncContactUnread(): Promise<void> {
  try {
    const thread = await fetchContactThread(false)
    window()?.webContents.send('contact:unread', thread.unread)
  } catch {
    // 离线、服务端维护都不该在这里弹错：用户打开窗口时会自己看到失败原因
  }
}

/** 解析工具签名映射；旧版本、缺省或脏数据都按未知处理，只记录不压缩。 */
function parseToolSignature(value: string | undefined): Record<string, string> | null {
  if (!value) {
    return null
  }
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const map: Record<string, string> = {}
    for (const [name, hash] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof hash === 'string') {
        map[name] = hash
      }
    }
    return map
  } catch {
    return null
  }
}

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  windowGetter = getWindow
  /**
   * AI 的 filter_dirs 直接改「路径 / 文件 / 收录类型」三个可见字段；
   * 写回统一走 saveSettings，并广播给界面同步输入框。
   */
  projectService.setProjectInfoFiltersAccessor({
    read: () => getSettings().projectInfo,
    write: (patch) => {
      const current = getSettings()
      const saved = saveSettings({
        ...current,
        projectInfo: { ...current.projectInfo, ...patch }
      })
      send('settings:changed', saved)
    }
  })
  // 需求列表以前跟着 settings 存，那里是整份覆盖保存，容易被别的界面用旧快照抹掉。
  // 现在独立落 requirements.json，启动时把旧字段并进去，并清空设置里的残留。
  if (migrateFromSettings(getSettings().requirementsByProject)) {
    saveSettings({ ...getSettings(), requirementsByProject: {} })
  }
  ipcMain.handle(
    'contact:send',
    (_event, content: string, category: ContactCategory, images?: string[]) =>
      sendContactMessage(content, category, images)
  )
  ipcMain.handle(
    'contact:upload-image',
    (_event, name: string, mime: string, base64: string) =>
      uploadContactImage(name, mime, base64)
  )
  // 打开窗口时拉整段会话：消息只存服务端，不落本地，每次打开都是最新的
  ipcMain.handle('contact:thread', () => fetchContactThread(true))
  /**
   * 结果桥：页面自查断言「窗口真实状态」时读这里。
   * 全屏/最大化是主进程与窗口管理器的事实，渲染层和 CDP 都看不到；
   * preload 只在 D9_RESULT_BRIDGE=1（自查拉起）时暴露 window.__d9Result.getWindow()。
   */
  ipcMain.on('result:window', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      event.returnValue = null
      return
    }
    const bounds = win.getBounds()
    const display = screen.getDisplayMatching(bounds)
    event.returnValue = {
      isFullScreen: win.isFullScreen(),
      isMaximized: win.isMaximized(),
      bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      display: { width: display.size.width, height: display.size.height },
      workArea: { width: display.workAreaSize.width, height: display.workAreaSize.height }
    }
  })

  /** 顶栏窗口按钮：最小化/最大化/全屏都走主进程，渲染层只拿结果状态。 */
  ipcMain.handle('window:state', () => windowState())
  ipcMain.handle('window:minimize', () => {
    window()?.minimize()
  })
  ipcMain.handle('window:toggleMaximize', () => {
    const win = window()
    if (win) {
      if (win.isMaximized()) {
        win.unmaximize()
      } else {
        win.maximize()
      }
    }
    return windowState()
  })
  ipcMain.handle('window:toggleFullScreen', () => {
    const win = window()
    if (win) {
      win.setFullScreen(!win.isFullScreen())
    }
    return windowState()
  })

  debugLog.setSink((line) => send('debug:line', line))
  debugLog.setVerboseSse(getSettings().verboseSse)
  browserManager.setEnabled(getSettings().browser.enabled)
  setOllamaProgressSink((progress: OllamaProgress) => send('ollama:progress', progress))
  // git 路径必须在这里就生效：版本功能的写入发生得比界面查询更早。
  setGitOverride(getSettings().gitPath ?? null)

  ipcMain.handle('project:get', () => projectService.getState())

  /** 打开/切换项目时重建一次清单：轮询首轮只记基线，刚打开的项目信息会是空的。 */
  const refreshInfoOnOpen = async (root: string): Promise<void> => {
    try {
      const settings = getSettings()
      const profile = getMainProfile(settings)
      const result = await ensureProjectInfo(root, () =>
        updateProjectInfo(root, settings.projectInfo, profile.pricing, profile.peakPricing)
      )
      infoStructureKeys.delete(root)
      send('project:infoUpdated', { root, result })
    } catch {
      // 目录暂时不可读时不影响打开项目，下一轮轮询再试
    }
  }

  ipcMain.handle('project:open', async () => {
    const info = await openProjectDialog(window())
    if (!info) {
      return null
    }
    await browserManager.close()
    const state = persistProjects()
    broadcastProject()
    const openedRoot = projectService.getState().activeProject?.root
    if (openedRoot) {
      // 先接住未打开项目时的聊天，再广播项目状态，界面刷新列表时就能看到。
      adoptNoProjectSessions(openedRoot)
      await refreshInfoOnOpen(openedRoot)
    }
    return state
  })

  ipcMain.handle('project:switch', async (_event, root: string) => {
    await browserManager.close()
    projectService.switchTo(root)
    adoptNoProjectSessions(root)
    const state = persistProjects()
    broadcastProject()
    await refreshInfoOnOpen(root)
    return state
  })

  ipcMain.handle('project:close', async (_event, root: string) => {
    await browserManager.close()
    const state = projectService.close(root)
    persistProjects()
    broadcastProject()
    return state
  })

  /** 项目在本地还有哪些数据：只读，删前把清单原样交给界面。 */
  ipcMain.handle(
    'project:dataUsage',
    async (_event, root: string): Promise<ProjectDataUsage> => projectDataUsage(resolve(root))
  )

  /**
   * 删除项目的本地数据（可选连版本信息一起删）。不可撤销，界面已经问过两到三次。
   * 只删 `<userData>/<项目名>-<hash8>/` 与版本仓库，绝不碰项目根目录本身。
   */
  ipcMain.handle(
    'project:purgeData',
    async (_event, root: string, versions: boolean): Promise<ProjectPurgeResult> => {
      const target = resolve(root)
      // 问答与测试都在主进程里跑，边跑边删会让它们的落盘写进已删除的目录。
      if ([...runs.values()].some((run) => run.projectRoot === target)) {
        throw new Error('该项目还有问答在进行，完成后再删除')
      }
      if (activeTestRuns.has(target)) {
        throw new Error('该项目的测试计划正在运行，完成后再删除')
      }
      // 数据删掉后项目留着没有意义：还开着就先关掉，别让界面停在一个空项目上。
      if (projectService.hasProject(target)) {
        await browserManager.close()
        projectService.close(target)
        persistProjects()
      }
      const forgetLocalCaches = (): void => {
        forgetProjectSessions(target)
        forgetProjectArchive(target)
        send('sessions:changed', null)
        broadcastProject()
      }
      try {
        const result = await purgeProjectData(target, Boolean(versions))
        forgetLocalCaches()
        return result
      } catch (error) {
        // 版本清理失败时数据目录已经没了，内存缓存也必须跟着失效。
        forgetLocalCaches()
        throw error
      }
    }
  )

  ipcMain.handle('project:associate', (_event, root: string, target: string) => {
    projectService.associate(root, target, false)
    const state = persistProjects()
    broadcastProject()
    // 关联后两个项目共享同一份需求条目，让界面重读。
    send('requirements:changed', null)
    return state
  })

  ipcMain.handle('project:disassociate', (_event, root: string, target: string) => {
    // 切断前先取旧组：共享的那份条目要留在发起切断的项目里。
    const group = requirementGroup(root)
    projectService.disassociate(root, target)
    const state = persistProjects()
    moveRequirementsGroup(group, root)
    broadcastProject()
    send('requirements:changed', null)
    return state
  })

  ipcMain.handle(
    'project:setAssociationWritable',
    (_event, root: string, target: string, writable: boolean) => {
      const assoc = projectService.getAssociations(root).find((entry) => entry.root === target)
      projectService.setAssociationWritable(root, target, Boolean(writable))
      if (writable) {
        const settings = getSettings()
        const configured = settings.writeAllowPathsByProject?.[root] ?? []
        // 白名单为空 = 整个项目可写，不用补；非空时若缺这条关联项目根，补一条相对写法「项目名」，
        // 否则「设为可写」只过了关联开关，仍会被 isWriteAllowed 在第二道关拦下。
        if (configured.length && assoc && !configured.includes(assoc.name) && !configured.includes(assoc.root)) {
          const next = saveSettings({
            ...settings,
            writeAllowPathsByProject: {
              ...settings.writeAllowPathsByProject,
              [root]: [...configured, assoc.name]
            }
          })
          send('settings:changed', next)
        }
      }
      const state = persistProjects()
      broadcastProject()
      return state
    }
  )

  // 关联文件夹：从已打开的项目里选一个，挂到当前项目下。只允许关联已打开的目录，
  // 避免把任意磁盘路径变成可读可写的目标。
  ipcMain.handle('project:associateFolder', async (_event, root: string) => {
    const picked = await openProjectDialog(window())
    if (!picked) {
      return null
    }
    const current = projectService.getProject(root)
    if (!current) {
      return null
    }
    projectService.switchTo(current.root)
    projectService.associate(current.root, picked.root, false)
    const state = persistProjects()
    broadcastProject()
    send('requirements:changed', null)
    return state
  })

  /** 当前已启用（含系统内置）的 UI 插件 id：检测器用它把插件源码目录认成外部项目。 */
  const activePluginIds = (): string[] => {
    try {
      return listUiPlugins()
        .filter((plugin) => plugin.enabled)
        .map((plugin) => plugin.id)
    } catch {
      return []
    }
  }

  /**
   * 打开 / 切换项目后的「未关联外部项目」检测。
   * 只返回数据，弹不弹、怎么问由界面和主 AI 决定；该项目选择过「不再提示」时直接为空。
   */
  ipcMain.handle('project:externalRefs', (_event, root: string) => {
    const target = (root ?? '').trim() || projectService.getState().activeProject?.root || ''
    if (!target || isExternalPromptDismissed(target)) {
      return []
    }
    return detectUnassociatedExternalProjects(target, { pluginIds: activePluginIds() })
  })

  /**
   * 「添加项目关联」：把检测到的外部项目先打开，再挂到当前项目下（只读）。
   * roots 给定时只处理选中的那几项（弹窗里勾选的），缺省或空数组则全部关联。
   * 打开会顺带切换活动项目，处理完必须切回原项目，避免界面状态被带走。
   */
  ipcMain.handle('project:associateExternal', (_event, root: string, roots?: string[]) => {
    const target = resolve(root)
    if (!projectService.hasProject(target)) {
      throw new Error('项目未打开')
    }
    const wanted =
      Array.isArray(roots) && roots.length > 0
        ? roots.map((item) => resolve(String(item)))
        : null
    const refs = detectUnassociatedExternalProjects(target, {
      pluginIds: activePluginIds()
    }).filter((ref) => !wanted || wanted.includes(ref.root) || wanted.includes(resolve(ref.root)))
    const originalActive = projectService.getState().activeProject?.root
    const opened: string[] = []
    for (const ref of refs) {
      try {
        const info = projectService.open(ref.root)
        if (info.root !== target && !opened.includes(info.root)) {
          opened.push(info.root)
        }
      } catch (error) {
        debugLog.info(`[external-projects] 打开 ${ref.root} 失败：${(error as Error).message}`)
      }
    }
    if (originalActive && projectService.getState().activeProject?.root !== originalActive) {
      projectService.switchTo(originalActive)
    }
    const failures: string[] = []
    for (const item of opened) {
      try {
        projectService.associate(target, item, false)
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    const state = persistProjects()
    broadcastProject()
    send('requirements:changed', null)
    if (opened.length === 0) {
      throw new Error(failures[0] ?? '没有可关联的外部项目')
    }
    if (failures.length > 0) {
      throw new Error(`已关联 ${opened.length - failures.length} 个，${failures.length} 个失败：${failures[0]}`)
    }
    return state
  })

  /** 「不再提示」：按项目根记住，下次打开该项目不再弹。 */
  ipcMain.handle('project:dismissExternalPrompt', (_event, root: string) => {
    dismissExternalPrompt(root)
  })

  ipcMain.handle('project:readDir', (_event, path: string, root: string) =>
    projectService.readDir(path ?? '', root)
  )

  ipcMain.handle('project:readFile', (_event, path: string, root: string) =>
    projectService.readFile(path, root)
  )

  // 二进制/超大文件无法作为文本打开时，右侧信息面板改用元数据展示。
  ipcMain.handle('project:stat', (_event, path: string, root: string) =>
    projectService.statFile(path, root)
  )

  ipcMain.handle('project:writeFile', (_event, path: string, content: string, root: string) => {
    projectService.writeFile(path, content ?? '', root)
  })

  // 辅助扫描报告写在项目数据目录，不进工程文件清单；
  // userData:<项目目录>/scan-reports/x.md 按段解析，兼容旧版不带项目目录的伪路径，
  // 且只取 basename，避免 ../ 穿越读到任意文件。
  ipcMain.handle('project:readReport', (_event, path: string) => {
    const relative = path.startsWith('userData:') ? path.slice('userData:'.length) : path
    const normalized = relative.replace(/\\/g, '/')
    const segments = normalized.split('/').filter(Boolean)
    const safeSegments = segments.every((part) => part !== '.' && part !== '..')
    const name = basename(normalized)
    if (!safeSegments || !name) {
      throw new Error('非法的报告路径')
    }
    const scanIndex = segments.lastIndexOf('scan-reports')
    let file: string
    if (scanIndex >= 0 && scanIndex <= 1 && segments.length === scanIndex + 2) {
      const dirs = segments.slice(0, scanIndex)
      file = userDataPath(...dirs, 'scan-reports', name)
    } else {
      throw new Error('无法识别的报告路径')
    }
    const content = readFileSync(file, 'utf8')
    return { path, content, language: 'markdown', size: Buffer.byteLength(content) }
  })

  /**
   * 文件增删自动更新变更信息：每 30 分钟对比一次项目结构指纹（只看目录/文件名，不读文件内容），
   * 变了就重建清单并推给界面。只改文件内容不会触发；首次只记基线，不重建。
   */
  const infoStructureKeys = new Map<string, string>()
  const infoAutoUpdating = new Set<string>()
  const infoAutoTimer = setInterval(() => {
    const root = projectService.getState().activeProject?.root
    if (!root || infoAutoUpdating.has(root) || !hasProjectInfo(root)) {
      return
    }
    infoAutoUpdating.add(root)
    void (async () => {
      try {
        const settings = getSettings()
        const key = await projectInfoStructureKey(root, settings.projectInfo)
        const previous = infoStructureKeys.get(root)
        infoStructureKeys.set(root, key)
        if (previous === undefined || previous === key) {
          return
        }
        const profile = getMainProfile(settings)
        const result = await updateProjectInfo(
          root,
          settings.projectInfo,
          profile.pricing,
          profile.peakPricing
        )
        send('project:infoUpdated', { root, result })
      } catch {
        // 项目被删除 / 暂时无权限时下一轮再试
      } finally {
        infoAutoUpdating.delete(root)
      }
    })()
  }, 30 * 60 * 1000)
  infoAutoTimer.unref()

  // 启动恢复的项目不走 project:open/switch，补一次生成；面板随后 readInfo 即为新内容。
  const restoredRoot = projectService.getState().activeProject?.root
  if (restoredRoot) {
    adoptNoProjectSessions(restoredRoot)
    void refreshInfoOnOpen(restoredRoot)
  }

  // 顶栏「查看项目信息」：只读，不重新生成文件清单。
  ipcMain.handle('project:readInfo', (_event, root: string) => {
    const profile = getMainProfile(getSettings())
    return readProjectInfoResult(
      projectService.requireRoot(root),
      profile.pricing,
      profile.peakPricing
    )
  })

  // 弹窗里的「重新更新」：只重建文件清单，AI 添加的段落由主进程原样保留。
  ipcMain.handle('project:updateInfo', async (_event, root: string) => {
    const settings = getSettings()
    const profile = getMainProfile(settings)
    const resolvedRoot = projectService.requireRoot(root)
    const result = await updateProjectInfo(
      resolvedRoot,
      settings.projectInfo,
      profile.pricing,
      profile.peakPricing
    )
    // 手动重建后让轮询重新取基线，避免下一轮把这次重建当成外部变更。
    infoStructureKeys.delete(resolvedRoot)
    return result
  })

  // 普通 QA 手动点「整理摘要」：同一套辅助模型与落盘，但不要求本轮有文件改动。
  ipcMain.handle(
    'project:distillManual',
    async (_event, root: string, question: string, answer: string): Promise<ManualDigestResult> => {
      const settings = getSettings()
      setAuxOutputLanguage(settings.language)
      const profile = getFunctionProfile(settings, 'projectNotes')
      const distilled = await distillProjectNotes({
        root: projectService.requireRoot(root),
        profile,
        fallbackProfile: cloudFallbackFor(settings, profile),
        question,
        answer,
        changes: [],
        allowNoChanges: true,
        signal: new AbortController().signal
      })
      if (!distilled) {
        return { digest: {} }
      }
      return {
        digest: { business: distilled.business, tags: distilled.tags },
        model: distilled.profile.model,
        cost: distilled.cost
      }
    }
  )

  // ── 项目信息面板：骨架 / 文件关系图 / 符号调用传导 / 按文件的修改记录 ──

  // 展开文件看骨架：复用 core 的结构解析，只回传面板要用的字段。
  ipcMain.handle(
    'project:outline',
    async (_event, path: string, root: string): Promise<ProjectOutlineView> => {
      const projectRoot = projectService.requireRoot(root)
      try {
        const file = await projectService.readFile(path, projectRoot)
        const outline = buildOutline(path, file.content, { drillMinLines: 40 })
        return {
          path,
          totalLines: outline.totalLines,
          status: outline.status,
          symbols: (outline.symbols ?? []).slice(0, 400).map((symbol) => ({
            kind: symbol.kind,
            name: symbol.name,
            start: symbol.start,
            end: symbol.end,
            owner: symbol.owner,
            detail: symbol.detail,
            children: symbol.children?.slice(0, 120),
            childTotal: symbol.childTotal
          })),
          message:
            outline.status === 'ok'
              ? undefined
              : outline.text.split('\n').slice(1).join(' ')
        }
      } catch (error) {
        return {
          path,
          totalLines: 0,
          status: 'unsupported',
          symbols: [],
          message: error instanceof Error ? error.message : String(error)
        }
      }
    }
  )

  // 一个文件与项目内其它文件的调用关系：出边是我调用的，入边是调用了我的。
  ipcMain.handle(
    'project:fileGraph',
    async (_event, path: string, root: string): Promise<ProjectFileGraphView> => {
      const projectRoot = projectService.requireRoot(root)
      const target = panelPath(path)
      const index = await buildProjectIndex(projectRoot)
      const buckets = new Map<string, { source: string; target: string; symbols: Set<string> }>()
      const add = (source: string, to: string, symbol: string): void => {
        if (!source || !to || source === to) {
          return
        }
        const key = `${source}::${to}`
        const entry = buckets.get(key) ?? { source, target: to, symbols: new Set<string>() }
        if (entry.symbols.size < 40) {
          entry.symbols.add(symbol)
        }
        buckets.set(key, entry)
      }
      let symbols = 0
      for (const [name, defs] of index.defs) {
        const own = defs.filter((def) => def.file === target)
        symbols += own.length
        for (const site of index.calls.get(name) ?? []) {
          if (site.callerFile === target) {
            for (const def of defs) {
              if (def.file !== target) {
                add(target, def.file, name)
              }
            }
          } else if (own.length > 0) {
            add(site.callerFile, target, name)
          }
        }
      }
      const edges = [...buckets.values()]
        .map((entry) => ({ source: entry.source, target: entry.target, symbols: [...entry.symbols] }))
        .sort((a, b) => b.symbols.length - a.symbols.length)
        .slice(0, 80)
      return { path: target, edges, symbols, languages: index.languages, failures: index.failures }
    }
  )

  // 某个符号的调用传导：本地语法树解析，逐层列出调用方，并附上相关业务摘要。
  ipcMain.handle(
    'project:symbolChain',
    async (_event, path: string, symbol: string, root: string): Promise<ProjectSymbolChain> => {
      const projectRoot = projectService.requireRoot(root)
      const name = String(symbol ?? '').trim().split('.').pop() ?? ''
      const file = panelPath(path)
      if (!name) {
        return { symbol: '', status: 'no-def', callCount: 0, root: null, business: [] }
      }
      const toBranch = (branch: ChainBranch): ProjectChainBranch => ({
        name: branch.node.name,
        file: branch.node.file,
        start: branch.node.start,
        end: branch.node.end,
        children: branch.children.map(toBranch)
      })
      const result = await buildCallChains(projectRoot, [name])
      const chain = result.chains[0]
      return {
        symbol: name,
        status: chain?.status ?? 'no-def',
        callCount: chain?.callCount ?? 0,
        root: chain?.root ? toBranch(chain.root) : null,
        business: businessNotesFor(projectRoot, [name, file.split('/').pop() ?? ''])
      }
    }
  )

  // 会话里的全部文件改动记录（未合并归档）：按文件查和查全项目都走这一份扫描。
  // 以「任务」为单位取问答：连续写盘的追问合并成一条，取最初问题与最终回答，
  // 这样点开功能卡片看到的就是这次写入任务的完整记录，而不是某一次追问的片段。
  const scanHistory = (projectRoot: string): ProjectFileHistoryEntry[] => {
    const fresh: ProjectFileHistoryEntry[] = []
    for (const session of listSessions(projectRoot)) {
      for (const record of collectSessionQaRecords(session)) {
        if (record.kind !== 'write') {
          continue
        }
        for (const change of record.changes) {
          const before = change.snapshot?.before ?? change.oldContent
          const after = change.snapshot?.after ?? change.newContent
          fresh.push({
            id: change.id,
            path: panelPath(change.path),
            sessionId: session.id,
            sessionTitle: session.title,
            // 问答原文完整保留：不压空白（保留 Markdown 结构）、不截断长度。
            // 这里曾是问题 300 字 / 回答 600 字的硬截断，改完一轮 1400 字的回答
            // 在「功能修改记录」里只剩前 600 字，结论和其余文件全丢。
            question: (record.question.trim() || session.title).trim(),
            answer: record.answer.trim(),
            intent: change.intent,
            reason: change.reason,
            status: change.status,
            at: record.at,
            versionId: change.versionId,
            edits: change.edits?.length ?? (change.kind === 'write_file' ? 1 : 0),
            lines: (after ? after.split('\n').length : 0) - (before ? before.split('\n').length : 0)
          })
        }
      }
    }
    return fresh
  }

  // 按文件查历史功能修改记录与对应问答：会话扫一遍并进归档索引，历史改动长期可查。
  ipcMain.handle(
    'project:fileHistory',
    (_event, path: string, root: string): ProjectFileHistoryEntry[] => {
      const projectRoot = projectService.requireRoot(root)
      // 归档里已有的记录不会因为缓冲被整理而消失，这里只负责把新记录并进去。
      mergeFileHistory(projectRoot, scanHistory(projectRoot))
      return readFileHistory(projectRoot, panelPath(path))
    }
  )

  // 全项目的功能修改记录：同一个归档，去掉按文件过滤，按时间倒序给最近 300 条。
  ipcMain.handle('project:historyAll', (_event, root: string): ProjectFileHistoryEntry[] => {
    const projectRoot = projectService.requireRoot(root)
    return mergeFileHistory(projectRoot, scanHistory(projectRoot)).slice(0, 300)
  })

  // 一个文件对应的业务描述：用于文件详情里展示它承担的业务。
  ipcMain.handle('project:fileBusiness', (_event, path: string, root: string): string[] => {
    const projectRoot = projectService.requireRoot(root)
    const target = panelPath(path)
    return businessNotesFor(projectRoot, [target, target.split('/').pop() ?? ''])
  })

  // ── 测试计划：检测可用手段、编辑配置、执行所选步骤。检测与选择全程不调模型。──
  ipcMain.handle('tests:view', (_event, root: string) =>
    loadTestProfileView(projectService.requireRoot(root))
  )

  ipcMain.handle('tests:plan', (_event, root: string, changedPaths?: string[]) => {
    const projectRoot = projectService.requireRoot(root)
    const view = loadTestProfileView(projectRoot)
    const changed = changedPaths ?? changedProjectPaths(projectRoot)
    return {
      steps: buildTestPlan(view.profile, view.plan, changed),
      planPath: view.planPath,
      hasPlanFile: view.hasPlanFile
    }
  })

  ipcMain.handle('tests:savePlan', (_event, root: string, plan: TestPlanFile) => {
    const projectRoot = projectService.requireRoot(root)
    writeTestPlan(projectRoot, plan)
    return loadTestProfileView(projectRoot)
  })

  ipcMain.handle('tests:changedPaths', (_event, root: string) =>
    changedProjectPaths(projectService.requireRoot(root))
  )

  ipcMain.handle('tests:guides', (_event, root: string) => {
    const projectRoot = projectService.requireRoot(root)
    return manualGuides.get(projectRoot) ?? {}
  })

  ipcMain.handle(
    'tests:run',
    async (_event, root: string, ids: string[]): Promise<TestRunSummary | null> => {
      const projectRoot = projectService.requireRoot(root)
      if (activeTestRuns.has(projectRoot)) {
        throw new Error('已有测试计划在运行，请等待完成')
      }
      const prepared = prepareTestRun(projectRoot, ids)
      if (prepared.steps.length === 0) {
        return null
      }
      manualGuides.delete(projectRoot)
      // 用户在界面上已经点过「运行」，不再二次确认。
      activeTestRuns.add(projectRoot)
      try {
        const summary = await executeTestRun(prepared, {
          signal: new AbortController().signal,
          onEvent: sendTestEvent
        })
        debugLog.info(
          `[测试计划] 完成：${summary.results.filter((item) => item.status === 'passed').length}/${summary.results.length} 通过 · 产物=${summary.artifactDir}`
        )
        return summary
      } finally {
        activeTestRuns.delete(projectRoot)
      }
    }
  )

  // 拉取模型列表也按供应商共用 Key：请求里没填 Key 时借用同供应商其他模型的 Key。
  ipcMain.handle('models:list', (_event, profile: ModelProfile) =>
    fetchModelIds(withInheritedApiKey(getSettings(), profile))
  )

  ipcMain.handle('uiPlugins:list', () => listUiPlugins())
  ipcMain.handle('uiPlugins:install', async (_event, overwrite?: boolean) => {
    const plugins = await installUiPlugin(window(), overwrite === true)
    if (plugins) {
      send('settings:changed', refreshPluginRoles())
      send('uiPlugins:changed', plugins)
    }
    return plugins
  })
  ipcMain.handle('uiPlugins:installFromPath', (_event, path: string, overwrite?: boolean) => {
    const plugins = installUiPluginFromPath(path, overwrite !== false)
    send('settings:changed', refreshPluginRoles())
    send('uiPlugins:changed', plugins)
    return plugins
  })
  ipcMain.handle('uiPlugins:createProject', async () => {
    const created = await createUiPluginProject(window())
    if (!created) {
      return null
    }
    // 只把新目录注册为已打开项目；界面切换放在前端关掉设置之后，由 project:switch 完成。
    projectService.open(created.root)
    persistProjects()
    return created
  })
  ipcMain.handle('uiPlugins:setEnabled', (_event, id: string, enabled: boolean) => {
    const plugins = setUiPluginEnabled(id, enabled)
    send('settings:changed', refreshPluginRoles())
    send('uiPlugins:changed', plugins)
    return plugins
  })
  ipcMain.handle('uiPlugins:remove', (_event, id: string) => {
    const plugins = removeUiPlugin(id)
    send('settings:changed', refreshPluginRoles())
    send('uiPlugins:changed', plugins)
    return plugins
  })
  // 插件自己的数据：设置页写入、任意插件页面读取，卸载插件时随目录一起清掉。
  ipcMain.handle('uiPlugins:dataGet', (_event, id: string, key: string) =>
    getPluginData(id, key)
  )
  ipcMain.handle('uiPlugins:dataSet', (_event, id: string, key: string, value: unknown) => {
    setPluginData(id, key, value)
  })
  ipcMain.handle('uiPlugins:rolesList', (_event, id: string) => listPluginRoles(id))
  ipcMain.handle('uiPlugins:rolesAdd', (_event, id: string, role: unknown) => {
    const added = addPluginRole(id, role)
    send('settings:changed', refreshPluginRoles())
    return added
  })
  ipcMain.handle('uiPlugins:rolesRemove', (_event, id: string, roleId: string) => {
    removePluginRole(id, roleId)
    send('settings:changed', refreshPluginRoles())
  })
  ipcMain.handle('uiPlugins:openFolder', () => openUiPluginFolder())

  ipcMain.handle('settings:get', () => getSettings())

  /**
   * 提示词库：只读。核心仓给出静态清单（各模块导出的常量），
   * 这里补三条「按当前设置拼出来」的运行时文本——它们才是用户实际看到的那份，
   * 排查时先看这三条，再对照静态模板找差在哪。
   */
  ipcMain.handle('prompts:list', (): PromptEntry[] => {
    const settings = getSettings()
    const basePrompt = buildMainRoleSystemPrompt(settings.roles, settings.language)
    const outputInstruction = buildOutputInstruction(settings.outputFormat, settings.language)
    const dynamic: PromptEntry[] = [
      {
        id: 'main.system.effective',
        title: '主 AI 系统提示（当前生效）',
        category: 'main',
        when: '每轮请求的 system 字段。由所有勾选角色的角色规则 + 输出格式指令按当前设置拼成，改设置即变。',
        source: 'desktop/src/main/ipc.ts › systemPrompt（运行时拼装）',
        meta: '这份是真的发出去的那份',
        text: [basePrompt, outputInstruction].filter(Boolean).join('\n\n'),
        editable: true
      },
      {
        id: 'project.system.effective',
        title: '项目规则（当前生效）',
        category: 'main',
        when: '「聊天页顶部 → 项目规则」的文本，由 engine 追加到 system 末尾；每个项目独立。',
        source: 'deep9999-core/src/engine.ts › systemParts',
        meta: '只影响当前项目',
        text: readProjectPrompt(projectService.getState().activeProject?.root ?? ''),
        editable: true
      },
      {
        id: 'inject.modify',
        title: '修改模式提示（当前生效）',
        category: 'inject',
        when: `跟随设置「修改文件方式」= ${settings.modifyMode}，拼进系统提示末尾。`,
        source: 'desktop/src/main/ipc.ts › buildModifyNotice',
        text: buildModifyNotice(settings.modifyMode, settings.language)
      }
    ]
    return [...dynamic, ...listPrompts()]
  })

  ipcMain.handle('settings:save', async (_event, next: AppSettings) => {
    const saved = saveSettings(next)
    // 主题可能刚被改：窗口底色跟着换，拖动/改大小时不会露出旧底色。
    windowGetter()?.setBackgroundColor(
      windowBackgroundColor(saved.theme, nativeTheme.shouldUseDarkColors)
    )
    browserManager.setEnabled(saved.browser.enabled)
    if (!saved.browser.enabled) {
      await browserManager.close()
    }
    debugLog.setVerboseSse(saved.verboseSse)
    return saved
  })

  /* ── 操作回放：录制 / 列表 / 回放 ─────────────────────────────────
   * 录制与回放会真实操控本机鼠标键盘，只由显式请求触发；
   * 自动测试已统一走确定性测试计划，这里只保留底层接口。
   */
  ipcMain.handle('clicks:probe', () => probeClickReplay())
  ipcMain.handle('clicks:list', (_event, projectRoot: string | null) => listClickScripts(projectRoot))
  ipcMain.handle('clicks:read', (_event, projectRoot: string | null, path: string) =>
    readClickScript(projectRoot, path)
  )
  ipcMain.handle('clicks:record:start', async (_event, projectRoot: string | null) => {
    if (recordSessionActive()) {
      return { available: true, message: '已在录制中' }
    }
    const result = await startRecord(projectRoot, (state) => {
      send('clicks:recordState', state)
      // 录制期间窗口是最小化的：一结束（Esc 或点停止）就还回来，否则用户看不到结果。
      if (!state.active) {
        const win = BrowserWindow.getAllWindows()[0]
        if (win) {
          win.restore()
          win.focus()
        }
      }
    })
    if (result.available) {
      // 用户要切到被测程序上操作：先把本窗口收起来，免得把自己界面上的点击也录进去。
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      win?.minimize()
    }
    return result
  })
  ipcMain.handle('clicks:record:stop', () => stopRecord())
  ipcMain.handle('clicks:record:cancel', () => {
    cancelRecord()
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      win.restore()
      win.focus()
    }
    send('clicks:recordState', {
      active: false,
      projectRoot: null,
      steps: 0
    } satisfies ClickRecordState)
  })
  ipcMain.handle(
    'clicks:setLaunch',
    (_event, projectRoot: string | null, path: string, command: string, waitMs: number) => {
      if (!isClickScriptPath(path)) {
        return null
      }
      return setClickScriptLaunch(projectRoot, path, command, waitMs)
    }
  )
  ipcMain.handle('clicks:remove', (_event, projectRoot: string | null, path: string) => {
    removeClickScript(projectRoot, path)
  })
  ipcMain.handle(
    'clicks:replay',
    async (_event, projectRoot: string | null, path: string) => {
      if (!projectRoot || !isClickScriptPath(path)) {
        return {
          ok: false,
          script: path,
          steps: 0,
          executed: 0,
          failed: 0,
          elapsedMs: 0,
          stepLog: [],
          message: '脚本路径不合法或未打开项目'
        } satisfies ClickReplayResult
      }
      return replayClicks(projectRoot, path)
    }
  )
  ipcMain.handle('clicks:openFolder', async () => {
    const root = projectService.getState().activeProject?.root ?? null
    if (!root) {
      return
    }
    const dir = clickScriptDir(root)
    await shell.openPath(dir)
  })
  ipcMain.handle('browser:status', () => browserManager.status())
  ipcMain.handle('browser:install', () => browserManager.install())
  ipcMain.handle('browser:close', async () => {
    await browserManager.close()
  })
  ipcMain.handle('browser:revokeOrigin', async (_event, projectRoot: string | null, origin: string) => {
    if (projectRoot && !projectService.hasProject(projectRoot)) {
      throw new Error('项目未打开')
    }
    await browserManager.close()
    browserManager.revokeSessionOrigin(projectRoot, origin)
    if (!projectRoot) {
      return getSettings()
    }
    const current = getSettings()
    const perProject = (current.browser.allowedOriginsByProject[projectRoot] ?? []).filter(
      (item) => item !== origin
    )
    const next = {
      ...current.browser.allowedOriginsByProject,
      [projectRoot]: perProject
    }
    const saved = saveSettings({ ...current, browser: { ...current.browser, allowedOriginsByProject: next } })
    send('settings:changed', saved)
    return saved
  })

  ipcMain.handle('skills:list', () => {
    const current = getSettings()
    return skillViews(current.functionModels, current)
  })

  /**
   * 把工具 JSON Schema 压成设置页能直接展示的参数说明：
   * 只取顶层 properties，type 为数组时给 element type，枚举直接列出取值。
   */
  const toolParamViews = (
    parameters: Record<string, unknown> | undefined
  ): ToolView['parameters'] => {
    const properties = parameters?.['properties']
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
      return []
    }
    const required = new Set(
      Array.isArray(parameters?.['required']) ? parameters['required'].map(String) : []
    )
    return Object.entries(properties as Record<string, Record<string, unknown>>).map(
      ([name, schema]) => {
        const rawType = schema?.['type']
        const type = Array.isArray(rawType)
          ? rawType.filter((item) => item !== 'null').join(' | ')
          : typeof rawType === 'string'
            ? rawType
            : 'any'
        const values = Array.isArray(schema?.['enum']) ? schema['enum'].map(String) : []
        return {
          name,
          type: values.length ? `${type}：${values.join(' / ')}` : type,
          description: typeof schema?.['description'] === 'string' ? schema['description'] : '',
          required: required.has(name)
        }
      }
    )
  }

  ipcMain.handle('skills:tools', () => {
    const rows: ToolView[] = toolRegistry
      .list()
      // 只给辅助技能用的工具（outline）不进主 AI 的工具清单，也不该出现在设置里。
      .filter((def) => !AUX_ONLY_TOOL_NAMES.has(def.name))
      .map((def) => ({
        name: def.name,
        kind: def.kind,
        description: def.spec.description ?? '',
        parameters: toolParamViews(def.spec.parameters)
      }))
    // 技能自带工具也一起列出（不再区分主 AI 是否可见）；谁能调哪些由「角色」页决定。
    for (const skill of allSkills()) {
      const prefix = skill.manifest.toolNamePrefix ?? `${skill.manifest.id}__`
      for (const tool of skill.manifest.tools ?? []) {
        const name = `${prefix}${tool.name}`
        if (rows.some((row) => row.name === name)) {
          continue
        }
        rows.push({
          name,
          kind: tool.kind,
          description: tool.description,
          parameters: toolParamViews(tool.parameters)
        })
      }
    }
    // 用户自定义与插件自带的工具（HTTP）。
    for (const tool of customToolViews(getSettings())) {
      if (!rows.some((row) => row.name === tool.name)) {
        rows.push(tool)
      }
    }
    return rows
  })

  ipcMain.handle('skills:approve', (_event, id: string) => {
    approveSkill(id)
    const current = getSettings()
    return skillViews(current.functionModels, current)
  })

  ipcMain.handle('skills:revoke', (_event, id: string) => {
    revokeSkill(id)
    const current = getSettings()
    return skillViews(current.functionModels, current)
  })

  ipcMain.handle('skills:audit', () => readSkillAudit())

  ipcMain.handle('skills:open-folder', async () => {
    await shell.openPath(ensureUserSkillsDir())
  })

  ipcMain.handle('ollama:status', (_event, model: string) => getOllamaStatus(model))
  ipcMain.handle('ollama:deploy', (_event, model: string) => deployOllama(model))
  ipcMain.handle('ollama:pullModel', (_event, model: string) => pullOllamaModel(model))
  ipcMain.handle('ollama:downloadState', () => getOllamaDownloadState())
  ipcMain.handle('ollama:cancel', () => cancelOllamaDownload())

  ipcMain.handle('sessions:list', (_event, projectRoot: string | null) =>
    listSessions(projectRoot ?? null)
  )

  ipcMain.handle('sessions:get', (_event, id: string) => getSession(id))

  ipcMain.handle('sessions:remove', (_event, id: string) => {
    const session = getSession(id)
    removeSession(id)
    forgetActiveSession(id)
    removeRetrievalBuffer(id, session?.projectRoot ?? null)
  })

  /** 删除单组问答：缓冲、台账与修改日志一起清理。 */
  ipcMain.handle('sessions:deleteQa', (_event, id: string, questionAt: number) => {
    const deleted = deleteSessionQa(id, questionAt)
    if (deleted) {
      send('sessions:changed', null)
    }
    return deleted
  })

  /**
   * 归档：修改日志先落盘，缓冲从列表移除，当前缓冲记忆一并清理。
   * 写日志失败时 archiveSessionById 不删会话，界面会收到异常提示。
   */
  ipcMain.handle('sessions:archive', (_event, id: string) => {
    const session = getSession(id)
    const logId = archiveSessionById(id, 'manual')
    if (!logId) {
      return
    }
    forgetActiveSession(id)
    removeRetrievalBuffer(id, session?.projectRoot ?? null)
    debugLog.info(`[归档] 会话 ${id} 已压成修改日志 ${logId}`)
  })

  /** 子 AI 检索缓冲：只读，按次回看原始请求与返回。 */
  ipcMain.handle(
    'retrievalBuffer:list',
    (_event, sessionId: string, projectRoot: string | null) =>
      listRetrievalRecords(sessionId, projectRoot ?? null)
  )

  ipcMain.handle('sessions:compact', (_event, id: string, reason: CompactReason) => {
    const record = compactSessionById(
      id,
      reason,
      reason === 'system-prompt'
        ? '系统提示词已变更'
        : reason === 'tool-change'
          ? '工具定义已变更'
          : '手动压缩'
    )
    // 压缩记录要在聊天流里提示用户：广播一次，界面重取会话列表（带最新 compressions）。
    if (record) {
      send('sessions:compacted', id)
      send('sessions:changed', null)
    }
  })

  ipcMain.handle('sessions:listAll', () => listAllSessions())

  ipcMain.handle(
    'modificationLog:list',
    (_event, query?: string, limit?: number, projectRoot?: string | null) =>
      listModificationLog(query ?? '', limit ?? 100, projectRoot)
  )

  // 首次追问某条修改日志：才把归档问答还原成缓冲；同一日志已有缓冲时直接复用。
  ipcMain.handle(
    'modificationLog:materialize',
    (_event, id: string, projectRoot?: string | null) => {
      const entry = getModificationLogEntry(id)
      if (!entry) {
        return null
      }
      const session = createSessionFromModification(
        getMainProfile(getSettings()).id,
        entry,
        projectRoot ?? null
      )
      rememberActiveSession(projectRoot ?? null, session.id)
      send('sessions:changed', null)
      return session
    }
  )

  // 需求列表：独立文件按项目存；关联项目算一个项目，共享同一份条目。
  ipcMain.handle('requirements:read', (_event, root: string) =>
    listRequirementsGroup(requirementGroup(root ?? ''))
  )
  ipcMain.handle('requirements:save', (_event, root: string, items: unknown) =>
    saveRequirementsGroup(requirementGroup(root ?? ''), items)
  )

  // 项目补充提示词：只存当前项目自己的数据目录，改完由下一轮的签名比对触发缓冲压缩。
  ipcMain.handle('projectPrompt:read', (_event, root: string) => readProjectPrompt(root ?? ''))
  ipcMain.handle('projectPrompt:save', (_event, root: string, text: unknown) =>
    saveProjectPrompt(root ?? '', text)
  )

  // 收录：回答快照跨项目集中保存；增删后广播，侧栏列表即时刷新。
  ipcMain.handle('collections:list', () => listCollectedAnswers())
  ipcMain.handle('collections:add', (_event, input: CollectedAnswerInput) => {
    const list = addCollectedAnswer(input)
    send('collections:changed', null)
    return list
  })
  ipcMain.handle('collections:remove', (_event, id: string) => {
    const list = removeCollectedAnswer(id)
    send('collections:changed', null)
    return list
  })

  // 缓冲按项目记忆：切项目/重启后由渲染层按这个记录恢复现场。
  ipcMain.handle('sessions:setActive', (_event, projectRoot: string | null, id: string | null) => {
    rememberActiveSession(projectRoot ?? null, id ?? null)
  })

  // 问题级缓冲已移除：只保留扫描报告本身。

  ipcMain.handle('attachments:pick', (_event, projectRoot: string | null) =>
    pickAttachments(projectRoot ?? null)
  )

  ipcMain.handle('attachments:readPaths', (_event, paths: string[], projectRoot: string | null) =>
    readAttachmentFiles(paths, projectRoot ?? null)
  )

  ipcMain.handle('attachments:readClipboard', (_event, projectRoot: string | null) =>
    readClipboardAttachments(projectRoot ?? null)
  )

  ipcMain.handle('attachments:readImage', (_event, dataUrl: string, name?: string) =>
    readClipboardImageData(dataUrl, name)
  )

  ipcMain.handle('chat:send', async (event, request: ChatSendRequest): Promise<ChatSendResponse> => {
    const attachments = normalizeIncomingAttachments(request?.attachments)
    const attachmentMetas = attachments.map(attachmentMeta)
    const images = imageAttachments(attachments)
    const rawText = (request?.text ?? '').trim()
    if (!rawText && attachmentMetas.length === 0) {
      throw new Error('消息内容为空')
    }
    // 只上传附件时给模型和界面一个可理解的提问文本，正文仍放在 context 里。
    let text = rawText || attachmentPrompt(attachmentMetas)
    // 文本附件并入 context；图片走多模态 content，不塞进文本上下文。
    const attachmentText = buildAttachmentContext(attachments)
    const context = [request?.context?.trim(), attachmentText].filter(Boolean).join('\n\n') || undefined
    if (runs.has(request.runId)) {
      throw new Error('该请求已经在运行中')
    }
    const settings = getSettings()
    // 用户在输入框用 /persona 指定的角色：命中且启用时，本轮不再让辅助 AI 判断角色。
    const requestedRole = roleById(settings.roles, request.answerRole)
    const forcedRole = requestedRole?.enabled ? requestedRole : undefined
    const initialRoleId = forcedRole?.id ?? defaultRoleId(settings.roles)
    setAuxOutputLanguage(settings.language)
    const profile = getMainProfile(settings)
    /** 余额报警：异步查一次，不阻塞本轮；低于报警金额才推给界面。 */
    void checkBalanceAlert(profile, settings.balanceAlertYuan).then((alert) => {
      if (alert) {
        send('balance:alert', alert)
      }
    })
    const analysisDisabled = isAuxiliaryFunctionDisabled(settings, 'projectAnalyzer')
    const analysisProfile = getFunctionProfile(settings, 'projectAnalyzer')
    const analysisFallback = analysisDisabled
      ? undefined
      : cloudFallbackFor(settings, analysisProfile)
    if (!profile.model.trim()) {
      throw new Error('当前模型未填写模型名称，请先在设置中配置')
    }
    let projectRoot = request.projectRoot ?? null
    if (projectRoot && !projectService.hasProject(projectRoot)) {
      throw new Error('项目未打开')
    }
    /** 已经有问答在跑的缓冲：路由不能把新问题并进去，否则两轮会写乱同一份历史。 */
    const busySessions = new Set(request.busySessionIds ?? [])
    /** 这一轮刚打开项目时接住的那条会话：必须沿用，不能让路由重新判定成新话题。 */
    let openedSessionId: string | null = null

    const currentSession = request.sessionId ? getSession(request.sessionId) : null
    /**
     * 只要点选了确认项，就按「回答上一轮」处理，不调路由模型。
     * 不做本地历史推断：上一轮以 ask_user 结束不代表这一条是回答，
     * 用户可能忽略确认卡、直接改问别的。
     */
    let answeringAsk = request.answeringAsk === true
    /**
     * 未打开项目时，上一轮「要不要打开项目」卡片的选项在这里兑现：
     * - 「打开项目文件夹…」：弹目录选择框，打开后把这一轮还原成用户刚才那条问题重跑；
     * - 「打开 <路径>」：打开辅助 AI 从原话里摘出、且本地校验为真实目录的路径；
     * - 「我直接提供路径」：不调模型，回一张追问卡片等用户下一条消息里的路径；
     * - 「继续不打开项目」：按原样交给主 AI。
     * 第一轮不做任何路径猜测：用户的问题可能根本不需要项目，由辅助 AI 先判断。
     */
    const projectAsk = answeringAsk ? matchProjectAskOption(text) : null
    let projectAskFollowUp: 'path' | 'self' | null =
      projectAsk?.kind === 'provide' ? 'path' : projectAsk?.kind === 'self' ? 'self' : null
    if (!projectRoot && projectAsk) {
      let dir: string | null = null
      if (projectAsk.kind === 'path') {
        dir = existingDirectory(projectAsk.path)
      }
      const previousQuestion = [...(currentSession?.messages ?? [])]
        .reverse()
        .find((message) => message.role === 'user')
        ?.content.trim()
      if (dir) {
        const info = projectService.open(dir)
        projectRoot = info.root
        persistProjects()
        // 先接住「未打开项目」时的聊天，再广播项目状态：界面刷新会话列表时才看得到这条会话。
        adoptNoProjectSessions(info.root)
        // 项目里已经有会话时整体迁移会跳过，这一条单独搬过去，否则本轮就成了没有历史的会话。
        if (currentSession && (currentSession.projectRoot ?? null) !== info.root) {
          moveSessionToProject(currentSession.id, info.root)
        }
        // 先记住这条会话：界面刷新时恢复到它，而不是恢复成空白缓冲。
        if (currentSession) {
          rememberActiveSession(info.root, currentSession.id)
          openedSessionId = currentSession.id
        }
        broadcastProject()
        // 打开项目后这一轮就是用户刚才那条问题，不再按「回答确认项」处理。
        if (previousQuestion) {
          text = previousQuestion
        }
        answeringAsk = false
        projectAskFollowUp = null
      } else if (projectAsk.kind === 'skip') {
        // 选了「继续不打开项目」：还原成原始问题，按现有信息回答。
        if (previousQuestion) {
          text = previousQuestion
        }
        answeringAsk = false
      }
    }
    // 手打路径：只有上一轮问过项目时才自动打开，其他情况一概不猜路径。
    if (!projectRoot && !projectAsk && awaitingProjectPath(currentSession?.messages ?? [])) {
      const dir = firstExistingDirectory(text)
      if (dir) {
        const info = projectService.open(dir)
        projectRoot = info.root
        persistProjects()
        adoptNoProjectSessions(info.root)
        if (currentSession && (currentSession.projectRoot ?? null) !== info.root) {
          moveSessionToProject(currentSession.id, info.root)
        }
        if (currentSession) {
          rememberActiveSession(info.root, currentSession.id)
          openedSessionId = currentSession.id
        }
        broadcastProject()
      }
    }
    const inProject = (session: Session | null): Session | null =>
      session && (session.projectRoot ?? null) === projectRoot ? session : null
    const controller = new AbortController()
    /**
     * 每次模型请求都会在这个 signal 上挂一个转发器（保证「停止」能中断正在读的流），
     * 一个长任务几十轮就会超过 Node 默认的 10 个监听上限并刷警告。
     * 这些监听都是必需的、且随 run 结束一起回收，所以直接放开数量限制。
     */
    setMaxListeners(0, controller.signal)
    runs.set(request.runId, { controller, projectRoot })

    sendEvent({
      type: 'started',
      runId: request.runId,
      sessionId: request.sessionId ?? '',
      profileId: profile.id,
      model: profile.model,
      roleName: roleById(settings.roles, initialRoleId)?.name,
      // 界面靠这个把这一轮改挂到刚打开的项目上：发送时还没有项目。
      projectRoot,
      // 没被 /persona 指定时这只是默认角色占位：界面先用上一轮角色顶着，等判断结果到了再覆盖。
      roleProvisional: !forcedRole
    })

    /**
     * 费用账本：prepare 阶段的定位子 AI 与执行阶段的主 AI 共用一份，
     * 门槛比的是「这一次提问合计花了多少」。
     */
    const costGuard = createCostGuard(settings.costAlertYuan)
    const auxSteps: AuxStep[] = []
    /**
     * 本轮辅助模型的逐轮输入输出。界面靠 aux_io 事件即时显示，
     * 这里额外留一份，才能既写进会话、又把每一轮挂到它所属的步骤上。
     * 之前只发事件不留存：重启后「快速扫描」卡片里只剩摘要和费用，
     * 子 AI 到底收到什么、回了什么，完全看不到。
     */
    const auxIos: AuxIO[] = []
    const emit = (event: ChatEvent): void => {
      if (event.type === 'aux_step') {
        upsertAuxStep(auxSteps, event.step)
      }
      if (event.type === 'aux_io') {
        upsertAuxIo(auxIos, event.io)
      }
      sendEvent(event)
    }

    // 先取当前缓冲历史供「运行事实缺失」判断；路由仍会重新决定最终用哪份缓冲。
    const provisionalSession = inProject(currentSession)
    const provisionalHistory = provisionalSession?.messages ?? []
    // 回答 ask_user 选项时不再追问写权限/运行时事实：用户刚做的选择就是回答，
    // 再弹一次会把它当成新任务拦住。
    let preflight: PreflightQuestion | null = answeringAsk
      ? projectAskFollowUp === 'path'
        ? projectPathFollowUp()
        : projectAskFollowUp === 'self'
          ? projectSelfOpenNotice()
          : null
      : projectRoot
        ? (needsRuntimeFacts(text, provisionalHistory, images.length > 0) ??
          needsWritePermission(text, provisionalHistory, images.length > 0, {
            projectRoot,
            resolve: (ref) => {
              try {
                const access = projectService.resolveAccess(ref, projectRoot)
                return access.label && !access.writable
                  ? { label: access.label, writable: false, root: access.root }
                  : null
              } catch {
                // 正文里的 @名字/路径 不一定是关联项目，解不开就当没命中。
                return null
              }
            },
            readonlyAssocs: projectService
              .getAssociations(projectRoot)
              .filter((item) => !item.writable)
              .map((item) => ({ name: item.name, root: item.root }))
          }))
        : null
    let versionBlock: string | undefined
    let scan: ContextScanResult | undefined

    /**
     * 项目管理者：第一步用户行为判断（判断语义并选择主 AI 角色）。
     * 关闭即全停——不判断角色、不拆词、不扫描、不路由，主 AI 直接基于原始上下文回答。
     */
    let keywordPlan: KeywordPlan = {
      answerRole: initialRoleId,
      needScan: false,
      needVersion: isVersionTopic(text),
      keywords: []
    }
    let keywordCall: ModelCallDetail | undefined
    let keywordIoIds: string[] = []
    /** 角色最终是按模型、本地加强还是沿用上一轮决定的，落进打分快照便于排查。 */
    let roleBranch = '用户行为判断'
    const keywordIoMark = auxIos.length

    let routingFailed = false
    let decision: BufferDecision
    let routingUsage: Usage = { ...EMPTY_USAGE }
    let routingCall: ModelCallDetail | undefined
    let routingIoIds: string[] = []
    /** 没走模型打分的分支也要留一条记录，事后能看出是“没打分”而不是“查不到”。 */
    const staticScoring = (branch: string): BufferScoring => ({
      branch,
      modelCalled: false,
      candidates: []
    })

    sendEvent({
      type: 'stage',
      runId: request.runId,
      stage: 'prepare',
      status: 'running',
      model: analysisDisabled ? undefined : analysisProfile.model,
      detail: '判断用户行为并准备项目上下文'
    })

    /**
     * 回答确认项的角色：默认沿用上一轮——不判角色直接取默认角色会让「确认修改」掉到普通回答，
     * 提示词与工具清单一起被换掉，写工具全被拦。
     * 但上一轮是普通回答时例外：普通回答只做沟通，用户点确认项往往意味着接下来要动手，
     * 这里补一次辅助 AI 角色判断（只取角色，不扫描、不重路由）。
     * 用户用 /persona 明确指定了角色时以用户为准，不再判断。
     */
    const generalRoleId = roleById(settings.roles, 'general')?.id ?? 'general'
    const inheritedAnswerRole = forcedRole
      ? forcedRole.id
      : inheritedAnswerRoleId(provisionalHistory, settings.roles, initialRoleId)
    const judgeAnswerRole = answeringAsk && !forcedRole && inheritedAnswerRole === generalRoleId

    /**
     * 项目管理者规则只生成一次，三处请求（用户行为判断、扫描整理、路由打分）共用。
     * 角色目录按启用角色动态生成：任一阶段用了不同的规则文本，
     * 前缀就会从角色列表处分叉，服务端缓存无法跨阶段命中。
     */
    const analyzerRoles = settings.roles
      .filter((role) => role.enabled)
      .map((role) => ({
        id: role.id,
        name: role.name,
        description: role.description
      }))
    const analyzerRules = analyzerRoles.length ? buildAnalyzerRules(analyzerRoles) : undefined

    if (answeringAsk && !judgeAnswerRole) {
      // 点选 ask_user 选项是在回答上一轮的确认，不是新提问。直接给事实，不调模型：
      // 否则模型只能从选项短文本猜，容易判成新业务 → 重扫。
      keywordPlan = {
        answerRole: inheritedAnswerRole,
        needScan: false,
        needVersion: false,
        keywords: [],
        skipReason: '回答上一轮的确认选项，复用已有上下文',
        reason: '回答上一轮的确认选项，未做用户行为判断'
      }
    } else if (judgeAnswerRole && analysisDisabled) {
      // 上一轮是普通回答，必须先判角色才能继续。辅助 AI 关闭时不做静默降级，让用户开了再发。
      runs.delete(request.runId)
      throw new Error(
        '回答确认项需要先判断本轮角色，但「项目管理者」辅助 AI 已关闭：请在设置中开启后重新点选选项'
      )
    } else if (analysisDisabled) {
      keywordPlan = {
        answerRole: initialRoleId,
        needScan: false,
        needVersion: isVersionTopic(text),
        keywords: [],
        skipReason: '已关闭项目管理者，不进行用户行为判断',
        reason: '已关闭项目管理者'
      }
    } else {
      upsertAuxStep(auxSteps, {
        id: 'keywords',
        kind: 'keywords',
        label: '项目管理者·用户行为判断',
        detail: '正在判断用户行为并提取检索词…',
        status: 'running',
        model: analysisProfile.model
      })
      try {
        const current = inProject(currentSession)
        const bufferSummary = current
          ? [
              current.digest?.trim() ? `摘要：${current.digest.trim()}` : '',
              current.title ? `标题：${current.title}` : '',
              ...current.messages.slice(-2).map((message) =>
                `${message.role === 'user' ? '最近提问' : '最近回答'}：${message.content.slice(0, 400)}`
              )
            ]
              .filter(Boolean)
              .join('\n')
          : ''
        keywordPlan = await extractKeywords({
          text,
          // 没打开项目时明确告知辅助 AI：这一问可能根本不需要项目。
          projectOpen: Boolean(projectRoot),
          // 本轮带附件时明确告知辅助 AI：省略指代默认指附件，避免判成指代不明。
          attachments: attachmentMetas,
          // 与扫描整理、路由打分共用带行号项目信息：三段请求的固定前缀逐字一致，
          // 服务端前缀缓存才能从【规则】一直命中到【内容】之前。
          projectInfo: projectRoot ? numberedProjectInfo(projectRoot).text : '',
          bufferSummary,
          profile: analysisProfile,
          fallbackProfile: analysisFallback,
          signal: controller.signal,
          roles: analyzerRoles,
          rules: analyzerRules,
          // 用户已用 /persona 指定角色：只让辅助 AI 判断扫描与关键词，不再判断角色。
          forcedRole: forcedRole
            ? { id: forcedRole.id, name: forcedRole.name }
            : undefined,
          // 编程角色由插件提供（plugin:xxx:coder），扫描闸门必须认这个 id。
          programmingRoleId: providedRoleId(settings.roles, 'coder'),
          onTrace: (round) =>
            emit({
              type: 'aux_io',
              runId: request.runId,
              io: {
                id: `keywords-${request.runId}`,
                kind: 'keywords',
                label: '项目管理者·用户行为判断',
                rounds: [round]
              }
            })
        })
        // 没有项目且辅助 AI 判断「不给项目答不好」：先确认是否打开项目，不调主 AI。
        if (!projectRoot && !preflight && keywordPlan.needProject) {
          preflight = buildProjectAskQuestion(keywordPlan.projectHint)
        }
        if (forcedRole) {
          // 兜底：即使模型仍输出了别的角色，也以用户指定为准。
          keywordPlan.answerRole = forcedRole.id
          roleBranch = '用户指定角色'
        } else {
          // 角色置信分：≥7 听模型，5–7 本地加强判断，<5 沿用上一轮角色。
          const decided = decideAnswerRole({
            roleScore: keywordPlan.roleScore,
            secondRole: keywordPlan.secondRole,
            secondScore: keywordPlan.secondScore,
            modelRole: keywordPlan.answerRole,
            text,
            hasAttachments: attachmentMetas.length > 0,
            history: provisionalHistory,
            roles: settings.roles
          })
          keywordPlan.answerRole = decided.role
          roleBranch = decided.branch
        }
        if (judgeAnswerRole) {
          // 只借这次判断要角色：确认项不重扫、不重路由，上下文沿用上一轮。
          keywordPlan.needScan = false
          keywordPlan.keywords = []
          keywordPlan.needVersion = false
          keywordPlan.skipReason = '回答上一轮的确认选项，复用已有上下文'
          roleBranch = `回答确认项·辅助AI判角色（${roleBranch}）`
        }
        keywordCall = keywordPlan.call
        keywordIoIds = auxIos.slice(keywordIoMark).map((io) => io.id)
        const answerRoleName =
          roleById(settings.roles, keywordPlan.answerRole)?.name ?? keywordPlan.answerRole
        const step: AuxStep = {
          id: 'keywords',
          kind: 'keywords',
          label: '项目管理者·用户行为判断',
          answerRoleName,
          detail: (() => {
            const roleName = answerRoleName
            const roleLabel = forcedRole ? `${roleName}（用户指定）` : roleName
            return keywordPlan.needScan
              ? `${roleLabel}：需要扫描源码${
                  typeof keywordPlan.scanScore === 'number'
                    ? `（扫描价值 ${keywordPlan.scanScore}/10）`
                    : ''
                }`
              : `${roleLabel}：${keywordPlan.skipReason ?? '本轮不需要扫描'}`
          })(),
          status: 'completed',
          model: keywordPlan.profile?.model ?? analysisProfile.model,
          usage: keywordPlan.usage,
          cost: keywordCall?.cost,
          elapsedMs: keywordCall?.elapsedMs,
          ioIds: keywordIoIds.length ? keywordIoIds : undefined,
          scoring: {
            branch: roleBranch,
            modelCalled: true,
            candidates: [],
            reason: keywordPlan.reason,
            answerRole: keywordPlan.answerRole,
            needScan: keywordPlan.needScan,
            scanScore: keywordPlan.scanScore,
            skipReason: keywordPlan.skipReason,
            keywords: keywordPlan.keywords,
            needVersion: keywordPlan.needVersion
          }
        }
        upsertAuxStep(auxSteps, step)
        sendEvent({ type: 'aux_step', runId: request.runId, step })
      } catch (error) {
        if (controller.signal.aborted) {
          runs.delete(request.runId)
          sendEvent({ type: 'cancelled', runId: request.runId, sessionId: request.sessionId ?? '' })
          return { sessionId: request.sessionId ?? '' }
        }
        if (judgeAnswerRole) {
          // 回答确认项必须拿到角色：判断失败就中断本轮让用户重发，不静默沿用普通回答。
          debugLog.error('[项目管理者] 回答确认项的角色判断失败', error)
          runs.delete(request.runId)
          throw error instanceof Error ? error : new Error(String(error))
        }
        debugLog.error('[项目管理者] 用户行为判断失败，本轮跳过扫描', error)
        keywordPlan = {
          answerRole: initialRoleId,
          needScan: false,
          needVersion: isVersionTopic(text),
          keywords: [],
          skipReason: '用户行为判断失败，本轮不进行本地语义检索',
          reason: '用户行为判断失败，本轮不进行本地语义检索'
        }
        const step: AuxStep = {
          id: 'keywords',
          kind: 'keywords',
          label: '项目管理者·用户行为判断',
          detail: '用户行为判断失败，本轮跳过扫描',
          status: 'failed',
          model: analysisProfile.model,
          scoring: {
            branch: '用户行为判断失败，本轮跳过扫描',
            modelCalled: false,
            candidates: [],
            reason: keywordPlan.reason,
            answerRole: keywordPlan.answerRole,
            needScan: keywordPlan.needScan,
            scanScore: keywordPlan.scanScore,
            skipReason: keywordPlan.skipReason,
            keywords: keywordPlan.keywords,
            needVersion: keywordPlan.needVersion
          }
        }
        upsertAuxStep(auxSteps, step)
        sendEvent({ type: 'aux_step', runId: request.runId, step })
      }
    }

    /**
     * 版本信息由用户行为判断阶段一并判读（needVersion）：只有在找 bug / 明确问版本时才附。
     * 原来只要问题里出现「版本」二字就整块塞进扫描报告，普通任务里是纯噪音。
     * 本地读仓库不花 token，且必须在扫描前算好，才能作为 localFacts 进入报告。
     */
    if (keywordPlan.needVersion && projectRoot && !analysisDisabled && !preflight) {
      try {
        const storeInfo = inspectVersionStore(projectRoot)
        versionBlock = formatVersionStoreBrief(storeInfo)
        const step: AuxStep = {
          id: 'version-store',
          kind: 'scan',
          label: '本地版本仓库检查',
          detail:
            storeInfo.versionCount > 0
              ? `本地读取到 ${storeInfo.versionCount} 个版本，未调用模型`
              : storeInfo.otherStores.length > 0
                ? `本地读取为 0 个版本，其它数据目录另有 ${storeInfo.otherStores.length} 处版本仓库`
                : '本地读取完成：该项目还没有 AI 版本，未调用模型',
          status: 'completed',
          elapsedMs: 0
        }
        upsertAuxStep(auxSteps, step)
        sendEvent({ type: 'aux_step', runId: request.runId, step })
      } catch (error) {
        debugLog.error('[版本] 本地版本检查失败', error)
      }
    }

    /**
     * 目录画像：检索开始前把「哪些目录不该进检索」定下来。
     *
     * 零成本规则（gitignore / 产物名模式 / 产物特征）同步生效；
     * AI 只判规则认不出的歧义目录，且指纹（一二级目录路径集合）没变就直接复用磁盘结论，
     * 所以一个项目一辈子大约只问 1~3 次，不是每轮都花钱。
     * 结论只影响主动检索，不影响显式读文件。
     */
    if (projectRoot && settings.toolsEnabled && !analysisDisabled && !controller.signal.aborted) {
      const dirJudge = makeDirJudge({
        profile: analysisProfile,
        fallbackProfile: analysisFallback,
        signal: controller.signal
      })
      try {
        await refreshDirProfile({ root: projectRoot, judge: dirJudge?.judge })
        const judgeUsage = dirJudge?.usage()
        if (judgeUsage) {
          // 目录判定属准备阶段，用量并入路由那一栏，保证账单里看得见。
          routingUsage = addUsage(routingUsage, judgeUsage)
        }
      } catch (error) {
        // 画像失败不能影响本轮回答：退回纯名字规则。
        debugLog.info(`[目录画像] 刷新失败，退回静态规则：${String(error)}`)
      }
    }

    // 扫描是 opt-in：用户行为判断判了 needScan=true 才跑（非代码问题、关闭、澄清都不扫）。
    // 用户行为判断会把「不需要扫描」的理由写进 skipReason，跳过时面板能看到具体原因。
    const scanDetail = analysisDisabled
      ? '已关闭项目管理者：主 AI 直接基于原始上下文回答'
      : preflight
        ? preflight.auxDetail ?? '先向用户澄清，未扫描'
        : keywordPlan.needScan
          ? undefined
          : keywordPlan.skipReason ?? '用户行为判断认为本轮不需要扫描，复用已有上下文'
    const askParserInstall = (
      specs: import('@core/parser-manager').LanguageSpec[]
    ): Promise<boolean> => confirmParserInstall(specs, emit, request.runId)
    if (scanDetail) {
      const step: AuxStep = {
        id: 'scan',
        kind: 'scan',
        label: '快速扫描上下文',
        detail: scanDetail,
        status: 'skipped'
      }
      upsertAuxStep(auxSteps, step)
      sendEvent({ type: 'aux_step', runId: request.runId, step })
    } else if (projectRoot && settings.toolsEnabled) {
      const scanProfile = analysisProfile
      /**
       * 整理子 AI 也用项目管理者同一个模型：扫描后整理检索词（补/删）与命中位置排序。
       * 不写路径、不复述代码，本地按编号删词、重排位置条。
       */
      const organizeProfile = analysisProfile
      const organizeFallbackProfile = analysisFallback
      /**
       * 快速扫描先把命中行开成候选表，让项目管理者判断哪一条才是实现落点，
       * 结论放在本地报告上方。主 AI 第一轮就能带着落点开工，不必再花一轮独立定位。
       */
      const scanLocate = makeLocateRunner({
        settings,
        profile: analysisProfile,
        fallbackProfile: analysisFallback,
        projectRoot,
        toolExec: makeSkillToolExec({
          runId: request.runId,
          settings,
          projectRoot,
          costGuard,
          signal: controller.signal,
          emit
        }),
        readTracker: createReadTracker()
      })
      /**
       * 扫描里定位子 AI 的轮次区间：跑完才知道它发了几轮，
       * 因此先记下标、结束时把那几轮挂到「快速扫描」这一步上。
       */
      const scanIoMark = auxIos.length
      /**
       * 先发一个 running 的扫描步骤：整理子 AI 的 IO 在扫描过程中实时产生，
       * 若此时还没有步骤可挂，界面会先把它当「未归属」列在流程末尾，
       * 扫描完成后再挂到本步骤，于是同一份 IO 在两个位置各显示一次。
       * 先立步骤、每轮 IO 当场挂上去，从头到尾只有一份归属。
       */
      const scanStepId = 'scan'
      const runningScanStep: AuxStep = {
        id: scanStepId,
        kind: 'scan',
        label: '快速扫描上下文',
        detail: '正在本地检索并整理检索词…',
        status: 'running',
        model: scanProfile.model
      }
      upsertAuxStep(auxSteps, runningScanStep)
      sendEvent({ type: 'aux_step', runId: request.runId, step: runningScanStep })
      try {
        scan = await scanContext({
          runId: request.runId,
          profile: scanProfile,
          projectRoot,
          text,
          localFacts: versionBlock,
          // 只有用户行为判断返回有效关键词且 needScan=true 才会进入这里。
          keywords: keywordPlan.keywords,
          regex: keywordPlan.regex === true,
          maxFileReadKB: settings.maxFileReadKB,
          readPolicy: readPolicyOf(settings),
          rules: analyzerRules,
          signal: controller.signal,
          emit,
          askParserInstall,
          locate: scanLocate,
          organizeProfile,
          organizeFallbackProfile,
          /**
           * 整理轮次累进同一个 IO：快速扫描卡片与语义检索卡片展示的是这一份。
           * 每轮都做补词、删词、删位置；add 为空时收工，最多 3 轮。
           */
          onOrganizeTrace: (round) => {
            const ioId = `organize-${request.runId}`
            const existing = auxIos.find((io) => io.id === ioId)
            const prevRounds = existing?.rounds ?? []
            upsertAuxIo(auxIos, {
              id: ioId,
              kind: 'scan',
              label: '语义检索·过滤 + 补词定位',
              rounds: [
                ...prevRounds,
                {
                  round: round.roundNo,
                  input: round.input,
                  output: round.output,
                  model: round.model,
                  cost: round.cost as never
                }
              ]
            })
            sendEvent({
              type: 'aux_io',
              runId: request.runId,
              io: auxIos.find((io) => io.id === ioId)!
            })
            // 每轮当场挂到扫描步骤：IO 一出现就有归属，不会先落到 loose 区块再被补挂。
            attachAuxIos(auxSteps, scanStepId, [ioId], request.runId)
          }
        })
      } catch (error) {
        if (controller.signal.aborted) {
          runs.delete(request.runId)
          sendEvent({ type: 'cancelled', runId: request.runId, sessionId: request.sessionId ?? '' })
          return { sessionId: request.sessionId ?? '' }
        }
        debugLog.error('[快速扫描] 失败，继续使用原始上下文', error)
      }
      // 定位子 AI 的每一轮输入输出都归到「快速扫描」这一步，卡片里直接展开看。
      attachAuxIos(
        auxSteps,
        'scan',
        auxIos.slice(scanIoMark).map((io) => io.id),
        request.runId
      )
    }

    /**
     * 归档修改日志命中：只把缓冲还没删除的记录交给路由。
     * sessionId 就是它归档来源的缓冲，路由候选里的 id 与之一致，模型能直接把日志和候选对上。
     */
    const archiveLogs: ArchiveLogCandidate[] = (() => {
      if (!scan?.archiveHits?.length || !projectRoot) {
        return []
      }
      const live = new Set(listSessions(projectRoot).map((item) => item.id))
      return scan.archiveHits
        .filter((hit) => live.has(hit.entry.sessionId))
        .slice(0, 8)
        .map((hit) => ({
          id: hit.entry.id,
          sessionId: hit.entry.sessionId,
          bufferTitle: hit.entry.title,
          at: hit.entry.at,
          kind:
            hit.entry.kind ??
            ((hit.entry.changes?.length ?? 0) > 0 || hit.entry.versionIds.length > 0
              ? 'write'
              : 'read'),
          matched: hit.matched,
          brief: (hit.entry.summary || hit.entry.question || '').slice(0, 600)
        }))
    })()
    /** 路由选中的、要写进报告的归档日志（最多两条）。 */
    let selectedArchiveLogs: ArchiveLogCandidate[] = []

    /**
     * 第五步：路由打分。扫描已经拿到 evidence，这里只调一次 decideBuffer：
     * 用户行为判断阶段已经定好 needScan / keywords / needVersion，路由只负责选缓冲。
     */
    let session: Session | null = null
    /** 是否复用历史缓冲：只有复用才做「根据情况压缩」，新缓冲永远不压。 */
    let reusedHistory = false
    if (openedSessionId) {
      // 打开项目后重跑的是用户原来那条问题，属于续问：交给路由会因为没有历史被判成新话题，
      // 于是凭空多出一条缓冲，原会话的上下文也传不给辅助 AI。
      decision = {
        action: 'continue',
        reason: '打开项目后继续原会话，未调用模型',
        continuation: true,
        usage: { ...EMPTY_USAGE },
        scoring: staticScoring('打开项目后继续原会话')
      }
      sendEvent({
        type: 'buffer_decision',
        runId: request.runId,
        message: '打开项目后继续原会话'
      })
    } else if (answeringAsk) {
      const current = inProject(currentSession)
      decision = {
        action: current ? 'continue' : 'new',
        reason: current
          ? '回答上一轮的确认选项，沿用当前缓冲'
          : '回答上一轮的确认选项，但当前缓冲不存在，已新建',
        continuation: true,
        usage: { ...EMPTY_USAGE },
        scoring: staticScoring('回答上一轮的确认选项，未调用模型')
      }
      sendEvent({
        type: 'buffer_decision',
        runId: request.runId,
        message: '沿用当前缓冲，回答上一轮的确认选项'
      })
    } else if (currentSession?.sourceLogId) {
      // 用户从归档日志还原了缓冲：选择已经明确，不再路由，直接沿用当前缓冲。
      const current = inProject(currentSession)
      decision = {
        action: current ? 'continue' : 'new',
        reason: current
          ? '归档日志还原的缓冲，直接沿用当前缓冲，未做路由打分'
          : '归档日志还原失败，当前缓冲不存在，已新建',
        continuation: true,
        usage: { ...EMPTY_USAGE },
        scoring: staticScoring('归档日志还原的缓冲，未调用模型')
      }
      upsertAuxStep(auxSteps, {
        id: 'routing',
        kind: 'routing',
        label: '项目管理者·路由打分',
        detail: '归档日志还原的缓冲，直接沿用当前缓冲',
        status: 'skipped',
        model: analysisProfile.model
      })
      sendEvent({
        type: 'buffer_decision',
        runId: request.runId,
        message: '归档日志还原的缓冲，直接沿用当前缓冲'
      })
    } else if (analysisDisabled) {
      // 关闭项目管理者：完全不发模型请求，用本地事实决定沿用/新建。
      const current = inProject(currentSession)
      const explicitNewTopic = questionIntent(text).explicitNewTopic
      const reuseCurrent = Boolean(current?.messages.length) && !explicitNewTopic
      decision = {
        action: reuseCurrent ? 'continue' : 'new',
        reason: explicitNewTopic
          ? '已关闭项目管理者：用户明确换话题，新建缓冲'
          : reuseCurrent
            ? '已关闭项目管理者，沿用当前缓冲'
            : '已关闭项目管理者，当前没有可复用的缓冲，已新建',
        usage: { ...EMPTY_USAGE },
        scoring: staticScoring(
          explicitNewTopic
            ? '已关闭项目管理者：明确换话题，本地新建'
            : reuseCurrent
              ? '已关闭项目管理者：本地沿用当前'
              : '已关闭项目管理者：无可复用，本地新建'
        )
      }
    } else {
      sendEvent({
        type: 'buffer_decision',
        runId: request.runId,
        message: '正在整理对话上下文…'
      })
      upsertAuxStep(auxSteps, {
        id: 'routing',
        kind: 'routing',
        label: '项目管理者·路由打分',
        detail: '正在整理对话上下文…',
        status: 'running',
        model: analysisProfile.model
      })
      // 只统计本轮路由自己产生的 IO：关键词和扫描的 IO 已挂在各自步骤上。
      const routingIoMark = auxIos.length
      try {
        decision = await decideBuffer({
          currentSession: inProject(currentSession),
          sessions: listSessions(projectRoot).filter((item) => !busySessions.has(item.id)),
          profile: analysisProfile,
          fallbackProfile: analysisFallback,
          text,
          context,
          anchor: request.anchor ?? null,
          signal: controller.signal,
          projectRoot,
          timepoints: bufferTimepoints(profile.provider, profile.model),
          evidence: scan?.evidence,
          archiveLogs,
          rules: analyzerRules,
          onTrace: (round) =>
            emit({
              type: 'aux_io',
              runId: request.runId,
              io: {
                id: `router-${request.runId}`,
                kind: 'routing',
                label: '项目管理者·路由打分',
                rounds: [round]
              }
            })
        })
        routingUsage = addUsage(routingUsage, decision.usage ?? { ...EMPTY_USAGE })
        routingCall = decision.call
        routingIoIds = auxIos.slice(routingIoMark).map((io) => io.id)
      } catch (error) {
        if (controller.signal.aborted) {
          runs.delete(request.runId)
          sendEvent({ type: 'cancelled', runId: request.runId, sessionId: request.sessionId ?? '' })
          return { sessionId: request.sessionId ?? '' }
        }
        debugLog.error('[项目分析] 路由打分失败，沿用默认路由', error)
        routingFailed = true
        decision = {
          action: currentSession ? 'continue' : 'new',
          reason: '路由打分失败，已使用默认缓冲',
          scoring: staticScoring('路由失败，使用默认缓冲')
        }
        upsertAuxStep(auxSteps, {
          id: 'routing',
          kind: 'routing',
          label: '项目管理者·路由打分',
          detail: '整理对话上下文时出错，已继续',
          status: 'failed',
          model: analysisProfile.model
        })
        sendEvent({
          type: 'notice',
          runId: request.runId,
          message: '历史缓冲路由打分失败，已继续使用默认缓冲。',
          warning: true
        })
      }
    }

    /** 扫描口径由用户行为判断阶段定；路由只决定缓冲归属，不覆盖 needScan / keywords。 */
    decision = {
      ...decision,
      needScan: keywordPlan.needScan,
      needVersion: keywordPlan.needVersion || undefined,
      keywords: keywordPlan.keywords.length ? keywordPlan.keywords : decision.keywords,
      skipReason: keywordPlan.skipReason ?? decision.skipReason
    }

    // 用户点了「新建缓冲」，但模型认为有旧缓冲相似：弹框让用户决定是否切换。
    // 分数口径：≥8 分高度相似，≥5 分可能相似；低于 5 分不打扰。
    const switchSuggestion = decision.action === 'new' ? decision.switchSuggestion : undefined
    if (switchSuggestion) {
      const minutes = Math.max(0, Math.floor((Date.now() - switchSuggestion.updatedAt) / 60000))
      const ageLabel = minutes < 60 ? `${minutes} 分钟前` : `${Math.floor(minutes / 60)} 小时前`
      const requestId = randomUUID()
      // 交给渲染层弹应用内确认框；主进程等用户选择，超时按「继续新建」兜底。
      const useExisting = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          if (bufferSwitches.delete(requestId)) {
            resolve(false)
          }
        }, 10 * 60 * 1000)
        bufferSwitches.set(requestId, { resolve, timer })
        if (event.sender.isDestroyed()) {
          bufferSwitches.delete(requestId)
          clearTimeout(timer)
          resolve(false)
          return
        }
        event.sender.send('chat:bufferSwitch', {
          requestId,
          level: switchSuggestion.level,
          bufferTitle: switchSuggestion.title,
          size: switchSuggestion.size,
          contentSize: switchSuggestion.contentSize,
          ageLabel,
          score: switchSuggestion.score
        } satisfies BufferSwitchRequest)
      })
      if (useExisting) {
        decision = {
          ...decision,
          action: 'select',
          bufferId: switchSuggestion.sessionId,
          continuation: true,
          reason: `用户确认切换到「${switchSuggestion.title}」（模型 ${switchSuggestion.score.toFixed(1)} 分）`,
          scoring: decision.scoring
            ? {
                ...decision.scoring,
                branch: `选择新建 · 模型提示「${switchSuggestion.title}」${switchSuggestion.score.toFixed(1)} 分 · 用户确认切换`,
                candidates: decision.scoring.candidates.map((candidate) => ({
                  ...candidate,
                  chosen: candidate.id === switchSuggestion.sessionId
                }))
              }
            : undefined
        }
        debugLog.info(`[缓冲] 用户确认切换到「${switchSuggestion.title}」`)
      } else {
        decision = {
          ...decision,
          reason: `${decision.reason ?? '新建缓冲'}（已确认继续新建；模型提示「${switchSuggestion.title}」${switchSuggestion.score.toFixed(1)} 分）`
        }
        debugLog.info(
          `[缓冲] 用户确认继续新建（模型提示「${switchSuggestion.title}」${switchSuggestion.score.toFixed(1)} 分）`
        )
      }
    }

    // 路由自己要离开当前缓冲、切到另一份历史缓冲：先让用户确认，拒绝就留在当前缓冲。
    // 用户点「新建缓冲」后的相似提示上面已经问过，这里不重复弹。
    if (
      !switchSuggestion &&
      decision.action === 'select' &&
      decision.bufferId &&
      decision.bufferId !== currentSession?.id
    ) {
      const targetId = decision.bufferId
      const candidate = decision.scoring?.candidates.find((item) => item.id === targetId)
      const targetTitle = candidate?.title ?? getSession(targetId)?.title ?? targetId
      const requestId = randomUUID()
      // 与「新建缓冲」的相似提示共用确认框；超时或窗口销毁都按「不切换」兜底。
      const confirmed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          if (bufferSwitches.delete(requestId)) {
            resolve(false)
          }
        }, 10 * 60 * 1000)
        bufferSwitches.set(requestId, { resolve, timer })
        if (event.sender.isDestroyed()) {
          bufferSwitches.delete(requestId)
          clearTimeout(timer)
          resolve(false)
          return
        }
        event.sender.send('chat:bufferSwitch', {
          requestId,
          mode: 'switch',
          level: (candidate?.model ?? 0) >= 8 ? 'high' : 'possible',
          bufferTitle: targetTitle,
          size: '—',
          contentSize: candidate ? String(Math.round(candidate.tokens)) : '未知',
          ageLabel: candidate?.ageLabel ?? '',
          score: candidate?.model ?? 0,
          reason: decision.reason ?? ''
        } satisfies BufferSwitchRequest)
      })
      if (confirmed) {
        decision = {
          ...decision,
          reason: `${decision.reason ?? '切换缓冲'}（用户确认切换）`
        }
        debugLog.info(`[缓冲] 用户确认路由切换到「${targetTitle}」`)
      } else {
        decision = {
          ...decision,
          action: currentSession ? 'continue' : 'new',
          bufferId: undefined,
          continuation: undefined,
          reason: `${decision.reason ?? '路由建议切换'}（用户未确认，${
            currentSession ? '留在当前缓冲' : '改为新建缓冲'
          }）`
        }
        debugLog.info(`[缓冲] 用户未确认路由切换到「${targetTitle}」，留在当前缓冲`)
      }
    }

    const analysisUsed = decision.profile ?? analysisProfile
    if (decision.fallbackFrom && !analysisDisabled) {
      sendEvent({
        type: 'notice',
        runId: request.runId,
        message: `本地 Ollama 不可用，项目分析已回退到主 AI（${analysisUsed.model}）。`,
        warning: true
      })
    }

    // 缓冲落定后再取 session / 压缩 / 历史窗口：路由已经看过扫描 evidence。
    if (decision.action === 'select' && decision.bufferId) {
      // 双保险：模型可能点名一个正在跑的缓冲，这里不接受
      session = busySessions.has(decision.bufferId)
        ? null
        : inProject(getSession(decision.bufferId))
      reusedHistory = Boolean(session)
    } else if (decision.action === 'continue') {
      session = inProject(currentSession)
      reusedHistory = Boolean(session)
    }
    if (!session) {
      session = createSession(profile.id, text || attachmentPrompt(attachmentMetas), projectRoot)
      reusedHistory = false
    }
    // 记住该项目当前停留的缓冲（包括路由自动新建的缓冲），切回来时直接恢复。
    rememberActiveSession(projectRoot, session.id)

    /**
     * 复用历史缓冲时的压缩判断（本地、零 token），只在缓冲落定后做：
     * 1. 系统提示词或工具定义变了：旧提示词/旧工具契约下给出的方案与工具结果不再作数，
     *    先压掉，免得当上下文重发；
     * 2. 台账里任一文件的实际内容与读入缓冲时不一致（含 AI 自己写、外部改、删除），
     *    旧工具正文就已作废，必须压成问答对；
     * 3. 前两项都没触发但缓冲太大，按整份缓冲的 token 体量压缩。
     */
    if (reusedHistory) {
      const projectPrompt = readProjectPrompt(projectRoot ?? '')
      const promptSignature = createHash('sha1')
        .update(buildMainRoleSystemPrompt(settings.roles, settings.language))
        // 项目提示词为空时签名与旧版逐字一致，避免升级后无意义地压缩一次缓冲。
        .update(projectPrompt ? `\n${projectPrompt}` : '')
        .digest('hex')
        .slice(0, 16)
      // 工具签名：只跟踪主 AI 实际会看到的定义（辅助工具永不暴露，改它不影响上下文）。
      const toolHashes = Object.fromEntries(
        toolRegistry
          .list()
          .filter((def) => !AUX_ONLY_TOOL_NAMES.has(def.name))
          .map(
            (def) =>
              [
                def.name,
                createHash('sha1').update(JSON.stringify(def.spec)).digest('hex').slice(0, 12)
              ] as const
          )
          .sort(([left], [right]) => left.localeCompare(right))
      )
      const toolSignature = JSON.stringify(toolHashes)
      const previousToolHashes = parseToolSignature(session.toolSignature)
      const changedTools = previousToolHashes
        ? [...new Set([...Object.keys(previousToolHashes), ...Object.keys(toolHashes)])].filter(
            (name) => previousToolHashes[name] !== toolHashes[name]
          )
        : []
      const promptChanged =
        session.systemPromptSignature !== undefined &&
        session.systemPromptSignature !== promptSignature
      let compacted = false
      if (promptChanged) {
        compacted = compactSessionById(session.id, 'system-prompt', '提示词已变更') !== null
      } else if (changedTools.length > 0) {
        const detail = `工具定义变更：${changedTools.slice(0, 8).join('、')}${
          changedTools.length > 8 ? ` 等 ${changedTools.length} 个工具` : ''
        }`
        compacted = compactSessionById(session.id, 'tool-change', detail) !== null
      }
      if (compacted) {
        session = getSession(session.id) ?? session
      }
      updateSessionSystemPromptSignature(session.id, promptSignature)
      updateSessionToolSignature(session.id, toolSignature)
      const fileCheck: ExternalFileCheck = compacted
        ? { changed: [], unreadable: [] }
        : externallyChangedFiles(session, (path, root) =>
            projectService.contentHash(path, root ?? projectRoot)
          )
      for (const item of fileCheck.changed) {
        debugLog.info(
          `[台账] 内容不一致：${item.path}（root=${item.root ?? '默认'}，旧 ${item.was.slice(0, 12)} → 新 ${item.now.slice(0, 12)}）`
        )
      }
      if (fileCheck.unreadable.length > 0) {
        // 读不到 ≠ 被外部修改：多半是关联项目被移除。只剔除失效台账并提示，不压缩整份缓冲。
        for (const item of fileCheck.unreadable) {
          debugLog.info(`[台账] 读取失败（不判为外部修改）：${item.path}（root=${item.root ?? '默认'}）：${item.error}`)
        }
        dropFileLedgerEntries(
          session.id,
          fileCheck.unreadable.map((item) => item.key)
        )
        updateSessionUnreadableFiles(
          session.id,
          fileCheck.unreadable.map((item) => item.path)
        )
        session = getSession(session.id) ?? session
      } else {
        updateSessionUnreadableFiles(session.id, null)
      }
      const changed = fileCheck.changed.map((item) => item.path)
      if (changed.length) {
        const detail = `文件改动：${changed.slice(0, 5).join('、')}${changed.length > 5 ? ` 等 ${changed.length} 个文件` : ''}`
        if (compactSessionById(session.id, 'external-change', detail)) {
          session = getSession(session.id) ?? session
        }
      } else {
        // 文件没变但缓冲内容本身太大：按整份缓冲的 token 体量自动压缩，避免继续把旧载荷带进下一轮。
        const footprint = bufferFootprintTokens(session)
        if (footprint > AUTO_COMPACT_BUFFER_TOKENS) {
          const detail = `缓冲内容 ${Math.round(footprint / 1000)}k tokens，超过 ${Math.round(
            AUTO_COMPACT_BUFFER_TOKENS / 1000
          )}k，自动压缩`
          if (compactSessionById(session.id, 'buffer-reuse', detail)) {
            session = getSession(session.id) ?? session
          }
        }
      }
    }

    // 历史窗口：早期消息压缩成摘要，只把最近若干条原文发给模型。
    const prepared = prepareHistory(session)
    if (prepared.update) {
      updateSessionDigest(session.id, prepared.update.digest, prepared.update.digestUpTo)
      debugLog.info(
        `[历史] 前 ${prepared.update.digestUpTo} 条早期消息已压缩为摘要，保留最近 ${prepared.messages.length} 条原文`
      )
    }
    // 起点由会话自己记（上一次发到哪），不在这里按「保留几条」现裁。
    updateSessionSendFrom(session.id, prepared.sendFrom)
    let history = prepared.messages
    let historyDigest = prepared.digest

    // 路由挑中的归档日志按最终缓冲再过滤一次：同一缓冲的历史已在上下文里，写报告只是重复。
    selectedArchiveLogs = (decision.extraLogIndices ?? [])
      .map((no) => archiveLogs[no - 1])
      .filter((log): log is ArchiveLogCandidate => Boolean(log))
      .filter((log) => log.sessionId !== session?.id)
      .slice(0, 2)
    if (selectedArchiveLogs.length > 0) {
      debugLog.info(`[项目分析] 路由选中归档日志 ${selectedArchiveLogs.length} 条`)
    }

    // 路由挑中的归档日志放进扫描报告：最多两条，且已排除所选缓冲自己的历史。
    if (scan && selectedArchiveLogs.length > 0) {
      const section = [
        '## 归档修改日志命中（来自历史缓冲，最多两条）',
        ...selectedArchiveLogs.map((log) => {
          const hit = scan?.archiveHits?.find((item) => item.entry.id === log.id)
          return hit ? formatModificationLogBrief(hit, log.bufferTitle) : ''
        })
      ]
        .filter(Boolean)
        .join('\n\n')
      const base = scan.contextSummary?.trim() || scan.summary?.trim() || ''
      const merged = base ? `${base}\n\n${section}` : section
      scan.summary = merged
      scan.contextSummary = merged
      if (projectRoot) {
        scan.reportPath = persistScanReport(projectRoot, merged, text) ?? scan.reportPath
      }
      emit({ type: 'aux_summary', runId: request.runId, summary: merged, reportPath: scan.reportPath })
      debugLog.info(`[快速扫描] 归档修改日志写入报告 ${selectedArchiveLogs.length} 条`)
    }

    // 缓冲已落定，这里才写路由的真实结果：
    // 沿用 / 改选 / 新建 + 目标缓冲标题 + 路由给出的理由。
    const bufferTitle =
      session.title.length > 20 ? `${session.title.slice(0, 20)}…` : session.title
    const routingLabel =
      decision.action === 'new'
        ? '新建缓冲'
        : session.id === request.sessionId
          ? '沿用当前缓冲'
          : '改选缓冲'
    const routingDetail = analysisDisabled
      ? (decision.reason ?? `${routingLabel}「${bufferTitle}」`)
      : decision.reason
        ? `${routingLabel}「${bufferTitle}」 · ${decision.reason}`
        : `${routingLabel}「${bufferTitle}」`
    const routingStep: AuxStep = {
      id: 'routing',
      kind: 'routing',
      label: '项目管理者·路由打分',
      detail: answeringAsk
        ? decision.action === 'new'
          ? '回答上一轮的确认选项，新建缓冲'
          : '回答上一轮的确认选项，沿用当前缓冲'
        : routingDetail,
      status: answeringAsk || analysisDisabled ? 'skipped' : routingFailed ? 'failed' : 'completed',
      model: answeringAsk || analysisDisabled ? undefined : analysisUsed.model,
      usage: routingCall?.usage ?? decision.usage,
      cost: routingCall?.cost,
      ioIds: routingIoIds.length ? routingIoIds : undefined,
      elapsedMs: routingCall?.elapsedMs,
      // 是否命中缓冲：新建缓冲即未命中，费用行据此提示「当前还没有缓冲」。
      bufferMiss: decision.action === 'new',
      // 决策依据随消息落库：重启后仍能在辅助面板 / sessions.json 里核对当时的分数与判定。
      scoring: decision.scoring
        ? {
            ...decision.scoring,
            reason: keywordPlan.reason ?? decision.reason,
            needScan: keywordPlan.needScan,
            scanScore: keywordPlan.scanScore,
            skipReason: keywordPlan.skipReason ?? decision.skipReason,
            keywords: keywordPlan.keywords.length ? keywordPlan.keywords : decision.keywords,
            needVersion: keywordPlan.needVersion,
            extraLogIndices: decision.extraLogIndices
          }
        : undefined
    }
    upsertAuxStep(auxSteps, routingStep)
    sendEvent({ type: 'aux_step', runId: request.runId, step: routingStep })

    sendEvent({
      type: 'stage',
      runId: request.runId,
      stage: 'prepare',
      status: 'completed',
      model: answeringAsk || analysisDisabled ? undefined : analysisUsed.model,
      detail: answeringAsk || analysisDisabled
        ? (decision.reason ?? '上下文已就绪')
        : `${routingLabel}「${bufferTitle}」${scan ? ' · 关键上下文已汇总' : ''}`
    })
    /**
     * 输出格式：成功结果恒含，其余按勾选。设置变更不改写当前缓冲——只在缓冲首次
     * 用新格式作答的这一问，把「提示词变更」说明并进本轮 context，让模型知道前几轮
     * 是旧格式、本轮起切换。新建缓冲首次作答不需要这条说明。
     */
    const currentFormatSignature = outputFormatSignature(settings.outputFormat)
    const outputFormatChanged =
      session.messages.length > 0 && session.outputFormatSignature !== currentFormatSignature
    const finalContext =
      [
        context,
        outputFormatChanged
          ? buildOutputFormatChangeNotice(settings.outputFormat, settings.language)
          : undefined
      ]
        .filter(Boolean)
        .join('\n\n') || undefined
    const updated = appendMessage(session.id, {
      role: 'user',
      content: text,
      // 附件内容随消息一起落库，下一轮重建历史时才能拼回与上一轮完全一致的请求前缀。
      context: finalContext,
      // 授权尾巴也要记下来：它当时拼进了请求，重放历史时必须补回同样的字节。
      writeConfirmed: request.writeConfirmed === true ? true : undefined,
      // 正文已经在 context 里，这里只留元信息供历史消息展示，避免重复占空间。
      attachmentMeta: attachmentMetas.length ? attachmentMetas : undefined,
      // 图片正文必须留下，下一轮重建历史时要原样发给模型。
      images: images.length ? images : undefined,
      createdAt: Date.now()
    })
    if (!updated) {
      runs.delete(request.runId)
      throw new Error('无法写入会话缓冲')
    }
    updateSessionOutputFormatSignature(session.id, currentFormatSignature)

    if (session.id !== request.sessionId) {
      sendEvent({
        type: 'buffer_selected',
        runId: request.runId,
        sessionId: session.id,
        title: session.title,
        action: decision.action,
        reason: decision.reason,
        messages: updated.messages.slice()
      })
    }
    send('sessions:changed', null)

    void executeRun({
      request,
      text,
      // 之前这里漏传 context，导致"附带当前文件"只对路由生效、主模型其实没收到附件内容。
      context: finalContext,
      images,
      sessionId: session.id,
      profile,
      preparationProfile: analysisUsed,
      history,
      historyDigest,
      settings,
      projectRoot,
      routingUsage,
      routingCall,
      keywordUsage: keywordPlan.usage ?? { ...EMPTY_USAGE },
      keywordCall,
      auxSteps,
      auxIos,
      scan,
      costGuard,
      versionBlock,
      preflight,
      // 用户行为判断选中的主 AI 角色：编程高手 / 普通回答 / 运维工程师。
      answerRole: keywordPlan.answerRole,
      // 检索词只由项目管理者出：扫描轮用整理后的词，不扫描轮用用户行为判断给的词。
      keyHints: decision.needScan === true ? scan?.keywords : keywordPlan.keywords,
      signal: controller.signal
    })

    return { sessionId: session.id }
  })

  /**
   * 对比缓冲：把每一轮真实发出去的请求快照按时间排开，找第一个不同的位置。
   * 纯本地 hash 对比，不发模型请求；老会话没有快照时返回 empty=true。
   */
  ipcMain.handle(
    'chat:bufferDiff',
    (_event, sessionId: string, focusMessageId?: string | null) => {
      const session = sessionId ? getSession(sessionId) : null
      return session ? buildBufferDiff(session, focusMessageId ?? null) : null
    }
  )

  /**
   * 某一轮请求的完整原文：system 全文 + 工具定义 + 逐条 messages。
   * 只对新采集的轮次有效，老轮次没有 archiveId 时返回 null。
   */
  ipcMain.handle('chat:requestDetail', (_event, sessionId: string, archiveId: string) =>
    readRequestArchive(sessionId ?? '', archiveId ?? '')
  )

  /**
   * 对比缓冲：左边是「本次发送前模型手里的全部内容」（历史缓冲），
   * 右边是本次请求原文 + 本轮回答（回答下一轮会原样带上，存档里没有，得从会话消息补）。
   *
   * 左边不能取上一份存档：那是上一轮的 round-1 快照，拍快照那一刻上一轮的回答还没生成，
   * 结构上永远缺「上一轮产出」，看起来就像历史缓冲被清空了。
   * 改为从最新一份存档里切：去掉末尾本次提问，剩下的就是发送前的历史。
   * 纯本地读文件 + diff，不发模型请求。
   */
  ipcMain.handle('chat:requestDiff', (_event, sessionId: string) => {
    const session = sessionId ? getSession(sessionId) : null
    if (!session) {
      return null
    }
    /** 只取「还留着 archiveId 的」快照（重启后老轮次可能已经没有 id），用最新那一份。 */
    const archives = session.messages.filter((message) => message.requestSnapshot?.archiveId)
    const latest = archives[archives.length - 1]
    const rightId = latest?.requestSnapshot?.archiveId
    const right = rightId ? readRequestArchive(session.id, rightId, session.projectRoot) : null
    if (!latest || !rightId || !right) {
      return null
    }
    /**
     * 本轮路由结论：换没换缓冲，只看这一行就够。
     * 之前面板左右两栏都取自同一份请求，路由把缓冲切走这件事结构上不可能显形。
     */
    const routingStep = latest.aux?.steps.find((step) => step.kind === 'routing')
    const routingScoring = routingStep?.scoring
    const routingChosen = routingScoring?.candidates.find((item) => item.chosen)
    const routingNote = routingStep
      ? {
          action: (routingChosen?.isNew || routingStep.detail.includes('新建')
            ? 'new'
            : routingChosen?.isCurrent || routingStep.detail.includes('沿用')
              ? 'continue'
              : 'select') as BufferAction,
          branch: routingScoring?.branch ?? routingStep.detail,
          detail: routingStep.detail,
          reason: routingScoring?.reason,
          chosenTitle: routingChosen?.title,
          chosenTokens: routingChosen?.tokens
        }
      : null
    /**
     * 左栏取「左边窗口里这份缓冲」的完整消息，右栏取「这一轮实际发给模型的缓冲」。
     * 两边不再同出一份存档：路由换缓冲、摘要压缩、裁掉旧轮次，都会在这里显示成差异。
     */
    const leftMessages = session.messages.flatMap((message) => {
      if (message.role === 'user') {
        const content = [message.content, message.context].filter(Boolean).join('\n\n')
        return [{ role: 'user' as const, content }]
      }
      return storedMessageToArchiveMessages(message)
    })
    const left = { ...right, messages: leftMessages }
    /**
     * 右侧补上本轮回答：存档只拍到「请求发出那一刻」，ask_user 的选项、工具往返和正文
     * 都是回答时才生成的。下一轮会把它们原样带上，这里按同一形态追加，
     * 对比缓冲里才是完整的一轮，而不是停在提问。
     */
    const rightWithReply = {
      ...right,
      messages: [...right.messages, ...storedMessageToArchiveMessages(latest)]
    }
    const leftFlat = flattenArchive(left)
    const rightFlat = flattenArchive(rightWithReply)
    const diff = lineDiff(leftFlat.lines, rightFlat.lines)
    const firstDiff = diff.rows.find((row) => row.type === 'del' || row.type === 'add') ?? null
    const bandOf = (bands: string[], no: number | null): string | null =>
      no === null ? null : (bands[no - 1] ?? null)
    /** 摊平后的真实字符数：面板要和行数同口径，不能用只统计签名的那份。 */
    const textChars = (flat: { lines: string[] }): number =>
      flat.lines.reduce((sum, line) => sum + line.length + 1, 0)
    /** 一份请求里有几条消息（不含 system / 工具定义），首尾各是哪一段。 */
    const sideOf = (
      archiveId: string,
      archive: { createdAt: number; model: string; chars: number },
      flat: { lines: string[]; bands: string[] },
      turn: number
    ) => {
      const msgBands = flat.bands.filter((band) => band.startsWith('msg['))
      return {
        archiveId,
        createdAt: archive.createdAt,
        model: archive.model,
        lines: flat.lines.length,
        chars: archive.chars,
        textChars: textChars(flat),
        messageCount: msgBands.length,
        firstBand: msgBands[0] ?? null,
        lastBand: msgBands[msgBands.length - 1] ?? null,
        turnIndex: turn
      }
    }
    /**
     * 折叠行补一句「含哪几段」：「⋯ 相同 1617 行」在界面上看不出里面藏着几轮对话，
     * 会被误读成「左侧一条消息都没有」。折叠的前提就是两侧逐行相同，所以只看左栏的 band 就够。
     */
    const annotateSkip = (rows: typeof diff.rows): typeof diff.rows =>
      rows.map((row) => {
        const from = row.skipLeft?.[0]
        const to = row.skipLeft?.[1]
        if (row.type !== 'skip' || from === undefined || to === undefined) {
          return row
        }
        const covered = new Set<string>()
        for (let no = from; no <= to; no++) {
          const band = leftFlat.bands[no - 1]
          if (band) {
            covered.add(band)
          }
        }
        const list = [...covered]
        if (list.length === 0) {
          return row
        }
        const cover =
          list.length <= 4
            ? list.join('、')
            : `${list[0]} … ${list[list.length - 1]}（共 ${list.length} 段）`
        return { ...row, text: `${row.text} · 含 ${cover}` }
      })
    /**
     * 上一轮产出：历史缓冲里最后一条 assistant。它在上一轮请求时还不存在，
     * 所以这一轮是整个体量第一次全价发送 —— 首输变贵的大头就是它。
     */
    const carriedIndex = leftMessages.map((message) => message.role).lastIndexOf('assistant')
    const carriedBand = carriedIndex >= 0 ? `msg[${carriedIndex + 1}] assistant` : null
    const carried = (() => {
      if (!carriedBand) {
        return null
      }
      let lines = 0
      let chars = 0
      let from = 0
      let to = 0
      leftFlat.bands.forEach((band, bandIndex) => {
        if (band !== carriedBand) {
          return
        }
        lines++
        chars += leftFlat.lines[bandIndex].length + 1
        if (!from) {
          from = bandIndex + 1
        }
        to = bandIndex + 1
      })
      return { band: carriedBand, lines, chars, from, to }
    })()
    return {
      sessionId: session.id,
      left: sideOf(rightId, left, leftFlat, archives.length),
      right: sideOf(rightId, rightWithReply, rightFlat, archives.length),
      /**
       * 左右同出一份请求：左边是发送前的历史，右多了末尾这一问与本轮回答。
       * 中间没有跳轮，永远相邻；字段留着是为了兼容旧界面。
       */
      gapTurns: 0,
      carried,
      firstAt: firstDiff
        ? firstDiff.type === 'del'
          ? bandOf(leftFlat.bands, firstDiff.leftNo)
          : bandOf(rightFlat.bands, firstDiff.rightNo)
        : null,
      diff: { ...diff, rows: annotateSkip(diff.rows) },
      // 原始全文原样带回去：面板「原始全文」页签要两份完整内容逐行并排，不折叠、不裁行。
      leftFull: leftFlat.lines,
      rightFull: rightFlat.lines,
      routing: routingNote
    } satisfies RequestTextPair
  })

  ipcMain.handle('chat:cancel', (_event, runId: string) => {
    abortRun(runId)
  })

  ipcMain.handle(
    'chat:approve',
    (
      _event,
      approvalId: string,
      approved: boolean,
      paths?: unknown,
      scope?: unknown
    ) => {
      const entry = approvals.get(approvalId)
      if (entry) {
        approvals.delete(approvalId)
        entry.resolve({
          approved: Boolean(approved),
          paths: Array.isArray(paths)
            ? paths.filter((path): path is string => typeof path === 'string')
            : undefined,
          scope: scope === 'once' || scope === 'operation' ? scope : undefined
        })
      }
    }
  )

  ipcMain.handle(
    'chat:bufferSwitchResult',
    (_event, requestId: string, useExisting: boolean) => {
      const resolve = bufferSwitches.get(requestId)
      if (resolve) {
        clearTimeout(resolve.timer)
        bufferSwitches.delete(requestId)
        resolve.resolve(Boolean(useExisting))
      }
    }
  )

  ipcMain.handle('chat:applyFileChange', (_event, change: StoredFileChange) => {
    if (
      !change ||
      typeof change.id !== 'string' ||
      typeof change.path !== 'string' ||
      !change.projectRoot ||
      !projectService.hasProject(change.projectRoot)
    ) {
      throw new Error('原项目未打开，无法补充修改')
    }
    if (change.status === 'applied') {
      return change
    }
    recordExternalChanges(change.projectRoot, change.id)
    try {
      const before = projectService.readFileIfExists(change.path, change.projectRoot)
      if (change.kind === 'patch_file') {
        if (!change.edits?.length) {
          throw new Error('局部修改内容缺失，无法补充修改')
        }
        projectService.patchFile(
          change.path,
          change.edits,
          change.oldContent,
          change.projectRoot
        )
      } else if (change.kind === 'write_file') {
        if (before.content !== change.oldContent) {
          throw new Error('文件在确认期间已变化，请重新让 AI 生成修改')
        }
        projectService.writeFile(change.path, change.newContent, change.projectRoot)
      } else {
        throw new Error('未知的文件修改类型')
      }
      const after = projectService.readFileIfExists(change.path, change.projectRoot)
      const applied: StoredFileChange = {
        ...change,
        status: 'applied',
        error: undefined,
        snapshot: {
          before: before.content,
          after: after.content,
          existedBefore: before.existed,
          existedAfter: after.existed
        }
      }
      const owner = findSessionByFileChangeId(change.id)
      recordTurnVersion(
        owner?.sessionId ?? '',
        null,
        owner ? `补充修改：${owner.question}` : `补充修改：${change.path}`,
        change.projectRoot,
        [applied]
      )
      if (applied.versionId) {
        setFileChangeVersion(applied.id, applied.versionId)
      }
      updateFileChangeStatus(applied.id, 'applied')
      broadcastFileChanged(change.projectRoot, change.path)
      send('sessions:changed', null)
      return applied
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      updateFileChangeStatus(change.id, 'failed', message)
      send('sessions:changed', null)
      throw new Error(message)
    }
  })

  ipcMain.handle(
    'version:list',
    (_event, projectRoot: string, limit = 0, offset = 0) => ({
      versions: listVersions(projectRoot, limit, offset),
      total: countVersionSummaries(projectRoot)
    })
  )

  ipcMain.handle('version:get', (_event, id: string) => getVersion(id))

  ipcMain.handle(
    'version:compareProject',
    (_event, projectRoot: string, versionId: string, scope?: ProjectCompareScope) =>
      listProjectCompare(projectRoot, versionId, scope)
  )

  ipcMain.handle(
    'version:compareProjectFile',
    (_event, projectRoot: string, versionId: string, path: string) =>
      readProjectCompareFile(projectRoot, versionId, path)
  )

  ipcMain.handle('version:rollback', (_event, request: VersionRollbackRequest) => {
    if (!request || typeof request.versionId !== 'string') {
      throw new Error('回滚参数不正确')
    }
    const result = rollbackVersion(request, broadcastFileChanged)
    send('version:changed', null)
    send('sessions:changed', null)
    return result
  })

  ipcMain.handle('version:rollbackSnapshot', (_event, request: VersionSnapshotRollbackRequest) => {
    if (!request || typeof request.path !== 'string') {
      throw new Error('回滚参数不正确')
    }
    const result = rollbackSnapshot(request, broadcastFileChanged)
    send('version:changed', null)
    send('sessions:changed', null)
    return result
  })

  ipcMain.handle('version:rollbackSnapshots', (_event, request: VersionSnapshotsRollbackRequest) => {
    if (!request || !Array.isArray(request.files)) {
      throw new Error('回滚参数不正确')
    }
    const result = rollbackSnapshots(request, broadcastFileChanged)
    send('version:changed', null)
    send('sessions:changed', null)
    return result
  })

  /**
   * git 环境。版本功能全靠它，所以界面要能问清「到底装没装」。
   * 每次查询都重新读设置并应用，避免设置改了但进程里还是旧路径。
   */
  ipcMain.handle('git:status', () => {
    setGitOverride(getSettings().gitPath ?? null)
    return detectGitEnv()
  })

  ipcMain.handle('git:install', async () => {
    const result = await installBundledGit((progress) => send('git:progress', progress))
    if (result.ok) {
      send('version:changed', null)
    }
    return result
  })

  ipcMain.handle('git:setPath', (_event, binary: string | null) => {
    const next = saveSettings({
      ...getSettings(),
      gitPath: typeof binary === 'string' && binary.trim() ? binary.trim() : undefined
    })
    setGitOverride(next.gitPath ?? null)
    return detectGitEnv()
  })

  ipcMain.handle('debug:get', () => ({
    text: debugLog.dump(),
    verboseSse: debugLog.isVerboseSse()
  }))

  ipcMain.handle('debug:clear', () => {
    debugLog.clear()
  })

  ipcMain.handle('debug:setVerboseSse', (_event, verbose: boolean) => {
    debugLog.setVerboseSse(Boolean(verbose))
    mergeSettings({ verboseSse: Boolean(verbose) })
  })
}

interface ExecuteOptions {
  request: ChatSendRequest
  text: string
  sessionId: string
  profile: ModelProfile
  preparationProfile: ModelProfile
  history: import('@shared/types').StoredMessage[]
  /** 早期对话摘要，放在历史最前面发给模型。 */
  historyDigest?: string
  settings: AppSettings
  projectRoot: string | null
  routingUsage: Usage
  routingCall?: ModelCallDetail
  /** 用户行为判断阶段的模型用量；和路由分开记，但一起进总账单。 */
  keywordUsage: Usage
  keywordCall?: ModelCallDetail
  /** 扫描与路由阶段已产生的辅助步骤，后续收尾往同一个数组里追加。 */
  auxSteps: AuxStep[]
  /** prepare 阶段已经产生的子 AI 逐轮输入输出，收尾时要一起落库。 */
  auxIos: AuxIO[]
  scan?: ContextScanResult
  versionBlock?: string
  preflight?: PreflightQuestion | null
  /** prepare 阶段已经建好的费用账本（扫描定位可能已经花过钱），执行阶段接着记同一笔。 */
  costGuard?: CostGuard
  signal: AbortSignal
  context?: string
  /** 用户行为判断选中的主 AI 角色 id（内置 coder/general/ops 或自定义角色）。 */
  answerRole: AnswerRole
  /**
   * 本轮不进扫描、但仍要交给主 AI 的检索词（延续上一问、指令指向上下文外的新符号时由路由给出）。
   * 检索词只由辅助 AI 出，主 AI 不自己猜。
   */
  keyHints?: string[]
  images?: import('@shared/types').ChatAttachmentImage[]
}

async function executeRun(options: ExecuteOptions): Promise<void> {
  const { request, settings, signal } = options
  /** 纯点选确认轮（没手打、没附件）：意图已知，不跑任何旁路辅助 AI。 */
  const selectionOnly = request.selectionOnly === true
  // 辅助步骤同时发给界面与留存到会话；界面用 id 覆盖更新，落库用完整数组。
  const auxSteps = options.auxSteps
  const auxIos = options.auxIos
  const emit = (event: ChatEvent): void => {
    if (event.type === 'aux_step') {
      upsertAuxStep(auxSteps, event.step)
    }
    if (event.type === 'aux_io') {
      upsertAuxIo(auxIos, event.io)
    }
    sendEvent(event)
  }
  const scan = options.scan
  const versionBlock = options.versionBlock
  const preflight = options.preflight ?? null
  const auxTurn = (): AuxTurn => ({
    steps: auxSteps.map((step) => ({ ...step })),
    scanSummary: scan?.summary,
    scanReportPath: scan?.reportPath,
    // 子 AI 的逐轮输入输出随消息落库：重启后点开步骤仍能看到它收到什么、回了什么。
    ios: auxIos.length ? auxIos.map(persistAuxIo) : undefined,
    ...auxTotals(auxSteps)
  })
  // 角色可能已被用户删除：回退到默认启用角色，保证本轮（含失败/取消记录）都有明确的角色。
  const answerRole =
    roleById(settings.roles, options.answerRole) ??
    roleById(settings.roles, defaultRoleId(settings.roles))
  const answerRoleName = answerRole?.name ?? options.answerRole
  try {
    // 辅助扫描的客观摘要并入「本轮用户消息的 context」，而不是系统提示词：
    // 系统提示词每轮保持逐字不变，历史前缀才能继续命中缓存；摘要写回会话，
    // 下一轮重建历史时才能与发送时完全一致。定位子 AI 的判断只留 UI 报告。
    const scanSummaryText = scan?.contextSummary?.trim() || scan?.summary?.trim()
    const scanSummaryBlock = scanSummaryText
      ? [
          scanSummaryText,
          settings.language === 'en'
            ? '(The scan results are real locations and code excerpts found locally by business keywords, tiered by hit count: fewer hits get more context lines, many hits get one line, over-limit gets counts only. Locate by path + line numbers first; use file_read_full / file_read_line for full content; quote text already in history instead of rereading. Keywords with counts only need you to narrow the search yourself. Entries with line ranges but no code mean repeated hits in a few files: paths and hit counts only, neither a full location list nor something to ignore. `### keyword (N hits)` followed by a code block is where the real excerpts are - start there. If a call chain appears, it is parsed locally and reads left -> right = callee -> caller. If the report starts with "Auxiliary AI possible locations", those are the locator sub-AI picks from candidates, only guesses; "## Scan results" below is the objective hit facts. When they disagree, trust your own verification and do not skip the source because of that conclusion.)'
            : '（扫描结果是本地按业务关键词检索到的真实位置与代码摘录，按命中量分档：命中少给多行上下文，命中多只给一行，超纲只给数量。先按这里的路径+行号定位，要读完整内容用 file_read_full / file_read_line；已在历史里的原文直接引用不要重读。只给数量的词，需自行按关键词缩小检索范围。只有行号区间、没有代码的条目，说明这些命中在少数文件里重复出现，给的是路径和处数，不是完整位置清单也不是不用看；`### 关键词「…」（N 处）` 下面跟着代码块的，才是真正有代码的摘录，从那里开始定位。调用关系若出现，是本地解析的调用链，左→右 = 被调用方→调用方。若报告开头还有「辅助AI 判断的可能位置」，那是定位子 AI 从候选里挑的落点，只是判断、可能挑错；「## 扫描结果」仍是客观命中事实，两边对不上时以你自己核对的结果为准，不要因为它的结论就跳过原文。）'
        ].join('\n')
      : undefined
    // D3 底线：只砍「原文确实在当前 prompt 历史里」的证据。
    // buildToolReplay 只重放最后一条带工具记录的 assistant，这里按同样的口径取 delivered，
    // 且要求 hash 与扫描证据一致（文件没改过），避免砍掉后模型找不到原文。
    const bufferedWhole = new Map<string, string>()
    for (let i = options.history.length - 1; i >= 0; i--) {
      const message = options.history[i]
      if (message.role !== 'assistant' || !message.tools?.length) {
        continue
      }
      for (const tool of message.tools) {
        for (const item of tool.delivered ?? []) {
          if (item.kind === 'whole' && item.hash && !bufferedWhole.has(item.path)) {
            bufferedWhole.set(item.path.replace(/\\/g, '/'), item.hash)
          }
        }
      }
      break
    }
    const scanEvidence = scan
      ? buildScanEvidenceContext(options.projectRoot, scan.evidence, (item) => {
          const hash = bufferedWhole.get(item.path.replace(/\\/g, '/'))
          return Boolean(hash && hash === item.contentHash)
        })
      : undefined
    const scanBlock = [scanSummaryBlock, scanEvidence?.text].filter(Boolean).join('\n\n') || undefined
    const contextBlock =
      [versionBlock, scanBlock].filter(Boolean).join('\n\n') || undefined

    sendEvent({
      type: 'stage',
      runId: request.runId,
      stage: 'reason',
      status: 'running',
      model: preflight ? undefined : options.profile.model,
      detail: preflight
        ? preflight.auxDetail ?? '先向用户澄清，暂不调用模型'
        : '主 AI 核心推理与方案制定'
    })
    const locateAvailable = !isAuxiliaryFunctionDisabled(settings, 'codeLocating')
    const subAgentAvailable = !isAuxiliaryFunctionDisabled(settings, 'subAgent')
    const toolResolution = resolveMainToolNames({ mode: settings.toolMode })
    // 系统工具仍按全局模式收放；技能入口与自带工具跟随辅助 AI 的模型绑定。
    // 按需技能一旦入场便在整个会话保持暴露：tools 定义每次变动都会让前缀缓存整段失效。
    const skillExposure = resolveSkillExposure({
      settings,
      skills: allSkills(),
      systemNames: toolResolution.names,
      subAgentAvailable,
      userText: options.text,
      previouslyExposed: getSession(options.sessionId)?.exposedSkillIds
    })
    updateSessionExposedSkills(options.sessionId, skillExposure.exposedSkillIds)
    const availableToolNames = skillExposure.names
    // 自动测试恒开：无条件放开 run_verify，让主 AI 能按提示词自测。
    // 只跑 page 时不依赖 shell（engine 按 ids 判定）。
    if (!availableToolNames.includes(RUN_VERIFY_TOOL)) {
      availableToolNames.push(RUN_VERIFY_TOOL)
    }
    // 自定义工具（用户配置 + 已启用插件自带）一并进入本轮可见清单；
    // 角色未勾选时仍由 roleToolNames 在执行期拦截。
    for (const name of customToolNames(settings)) {
      if (!availableToolNames.includes(name)) {
        availableToolNames.push(name)
      }
    }
    // 插件宿主工具：手册恒可用；安装只在打开项目时可用（源目录必须在项目内）。
    const hostPluginTools = pluginHostTools({
      projectRoot: options.projectRoot ?? null,
      onInstalled: (plugins) => {
        send('settings:changed', refreshPluginRoles())
        send('uiPlugins:changed', plugins)
      }
    })
    for (const tool of hostPluginTools) {
      if (!availableToolNames.includes(tool.name)) {
        availableToolNames.push(tool.name)
      }
    }
    const autoTestNotice = buildAutoTestNotice(settings.language)
    const modeNotice = [
      toolModeStaticNotice(settings.language),
      buildModifyNotice(settings.modifyMode, settings.language),
      autoTestNotice
    ]
      .filter(Boolean)
      .join('\n\n')
    /**
     * 技能说明与工具名单都随本次用户原话变化（按需技能入场 / 不可用差集），必须放在消息尾部
     * 而不是系统提示词：一变 systemHash 就变，后面整段历史的前缀缓存全部失效。
     * 与扫描摘要一样写回用户消息的 context，下一轮重建历史时才能逐字还原。
     * 系统提示里只剩设置级开关（修改模式、自动测试）与一句恒定说明 toolModeStaticNotice。
     */
    const tailNotice =
      [
        contextBlock,
        toolModeTurnNotice(
          { ...toolResolution, names: availableToolNames },
          subAgentAvailable,
          settings.language
        ),
        skillExposure.notice
      ]
        .filter(Boolean)
        .join('\n\n') || undefined
    /**
     * 延续轮不重新扫描，但路由已经给出了检索词：直接交给主 AI，一次搜到，不让它自己猜。
     * 这些词是按这次指令现算的，指向的是上下文里还没有的位置。
     */
    const keyHintNotice = (options.keyHints ?? []).length
      ? [
          settings.language === 'en'
            ? '[Search keywords] No need to rescan this round; if the locations this instruction touches are not already in context, search directly with these terms:'
            : '【检索关键字】本轮不必重新扫描；这条指令要动的位置若不在已有上下文里，直接用下面的词检索：',
          options.keyHints!.join(settings.language === 'en' ? ', ' : '、')
        ].join('\n')
      : undefined
    /**
     * 角色选择放在本轮用户消息最末尾，system 同时固定携带两套角色规则。
     * 切换角色只增加这条标记，不改写 system 或历史消息，历史前缀可以继续命中缓存。
     */
    const roleNotice = mainRoleTurnNotice(answerRoleName, settings.language)
    /**
     * 角色可调用工具：`*` 表示全部非插件工具（如编程高手），插件自带工具只归声明它的插件角色。
     * 其余按当前已开放工具取交集；只在执行期拦截，不动 tools 定义——角色每轮切换时前缀缓存不受影响。
     */
    const pluginNames = new Set(pluginToolNames(settings))
    const roleToolNames =
      answerRole && !answerRole.tools.includes(ROLE_ALL_TOOLS)
        ? answerRole.tools.filter((name) => availableToolNames.includes(name))
        : pluginNames.size
          ? availableToolNames.filter((name) => !pluginNames.has(name))
          : undefined
    // 插件宿主工具属于系统能力，任何角色都可调用，不受角色勾选限制。
    if (roleToolNames) {
      for (const tool of hostPluginTools) {
        if (!roleToolNames.includes(tool.name)) {
          roleToolNames.push(tool.name)
        }
      }
    }
    /**
     * 英文界面强制英文输出：系统提示词里那句 "Reply in English" 太靠前，
     * 引擎追加的规则、工具描述（含 ask_user 的中文示例）与扫描 context 都是中文，
     * 模型会跟着中文走。这条放在用户消息末尾、角色标记之前，不进 system，
     * 不改 systemHash，避免打断前缀缓存。
     */
    const languageNotice = settings.language === 'en'
      ? '[Output language] Write everything shown to the user in English this turn - the reply body, plans, and especially ask_user questions and their options. Even if my message is in Chinese, answer in English. Ignore Chinese wording in the UI, tool descriptions and earlier messages.'
      : undefined
    /**
     * 项目名 / 根目录 / 关联项目清单是会话级动态值：打开或切换项目就会变。
     * 它们曾经拼在 engine 的 system（messages[0]）里，hash 一变，后面几万 token
     * 历史的前缀缓存整段作废（实测首轮命中率 99% → 14%，单次多付约 ¥0.03）。
     * 现在随本轮 context 一起发送并写回历史：换项目只影响最后一条 user 消息，
     * system 与历史前缀都不动。engine 的 system 里只留恒定的路径/关联项目规则。
     */
    const activeProject = projectService.getProject(options.projectRoot)
    const activeAssociates = projectService.getAssociations(options.projectRoot)
    const projectEnvNotice = [
      '【本轮项目环境】',
      activeProject
        ? `当前打开的项目：${activeProject.name}\n项目根目录：${activeProject.root}`
        : '当前没有打开项目文件夹。如果需要查看代码，请提示用户先在应用中打开文件夹。',
      ...(activeAssociates.length
        ? [
            '关联项目：',
            ...activeAssociates.map(
              (item) => `- ${item.name}（${item.writable ? '可写' : '只读'}）：@${item.name}/相对路径`
            )
          ]
        : [])
    ].join('\n')
    /**
     * 落库必须与本次实际发送逐字相同：检索词、项目环境和角色标记都是本轮 context 的一部分。
     * 只写 tailNotice 会让下一轮重建的历史短一截，前缀缓存从这条 user 起整条失效。
     */
    const contextTail = [tailNotice, projectEnvNotice, keyHintNotice, languageNotice, roleNotice].filter(Boolean).join('\n\n')
    appendContextToLastUser(options.sessionId, contextTail)
    const contextForMain =
      [options.context?.trim(), contextTail].filter(Boolean).join('\n\n') || undefined
    // 系统提示只由角色段组成：规则写在角色里（编程规则属于编程高手角色），不额外常驻公共段。
    const basePrompt = buildMainRoleSystemPrompt(settings.roles, settings.language)
    // 项目补充提示词由 engine 追加到 system 末尾；这里读出来跟着本轮请求一起送。
    const projectPrompt = readProjectPrompt(options.projectRoot ?? '')
    // 输出小节按设置生成，追加在用户提示词之后，明确优先于「只给结论」等简略要求。
    const outputInstruction = buildOutputInstruction(settings.outputFormat, settings.language)
    const systemPrompt = [basePrompt, outputInstruction, modeNotice]
      .filter(Boolean)
      .join('\n\n')
    const writeRoots = writeAllowedRootsFor(options.projectRoot, settings)
    const skillReadTracker = createReadTracker()
    /**
     * 费用账本：主 AI 与所有辅助 AI 共用一份，门槛比的是「这一次提问合计花了多少」。
     * 0（或负数）表示不做提醒，guard 内部会把 nextAlert 设成无穷大。
     */
    /**
     * 费用账本：与 prepare 阶段的定位子 AI 共用同一份（扫描阶段已经可能花过钱），
     * 门槛比的是「这一次提问合计花了多少」。
     */
    const costGuard = options.costGuard ?? createCostGuard(settings.costAlertYuan)
    const skillToolExec = makeSkillToolExec({
      runId: request.runId,
      settings,
      projectRoot: options.projectRoot,
      costGuard,
      signal,
      emit
    })
    const subAgentProfile = getFunctionProfile(settings, 'subAgent')
    /**
     * 语义检索走固定两次沟通的定位子 AI：过滤 → 本地重扫 → 补词+定位。
     * 档位仍用 codeLocating；关闭该功能时不传 profile，退回纯本地检索。
     */
    const locateProfile = locateAvailable ? getFunctionProfile(settings, 'codeLocating') : undefined
    const locateFallbackProfile = locateProfile
      ? cloudFallbackFor(settings, locateProfile)
      : undefined
    const autoSearch = async (
      args: import('@core/tools').AutoSearchArgs,
      callSignal: AbortSignal,
      delivery?: import('@core/search-auto-locator').AutoSearchDelivery
    ): Promise<DelegatedAgentResult> => {
      const startedAt = Date.now()
      const rounds: RetrievalRound[] = []
      /** 每次调用都重新取历史：同一轮连续检索时，后一次要能看见前一次。 */
      const history = options.sessionId
        ? retrievalHistoryFor(options.sessionId, options.projectRoot)
        : { text: '', ids: [] }
      const result = await searchFilesAutoLocate(
        args,
        {
          projectRoot: options.projectRoot,
          maxFileReadKB: settings.maxFileReadKB,
          policy: readPolicyOf(settings),
          /**
           * 语义模式固定两次沟通：第一次过滤本地结果后重扫，第二次补词并给位置编号。
           * 两阶段输入输出都发到辅助面板，能展开逐轮看。
           */
          locateProfile,
          locateFallbackProfile,
          /** 本轮已扫描就复用它的整理结果，语义检索卡片显示同一份 IO，不再各跑一遍。 */
          locateCache: options.scan?.locate,
          /** 此前的检索记录作为这一轮的起点一并交给定位子 AI。 */
          retrievalHistory: history.text,
          onLocateTrace: (round) => {
            rounds.push({
              phase: round.phase,
              input: round.input,
              output: round.output,
              model: round.model,
              cost: round.cost
            })
            /** 无扫描缓存时才独立跑两阶段：这时才发语义检索自己的 IO。 */
            const ioId = `semantic-locate-${request.runId}-${round.phase}`
            const existing = auxIos.find((io) => io.id === ioId)
            upsertAuxIo(auxIos, {
              id: ioId,
              kind: 'scan',
              label: round.phase === 'filter' ? '语义检索·过滤' : '语义检索·补词定位',
              rounds: [
                ...(existing?.rounds ?? []),
                {
                  round: round.phase === 'filter' ? 1 : 2,
                  input: round.input,
                  output: round.output,
                  model: round.model,
                  cost: round.cost as never
                }
              ]
            })
            emit({ type: 'aux_io', runId: request.runId, io: auxIos.find((io) => io.id === ioId)! })
          },
          wholeFile: delivery,
          askParserInstall: (specs) => confirmParserInstall(specs, sendEvent, request.runId)
        },
        callSignal
      )
      if (options.sessionId) {
        try {
          const fallbackRound: RetrievalRound =
            args.mode === 'semantic'
              ? {
                  phase: 'cache',
                  input: locateProfile
                    ? '复用本轮快速扫描的定位结果，未单独调用定位子 AI。'
                    : '未启用代码定位子 AI，语义检索回退本地命中。',
                  output: result.content
                }
              : {
                  phase: 'keyword',
                  input: JSON.stringify(args, null, 2),
                  output: result.content
                }
          appendRetrievalRecord({
            sessionId: options.sessionId,
            projectRoot: options.projectRoot,
            mode: args.mode,
            query: args.query,
            keywords: args.keywords,
            scope: args.path,
            regex: args.regex,
            caseSensitive: args.caseSensitive,
            rounds: rounds.length > 0 ? rounds : [fallbackRound],
            result: result.content,
            locations: result.locations,
            historyIds: history.ids,
            durationMs: Date.now() - startedAt
          })
        } catch (error) {
          debugLog.error('[检索缓冲] 写入失败', error)
        }
      }
      return result
    }
    const delegateAgent = subAgentAvailable
      ? (args: import('@core/tools').DelegateArgs, callSignal: AbortSignal): Promise<DelegatedAgentResult> =>
          runSubAgent(args, {
            projectRoot: options.projectRoot,
            profile: subAgentProfile,
            fallbackProfile: cloudFallbackFor(settings, subAgentProfile),
            allowedTools: settings.skillTools['sub-agent'],
            toolExec: { ...skillToolExec, signal: callSignal },
            readTracker: skillReadTracker,
            signal: callSignal,
            roundLimit: settings.maxToolRounds
          })
      : undefined
    /** 主 AI 本轮自己跑过测试计划，宿主就不再兜底跑一遍（避免同一份结果出现两次）。 */
    let aiRanTestPlan = false
    /**
     * 确定性测试计划：命令来自项目配置，检测与选择不调模型。
     * 一律直接执行，不弹命令确认；命令原文仍随结果一起返回给用户。
     */
    const runTestPlan = async (
      args: RunTestPlanArgs,
      callSignal: AbortSignal
    ): Promise<{ ok: boolean; content: string; deniedByUser?: boolean }> => {
      const projectRoot = options.projectRoot
      if (!projectRoot) {
        return { ok: false, content: '当前没有打开的项目，无法运行测试计划。' }
      }
      if (activeTestRuns.has(projectRoot)) {
        return { ok: false, content: '已有测试计划在运行，请等它完成后再调用。' }
      }
      let prepared: PreparedTestRun
      try {
        prepared = prepareTestRun(projectRoot, args.ids, args.verify)
      } catch (error) {
        return {
          ok: false,
          content: `准备测试计划失败：${error instanceof Error ? error.message : String(error)}`
        }
      }
      if (prepared.steps.length === 0) {
        return { ok: false, content: describeTestPlanPreparation(prepared) }
      }
      manualGuides.delete(projectRoot)
      activeTestRuns.add(projectRoot)
      try {
        const summary = await executeTestRun(prepared, {
          signal: callSignal,
          onEvent: sendTestEvent,
          pageArgs: {
            expect: args.expect,
            expectText: args.expectText,
            absentText: args.absentText,
            expectWindow: args.expectWindow,
            url: args.url,
            cdpPort: args.cdpPort,
            cmd: args.cmd,
            skipBuild: args.skipBuild,
            timeoutMs: args.timeoutMs
          }
        })
        aiRanTestPlan = true
        debugLog.info(
          `[测试计划] AI 触发完成：${summary.results.filter((item) => item.status === 'passed').length}/${summary.results.length} 通过 · 产物=${summary.artifactDir}`
        )
        return {
          // skipped 是「这步没有可断言内容」，例如首次 device 侦察返回界面快照；
          // 只有 failed 才算这次测试失败。
          ok: summary.results.every((item) => item.status !== 'failed'),
          content: formatTestRunResult(summary, prepared)
        }
      } finally {
        activeTestRuns.delete(projectRoot)
      }
    }

    const showManualGuide = (guide: ManualGuide): { ok: boolean; content: string } => {
      const projectRoot = options.projectRoot
      if (!projectRoot) {
        return { ok: false, content: '当前没有打开的项目，无法展示操作指引。' }
      }
      const stepId = guide.stepId ?? 'device'
      manualGuides.set(projectRoot, { ...(manualGuides.get(projectRoot) ?? {}), [stepId]: guide })
      sendTestEvent({ root: projectRoot, phase: 'manual-guide', stepId, guide })
      return {
        ok: true,
        content: `已在测试计划面板「${stepId}」步骤下展示操作指引：${guide.title}（${guide.steps.length} 步）。`
      }
    }

    /** 本轮真实请求快照：runChat 首轮拼好 messages 时回填。 */
    let requestSnapshot: import('@shared/types').RequestSnapshot | undefined
    const result = await runChat({
      runId: request.runId,
      onRequestSnapshot: (capture) => {
        // engine 不知道会话 id，落库前补上：对比时要靠它确认是哪一份缓冲。
        // 原文单独落盘，会话文件里只留 archiveId，避免每轮把请求体写进 sessions.json。
        const archiveId = writeRequestArchive(
          {
            ...capture.archive,
            sessionId: options.sessionId,
            runId: request.runId
          },
          options.projectRoot
        )
        requestSnapshot = {
          ...capture.snapshot,
          sessionId: options.sessionId,
          archiveId: archiveId ?? undefined
        }
      },
      profile: options.profile,
      // 回答风格由聊天框下方选择，跟着本轮请求走；缺省按发散档处理。
      responseStyle: request.responseStyle ?? 'creative',
      systemPrompt,
      projectSystemPrompt: projectPrompt,
      history: options.history,
      historyDigest: options.historyDigest,
      userText: options.text,
      context: contextForMain,
      images: options.images,
      toolsEnabled: settings.toolsEnabled,
      shellEnabled: settings.shellEnabled,
      shellTimeoutSec: settings.shellTimeoutSec,
      shellMaxOutputKB: settings.shellMaxOutputKB,
      maxToolRounds: settings.maxToolRounds,
      /** 已知的模型窗口：core 只在接近它时才做防爆压缩。 */
      contextWindow: settings.modelLimits[options.profile.model]?.contextWindow,
      costGuard,
      maxFileReadKB: settings.maxFileReadKB,
      readPolicy: readPolicyOf(settings),
      /** get_project_structure 指向别的已打开项目且它还没有清单时，按当前设置补生成一份。 */
      ensureProjectInfo: async (targetRoot) => {
        const current = getSettings()
        const profile = getMainProfile(current)
        const result = await ensureProjectInfo(targetRoot, () =>
          updateProjectInfo(targetRoot, current.projectInfo, profile.pricing, profile.peakPricing)
        )
        send('project:infoUpdated', { root: targetRoot, result })
      },
      /**
       * 撞上上下文窗口时，服务端报错里带回了模型真实容量。记下来，
       * 之后同一模型可以提前判断装不装得下，不必每次都撞一遍。
       */
      onContextWindowLearned: (model: string, contextWindow: number) => {
        const current = getSettings()
        if (current.modelLimits[model]?.contextWindow === contextWindow) {
          return
        }
        saveSettings({
          ...current,
          modelLimits: {
            ...current.modelLimits,
            [model]: { contextWindow, learnedAt: new Date().toISOString() }
          }
        })
        debugLog.info(`[预算] 记录 ${model} 的窗口=${contextWindow}（来自服务端报错）`)
      },
      projectRoot: options.projectRoot,
      writeAllowedRoots: writeRoots,
      refreshWriteRoots: () => writeAllowedRootsFor(options.projectRoot, getSettings()),
      outsideWriteRoots: new Set<string>(),
      shellApprovedRoots: new Set<string>(),
      mainToolNames: availableToolNames,
      roleToolNames,
      customTools: [...customToolExecs(settings), ...hostPluginTools],
      // 与 chat:send 入口同一判定：只有回答上一轮提问时才认按钮授权。
      writeConfirmed: options.request.answeringAsk === true && options.request.writeConfirmed === true,
      skillTools: skillExposure.mainSkillTools,
      skillToolGrants: options.projectRoot
        ? settings.skillToolGrants[options.projectRoot]
        : undefined,
      saveSkillToolGrant: (qualifiedName, paths) =>
        saveSkillToolGrant(options.projectRoot, qualifiedName, paths),
      searchFilesAutoLocate: autoSearch,
      delegateAgent,
      runTestPlan,
      showManualGuide,
      signal,
      emit,
      requestApproval: (approval) => requestApproval(request.runId, approval),
      onFileWritten: broadcastFileChanged,
      /** 浏览器执行器属于宿主能力，core 通过这个回调调用，自身不依赖 electron / playwright。 */
      runBrowserAction: (action, args, ctx) =>
        browserManager.execute(action, args, {
          settings: ctx.settings,
          projectRoot: ctx.projectRoot,
          signal: ctx.signal,
          requestApproval: ctx.requestApproval as unknown as (
            request: BrowserApprovalInput
          ) => Promise<ApprovalDecision>,
          saveOrigin: ctx.saveOrigin
        }),
      forcedAskUser: preflight ?? undefined
    })
    // 模型把提问写成正文时没有 ask_user，界面就没有确认框；末尾是「问句 + 编号选项」就补一份。
    const finalAskUser = result.askUser ?? extractAskFromText(result.content)
    if (scan) {
      // 扫描的只读工具只属于辅助窗口，不混进主对话的工具列表。
      result.modelCalls = [...scan.modelCalls, ...result.modelCalls].map((call, index) => ({
        ...call,
        sequence: index + 1
      }))
      result.usage = addUsage(scan.usage, result.usage)
    }
    sendEvent({
      type: 'stage',
      runId: request.runId,
      stage: 'reason',
      status: 'completed',
      model: preflight ? undefined : options.profile.model
    })
    // 有实际文件改动时，再用一次轻量调用把业务结论压成一句话写进项目信息。
    let noteCall: ModelCallDetail | undefined
    let notesDetail = '无文件改动，无需记录'
    /** 只有真写进项目信息（业务结论或文件备注）时，才在回答下方单独展示这条笔记。 */
    let notesWritten = false
    /** 实际写进项目信息的内容，随 aux_step 下发，供回答下方点开查看。 */
    let notesDigest: ProjectNoteDigest | undefined
    const activeRoot = options.projectRoot
    // 关联项目的改动归各自项目，当前项目的笔记不能混入别的项目。
    const activeChanges = result.fileChanges.filter(
      (change) => (change.projectRoot || activeRoot) === activeRoot
    )
    const hasAppliedChanges = activeChanges.some((change) => change.status === 'applied')
    const shouldDistill = Boolean(activeRoot) && hasAppliedChanges && !selectionOnly
    if (selectionOnly && hasAppliedChanges) {
      // 纯点选确认：改动照常应用，但不为已知意图再花钱整理笔记。
      notesDetail = '确认轮次，不整理项目笔记'
    }
    const finalizeProfile = getFunctionProfile(settings, 'projectNotes')
    const finalizeFallback = cloudFallbackFor(settings, finalizeProfile)
    let finalizeFallbackFrom: ModelProfile | undefined
    /** 项目笔记那一轮模型调用的区间，跑完才挂到「项目笔记」步骤上。 */
    const notesIoMark = auxIos.length
    if (shouldDistill) {
      sendEvent({
        type: 'stage',
        runId: request.runId,
        stage: 'finalize',
        status: 'running',
        model: finalizeProfile.model,
        detail: `${finalizeProfile.role === 'flash' ? '辅助 AI' : '主 AI'} 压缩结果并记录项目笔记`
      })
      const distilled = await distillProjectNotes({
        root: options.projectRoot!,
        profile: finalizeProfile,
        fallbackProfile: finalizeFallback,
        question: options.text,
        answer: result.content,
        changes: activeChanges,
        signal,
        onTrace: (round) =>
          emit({
            type: 'aux_io',
            runId: request.runId,
            io: {
              id: `notes-${request.runId}`,
              kind: 'notes',
              label: '项目笔记',
              rounds: [round]
            }
          })
      })
      if (distilled) {
        finalizeFallbackFrom = distilled.fallbackFrom
        notesWritten = distilled.businessAdded || distilled.filePaths.length > 0
        notesDigest = notesWritten
          ? { business: distilled.business, tags: distilled.tags }
          : undefined
        notesDetail = notesWritten
          ? [
              distilled.businessAdded ? '已汇总业务摘要' : '',
              distilled.tags.length ? `新增 ${distilled.tags.length} 个标签` : ''
            ]
              .filter(Boolean)
              .join('，')
          : '已检查，无需新增业务结论'
        noteCall = {
          sequence: result.modelCalls.length + 1,
          kind: 'project-info',
          role: distilled.profile.role,
          round: result.modelCalls.length + 1,
          toolNames: [],
          toolCallIds: [],
          usage: distilled.usage,
          cost: distilled.cost,
          elapsedMs: distilled.elapsedMs,
          finishReason: 'stop'
        }
        if (notesWritten) {
          sendEvent({
            type: 'notice',
            runId: request.runId,
            message: `已将本轮业务摘要汇总到整理文档${distilled.tags.length ? `，并新增 ${distilled.tags.length} 个标签` : ''}。`,
            warning: false
          })
        }
      } else {
        // 提炼失败（模型返回非 JSON / 调用异常）：明说没整理成，不能显示成「无文件改动」。
        notesDetail = '整理失败，已跳过'
        sendEvent({
          type: 'notice',
          runId: request.runId,
          message: '项目笔记整理失败，已跳过（不影响本轮回答）。',
          warning: true
        })
      }
    }
    if (finalizeFallbackFrom) {
      sendEvent({
        type: 'notice',
        runId: request.runId,
        message: `本地 Ollama 不可用，项目笔记整理已回退到主 AI（${noteCall?.cost.model}）。`,
        warning: true
      })
    }
    const usage = addUsage(
      addUsage(
        addUsage(options.routingUsage, options.keywordUsage),
        result.usage
      ),
      noteCall?.usage ?? EMPTY_USAGE
    )
    const modelCalls = [
      ...(options.keywordCall ? [options.keywordCall] : []),
      ...(options.routingCall ? [options.routingCall] : []),
      ...result.modelCalls,
      ...(noteCall ? [noteCall] : [])
    ]
    const cost = sumCosts(modelCalls.map((call) => call.cost))
    sendEvent({
      type: 'stage',
      runId: request.runId,
      stage: 'finalize',
      status: shouldDistill ? 'completed' : 'skipped',
      model: shouldDistill ? (noteCall?.cost.model ?? finalizeProfile.model) : undefined,
      detail: shouldDistill
        ? finalizeFallbackFrom
          ? '本地 Ollama 不可用，项目笔记已由主 AI 整理'
          : '项目笔记已整理'
        : selectionOnly && hasAppliedChanges
          ? '确认轮次，不整理项目笔记'
          : '无文件改动，无需记录'
    })
    const notesStep: AuxStep = {
      id: 'notes',
      kind: 'notes',
      label: '项目笔记',
      detail: notesDetail,
      status: shouldDistill ? 'completed' : 'skipped',
      model: noteCall?.cost.model ?? finalizeProfile.model,
      usage: noteCall?.usage,
      cost: noteCall?.cost,
      elapsedMs: noteCall?.elapsedMs,
      written: notesWritten,
      // 改过文件但没整理成时，回答下方仍留一行说明，不再整行消失。
      changedFiles: activeChanges.filter((change) => change.status === 'applied').length,
      notes: notesDigest,
      ioIds: shouldDistill
        ? auxIos.slice(notesIoMark).map((io) => io.id)
        : undefined
    }
    upsertAuxStep(auxSteps, notesStep)
    sendEvent({ type: 'aux_step', runId: request.runId, step: notesStep })

    /**
     * 兜底测试：主 AI 本轮没见过 run_verify（尤其没跑 verify）而确实写过项目文件时，
     * 由宿主跑一次确定性计划，避免「改了没验」。AI 自己跑过就不再重复——同一份结果
     * 出现两次对用户没有价值，还白花一次构建+启动。
     */
    if (
      !aiRanTestPlan &&
      options.projectRoot &&
      result.fileChanges.length > 0 &&
      !finalAskUser &&
      !signal.aborted
    ) {
      const autoRoot = options.projectRoot
      if (!settings.shellEnabled) {
        sendEvent({
          type: 'notice',
          runId: request.runId,
          message: '自动测试已跳过：本机终端命令权限处于关闭状态。',
          warning: true
        })
      } else if (activeTestRuns.has(autoRoot)) {
        sendEvent({
          type: 'notice',
          runId: request.runId,
          message: '自动测试已跳过：该项目已有测试计划在运行。',
          warning: true
        })
      } else {
        let prepared: PreparedTestRun | null = null
        try {
          prepared = prepareTestRun(autoRoot)
        } catch (error) {
          sendEvent({
            type: 'notice',
            runId: request.runId,
            message: `自动测试准备失败：${error instanceof Error ? error.message : String(error)}`,
            warning: true
          })
        }
        if (prepared && prepared.steps.length === 0) {
          sendEvent({
            type: 'notice',
            runId: request.runId,
            message: '自动测试没有可运行的步骤，已跳过。',
            warning: false
          })
        } else if (prepared) {
          const runner = prepared
          manualGuides.delete(autoRoot)
          activeTestRuns.add(autoRoot)
          try {
            sendEvent({
              type: 'notice',
              runId: request.runId,
              message: `自动测试运行中：${runner.steps.map((step) => step.title).join('、')}`,
              warning: false
            })
            // 页面自查这条分支（core 侧）不写耗时：这里按 step-start 自己算，
            // 结果段才会出现「1.2s」这类元信息，失败时也能分清是启动慢还是真的坏。
            const stepStartedAt = new Map<string, number>()
            const stepElapsed = new Map<string, number>()
            const summary = await executeTestRun(runner, {
              signal,
              onEvent: (event) => {
                if (event.phase === 'step-start') {
                  stepStartedAt.set(event.stepId, Date.now())
                } else if (event.phase === 'step-done' && event.result.elapsedMs == null) {
                  const startedAt = stepStartedAt.get(event.stepId)
                  if (startedAt != null) {
                    const elapsedMs = Date.now() - startedAt
                    stepElapsed.set(event.stepId, elapsedMs)
                    event.result.elapsedMs = elapsedMs
                  }
                }
                sendTestEvent(event)
              }
            })
            for (const stepResult of summary.results) {
              if (stepResult.elapsedMs == null) {
                const elapsedMs = stepElapsed.get(stepResult.id)
                if (elapsedMs != null) {
                  stepResult.elapsedMs = elapsedMs
                }
              }
            }
            const passed = summary.results.filter((item) => item.status === 'passed').length
            debugLog.info(
              `[自动测试] 回答后执行完成：${passed}/${summary.results.length} 通过 · 产物=${summary.artifactDir}`
            )
          } catch (error) {
            sendEvent({
              type: 'notice',
              runId: request.runId,
              message: `自动测试执行失败：${error instanceof Error ? error.message : String(error)}`,
              warning: true
            })
          } finally {
            activeTestRuns.delete(autoRoot)
          }
        }
      }
    }

    recordTurnVersion(
      options.sessionId,
      request.runId,
      options.text,
      options.projectRoot,
      result.fileChanges
    )
    appendMessage(options.sessionId, {
      role: 'assistant',
      content: result.content,
      reasoning: result.reasoning,
      roleId: answerRole?.id,
      roleName: answerRoleName,
      createdAt: Date.now(),
      tools: result.tools,
      // 工具往返原文按调用位置落盘：下一轮原样放回，结果仍在前缀里，不必重读。
      toolFlow: result.toolFlow,
      fileChanges: result.fileChanges,
      usage,
      cost,
      modelCalls,
      askUser: finalAskUser,
      stages: [
        {
          stage: 'prepare',
          status: 'completed',
          model: isAuxiliaryFunctionDisabled(settings, 'projectAnalyzer')
            ? undefined
            : options.preparationProfile.model
        },
        { stage: 'reason', status: 'completed', model: preflight ? undefined : options.profile.model },
        {
          stage: 'execute',
          status: result.tools.length ? 'completed' : 'skipped',
          detail: result.tools.length ? `${result.tools.length} 次工具调用` : '未调用工具'
        },
        {
          stage: 'finalize',
          status: shouldDistill ? 'completed' : 'skipped',
          model: shouldDistill ? (noteCall?.cost.model ?? finalizeProfile.model) : undefined
        }
      ],
      aux: auxTurn(),
      finishReason: result.finishReason,
      // 首轮真实请求的指纹：对比缓冲靠它找出断点。
      requestSnapshot,
      status: 'completed'
    })
    // 每次改完文件后自动归档本次「连锁问答」，只追加修改日志，不删除当前缓冲。
    if (result.fileChanges.length > 0) {
      autoArchiveLatestWriteQa(options.sessionId)
    }
    const promptTokens = lastAssistantPromptTokens(result.modelCalls)
    if (promptTokens !== undefined) {
      updateSessionLastPromptTokens(options.sessionId, promptTokens)
    }
    sendEvent({
      type: 'completed',
      runId: request.runId,
      sessionId: options.sessionId,
      // 提问文本要落盘给下一轮模型看，但界面已有可点选卡片，不能再用正文显示一遍。
      content: result.askUserText ? result.content.slice(0, -result.askUserText.length) : result.content,
      reasoning: result.reasoning,
      roleId: answerRole?.id,
      roleName: answerRoleName,
      usage,
      finishReason: result.finishReason,
      tools: result.tools,
      fileChanges: result.fileChanges,
      cost,
      modelCalls,
      askUser: finalAskUser
    })
  } catch (error) {
    const partial = error instanceof EngineFailure ? error.partial : null
    const cancelled = signal.aborted
    const message = cancelled ? '已停止生成' : friendlyError(error)
    const usage = addUsage(
      addUsage(
        addUsage(options.routingUsage, options.keywordUsage),
        scan?.usage ?? EMPTY_USAGE
      ),
      partial?.usage ?? EMPTY_USAGE
    )
    const modelCalls = [
      ...(options.keywordCall ? [options.keywordCall] : []),
      ...(options.routingCall ? [options.routingCall] : []),
      ...(scan?.modelCalls ?? []),
      ...(partial?.modelCalls ?? [])
    ].map((call, index) => ({ ...call, sequence: index + 1 }))
    const cost = sumCosts(modelCalls.map((call) => call.cost))
    const partialChanges = partial?.fileChanges ?? []
    recordTurnVersion(
      options.sessionId,
      request.runId,
      options.text,
      options.projectRoot,
      partialChanges
    )
    const record: StoredMessage = {
      role: 'assistant',
      content: partial?.content ?? '',
      reasoning: partial?.reasoning ?? '',
      roleId: answerRole?.id,
      roleName: answerRoleName,
      createdAt: Date.now(),
      tools: partial?.tools ?? [],
      toolFlow: partial?.toolFlow ?? [],
      fileChanges: partialChanges,
      usage,
      cost,
      modelCalls,
      aux: auxTurn(),
      finishReason: partial?.finishReason ?? 'stop',
      status: cancelled ? 'cancelled' : 'failed',
      error: cancelled ? undefined : message
    }
    appendMessage(options.sessionId, record)
    // 失败/取消前已经发生的改动也要留档，避免这部分修改没有问答记录。
    if (partialChanges.length > 0) {
      autoArchiveLatestWriteQa(options.sessionId)
    }
    const promptTokens = lastAssistantPromptTokens(partial?.modelCalls)
    if (promptTokens !== undefined) {
      updateSessionLastPromptTokens(options.sessionId, promptTokens)
    }
    if (cancelled) {
      sendEvent({ type: 'cancelled', runId: request.runId, sessionId: options.sessionId, record })
    } else {
      debugLog.error('[AI] 请求失败', error)
      sendEvent({ type: 'failed', runId: request.runId, sessionId: options.sessionId, message, record })
    }
  } finally {
    runs.delete(request.runId)
    resolveApprovalsForRun(request.runId)
    send('sessions:changed', null)
  }
}

/** 取本轮最后一次主 AI 调用真实的输入大小：它最接近「下一轮要把整份历史再发一遍」的规模。 */
function lastAssistantPromptTokens(calls: ModelCallDetail[] | undefined): number | undefined {
  for (let index = (calls?.length ?? 0) - 1; index >= 0; index -= 1) {
    const call = calls![index]
    if (call.kind === 'assistant' && call.usage.promptTokens > 0) {
      return call.usage.promptTokens
    }
  }
  return undefined
}

function abortRun(runId: string): void {
  const entry = runs.get(runId)
  if (!entry) {
    return
  }
  entry.controller.abort()
  resolveApprovalsForRun(runId)
}

function resolveApprovalsForRun(runId: string): void {
  for (const [approvalId, entry] of approvals) {
    if (entry.runId === runId) {
      approvals.delete(approvalId)
      entry.resolve({ approved: false })
    }
  }
}

function requestApproval(runId: string, request: ApprovalInput): Promise<ApprovalDecision> {
  const target = window()
  if (!target || target.isDestroyed()) {
    return Promise.resolve({ approved: false })
  }
  // 引擎已按「是否编辑/删除文件」判定 run_shell；这里再兜底放行只读类型检查与只读检索命令，
  // 给测试计划等直接走审批的调用方使用。其余 shell（含带 | && 的拼接）仍逐条确认。
  if (
    request.kind === 'shell' &&
    (isTypecheckCommand(request.command) || isReadOnlyShellCommand(request.command))
  ) {
    debugLog.info(`[审批] 只读命令免确认：${request.command}`)
    return Promise.resolve({ approved: true })
  }
  // 用户在修改确认画面上勾了「不显示此画面，下次直接修改」：
  // 文件写入不再弹窗，直接批准；其它审批（编辑/删除类 shell、浏览器、技能授权等）照旧逐条确认。
  if (
    (request.kind === 'write_file' || request.kind === 'patch_file') &&
    !getSettings().confirmFileWrites
  ) {
    debugLog.info(`[审批] 已关闭写入确认，直接执行 ${request.path}`)
    return Promise.resolve({ approved: true })
  }
  const approvalId = randomUUID()
  return new Promise<ApprovalDecision>((resolve) => {
    approvals.set(approvalId, { runId, resolve })
    send('chat:approval', { ...request, approvalId, runId } satisfies ApprovalRequest)
  })
}

/** 技能写工具授权按项目持久化；运行时权限判断仍会再次校验项目写权限目录。 */
function saveSkillToolGrant(root: string | null, qualifiedName: string, paths: string[]): void {
  if (!root || !qualifiedName || paths.length === 0) {
    return
  }
  const current = getSettings()
  const perProject = { ...(current.skillToolGrants[root] ?? {}) }
  perProject[qualifiedName] = { paths, approvedAt: Date.now() }
  const saved = saveSettings({
    ...current,
    skillToolGrants: { ...current.skillToolGrants, [root]: perProject }
  })
  send('settings:changed', saved)
}

function saveBrowserOrigin(root: string | null, origin: string): void {
  if (!root) {
    return
  }
  const current = getSettings()
  const origins = current.browser.allowedOriginsByProject[root] ?? []
  if (origins.includes(origin)) {
    return
  }
  const saved = saveSettings({
    ...current,
    browser: {
      ...current.browser,
      allowedOriginsByProject: {
        ...current.browser.allowedOriginsByProject,
        [root]: [...origins, origin]
      }
    }
  })
  send('settings:changed', saved)
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      return '请求已取消或超时'
    }
    const cause = error.cause
    if (cause instanceof Error && cause.message) {
      return `${error.message}（${cause.message}）`
    }
    return error.message
  }
  return String(error)
}
