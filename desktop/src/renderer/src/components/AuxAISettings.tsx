import type { AppSettings, AuxiliaryFunction, ReasoningEffort } from '@shared/types'
import { tr, tfr } from '@shared/i18n'
import {
  AUXILIARY_DISABLED_ID,
  AUXILIARY_FUNCTIONS,
  AUXILIARY_MODEL_PREFIX,
  DEEPSEEK_MODEL,
  MAIN_AI_BINDING_ID
} from '@shared/defaults'
import {
  configuredProfiles,
  effectiveMainProfile,
  getFunctionProfile,
  isProfileConfigured
} from '@shared/model-config'

const EFFORT_OPTIONS: Array<{ value: ReasoningEffort; label: string }> = [
  { value: 'disabled', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' }
]

const MODE_OPTIONS: Array<{ value: AppSettings['toolMode']; label: string; hint: string }> = [
  {
    value: 'full',
    label: tr('完整'),
    hint: tr('系统工具全部直接可用（最精确也最耗上下文）；技能入口按各技能设置暴露。')
  },
  {
    value: 'delegated',
    label: tr('委托'),
    hint: tr('系统检索交给辅助 AI；看目录树用 get_project_structure、命令用 run_shell，两者主 AI 仍可直接调用；技能入口与自带工具按辅助 AI 的模型绑定收放。（默认，最省上下文）')
  }
]

/**
 * 「辅助 AI」页：只在这里选择一次辅助模型，下面所有技能统一跟随；
 * 单个技能的模型不再单独可选，思考强度也在本页按辅助功能调整。
 */
export default function AuxAISettings({
  settings,
  onChange
}: {
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => void
}): React.JSX.Element {
  const mainModel = effectiveMainProfile(settings)
  const mainUsable = isProfileConfigured(settings, mainModel)
  const modelPool = configuredProfiles(settings)

  const bindingProfileId = (value: string): string =>
    value.startsWith(AUXILIARY_MODEL_PREFIX)
      ? value.slice(AUXILIARY_MODEL_PREFIX.length)
      : value

  /** 旧配置的裸模型 id 映射到下拉值：pro 档显示「主 AI」，其余显示显式辅助项。 */
  const bindingSelectValue = (value: string): string => {
    if (
      value === MAIN_AI_BINDING_ID ||
      value === AUXILIARY_DISABLED_ID ||
      value.startsWith(AUXILIARY_MODEL_PREFIX)
    ) {
      return value
    }
    const profile = settings.profiles.find((item) => item.id === value)
    return profile?.role === 'pro' ? MAIN_AI_BINDING_ID : `${AUXILIARY_MODEL_PREFIX}${value}`
  }

  const setFunctionEffort = (fn: AuxiliaryFunction, effort: ReasoningEffort): void => {
    onChange({ functionEffort: { ...settings.functionEffort, [fn]: effort } })
  }

  const effortFor = (fn: AuxiliaryFunction): ReasoningEffort =>
    settings.functionEffort[fn] ?? getFunctionProfile(settings, fn).reasoningEffort

  /** 所有启用的辅助功能绑到同一个目标时显示该目标；各功能不一致时留空由用户重选。 */
  const bulkBinding = (() => {
    const values = AUXILIARY_FUNCTIONS.filter(
      (fn) => settings.functionModels[fn.id] !== AUXILIARY_DISABLED_ID
    ).map((fn) => bindingSelectValue(settings.functionModels[fn.id]))
    if (values.length === 0) {
      return ''
    }
    const same = values.every((value) => value === values[0]) ? values[0] : ''
    if (!same) {
      return ''
    }
    // 已绑定但该模型暂时掉出可选列表（没 Key）也要保留显示，不能悄悄回落成「各功能分别设置」。
    const known =
      same === MAIN_AI_BINDING_ID ||
      same === AUXILIARY_DISABLED_ID ||
      settings.profiles.some((profile) => `${AUXILIARY_MODEL_PREFIX}${profile.id}` === same)
    return known ? same : ''
  })()

  const hasEnabledFunctions = AUXILIARY_FUNCTIONS.some(
    (fn) => settings.functionModels[fn.id] !== AUXILIARY_DISABLED_ID
  )

  const auxModelOptions = modelPool.map((profile) => ({
    value: `${AUXILIARY_MODEL_PREFIX}${profile.id}`,
    label: profile.model
  }))

  const bindingOptionLabel = (value: string): string => {
    if (value === MAIN_AI_BINDING_ID) {
      return tfr(`主 AI · ${mainModel.model || mainModel.name}`)
    }
    if (value === AUXILIARY_DISABLED_ID) {
      return tr('关闭（不使用）')
    }
    return auxModelOptions.find((option) => option.value === value)?.label ?? value
  }

  /** 选一次就改掉所有辅助功能：全部跟随同一个主 AI 或模型。 */
  const bindAllFunctions = (value: string): void => {
    if (!value) {
      return
    }
    const next: Record<string, string> = { ...settings.functionModels }
    const efforts: Partial<Record<AuxiliaryFunction, ReasoningEffort>> = {
      ...settings.functionEffort
    }
    for (const fn of AUXILIARY_FUNCTIONS) {
      next[fn.id] = value
      // 整体换模型同样关掉所有功能的思考，避免旧强度套到新模型上。
      efforts[fn.id] = 'disabled'
    }
    onChange({
      functionModels: next as AppSettings['functionModels'],
      functionEffort: efforts
    })
  }

  /**
   * 辅助 AI 默认用 deepseek-flash：它没配好、而当前确实有功能还绑在不可用的目标上时，
   * 提醒用户去配置模型。
   */
  const auxNeedsSetup =
    !modelPool.some((profile) => profile.model.trim() === DEEPSEEK_MODEL) &&
    AUXILIARY_FUNCTIONS.some((fn) => {
      const value = bindingSelectValue(settings.functionModels[fn.id])
      if (value === AUXILIARY_DISABLED_ID) {
        return false
      }
      if (value === MAIN_AI_BINDING_ID) {
        return !mainUsable
      }
      return !modelPool.some((profile) => profile.id === bindingProfileId(value))
    })

  return (
    <>
      <div className="settings-section">
        <div className="section-head">
          <div>
            <h3>{tr('辅助 AI')}</h3>
            <span className="muted small">
              {tr('项目管理者负责和用户沟通、总结业务，并在回答前完成用户行为判断（选择主 AI 角色）、扫描、项目笔记与代码定位；子 Agent 由辅助 AI 执行。所有技能统一跟随这里的模型。')}
            </span>
          </div>
        </div>
        {modelPool.length === 0 ? (
          <p className="form-error">
            {tr('还没有可用模型：请先到「模型设置」添加模型并填写 API Key，再回来选择辅助 AI。')}
          </p>
        ) : (
          <div className="form-grid">
            <label className="span-2">
              <span>{tr('辅助 AI 模型')}</span>
              <select
                value={bulkBinding}
                onChange={(event) => bindAllFunctions(event.target.value)}
              >
                <option value="">
                  {hasEnabledFunctions ? tr('（各功能分别设置）') : tr('（未启用任何辅助功能）')}
                </option>
                {mainUsable ? (
                  <option value={MAIN_AI_BINDING_ID}>
                    {bindingOptionLabel(MAIN_AI_BINDING_ID)}{tr('（由主 AI 直接执行）')}
                  </option>
                ) : null}
                {auxModelOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
                {bulkBinding &&
                !(
                  (bulkBinding === MAIN_AI_BINDING_ID && mainUsable) ||
                  auxModelOptions.some((option) => option.value === bulkBinding)
                ) ? (
                  <option value={bulkBinding}>
                    {bindingOptionLabel(bulkBinding)}{tr('（未配置，请到模型设置补 Key）')}
                  </option>
                ) : null}
              </select>
            </label>
          </div>
        )}
        <p className="muted small">
          {tr('选择一次即可让所有辅助功能跟随该模型，并重置下方的思考强度。')}
        </p>
        {auxNeedsSetup ? (
          <p className="muted small">
            {tfr(`辅助 AI 默认模型 ${DEEPSEEK_MODEL} 还没配好：请到「模型设置」给它填写模型名与 API Key，或在这里改选其他已配置模型。`)}
          </p>
        ) : null}
      </div>

      <div className="settings-section">
        <div className="function-effort-head">
          <p className="muted small">
            {tr('每个辅助功能可以单独设置思考强度，不影响其他功能共用的模型。')}
          </p>
          <h3>{tr('思考强度')}</h3>
        </div>
        <div className="function-binding-list">
          {AUXILIARY_FUNCTIONS.map((fn) => (
            <div className="function-binding-row" key={fn.id}>
              <span className="function-binding-copy">
                <strong>{tr(fn.label)}</strong>
                <span>{tr(fn.description)}</span>
              </span>
              <label className="function-binding-select">
                <select
                  value={effortFor(fn.id)}
                  title={tfr(`只作用于「${fn.label}」的辅助请求`)}
                  onChange={(event) =>
                    setFunctionEffort(fn.id, event.target.value as ReasoningEffort)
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
          ))}
        </div>
      </div>

      <div className="settings-section">
        <h3>{tr('主 AI 工具模式')}</h3>
        <p className="muted small">
          {tr('决定主 AI 能直接看到哪些工具。默认“委托”，最省上下文；“完整”工具全开，最精确但最耗上下文。')}
        </p>
        <div className="skill-mode-list">
          {MODE_OPTIONS.map((option) => {
            const active = settings.toolMode === option.value
            return (
              <button
                key={option.value}
                type="button"
                className={`skill-mode${active ? ' active' : ''}`}
                onClick={() => onChange({ toolMode: option.value })}
              >
                <strong>{tr(option.label)}</strong>
                <span>{tr(option.hint)}</span>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
