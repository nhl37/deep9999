import type { ModelPricing, ModelProvider } from './types'

/**
 * 供应商预设。接口地址与参考模型都集中在这一份表里，设置界面和请求层共用，
 * 避免两处各写一份改漏。
 *
 * 价格只是本机费用展示的估算口径，各家会变，界面上标明「参考价、可改」；
 * 真实花费以厂商账单为准——这也是本应用敢让你抓包对账的前提。
 */
export interface ProviderSpec {
  id: ModelProvider
  label: string
  /** 接口根地址，不含 /chat/completions；请求层拼 /chat/completions，列模型拼 /models。 */
  baseUrl: string
  /** 没拉到模型列表时的常见模型，仅供手选，不保证当前有效。 */
  suggestedModels: string[]
  pricing: ModelPricing
  /** 请求体是否带 DeepSeek 风格的 thinking / reasoning_effort 字段。 */
  supportsThinking: boolean
  /** 是否走本地 Ollama 协议（NDJSON + tool_name），而非 OpenAI SSE。 */
  local: boolean
  /** 是否需要填 API Key。本地模型不需要。 */
  needsKey: boolean
  /** API Key 申请页（只在核实过的供应商上填，界面用它开系统浏览器）。 */
  keyPage?: string
  /** 取得 Key 的分步说明；没有时界面只显示一句通用引导。 */
  keySteps?: string[]
}

const price = (input: number, cached: number, output: number): ModelPricing => ({
  inputPricePerMillion: input,
  cachedInputPricePerMillion: cached,
  outputPricePerMillion: output
})

const ZERO = price(0, 0, 0)

export const PROVIDERS: readonly ProviderSpec[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    // deepseek-chat / deepseek-reasoner 已于 2026-07 下线；当前线上只有 Flash 与 V4 Pro。
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    // 闲时价；高峰 ×2 由每个模型自己的 peakPricing 规则叠加。
    pricing: price(1, 0.02, 4),
    supportsThinking: true,
    local: false,
    needsKey: true,
    keyPage: 'https://platform.deepseek.com/api_keys',
    keySteps: [
      '打开 DeepSeek 开放平台 platform.deepseek.com，用手机号或邮箱注册并登录',
      '在左侧进入「API keys」，点「创建 API key」，名称随意填',
      '复制以 sk- 开头的密钥（只在创建时显示一次，请立即保存）',
      '到「充值」页面充值余额：按量计费，余额为 0 时调用会失败',
      '把密钥粘贴到上方输入框，点右下角「保存」'
    ]
  },
  {
    id: 'qwen',
    label: '通义千问（阿里云百炼）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    suggestedModels: ['qwen3-coder-plus', 'qwen-plus', 'qwen-max', 'qwen-flash'],
    pricing: price(0.8, 0.8, 2),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    suggestedModels: ['glm-4.6', 'glm-4.5-air', 'glm-4-flash'],
    pricing: price(1, 1, 3),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'kimi',
    label: 'Kimi（月之暗面）',
    baseUrl: 'https://api.moonshot.cn/v1',
    suggestedModels: ['kimi-k2', 'kimi-k2-thinking', 'moonshot-v1-8k'],
    pricing: price(2, 2, 8),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'openai',
    label: 'OpenAI / GPT',
    baseUrl: 'https://api.openai.com/v1',
    suggestedModels: ['gpt-5', 'gpt-5-mini', 'gpt-4.1'],
    pricing: price(9, 0.9, 72),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'anthropic',
    label: 'Claude（Anthropic 兼容层）',
    // 官方 OpenAI SDK 兼容端点：https://api.anthropic.com/v1/
    baseUrl: 'https://api.anthropic.com/v1',
    suggestedModels: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
    pricing: price(21, 2.1, 105),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    // 官方 OpenAI 兼容端点：https://generativelanguage.googleapis.com/v1beta/openai
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    suggestedModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
    pricing: price(9, 0.5, 72),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'grok',
    label: 'Grok（xAI）',
    baseUrl: 'https://api.x.ai/v1',
    suggestedModels: ['grok-4', 'grok-3', 'grok-3-mini'],
    pricing: price(14, 3.5, 42),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'meta',
    label: 'Meta Muse Wonder',
    // Meta Model API，OpenAI 兼容：muse-wonder-1.0 / muse-spark-1.3
    baseUrl: 'https://api.meta.ai/v1',
    suggestedModels: ['muse-wonder-1.0', 'muse-spark-1.3'],
    pricing: price(28, 1.4, 140),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'hunyuan',
    label: '腾讯混元',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    suggestedModels: ['hunyuan-turbo', 'hunyuan-pro', 'hunyuan-standard'],
    pricing: price(1, 1, 4),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'doubao',
    label: '豆包（火山方舟）',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    // 火山方舟通常用推理接入点 ID（ep-…），不是模型名，以拉到的列表为准。
    suggestedModels: ['doubao-seed-1-6', 'doubao-pro-32k'],
    pricing: price(0.8, 0.8, 2),
    supportsThinking: false,
    local: false,
    needsKey: true
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434',
    suggestedModels: ['qwen3.5:9b', 'qwen3.5:4b'],
    pricing: ZERO,
    supportsThinking: true,
    local: true,
    needsKey: false
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    baseUrl: '',
    suggestedModels: [],
    pricing: ZERO,
    supportsThinking: false,
    local: false,
    needsKey: true
  }
]

const BY_ID = new Map<ModelProvider, ProviderSpec>(PROVIDERS.map((item) => [item.id, item]))

export function providerSpec(id: ModelProvider): ProviderSpec {
  return BY_ID.get(id) ?? BY_ID.get('deepseek')!
}

export function isKnownProvider(id: unknown): id is ModelProvider {
  return typeof id === 'string' && BY_ID.has(id as ModelProvider)
}

/** 配置的 baseUrl 优先，空则回落到供应商预设。 */
export function effectiveBaseUrl(baseUrl: string | undefined, provider: ModelProvider): string {
  const raw = (baseUrl ?? '').trim()
  return raw || providerSpec(provider).baseUrl
}
