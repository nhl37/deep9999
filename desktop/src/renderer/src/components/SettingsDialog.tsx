import { useEffect, useCallback, useMemo, useState } from 'react'
import { ChevronRight, Download, Plus, RefreshCw, Settings2, Trash2, X } from 'lucide-react'
import type {
  AppLanguage,
  AppSettings,
  AppTheme,
  FunctionModelBindings,
  ModelProfile,
  ModelProvider,
  OllamaProgress,
  OllamaStatus,
  PeakPricing,
  ReasoningEffort,
  UiPluginInfo
} from '@shared/types'
import {
  AUXILIARY_DISABLED_ID,
  AUXILIARY_FUNCTIONS,
  AUXILIARY_MODEL_PREFIX,
  MAIN_AI_BINDING_ID,
  DEFAULT_TEMPERATURE,
  DEFAULT_TOP_P,
  DEFAULT_CREATIVE_TEMPERATURE,
  DEFAULT_CREATIVE_TOP_P,
  MAX_TEMPERATURE,
  MIN_TEMPERATURE,
  MAX_TOP_P,
  MIN_TOP_P,
  defaultPeakPricingFor,
  isSupportedOllamaModel,
  MAX_MAX_FILE_READ_KB,
  MAX_SHELL_MAX_OUTPUT_KB,
  MAX_SHELL_TIMEOUT_SEC,
  MAX_TOOL_ROUNDS,
  MAX_COST_ALERT_YUAN,
  MIN_COST_ALERT_YUAN,
  MAX_BALANCE_ALERT_YUAN,
  MIN_BALANCE_ALERT_YUAN,
  MAX_PEAK_MULTIPLIER,
  MIN_PEAK_MULTIPLIER,
  MAX_PEAK_WINDOWS,
  MIN_MAX_FILE_READ_KB,
  MIN_SHELL_MAX_OUTPUT_KB,
  MIN_SHELL_TIMEOUT_SEC,
  MIN_TOOL_ROUNDS,
  SUPPORTED_OLLAMA_MODELS
} from '@shared/defaults'
import { PROVIDERS, providerSpec } from '@shared/providers'
import { priceMultiplierAt } from '@shared/peak-pricing'
import { currentUiLanguage, tr, tfr } from '@shared/i18n'
import { confirmDialog } from './ConfirmDialog'
import RoleSettingsPanel from './RoleSettingsPanel'
import UiPluginManager from './UiPluginManager'
import AuxAISettings from './AuxAISettings'
import PluginSettingsSurface from './PluginSettingsSurface'
import { AiConfigHelp } from './AiConfigHelp'
import {
  configuredProfiles,
  effectiveMainProfile,
  getFunctionProfile,
  isProfileConfigured,
  mainProfileOf,
  withInheritedApiKey
} from '@shared/model-config'

export type SettingsPage =
  | 'main'
  | 'aux'
  | 'roles'
  | 'models'
  | 'plugins'
  | 'general'

interface SettingsDialogProps {
  settings: AppSettings
  onClose: () => void
  onSaved: (settings: AppSettings) => void
  projectRoot?: string | null
  /** 打开时落在哪一页：从「还没有配置 AI 模型」的提示进来时直接到「模型设置」。 */
  initialPage?: SettingsPage
  /** 配色 / 语言改完不点保存也要立刻生效：把草稿值回报给 App，关闭或保存时由 App 清空。 */
  onPreview?: (patch: { theme?: AppTheme; language?: AppLanguage }) => void
  uiPlugins: UiPluginInfo[]
  activeChatPluginId: string | null
  onUiPluginsChange: (plugins: UiPluginInfo[]) => void
  onActiveChatPluginChange: (id: string | null) => void
}

const EFFORT_OPTIONS: { value: ReasoningEffort; label: string }[] = [
  { value: 'disabled', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' }
]

/** 「AI 配置」页的三个子标签：主 AI / 辅助 AI / 模型设置。 */
const AI_TABS: Array<{ page: SettingsPage; label: string }> = [
  { page: 'main', label: '主 AI' },
  { page: 'aux', label: '辅助 AI' },
  { page: 'models', label: '模型设置' }
]

const ZERO_PRICING = {
  inputPricePerMillion: 0,
  cachedInputPricePerMillion: 0,
  outputPricePerMillion: 0
}

/** 与主进程 normalizePricing 的上限一致，超出按上限收口。 */
const MAX_PRICE_PER_MILLION = 1_000_000

/** 星期按钮的显示顺序：按工作日习惯从周一开始，周日排最后。 */
const PEAK_WEEKDAYS: Array<{ value: number; label: string }> = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 0, label: '日' }
]

const WEEKDAY_EN: Record<number, string> = {
  1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 0: 'Sun'
}

/**
 * 单个模型的高峰计价规则。规则跟着模型走：同一轮里不同供应商各按自己的时段判价，
 * 计价时用的是被调用模型的 pricing + peakPricing，不会互相串。
 */
function PeakPricingEditor({
  rule,
  onChange
}: {
  rule: PeakPricing
  onChange: (patch: Partial<PeakPricing>) => void
}): React.JSX.Element {
  const multiplierNow = priceMultiplierAt(rule)
  const toggleWeekday = (day: number): void => {
    onChange({
      weekdays: rule.weekdays.includes(day)
        ? rule.weekdays.filter((item) => item !== day)
        : [...rule.weekdays, day].sort((left, right) => left - right)
    })
  }
  const updateWindow = (index: number, patch: { start?: string; end?: string }): void => {
    onChange({
      windows: rule.windows.map((item, at) => (at === index ? { ...item, ...patch } : item))
    })
  }
  return (
    <div className="peak-editor">
      <div className="section-head">
        <div>
          <h3>{tr('高峰计价')}</h3>
          <span className="muted small">{tr('只作用于这个模型的费用记账，不改填写的单价。')}</span>
        </div>
        <span className={`peak-now ${!rule.enabled ? 'off' : multiplierNow > 1 ? 'on' : ''}`}>
          {!rule.enabled
            ? tr('未启用')
            : multiplierNow > 1
              ? tfr(`此刻高峰 · 按 ×${multiplierNow} 记账`)
              : tr('此刻平峰 · 按原价记账')}
        </span>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={rule.enabled}
          onChange={(event) => onChange({ enabled: event.target.checked })}
        />
        <span>{tr('在设定的时间段内放大单价（供应商高峰价）')}</span>
      </label>
      {rule.enabled ? (
        <>
          <div className="peak-weekdays">
            <span className="muted small">{tr('生效星期')}</span>
            {PEAK_WEEKDAYS.map((day) => (
              <button
                key={day.value}
                type="button"
                className={`peak-day ${rule.weekdays.includes(day.value) ? 'on' : ''}`}
                onClick={() => toggleWeekday(day.value)}
              >
                {currentUiLanguage() === 'en' ? WEEKDAY_EN[day.value] : day.label}
              </button>
            ))}
          </div>
          <div className="peak-windows">
            <span className="muted small">{tr('高峰时段（本地时间）')}</span>
            {rule.windows.map((window, index) => (
              <div className="peak-window" key={index}>
                <input
                  type="time"
                  value={window.start}
                  onChange={(event) => updateWindow(index, { start: event.target.value })}
                />
                <span className="muted small">→</span>
                <input
                  type="time"
                  value={window.end}
                  onChange={(event) => updateWindow(index, { end: event.target.value })}
                />
                <button
                  type="button"
                  className="icon-btn"
                  title={tr('删除这个时段')}
                  onClick={() =>
                    onChange({ windows: rule.windows.filter((_, at) => at !== index) })
                  }
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn ghost"
              disabled={rule.windows.length >= MAX_PEAK_WINDOWS}
              onClick={() => onChange({ windows: [...rule.windows, { start: '00:00', end: '00:00' }] })}
            >
              <Plus size={13} />
              {tr('添加时段')}
            </button>
          </div>
          <label className="check-row">
            <span>{tr('高峰倍数')}</span>
            <NumberInput
              className="number-inline"
              min={MIN_PEAK_MULTIPLIER}
              max={MAX_PEAK_MULTIPLIER}
              value={rule.multiplier}
              onChange={(value) => onChange({ multiplier: value || MIN_PEAK_MULTIPLIER })}
            />
            <span className="muted small">×</span>
          </label>
          <p className="muted small">
            {tr('结束时间不晚于开始时间表示跨零点。时段内的调用按「单价 × 倍数」记账，时段外仍按原价。')}
          </p>
        </>
      ) : null}
    </div>
  )
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^(?:[A-Za-z]*Error: )/, '')
}

/** Ollama 状态文案由字段拼出，让英文界面也能完整翻译（主进程的 message 是中文）。 */
function ollamaStateText(status: OllamaStatus | null): string {
  if (!status) {
    return tr('正在检查 Ollama…')
  }
  if (!status.running) {
    return status.installed ? tr('Ollama 已安装，服务尚未启动') : tr('尚未安装 Ollama')
  }
  const base = status.version
    ? tfr(`Ollama ${status.version} 正在运行`)
    : tr('Ollama 服务正在运行')
  const extras = [
    status.upgradeRequired ? tr('；版本过旧，需要升级') : '',
    status.modelsError ? tr('；模型列表读取失败') : ''
  ].join('')
  return `${base}${extras}`
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function hasModel(models: string[], model: string): boolean {
  const normalize = (name: string): string => name.replace(/:latest$/, '')
  return models.some((name) => normalize(name) === normalize(model))
}

/**
 * 数字输入框：输入过程中保留用户原文，只把合法数值提交给上层。
 *
 * 不能用 type="number"：Chromium 会把 "0." 这类中间态读成空串再回写，小数点被吞，
 * 0.04 这种单价永远打不进去（表现就是「只能删不能改」）。用 text + 十进制键盘，
 * 自行校验并在失焦时按 min/max 收口。
 */
function NumberInput({
  value,
  min,
  max,
  integer,
  className,
  disabled,
  onChange
}: {
  value: number
  min?: number
  max?: number
  /** 只收整数（Tokens 这类）。 */
  integer?: boolean
  className?: string
  disabled?: boolean
  onChange: (value: number) => void
}): React.JSX.Element {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused && text !== String(value)) {
      setText(String(value))
    }
  }, [value, focused, text])

  const settle = (raw: string): number | null => {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '.') {
      return null
    }
    let parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) {
      return null
    }
    if (integer) {
      parsed = Math.round(parsed)
    }
    return Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, parsed))
  }

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      className={className}
      disabled={disabled}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        const parsed = settle(text)
        if (parsed === null) {
          setText(String(value))
          return
        }
        setText(String(parsed))
        if (parsed !== value) {
          onChange(parsed)
        }
      }}
      onChange={(event) => {
        const next = event.target.value
        // 只收合法字符；"0." 这类中间态先留在框里，失焦时再按范围收口。
        if (!(integer ? /^\d*$/ : /^\d*\.?\d*$/).test(next)) {
          return
        }
        setText(next)
        const parsed = settle(next)
        if (parsed !== null) {
          onChange(parsed)
        }
      }}
    />
  )
}

function ModelCard({
  profile,
  requestProfile,
  isMain,
  hasKey,
  showKey,
  ollamaModels,
  onToggleKey,
  onUpdate,
  onRemove,
  children
}: {
  profile: ModelProfile
  /** 拉取模型时实际使用的配置：已带上借用的同供应商 Key。 */
  requestProfile: ModelProfile
  isMain: boolean
  /** 是否已拿到可用 Key（含同供应商借用），与模型名是否填写无关。 */
  hasKey: boolean
  showKey: boolean
  ollamaModels: string[]
  onToggleKey: () => void
  onUpdate: (patch: Partial<ModelProfile>) => void
  onRemove?: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const spec = providerSpec(profile.provider)
  const isLocal = spec.local
  const [models, setModels] = useState<string[]>([])
  const [listError, setListError] = useState('')
  const [listing, setListing] = useState(false)
  const modelChoices = Array.from(
    new Set([
      ...(isLocal ? ollamaModels : models),
      ...spec.suggestedModels,
      profile.model
    ].filter(Boolean))
  )

  const refreshModels = async (): Promise<void> => {
    setListing(true)
    setListError('')
    try {
      const result = await window.api.models.list(requestProfile)
      setModels(result.models)
      if (result.error) {
        setListError(result.error)
      }
    } catch (error) {
      setListError(error instanceof Error ? error.message : String(error))
    } finally {
      setListing(false)
    }
  }

  return (
    <div className="settings-section model-card">
      <div className="section-head">
        <span className="muted small">
          {`${tr(spec.label)}${isLocal ? ` · ${tr('本地 Ollama')}` : ''}${isMain ? ` · ${tr('核心推理 / 根因分析 / 方案制定')}` : hasKey ? ` · ${tr('辅助请求')}` : ''}`}
        </span>
        {onRemove ? (
          <button className="btn ghost danger" onClick={onRemove} title={tr('删除这个模型')}>
            <Trash2 size={14} />
            {tr('删除')}
          </button>
        ) : null}
      </div>
      <div className="form-grid">
        <label className="span-2">
          <span>{tr('显示名称')}</span>
          <input
            value={profile.name}
            onChange={(event) => onUpdate({ name: event.target.value })}
          />
        </label>
        <label className="span-2">
          <span>{tr('模型名称')}</span>
          <div className="row-gap">
            <input
              value={profile.model}
              list={`model-options-${profile.id}`}
              placeholder={isLocal ? '填写本地模型名称' : '填 Key 后点「拉取模型」自动列出'}
              onChange={(event) => {
                const model = event.target.value
                const followModel = !profile.name.trim() || profile.name === profile.model
                onUpdate(followModel ? { model, name: model } : { model })
              }}
            />
            <button
              className="btn ghost"
              disabled={listing || (spec.needsKey && !hasKey)}
              title={
                spec.needsKey && !hasKey
                  ? '先填写 API Key 再拉取'
                  : '从服务端拉取可用模型列表'
              }
              onClick={() => void refreshModels()}
            >
              {listing ? '拉取中…' : '拉取模型'}
            </button>
          </div>
          <datalist id={`model-options-${profile.id}`}>
            {modelChoices.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
          {listError ? <span className="muted small">{listError}；可直接手填模型 ID。</span> : null}
        </label>
        {!isLocal ? (
          <label className="span-2">
            <span>API Key</span>
            <div className="row-gap">
              <input
                className={hasKey ? undefined : 'input-needs-key'}
                type={showKey ? 'text' : 'password'}
                value={profile.apiKey}
                placeholder="sk-…（可选；留空时借用其他模型的同供应商 Key）"
                onChange={(event) => onUpdate({ apiKey: event.target.value })}
              />
              <button className="btn ghost" onClick={onToggleKey}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
            {hasKey ? null : (
              <span className="form-error">
                {tr('请先配置 API Key：没有 Key 的模型不会出现在主 AI 和辅助 AI 的可选列表里。')}
              </span>
            )}
            {/* 已经拿到 Key（含借用同供应商 Key）就不再推申请步骤，只在缺 Key 时提示 */}
            {spec.keySteps?.length && !hasKey ? (
              <div className="key-help">
                <span className="muted small">{tr('还没有 Key？按下面步骤申请：')}</span>
                <ol>
                  {spec.keySteps.map((step) => (
                    <li key={step}>{tr(step)}</li>
                  ))}
                </ol>
                {spec.keyPage ? (
                  <a href={spec.keyPage} target="_blank" rel="noreferrer">
                    {tr('打开申请页')}
                  </a>
                ) : null}
              </div>
            ) : null}
          </label>
        ) : null}
        {!isLocal ? (
          <label className="span-2">
            <span>{tr('接口地址（留空用预设）')}</span>
            <input
              value={profile.baseUrl}
              placeholder={spec.baseUrl || '自定义接口根地址，例如 https://example.com/v1'}
              onChange={(event) => onUpdate({ baseUrl: event.target.value })}
            />
          </label>
        ) : null}
        <label className="span-2">
          <span>{tr('最大输出 Tokens')}</span>
          <NumberInput
            min={256}
            max={384000}
            integer
            value={profile.maxTokens}
            onChange={(maxTokens) => onUpdate({ maxTokens })}
          />
        </label>
      </div>
      {!isLocal ? (
        <p className="muted small">{tr('单价为参考值，会随供应商调价变化，请按厂商账单核对后修改。')}</p>
      ) : null}
      {!isLocal ? (
        <div className="form-grid pricing-grid">
          <label>
            <span>{tr('输入单价（未命中）')}</span>
            <NumberInput
              min={0}
              max={MAX_PRICE_PER_MILLION}
              value={profile.pricing.inputPricePerMillion}
              onChange={(value) =>
                onUpdate({ pricing: { ...profile.pricing, inputPricePerMillion: value } })
              }
            />
          </label>
          <label>
            <span>{tr('输入单价（缓存命中）')}</span>
            <NumberInput
              min={0}
              max={MAX_PRICE_PER_MILLION}
              value={profile.pricing.cachedInputPricePerMillion}
              onChange={(value) =>
                onUpdate({ pricing: { ...profile.pricing, cachedInputPricePerMillion: value } })
              }
            />
          </label>
          <label>
            <span>{tr('输出单价（元/百万 Tokens）')}</span>
            <NumberInput
              min={0}
              max={MAX_PRICE_PER_MILLION}
              value={profile.pricing.outputPricePerMillion}
              onChange={(value) =>
                onUpdate({ pricing: { ...profile.pricing, outputPricePerMillion: value } })
              }
            />
          </label>
        </div>
      ) : (
        <p className="muted small local-model-note">
          {tr('本地调用不产生云端 API 费用；服务未启动、模型未安装或调用失败时会自动回退主 AI。代码定位这类需要工具调用的任务也能绑本地模型，但本地推理明显更慢：有显卡时单次约 15–25 秒，纯 CPU 约 1–3 分钟。')}
        </p>
      )}
      {!isLocal ? (
        <PeakPricingEditor
          rule={profile.peakPricing}
          onChange={(patch) =>
            onUpdate({ peakPricing: { ...profile.peakPricing, ...patch } })
          }
        />
      ) : null}
      {children}
    </div>
  )
}

export default function SettingsDialog({
  settings,
  onClose,
  onSaved,
  projectRoot,
  onPreview,
  initialPage,
  uiPlugins,
  activeChatPluginId,
  onUiPluginsChange,
  onActiveChatPluginChange
}: SettingsDialogProps): React.JSX.Element {
  const [draft, setDraft] = useState<AppSettings>(() => {
    const next = structuredClone(settings)
    // 从「还没有配置 AI 模型」引导进来时，列表里若一条填了模型名的配置都没有，
    // 补一条 DeepSeek 默认配置，让用户只需要填 API Key。
    if (initialPage === 'models' && !next.profiles.some((profile) => profile.model.trim())) {
      const spec = providerSpec('deepseek')
      const model = spec.suggestedModels[0] ?? 'deepseek-flash'
      next.profiles = [
        ...next.profiles,
        {
          id: `model-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'flash',
          provider: 'deepseek',
          name: model,
          model,
          apiKey: '',
          baseUrl: spec.baseUrl,
          maxTokens: 262144,
          temperature: DEFAULT_TEMPERATURE,
          topP: DEFAULT_TOP_P,
          creativeTemperature: DEFAULT_CREATIVE_TEMPERATURE,
          creativeTopP: DEFAULT_CREATIVE_TOP_P,
          reasoningEffort: spec.supportsThinking ? 'high' : 'disabled',
          pricing: { ...spec.pricing },
          peakPricing: defaultPeakPricingFor('deepseek')
        }
      ]
    }
    return next
  })
  const [busy, setBusy] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [error, setError] = useState('')
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null)
  const [ollamaProgress, setOllamaProgress] = useState<OllamaProgress | null>(null)
  const [ollamaBusy, setOllamaBusy] = useState(false)
  const [ollamaChecking, setOllamaChecking] = useState(false)
  const [newProvider, setNewProvider] = useState<ModelProvider>('deepseek')
  const [page, setPage] = useState<SettingsPage>(initialPage ?? 'main')
  // 主 AI / 辅助 AI / 模型设置 归到「AI 配置」页下的三个子标签。
  /** 插件自带的设置页：只有当前启用的主聊天插件才带出标签，回到默认聊天就消失。 */
  const pluginSettings = useMemo(
    () =>
      uiPlugins
        .filter(
          (plugin) =>
            plugin.enabled && plugin.id === activeChatPluginId && plugin.settings?.length
        )
        .flatMap((plugin) =>
          (plugin.settings ?? []).map((setting) => ({
            plugin,
            setting,
            key: `${plugin.id}:${setting.id}`
          }))
        ),
    [activeChatPluginId, uiPlugins]
  )
  const [pluginPageKey, setPluginPageKey] = useState<string | null>(null)
  // 切回默认聊天 / 卸载插件后，插件设置页可能已不存在，主动退回宿主页面。
  useEffect(() => {
    if (pluginPageKey && !pluginSettings.some((entry) => entry.key === pluginPageKey)) {
      setPluginPageKey(null)
    }
  }, [pluginPageKey, pluginSettings])
  const activePluginSetting =
    pluginSettings.find((entry) => entry.key === pluginPageKey) ?? null
  /** 打开插件设置页时宿主页面全部让位。 */
  const hostPage = activePluginSetting ? null : page
  const hostAiPage = hostPage === 'main' || hostPage === 'aux' || hostPage === 'models'
  /** 切页面时收起插件设置页，避免插件被卸载后停在空白页。 */
  const go = (next: SettingsPage): void => {
    setPluginPageKey(null)
    setPage(next)
  }
  const [openModel, setOpenModel] = useState<string | null>(() => {
    if (initialPage !== 'models') {
      return null
    }
    // 引导进来时直接展开那张待填 Key 的卡片（默认就是 DeepSeek）。
    const pending = draft.profiles.find(
      (profile) =>
        profile.model.trim() &&
        providerSpec(profile.provider).needsKey &&
        !isProfileConfigured(draft, profile)
    )
    return pending?.id ?? draft.profiles[0]?.id ?? null
  })
  const main = mainProfileOf(draft)
  const effectiveMain = effectiveMainProfile(draft)
  const configured = configuredProfiles(draft)
  const mainConfigured = configured.some((profile) => profile.id === main.id)

  useEffect(() => {
    return window.api.settings.onChanged((next) => {
      setDraft((prev) => ({
        ...prev,
        skillToolGrants: next.skillToolGrants,
        browser: {
          ...prev.browser,
          allowedOriginsByProject: next.browser.allowedOriginsByProject
        }
      }))
    })
  }, [])

  const updateProfile = (id: string, patch: Partial<ModelProfile>): void => {
    setDraft((prev) => ({
      ...prev,
      profiles: prev.profiles.map((item) => (item.id === id ? { ...item, ...patch } : item))
    }))
  }

  const addModel = (provider: ModelProvider): void => {
    const spec = providerSpec(provider)
    const model = spec.local ? draft.ollamaModel : (spec.suggestedModels[0] ?? '')
    const profile: ModelProfile = {
      id: `model-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'flash',
      provider,
      name: model,
      model,
      apiKey: '',
      baseUrl: spec.baseUrl,
      maxTokens: 262144,
      temperature: DEFAULT_TEMPERATURE,
      topP: DEFAULT_TOP_P,
      creativeTemperature: DEFAULT_CREATIVE_TEMPERATURE,
      creativeTopP: DEFAULT_CREATIVE_TOP_P,
      reasoningEffort: spec.supportsThinking ? 'high' : 'disabled',
      pricing: spec.local ? { ...ZERO_PRICING } : { ...spec.pricing },
      // DeepSeek 新模型默认带上工作日高峰规则。
      peakPricing: defaultPeakPricingFor(provider)
    }
    setOpenModel(profile.id)
    setDraft((prev) => ({ ...prev, profiles: [...prev.profiles, profile] }))
  }

  const removeProfile = (id: string): void => {
    setDraft((prev) => {
      if (prev.profiles.length <= 1) {
        return prev
      }
      const fallbackId =
        prev.selectedProfileId === id
          ? (prev.profiles.find((profile) => profile.id !== id)?.id ?? '')
          : prev.selectedProfileId
      const nextProfiles = prev.profiles.filter((profile) => profile.id !== id)
      const nextMain = mainProfileOf({
        ...prev,
        profiles: nextProfiles,
        selectedProfileId: fallbackId
      })
      const fallbackBinding =
        fallbackId && fallbackId !== nextMain.id
          ? `${AUXILIARY_MODEL_PREFIX}${fallbackId}`
          : MAIN_AI_BINDING_ID
      // 绑定到被删模型的功能改绑到剩余主 AI 或首选模型。
      const references = (value: string): boolean =>
        value === id || value === `${AUXILIARY_MODEL_PREFIX}${id}`
      const functionModels = Object.fromEntries(
        AUXILIARY_FUNCTIONS.map(({ id: fn }) => [
          fn,
          references(prev.functionModels[fn]) ? fallbackBinding : prev.functionModels[fn]
        ])
      ) as FunctionModelBindings
      return {
        ...prev,
        profiles: nextProfiles,
        selectedProfileId: fallbackId,
        functionModels
      }
    })
  }

  const selectMain = (id: string): void => {
    setDraft((prev) => ({ ...prev, selectedProfileId: id }))
  }

  const refreshOllama = useCallback(async (model: string): Promise<void> => {
    setOllamaChecking(true)
    try {
      setOllamaStatus(await window.api.ollama.status(model.trim()))
    } catch (e) {
      setOllamaProgress({
        phase: 'error',
        message: errorMessage(e),
        at: Date.now()
      })
    } finally {
      setOllamaChecking(false)
    }
  }, [])

  useEffect(() => {
    let mounted = true
    const unsubscribe = window.api.ollama.onProgress((progress) => {
      if (!mounted) {
        return
      }
      setOllamaProgress(progress)
      setOllamaBusy(!['ready', 'error'].includes(progress.phase))
    })
    // 首次打开设置时立刻恢复上次进度与忙碌状态（断点续传可能在后台已经开始）。
    void window.api.ollama.downloadState().then((state) => {
      if (!mounted) {
        return
      }
      setOllamaProgress(state.progress)
      setOllamaBusy(state.active)
    })
    void refreshOllama(draft.ollamaModel)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [refreshOllama, draft.ollamaModel])

  const deploy = async (): Promise<void> => {
    const model = draft.ollamaModel.trim()
    if (!isSupportedOllamaModel(model)) {
      setOllamaProgress({ phase: 'error', message: '请选择受支持的 Ollama 模型', at: Date.now() })
      return
    }
    setOllamaBusy(true)
    setOllamaProgress({ phase: 'checking', message: '正在准备本地模型…', model, at: Date.now() })
    try {
      setOllamaStatus(await window.api.ollama.deploy(model))
    } catch (e) {
      setOllamaProgress({
        phase: 'error',
        message: errorMessage(e),
        model,
        at: Date.now()
      })
    } finally {
      setOllamaBusy(false)
    }
  }

  const save = async (): Promise<void> => {
    if (draft.profiles.some((profile) => !profile.name.trim())) {
      setError(tr('模型名称不能为空'))
      return
    }
    if (!effectiveMain.model.trim()) {
      setError(tr('请先在「模型设置」里添加模型并填写模型名称与 API Key，再到「主 AI」里选择'))
      return
    }
    for (const profile of draft.profiles) {
      if (profile.provider === 'custom' && !profile.baseUrl.trim()) {
        setError(tr('自定义接口必须填写接口地址'))
        return
      }
    }
    for (const fn of AUXILIARY_FUNCTIONS) {
      if (draft.functionModels[fn.id] === AUXILIARY_DISABLED_ID) {
        continue
      }
      if (!getFunctionProfile(draft, fn.id).model.trim()) {
        setError(tfr(`「${fn.label}」绑定的模型还没有填写模型名称`))
        return
      }
    }
    if (!isSupportedOllamaModel(draft.ollamaModel.trim())) {
      setError(tr('请选择受支持的 Ollama 模型'))
      return
    }
    setBusy(true)
    setError('')
    try {
      // 主 AI 的思维强度现在就在「主 AI」页直接编辑，保存时不再从磁盘回填旧值。
      const saved = await window.api.settings.save({ ...draft })
      onSaved(saved)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal settings-modal">
        <div className="modal-head">
          <div className="modal-title">
            <Settings2 size={16} />
            <span>{tr('设置')}</span>
          </div>
          <button className="icon-btn" onClick={onClose} title={tr('关闭')}>
            <X size={15} />
          </button>
        </div>

        <div className="settings-body">
          <div className="settings-main">
            <div className="settings-tabs" aria-label={tr('设置页面')}>
              <button
                className={hostAiPage ? 'active' : ''}
                onClick={() => {
                  if (!hostAiPage) {
                    go('main')
                  }
                }}
              >
                {tr('AI 配置')}
              </button>
              <button className={hostPage === 'roles' ? 'active' : ''} onClick={() => go('roles')}>
                {tr('角色')}
              </button>
              <button
                className={hostPage === 'general' ? 'active' : ''}
                onClick={() => go('general')}
              >
                {tr('通用设置')}
              </button>
              <button
                className={hostPage === 'plugins' ? 'active' : ''}
                onClick={() => go('plugins')}
              >
                {tr('界面插件')}
              </button>
              {pluginSettings.map((entry) => (
                <button
                  key={entry.key}
                  className={pluginPageKey === entry.key ? 'active' : ''}
                  onClick={() => setPluginPageKey(entry.key)}
                >
                  {entry.setting.title}
                </button>
              ))}
            </div>
            {hostAiPage ? (
              <div className="ai-config-tabs" aria-label={tr('AI 配置')}>
                {AI_TABS.map((tab) => (
                  <button
                    key={tab.page}
                    type="button"
                    className={page === tab.page ? 'active' : ''}
                    onClick={() => go(tab.page)}
                  >
                    {tr(tab.label)}
                  </button>
                ))}
              </div>
            ) : null}
            {activePluginSetting ? (
              <PluginSettingsSurface
                plugin={activePluginSetting.plugin}
                page={activePluginSetting.setting}
                theme={draft.theme}
                language={draft.language}
                onSettingsChange={(saved) => setDraft(saved)}
              />
            ) : null}
            {hostPage === 'main' ? (
              <>
                <div className="settings-section">
                  <div className="section-head">
                    <div>
                      <h3>{tr('主 AI')}</h3>
                      <span className="muted small">
                        {tr('负责核心推理、根因分析和方案制定；供应商、Key 与单价在「模型设置」里按模型配置。')}
                      </span>
                    </div>
                  </div>
                  {configured.length === 0 ? (
                    <p className="form-error">
                      {tr('还没有可用模型：请先到「模型设置」添加模型并填写 API Key。')}
                    </p>
                  ) : (
                    <>
                    <div className="form-grid">
                      <label className="span-2">
                        <span>{tr('主 AI 模型')}</span>
                        <select
                          value={mainConfigured ? main.id : ''}
                          onChange={(event) => selectMain(event.target.value)}
                        >
                          {mainConfigured ? null : (
                            <option value="">
                              {main.model.trim()
                                ? tfr(`${main.model}（缺 Key 或未在列表中）`)
                                : tr('未选择')}
                            </option>
                          )}
                          {configured.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                              {`${tr(providerSpec(profile.provider).label)} · ${profile.model}`}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>{tr('思考强度')}</span>
                        <select
                          value={draft.mainEffort}
                          disabled={!mainConfigured}
                          title={tr('主 AI 的思维强度：越高越慢也越贵，默认高')}
                          onChange={(event) =>
                            setDraft((prev) => ({
                              ...prev,
                              mainEffort: event.target.value as ReasoningEffort
                            }))
                          }
                        >
                          {EFFORT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {tr(option.label)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="form-grid sampling-grid">
                      <div className="sampling-mode">
                        <h4>{tr('态度严谨')}</h4>
                        <label>
                          <span>{tr('Temperature（采样温度）')}</span>
                          <NumberInput
                            min={MIN_TEMPERATURE}
                            max={MAX_TEMPERATURE}
                            disabled={!mainConfigured}
                            value={main.temperature}
                            onChange={(temperature) => updateProfile(main.id, { temperature })}
                          />
                        </label>
                        <label>
                          <span>{tr('Top P（核采样）')}</span>
                          <NumberInput
                            min={MIN_TOP_P}
                            max={MAX_TOP_P}
                            disabled={!mainConfigured}
                            value={main.topP}
                            onChange={(topP) => updateProfile(main.id, { topP })}
                          />
                        </label>
                      </div>
                      <div className="sampling-mode">
                        <h4>{tr('思维发散')}</h4>
                        <label>
                          <span>{tr('Temperature（采样温度）')}</span>
                          <NumberInput
                            min={MIN_TEMPERATURE}
                            max={MAX_TEMPERATURE}
                            disabled={!mainConfigured}
                            value={main.creativeTemperature}
                            onChange={(creativeTemperature) =>
                              updateProfile(main.id, { creativeTemperature })
                            }
                          />
                        </label>
                        <label>
                          <span>{tr('Top P（核采样）')}</span>
                          <NumberInput
                            min={MIN_TOP_P}
                            max={MAX_TOP_P}
                            disabled={!mainConfigured}
                            value={main.creativeTopP}
                            onChange={(creativeTopP) => updateProfile(main.id, { creativeTopP })}
                          />
                        </label>
                      </div>
                    </div>
                    </>
                  )}
                </div>
              </>
            ) : null}
            {hostPage === 'aux' ? (
              <AuxAISettings
                settings={draft}
                onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
              />
            ) : null}
            {hostPage === 'models' ? (
              <>
            <div className="settings-section">
              <div className="section-head">
                <div>
                  <h3>{tr('模型列表')}</h3>
                  <span className="muted small">
                    {tr('每个模型独立保存供应商、API Key 与单价；主 AI 与辅助 AI 都从这份列表里选。')}
                  </span>
                </div>
              </div>
              <div className="auxiliary-model-list">
                {draft.profiles.map((profile) => {
                  const spec = providerSpec(profile.provider)
                  // 主 AI 必须由用户配置出来：未配置前不标记任何模型为主 AI。
                  const isMainProfile = profile.id === main.id && mainConfigured
                  // Key 按供应商共用：本模型没填时借用同供应商其他模型的 Key，
                  // 与是否已填写模型名无关，避免空白模型占位被误报「缺 Key」。
                  const requestProfile = withInheritedApiKey(draft, profile)
                  const hasUsableKey = spec.local || Boolean(requestProfile.apiKey.trim())
                  const keyState = spec.local || hasUsableKey ? '' : tr(' · 缺 Key')
                  return (
                    <details
                      className="auxiliary-model"
                      key={profile.id}
                      open={openModel === profile.id}
                      onToggle={(event) => {
                        const isOpen = event.currentTarget.open
                        // 别的卡片因状态同步被关掉时也会触发 toggle，这里只处理用户操作。
                        if (isOpen === (openModel === profile.id)) {
                          return
                        }
                        setOpenModel(isOpen ? profile.id : null)
                      }}
                    >
                      <summary className="auxiliary-model-summary">
                        <ChevronRight size={14} className="auxiliary-model-chevron" />
                        <span className="auxiliary-model-name">
                          {profile.name.trim() || profile.model || tr('未命名模型')}
                        </span>
                        <span className="auxiliary-model-meta">
                          {`${tr(spec.label)} · ${profile.model || tr('未填写模型')}${keyState}`}
                        </span>
                        {isMainProfile ? (
                          <span className="skill-badge builtin">{tr('主 AI')}</span>
                        ) : null}
                      </summary>
                      <ModelCard
                        profile={profile}
                        requestProfile={requestProfile}
                        isMain={isMainProfile}
                        hasKey={hasUsableKey}
                        showKey={showKey}
                        ollamaModels={ollamaStatus?.models ?? []}
                        onToggleKey={() => setShowKey((value) => !value)}
                        onUpdate={(patch) => updateProfile(profile.id, patch)}
                        onRemove={
                          draft.profiles.length > 1
                            ? () => {
                                void (async () => {
                                  const label =
                                    profile.name.trim() ||
                                    profile.model.trim() ||
                                    tr('未命名模型')
                                  const confirmed = await confirmDialog({
                                    title: tr('删除模型'),
                                    message: tfr(
                                      `删除模型「${label}」？该模型的 API Key、单价和高峰计价会一起移除。`
                                    ),
                                    confirmLabel: tr('删除'),
                                    danger: true
                                  })
                                  if (confirmed) {
                                    removeProfile(profile.id)
                                  }
                                })()
                              }
                            : undefined
                        }
                      />
                    </details>
                  )
                })}
              </div>
              <div className="add-auxiliary-actions">
                <label className="add-provider-pick">
                  <span className="muted small">{tr('新增来源')}</span>
                  <select value={newProvider} onChange={(event) => setNewProvider(event.target.value as ModelProvider)}>
                    {PROVIDERS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {tr(item.label)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn ghost" onClick={() => addModel(newProvider)}>
                  <Plus size={14} />
                  {tr('添加模型')}
                </button>
                {providerSpec(newProvider).needsKey ? (
                  <span className="muted small">
                    {tr('添加后请先在展开的卡片里配置 API Key（同供应商已有 Key 会自动借用）。')}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="settings-section">
              <h3>{tr('本地模型（Ollama）')}</h3>
              <div className="ollama-controls">
                <label>
                  <span>{tr('Ollama 模型名称')}</span>
                  <select
                    value={draft.ollamaModel}
                    disabled={ollamaBusy}
                    onChange={(event) => {
                      const model = event.target.value
                      setDraft((prev) => ({ ...prev, ollamaModel: model }))
                      setOllamaStatus((prev) =>
                        prev
                          ? {
                              ...prev,
                              model,
                              modelReady: prev.running && hasModel(prev.models, model)
                            }
                          : prev
                      )
                    }}
                  >
                    {SUPPORTED_OLLAMA_MODELS.map((model) => (
                      <option key={model.value} value={model.value}>
                        {model.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn primary"
                  disabled={ollamaBusy || ollamaChecking}
                  onClick={() => void deploy()}
                >
                  <Download size={14} />
                  {ollamaBusy ? tr('部署中…') : ollamaStatus?.modelReady ? tr('重新检查') : tr('一键部署')}
                </button>
                <button
                  className="icon-btn"
                  title={tr('刷新 Ollama 状态')}
                  disabled={ollamaBusy || ollamaChecking}
                  onClick={() => void refreshOllama(draft.ollamaModel)}
                >
                  <RefreshCw size={14} className={ollamaChecking ? 'spin' : ''} />
                </button>
              </div>
              <div className="ollama-status">
                <span
                  className={`status-dot ${ollamaStatus?.running ? 'online' : ''}`}
                  aria-hidden="true"
                />
                <span>{ollamaStateText(ollamaStatus)}</span>
                {ollamaStatus?.modelReady ? <span className="ollama-ready">{tr('模型已就绪')}</span> : null}
              </div>
              {ollamaProgress ? (
                <div
                  className={`ollama-progress ${ollamaProgress.phase === 'error' ? 'failed' : ''}`}
                  role="status"
                >
                  <div className="ollama-progress-head">
                    <span>{ollamaProgress.message}</span>
                    <div className="row-gap">
                      {ollamaProgress.percent !== undefined ? (
                        <span>{ollamaProgress.percent.toFixed(1)}%</span>
                      ) : null}
                      {ollamaBusy &&
                      (ollamaProgress.phase === 'pulling' ||
                        ollamaProgress.phase === 'downloading-installer') ? (
                        <button className="btn ghost" onClick={() => void window.api.ollama.cancel()}>
                          {tr('取消')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {ollamaProgress.percent !== undefined ? (
                    <progress max="100" value={ollamaProgress.percent} />
                  ) : null}
                  {ollamaProgress.downloadedBytes !== undefined &&
                  ollamaProgress.totalBytes !== undefined ? (
                    <span className="muted small">
                      {formatBytes(ollamaProgress.downloadedBytes)} /{' '}
                      {formatBytes(ollamaProgress.totalBytes)}
                    </span>
                  ) : null}
                </div>
              ) : null}
              <AiConfigHelp topic="ollama" detail={ollamaStatus?.message} />
            </div>

              </>
            ) : null}
            {hostPage === 'general' ? (
              <>
            <div className="settings-section">
              <h3>{tr('界面外观')}</h3>
              <label className="check-row">
                <span>{tr('配色')}</span>
                <select
                  value={draft.theme}
                  onChange={(event) => {
                    const theme = event.target.value as AppTheme
                    setDraft((prev) => ({ ...prev, theme }))
                    onPreview?.({ theme })
                  }}
                >
                  <option value="dark">{tr('深色')}</option>
                  <option value="light">{tr('浅色')}</option>
                  <option value="system">{tr('跟随系统')}</option>
                </select>
              </label>
              <label className="check-row">
                <span>{tr('语言')}</span>
                <select
                  value={draft.language}
                  onChange={(event) => {
                    const language = event.target.value as AppLanguage
                    setDraft((prev) => ({
                      ...prev,
                      language
                    }))
                    onPreview?.({ language })
                  }}
                >
                  <option value="zh">{tr('中文')}</option>
                  <option value="en">{tr('英文')}</option>
                </select>
              </label>
            </div>
            <div className="settings-section">
              <h3>{tr('助手行为')}</h3>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.toolsEnabled}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, toolsEnabled: event.target.checked }))
                  }
                />
                <span>{tr('允许 AI 调用文件工具（读取、搜索、写入）')}</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.confirmFileWrites}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, confirmFileWrites: event.target.checked }))
                  }
                />
                <span>
                  {tr('修改前必须确认文件写入（取消后 AI 的修改直接写入磁盘； 在修改确认画面勾选「不显示此画面」会自动取消此项）')}
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.shellEnabled}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, shellEnabled: event.target.checked }))
                  }
                />
                <span>{tr('允许 AI 执行 shell 命令（可能编辑或删除文件的命令需确认）')}</span>
              </label>
              <label className="check-row">
                <span>{tr('命令超时（秒）')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_SHELL_TIMEOUT_SEC}
                  max={MAX_SHELL_TIMEOUT_SEC}
                  disabled={!draft.shellEnabled}
                  value={draft.shellTimeoutSec}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      shellTimeoutSec: Number(event.target.value) || MIN_SHELL_TIMEOUT_SEC
                    }))
                  }
                />
              </label>
              <label className="check-row">
                <span>{tr('命令输出上限（KB）')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_SHELL_MAX_OUTPUT_KB}
                  max={MAX_SHELL_MAX_OUTPUT_KB}
                  disabled={!draft.shellEnabled}
                  value={draft.shellMaxOutputKB}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      shellMaxOutputKB: Number(event.target.value) || MIN_SHELL_MAX_OUTPUT_KB
                    }))
                  }
                />
              </label>
              <label className="check-row">
                <span>{tr('最大工具轮数')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_TOOL_ROUNDS}
                  max={MAX_TOOL_ROUNDS}
                  value={draft.maxToolRounds}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      maxToolRounds: Number(event.target.value) || MIN_TOOL_ROUNDS
                    }))
                  }
                />
              </label>
              <label className="check-row">
                <span>{tr('费用超出确认')}</span>
                <span className="muted small">{tr('本次提问的累计花费')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_COST_ALERT_YUAN}
                  max={MAX_COST_ALERT_YUAN}
                  step={0.1}
                  value={draft.costAlertYuan}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      costAlertYuan: Number(event.target.value)
                    }))
                  }
                />
                <span className="muted small">{tr('元')}</span>
              </label>
              <label className="check-row">
                <span>{tr('余额报警金额')}</span>
                <span className="muted small">{tr('账户剩余余额')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_BALANCE_ALERT_YUAN}
                  max={MAX_BALANCE_ALERT_YUAN}
                  step={1}
                  value={draft.balanceAlertYuan}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      balanceAlertYuan: Number(event.target.value)
                    }))
                  }
                />
                <span className="muted small">{tr('元')}</span>
              </label>
              <label className="check-row">
                <span>{tr('单文件读取上限（KB）')}</span>
                <span className="muted small">{tr('防止超大文件占满内存')}</span>
                <input
                  className="number-inline"
                  type="number"
                  min={MIN_MAX_FILE_READ_KB}
                  max={MAX_MAX_FILE_READ_KB}
                  step={1024}
                  value={draft.maxFileReadKB}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      maxFileReadKB: Number(event.target.value) || MIN_MAX_FILE_READ_KB
                    }))
                  }
                />
              </label>
            </div>

              </>
            ) : null}
            {hostPage === 'roles' ? (
              <RoleSettingsPanel
                settings={draft}
                plugins={uiPlugins}
                onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
              />
            ) : null}
            {hostPage === 'plugins' ? (
              <UiPluginManager
                plugins={uiPlugins}
                activeChatPluginId={activeChatPluginId}
                onChange={onUiPluginsChange}
                onActiveChatPluginChange={onActiveChatPluginChange}
                onClose={onClose}
              />
            ) : null}
            {error ? <div className="form-error">{error}</div> : null}
          </div>
        </div>

        <div className="modal-foot">
          <span className="muted small">{tr('设置与 API Key 只保存在本机用户目录。')}</span>
          <div className="modal-actions">
            <button className="btn ghost" onClick={onClose}>
              {tr('取消')}
            </button>
            <button className="btn primary" disabled={busy} onClick={() => void save()}>
              {busy ? tr('保存中…') : tr('保存')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
