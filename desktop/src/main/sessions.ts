import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type {
  AskUserPrompt,
  AskUserQuestion,
  AskWriteTarget,
  AuxIO,
  AuxIORound,
  AuxStep,
  AuxTurn,
  BufferScoring,
  ChatAttachmentImage,
  ChatAttachmentMeta,
  CompressionRecord,
  CostBreakdown,
  FileLedger,
  LedgerFile,
  ModelCallDetail,
  ModelPricing,
  ModificationLogEntry,
  RequestSnapshot,
  RequestSnapshotLine,
  Session,
  StoredFileChange,
  StoredFileChangeStatus,
  StoredMessage,
  StoredToolCall,
  StoredToolFlowMessage,
  Usage
} from '@shared/types'
import { projectDataDirs, projectDataPath, readJson, userDataPath, writeJson } from '@core/store'
import {
  archiveLatestWriteQa,
  buildModificationLogs,
  appendModificationLog,
  refreshModificationLogForSession
} from '@core/modification-log'
import { compressSession, hasCompressiblePayload, type CompressResult } from '@core/buffer-compress'
import { projectService } from '@core/project'
import { COMPACT_REASON_LABELS } from '@shared/compact'
import { extractAskFromText } from '@shared/ask-reply'
import { debugLog } from '@core/debug-log'
import { ensureProjectDataMigration } from './project-data-migration'

/** 未打开项目时的缓存 key，与 core 的项目目录命名保持一致。 */
const NO_PROJECT = '_no-project'

/** 会话缓存按项目拆分：key 为项目根目录，null 项目统一用 `_no-project`。 */
const caches = new Map<string, Session[]>()
/** sessionId → 项目 key：getSession 等只按 id 的入口靠它跨项目定位。 */
const sessionIndex = new Map<string, string>()
let initialized = false

function projectKey(root: string | null): string {
  return root ?? NO_PROJECT
}

function rootFromKey(key: string): string | null {
  return key === NO_PROJECT ? null : key
}

function sessionsFile(root: string | null): string {
  return projectDataPath(root, 'sessions.json')
}

function isValidSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') {
    return false
  }
  const session = value as Partial<Session>
  return typeof session.id === 'string' && Array.isArray(session.messages)
}

/** 推断缓冲所属项目：新增字段优先，旧数据根据文件修改记录里的项目根目录回填。 */
function normalizeProjectRoot(session: Session): string | null {
  if (typeof session.projectRoot === 'string' && session.projectRoot) {
    return session.projectRoot
  }
  for (const message of session.messages ?? []) {
    for (const change of message.fileChanges ?? []) {
      if (typeof change.projectRoot === 'string' && change.projectRoot) {
        return change.projectRoot
      }
    }
  }
  return null
}

/** 逐字段重建会话；读盘入口统一走这里，避免 normalize 逻辑分散。 */
function normalizeSession(session: Session): Session {
  return {
    id: session.id,
    title: typeof session.title === 'string' ? session.title : '未命名会话',
    createdAt: typeof session.createdAt === 'number' ? session.createdAt : Date.now(),
    updatedAt: typeof session.updatedAt === 'number' ? session.updatedAt : Date.now(),
    profileId: typeof session.profileId === 'string' ? session.profileId : '',
    projectRoot: normalizeProjectRoot(session),
    digest:
      typeof session.digest === 'string' && session.digest.trim() ? session.digest : undefined,
    digestUpTo:
      typeof session.digestUpTo === 'number'
        ? Math.max(0, Math.floor(session.digestUpTo))
        : undefined,
    exposedSkillIds: Array.isArray(session.exposedSkillIds)
      ? session.exposedSkillIds.filter((id): id is string => typeof id === 'string')
      : undefined,
    lastPromptTokens:
      typeof session.lastPromptTokens === 'number' && session.lastPromptTokens > 0
        ? Math.floor(session.lastPromptTokens)
        : undefined,
    // 压缩记录与归档要点必须逐项重建，否则读盘后留痕消失、下次归档拿不到版本号。
    compressions: Array.isArray(session.compressions)
      ? session.compressions.filter(
          (record) =>
            !!record &&
            typeof record.at === 'number' &&
            typeof record.reason === 'string' &&
            typeof record.detail === 'string'
        )
      : undefined,
    archiveNotes: Array.isArray(session.archiveNotes)
      ? session.archiveNotes.filter(
          (note) => !!note && typeof note.path === 'string' && typeof note.at === 'number'
        )
      : undefined,
    sourceLogId: typeof session.sourceLogId === 'string' ? session.sourceLogId : undefined,
    systemPromptSignature:
      typeof session.systemPromptSignature === 'string' ? session.systemPromptSignature : undefined,
    toolSignature: typeof session.toolSignature === 'string' ? session.toolSignature : undefined,
    fileLedger: normalizeFileLedger(session.fileLedger),
    unreadableFiles: normalizeUnreadableFiles(session.unreadableFiles),
    messages: session.messages
      .filter(
        (message): message is StoredMessage =>
          !!message &&
          (message.role === 'user' || message.role === 'assistant') &&
          typeof message.content === 'string'
      )
      .map(normalizeMessage)
  }
}

function addSession(key: string, session: Session): void {
  // 同一 id 只认第一份：迁移合并或旧路径回退都可能带来重复。
  if (sessionIndex.has(session.id)) {
    return
  }
  const list = caches.get(key) ?? []
  list.push(session)
  caches.set(key, list)
  sessionIndex.set(session.id, key)
}

/** 从某个 sessions.json 把会话读进缓存，按会话自身的 projectRoot 归组。 */
function absorbSessionFile(file: string): void {
  if (!existsSync(file)) {
    return
  }
  const raw = readJson<unknown>(file, [])
  if (!Array.isArray(raw)) {
    return
  }
  for (const value of raw) {
    if (!isValidSession(value)) {
      continue
    }
    const session = normalizeSession(value)
    addSession(projectKey(session.projectRoot), session)
  }
}

/** 旧全局 sessions.json：迁移失败时继续兼容读取，避免升级后会话凭空消失。 */
function absorbLegacySessions(): void {
  absorbSessionFile(userDataPath('sessions.json'))
}

/**
 * 首次访问：触发迁移，并扫描所有项目目录的 sessions.json 建立跨项目索引。
 * 迁移未完成时额外读旧全局文件，保证读取不因迁移失败而中断。
 */
function init(): void {
  if (initialized) {
    return
  }
  initialized = true
  const migrated = ensureProjectDataMigration()
  for (const dir of projectDataDirs()) {
    absorbSessionFile(userDataPath(dir, 'sessions.json'))
  }
  if (!migrated) {
    absorbLegacySessions()
  }
  backfillAskUser()
}

let askBackfilled = false

/**
 * 历史数据里模型常把「问句 + 编号选项」写成正文，没有 ask_user 卡片。
 * 首次加载时从后往前扫所有 assistant 消息，缺卡片且末尾是问句+选项的就补成 askUser 并落盘。
 * 这样确认框永久存在，下一轮路由也能看到上一轮的选项。
 */
function backfillAskUser(): void {
  if (askBackfilled) {
    return
  }
  askBackfilled = true
  const changed = new Set<string | null>()
  for (const list of caches.values()) {
    for (const session of list) {
      for (let i = session.messages.length - 1; i >= 0; i--) {
        const message = session.messages[i]
        if (message.role === 'user') {
          // 旧版本没把按钮授权落盘；从后往前扫时上一条 assistant 的确认框已经补好了。
          // 补回 writeConfirmed 后，重放历史会重新带上「本轮已授权」尾巴，前缀缓存才能接上。
          if (!message.writeConfirmed && message.content.trim().startsWith('确认修改')) {
            const previous = session.messages[i - 1]
            // 上一条可能还没轮到补卡片（倒序扫描），正文里的确认框要一起看。
            const previousAsk =
              previous?.askUser ??
              (previous?.role === 'assistant' ? extractAskFromText(previous.content) : undefined)
            const question = previousAsk?.questions?.length
              ? previousAsk.questions[0]
              : previousAsk
            if (question?.options?.[0]?.startsWith('确认修改')) {
              message.writeConfirmed = true
              changed.add(session.projectRoot)
            }
          }
          continue
        }
        if (message.role !== 'assistant') {
          continue
        }
        let askUser = message.askUser
        if (!askUser) {
          askUser = extractAskFromText(message.content)
          if (!askUser) {
            continue
          }
          message.askUser = askUser
          changed.add(session.projectRoot)
        }
        // 旧版本从正文还原的提问没带 confirmWrite；第一个选项就是「确认修改」时补上，
        // 历史确认框点一次即可授权写文件，不用等模型用 ask_user 再问一次。
        const questions = askUser.questions?.length ? askUser.questions : [askUser]
        for (const question of questions) {
          if (!question.confirmWrite && question.options[0]?.startsWith('确认修改')) {
            question.confirmWrite = true
            changed.add(session.projectRoot)
          }
        }
      }
    }
  }
  for (const root of changed) {
    persist(root)
  }
}

function cacheFor(root: string | null): Session[] {
  init()
  const key = projectKey(root)
  const existing = caches.get(key)
  if (existing) {
    return existing
  }
  const created: Session[] = []
  caches.set(key, created)
  return created
}

function persist(root: string | null): void {
  writeJson(sessionsFile(root), cacheFor(root))
}

/** 单个会话台账的条目上限，防止 sessions.json 无限膨胀；超出时丢最旧的。 */
const LEDGER_MAX_ENTRIES = 400

function normalizeFileLedger(raw?: unknown): FileLedger | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    ([, value]) =>
      !!value &&
      typeof value === 'object' &&
      typeof (value as LedgerFile).hash === 'string' &&
      typeof (value as LedgerFile).updatedAt === 'number'
  )
  if (entries.length === 0) {
    return undefined
  }
  entries.sort((a, b) => (b[1] as LedgerFile).updatedAt - (a[1] as LedgerFile).updatedAt)
  const ledger: FileLedger = {}
  for (const [key, value] of entries.slice(0, LEDGER_MAX_ENTRIES)) {
    const file = value as LedgerFile
    const forms = file.forms ?? { blocks: [] }
    ledger[key] = {
      hash: file.hash,
      updatedAt: file.updatedAt,
      forms: {
        whole: typeof forms.whole === 'number' ? forms.whole : undefined,
        outline: typeof forms.outline === 'number' ? forms.outline : undefined,
        blocks: Array.isArray(forms.blocks)
          ? forms.blocks.filter(
              (b) =>
                !!b &&
                typeof b.start === 'number' &&
                typeof b.end === 'number' &&
                typeof b.updatedAt === 'number'
            )
          : []
      }
    }
  }
  return ledger
}

function number(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

function normalizeUsage(raw?: Partial<Usage> | null): Usage | undefined {
  if (!raw) {
    return undefined
  }
  const promptTokens = number(raw.promptTokens)
  const completionTokens = number(raw.completionTokens)
  return {
    promptTokens,
    completionTokens,
    totalTokens: number(raw.totalTokens) || promptTokens + completionTokens,
    cachedInputTokens: Math.min(promptTokens, number(raw.cachedInputTokens))
  }
}

function normalizePricing(raw?: Partial<ModelPricing> | null): ModelPricing {
  return {
    inputPricePerMillion: number(raw?.inputPricePerMillion),
    cachedInputPricePerMillion: number(raw?.cachedInputPricePerMillion),
    outputPricePerMillion: number(raw?.outputPricePerMillion)
  }
}

function normalizeCost(raw?: Partial<CostBreakdown> | null): CostBreakdown | undefined {
  if (!raw) {
    return undefined
  }
  const inputCost = number(raw.inputCost)
  const outputCost = number(raw.outputCost)
  const multiplier = number(raw.multiplier)
  return {
    model: typeof raw.model === 'string' ? raw.model : '',
    pricing: normalizePricing(raw.pricing),
    // 老记录没有这个字段：不写 == 平峰原价，正好是当时的事实。
    ...(multiplier > 1 ? { multiplier } : {}),
    inputCost,
    outputCost,
    totalCost: number(raw.totalCost) || inputCost + outputCost
  }
}

function normalizeModelCalls(raw?: ModelCallDetail[]): ModelCallDetail[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  return raw
    .filter(
      (call): call is ModelCallDetail =>
        !!call &&
        (call.kind === 'router' ||
          call.kind === 'keywords' ||
          call.kind === 'context-scan' ||
          call.kind === 'assistant' ||
          call.kind === 'project-info' ||
          call.kind === 'locate' ||
          call.kind === 'subagent') &&
        typeof call.sequence === 'number' &&
        typeof call.round === 'number'
    )
    .map((call) => ({
      sequence: number(call.sequence),
      kind: call.kind,
      role: call.role === 'pro' || call.role === 'flash' ? call.role : undefined,
      round: number(call.round),
      toolNames: Array.isArray(call.toolNames)
        ? call.toolNames.filter((name): name is string => typeof name === 'string')
        : [],
      toolCallIds: Array.isArray(call.toolCallIds)
        ? call.toolCallIds.filter((id): id is string => typeof id === 'string')
        : [],
      parentToolCallId:
        typeof call.parentToolCallId === 'string' ? call.parentToolCallId : undefined,
      usage: normalizeUsage(call.usage)!,
      cost: normalizeCost(call.cost)!,
      elapsedMs: number(call.elapsedMs),
      finishReason: typeof call.finishReason === 'string' ? call.finishReason : ''
    }))
}

function normalizeTools(raw?: StoredToolCall[]): StoredToolCall[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  return raw
    .filter(
      (tool): tool is StoredToolCall =>
        !!tool &&
        typeof tool.callId === 'string' &&
        typeof tool.name === 'string' &&
        typeof tool.arguments === 'string'
    )
    .map((tool) => {
      const interrupted = tool.status === 'running'
      return {
        callId: tool.callId,
        name: tool.name,
        arguments: tool.arguments,
        status: interrupted ? 'finished' : tool.status,
        result:
          typeof tool.result === 'string'
            ? tool.result
            : interrupted
              ? '上次执行被中断'
              : undefined,
        success: interrupted ? false : typeof tool.success === 'boolean' ? tool.success : undefined,
        elapsedMs: typeof tool.elapsedMs === 'number' ? tool.elapsedMs : undefined,
        wholeFile: typeof tool.wholeFile === 'boolean' ? tool.wholeFile : undefined,
        delivered: Array.isArray(tool.delivered)
          ? tool.delivered.filter(
              (item) =>
                !!item &&
                typeof item.path === 'string' &&
                (item.kind === 'whole' || item.kind === 'outline' || item.kind === 'range')
            )
          : undefined
      }
    })
}

/**
 * 工具往返原文。engine 重建历史时按 assistant/tool 一一配对重放，
 * 所以这里只保留结构完整的条目，避免重启后请求里出现孤立 tool 消息。
 */
function normalizeToolFlow(raw?: StoredToolFlowMessage[]): StoredToolFlowMessage[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const flow: StoredToolFlowMessage[] = []
  for (const message of raw) {
    if (!message || (message.role !== 'assistant' && message.role !== 'tool')) {
      continue
    }
    if (typeof message.content !== 'string') {
      continue
    }
    if (message.role === 'tool') {
      if (typeof message.toolCallId !== 'string' || !message.toolCallId) {
        continue
      }
      flow.push({
        role: 'tool',
        content: message.content,
        toolCallId: message.toolCallId
      })
      continue
    }
    const toolCalls = Array.isArray(message.toolCalls)
      ? message.toolCalls.filter(
          (call) =>
            !!call &&
            typeof call.id === 'string' &&
            typeof call.name === 'string' &&
            typeof call.arguments === 'string'
        )
      : undefined
    flow.push({
      role: 'assistant',
      content: message.content,
      ...(typeof message.reasoning === 'string' ? { reasoning: message.reasoning } : {}),
      ...(toolCalls?.length
        ? {
            toolCalls: toolCalls.map((call) => ({
              id: call.id,
              name: call.name,
              arguments: call.arguments
            }))
          }
        : {})
    })
  }
  return flow.length > 0 ? flow : undefined
}

function normalizeFileChanges(raw?: StoredFileChange[]): StoredFileChange[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  return raw
    .filter(
      (change): change is StoredFileChange =>
        !!change &&
        typeof change.id === 'string' &&
        typeof change.projectRoot === 'string' &&
        (change.kind === 'write_file' || change.kind === 'patch_file') &&
        typeof change.path === 'string' &&
        typeof change.oldContent === 'string' &&
        typeof change.newContent === 'string' &&
        (change.status === 'applied' || change.status === 'skipped' || change.status === 'failed')
    )
    .map((change) => ({
      ...change,
      edits: Array.isArray(change.edits)
        ? change.edits
            .filter(
              (edit) =>
                !!edit &&
                typeof edit.oldText === 'string' &&
                typeof edit.newText === 'string'
            )
            .map((edit) => ({ oldText: edit.oldText, newText: edit.newText }))
        : undefined,
      intent: typeof change.intent === 'string' ? change.intent : undefined,
      reason: typeof change.reason === 'string' ? change.reason : undefined,
      error: typeof change.error === 'string' ? change.error : undefined,
      snapshot: normalizeSnapshot(change.snapshot),
      versionId: typeof change.versionId === 'string' ? change.versionId : undefined
    }))
}

function normalizeSnapshot(raw: unknown): StoredFileChange['snapshot'] {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const snapshot = raw as Record<string, unknown>
  if (typeof snapshot.before !== 'string' || typeof snapshot.after !== 'string') {
    return undefined
  }
  return {
    before: snapshot.before,
    after: snapshot.after,
    existedBefore: snapshot.existedBefore !== false,
    existedAfter: snapshot.existedAfter !== false
  }
}

function normalizeAttachmentMeta(raw: unknown): ChatAttachmentMeta[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const result: ChatAttachmentMeta[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const value = item as Record<string, unknown>
    if (
      typeof value.id !== 'string' ||
      typeof value.name !== 'string' ||
      typeof value.path !== 'string' ||
      typeof value.displayPath !== 'string'
    ) {
      continue
    }
    const base = {
      id: value.id,
      name: value.name,
      path: value.path,
      displayPath: value.displayPath,
      size: number(value.size)
    }
    if (value.kind === 'image') {
      result.push({
        ...base,
        kind: 'image',
        mimeType: typeof value.mimeType === 'string' ? value.mimeType : 'image/jpeg',
        width: number(value.width),
        height: number(value.height),
        resized: Boolean(value.resized)
      })
    } else {
      result.push({ ...base, kind: 'text', truncated: Boolean(value.truncated) })
    }
  }
  return result.length ? result : undefined
}

function normalizeImages(raw: unknown): ChatAttachmentImage[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const result: ChatAttachmentImage[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const value = item as Record<string, unknown>
    if (
      typeof value.id !== 'string' ||
      typeof value.name !== 'string' ||
      typeof value.path !== 'string' ||
      typeof value.displayPath !== 'string' ||
      typeof value.base64 !== 'string' ||
      !value.base64 ||
      typeof value.mimeType !== 'string' ||
      !value.mimeType.startsWith('image/')
    ) {
      continue
    }
    result.push({
      id: value.id,
      name: value.name,
      path: value.path,
      displayPath: value.displayPath,
      size: number(value.size),
      kind: 'image',
      mimeType: value.mimeType,
      base64: value.base64,
      width: number(value.width),
      height: number(value.height),
      resized: Boolean(value.resized)
    })
  }
  return result.length ? result : undefined
}

function normalizeAuxIos(raw: unknown): AuxIO[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const result: AuxIO[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const value = item as Partial<AuxIO>
    if (typeof value.id !== 'string' || !Array.isArray(value.rounds)) {
      continue
    }
    const rounds: AuxIORound[] = []
    for (const round of value.rounds) {
      if (!round || typeof round !== 'object') {
        continue
      }
      const entry = round as Partial<AuxIORound>
      if (typeof entry.input !== 'string' || typeof entry.output !== 'string') {
        continue
      }
      rounds.push({
        round: typeof entry.round === 'number' ? entry.round : rounds.length + 1,
        input: entry.input,
        output: entry.output,
        model: typeof entry.model === 'string' ? entry.model : undefined,
        cost: normalizeCost(entry.cost)
      })
    }
    if (rounds.length === 0) {
      continue
    }
    result.push({
      id: value.id,
      kind:
        value.kind === 'routing' ||
        value.kind === 'keywords' ||
        value.kind === 'scan' ||
        value.kind === 'notes' ||
        value.kind === 'locate' ||
        value.kind === 'subagent'
          ? value.kind
          : 'scan',
      label: typeof value.label === 'string' ? value.label : '',
      rounds
    })
  }
  return result.length ? result : undefined
}

/** 路由打分的展示字段随消息落盘；读盘时保留，重启后思考过程仍能看到打分依据。 */
function normalizeBufferScoring(raw: unknown): BufferScoring | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const value = raw as Partial<BufferScoring>
  if (typeof value.branch !== 'string' || !Array.isArray(value.candidates)) {
    return undefined
  }
  return {
    ...value,
    branch: value.branch,
    modelCalled: value.modelCalled === true,
    candidates: value.candidates.filter(
      (candidate) =>
        !!candidate &&
        typeof candidate === 'object' &&
        typeof candidate.id === 'string' &&
        typeof candidate.title === 'string'
    )
  }
}

function normalizeAuxStep(raw: unknown): AuxStep | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const step = raw as Partial<AuxStep>
  if (
    typeof step.id !== 'string' ||
    (step.kind !== 'routing' &&
      step.kind !== 'keywords' &&
      step.kind !== 'scan' &&
      step.kind !== 'notes' &&
      step.kind !== 'locate' &&
      step.kind !== 'subagent')
  ) {
    return null
  }
  return {
    id: step.id,
    kind: step.kind,
    label: typeof step.label === 'string' ? step.label : step.kind,
    detail: typeof step.detail === 'string' ? step.detail : '',
    status:
      step.status === 'running' ||
      step.status === 'skipped' ||
      step.status === 'failed'
        ? step.status
        : 'completed',
    model: typeof step.model === 'string' ? step.model : undefined,
    usage: normalizeUsage(step.usage),
    cost: normalizeCost(step.cost),
    scoring: normalizeBufferScoring(step.scoring),
    elapsedMs: typeof step.elapsedMs === 'number' ? step.elapsedMs : undefined,
    tools: normalizeTools(step.tools),
    parentToolCallId:
      typeof step.parentToolCallId === 'string' ? step.parentToolCallId : undefined,
    ioIds: Array.isArray(step.ioIds)
      ? step.ioIds.filter((id): id is string => typeof id === 'string')
      : undefined
  }
}

function normalizeAux(raw: unknown): AuxTurn | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const value = raw as Partial<AuxTurn>
  const steps = Array.isArray(value.steps)
    ? value.steps.map(normalizeAuxStep).filter((step): step is AuxStep => !!step)
    : []
  const ios = normalizeAuxIos(value.ios)
  if (!steps.length && typeof value.scanSummary !== 'string' && !ios) {
    return undefined
  }
  return {
    steps,
    scanSummary: typeof value.scanSummary === 'string' ? value.scanSummary : undefined,
    scanReportPath:
      typeof value.scanReportPath === 'string' ? value.scanReportPath : undefined,
    ios,
    usage: normalizeUsage(value.usage),
    cost: normalizeCost(value.cost)
  }
}

function normalizeAskQuestions(raw: unknown): AskUserQuestion[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const questions: AskUserQuestion[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const value = item as {
      question?: unknown
      options?: unknown
      writeTarget?: unknown
      confirmWrite?: unknown
    }
    const question = typeof value.question === 'string' ? value.question.trim() : ''
    if (!question) {
      continue
    }
    const options = Array.isArray(value.options)
      ? value.options
          .filter((option): option is string => typeof option === 'string' && option.trim() !== '')
          .map((option) => option.trim())
      : []
    const writeTarget = normalizeWriteTarget(value.writeTarget)
    const confirmWrite = normalizeConfirmWrite(value.confirmWrite, options.length)
    questions.push({
      question,
      options,
      ...(writeTarget ? { writeTarget } : {}),
      ...(confirmWrite ? { confirmWrite } : {})
    })
    if (questions.length >= 4) {
      break
    }
  }
  return questions.length ? questions : undefined
}

/** ask_user 的写确认标记：true=第一个选项；数组=这些序号（1-based）都是确认动作。 */
function normalizeConfirmWrite(raw: unknown, optionCount: number): true | number[] | undefined {
  if (raw === true) {
    return true
  }
  if (!Array.isArray(raw)) {
    return undefined
  }
  const indexes = [
    ...new Set(
      raw
        .filter((item): item is number => typeof item === 'number' && Number.isInteger(item))
        .filter((item) => item >= 1 && item <= optionCount)
    )
  ].sort((left, right) => left - right)
  return indexes.length ? indexes : undefined
}

function normalizeWriteTarget(raw: unknown): AskWriteTarget | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const value = raw as { projectRoot?: unknown; targetRoot?: unknown; label?: unknown }
  if (
    typeof value.projectRoot !== 'string' ||
    typeof value.targetRoot !== 'string' ||
    typeof value.label !== 'string'
  ) {
    return undefined
  }
  return { projectRoot: value.projectRoot, targetRoot: value.targetRoot, label: value.label }
}

function normalizeAskUser(raw: unknown): AskUserPrompt | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const value = raw as {
    question?: unknown
    options?: unknown
    questions?: unknown
    writeTarget?: unknown
    confirmWrite?: unknown
  }
  const questions = normalizeAskQuestions(value.questions)
  if (questions?.length) {
    return { ...questions[0], questions }
  }
  const question = typeof value.question === 'string' ? value.question.trim() : ''
  if (!question) {
    return undefined
  }
  const options = Array.isArray(value.options)
    ? value.options.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : []
  const writeTarget = normalizeWriteTarget(value.writeTarget)
  const confirmWrite = normalizeConfirmWrite(value.confirmWrite, options.length)
  return {
    question,
    options,
    ...(writeTarget ? { writeTarget } : {}),
    ...(confirmWrite ? { confirmWrite } : {})
  }
}

/** 快照条数上限：只留指纹，异常文件里塞了巨型数组时直接截断。 */
const SNAPSHOT_MAX_LINES = 400

function normalizeSnapshotLine(raw: unknown): RequestSnapshotLine | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as Record<string, unknown>
  if (typeof value.hash !== 'string' || !value.hash) {
    return null
  }
  return {
    role: typeof value.role === 'string' ? value.role : '',
    chars: typeof value.chars === 'number' ? value.chars : 0,
    hash: value.hash,
    head: typeof value.head === 'string' ? value.head : ''
  }
}

/**
 * 请求快照是「缓存从哪一条断开」的唯一证据，读盘时必须原样重建。
 * 少了这一步，采集端写得再对，重启 / 切会话后也会被 normalizeMessage 的白名单静默丢掉。
 */
function normalizeRequestSnapshot(raw: unknown): RequestSnapshot | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const value = raw as Record<string, unknown>
  const system = normalizeSnapshotLine(value.system)
  if (!system) {
    return undefined
  }
  const lines = Array.isArray(value.lines)
    ? value.lines
        .map((line) => normalizeSnapshotLine(line))
        .filter((line): line is RequestSnapshotLine => line !== null)
    : []
  return {
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
    model: typeof value.model === 'string' ? value.model : '',
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : 0,
    system,
    lines: lines.slice(0, SNAPSHOT_MAX_LINES),
    // 必须带上：漏了这一项，重启后历史轮次的 archiveId 全变 undefined，
    // 「对比缓冲」就只剩本进程写过的那几轮，左右会跨好几轮。
    archiveId:
      typeof value.archiveId === 'string' && value.archiveId ? value.archiveId : undefined
  }
}

function normalizeMessage(message: StoredMessage): StoredMessage {
  return {
    role: message.role,
    content: message.content,
    context: typeof message.context === 'string' ? message.context : undefined,
    // 按钮授权必须随消息落盘：重放历史时要补回「本轮已授权」尾巴，
    // 否则那条消息之后的整个前缀都会缓存未命中（每轮多花一次全价输入）。
    writeConfirmed: message.writeConfirmed === true ? true : undefined,
    attachmentMeta: normalizeAttachmentMeta(message.attachmentMeta),
    images: normalizeImages(message.images),
    reasoning: typeof message.reasoning === 'string' ? message.reasoning : undefined,
    // 角色随消息落盘：重载时必须保留，否则消息头会退回「AI 助手」。
    roleId: typeof message.roleId === 'string' ? message.roleId : undefined,
    roleName: typeof message.roleName === 'string' ? message.roleName : undefined,
    createdAt: number(message.createdAt) || Date.now(),
    tools: normalizeTools(message.tools),
    // 工具往返必须逐项保留：重启后重建历史只认 toolFlow，漏了就等于把工具结果丢掉。
    toolFlow: normalizeToolFlow(message.toolFlow),
    fileChanges: normalizeFileChanges(message.fileChanges),
    usage: normalizeUsage(message.usage),
    cost: normalizeCost(message.cost),
    modelCalls: normalizeModelCalls(message.modelCalls),
    stages: Array.isArray(message.stages) ? message.stages : undefined,
    aux: normalizeAux(message.aux),
    askUser: normalizeAskUser(message.askUser),
    // 必须显式带上：这里是逐字段重建对象，漏一项就等于把刚采到的快照从盘上抹掉。
    requestSnapshot: normalizeRequestSnapshot(message.requestSnapshot),
    finishReason: typeof message.finishReason === 'string' ? message.finishReason : undefined,
    status:
      message.status === 'failed' || message.status === 'cancelled' ? message.status : undefined,
    error: typeof message.error === 'string' ? message.error : undefined
  }
}

/**
 * 新用户常先聊天、后打开项目：把 `_no-project` 里的会话整体并入第一个打开的项目，
 * 避免界面上看起来「原来的聊天丢了」。仅当该项目还没有任何会话时迁移，不覆盖已有历史。
 */
export function adoptNoProjectSessions(projectRoot: string | null): number {
  init()
  if (!projectRoot) {
    return 0
  }
  const target = cacheFor(projectRoot)
  if (target.length > 0) {
    return 0
  }
  const orphans = cacheFor(null)
  if (orphans.length === 0) {
    return 0
  }
  for (const session of orphans) {
    session.projectRoot = projectRoot
    sessionIndex.set(session.id, projectKey(projectRoot))
  }
  target.push(...orphans)
  // 先写新项目：写盘失败会抛错，此时 `_no-project` 的原文件还没动，数据不会两头都丢。
  persist(projectRoot)
  caches.set(projectKey(null), [])
  persist(null)
  return target.length
}

/**
 * 把单条会话迁到目标项目。`adoptNoProjectSessions` 只在目标项目还没有会话时整体迁移，
 * 项目已经有历史时刚聊过的会话会留在 `_no-project`，打开项目后这一轮就成了「没有历史的会话」。
 * 写盘顺序与整体迁移一致：先写目标项目，成功后再写源项目，两头不会都丢。
 */
export function moveSessionToProject(sessionId: string, projectRoot: string | null): boolean {
  init()
  const session = getSession(sessionId)
  if (!session) {
    return false
  }
  const from = session.projectRoot ?? null
  const to = projectRoot ?? null
  if (from === to) {
    return false
  }
  const source = cacheFor(from)
  const index = source.findIndex((item) => item.id === sessionId)
  if (index < 0) {
    return false
  }
  const target = cacheFor(to)
  // 目标项目里已有同 id 的会话（异常数据）：不覆盖，保持原样。
  if (target.some((item) => item.id === sessionId)) {
    return false
  }
  source.splice(index, 1)
  session.projectRoot = to
  target.push(session)
  sessionIndex.set(session.id, projectKey(to))
  persist(to)
  persist(from)
  return true
}

export function listSessions(projectRoot: string | null = null): Session[] {
  const target = projectRoot ?? null
  return [...cacheFor(target)]
    .filter((session) => (session.projectRoot ?? null) === target)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 只按 id 取会话：先查 sessionId→项目 索引，索引缺失时兜底遍历已加载项目。
 * 启动时扫描所有项目目录的 sessions.json，所以跨项目定位不依赖当前打开的是哪个项目。
 */
export function getSession(id: string): Session | null {
  init()
  const key = sessionIndex.get(id)
  if (key) {
    const found = caches.get(key)?.find((session) => session.id === id)
    if (found) {
      return found
    }
  }
  for (const list of caches.values()) {
    const found = list.find((session) => session.id === id)
    if (found) {
      sessionIndex.set(id, projectKey(found.projectRoot))
      return found
    }
  }
  return null
}

/** 会话所属项目根：请求原文等只拿到 sessionId 的模块靠它定位项目目录。 */
export function projectRootOfSession(id: string): string | null {
  return getSession(id)?.projectRoot ?? null
}

export function createSession(
  profileId: string,
  firstText: string,
  projectRoot: string | null = null
): Session {
  const now = Date.now()
  const title = firstText.replace(/\s+/g, ' ').trim().slice(0, 40) || '新会话'
  const session: Session = {
    id: randomUUID(),
    title,
    createdAt: now,
    updatedAt: now,
    profileId,
    projectRoot: projectRoot ?? null,
    messages: []
  }
  cacheFor(projectRoot).push(session)
  sessionIndex.set(session.id, projectKey(projectRoot))
  persist(projectRoot)
  return session
}

/**
 * 从修改日志还原一个缓冲：把归档的问题与回答还原成两条消息，用户可以直接接着追问。
 * 归档里的回答只有最终文本，这里把摘要、版本和涉及文件补在末尾，作为追问时的上下文。
 * 同一份日志只还原一次：已有同 sourceLogId 的缓冲时直接复用，避免每点一次就多一份。
 */
export function createSessionFromModification(
  profileId: string,
  entry: ModificationLogEntry,
  projectRoot: string | null
): Session {
  const existing = cacheFor(projectRoot).find((session) => session.sourceLogId === entry.id)
  if (existing) {
    return existing
  }
  const question = entry.question || entry.title
  const session = createSession(profileId, question, projectRoot)
  // 在写入消息前打上来源标记，随第一次 appendMessage 一起落盘。
  session.sourceLogId = entry.id
  const createdAt = entry.at || Date.now()
  appendMessage(session.id, {
    role: 'user',
    content: question,
    createdAt: createdAt - 1
  })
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
  appendMessage(session.id, {
    role: 'assistant',
    content: answer,
    createdAt,
    status: 'completed'
  })
  return getSession(session.id) ?? session
}

/** 记录早期对话摘要，覆盖 messages[0, digestUpTo)。由历史窗口裁剪逻辑调用。 */
export function updateSessionDigest(id: string, digest: string, digestUpTo: number): void {
  const session = getSession(id)
  if (!session) {
    return
  }
  session.digest = digest
  session.digestUpTo = digestUpTo
  persist(session.projectRoot)
}

/** 记下这次发到哪：下次必须从同一起点继续，前缀缓存才续得上。 */
export function updateSessionSendFrom(id: string, sendFrom: number): void {
  const session = getSession(id)
  if (!session || session.sentFrom === sendFrom) {
    return
  }
  session.sentFrom = sendFrom
  persist(session.projectRoot)
}

/** 记下本次请求使用的输出格式签名：设置变更后的首个新问题据此决定是否提示「提示词变更」。 */
export function updateSessionOutputFormatSignature(id: string, signature: string): void {
  const session = getSession(id)
  if (!session || session.outputFormatSignature === signature) {
    return
  }
  session.outputFormatSignature = signature
  persist(session.projectRoot)
}

/**
 * 记下确定缓冲时使用的系统提示词签名。缺省表示旧缓冲或首次观察，下次变更才压缩。
 * 由主进程在用户问完问题、缓冲落定后调用，不在设置变更的瞬间压。
 */
export function updateSessionSystemPromptSignature(id: string, signature: string): void {
  const session = getSession(id)
  if (!session || session.systemPromptSignature === signature) {
    return
  }
  session.systemPromptSignature = signature
  persist(session.projectRoot)
}

/**
 * 记下确定缓冲时使用的工具定义签名。缺省表示旧缓冲或首次观察，下次变更才压缩。
 * 与提示词签名同时写入，避免同一次升级在后续轮次重复触发。
 */
/** 「文件已不可读」提示的落盘校验：只保留非空字符串路径。 */
function normalizeUnreadableFiles(value: unknown): Session['unreadableFiles'] {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const candidate = value as { at?: unknown; paths?: unknown }
  const paths = Array.isArray(candidate.paths)
    ? candidate.paths.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
  if (paths.length === 0) {
    return undefined
  }
  return { at: typeof candidate.at === 'number' ? candidate.at : Date.now(), paths }
}

export function updateSessionToolSignature(id: string, signature: string): void {
  const session = getSession(id)
  if (!session || session.toolSignature === signature) {
    return
  }
  session.toolSignature = signature
  persist(session.projectRoot)
}

/** 记录/清除「文件已不可读」提示。只在有变化时落盘，避免每轮都重写会话文件。 */
export function updateSessionUnreadableFiles(id: string, paths: string[] | null): void {
  const session = getSession(id)
  if (!session) {
    return
  }
  const next = paths && paths.length > 0 ? paths : null
  const previous = session.unreadableFiles?.paths ?? null
  if (next === null && previous === null) {
    return
  }
  if (next && previous && next.length === previous.length && next.every((p, i) => p === previous[i])) {
    return
  }
  session.unreadableFiles = next ? { at: Date.now(), paths: next } : undefined
  persist(session.projectRoot)
}

/** 关联项目移除/路径失效的文件从台账剔除，免得每轮复用都再判一次。 */
export function dropFileLedgerEntries(id: string, keys: string[]): void {
  const session = getSession(id)
  if (!session?.fileLedger || keys.length === 0) {
    return
  }
  for (const key of keys) {
    delete session.fileLedger[key]
  }
  persist(session.projectRoot)
}

/** 记下本次模型调用真实的 promptTokens，作为「缓冲多大」的权威口径。 */
export function updateSessionLastPromptTokens(id: string, tokens: number): void {
  const session = getSession(id)
  if (!session || !Number.isFinite(tokens) || tokens <= 0) {
    return
  }
  const value = Math.floor(tokens)
  if (session.lastPromptTokens === value) {
    return
  }
  session.lastPromptTokens = value
  persist(session.projectRoot)
}

/** 累积本会话已入场的按需技能；只增不减，tools 定义才会在会话内稳定。 */
export function updateSessionExposedSkills(id: string, skillIds: string[]): void {
  const session = getSession(id)
  if (!session) {
    return
  }
  const merged = new Set(session.exposedSkillIds ?? [])
  const before = merged.size
  for (const skillId of skillIds) {
    merged.add(skillId)
  }
  if (merged.size === before) {
    return
  }
  session.exposedSkillIds = [...merged]
  persist(session.projectRoot)
}

/** 台账 key：实现已下沉到 core，这里转发以保持原有调用点与对外导出不变。 */
import { ledgerKey } from '@core/ledger'
export { ledgerKey }

/**
 * 把一条消息里工具送达的文件汇总进会话台账。
 * 只记有 hash 的记录（拿不到 hash 的新版本不记，避免误判新鲜度）。
 * 形态按 kind 分列：整份/骨架记时间；区块记行区间 + 时间，按区间合并去重。
 */
function absorbDelivered(session: Session, message: StoredMessage): void {
  const ledger = session.fileLedger ?? (session.fileLedger = {})
  const now = Date.now()
  for (const tool of message.tools ?? []) {
    for (const item of tool.delivered ?? []) {
      if (!item.hash) {
        continue
      }
      const key = ledgerKey(item.path, item.root ?? session.projectRoot ?? null)
      const entry =
        ledger[key] ??
        (ledger[key] = {
          hash: item.hash,
          updatedAt: now,
          forms: { blocks: [] }
        })
      // 同文件多次送达，取最新 hash 与时间。
      entry.hash = item.hash
      entry.updatedAt = now
      if (item.kind === 'whole') {
        entry.forms.whole = now
      } else if (item.kind === 'outline') {
        entry.forms.outline = now
      } else if (item.kind === 'range' && item.range) {
        const { start, end } = item.range
        const existing = entry.forms.blocks.find((b) => b.start === start && b.end === end)
        if (existing) {
          existing.updatedAt = now
        } else {
          entry.forms.blocks.push({ start, end, updatedAt: now })
        }
      }
    }
  }
}

/**
 * 把一条消息里写盘成功的文件也汇总进会话台账。
 * 台账原先只在读文件时登记 hash：本缓冲自己改完文件后 hash 还是旧的，
 * 下一回复用缓冲会被误判成「文件已被外部改动」并触发压缩。
 * 这里用写盘后的真实内容（snapshot.after）刷新已有台账项，让后续核对以本缓冲的
 * 最新写入为准。只更新台账里已有的文件：从没读过正文的文件不需要纳入新鲜度判断。
 *
 * 台账按会话（缓冲）隔离：别的缓冲写同一文件只会更新它自己的台账，本缓冲的 hash 不变，
 * 复用时仍会判成外部改动并压缩。这里也刻意不用 append 时的磁盘内容——如果本缓冲写完后
 * 又被别的缓冲改过，记录的是本缓冲那次写入的内容，下次核对自然对不上。
 */
function absorbWrittenFiles(session: Session, message: StoredMessage): void {
  const ledger = session.fileLedger
  if (!ledger) {
    return
  }
  for (const change of message.fileChanges ?? []) {
    if (change.status !== 'applied') {
      continue
    }
    const content = change.snapshot?.after
    if (typeof content !== 'string') {
      continue
    }
    const key = writtenLedgerKey(session, ledger, change)
    const entry = key === null ? undefined : ledger[key]
    if (!entry) {
      continue
    }
    entry.hash = createHash('sha256').update(content).digest('hex')
    entry.updatedAt = Date.now()
  }
}

/**
 * 找出写入记录对应的台账主键。两边登记形态不同：读取存的是模型给的原文
 * （`@关联项目名/相对路径`、绝对路径都原样保留），写入只存相对目标项目根的路径 + 该项目的根，
 * 所以关联项目里改完文件按 key 直查会落空。查不到就按解析后的绝对路径再比一遍，
 * 找不到才返回 null（说明这份缓冲没读过该文件，不需要纳入新鲜度判断）。
 */
function writtenLedgerKey(
  session: Session,
  ledger: FileLedger,
  change: StoredFileChange
): string | null {
  const root = change.projectRoot || session.projectRoot || null
  const direct = ledgerKey(change.path, root)
  if (ledger[direct]) {
    return direct
  }
  let target: string
  try {
    target = projectService.resolveReadPath(change.path, root)
  } catch {
    return null
  }
  for (const key of Object.keys(ledger)) {
    const separator = key.indexOf('|')
    if (separator < 0) {
      continue
    }
    try {
      const entryRoot = key.slice(0, separator) || null
      const entryPath = key.slice(separator + 1)
      if (projectService.resolveReadPath(entryPath, entryRoot) === target) {
        return key
      }
    } catch {
      // 关联关系已不存在的旧登记：跳过，不影响其他条目。
      continue
    }
  }
  return null
}

export function appendMessage(sessionId: string, message: StoredMessage): Session | null {
  const session = getSession(sessionId)
  if (!session) {
    return null
  }
  session.messages.push(message)
  absorbDelivered(session, message)
  absorbWrittenFiles(session, message)
  session.updatedAt = Date.now()
  persist(session.projectRoot)
  return session
}

/**
 * 删除一组问答：这条提问及其后到下一条提问前的消息一起移除。
 * 同步清理该时间段的修改要点、台账、摘要与发送起点引用，
 * 并重算修改日志里对应的一轮；删空了则整条日志移除。
 */
export function deleteSessionQa(sessionId: string, questionAt: number): boolean {
  const session = getSession(sessionId)
  if (!session) {
    return false
  }
  const start = session.messages.findIndex(
    (message) => message.role === 'user' && message.createdAt === questionAt
  )
  if (start < 0) {
    return false
  }
  let end = start + 1
  while (end < session.messages.length && session.messages[end].role !== 'user') {
    end++
  }
  const removed = end - start
  const startAt = session.messages[start].createdAt
  const nextAt = session.messages[end]?.createdAt ?? Number.POSITIVE_INFINITY
  session.messages.splice(start, removed)
  if (session.archiveNotes?.length) {
    session.archiveNotes = session.archiveNotes.filter(
      (note) => note.at < startAt || note.at >= nextAt
    )
  }
  // 发送起点是消息下标：删掉前面的消息要往前挪，删到起点本身则钳到删除位置。
  if (typeof session.sentFrom === 'number') {
    if (session.sentFrom >= end) {
      session.sentFrom -= removed
    } else if (session.sentFrom > start) {
      session.sentFrom = start
    }
  }
  // 摘要覆盖了被删区间就无法局部摘除，直接作废，下一轮按剩余消息重建。
  if (typeof session.digestUpTo === 'number' && session.digestUpTo > start) {
    session.digest = undefined
    session.digestUpTo = undefined
  }
  // 台账按剩余消息重放：只被删问答读过的文件不再算作已缓冲。
  if (session.fileLedger) {
    session.fileLedger = {}
    for (const message of session.messages) {
      absorbDelivered(session, message)
      absorbWrittenFiles(session, message)
    }
    if (Object.keys(session.fileLedger).length === 0) {
      session.fileLedger = undefined
    }
  }
  session.updatedAt = Date.now()
  persist(session.projectRoot)
  refreshModificationLogForSession(session)
  return true
}

/**
 * 辅助 AI 的扫描摘要要并进当前用户消息的 context 后再发给主模型。
 * 必须同时写回会话：下一轮重建历史时要逐字还原，否则前缀缓存从这条消息开始失效。
 */
export function appendContextToLastUser(sessionId: string, extra: string): void {
  const session = getSession(sessionId)
  if (!session) {
    return
  }
  for (let index = session.messages.length - 1; index >= 0; index--) {
    const message = session.messages[index]
    if (message.role !== 'user') {
      continue
    }
    const existing = message.context?.trim()
    message.context = existing ? `${existing}\n\n${extra}` : extra
    persist(session.projectRoot)
    return
  }
}

export function updateFileChangeStatus(
  id: string,
  status: StoredFileChangeStatus,
  error?: string
): void {
  init()
  const changedRoots = new Set<string>()
  for (const [key, sessions] of caches) {
    for (const session of sessions) {
      for (const message of session.messages) {
        for (const change of message.fileChanges ?? []) {
          if (change.id === id) {
            change.status = status
            change.error = status === 'failed' ? error : undefined
            changedRoots.add(key)
          }
        }
      }
    }
  }
  for (const key of changedRoots) {
    persist(rootFromKey(key))
  }
}

/** 找到某个文件修改所属的会话与该轮用户问题，用于补充修改的版本说明。 */
export function findSessionByFileChangeId(
  id: string
): { sessionId: string; question: string } | null {
  init()
  for (const sessions of caches.values()) {
    for (const session of sessions) {
      for (let index = 0; index < session.messages.length; index++) {
        const message = session.messages[index]
        if (!message.fileChanges?.some((change) => change.id === id)) {
          continue
        }
        const question =
          [...session.messages.slice(0, index)]
            .reverse()
            .find((item) => item.role === 'user')?.content ?? session.title
        return { sessionId: session.id, question }
      }
    }
  }
  return null
}

export function setFileChangeVersion(id: string, versionId: string): void {
  init()
  const changedRoots = new Set<string>()
  for (const [key, sessions] of caches) {
    for (const session of sessions) {
      for (const message of session.messages) {
        for (const change of message.fileChanges ?? []) {
          if (change.id === id && change.versionId !== versionId) {
            change.versionId = versionId
            changedRoots.add(key)
          }
        }
      }
    }
  }
  for (const key of changedRoots) {
    persist(rootFromKey(key))
  }
}

export function removeSession(id: string): void {
  init()
  const key = sessionIndex.get(id)
  if (!key) {
    return
  }
  const sessions = caches.get(key)
  const index = sessions?.findIndex((session) => session.id === id) ?? -1
  if (sessions && index >= 0) {
    sessions.splice(index, 1)
    persist(rootFromKey(key))
  }
  sessionIndex.delete(id)
}

/**
 * 压缩会话本体：写回磁盘后由调用方广播变更，让界面上的工具卡片与费用明细同步消失。
 * 幂等：没有可压缩载荷时不写盘、不留记录。
 * 返回这次留下的压缩记录，调用方据此在聊天流里提示用户「为什么压、压掉多少」。
 */
export function compactSessionById(
  id: string,
  reason: Parameters<typeof compressSession>[1],
  detail: string
): CompressionRecord | null {
  const session = getSession(id)
  if (!session || (!hasCompressiblePayload(session) && reason !== 'system-prompt')) {
    return null
  }
  const result: CompressResult = compressSession(session, reason, detail)
  const list = cacheFor(session.projectRoot)
  const index = list.findIndex((item) => item.id === id)
  if (index >= 0) {
    list[index] = result.session
    persist(session.projectRoot)
  }
  const label = COMPACT_REASON_LABELS[reason] ?? reason
  debugLog.info(
    `[压缩] ${id} ${label}（${result.record.before} → ${result.record.after} 条）${detail ? `：${detail}` : ''}`
  )
  return result.record
}

/** 归档：先落修改日志，再从缓冲列表移除。日志写入失败则不删缓冲，避免丢证据。 */
export function archiveSessionById(
  id: string,
  archivedBy: 'manual' | 'auto-expired'
): string | null {
  const session = getSession(id)
  if (!session) {
    return null
  }
  const entries = buildModificationLogs(session, archivedBy)
  for (const entry of entries) {
    appendModificationLog(entry)
  }
  removeSession(id)
  return entries[0]?.id ?? null
}

/** 每次改完文件后自动归档本次「连锁问答」：只追加日志，不删除缓冲。 */
export function autoArchiveLatestWriteQa(id: string): string | null {
  const session = getSession(id)
  if (!session) {
    return null
  }
  return archiveLatestWriteQa(session)?.id ?? null
}

/** 跨项目扫描：后台自动归档用，listSessions 只能看单个项目。 */
export function listAllSessions(): Session[] {
  init()
  return [...caches.values()].flat().sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 项目数据被删除后，把该项目的会话从内存缓存里摘掉。
 * 不摘的话界面会继续列出已经不存在的缓冲，点开又读不到。
 */
export function forgetProjectSessions(root: string): void {
  init()
  const key = projectKey(root)
  caches.delete(key)
  for (const [id, owner] of sessionIndex) {
    if (owner === key) {
      sessionIndex.delete(id)
    }
  }
}
