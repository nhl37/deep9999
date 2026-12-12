import {
  AUXILIARY_DISABLED_ID,
  AUXILIARY_MODEL_PREFIX,
  MAIN_AI_BINDING_ID
} from './defaults'
import { providerSpec } from './providers'
import type { AppSettings, AuxiliaryFunction, ModelProfile, SkillRuntime } from './types'

/** 按「同供应商 → DeepSeek → 任意云端」顺序找一把可用的 Key。 */
function inheritedKeyFor(settings: AppSettings, profile: ModelProfile): string {
  const candidates = [mainProfileOf(settings), ...auxiliaryProfilesOf(settings)]
  const usable = candidates.filter((item) => !providerSpec(item.provider).local && item.apiKey.trim())
  const same = usable.find((item) => item.provider === profile.provider)
  if (same) {
    return same.apiKey
  }
  const deepseek = usable.find((item) => item.provider === 'deepseek')
  return (deepseek ?? usable[0])?.apiKey ?? ''
}

/** 技能主接口与辅助功能的对应关系：该功能绑定哪个模型，就由谁执行这个技能。 */
export const SKILL_AUX_FUNCTION: Partial<Record<string, AuxiliaryFunction>> = {
  'project-analyzer': 'projectAnalyzer',
  // 旧技能 id 继续指向同一个技能，避免已有用户技能配置失效。
  'buffer-router': 'projectAnalyzer',
  'context-scan': 'projectAnalyzer',
  'project-notes': 'projectNotes',
  'code-locator': 'codeLocating',
  'sub-agent': 'subAgent'
}

export interface AuxBinding {
  kind: 'main' | 'off' | 'delegated'
  profileId?: string
}

/**
 * 解析辅助功能绑定。
 * 'main' 由主 AI 执行；'aux:<id>' 指定模型委托；旧配置的裸模型 id
 * 维持原语义（pro 档主 AI 执行，flash 档委托），避免升级后行为漂移。
 */
export function resolveAuxBinding(settings: AppSettings, fn: AuxiliaryFunction): AuxBinding {
  const value = settings.functionModels[fn]
  if (value === MAIN_AI_BINDING_ID) {
    return { kind: 'main' }
  }
  if (value === AUXILIARY_DISABLED_ID) {
    return { kind: 'off' }
  }
  const explicit = value.startsWith(AUXILIARY_MODEL_PREFIX)
  const id = explicit ? value.slice(AUXILIARY_MODEL_PREFIX.length) : value
  const profile = settings.profiles.find((item) => item.id === id)
  if (!profile) {
    return { kind: 'main' }
  }
  if (!explicit && profile.role === 'pro') {
    return { kind: 'main', profileId: id }
  }
  return { kind: 'delegated', profileId: id }
}

/**
 * 技能的委托方式跟随辅助功能绑定：绑定主 AI 即主 AI 直接执行，
 * 绑定辅助模型即委托；没有辅助功能归属的技能才使用显式运行方式。
 */
export function resolveSkillRuntimeFor(
  skillId: string,
  defaultRuntime: SkillRuntime | undefined,
  settings: AppSettings,
  fixedRuntime?: SkillRuntime
): SkillRuntime {
  if (fixedRuntime) {
    return fixedRuntime
  }
  const fn = SKILL_AUX_FUNCTION[skillId]
  if (fn) {
    // 只有显式选「主 AI」才由主 AI 执行；显式绑定模型一律委托，哪怕它也是主 AI。
    return resolveAuxBinding(settings, fn).kind === 'main' ? 'main' : 'delegated'
  }
  const configured = settings.skillRuntime[skillId]
  if (configured === 'main' || configured === 'delegated') {
    return configured
  }
  return defaultRuntime ?? 'main'
}

/** 该功能是否被用户显式关闭（关闭时不发任何辅助模型请求）。 */
export function isAuxiliaryFunctionDisabled(
  settings: AppSettings,
  fn: AuxiliaryFunction
): boolean {
  return settings.functionModels[fn] === AUXILIARY_DISABLED_ID
}

export function mainProfileOf(settings: AppSettings): ModelProfile {
  // 输入框右下角可直接切换主模型：选中的配置已经填了模型名，就以它为当前主 AI；
  // 空模型名的配置（默认主模型占位）仍按老规则回退到 role === 'pro' 的那一份。
  const selected = settings.profiles.find((profile) => profile.id === settings.selectedProfileId)
  if (selected?.model.trim()) {
    return selected
  }
  return (
    settings.profiles.find(
      (profile) => profile.id === settings.selectedProfileId && profile.role === 'pro'
    ) ??
    settings.profiles.find((profile) => profile.role === 'pro') ??
    settings.profiles[0]
  )
}

export function auxiliaryProfilesOf(settings: AppSettings): ModelProfile[] {
  return settings.profiles.filter((profile) => profile.role === 'flash')
}

/**
 * 模型是否「已配置」：填了模型名，且本地模型或能拿到可用的 Key。
 * 选择框只列这类模型，避免把空模型名、没配 Key 的占位项放进去。
 */
export function isProfileConfigured(settings: AppSettings, profile: ModelProfile): boolean {
  if (!profile.model.trim()) {
    return false
  }
  if (providerSpec(profile.provider).local) {
    return true
  }
  return Boolean(withInheritedApiKey(settings, profile).apiKey.trim())
}

export function configuredProfiles(settings: AppSettings): ModelProfile[] {
  return settings.profiles.filter((profile) => isProfileConfigured(settings, profile))
}

export function effectiveMainProfile(settings: AppSettings): ModelProfile {
  const main = mainProfileOf(settings)
  if (main.model.trim()) {
    return main
  }
  return auxiliaryProfilesOf(settings).find(
    (profile) => !providerSpec(profile.provider).local && profile.model.trim() && profile.apiKey.trim()
  ) ?? main
}

export function profileForFunction(
  settings: AppSettings,
  fn: AuxiliaryFunction
): ModelProfile {
  const binding = resolveAuxBinding(settings, fn)
  if (binding.kind !== 'delegated' || !binding.profileId) {
    return effectiveMainProfile(settings)
  }
  const bound = settings.profiles.find((profile) => profile.id === binding.profileId)
  if (!bound || (bound.role === 'pro' && !bound.model.trim())) {
    return effectiveMainProfile(settings)
  }
  return bound
}

export function activeAuxiliaryProfiles(settings: AppSettings): ModelProfile[] {
  // 只有显式委托的模型才算辅助开销；绑定主 AI 的功能不在这里重复列出。
  const result: ModelProfile[] = []
  const functions: AuxiliaryFunction[] = ['projectAnalyzer', 'projectNotes']
  for (const fn of functions) {
    if (resolveAuxBinding(settings, fn).kind !== 'delegated') {
      continue
    }
    const profile = profileForFunction(settings, fn)
    if (!result.some((item) => item.id === profile.id)) {
      result.push(profile)
    }
  }
  return result
}

export function withInheritedApiKey(settings: AppSettings, profile: ModelProfile): ModelProfile {
  if (providerSpec(profile.provider).local || profile.apiKey.trim()) {
    return profile
  }
  const key = inheritedKeyFor(settings, profile)
  return key ? { ...profile, apiKey: key } : profile
}

export function getMainProfile(settings: AppSettings): ModelProfile {
  const profile = withInheritedApiKey(settings, effectiveMainProfile(settings))
  // 主 AI 的思考强度独立于模型配置：切模型不改这一项，默认高。
  return settings.mainEffort && settings.mainEffort !== profile.reasoningEffort
    ? { ...profile, reasoningEffort: settings.mainEffort }
    : profile
}

export function getFunctionProfile(
  settings: AppSettings,
  fn: AuxiliaryFunction
): ModelProfile {
  const base = withInheritedApiKey(settings, profileForFunction(settings, fn))
  const override = settings.functionEffort?.[fn]
  return override && override !== base.reasoningEffort
    ? { ...base, reasoningEffort: override }
    : base
}

export function cloudFallbackFor(
  settings: AppSettings,
  profile: ModelProfile
): ModelProfile | undefined {
  if (!providerSpec(profile.provider).local) {
    return undefined
  }
  const fallback = effectiveMainProfile(settings)
  // 本地模型失败时回退到任意已配置模型的云端主 AI（原先写死 DeepSeek）。
  if (providerSpec(fallback.provider).local || !fallback.model.trim()) {
    return undefined
  }
  const withKey = withInheritedApiKey(settings, fallback)
  return withKey.apiKey.trim() ? withKey : undefined
}
