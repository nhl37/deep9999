import {
  AUXILIARY_DISABLED_ID,
  AUXILIARY_FUNCTIONS,
  AUXILIARY_MODEL_PREFIX,
  MAIN_AI_BINDING_ID,
  DEFAULT_BROWSER_MAX_OUTPUT_KB,
  DEFAULT_BROWSER_TIMEOUT_SEC,
  DEFAULT_PEAK_PRICING,
  DEFAULT_PROJECT_INFO_FILTERS,
  DEFAULT_TEMPERATURE,
  DEFAULT_TOP_P,
  DEFAULT_CREATIVE_TEMPERATURE,
  DEFAULT_CREATIVE_TOP_P,
  MAX_TEMPERATURE,
  MIN_TEMPERATURE,
  MAX_TOP_P,
  MIN_TOP_P,
  MAX_BROWSER_MAX_OUTPUT_KB,
  MAX_BROWSER_TIMEOUT_SEC,
  MIN_BROWSER_MAX_OUTPUT_KB,
  MIN_BROWSER_TIMEOUT_SEC,
  MAX_COST_ALERT_YUAN,
  MIN_COST_ALERT_YUAN,
  MAX_BALANCE_ALERT_YUAN,
  MIN_BALANCE_ALERT_YUAN,
  MAX_PEAK_MULTIPLIER,
  MAX_PEAK_WINDOWS,
  MIN_PEAK_MULTIPLIER,
  BUILTIN_ROLE_IDS,
  defaultRoles,
  defaultSettings,
  isSupportedOllamaModel,
  MAX_MAX_FILE_READ_KB,
  MAX_OUTLINE_DRILL_MIN_LINES,
  MAX_SHELL_MAX_OUTPUT_KB,
  MAX_SHELL_TIMEOUT_SEC,
  MAX_TOOL_ROUNDS,
  MIN_MAX_FILE_READ_KB,
  MIN_BUFFER_MAX_FILE_KB,
  MAX_BUFFER_MAX_FILE_KB,
  MIN_OUTLINE_DRILL_MIN_LINES,
  MIN_SHELL_MAX_OUTPUT_KB,
  MIN_SHELL_TIMEOUT_SEC,
  MIN_TOOL_ROUNDS
} from '@shared/defaults'
import { isKnownProvider, providerSpec } from '@shared/providers'
import { effectiveMainProfile } from '@shared/model-config'
import { projectService } from '@core/project'
import type {
  AppLanguage,
  AppSettings,
  AuxiliaryFunction,
  BrowserSettings,
  CustomToolDef,
  CustomToolMethod,
  CustomToolParam,
  FunctionModelBindings,
  ModelLimitRecord,
  ModelPricing,
  ModelProfile,
  ModelRole,
  OutputFormatSettings,
  PeakPricing,
  ProjectAssociation,
  ProjectInfoFilters,
  ReasoningEffort,
  RequirementItem,
  RoleDef,
  SkillRuntime,
  SkillToolGrant,
  UiPluginRole
} from '@shared/types'
import { readJson, userDataPath, writeJson } from '@core/store'
import { debugLog } from '@core/debug-log'
import { pluginRoleCatalog } from './ui-plugins'

let cached: AppSettings | null = null

/**
 * 把「功能 → 实际绑定到的模型」打一行日志。
 * 排查「设置里看着没绑上」时这是唯一能对齐磁盘配置与运行时内存的线索：
 * 绑定 id 在 profiles 里找不到会显示成 失效:xxx，而不是被界面静默画成主 AI。
 */
export function describeBindings(settings: AppSettings): string {
  const label = (id: string): string => {
    if (id === AUXILIARY_DISABLED_ID) {
      return '关闭'
    }
    if (id === MAIN_AI_BINDING_ID) {
      return '主 AI'
    }
    const profileId = id.startsWith(AUXILIARY_MODEL_PREFIX)
      ? id.slice(AUXILIARY_MODEL_PREFIX.length)
      : id
    const profile = settings.profiles.find((item) => item.id === profileId)
    return profile ? `${profile.model || profile.name || '(未命名)'}(${profile.provider})` : `失效:${profileId}`
  }
  return ([
    'projectAnalyzer',
    'projectNotes',
    'codeLocating',
    'subAgent'
  ] as AuxiliaryFunction[])
    .map((fn) => `${fn}=${label(settings.functionModels[fn])}`)
    .join(' · ')
}

function settingsFile(): string {
  return userDataPath('settings.json')
}

/** 一眼能看出「高峰规则到底生没生效」，排查账单对不上时先看这一行。 */
function describePeakPricing(rule: PeakPricing): string {
  if (!rule.enabled) {
    return '关闭'
  }
  const days = rule.weekdays.length ? rule.weekdays.join(',') : '无'
  const windows = rule.windows.map((item) => `${item.start}-${item.end}`).join('/')
  return `开启 · ×${rule.multiplier} · 周${days} · ${windows}`
}

/** 每个模型的计价规则各自生效，日志也按模型逐个列出，只列开启的。 */
function describeProfilePeaks(settings: AppSettings): string {
  const enabled = settings.profiles
    .filter((profile) => profile.peakPricing.enabled)
    .map(
      (profile) =>
        `${profile.model || profile.name || '(未命名)'}=${describePeakPricing(profile.peakPricing)}`
    )
  return enabled.length ? enabled.join(' · ') : '全部关闭'
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) {
    return fallback
  }
  return Math.min(max, Math.max(min, number))
}

type StoredProfile = Partial<ModelProfile> & { kind?: unknown; baseUrl?: unknown }

type StoredSettings = Omit<Partial<AppSettings>, 'profiles' | 'functionModels'> & {
  profiles?: StoredProfile[]
  functionModels?: Partial<Record<AuxiliaryFunction, unknown>>
  functionEffort?: Partial<Record<AuxiliaryFunction, unknown>>
  /** 老版本设置文件里的全局计价规则；迁移进各模型后不再写回。 */
  peakPricing?: Partial<PeakPricing> | null
  flashProfileId?: unknown
  tokenOptimization?: {
    flashBuffer?: unknown
    flashProjectNotes?: unknown
  }
}

function normalizePricing(
  raw?: Partial<ModelPricing> | null,
  fallback: ModelPricing = defaultSettings().profiles[0].pricing
): ModelPricing {
  return {
    inputPricePerMillion: clampNumber(
      raw?.inputPricePerMillion,
      fallback.inputPricePerMillion,
      0,
      1_000_000
    ),
    cachedInputPricePerMillion: clampNumber(
      raw?.cachedInputPricePerMillion,
      fallback.cachedInputPricePerMillion,
      0,
      1_000_000
    ),
    outputPricePerMillion: clampNumber(
      raw?.outputPricePerMillion,
      fallback.outputPricePerMillion,
      0,
      1_000_000
    )
  }
}

/** "8:00" → "08:00"；不合法返回空串（由调用方丢弃该时段）。 */
function normalizeClock(text: unknown): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (!match) {
    return ''
  }
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) {
    return ''
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/**
 * 高峰计价归一化。星期和时段都是「用户手填的结构」，脏数据只能丢不能猜：
 * 起止时间任一不合法就整段丢弃，全丢光了就退回默认两段，避免勾了开关却永不生效。
 */
function normalizePeakPricing(raw?: Partial<PeakPricing> | null): PeakPricing {
  const fallback = DEFAULT_PEAK_PRICING
  const weekdays = Array.isArray(raw?.weekdays)
    ? Array.from(
        new Set(
          raw.weekdays.filter(
            (day): day is number => Number.isInteger(day) && day >= 0 && day <= 6
          )
        )
      ).sort((left, right) => left - right)
    : [...fallback.weekdays]
  const windows: Array<{ start: string; end: string }> = []
  for (const item of Array.isArray(raw?.windows) ? raw.windows : []) {
    const start = normalizeClock(item?.start)
    const end = normalizeClock(item?.end)
    if (start && end) {
      windows.push({ start, end })
    }
    if (windows.length >= MAX_PEAK_WINDOWS) {
      break
    }
  }
  return {
    enabled: raw?.enabled === true,
    weekdays,
    windows: windows.length ? windows : fallback.windows.map((window) => ({ ...window })),
    multiplier: Number(
      clampNumber(
        raw?.multiplier,
        fallback.multiplier,
        MIN_PEAK_MULTIPLIER,
        MAX_PEAK_MULTIPLIER
      ).toFixed(2)
    )
  }
}

function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  return value === 'disabled' || value === 'low' || value === 'medium' || value === 'high'
    ? value
    : 'low'
}

/** 主 AI 思考强度：默认高，老设置里没有这一项时也给高。 */
function normalizeMainEffort(value: unknown): ReasoningEffort {
  return value === 'disabled' || value === 'low' || value === 'medium' || value === 'high'
    ? value
    : 'high'
}

/** 功能 → 思考强度覆盖：只保留已知功能与合法档位，其余丢弃。 */
function normalizeFunctionEffort(
  raw?: unknown
): Partial<Record<AuxiliaryFunction, ReasoningEffort>> {
  const result: Partial<Record<AuxiliaryFunction, ReasoningEffort>> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  const known = new Set<string>(AUXILIARY_FUNCTIONS.map((item) => item.id))
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(key)) {
      continue
    }
    if (value === 'disabled' || value === 'low' || value === 'medium' || value === 'high') {
      result[key as AuxiliaryFunction] = value
    }
  }
  return result
}

/** 旧版 DeepSeek 内置值：高峰价 2/0.04/8 + 工作日 8–12、14–18 的模板规则。 */
const LEGACY_DEEPSEEK_PRICING: ModelPricing = {
  inputPricePerMillion: 2,
  cachedInputPricePerMillion: 0.04,
  outputPricePerMillion: 8
}
const LEGACY_PEAK_WINDOWS = [
  { start: '08:00', end: '12:00' },
  { start: '14:00', end: '18:00' }
]

/**
 * 新内置价改为闲时价 1/0.02/4，高峰由默认开启的工作日 9–12、14–18 ×2 规则补上。
 * 只升级「逐字等于旧内置值」的 DeepSeek 配置；用户改过任何一个字段就原样保留。
 */
function upgradeDeepseekDefaults(profile: ModelProfile): ModelProfile {
  if (profile.provider !== 'deepseek') {
    return profile
  }
  const untouchedPricing =
    profile.pricing.inputPricePerMillion === LEGACY_DEEPSEEK_PRICING.inputPricePerMillion &&
    profile.pricing.cachedInputPricePerMillion ===
      LEGACY_DEEPSEEK_PRICING.cachedInputPricePerMillion &&
    profile.pricing.outputPricePerMillion === LEGACY_DEEPSEEK_PRICING.outputPricePerMillion
  const rule = profile.peakPricing
  const untouchedRule =
    rule.multiplier === 2 &&
    rule.weekdays.length === 5 &&
    rule.weekdays.every((day) => day >= 1 && day <= 5) &&
    rule.windows.length === LEGACY_PEAK_WINDOWS.length &&
    rule.windows.every(
      (window, index) =>
        window.start === LEGACY_PEAK_WINDOWS[index].start &&
        window.end === LEGACY_PEAK_WINDOWS[index].end
    )
  if (!untouchedPricing && !untouchedRule) {
    return profile
  }
  return {
    ...profile,
    pricing: untouchedPricing
      ? { inputPricePerMillion: 1, cachedInputPricePerMillion: 0.02, outputPricePerMillion: 4 }
      : profile.pricing,
    peakPricing: untouchedRule
      ? {
          ...rule,
          // 旧规则默认关闭；整条都没动过时按新默认开启。
          enabled: untouchedPricing ? true : rule.enabled,
          windows: DEFAULT_PEAK_PRICING.windows.map((window) => ({ ...window }))
        }
      : rule
  }
}

function normalizeProfile(
  raw: StoredProfile | undefined,
  role: ModelRole,
  fallbackPeakPricing?: PeakPricing
): ModelProfile {
  const fallback = defaultSettings().profiles.find((profile) => profile.role === role)!
  const provider = isKnownProvider(raw?.provider) ? raw.provider : fallback.provider
  const spec = providerSpec(provider)
  const storedBaseUrl = typeof raw?.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  // 老设置里可能存过 baseUrl 但 provider 是 deepseek：保留自定义地址，避免升级后悄悄改回官方。
  const baseUrl = storedBaseUrl || (provider === 'deepseek' ? fallback.baseUrl : spec.baseUrl)
  const pricing =
    provider === 'ollama'
      ? { inputPricePerMillion: 0, cachedInputPricePerMillion: 0, outputPricePerMillion: 0 }
      : normalizePricing(raw?.pricing, spec.pricing)
  return upgradeDeepseekDefaults({
    ...fallback,
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : fallback.id,
    role,
    provider,
    baseUrl,
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : fallback.name,
    model: typeof raw?.model === 'string' ? raw.model.trim() : fallback.model,
    apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey : '',
    // 输出上限按 DeepSeek-V4 的 384K 给足（128K 是 V2 时代的数字，已过时）；
    // 默认值仍是 16K/8K，因为输出比输入贵得多，不是越大越好。
    maxTokens: Math.round(clampNumber(raw?.maxTokens, fallback.maxTokens, 256, 384000)),
    // 采样参数只管主 AI；严谨档是老设置里原有的那一组，发散档老设置没有时回落到 0.7 / 0.85。
    temperature: clampNumber(
      raw?.temperature,
      fallback.temperature ?? DEFAULT_TEMPERATURE,
      MIN_TEMPERATURE,
      MAX_TEMPERATURE
    ),
    topP: clampNumber(raw?.topP, fallback.topP ?? DEFAULT_TOP_P, MIN_TOP_P, MAX_TOP_P),
    creativeTemperature: clampNumber(
      raw?.creativeTemperature,
      fallback.creativeTemperature ?? DEFAULT_CREATIVE_TEMPERATURE,
      MIN_TEMPERATURE,
      MAX_TEMPERATURE
    ),
    creativeTopP: clampNumber(
      raw?.creativeTopP,
      fallback.creativeTopP ?? DEFAULT_CREATIVE_TOP_P,
      MIN_TOP_P,
      MAX_TOP_P
    ),
    reasoningEffort: normalizeReasoningEffort(raw?.reasoningEffort ?? fallback.reasoningEffort),
    pricing,
    // 老设置里的计价规则是全局一份：迁移时作为每个模型的初始规则，
    // 之后各模型独立保存、独立生效。
    peakPricing: normalizePeakPricing(
      (raw?.peakPricing as Partial<PeakPricing> | undefined) ??
        fallbackPeakPricing ??
        fallback.peakPricing
    )
  })
}

function storedDeepseekProfile(raw?: StoredProfile[]): StoredProfile | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  return raw.find(
    (profile) =>
      profile?.kind === 'deepseek' ||
      String(profile?.id ?? '').startsWith('deepseek') ||
      String(profile?.baseUrl ?? '').includes('api.deepseek.com')
  )
}

function uniqueProfileId(base: string, usedIds: Set<string>): string {
  if (!usedIds.has(base)) {
    usedIds.add(base)
    return base
  }
  let suffix = 2
  while (usedIds.has(`${base}-${suffix}`)) {
    suffix += 1
  }
  const id = `${base}-${suffix}`
  usedIds.add(id)
  return id
}

function normalizeProjectInfo(raw?: Partial<ProjectInfoFilters> | null): ProjectInfoFilters {
  return {
    ignorePaths:
      typeof raw?.ignorePaths === 'string' ? raw.ignorePaths : DEFAULT_PROJECT_INFO_FILTERS.ignorePaths,
    ignoreFiles:
      typeof raw?.ignoreFiles === 'string' ? raw.ignoreFiles : DEFAULT_PROJECT_INFO_FILTERS.ignoreFiles,
    includeExtensions:
      typeof raw?.includeExtensions === 'string'
        ? raw.includeExtensions
        : DEFAULT_PROJECT_INFO_FILTERS.includeExtensions
  }
}

/** 归一化「项目 → 上次缓冲」映射：过滤掉脏数据，保留显式空白（空字符串）语义。 */
function normalizeLastSessions(raw?: Record<string, unknown> | null): Record<string, string> {
  const result: Record<string, string> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      continue
    }
    const root = key.trim()
    if (!root) {
      continue
    }
    result[root] = value.trim()
  }
  return result
}

/** 归一化「项目 → 需求列表」映射：丢掉结构不完整的条目，空列表不留键。 */
function normalizeRequirementsByProject(
  raw?: Record<string, unknown> | null
): Record<string, RequirementItem[]> {
  const result: Record<string, RequirementItem[]> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) {
      continue
    }
    // 键就是项目根目录原值；未打开项目时为空字符串，不能当脏数据丢掉。
    const items: RequirementItem[] = []
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') {
        continue
      }
      const row = entry as Partial<RequirementItem>
      const text = typeof row.text === 'string' ? row.text.trim() : ''
      if (!text) {
        continue
      }
      items.push({
        id: typeof row.id === 'string' && row.id ? row.id : `${Date.now()}-${items.length}`,
        text,
        createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0
      })
    }
    if (items.length > 0) {
      result[key] = items
    }
  }
  return result
}

/** 归一化项目关联：只保留结构完整的条目，非法项静默丢弃。 */
function normalizeProjectAssociations(
  raw?: Record<string, unknown> | null
): Record<string, ProjectAssociation[]> {
  const result: Record<string, ProjectAssociation[]> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    const root = key.trim()
    if (!root || !Array.isArray(value)) {
      continue
    }
    const items: ProjectAssociation[] = []
    for (const item of value) {
      if (!item || typeof item !== 'object') {
        continue
      }
      const entry = item as Record<string, unknown>
      if (typeof entry.root !== 'string' || typeof entry.name !== 'string') {
        continue
      }
      items.push({
        root: entry.root,
        name: entry.name,
        writable: entry.writable === true
      })
    }
    if (items.length) {
      result[root] = items
    }
  }
  return result
}

/** 归一化写权限目录：相对路径原样保留（用于当前项目），绝对路径用于跨项目写入。 */
function normalizeWriteAllowPaths(
  raw?: Record<string, unknown> | null
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    const root = key.trim()
    if (!root || !Array.isArray(value)) {
      continue
    }
    const paths = Array.from(
      new Set(
        value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    )
    if (paths.length) {
      result[root] = paths
    }
  }
  return result
}

/** 归一化技能工具白名单：只保留字符串数组，空值丢弃。 */
function normalizeSkillTools(raw?: Record<string, unknown> | null): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    const id = key.trim()
    if (!id || !Array.isArray(value)) {
      continue
    }
    const tools = Array.from(
      new Set(
        value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    )
    if (tools.length) {
      result[id] = tools
    }
  }
  return result
}

/** 归一化技能运行方式：只接受 main / delegated。 */
function normalizeSkillRuntime(raw?: Record<string, unknown> | null): Record<string, SkillRuntime> {
  const result: Record<string, SkillRuntime> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    const id = key.trim()
    if (id && (value === 'main' || value === 'delegated')) {
      result[id] = value
    }
  }
  return result
}

/** 归一化 main 模式下技能主接口的额外暴露开关；只保留 true。 */
function normalizeSkillEntryVisible(raw?: Record<string, unknown> | null): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [key, value] of Object.entries(raw)) {
    const id = key.trim()
    if (id && value === true) {
      result[id] = true
    }
  }
  return result
}

/** 归一化技能自带写工具的项目级授权。 */
function normalizeSkillToolGrants(
  raw?: Record<string, unknown> | null
): Record<string, Record<string, SkillToolGrant>> {
  const result: Record<string, Record<string, SkillToolGrant>> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [rootKey, grants] of Object.entries(raw)) {
    const root = rootKey.trim()
    if (!root || !grants || typeof grants !== 'object' || Array.isArray(grants)) {
      continue
    }
    const perTool: Record<string, SkillToolGrant> = {}
    for (const [name, value] of Object.entries(grants as Record<string, unknown>)) {
      if (!name.trim() || !value || typeof value !== 'object' || Array.isArray(value)) {
        continue
      }
      const record = value as Record<string, unknown>
      const paths = Array.isArray(record.paths)
        ? Array.from(
            new Set(
              record.paths
                .filter((item): item is string => typeof item === 'string')
                .map((item) => item.trim().replace(/\\/g, '/'))
            )
          )
        : []
      if (!paths.length) {
        continue
      }
      perTool[name] = {
        paths,
        approvedAt:
          typeof record.approvedAt === 'number' && Number.isFinite(record.approvedAt)
            ? record.approvedAt
            : Date.now()
      }
    }
    if (Object.keys(perTool).length) {
      result[root] = perTool
    }
  }
  return result
}

/**
 * 撞墙学到的模型窗口。键是模型名，值必须是有意义的正整数，
 * 读不出或明显不合理的记录直接丢掉，避免脏数据把判断带偏。
 */
function normalizeModelLimits(raw?: unknown): Record<string, ModelLimitRecord> {
  const result: Record<string, ModelLimitRecord> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }
  for (const [model, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!model.trim() || !value || typeof value !== 'object' || Array.isArray(value)) {
      continue
    }
    const record = value as Record<string, unknown>
    const window = Number(record.contextWindow)
    if (!Number.isFinite(window) || window < 1000) {
      continue
    }
    result[model] = {
      contextWindow: Math.round(window),
      learnedAt:
        typeof record.learnedAt === 'string' && record.learnedAt.trim()
          ? record.learnedAt
          : new Date().toISOString()
    }
  }
  return result
}

function normalizeBrowserSettings(raw?: unknown): BrowserSettings {
  const fallback = defaultSettings().browser
  const value = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
  const allowedOriginsByProject: Record<string, string[]> = {}
  const storedOrigins = value.allowedOriginsByProject
  if (storedOrigins && typeof storedOrigins === 'object' && !Array.isArray(storedOrigins)) {
    for (const [projectRoot, origins] of Object.entries(storedOrigins as Record<string, unknown>)) {
      if (!Array.isArray(origins)) {
        continue
      }
      const normalized: string[] = []
      for (const item of origins) {
        if (typeof item !== 'string') {
          continue
        }
        try {
          const url = new URL(item)
          if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
            normalized.push(url.origin)
          }
        } catch {
          // 丢弃非法 origin。
        }
      }
      if (normalized.length) {
        allowedOriginsByProject[projectRoot] = Array.from(new Set(normalized))
      }
    }
  }
  return {
    // 没存过这个字段时跟随默认（现在默认开启）；用户显式关掉则保持关闭。
    enabled: typeof value.enabled === 'boolean' ? value.enabled : fallback.enabled,
    timeoutSec: Math.round(
      clampNumber(value.timeoutSec, fallback.timeoutSec, MIN_BROWSER_TIMEOUT_SEC, MAX_BROWSER_TIMEOUT_SEC)
    ),
    maxOutputKB: Math.round(
      clampNumber(value.maxOutputKB, fallback.maxOutputKB, MIN_BROWSER_MAX_OUTPUT_KB, MAX_BROWSER_MAX_OUTPUT_KB)
    ),
    allowedOriginsByProject
  }
}

/** 输出小节勾选：老设置没有此字段时退回默认（成功结果恒含、只写遗留点）。 */
function normalizeOutputFormat(raw?: unknown): OutputFormatSettings {
  const fallback = defaultSettings().outputFormat
  const value = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
  return {
    changes: typeof value.changes === 'boolean' ? value.changes : fallback.changes,
    followUps: typeof value.followUps === 'boolean' ? value.followUps : fallback.followUps,
    notes: typeof value.notes === 'boolean' ? value.notes : fallback.notes
  }
}

/**
 * 角色归一化：
 * - 内置角色只保留普通回答（general），可改名/提示词/工具，但不可删除；
 * - 编程高手、运维工程师改由系统默认插件提供，老设置里残留的同名内置角色直接丢弃；
 * - 自定义角色只保留合法字段，工具名去重去空；
 * - 插件角色记录来源，定义以插件清单为准（见 applyPluginRoles）。
 */
function normalizeRoles(raw: unknown, language: AppLanguage): RoleDef[] {
  const base = defaultRoles(language)
  // 另一种语言的内置默认值：用来判断用户是否改过名称/说明。
  const alternateBase = defaultRoles(language === 'en' ? 'zh' : 'en')
  if (!Array.isArray(raw)) {
    return base
  }
  const builtinIds = new Set<string>(BUILTIN_ROLE_IDS)
  const seen = new Set<string>()
  const roles: RoleDef[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const row = item as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (!id || seen.has(id)) {
      continue
    }
    // 老版本把 coder/ops 当内置角色写进设置；它们现在由插件提供，残留条目必须丢弃。
    if (id === 'coder' || id === 'ops') {
      continue
    }
    seen.add(id)
    const builtin = builtinIds.has(id)
    const fallback = builtin ? base.find((role) => role.id === id) : undefined
    const alternate = builtin ? alternateBase.find((role) => role.id === id) : undefined
    /**
     * 内置角色的名称/说明按界面语言各有一份默认文案。存量设置里存的是另一种语言的
     * 默认值，直接沿用会让英文界面显示中文；只有仍等于任一语言默认值时才替换，
     * 用户自己改过的文案保持不动。
     */
    const localized = (
      value: string,
      field: 'name' | 'description',
      fallbackText: string
    ): string => {
      if (!value) {
        return fallbackText
      }
      return alternate?.[field] === value ? fallback?.[field] ?? value : value
    }
    const name = localized(
      typeof row.name === 'string' ? row.name.trim() : '',
      'name',
      fallback?.name ?? id
    )
    const description = localized(
      typeof row.description === 'string' ? row.description.trim() : '',
      'description',
      fallback?.description ?? ''
    )
    const storedPrompt = (lang: AppLanguage, fallbackText: string): string => {
      const map = row.prompts
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        const value = (map as Record<string, unknown>)[lang]
        if (typeof value === 'string') {
          return value
        }
      }
      return typeof row.systemPrompt === 'string' ? row.systemPrompt : fallbackText
    }
    const prompts: Record<AppLanguage, string> = {
      zh: storedPrompt('zh', fallback?.prompts.zh ?? ''),
      en: storedPrompt('en', fallback?.prompts.en ?? '')
    }
    // 老版本把中文提示词同时写进了 en；内置角色的英文版有内置译文，直接纠正。
    if (builtin && fallback?.prompts.en && prompts.en === prompts.zh) {
      prompts.en = fallback.prompts.en
    }
    const tools = Array.isArray(row.tools)
      ? Array.from(
          new Set(
            row.tools
              .filter((tool): tool is string => typeof tool === 'string')
              .map((tool) => tool.trim())
              .filter(Boolean)
          )
        )
      : [...(fallback?.tools ?? [])]
    const pluginId =
      typeof row.pluginId === 'string' && row.pluginId.trim() ? row.pluginId.trim() : undefined
    roles.push({
      id,
      name,
      description,
      prompts,
      tools,
      builtin,
      enabled: pluginId ? row.enabled === true : row.enabled !== false,
      ...(pluginId ? { pluginId } : {}),
      ...(pluginId && row.editable === true ? { editable: true } : {})
    })
  }
  /** 内置角色不能被删除：缺失时补回；自定义与插件角色排在后面。 */
  const byId = new Map(roles.map((role) => [role.id, role]))
  return [
    ...base.map((role) => byId.get(role.id) ?? role),
    ...roles.filter((role) => !role.builtin)
  ]
}

/** 插件角色统一使用 `plugin:<插件 id>:<角色 id>` 作为 id，避免和内置/自定义角色撞车。 */
function pluginRoleId(pluginId: string, roleId: string): string {
  return `plugin:${pluginId}:${roleId}`
}

function pluginRoleDef(pluginId: string, role: UiPluginRole, enabled: boolean): RoleDef {
  const prompts = { zh: role.prompt, en: role.promptEn ?? role.prompt }
  return {
    id: pluginRoleId(pluginId, role.id),
    name: role.name,
    description: role.description ?? '',
    prompts,
    tools: [...role.tools],
    builtin: false,
    enabled,
    pluginId,
    ...(role.editable ? { editable: true } : {})
  }
}

/**
 * 插件角色跟随插件存在：
 * - 启用的插件声明的角色自动出现在「角色」里，默认不勾选，需要用户自己启用；
 * - 插件停用或卸载后，对应角色立即移除；
 * - 不可编辑的角色每次都以插件清单为准，只保留用户勾选的启用状态。
 */
function applyPluginRoles(settings: AppSettings): AppSettings {
  let provided: Array<{ pluginId: string; role: UiPluginRole; system?: boolean }> = []
  try {
    // 清单声明的角色 + 插件设置页动态添加的角色，都只为已启用插件提供。
    provided = pluginRoleCatalog()
  } catch (error) {
    debugLog.info(
      `[设置] 读取插件角色失败：${error instanceof Error ? error.message : String(error)}`
    )
    return settings
  }
  const source = new Map(provided.map((item) => [pluginRoleId(item.pluginId, item.role.id), item]))
  const kept = settings.roles
    .filter((role) => !role.pluginId || source.has(role.id))
    .map((role) => {
      if (!role.pluginId) {
        return role
      }
      const item = source.get(role.id)!
      // 插件允许自定义的角色保留用户改动，其余以清单为准。
      return role.editable ? role : pluginRoleDef(item.pluginId, item.role, role.enabled)
    })
  const existing = new Set(kept.map((role) => role.id))
  const added = [...source.entries()]
    .filter(([id]) => !existing.has(id))
    .map(([, item]) => pluginRoleDef(item.pluginId, item.role, item.system === true))
  // 系统插件的角色默认勾选（编程/运维开箱即用）；其它插件角色仍由用户手动勾选。
  return { ...settings, roles: [...kept, ...added] }
}

/** 插件安装/启停/卸载后刷新角色，并把结果落盘、回推给界面。 */
export function refreshPluginRoles(): AppSettings {
  const next = applyPluginRoles(getSettings())
  cached = next
  writeJson(settingsFile(), next)
  return next
}

/** 归一化自定义工具：名称/URL/方法非法或重名的条目直接丢弃，避免脏配置进运行时。 */
function normalizeCustomTools(raw?: unknown): CustomToolDef[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const methods = new Set<CustomToolMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
  const seen = new Set<string>()
  const tools: CustomToolDef[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const row = item as Record<string, unknown>
    const name = typeof row['name'] === 'string' ? row['name'].trim() : ''
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) || seen.has(name.toLowerCase())) {
      continue
    }
    const kind = row['kind'] === 'code' ? 'code' : 'http'
    const url = typeof row['url'] === 'string' ? row['url'].trim() : ''
    if (kind === 'http') {
      // 占位符不是合法 URL 字符，先替换再校验协议。
      try {
        const parsed = new URL(url.replace(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g, 'x'))
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          continue
        }
      } catch {
        continue
      }
      if (url.length > 2048) {
        continue
      }
    }
    const code = typeof row['code'] === 'string' ? row['code'] : ''
    if (kind === 'code' && (!code.trim() || code.length > 100 * 1024)) {
      continue
    }
    seen.add(name.toLowerCase())
    const method = methods.has(row['method'] as CustomToolMethod)
      ? (row['method'] as CustomToolMethod)
      : 'GET'
    const description =
      typeof row['description'] === 'string' ? row['description'].trim().slice(0, 500) : ''
    const headers: Record<string, string> = {}
    if (row['headers'] && typeof row['headers'] === 'object' && !Array.isArray(row['headers'])) {
      for (const [key, value] of Object.entries(row['headers'] as Record<string, unknown>)) {
        if (Object.keys(headers).length >= 20) {
          break
        }
        if (/^[A-Za-z0-9-]{1,64}$/.test(key) && typeof value === 'string' && value.length <= 1024) {
          headers[key] = value
        }
      }
    }
    const body = typeof row['body'] === 'string' && row['body'].length <= 65536 ? row['body'] : ''
    const parameters: CustomToolParam[] = []
    if (Array.isArray(row['parameters'])) {
      for (const entry of row['parameters']) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          continue
        }
        const param = entry as Record<string, unknown>
        const paramName = typeof param['name'] === 'string' ? param['name'].trim() : ''
        if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(paramName)) {
          continue
        }
        const type =
          param['type'] === 'number' || param['type'] === 'boolean' ? param['type'] : 'string'
        parameters.push({
          name: paramName,
          type,
          description:
            typeof param['description'] === 'string' ? param['description'].trim().slice(0, 200) : '',
          required: param['required'] !== false
        })
      }
    }
    const timeoutSec = Math.round(
      clampNumber(row['timeoutSec'], 15, 1, 60)
    )
    tools.push({
      id:
        typeof row['id'] === 'string' && row['id'].trim()
          ? row['id'].trim().slice(0, 64)
          : `tool-${Date.now().toString(36)}-${tools.length}`,
      name,
      description,
      ...(kind === 'code'
        ? { kind: 'code' as const, code }
        : {
            method,
            url,
            ...(Object.keys(headers).length ? { headers } : {}),
            ...(body ? { body } : {})
          }),
      timeoutSec,
      ...(parameters.length ? { parameters } : {})
    })
  }
  return tools
}

export function normalizeSettings(
  raw: StoredSettings | null | undefined,
  fallbackLanguage: AppLanguage = 'zh'
): AppSettings {
  const fallback = defaultSettings()
  const stored = Array.isArray(raw?.profiles) ? raw.profiles : []
  const legacy = storedDeepseekProfile(stored)
  const storedMain = stored.find((profile) => profile?.role === 'pro') ?? stored[0] ?? legacy
  // 老设置是全局一份规则：作为所有模型的兜底，升级后原有高峰设置继续生效。
  const legacyPeakPricing =
    raw?.peakPricing && typeof raw.peakPricing === 'object'
      ? normalizePeakPricing(raw.peakPricing)
      : undefined
  const usedIds = new Set<string>()
  const main = normalizeProfile(storedMain, 'pro', legacyPeakPricing)
  usedIds.add(main.id)
  const storedAuxiliary = stored.filter((profile) => profile && profile !== storedMain)
  const fallbackAuxiliary = normalizeProfile(undefined, 'flash', legacyPeakPricing)
  const auxiliary = storedAuxiliary.length
    ? storedAuxiliary.map((profile) => {
        const normalized = normalizeProfile(profile, 'flash', legacyPeakPricing)
        return { ...normalized, id: uniqueProfileId(normalized.id, usedIds) }
      })
    : stored.length === 0
      ? [{ ...fallbackAuxiliary, id: uniqueProfileId(fallbackAuxiliary.id, usedIds) }]
      : []
  const profiles = [main, ...auxiliary]
  const validProfileId = (value: unknown): value is string =>
    typeof value === 'string' && profiles.some((profile) => profile.id === value)
  const auxBindingFor = (id: string): string => `${AUXILIARY_MODEL_PREFIX}${id}`
  const validBinding = (fn: AuxiliaryFunction, value: unknown, fallback: string): string => {
    if (value === MAIN_AI_BINDING_ID) {
      return MAIN_AI_BINDING_ID
    }
    if (
      value === AUXILIARY_DISABLED_ID &&
      AUXILIARY_FUNCTIONS.find((item) => item.id === fn)?.canDisable
    ) {
      return AUXILIARY_DISABLED_ID
    }
    if (typeof value === 'string' && value.startsWith(AUXILIARY_MODEL_PREFIX)) {
      const id = value.slice(AUXILIARY_MODEL_PREFIX.length)
      return validProfileId(id) ? value : fallback
    }
    // 旧配置直接存模型 id：原样保留，由运行时按 role 解释，升级后行为不变。
    return validProfileId(value) ? value : fallback
  }
  const legacyAuxiliaryId = validProfileId(raw?.flashProfileId)
    ? auxBindingFor(raw.flashProfileId)
    : (auxiliary[0] ? auxBindingFor(auxiliary[0].id) : MAIN_AI_BINDING_ID)
  const legacyBinding = (enabled: unknown): string =>
    enabled === false ? MAIN_AI_BINDING_ID : legacyAuxiliaryId
  const defaultBindings: FunctionModelBindings = {
    projectAnalyzer: legacyAuxiliaryId,
    projectNotes: legacyBinding(raw?.tokenOptimization?.flashProjectNotes),
    codeLocating: legacyAuxiliaryId,
    subAgent: legacyAuxiliaryId
  }
  const functionModels: FunctionModelBindings = {
    projectAnalyzer: validBinding(
      'projectAnalyzer',
      raw?.functionModels?.projectAnalyzer,
      defaultBindings.projectAnalyzer
    ),
    projectNotes: validBinding(
      'projectNotes',
      raw?.functionModels?.projectNotes,
      defaultBindings.projectNotes
    ),
    codeLocating: validBinding(
      'codeLocating',
      raw?.functionModels?.codeLocating,
      defaultBindings.codeLocating
    ),
    subAgent: validBinding('subAgent', raw?.functionModels?.subAgent, defaultBindings.subAgent)
  }
  // 默认「委托」；旧版「自定义」及无法识别的配置也统一回退到「委托」。
  const toolMode = raw?.toolMode === 'full' ? 'full' : 'delegated'
  // 右下角切换主模型后会写入 selectedProfileId：只要是已存在的配置就保留，
  // 否则（老设置或已删配置）回退到 role === 'pro' 的那份主模型。
  const selectedProfileId =
    typeof raw?.selectedProfileId === 'string' &&
    profiles.some((profile) => profile.id === raw.selectedProfileId)
      ? raw.selectedProfileId
      : main.id
  const language: AppLanguage =
    raw?.language === 'en' ? 'en' : raw?.language === 'zh' ? 'zh' : fallbackLanguage
  return {
    profiles,
    selectedProfileId,
    functionModels,
    functionEffort: normalizeFunctionEffort(raw?.functionEffort),
    mainEffort: normalizeMainEffort(raw?.mainEffort),
    roles: normalizeRoles(raw?.roles, language),
    outputFormat: normalizeOutputFormat(raw?.outputFormat),
    theme:
      raw?.theme === 'dark' || raw?.theme === 'light' || raw?.theme === 'system'
        ? raw.theme
        : fallback.theme,
    language,
    // 老设置没有运行模式字段：默认发布模式，不显示调试入口。
    appMode: raw?.appMode === 'debug' ? 'debug' : 'release',
    toolsEnabled: raw?.toolsEnabled === undefined ? true : Boolean(raw.toolsEnabled),
    // 老版本设置文件没有这个字段：默认要求确认，绝不因升级就默默放开写入确认。
    confirmFileWrites: raw?.confirmFileWrites === undefined ? true : Boolean(raw.confirmFileWrites),
    // 老设置没有修改方式字段：默认先确认再修改；只有明确存了 auto 才走自动。
    modifyMode: raw?.modifyMode === 'auto' ? 'auto' : 'confirm',
    /**
     * 手动指定的 git 可执行文件。没存过就没有这个字段（走自动查找），
     * 空串当没设，避免界面上清空后被当成一个无效路径。
     */
    gitPath:
      typeof raw?.gitPath === 'string' && raw.gitPath.trim()
        ? raw.gitPath.trim()
        : undefined,
    toolMode,
    skillTools: normalizeSkillTools(raw?.skillTools),
    skillRuntime: normalizeSkillRuntime(raw?.skillRuntime),
    skillEntryVisible: normalizeSkillEntryVisible(raw?.skillEntryVisible),
    skillToolGrants: normalizeSkillToolGrants(raw?.skillToolGrants),
    customTools: normalizeCustomTools(raw?.customTools),
    // 老版本设置文件没有这些字段：默认打开 shell；编辑或删除文件的命令仍需用户确认。
    shellEnabled: raw?.shellEnabled === undefined ? true : Boolean(raw.shellEnabled),
    shellTimeoutSec: Math.round(
      clampNumber(
        raw?.shellTimeoutSec,
        fallback.shellTimeoutSec,
        MIN_SHELL_TIMEOUT_SEC,
        MAX_SHELL_TIMEOUT_SEC
      )
    ),
    shellMaxOutputKB: Math.round(
      clampNumber(
        raw?.shellMaxOutputKB,
        fallback.shellMaxOutputKB,
        MIN_SHELL_MAX_OUTPUT_KB,
        MAX_SHELL_MAX_OUTPUT_KB
      )
    ),
    browser: normalizeBrowserSettings(raw?.browser),
    maxToolRounds: Math.round(
      clampNumber(raw?.maxToolRounds, fallback.maxToolRounds, MIN_TOOL_ROUNDS, MAX_TOOL_ROUNDS)
    ),
    // 金额允许两位小数：0.1 / 0.5 / 1 都是合理门槛，不能用 Math.round 取整。
    costAlertYuan: clampNumber(
      raw?.costAlertYuan,
      fallback.costAlertYuan,
      MIN_COST_ALERT_YUAN,
      MAX_COST_ALERT_YUAN
    ),
    // 余额报警同样允许两位小数；0 表示关闭。
    balanceAlertYuan: clampNumber(
      raw?.balanceAlertYuan,
      fallback.balanceAlertYuan,
      MIN_BALANCE_ALERT_YUAN,
      MAX_BALANCE_ALERT_YUAN
    ),
    maxFileReadKB: Math.round(
      clampNumber(
        raw?.maxFileReadKB,
        fallback.maxFileReadKB,
        MIN_MAX_FILE_READ_KB,
        MAX_MAX_FILE_READ_KB
      )
    ),
    bufferMaxKB: Math.round(
      clampNumber(
        raw?.bufferMaxKB,
        fallback.bufferMaxKB,
        MIN_BUFFER_MAX_FILE_KB,
        MAX_BUFFER_MAX_FILE_KB
      )
    ),
    outlineDrillMinLines: Math.round(
      clampNumber(
        raw?.outlineDrillMinLines,
        fallback.outlineDrillMinLines,
        MIN_OUTLINE_DRILL_MIN_LINES,
        MAX_OUTLINE_DRILL_MIN_LINES
      )
    ),
    modelLimits: normalizeModelLimits(raw?.modelLimits),
    verboseSse: Boolean(raw?.verboseSse),
    ollamaModel:
      typeof raw?.ollamaModel === 'string' && isSupportedOllamaModel(raw.ollamaModel.trim())
        ? raw.ollamaModel.trim()
        : fallback.ollamaModel,
    recentProject:
      typeof raw?.recentProject === 'string' && raw.recentProject.trim()
        ? raw.recentProject.trim()
        : null,
    openedProjects: Array.from(
      new Set(
        (Array.isArray(raw?.openedProjects) ? raw.openedProjects : [])
          .filter((path): path is string => typeof path === 'string' && Boolean(path.trim()))
          .map((path) => path.trim())
      )
    ),
    projectInfo: normalizeProjectInfo(raw?.projectInfo),
    projectAssociations: normalizeProjectAssociations(raw?.projectAssociations),
    writeAllowPathsByProject: normalizeWriteAllowPaths(raw?.writeAllowPathsByProject),
    lastSessions: normalizeLastSessions(raw?.lastSessions),
    requirementsByProject: normalizeRequirementsByProject(raw?.requirementsByProject)
  }
}

export function getSettings(seedLanguage?: AppLanguage): AppSettings {
  if (!cached) {
    const raw = readJson<StoredSettings | null>(settingsFile(), null)
    // 仅首次安装（还没有设置文件）时按系统语言初始化；已有设置始终以用户保存的为准。
    cached = applyPluginRoles(normalizeSettings(raw, raw ? 'zh' : seedLanguage ?? 'zh'))
    debugLog.info(`[设置] 启动读取 ${settingsFile()}`)
    debugLog.info(`[设置] 功能绑定 ${describeBindings(cached)}`)
    debugLog.info(`[设置] 高峰计价 ${describeProfilePeaks(cached)}`)
    // 忽略目录/文件是全局硬规则：所有检索工具都不进入，必须在任何工具调用前注入。
    projectService.setIgnoreFilters(
      cached.projectInfo?.ignorePaths ?? '',
      cached.projectInfo?.ignoreFiles ?? ''
    )
  }
  return cached
}

/**
 * DeepSeek 的 Key 填好后，把内置的 Flash / Pro 两份占位的模型名补上，
 * 省得用户配完 Key 还要逐个填模型。用户已填过的模型名不改。
 */
const DEEPSEEK_DEFAULT_MODEL_BY_ROLE: Record<string, string> = {
  flash: 'deepseek-flash',
  pro: 'deepseek-v4-pro'
}

function fillDeepseekModelDefaults(settings: AppSettings): AppSettings {
  const hasKey = settings.profiles.some(
    (profile) => profile.provider === 'deepseek' && profile.apiKey.trim()
  )
  if (!hasKey) {
    return settings
  }
  let changed = false
  const profiles = settings.profiles.map((profile) => {
    if (profile.provider !== 'deepseek' || profile.model.trim()) {
      return profile
    }
    const model = DEEPSEEK_DEFAULT_MODEL_BY_ROLE[profile.role]
    if (!model) {
      return profile
    }
    changed = true
    return { ...profile, model, name: profile.name.trim() || model }
  })
  return changed ? { ...settings, profiles } : settings
}

export function saveSettings(next: AppSettings): AppSettings {
  let saved = applyPluginRoles(normalizeSettings(next))
  // 主模型名留空的占位配置不能当主 AI：保存时把选中项落到实际生效的已配置模型，
  // 避免「聊天页显示 X、设置页显示未选择」。
  const selected = saved.profiles.find((profile) => profile.id === saved.selectedProfileId)
  const selectedWasPlaceholder = Boolean(selected && !selected.model.trim())
  saved = fillDeepseekModelDefaults(saved)
  // 占位项被自动补上模型后仍让 Flash 当主 AI，不因为配置了 Key 就悄悄换成更贵的 Pro。
  if (selectedWasPlaceholder) {
    const flash = saved.profiles.find(
      (profile) =>
        profile.role === 'flash' &&
        profile.provider === 'deepseek' &&
        profile.model.trim()
    )
    if (flash && flash.id !== saved.selectedProfileId) {
      saved = { ...saved, selectedProfileId: flash.id }
    }
  }
  const current = saved.profiles.find((profile) => profile.id === saved.selectedProfileId)
  if (current && !current.model.trim()) {
    const effective = effectiveMainProfile(saved)
    if (effective.id !== current.id && effective.model.trim()) {
      saved = { ...saved, selectedProfileId: effective.id }
    }
  }
  cached = saved
  writeJson(settingsFile(), cached)
  debugLog.info(`[设置] 保存后功能绑定 ${describeBindings(cached)}`)
  debugLog.info(`[设置] 高峰计价 ${describeProfilePeaks(cached)}`)
  // 改了立刻生效，不用重启。
  projectService.setIgnoreFilters(
    cached.projectInfo?.ignorePaths ?? '',
    cached.projectInfo?.ignoreFiles ?? ''
  )
  return cached
}

export function getProfile(profileId: string): ModelProfile {
  const settings = getSettings()
  return settings.profiles.find((profile) => profile.id === profileId) ?? settings.profiles[0]
}

function persistLastSessions(next: Record<string, string>): void {
  const current = getSettings()
  const same =
    Object.keys(current.lastSessions).length === Object.keys(next).length &&
    Object.entries(next).every(([key, value]) => current.lastSessions[key] === value)
  if (same) {
    return
  }
  cached = { ...current, lastSessions: next }
  writeJson(settingsFile(), cached)
}

/**
 * 记住某个项目当前停留的缓冲。
 * sessionId 传 null 表示「用户主动新建了一个空白缓冲」，下次进入该项目仍保持空白；
 * 不做记录（删除映射）则表示回退到该项目最近更新的缓冲。
 */
export function rememberActiveSession(projectRoot: string | null, sessionId: string | null): void {
  const key = projectRoot ?? ''
  persistLastSessions({ ...getSettings().lastSessions, [key]: sessionId ?? '' })
}

/** 缓冲被删除后，顺手清掉所有指向它的记录，避免下次恢复到一个不存在的缓冲。 */
export function forgetActiveSession(sessionId: string): void {
  const current = getSettings().lastSessions
  const entries = Object.entries(current).filter(([, value]) => value !== sessionId)
  if (entries.length === Object.keys(current).length) {
    return
  }
  persistLastSessions(Object.fromEntries(entries))
}
