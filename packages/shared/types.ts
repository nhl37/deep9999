import type { BrowserApprovalInput, BrowserSettings, BrowserStatus } from './browser'
export type { BrowserSettings, BrowserStatus } from './browser'

/** 拉取在线模型列表的返回；定义在 shared 以便渲染层与主进程共用。 */
export interface ModelListResult {
  models: string[]
  error?: string
}

export interface ModelPricing {
  inputPricePerMillion: number
  cachedInputPricePerMillion: number
  outputPricePerMillion: number
}

/**
 * 高峰计价：本地时间落在「星期 + 时间段」内时，把单价整体放大若干倍。
 * 只放大不缩小——配置里的单价就是平峰价，高峰按供应商调价往上涨。
 * 只影响记账（当前这一轮的花费），不改用户填的单价。
 */
export interface PeakPricing {
  enabled: boolean
  /** 生效星期，0=周日 … 6=周六（同 Date.getDay()）。 */
  weekdays: number[]
  /** 高峰时段；end 不晚于 start 视为跨零点（22:00–02:00）。 */
  windows: Array<{ start: string; end: string }>
  /** 高峰倍数，2 表示双倍。≤1 等价于不放大。 */
  multiplier: number
}

export type ReasoningEffort = 'disabled' | 'low' | 'medium' | 'high'
export type ModelProvider =
  | 'deepseek'
  | 'ollama'
  | 'qwen'
  | 'glm'
  | 'kimi'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'grok'
  | 'meta'
  | 'hunyuan'
  | 'doubao'
  | 'custom'
export type BufferAction = 'continue' | 'select' | 'new'

/**
 * 缓冲路由的单份候选打分快照。落进该轮的 routing 步骤里，
 * 重启后仍能查到“当时为什么选了这份”，而不是只有内存里的调试日志。
 */
export interface BufferCandidateScore {
  id: string
  title: string
  isCurrent: boolean
  /** 是否是用户刚点开的那份（有锚定托底）。 */
  anchored: boolean
  /** 最终是否被选中。 */
  chosen: boolean
  /** 虚拟的新建候选（不对应真实缓冲）。 */
  isNew?: boolean
  /** 模型给的相关性分（0–10）；短路或未调用模型时缺省。 */
  model?: number
  /** 缓冲内容体量（token）。 */
  tokens: number
  /** 本次涉及文件里该缓冲未读过的 token。 */
  unreadTokens?: number
  /** 压缩成本（token 当量）。 */
  compressCost?: number
  /** 总费用（token 当量）：未读 + 0.6×缓冲 + 压缩；新建另加 20K。 */
  cost?: number
  ageLabel: string
  ageHours: number
  /** 容量折扣（0–1）。 */
  capacityRatio: number
  /** 旧记录字段：本地实质词重合（0–1）。新决策不再使用。 */
  topic?: number
  /** 旧记录字段：追问/指代信号（0/1）。 */
  follow?: number
  /** 旧记录字段：缓冲深度（0–1）。 */
  depth?: number
  /** 旧记录字段：时间扣分。 */
  timePenalty?: number
  /** 旧记录字段：最终分。 */
  score?: number
}

/** 这一轮缓冲路由的完整依据：走哪条路、模型判了什么、每份候选怎么算的。 */
export interface BufferScoring {
  /** 决策路径：模型打分 / 锚定短路 / 明确换话题 / 无历史缓冲 / 路由关闭 … */
  branch: string
  /** 是否真的调用了路由模型。 */
  modelCalled: boolean
  topicShift?: boolean
  continuation?: boolean
  /** 本次压缩判定用的两个时间点（小时），便于事后核对费用。 */
  timepoints?: { t1Hours: number; t2Hours: number }
  candidates: BufferCandidateScore[]
  /** 下面几项是路由模型给出的原始判定，排查时不必再展开原始 JSON。 */
  reason?: string
  /** 用户行为判断选中的主 AI 角色 id（内置 coder/general/ops 或自定义角色）。 */
  answerRole?: AnswerRole
  needScan?: boolean
  /** 用户行为判断给的扫描价值分（0–10），低于 7 分不扫描。 */
  scanScore?: number
  skipReason?: string
  keywords?: string[]
  needVersion?: boolean
  extraLogIndices?: number[]
}

/**
 * 修改方式：confirm = 每次修改前先给 Mermaid 方案与关键节点、等用户确认；
 * auto = 直接分析并修改（写盘弹窗仍按 confirmFileWrites 走）。
 */
export type ModifyMode = 'confirm' | 'auto'
export type ModelRole = 'pro' | 'flash'
/** 界面配色：跟随系统时不写死，由 prefers-color-scheme 决定。 */
export type AppTheme = 'dark' | 'light' | 'system'
export type AppLanguage = 'zh' | 'en'
/** 运行模式：发布模式隐藏调试入口（检索缓冲、AI 调试），调试模式显示。默认发布模式。 */
export type AppMode = 'debug' | 'release'
export type ChatStageName = 'prepare' | 'reason' | 'execute' | 'finalize'
export type ChatStageStatus = 'pending' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled'

export interface ChatStage {
  stage: ChatStageName
  status: ChatStageStatus
  model?: string
  detail?: string
}

export type AuxiliaryFunction =
  | 'projectAnalyzer'
  | 'projectNotes'
  | 'codeLocating'
  | 'subAgent'
export type FunctionModelBindings = Record<AuxiliaryFunction, string>

/** 辅助 AI 一轮里做的事：用户行为判断 / 缓冲路由 / 快速扫描 / 项目笔记整理 / 代码定位 / 子 Agent。 */
export type AuxStepKind = 'keywords' | 'routing' | 'scan' | 'notes' | 'locate' | 'subagent'

/** 系统内置角色 id；自定义角色允许使用任意其它 id。 */
export type BuiltinRoleId = 'coder' | 'general' | 'ops'

/** 主 AI 本轮担任的角色 id：内置角色为 coder / general / ops，也可以是用户自建角色。 */
export type AnswerRole = string

/**
 * 一个可配置角色。内置角色由系统提供默认提示词与工具清单：
 * 工具只读（可查看、不可编辑），提示词可以改；自定义角色两者都可编辑。
 * tools 里的 `*` 表示「当前已开放的全部工具」。
 */
export interface RoleDef {
  id: string
  name: string
  /** 一句话说明，辅助 AI 据此判断该把这一问交给哪个角色。 */
  description: string
  /**
   * 系统提示词：每个语言各一份，发给模型时只用当前界面语言那一份。
   * 当前语言为空时回落到中文，保证只有一个提示词也能正常使用。
   */
  prompts: Record<AppLanguage, string>
  /** 可调用工具名；`*` 表示全部。 */
  tools: string[]
  builtin: boolean
  /** 取消勾选后该角色不参与提示词拼装，也不会被自动选择。 */
  enabled: boolean
  /** 由界面插件提供时记录插件 id；角色跟随插件存在，卸载或停用后自动移除。 */
  pluginId?: string
  /** 插件是否允许用户在宿主里修改该角色；默认只读。 */
  editable?: boolean
}

/** 界面插件清单里声明的角色：安装后由宿主自动载入「角色」设置。 */
export interface UiPluginRole {
  id: string
  name: string
  description?: string
  prompt: string
  promptEn?: string
  tools: string[]
  /** 是否允许用户在宿主里编辑；默认只读。 */
  editable?: boolean
}

/** 插件设置页通过 roles.list 看到的角色（静态声明 + 动态添加）。 */
export interface PluginRoleView {
  id: string
  name: string
  description: string
  prompt: string
  promptEn?: string
  tools: string[]
  editable: boolean
  /** true = 设置页添加的，可删除；false = plugin.json 里声明的。 */
  dynamic: boolean
}

/** 主 AI 的工具可见范围。 */
export type ToolMode = 'full' | 'delegated'

/** 技能运行方式：main = 主 AI 直接控制；delegated = 交给辅助 AI，只暴露主接口。 */
export type SkillRuntime = 'main' | 'delegated'

/** 技能自带工具；qualifiedName 为技能命名空间后的调用名（skillId__name）。 */
export interface SkillToolView {
  name: string
  qualifiedName: string
  kind: 'read' | 'write' | 'browser'
  description: string
  /** 写工具声明的建议目录（相对项目根，空串表示项目根）。 */
  suggestedPaths: string[]
}

/** 技能配置页展示的技能信息。 */
export interface SkillView {
  id: string
  name: string
  description: string
  whenToUse: string
  source: 'builtin' | 'user'
  builtin: boolean
  model: string
  /** 技能可调用的系统工具白名单。 */
  allowedTools: string[]
  inject: boolean
  approved: boolean
  /** 当前运行方式。 */
  runtime: SkillRuntime
  /** 技能声明的默认运行方式。 */
  defaultRuntime: SkillRuntime
  /** 技能的主接口工具（如 delegate_agent）；纯内部能力没有主接口。 */
  entryTool?: string
  /** main 模式下是否额外向主 AI 暴露主接口。 */
  entryVisible: boolean
  /** 固定运行方式的技能不显示委托开关。 */
  fixedRuntime?: SkillRuntime
  /** 技能自带的工具；main 模式下暴露给主 AI，delegated 模式下由技能内部使用。 */
  tools: SkillToolView[]
  /**
   * 触发词。有值表示这些工具只在用户原话命中时才进入主 AI 工具列表，
   * 平时完全不可见——设置页要如实说明，否则用户会以为它一直在那儿。
   */
  triggerKeywords?: string[]
  /** 用户技能的 SKILL.md 绝对路径。 */
  path?: string
}

/** 工具注册表条目。 */
export interface ToolParamView {
  name: string
  /** JSON Schema 里的类型；枚举等复合类型给一个可读摘要。 */
  type: string
  description: string
  required: boolean
}

export interface ToolView {
  name: string
  kind: 'read' | 'write' | 'shell' | 'meta' | 'browser' | 'http' | 'code'
  description: string
  /** 参数说明，直接来自工具 JSON Schema。 */
  parameters?: ToolParamView[]
  /** system = 内置或技能工具；user = 用户自定义；plugin = 插件自带。 */
  source?: 'system' | 'user' | 'plugin'
  /** 插件工具的来源插件 id。 */
  pluginId?: string
  /** 插件工具的来源插件名称，用于工具列表展示。 */
  pluginName?: string
}

export type CustomToolMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** 自定义工具的实现方式：调用 HTTP 接口，或在本地跑一段 JS 代码。 */
export type CustomToolKind = 'http' | 'code'

export interface CustomToolParam {
  name: string
  type: 'string' | 'number' | 'boolean'
  description: string
  required: boolean
}

/**
 * 自定义工具：调用 HTTP 接口，或在本地执行 JS 代码。
 * HTTP 用 `{参数名}` 占位；代码用 args 对象取参数，返回结果交给 AI。
 */
export interface CustomToolDef {
  id: string
  name: string
  description: string
  /** 实现方式；缺省按 http，兼容旧配置。 */
  kind?: CustomToolKind
  /** HTTP 方法（kind=http 时使用）。 */
  method?: CustomToolMethod
  /** URL 模板，可包含 `{参数}` 占位（kind=http 时使用）。 */
  url?: string
  headers?: Record<string, string>
  /** 请求体模板（JSON / 文本），可包含 `{参数}` 占位。 */
  body?: string
  /** 本地 JS 代码（kind=code 时使用）；参数从 args 读取，返回值交给 AI。 */
  code?: string
  /** 超时秒数，1–60；默认 15。 */
  timeoutSec?: number
  /** 显式参数声明；留空时按占位符自动生成 string 参数。 */
  parameters?: CustomToolParam[]
}

/** 插件清单 tools[] 的工具声明（插件安装并启用后生效）。 */
export type UiPluginToolDef = Omit<CustomToolDef, 'id'>

/** 技能自带写工具在某个项目内的目录授权。 */
export interface SkillToolGrant {
  /** 授权目录，相对项目根或 @关联项目/子路径。 */
  paths: string[]
  approvedAt: number
}

/** 技能运行审计记录。 */
export interface SkillAuditView {
  at: string
  runId?: string
  skillId: string
  status: string
  model?: string
  tools?: string[]
  elapsedMs?: number
  detail?: string
}

/** 一轮整理实际写入独立文档的内容，供回答下方点开查看。 */
export interface ProjectNoteTagDigest {
  name: string
  lines: string[]
}

export interface ProjectNoteDigest {
  /** 追加到业务摘要文档的那一句原文；本轮没有新业务结论时为空。 */
  business?: string
  /** 本轮新增的标签（含画面、流程、文件）。 */
  tags?: ProjectNoteTagDigest[]
  /** 旧版会话里的文件备注，只读兼容。 */
  files?: Array<{ path: string; note: string }>
}

/** 普通 QA 点「整理摘要」后的返回值。 */
export interface ManualDigestResult {
  digest: ProjectNoteDigest
  model?: string
  cost?: CostBreakdown
}

export interface AuxStep {
  /** 一轮内唯一，便于后续事件覆盖同一条（如扫描从 running 变 completed）。 */
  id: string
  kind: AuxStepKind
  label: string
  detail: string
  status: 'running' | 'completed' | 'skipped' | 'failed'
  model?: string
  usage?: Usage
  cost?: CostBreakdown
  elapsedMs?: number
  /** 该辅助步骤内部实际调用的工具，折叠展示。 */
  tools?: StoredToolCall[]
  /** 触发该辅助步骤的主 AI 工具调用。 */
  parentToolCallId?: string
  /**
   * 仅项目笔记步骤使用：本轮是否真的往项目信息里写进了内容（业务结论或文件备注）。
   * 为 true，或本轮改过文件但没整理成（changedFiles > 0）时，都在回答下方单独展示一行。
   */
  written?: boolean
  /**
   * 仅项目笔记步骤使用：本轮实际应用的文件改动数。
   * 用来区分「没改文件所以跳过」和「改了文件但没整理成」——后者也要在回答下方留一行。
   */
  changedFiles?: number
  /** 仅项目笔记步骤使用：本轮实际写进项目信息的内容，点开步骤即可查看。 */
  notes?: ProjectNoteDigest
  /** 仅缓冲路由步骤使用：本轮选择依据的完整打分快照，随消息落库。 */
  scoring?: BufferScoring
  /** 仅缓冲路由步骤使用：本轮没有命中任何历史缓冲（首次启动 / 停太久 / 明确新建）。 */
  bufferMiss?: boolean
  /**
   * 归属这一步的子 AI 轮次（对应 AuxTurn.ios 里的 id）。
   * 子 AI 每一轮的「实际输入 / 返回内容」挂在自己参与的步骤里展开，
   * 而不是统一堆在流程尾部——否则看不出第 3 轮是路由发的还是定位发的。
   */
  ioIds?: string[]
  /** 仅用户行为判断步骤使用：本轮最终选定的主 AI 角色名，供消息头流式显示。 */
  answerRoleName?: string
}

/** 辅助 AI 单次模型请求的原始输入输出，供界面折叠查看（不进主 AI 上下文）。 */
export interface AuxIORound {
  /** 本次运行内累计轮次。 */
  round: number
  /**
   * 发给模型的消息。首轮含 system；后续轮只列本轮新增的消息
   * （assistant 的 tool_calls 与 tool 结果），拼起来即完整请求。
   */
  input: string
  /** 模型返回：正文 + 工具调用参数；工具执行结果在下一轮 input 里。 */
  output: string
  model?: string
  cost?: CostBreakdown
}

export interface AuxIO {
  /** runId + 技能 + 轮次，同一 id 重复出现表示覆盖更新。 */
  id: string
  kind: AuxStepKind
  label: string
  rounds: AuxIORound[]
}

/**
 * 一轮问答里辅助 AI 的全部信息。单独挂在 assistant 消息上，
 * 不写进 content / context，避免污染主对话显示与缓冲路由的 transcript。
 */
export interface AuxTurn {
  steps: AuxStep[]
  /** 快速扫描摘要原文，在主消息的思考过程中折叠展示。 */
  scanSummary?: string
  /** 扫描汇总落盘的 userData: 伪路径，可在思考过程中打开查看。 */
  scanReportPath?: string
  /** 辅助模型逐轮原始输入输出，按卡片折叠展示。 */
  ios?: AuxIO[]
  /** 本轮辅助调用的 token 与费用合计。 */
  usage?: Usage
  cost?: CostBreakdown
}

export interface ModelProfile {
  id: string
  role: ModelRole
  provider: ModelProvider
  name: string
  model: string
  apiKey: string
  /** 接口根地址，留空时用供应商预设值。custom 必填。 */
  baseUrl: string
  maxTokens: number
  /**
   * 采样参数，只对主 AI 生效：辅助请求（路由、代码定位、笔记等）不读这些项，
   * 一律走供应商默认（=1），免得把主 AI 的低温度口径带进结构化辅助任务。
   * temperature 有效范围 0–2，topP 有效范围 0–1。
   * temperature/topP 用于「态度严谨」，creative* 用于「思维发散」。
   */
  temperature: number
  topP: number
  creativeTemperature: number
  creativeTopP: number
  reasoningEffort: ReasoningEffort
  pricing: ModelPricing
  /**
   * 高峰计价跟着模型走：同一轮里不同模型按各自规则判定，
   * 供应商只给某个模型涨价时不必改全局。默认关闭。
   */
  peakPricing: PeakPricing
}

/** 从服务端报错里学到的模型容量，撞墙时写入，之后用来提前判断装不装得下。 */
export interface ModelLimitRecord {
  /** 该模型一次请求的输入+输出总窗口（token）。 */
  contextWindow: number
  /** 学到该值的时间（ISO），便于判断是否因模型升级而过期。 */
  learnedAt: string
}

export interface ProjectInfoFilters {
  ignorePaths: string
  ignoreFiles: string
  includeExtensions: string
}

/**
 * 主 AI 最终回答包含哪些小节。成功结果恒包含，因此不设开关；
 * 其余三项决定是否补充对应小节，默认只写遗留点。
 */
export interface OutputFormatSettings {
  /** 改了什么：默认不写。 */
  changes: boolean
  /** 遗留点：默认写。 */
  followUps: boolean
  /** 其他说明：默认不写。 */
  notes: boolean
}

/** 需求列表条目：随手记下、之后点一下填回输入框的一句话。 */
export interface RequirementItem {
  id: string
  text: string
  createdAt: number
}

export interface AppSettings {
  profiles: ModelProfile[]
  selectedProfileId: string
  functionModels: FunctionModelBindings
  /**
   * 功能 → 思考强度覆盖。缺省时跟随绑定模型的 reasoningEffort；
   * 界面上「辅助 AI」页每个功能可直接切换，不影响其他功能共用的模型。
   */
  functionEffort: Partial<Record<AuxiliaryFunction, ReasoningEffort>>
  /**
   * 主 AI 的思考强度。与具体模型配置解耦：换主模型不改这一项，默认高。
   * 辅助功能仍按 functionEffort 或绑定模型的 reasoningEffort 走。
   */
  mainEffort: ReasoningEffort
  /** 全部角色（含内置与自定义）。内置角色可停用、可删除，删除后可用「恢复默认角色」加回。 */
  roles: RoleDef[]
  /** 主 AI 最终回答包含哪些小节；成功结果恒包含。改设定不影响当前缓冲，下一问生效。 */
  outputFormat: OutputFormatSettings
  theme: AppTheme
  language: AppLanguage
  /** 运行模式；发布模式隐藏调试入口。默认 release。 */
  appMode: AppMode
  toolsEnabled: boolean
  /**
   * 写入文件前是否必须由用户确认。默认 true。
   * 用户在修改确认画面勾选「不显示此画面，下次直接修改」后置为 false，
   * 之后的写入直接落盘；可在「设置 → 通用设置」里重新打开确认。
   */
  confirmFileWrites: boolean
  /**
   * 修改方式，默认 confirm：先出方案并等用户确认，确认后的下一轮才动文件；
   * auto 表示直接分析并修改。与 confirmFileWrites 独立：后者只管写盘弹窗。
   */
  modifyMode: ModifyMode
  /** 主 AI 的工具可见范围。 */
  toolMode: ToolMode
  /** 技能 → 自定义工具白名单（覆盖技能声明的 allowedTools）。 */
  skillTools: Record<string, string[]>
  /** 技能 → 运行方式；缺省用技能声明的 defaultRuntime。 */
  skillRuntime: Record<string, SkillRuntime>
  /** main 模式下是否向主 AI 暴露技能主接口；默认不暴露。 */
  skillEntryVisible: Record<string, boolean>
  /** 项目根 → 技能自带写工具授权（qualifiedName → 目录）。 */
  skillToolGrants: Record<string, Record<string, SkillToolGrant>>
  /** 用户自定义工具；插件自带的工具由插件清单提供，不写进设置。 */
  customTools: CustomToolDef[]
  /** 是否向 AI 暴露 run_shell。即使开启，可能编辑或删除文件的命令仍需用户确认。 */
  shellEnabled: boolean
  /** 单条 shell 命令的超时秒数。 */
  shellTimeoutSec: number
  /** 单条 shell 命令返回给 AI 的输出上限（KB，按 stdout+stderr 合计截断）。 */
  shellMaxOutputKB: number
  /** 浏览器技能配置；默认开启，origin 授权按项目保存。 */
  browser: BrowserSettings
  maxToolRounds: number
  /**
   * 费用提醒门槛（元）：主 AI + 辅助 AI 的合计花费每跨过一档就问一次。
   * 0 表示不提醒。
   */
  costAlertYuan: number
  /**
   * 余额报警金额（元）：DeepSeek 账户余额低于该值时报警。
   * 与 costAlertYuan（本次提问累计花费）是两回事；0 表示不报警。
   */
  balanceAlertYuan: number
  /** 单文件读取上限（KB）。只管内存，不管 token；超出的文件只能按区间读。 */
  maxFileReadKB: number
  /** 缓冲文件门槛（KB）：小于它的文件才整份进台账/整份送达。与上传上限是两回事。默认 64KB。 */
  bufferMaxKB: number
  /** 超过这么多行的函数/方法，骨架里再往下钻一层子条目。 */
  outlineDrillMinLines: number
  /**
   * 撞上上下文窗口后，从服务端报错里学到的模型真实窗口。
   * 键是模型名，下次同一模型先用它判断，不必再撞一次。
   */
  modelLimits: Record<string, ModelLimitRecord>
  verboseSse: boolean
  /**
   * 手动指定的 git 可执行文件绝对路径。缺省表示自动查找（自带 → 系统 PATH）。
   * 手动指定用于用户自己装了便携版、或系统里有多个 git 的场合。
   */
  gitPath?: string
  /** 本地 Ollama 部署选择的模型；升级软件时可以提高此默认值。 */
  ollamaModel: string
  recentProject: string | null
  openedProjects: string[]
  /**
   * 每个项目上次停留的缓冲：项目根目录 → 会话 id。
   * 空字符串表示用户主动新建了空白缓冲（下次进入该项目仍保持空白）；缺失则回退到最近更新的缓冲。
   */
  lastSessions: Record<string, string>
  /**
   * 项目根目录 → 需求列表。**已弃用**：只用于旧数据一次性迁移。
   * 条目现在独立落在 userData/requirements.json，不再随设置整份覆盖保存。
   */
  requirementsByProject: Record<string, RequirementItem[]>
  /** 项目根目录 → 关联项目列表，随项目状态一起持久化。 */
  projectAssociations: Record<string, ProjectAssociation[]>
  projectInfo: ProjectInfoFilters
  /**
   * 写权限目录：项目根目录 → 允许 AI 写入的目录列表。
   * 值可以是相对该项目根的路径，也可以是绝对路径（用于跨项目写入）。读取不受此限制。
   */
  writeAllowPathsByProject: Record<string, string[]>
}

/** 结构骨架条目：与 core 的 outline 结果同构，跨进程只传面板要用的字段。 */
export interface ProjectOutlineSymbol {
  kind: 'class' | 'method' | 'function' | 'field' | 'section'
  name: string
  start: number
  end: number
  owner?: string
  detail?: string
  /** 超长符号往下钻出的子条目（例如一个 ipcMain.handle 通道）。 */
  children?: Array<{ label: string; line: number }>
  childTotal?: number
}

export interface ProjectOutlineView {
  path: string
  totalLines: number
  status: 'ok' | 'unsupported' | 'empty' | 'too-large'
  symbols: ProjectOutlineSymbol[]
  /** 解析不出结构时的说明；ok 时为空。 */
  message?: string
}

/** 文件之间的关系边：source 里调用了 target 里的 symbols。 */
export interface ProjectFileGraphEdge {
  source: string
  target: string
  symbols: string[]
}

export interface ProjectFileGraphView {
  path: string
  edges: ProjectFileGraphEdge[]
  /** 该文件里参与索引的定义数。 */
  symbols: number
  languages: string[]
  failures: string[]
}

/** 调用传导树的一个节点。 */
export interface ProjectChainBranch {
  name: string
  file: string
  start: number
  end: number
  children: ProjectChainBranch[]
}

export interface ProjectSymbolChain {
  symbol: string
  status: 'ok' | 'high-frequency' | 'unresolved' | 'no-def'
  /** 该符号被调用的次数（不含定义处）。 */
  callCount: number
  root: ProjectChainBranch | null
  /** 项目信息「业务摘要」里与这个符号/文件相关的条目。 */
  business: string[]
}

/** 某个文件的一条历史修改记录，附带产生它的问答。 */
export interface ProjectFileHistoryEntry {
  id: string
  /** 被改动的文件（相对项目根）：归档索引按它查，不依赖会话当前状态。 */
  path: string
  sessionId: string
  sessionTitle: string
  /** 触发这次修改的用户提问。 */
  question: string
  /** 该轮回答的开头，用于确认改了什么。 */
  answer: string
  /** AI 给这次修改的功能描述（需求名）。 */
  intent?: string
  reason?: string
  status: StoredFileChangeStatus
  at: number
  /** 该次修改记录到的版本 ID；旧记录可能没有，没有时无法跳到左侧版本列表。 */
  versionId?: string
  /** 补丁条数。 */
  edits: number
  /** 内容行数变化（正为增加）。 */
  lines: number
}

export interface ProjectInfoUpdateResult {
  path: string
  fileCount: number
  directoryCount: number
  generatedAt: string
  content: string
  characterCount: number
  estimatedTokens: number
  inputPricePerMillion: number
  cachedInputPricePerMillion: number
  estimatedCost: number
  estimatedCachedCost: number
}

/** 文件新增/删除后主进程自动重建清单时推给界面的事件。 */
export interface ProjectInfoUpdatedEvent {
  root: string
  result: ProjectInfoUpdateResult
}

/* ── 测试计划：按项目检测可用测试手段 ───────────────────────────
 * 检测与选择全部在本地完成，不调用模型；.aitest/plan.json 是用户可改的权威配置。
 */

export type TestSurface = 'logic' | 'ui' | 'ipc-api' | 'http' | 'db' | 'logs' | 'config' | 'build'

export type TestCostTier = 'zero' | 'service' | 'model'

export type TestTemplate =
  | 'electron'
  | 'node-service'
  | 'web-frontend'
  | 'java-service'
  | 'python'
  | 'go'
  | 'android'
  | 'ios'
  | 'harmony'
  | 'library'
  | 'unknown'

export type TestPlatform = 'android' | 'ios' | 'harmony'

export interface TestCommandSet {
  typecheck?: string
  build?: string
  unit?: string
  e2e?: string
}

/**
 * 关联项目工具链：当前项目缺本地 node_modules 时（如库包 deep9999-core 依赖宿主 desktop 的工具链），
 * 从关联项目的 node_modules/.bin 取可执行文件。执行时把 binDir 前置到 PATH（语义 B），
 * 并把 typecheck 等命令重定向到关联项目（语义 A，其 tsconfig 通常 include 了当前项目源码）。
 */
export interface TestToolchain {
  /** 关联项目相对当前根的路径，如 ../deep9999/desktop（用于 cd 前缀与展示）。 */
  rel: string
  /** 关联项目的 node_modules/.bin 绝对路径，执行时注入 PATH 最前。 */
  binDir: string
  /** 检测理由，展示用。 */
  reason?: string
}

export interface TestServiceConfig {
  name: string
  start: string
  health?: string
}

export interface TestLogSource {
  name: string
  /** 项目内相对路径，或 `userData:xxx` 伪路径。 */
  path: string
  /** 必须命中的正则。 */
  expect?: string[]
  /** 不允许出现的正则（例如缓存告警）。 */
  absent?: string[]
}

export interface TestProfile {
  template: TestTemplate
  languages: string[]
  /** 检测到的移动端平台；与 template 解耦，React Native 等项目可同时有 node 与 android。 */
  platforms?: TestPlatform[]
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'maven' | 'gradle' | 'pip' | 'go' | 'hvigor' | 'swift'
  harnesses: string[]
  commands: TestCommandSet
  /** 当前项目缺本地工具链时检测到的关联项目工具链（自动检测，不落盘也生效）。 */
  toolchain?: TestToolchain
  logSources: string[]
  manifestHash: string
  detectedAt: string
}

/**
 * 最终结果断言：只看运行后的真实效果，与代码路径无关。
 * 窗口状态只有主进程知道，仅对暴露结果桥的 Electron 应用（经自查启动的 Deep9999）生效。
 */
export interface TestResultExpectations {
  window?: {
    fullscreen?: boolean
    maximized?: boolean
  }
  /** 首屏断言，与 run_verify 的 page.expect / page.expectText / page.absentText 同名同义。 */
  page?: {
    expect?: string[]
    expectText?: string[]
    absentText?: string[]
  }
}

export interface TestPlanFile {
  version: 1
  template: TestTemplate
  manifestHash: string
  commands: TestCommandSet
  /** 关联项目工具链（持久化）；执行时 plan.toolchain 优先于检测结果。 */
  toolchain?: TestToolchain
  services: TestServiceConfig[]
  logs: TestLogSource[]
  /** 持久化的最终结果断言，跑页面自查时与工具参数合并。 */
  result?: TestResultExpectations
  disabled: string[]
  generatedAt: string
}

export interface TestPlanStep {
  id: 'build' | 'unit' | 'e2e' | 'page' | 'browser' | 'device' | 'http-smoke' | 'log-assert'
  title: string
  command?: string
  /** 执行方式：省略表示跑 command；page = 应用内页面自查；browser = 浏览器流程回放；device = 模拟器/真机验证。 */
  runner?: 'page' | 'browser' | 'device'
  /** device 步骤的目标平台；省略按 Android 处理。 */
  platform?: TestPlatform
  /** 这一步是否真的产出了可运行的构建产物（类型检查 tsc --noEmit 不算）。 */
  produces?: boolean
  surfaces: TestSurface[]
  cost: TestCostTier
  status: 'ready' | 'manual' | 'disabled'
  reason: string
  detail?: string
}

export interface TestProfileView {
  profile: TestProfile
  plan: TestPlanFile
  planPath: string
  hasPlanFile: boolean
  /** 项目 manifest 变了，当前配置可能过期（只提示，不自动覆盖）。 */
  stale: boolean
}

export interface TestRunStepResult {
  id: string
  status: 'passed' | 'failed' | 'skipped'
  exitCode?: number | null
  elapsedMs?: number
  detail?: string
  outputTail?: string
  /** 设备验证等步骤的逐条用例结果，供界面展开查看。 */
  cases?: Array<{ name: string; status: 'passed' | 'failed' | 'skipped'; message?: string }>
}

export interface TestRunSummary {
  runId: string
  root: string
  startedAt: string
  finishedAt: string
  artifactDir: string
  results: TestRunStepResult[]
}

/** AI 根据实际失败现场生成的手动操作步骤，只用于界面展示，不写进消息正文。 */
export interface ManualGuide {
  stepId?: string
  title: string
  steps: string[]
  note?: string
}

export type TestRunEvent =
  | { root: string; runId: string; phase: 'step-start'; stepId: string; title: string }
  | { root: string; runId: string; phase: 'step-output'; stepId: string; output: string }
  | { root: string; runId: string; phase: 'step-done'; stepId: string; result: TestRunStepResult }
  | { root: string; phase: 'manual-guide'; stepId: string; guide: ManualGuide }
  | { root: string; runId: string; phase: 'done'; summary: TestRunSummary }

export interface ToolCall {
  id: string
  name: string
  arguments: string
}

/** 下载类工具的实时进度；失败时 reason 说明中断原因。 */
export interface ToolProgress {
  phase: 'download'
  downloadedBytes: number
  totalBytes?: number
  percent?: number
  speedBytesPerSec?: number
  /** 本次从哪个字节继续；0 或省略表示从头下载。 */
  resumedFrom?: number
  /** 中断原因（超时、用户停止、HTTP 错误等）；完成时为 undefined。 */
  reason?: string
}

/**
 * 一次工具结果实际送达的文件形态。落盘后，下一轮重放时能判断
 * 「缓冲里有没有这个文件的骨架/整份」，不用再嗅探渲染后的文本。
 * range 只是区间正文，不算骨架也不算整份。
 */
export interface DeliveredFile {
  path: string
  kind: 'whole' | 'outline' | 'range'
  /** 送达时刻该文件的整份 sha256，用于和当前文件比对是否改过。 */
  hash?: string
  /** 送达时所属项目根目录；台账 key 靠它区分同名文件（关联项目）。 */
  root?: string
  /** kind='range' 时该区块覆盖的行区间，供台账按区块粒度记新鲜度。 */
  range?: { start: number; end: number }
}

/** 台账里的一块送达记录：整份/骨架记时间，区块额外记行区间。 */
export interface LedgerForm {
  whole?: number
  outline?: number
  blocks: Array<{ start: number; end: number; updatedAt: number }>
}

/**
 * 会话级文件台账：按 `<root>|<path>` 记当前缓冲里读过的文件形态、入库 hash 与时间。
 * 压缩会清空台账：压缩后工具正文已从缓冲移除，旧 hash 不再代表缓冲内容。
 * 复用缓冲时逐条比对 hash，任一文件与实际内容不一致就整体压缩。
 */
export interface LedgerFile {
  hash: string
  updatedAt: number
  forms: LedgerForm
}

export type FileLedger = Record<string, LedgerFile>

export interface StoredToolCall {
  callId: string
  name: string
  arguments: string
  status: 'running' | 'finished' | 'skipped'
  result?: string
  success?: boolean
  elapsedMs?: number
  /**
   * read_file 是否整份返回了文件。由读取函数算出后落盘，用于读追踪去重
   * 与重放时的单条预算——不要再靠正则嗅探渲染后的文本。
   */
  wholeFile?: boolean
  /** 本次结果实际送达了哪些文件的什么形态；老会话没有此字段。 */
  delivered?: DeliveredFile[]
}

export interface CostBreakdown {
  model: string
  pricing: ModelPricing
  /**
   * 实际计价倍数（1 省略）。有值时金额 = tokens × 单价 × 倍数，
   * 界面据此解释「为什么金额和单价算出来的不一样」。
   */
  multiplier?: number
  inputCost: number
  outputCost: number
  totalCost: number
}

export interface ModelCallDetail {
  sequence: number
  kind:
    | 'keywords'
    | 'router'
    | 'context-scan'
    | 'assistant'
    | 'project-info'
    | 'locate'
    | 'subagent'
  role?: ModelRole
  round: number
  toolNames: string[]
  /** 该次模型调用产生的工具调用 ID，旧会话可能为空。 */
  toolCallIds: string[]
  /** 触发该辅助模型调用的主 AI 工具调用。 */
  parentToolCallId?: string
  usage: Usage
  cost: CostBreakdown
  elapsedMs: number
  finishReason: string
}

interface ChatAttachmentBase {
  id: string
  name: string
  /** 磁盘绝对路径，用于追溯来源。 */
  path: string
  /** 相对项目根目录的路径（项目外文件为文件名），用于界面展示。 */
  displayPath: string
  /** 原始文件字节数。 */
  size: number
}

/** 文本附件：正文并入 context，与「附上当前文件」走同一条链路。 */
export interface ChatAttachmentText extends ChatAttachmentBase {
  kind: 'text'
  content: string
  truncated: boolean
}

/** 图片附件：deepseek-flash 原生视觉输入，压缩后以 base64 data URL 发给模型。 */
export interface ChatAttachmentImage extends ChatAttachmentBase {
  kind: 'image'
  mimeType: string
  /** 压缩后的图片字节（base64，无 data URL 前缀）。 */
  base64: string
  width: number
  height: number
  /** 是否经过压缩（用于界面提示）。 */
  resized: boolean
}

export type ChatAttachment = ChatAttachmentText | ChatAttachmentImage

/** 会话里只保存元信息：文本正文已在 context 中、图片正文单独存 images，避免重复落库。 */
export type ChatAttachmentMeta =
  | Omit<ChatAttachmentText, 'content'>
  | Omit<ChatAttachmentImage, 'base64'>

export interface AttachmentReadResult {
  attachments: ChatAttachment[]
  /** 无法作为附件读取的文件及原因。 */
  errors: string[]
}

export type StoredFileChangeStatus = 'applied' | 'skipped' | 'failed'

/** 文件写入前后的真实磁盘快照，用于版本回滚与对比。 */
export interface FileSnapshot {
  before: string
  after: string
  existedBefore: boolean
  existedAfter: boolean
}

export interface StoredFileChange {
  id: string
  projectRoot: string
  kind: 'write_file' | 'patch_file'
  path: string
  oldContent: string
  newContent: string
  edits?: FilePatchEdit[]
  /**
   * 这次改动属于哪个需求（≤16 字名词短语）。同一需求多次写盘应为同一个词：
   * 提交时按它分组，回滚时按它检索。旧会话没有该字段。
   */
  intent?: string
  reason?: string
  status: StoredFileChangeStatus
  error?: string
  /** 写入时采集的真实前后内容；旧会话可能没有该字段。 */
  snapshot?: FileSnapshot
  /** 该次修改被记录到的版本 ID。 */
  versionId?: string
}

/**
 * chat=问答写入；manual=用户点「补充修改」；rollback=回滚；
 * external=写盘前发现工作区有 AI 之外的改动（用户手改、其他工具改）。
 */
export type VersionKind = 'chat' | 'manual' | 'rollback' | 'external'

export interface VersionFile {
  path: string
  before: string
  after: string
  existedBefore: boolean
  existedAfter: boolean
  reason?: string
}

/** 一次问答（或一次回滚）产生的版本快照。 */
export interface FileVersion {
  id: string
  projectRoot: string
  sessionId: string | null
  runId: string | null
  question: string
  createdAt: number
  kind: VersionKind
  sourceVersionId?: string
  /** AI 给这一轮修改的需求名（功能描述）；旧版本没有记录时为 undefined。 */
  intent?: string
  /** 稳定 v 序号（vN 里的 N），没有该字段时界面不显示 v 号。 */
  ordinal?: number
  files: VersionFile[]
}

export interface VersionRollbackRequest {
  versionId: string
  /** 省略表示回滚该版本的全部文件。 */
  paths?: string[]
  target: 'before' | 'after'
}

export interface VersionRollbackResult {
  versionId: string
  target: 'before' | 'after'
  restoredPaths: string[]
  deletedPaths: string[]
  rollbackVersionId: string
}

/** 对单条文件修改记录直接回滚，兼容升级前没有 versionId 的旧会话。 */
export interface VersionSnapshotRollbackRequest {
  projectRoot: string
  path: string
  before: string
  after: string
  existedBefore: boolean
  existedAfter: boolean
  target: 'before' | 'after'
  question?: string
}

/** 一次性回滚一次回答中的多个文件，生成一个新版本。 */
export interface VersionSnapshotsRollbackRequest {
  projectRoot: string
  target: 'before' | 'after'
  files: Array<{
    path: string
    before: string
    after: string
    existedBefore: boolean
    existedAfter: boolean
  }>
  question?: string
}

/**
 * 全项目对比里单个文件的状态。
 * same=一致；modified=改过；deleted=该版本有、磁盘上没了；added=该版本没有、磁盘上有；
 * unrecorded=该版本没记录这个文件（独立版本仓库只存 AI 改过的文件）。
 */
export type ProjectCompareStatus = 'same' | 'modified' | 'deleted' | 'added' | 'unrecorded'

/**
 * 对比范围。
 * software=只看软件自己碰过的文件（老仓库里已有的文件不参与）；project=整个项目。
 */
export type ProjectCompareScope = 'software' | 'project'

export interface ProjectCompareEntry {
  path: string
  status: ProjectCompareStatus
  /** 该版本提交里是否存在这个文件。 */
  baselineExisted: boolean
  /** 当前磁盘上是否存在这个文件。 */
  currentExisted: boolean
  /** 是否在本版本自己的改动清单里。 */
  touchedByVersion: boolean
}

export interface ProjectCompareListResult {
  versionId: string
  /** 本次用的对比范围。 */
  scope: ProjectCompareScope
  /** 软件截至该版本碰过的文件数（software 范围的上限）。 */
  softwareFileCount: number
  /** 按状态排序的全部文件（超过上限时截断）。 */
  entries: ProjectCompareEntry[]
  counts: Record<ProjectCompareStatus, number>
  /** false 表示基准不是全项目快照（独立版本仓库），未记录的文件无法对比。 */
  baselineComplete: boolean
  /** 文件太多时只回了前一批。 */
  truncated: boolean
}

export interface ProjectCompareFileResult {
  path: string
  /** 该版本提交里的内容（不存在时为空串）。 */
  baselineContent: string
  baselineExisted: boolean
  currentContent: string
  currentExisted: boolean
}

/** 点选某个选项前要先做的权限动作：把只读关联项目改成可写。 */
export interface AskWriteTarget {
  /** 当前项目根目录：写回它名下的关联记录。 */
  projectRoot: string
  /** 要改为可写的关联项目根目录。 */
  targetRoot: string
  /** 关联项目名，只用于提示文案。 */
  label: string
}

/** ask_user 的单个问题。 */
export interface AskUserQuestion {
  question: string
  options: string[]
  /**
   * 这道题需要先开写权限时带上：界面点选确认选项就把该关联项目改为可写，
   * 选中后仍等用户按发送，发送时不再被写权限预检拦下。
   */
  writeTarget?: AskWriteTarget
  /**
   * 写文件确认题：`true` 表示第一个选项是「确认动作」；数组表示这些序号
   * （1-based，对应 options 的顺序）都是确认动作，例如 `[1, 2]`。
   * 界面只有在用户点选确认选项时，才把 writeConfirmed=true 随下一条消息发回；
   * 引擎没有这个参数会直接拒绝 file_write_patch / file_write_full。
   */
  confirmWrite?: boolean | number[]
}

/**
 * ask_user 的整轮提问。`questions` 是完整列表；`question`/`options` 保留第一个问题，
 * 兼容只存单问题的旧会话与旧调用方。
 */
export interface AskUserPrompt extends AskUserQuestion {
  questions?: AskUserQuestion[]
}

/**
 * 一条请求消息的指纹。只存 hash、长度和开头几十个字，不存全文：
 * 会话几百轮，存全文会让 sessions.json 膨胀几 MB，而对比需要的只是「哪一条变了」。
 */
export interface RequestSnapshotLine {
  role: string
  chars: number
  hash: string
  /** 打头几十个字，供人眼一眼认出是哪一条。 */
  head: string
}

/**
 * 主 AI 某一轮真正发给模型的 messages 快照。
 *
 * 以前没有任何地方保存过「实际发出去的内容」——`AuxIORound.input` 只记辅助 AI 的轮次，
 * 主 AI 的 messages 组装完就发走了。没有这份快照，就无从回答「缓冲从哪一条断开的」。
 */
export interface RequestSnapshot {
  /** 这份快照属于哪一份缓冲。 */
  sessionId: string
  model: string
  createdAt: number
  /** 系统提示单独一份：它变了就是工具定义 / 项目信息 / 提示词被改过。 */
  system: RequestSnapshotLine
  /** 之后每一条消息，顺序与真实请求逐字一致。 */
  lines: RequestSnapshotLine[]
  /**
   * 请求原文文件 id：`userData/requests/<sessionId>/<archiveId>.json`。
   * 全文独立落盘，会话文件里只留这个短字符串；老轮次没有。
   */
  archiveId?: string
}

/** 原文里的一段内容：图片只留占位，绝不存 base64。 */
export interface RequestArchivePart {
  type: string
  text?: string
  /** 图片占位，形如 `<image 123KB>`。 */
  image?: string
}

/** 原文里的一条消息：tool_calls / tool_call_id / reasoning_content 一个都不能少。 */
export interface RequestArchiveMessage {
  role: string
  content: string | null | RequestArchivePart[]
  tool_calls?: { id?: string; type?: string; function?: { name?: string; arguments?: string } }[]
  tool_call_id?: string
  reasoning_content?: string
}

/** 原文里的一份工具定义。 */
export interface RequestArchiveTool {
  type?: string
  function?: { name?: string; description?: string; parameters?: unknown }
}

/**
 * 一次真实请求的完整原文。
 *
 * 为什么不在 sessions.json 里：首轮请求常见 40~80KB，几百轮就是几十 MB；
 * 而它只在用户点「看原文」时才需要，所以按需读独立文件。
 */
export interface RequestArchive {
  sessionId: string
  runId: string
  model: string
  createdAt: number
  /** 系统提示全文。 */
  system: string
  /** 本轮真实发送的工具定义。 */
  tools: RequestArchiveTool[]
  /** system 之后的每一条消息，顺序与请求逐字一致。 */
  messages: RequestArchiveMessage[]
  chars: number
}

/** 缓冲对比里的一行：本轮与上一轮同位置的消息对照。 */
export interface BufferDiffRow {
  index: number
  role: string
  chars: number
  hash: string
  head: string
  prev?: RequestSnapshotLine
  changed: boolean
}

/** 缓冲对比里的一轮：一条 assistant 消息对应一次真实请求。 */
export interface BufferDiffTurn {
  messageId: string
  createdAt: number
  model: string
  /** 这一轮请求原文的文件 id；老轮次没有，界面就不显示「看原文」。 */
  archiveId?: string
  systemHash: string
  lineCount: number
  chars: number
  /**
   * 与上一轮相比的断点性质：
   * first=没有上一轮可比；same=完全一致；system=系统提示变了；
   * line=第 N 条历史内容变了；count=条数变了；buffer=两份缓冲的快照。
   */
  verdict: 'first' | 'same' | 'system' | 'line' | 'count' | 'buffer'
  /** 断在第几条：0 = 系统提示，1 起为历史消息序号。 */
  breakAt?: number
  /** 一句话结论，界面上直接显示。 */
  detail: string
  rows: BufferDiffRow[]
}

/**
 * 一轮真实请求的规模变化。
 *
 * 逐条快照是后加的字段，老会话补不回来；但每轮的 promptTokens 历来就落库。
 * 前缀接上时「本轮 ≈ 上一轮 + 本轮新增」，一旦变小或增幅远小于新增，就是断点。
 */
export interface BufferTokenPoint {
  /** 第几轮（0 起，按 assistant 消息顺序）。 */
  index: number
  messageId: string
  createdAt: number
  /** 那一条回答里第 1 轮模型调用真实返回的 promptTokens（整份请求大小）。 */
  promptTokens: number
  /** 比上一轮多出来的 token；第一轮等于它的整份大小。 */
  delta: number
  /** 本轮新增内容估算的 token（上一条回答之后那几条用户消息）。 */
  addedTokens: number
  /** 判定：这一轮很可能没接上上一轮的整份历史。 */
  suspect: boolean
  /** 一句话结论，界面上直接显示。 */
  detail: string
}

export interface BufferDiffResult {
  sessionId: string
  title: string
  turns: BufferDiffTurn[]
  /** 每轮真实请求大小；即使 turns 为空（老会话）也仍然有值。 */
  tokenSeries: BufferTokenPoint[]
  /** 用户点开的那条消息落在第几轮（0 起）；找不到为 null。 */
  focusIndex: number | null
  /** 既没有快照也没有 token 记录：什么都比不了。 */
  empty: boolean
}

/**
 * 文本对比里的一行。
 *
 * same=左右都有且相同；del=只有上一份有（这一轮删了）；add=只有最新这份有（这轮多了）；
 * skip=中间连续相同的 N 行被折叠，不参与展示。
 */
export interface LineDiffRow {
  type: 'same' | 'del' | 'add' | 'skip'
  /** 左侧（上一次请求）行号，1 起；没有则 null。 */
  leftNo: number | null
  rightNo: number | null
  text: string
  /**
   * skip 行：被折叠掉的行在左右两侧覆盖的行号区间（含首尾）。
   * 没有它就只剩一句「相同 N 行」，界面上看不出中间藏了几轮对话。
   */
  skipLeft?: [number, number]
  skipRight?: [number, number]
}

export interface LineDiffStats {
  same: number
  del: number
  add: number
  /** 第一处差异在左右各自的第几行（1 起）；完全一致时两个都为 null。 */
  firstLeft: number | null
  firstRight: number | null
}

export interface LineDiffResult {
  rows: LineDiffRow[]
  stats: LineDiffStats
}

/**
 * 左侧历史缓冲里最后一条 assistant —— 上一轮的产出。
 * 它在本轮才第一次整体发给模型（上一轮请求时还不存在），所以是本轮新增计价的大头。
 */
export interface RequestCarriedTurn {
  /** 段标记，形如 `msg[8] assistant`。 */
  band: string
  lines: number
  chars: number
  /** 在左栏占的行号区间（1 起，含首尾），面板据此插一条「以下就是这段」的分隔。 */
  from: number
  to: number
}

/** 逐行文本对比：左=本次发送前的历史缓冲，右=本次请求 + 本轮回答（下一轮原样带上）。 */
export interface RequestTextPair {
  sessionId: string
  left: RequestTextSide
  right: RequestTextSide
  /** 上一轮产出；第一次提问（历史里还没有回答）时为 null。 */
  carried: RequestCarriedTurn | null
  /**
   * 左右两份之间隔了几轮回答：0 或 1 = 相邻两轮；大于 1 说明中间有轮次没留请求快照
   * （失败 / 停止的轮次不写快照），此时左侧并不是「上一轮」。
   */
  gapTurns: number
  /** 第一处差异落在哪一段，形如 `system` / `tools` / `msg[7] assistant`；完全一致为 null。 */
  firstAt: string | null
  diff: LineDiffResult
  /** 上一次请求的完整行（system + tools + 每条消息），不折叠、不裁行，供「原始全文」页签逐行展示。 */
  leftFull: string[]
  /** 最新一次请求 + 本轮回答的完整行，同上。 */
  rightFull: string[]
  /** 本轮缓冲路由结论：沿用 / 新建 / 切换到哪份。老消息没有这一步时为 null。 */
  routing?: RequestRoutingNote | null
}

/** 本轮路由结论的摘要，只给界面一行提示，完整打分仍在辅助步骤里。 */
export interface RequestRoutingNote {
  action: BufferAction
  /** 决策路径，如「模型打分」「回答上一轮的确认选项」。 */
  branch: string
  /** 辅助步骤给的一句话，如「切换到「X」」。 */
  detail: string
  reason?: string
  chosenTitle?: string
  chosenTokens?: number
}

export interface RequestTextSide {
  archiveId: string
  createdAt: number
  model: string
  /** 摊平成文本后的行数。 */
  lines: number
  /** 原始字符数，用来一眼看出请求膨胀了多少。 */
  chars: number
  /**
   * 摊平后的真实字符数（system + 工具定义 + 每条消息，含 tool_calls / reasoning）。
   * chars 只统计各段签名，不含工具定义，会和行数对不上，所以面板用这个口径。
   */
  textChars: number
  /** 这份请求里 messages 的条数（不含 system 与工具定义）。 */
  messageCount: number
  /** 第一条 / 最后一条消息的段标记，形如 `msg[1] user`；没有消息时为 null。 */
  firstBand: string | null
  lastBand: string | null
  /** 这是本会话第几份带原文的请求（1 起）。 */
  turnIndex: number
}

/** 工具往返里的一条消息，按真实发送顺序保存。 */
export interface StoredToolFlowMessage {
  role: 'assistant' | 'tool'
  content: string
  /** assistant：思考原文，思考模式的工具调用回传时必须带上。 */
  reasoning?: string
  /** assistant：本轮发起的工具调用。 */
  toolCalls?: Array<{ id: string; name: string; arguments: string }>
  /** tool：对应的工具调用 id。 */
  toolCallId?: string
}

export interface StoredMessage {
  role: 'user' | 'assistant'
  content: string
  /**
   * 发送时附带的额外上下文（例如"当前文件"内容）。单独保存而不是拼进 content，
   * 这样界面上仍只显示用户输入，而重建历史时又能还原成与上一轮完全一致的请求内容，
   * 否则这段内容会在下一轮消失，导致上下文缓存从该位置开始全部失效。
   */
  context?: string
  /**
   * 这条用户消息当时带了「本轮已授权」尾巴。尾巴只拼进请求、不显示给用户，
   * 但下一轮重建历史必须原样补回，否则该消息尾部 47 tok 起的前缀缓存全部失效。
   */
  writeConfirmed?: boolean
  /** 本条消息携带的附件元信息。 */
  attachmentMeta?: ChatAttachmentMeta[]
  /** 图片附件的正文，历史重建时需要原样再发给模型。 */
  images?: ChatAttachmentImage[]
  reasoning?: string
  /** 回答这一轮主 AI 担任的角色 id / 名称；只用于界面显示标题，老消息没有。 */
  roleId?: string
  roleName?: string
  createdAt: number
  tools?: StoredToolCall[]
  /**
   * 老版本把工具记录折成文本存在这里，保留只为兼容旧会话，不再参与发送。
   */
  replay?: string
  /**
   * 本轮工具往返原文（assistant tool_calls + tool 结果），按调用位置保存。
   * 下一轮重建历史时原样放回正文之前，工具结果仍在前缀里，命中缓存且不必重读。
   * 老会话没有此字段，退回只发正文。
   */
  toolFlow?: StoredToolFlowMessage[]
  fileChanges?: StoredFileChange[]
  usage?: Usage
  cost?: CostBreakdown
  modelCalls?: ModelCallDetail[]
  stages?: ChatStage[]
  /** 辅助 AI 的步骤与摘要，合并展示在主消息的思考和工具调用流中。 */
  aux?: AuxTurn
  /** 本轮 AI 以提问结束时的问题与候选答案，界面渲染成可点选项。 */
  askUser?: AskUserPrompt
  finishReason?: string
  status?: 'completed' | 'failed' | 'cancelled'
  error?: string
  /** 本轮真实发出的请求快照，用于「对比缓冲」查出断点。老消息没有这个字段。 */
  requestSnapshot?: RequestSnapshot
}

/** 子 AI 检索缓冲的一条轮次：过滤 / 补词定位 / 关键字本地检索 / 复用扫描结果。 */
export interface RetrievalRound {
  phase: 'filter' | 'supply' | 'keyword' | 'cache'
  /** 完整请求文本（关键字模式没有模型请求，这里是工具入参原文）。 */
  input: string
  /** 模型原始返回或本地检索返回。 */
  output: string
  model?: string
  elapsedMs?: number
  cost?: CostBreakdown
}

/**
 * 子 AI 检索缓冲的一条记录：主 AI 在一个缓冲里每次调用智能搜索就追加一条。
 *
 * 只增不改，原始请求与返回全部保留，供界面按次回看和对比。
 */
export interface RetrievalRecord {
  id: string
  sessionId: string
  projectRoot: string | null
  createdAt: number
  mode: 'keyword' | 'semantic'
  query: string
  keywords: string[]
  scope: string
  regex: boolean
  caseSensitive: boolean
  rounds: RetrievalRound[]
  /** 最终交给主 AI 的检索结果原文。 */
  result: string
  /** 语义模式收敛出的落点。 */
  locations?: { path: string; start: number; end: number }[]
  /** 本次检索实际带上的历史记录 id。 */
  historyIds: string[]
  durationMs: number
}

export interface Session {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  profileId: string
  /** 缓冲所属项目根目录；null 表示未打开项目时的独立缓冲。 */
  projectRoot: string | null
  messages: StoredMessage[]
  /** 早期对话的本地摘要；只在历史窗口裁剪时生成，为 null 表示还没裁过。 */
  digest?: string
  /** 摘要覆盖到 messages 的哪个下标（不含）。 */
  digestUpTo?: number
  /**
   * 上一次请求实际发出的起始下标。这里只存「引用」，不存「保留几条」这类策略值——
   * 一旦起点往后移，前面整段前缀缓存作废。缩短上下文只能靠 digestUpTo 压缩，
   * 压缩那一轮付一次重建代价，其余轮次必须从同一起点继续追加。
   */
  sentFrom?: number
  /**
   * 本会话已经入场过的按需技能 id。触发词只决定首次入场，入场后整个会话保持，
   * 避免 tools 定义来回变化把服务端前缀缓存打崩。
   */
  exposedSkillIds?: string[]
  /**
   * 上一次模型调用实际返回的 promptTokens（整份请求的真实大小）。
   * 压缩与缓冲路由用它判断缓冲多大；没有时退回本地估算。
   */
  lastPromptTokens?: number
  /** 会话级文件台账：key 为 `<root>|<path>`，记已送达的形态/hash/时间。 */
  fileLedger?: FileLedger
  /**
   * 上一次请求使用的输出格式签名。设置变更后的首个新问题据此决定是否注入
   * 「提示词变更」说明；缺省（旧缓冲）视为与当前不同，下一问提示一次。
   */
  outputFormatSignature?: string
  /**
   * 上一次确定缓冲时使用的系统提示词签名。提示词变更后的首个问题据此压缩旧缓冲，
   * 避免旧提示词下生成的方案被当作上下文重发。缺省视为未知，只记录不压缩。
   */
  systemPromptSignature?: string
  /**
   * 上一次确定缓冲时使用的工具定义签名（工具名 → 定义哈希的 JSON）。
   * 工具契约变更后的首个问题据此压缩旧缓冲，避免旧参数、旧返回值被当成有效上下文。
   * 缺省视为未知，只记录不压缩。
   */
  toolSignature?: string
  /** 压缩记录：只在缓冲对象上留痕，不进 messages，不会被发给模型。 */
  compressions?: CompressionRecord[]
  /**
   * 台账核对时发现已不可读的文件（关联项目被移除、路径失效、权限不足）。
   * 只提示并剔除对应台账条目，不触发缓冲压缩；下一轮核对不到时自动清除。
   */
  unreadableFiles?: { at: number; paths: string[] }
  /** 压缩前摘出的修改要点，供归档时生成修改日志（版本号在这里保住）。 */
  archiveNotes?: ArchiveNote[]
  /**
   * 从修改日志还原时记录来源日志 id。用户反复点开同一条日志再追问时，
   * 靠它复用已有缓冲，避免历史列表里堆出重复副本。
   */
  sourceLogId?: string
}

/** 一次缓冲压缩的留痕。 */
export interface CompressionRecord {
  at: number
  reason: CompactReason
  detail: string
  before: number
  after: number
}

export type CompactReason = 'buffer-reuse' | 'external-change' | 'system-prompt' | 'tool-change' | 'manual'

/** 压缩前从 fileChanges 摘出的轻量要点，避免压缩后丢失版本号与修改意图。 */
export interface ArchiveNote {
  at: number
  path: string
  intent?: string
  reason?: string
  versionId?: string
}

/**
 * 归档后的修改日志条目。会话正文从缓冲列表移除，日志独立落盘、可搜索。
 */
/** 一条归档问答是否有写盘：read=只读问答，write=写入问答（含新增/修改/删除）。 */
export type ModificationLogKind = 'read' | 'write'

/** 归档里的一轮问答：最初问题、中间的追问、ask_user 确认与各自的回答。 */
export interface ModificationLogTurn {
  question: string
  answer: string
  at: number
}

export interface ModificationLogEntry {
  id: string
  at: number
  sessionId: string
  title: string
  projectRoot: string | null
  archivedBy: 'manual' | 'auto-expired' | 'auto-modification'
  /** 旧日志没有该字段：按有无 changes/versionIds 推断。 */
  kind?: ModificationLogKind
  question: string
  answer: string
  summary: string
  versionIds: string[]
  changes: ArchiveNote[]
  /**
   * 整串问答（首问 → 追问 → 确认 → 最终回答），按时间顺序。
   * 旧日志没有该字段：预览按 question / answer 两条渲染。
   */
  turns?: ModificationLogTurn[]
}

export interface ProjectInfo {
  root: string
  name: string
}

/** 当前项目关联的另一项目；writable 决定 AI 能否在其内写入文件。 */
export interface ProjectAssociation {
  root: string
  name: string
  writable: boolean
}

export interface ProjectState {
  projects: ProjectInfo[]
  activeProject: ProjectInfo | null
  associations: ProjectAssociation[]
}

/** 打开项目后扫描到的、尚未配置关联的外部项目。 */
export interface ExternalProjectRef {
  name: string
  /** 外部项目的绝对根目录。 */
  root: string
  /** 判定依据：依赖清单字段或 import 语句。 */
  evidence: string
}

/** 项目数据目录里的一个条目（只用于统计占用，界面不再逐条列出）。 */
export interface ProjectDataUsageItem {
  /** 目录内的条目名（文件名或子目录名）。 */
  name: string
  bytes: number
  files: number
}

/** 项目在本地 userData 下占用的数据清单。 */
export interface ProjectDataUsage {
  /** 该项目的数据目录绝对路径。 */
  dir: string
  exists: boolean
  totalBytes: number
  items: ProjectDataUsageItem[]
  /** 该项目的 AI 版本数；0 表示没有版本，界面上跳过「是否删版本」那一问。 */
  versionCount: number
  /** 版本是否与其它项目共用同一个仓库分支（native 多项目共用时删除要重写分支）。 */
  versionShared: boolean
}

/** 删除项目本地数据的结果。 */
export interface ProjectPurgeResult {
  dir: string
  removedBytes: number
  removedItems: number
  /** 是否一并删掉了版本信息。 */
  versionsRemoved: boolean
}

export interface ProjectFileChange {
  root: string
  path: string
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
}

export interface FileContent {
  path: string
  content: string
  language: string
  size: number
}

/** 非文本文件（图片、压缩包、二进制等）在右侧信息面板里展示的元数据。 */
export interface FileStat {
  path: string
  /** 绝对路径，便于复制到文件管理器 */
  absolutePath: string
  size: number
  /** 最后修改时间（毫秒时间戳） */
  mtimeMs: number
  isDir: boolean
  language: string
  /** 文件头含 0x00 或非文本 MIME，视为二进制 */
  binary: boolean
  /** 超过文本读取上限（5MB），编辑器不再尝试打开 */
  tooLarge: boolean
  /** 人类可读的类别，如「PNG 图片」「PDF 文档」 */
  kind: string
}

export interface Usage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  cachedInputTokens: number
}

export const EMPTY_USAGE: Usage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0
}

/** 余额报警：DeepSeek 账户余额已低于用户设置的报警金额。 */
export interface BalanceAlert {
  /** 账户可用余额（元）。 */
  balance: number
  /** 用户设置的报警金额（元）。 */
  limit: number
  currency: string
  /** 服务端标记账户是否可用（余额为 0 等情况会返回 false）。 */
  available: boolean
  /** 查询时间（ISO）。 */
  checkedAt: string
}

export type ChatEvent =
  | {
      type: 'started'
      runId: string
      sessionId: string
      profileId: string
      model: string
      /** 本轮起始角色名（用户指定或默认角色）；界面消息头流式阶段即可显示。 */
      roleName?: string
      /**
       * roleName 只是默认兜底（用户没用 /persona 指定角色）时为 true：
       * 真正角色要等用户行为判断，界面该用上一轮的角色占位，别先亮出「第一个启用角色」再翻牌。
       */
      roleProvisional?: boolean
      /**
       * 本轮实际使用的项目根：用户点「打开项目」卡片时，发送那一刻还没有项目，
       * 界面靠它把这一轮改挂到新项目上，否则后续流式事件会因「不在当前视图」被丢弃。
       */
      projectRoot?: string | null
    }
  | {
      type: 'stage'
      runId: string
      stage: ChatStageName
      status: ChatStageStatus
      model?: string
      detail?: string
    }
  | { type: 'buffer_decision'; runId: string; message: string }
  | {
      type: 'buffer_selected'
      runId: string
      sessionId: string
      title: string
      action: BufferAction
      reason?: string
      messages: StoredMessage[]
    }
  /** 辅助 AI 的步骤快照：同一个 id 重复出现表示覆盖更新（running → completed）。 */
  | { type: 'aux_step'; runId: string; step: AuxStep }
  /** 辅助 AI 快速扫描摘要，只进辅助窗口；reportPath 为落盘文件，可打开查看。 */
  | { type: 'aux_summary'; runId: string; summary: string; reportPath?: string }
  /** 辅助 AI 单次模型请求的原始输入输出；id 相同表示覆盖更新。 */
  | { type: 'aux_io'; runId: string; io: AuxIO }
  | { type: 'reasoning_delta'; runId: string; text: string }
  | { type: 'content_delta'; runId: string; text: string }
  | {
      type: 'tool_started'
      runId: string
      callId: string
      name: string
      arguments: string
      /** 缺省为主 AI；辅助扫描的工具不进主对话窗口。 */
      source?: 'main' | 'aux'
    }
  | {
      type: 'tool_finished'
      runId: string
      callId: string
      name: string
      success: boolean
      result: string
      elapsedMs: number
      source?: 'main' | 'aux'
    }
  /** 下载类工具的实时进度：同一个 callId 覆盖更新。 */
  | {
      type: 'tool_progress'
      runId: string
      callId: string
      name: string
      progress: ToolProgress
    }
  | { type: 'notice'; runId: string; message: string; warning: boolean }
  | {
      type: 'completed'
      runId: string
      sessionId: string
      content: string
      reasoning: string
      usage: Usage
      finishReason: string
      tools: StoredToolCall[]
      fileChanges: StoredFileChange[]
      cost: CostBreakdown
      modelCalls: ModelCallDetail[]
      /** 本轮主 AI 担任的角色，界面用它显示角色名。 */
      roleId?: string
      roleName?: string
      /** 本轮以提问结束时的问题与候选答案。 */
      askUser?: AskUserPrompt
    }
  | { type: 'failed'; runId: string; sessionId: string; message: string; record?: StoredMessage }
  | { type: 'cancelled'; runId: string; sessionId: string; record?: StoredMessage }

export interface FilePatchEdit {
  oldText: string
  newText: string
}

interface ApprovalBase {
  approvalId: string
  runId: string
  reason?: string
}

/** 文件写入审批：保留原有字段，供差异预览和「补充修改」复用。 */
export type FileApprovalRequest = ApprovalBase & {
  kind: 'write_file' | 'patch_file'
  path: string
  oldContent: string
  newContent: string
  fileChange?: StoredFileChange
}

/** shell 命令审批：命令原文与工作目录原样展示，由用户决定要不要执行。 */
export type ShellApprovalRequest = ApprovalBase & {
  kind: 'shell'
  command: string
  /** 相对项目根的工作目录，根目录为空字符串。 */
  cwd: string
}

/**
 * 技能自带写工具的授权审批：工具声明建议目录，用户可收窄，
 * 但最终授权不能超出项目的写权限目录。
 */
export type SkillWriteApprovalRequest = ApprovalBase & {
  kind: 'skill_write'
  skillId: string
  skillName: string
  /** 技能内工具名（不带命名空间）。 */
  tool: string
  /** 工具声明的建议目录；空字符串表示项目根。 */
  suggestedPaths: string[]
  /** 项目允许写入的目录（只用于展示，用户不能扩大）。 */
  allowedPaths: string[]
}

export type BrowserApprovalRequest = ApprovalBase & BrowserApprovalInput

/**
 * 关联项目只读：暂停当前 run，让用户在设置里开启写权限后原地恢复。
 * 恢复时引擎会重新解析权限，不会沿用 run 启动时捕获的旧状态。
 */
export type WritePermissionApprovalRequest = ApprovalBase & {
  kind: 'write_permission'
  /** 当前项目根目录，setAssociationWritable 需要。 */
  projectRoot: string
  /** 关联项目名（不含 @）。 */
  label: string
  /** 关联项目绝对路径，仅用于展示。 */
  targetRoot: string
  /** 模型准备写入的目标路径，仅用于展示。 */
  path: string
}

/**
 * 写入目标不在项目可写目录内：暂停并让用户明确授权，而不是直接拒绝。
 * 授权范围由用户在弹窗里选：once = 只放行这一次；operation = 本次操作内同目录不再询问。
 */
export type OutsideWriteApprovalRequest = ApprovalBase & {
  kind: 'outside_write'
  /** 目标绝对路径，仅用于展示与确认。 */
  path: string
  /** 目标文件是否已存在（覆盖还是新建）。 */
  exists: boolean
}

/**
 * 工具轮数达到上限：由用户决定「继续还是收尾」。
 *
 * 不硬停：跑满 N 轮往往说明任务还没做完，直接强制总结会把半成品丢给用户；
 * 也不自动续：每续一份就是一份钱。所以停在这里问一句，继续则计数清零、再给一整份预算。
 */
export type ContinueRoundsApprovalRequest = ApprovalBase & {
  kind: 'continue_rounds'
  /** 是谁跑满了：主 AI 还是某个辅助 AI 技能。 */
  scope: 'main' | 'aux'
  /** 辅助 AI 时是哪个技能（代码定位、子 Agent…），主 AI 不传。 */
  label?: string
  /** 本次已经用掉的轮数（等于设置里的最大工具轮数）。 */
  rounds: number
  /** 辅助 AI 时这一步已产生的费用，仅用于展示。 */
  costText?: string
}

/**
 * 费用提醒：这一次提问的累计花费跨过了用户设置的档位。
 *
 * 和轮数上限是两道独立的闸——轮数防死循环，费用防「一不小心花太多」，
 * 两者都只提示、不硬停，继续与否则由用户决定。
 */
export type CostAlertApprovalRequest = ApprovalBase & {
  kind: 'cost_alert'
  /** 是谁跨过档位：主 AI 还是某个辅助 AI 技能。 */
  scope: 'main' | 'aux'
  /** 辅助 AI 时是哪个技能（代码定位、子 Agent…），主 AI 不传。 */
  label?: string
  /** 累计已花（主 AI + 辅助 AI），保留两位小数的字符串，直接展示。 */
  spent: string
  /** 用户设置的门槛（元），保留两位小数的字符串。 */
  limit: string
}

export type ApprovalRequest =
  | FileApprovalRequest
  | ShellApprovalRequest
  | SkillWriteApprovalRequest
  | BrowserApprovalRequest
  | WritePermissionApprovalRequest
  | OutsideWriteApprovalRequest
  | ContinueRoundsApprovalRequest
  | CostAlertApprovalRequest

/** 引擎发起审批时使用的入参（不含运行时生成的 id）。 */
export type ApprovalInput =
  | Omit<FileApprovalRequest, 'approvalId' | 'runId'>
  | Omit<ShellApprovalRequest, 'approvalId' | 'runId'>
  | Omit<SkillWriteApprovalRequest, 'approvalId' | 'runId'>
  | Omit<BrowserApprovalRequest, 'approvalId' | 'runId'>
  | Omit<WritePermissionApprovalRequest, 'approvalId' | 'runId'>
  | Omit<OutsideWriteApprovalRequest, 'approvalId' | 'runId'>
  | Omit<ContinueRoundsApprovalRequest, 'approvalId' | 'runId'>
  | Omit<CostAlertApprovalRequest, 'approvalId' | 'runId'>

/** 用户对审批的决定；skill_write 会带回收窄后的授权目录。 */
export interface ApprovalDecision {
  approved: boolean
  paths?: string[]
  /** outside_write 的授权范围：once=仅本次；operation=本次操作内同目录不再询问。 */
  scope?: 'once' | 'operation'
}

/** 录制脚本里的一步。坐标是屏幕绝对坐标，与录制时分辨率绑定。 */
export interface ClickScriptStep {
  kind: 'click' | 'type' | 'key'
  x?: number
  y?: number
  button?: number
  text?: string
  key?: string
  gapMs?: number
}

export interface ClickScript {
  version: number
  engine: string
  title?: string
  createdAt?: string
  screen?: { width: number; height: number }
  /** 回放前要先跑的命令（重启被测程序）；为空表示程序由用户自己保持运行。 */
  launch?: { command: string; waitMs: number }
  steps: ClickScriptStep[]
}

/** 脚本列表项：不带 steps，避免把整条脚本塞进渲染层。 */
export interface ClickScriptInfo {
  path: string
  title: string
  steps: number
  createdAt: string
  launch?: string
}

export interface ClickReplayStep {
  index: number
  kind: string
  ok: boolean
  ms: number
  note?: string
}

export interface ClickReplayResult {
  ok: boolean
  script: string
  steps: number
  executed: number
  failed: number
  elapsedMs: number
  launch?: { command: string; ok: boolean; output: string }
  stepLog: ClickReplayStep[]
  message: string
}

/** 录制会话的实时状态，用于聊天框上的录制条。 */
export interface ClickRecordState {
  active: boolean
  projectRoot: string | null
  steps: number
  typing?: string
  startedAt?: number
  /** 录制结束（按 Esc 或点停止）后自动落盘的脚本；没有录到动作时为 undefined。 */
  saved?: ClickScriptInfo | null
  message?: string
}

export interface ClickProbeResult {
  available: boolean
  session?: string
  display?: string
  width?: number
  height?: number
  warning?: string
  message?: string
}

/** 聊天输入框下的回答风格；决定主 AI 用哪一组采样参数。 */
export type ResponseStyle = 'rigorous' | 'creative'

export interface ChatSendRequest {
  runId: string
  sessionId: string | null
  profileId: string
  projectRoot: string | null
  text: string
  /** 本轮回答风格；缺省按「思维发散」处理。 */
  responseStyle?: ResponseStyle
  /**
   * 用户在输入框里用 /persona 显式指定的角色 id。
   * 有值时辅助 AI 不再判断角色，直接按该角色执行。
   */
  answerRole?: AnswerRole
  /** 附加上下文（如当前文件内容），只发给模型，不写入会话记录。 */
  context?: string
  /** 用户上传的附件；主进程会读取并合并进发给模型的上下文。 */
  attachments?: ChatAttachment[]
  /**
   * 用户刚在界面上显式点选的缓冲（点会话列表 / 点「新建缓冲」）。
   * sessionId 为 null 表示点了新建。用于让「用户的选择」在路由里获得更高权重。
   */
  anchor?: { sessionId: string | null; at: number }
  /**
   * 用户点选了上一轮 ask_user 的选项：这是对确认问题的回答，不是新提问。
   * 有这个标记时沿用当前缓冲、不重新扫描。
   */
  answeringAsk?: boolean
  /**
   * 只点了 ask_user 选项，没有手打补充、也没带附件：绝对的确认。
   * 这种轮次不再调用任何旁路辅助 AI（预检索、项目笔记），避免为已知意图反复花钱。
   */
  selectionOnly?: boolean
  /**
   * 本轮拿到了写文件授权：只有「上一轮 ask_user 的问题标了 confirmWrite，且用户点选了确认选项
   * （true=第一个选项；序号数组=列出的任一项）」时界面才会置为 true。
   * 引擎对 file_write_patch / file_write_full 做硬校验，纯文字确认不算。
   */
  writeConfirmed?: boolean
  /**
   * 界面上正在回答的缓冲：路由挑「改选目标」时避开它们。
   * 同一份缓冲同时跑两轮会互相覆盖历史，所以并发的边界是缓冲，不是项目。
   */
  busySessionIds?: string[]
}

export interface ChatSendResponse {
  sessionId: string
}

export interface DebugState {
  text: string
  verboseSse: boolean
}

export interface ContactSendResult {
  limit: number
  used: number
  remaining: number
}

/** 「联系我们」会话里的一条消息：自己发的（USER）与客服回复的（ADMIN）。 */
export interface ContactMessage {
  id: number
  role: 'USER' | 'ADMIN'
  content: string
  category?: ContactCategory | null
  adminName?: string | null
  /** 随留言上传的截图地址（主进程已拼成完整 URL），只读展示。 */
  images?: string[]
  /** 服务端业务时区（Asia/Shanghai）的 ISO 串，不带时区，界面直接截取显示。 */
  createdAt: string
}

/** 上传一张截图的结果：fileName 用于随后发送消息时引用。 */
export interface ContactUploadResult {
  fileName: string
  url: string
}

/** 发送结果：额度 + 刚写入的那条，界面直接追加气泡，不用再拉一次整段会话。 */
export interface ContactSendResponse extends ContactSendResult {
  message: ContactMessage | null
}

/** 客户端拉取的整段会话。消息只存服务端，每次打开窗口重新拉。 */
export interface ContactThread {
  items: ContactMessage[]
  unread: number
  quota: ContactSendResult
}

/** 联系我们的问题分类，与服务器 D9ContactController 的校验集合一致。 */
export type ContactCategory =
  | 'FEEDBACK'
  | 'CONSULT'
  | 'COOPERATION'
  | 'OUTSOURCE'
  | 'AI_INTEGRATION'
  | 'OTHER'

export type MenuAction = 'openFolder' | 'newChat' | 'settings' | 'contact' | 'about'

export type OllamaPhase =
  | 'checking'
  | 'downloading-installer'
  | 'installing'
  | 'waiting'
  | 'pulling'
  | 'ready'
  | 'error'

export interface OllamaProgress {
  phase: OllamaPhase
  message: string
  at: number
  model?: string
  downloadedBytes?: number
  totalBytes?: number
  completed?: number
  total?: number
  percent?: number
}

export interface OllamaStatus {
  running: boolean
  installed: boolean
  active: boolean
  version?: string
  models: string[]
  model: string
  modelReady: boolean
  /** 便携包版本过旧，界面需要提示升级 */
  upgradeRequired?: boolean
  /** 服务在跑，但模型列表读取失败 */
  modelsError?: boolean
  message: string
}

/**
 * 提示词库的一条记录。只用于展示与排查，不参与推理。
 * text 一律取各模块导出的真实常量，不是另抄一份。
 */
export interface PromptEntry {
  id: string
  title: string
  /** main=主 AI｜aux=辅助 AI/评分器｜inject=用户消息尾部注入｜skill=技能人设｜tool=工具说明 */
  category: 'main' | 'aux' | 'inject' | 'skill' | 'tool'
  /** 什么时候生效 / 由谁触发 */
  when: string
  /** 源码位置，方便直接去改 */
  source: string
  /** 附带信息：允许的工具、绑定的模型、字数之外的备注 */
  meta?: string
  text: string
  /** 可在设置里编辑（这条 text 就是当前生效值） */
  editable?: boolean
}

/** 供设置界面首次打开时恢复进度与忙碌状态。 */
export interface OllamaDownloadState {
  progress: OllamaProgress | null
  active: boolean
  model?: string
}

/** 一条「怎么装 git」的提示；needsPassword 决定界面要不要提醒会输密码。 */
export interface GitInstallHint {
  os: string
  command: string
  needsPassword: boolean
  /** 是否是当前系统的那一条。 */
  current: boolean
}

export type GitSource = 'override' | 'bundled' | 'system'

/** git 运行环境现状：装没装、用的哪一份、能不能一键装。 */
export interface GitEnvStatus {
  found: boolean
  version: string | null
  binary: string
  source: GitSource
  platform: string
  /** 只有 Windows 支持软件内一键安装。 */
  canAutoInstall: boolean
  /** 自带的一份是否已就位。 */
  bundledReady: boolean
  hints: GitInstallHint[]
}

/** 一键安装进度：下载阶段有字节数，其余阶段只有 phase。 */
export interface GitInstallProgress {
  phase: 'resolve' | 'download' | 'extract' | 'done'
  received?: number
  total?: number
  message?: string
}

export interface GitInstallResult {
  ok: boolean
  binary?: string
  version?: string
  error?: string
}

/** 顶栏窗口按钮要显示的状态：全屏/最大化只有主进程知道。 */
export interface WindowControlState {
  fullScreen: boolean
  maximized: boolean
}

/**
 * 收录：把某条 AI 回答存成快照，跨项目集中查看；原会话删除后仍可读。
 *
 * 去重与定位都基于「会话 + 回答正文」，不用消息时间戳：
 * 实时消息与落库消息的 createdAt 分别取开始 / 结束时间，并不一致。
 */
export interface CollectedAnswer {
  id: string
  sessionId: string
  sessionTitle: string
  projectRoot: string | null
  projectName: string | null
  question: string
  answer: string
  /** 收录时主 AI 的展示信息（模型 / 配置），可为空。 */
  model?: string
  /** 收录时间。 */
  createdAt: number
}

/** 新增收录的入参：id 与 createdAt 由主进程生成。 */
export interface CollectedAnswerInput {
  sessionId: string
  sessionTitle: string
  projectRoot: string | null
  projectName: string | null
  question: string
  answer: string
  model?: string
}

/** 路由发现相似旧缓冲、且用户点了「新建缓冲」时，主进程请求界面确认是否切换。 */
export interface BufferSwitchRequest {
  requestId: string
  /**
   * suggest = 用户要新建，模型提示有相似旧缓冲（缺省，兼容旧消息）；
   * switch = 路由自己要离开当前缓冲，必须先经用户确认。
   */
  mode?: 'suggest' | 'switch'
  level: 'high' | 'possible'
  bufferTitle: string
  size: string
  contentSize: string
  ageLabel: string
  score: number
  /** mode = switch 时展示路由给出的切换理由。 */
  reason?: string
}

/** 用户界面插件可接管的位置。 */
export type UiPluginSlot = 'chat.main' | 'panel.right'

/** 沙箱插件可显式申请的能力；写文件与 Shell 不通过界面插件 API 暴露。 */
export type UiPluginPermission =
  | 'chat.read'
  | 'chat.send'
  | 'chat.manage'
  | 'project.read'
  | 'project.notes'
  | 'settings.write'
  | 'attachments.read'
  | 'buffer.read'
  | 'workspace.write'
  | 'ui.openFile'
  | 'ui.notify'
  | 'ui.theme'
  | 'ui.control'
  | 'tests.read'
  | 'prompts.read'

/** plugin.json 的受信副本；真实文件由主进程保管，渲染层不拿本地路径。 */
/** 插件自带的设置页：宿主设置画面按声明生成标签，内容由插件自己的 HTML 渲染。 */
export interface UiPluginSettingPage {
  id: string
  title: string
  /** 插件目录内的相对 HTML 路径。 */
  entry: string
}

export interface UiPluginInfo {
  id: string
  name: string
  version: string
  description: string
  apiVersion: 1
  entry: string
  slots: UiPluginSlot[]
  permissions: UiPluginPermission[]
  /** 插件自带的设置页；有多项时宿主会生成多个设置标签。 */
  settings?: UiPluginSettingPage[]
  /** 插件自带的角色；安装并启用后自动出现在「角色」设置里。 */
  roles?: UiPluginRole[]
  /** 插件自带的工具；安装并启用后并入可用工具，停用或卸载即移除。 */
  tools?: UiPluginToolDef[]
  /** panel.right 标签文案；缺省用插件名称。 */
  panelTitle?: string
  /** 右侧面板默认不占标签栏，由插件或按钮请求后再打开。 */
  openOnDemand?: boolean
  /** 系统默认插件：随包内置、始终启用、不在插件管理列表显示，也不允许卸载。 */
  system?: boolean
  enabled: boolean
  installedAt: number
}

/** 聊天流里的工具调用；字段与渲染层 ToolUi 保持一致，插件可直接按同样结构渲染。 */
export interface UiPluginTool {
  callId: string
  name: string
  args: string
  result?: string
  success?: boolean
  elapsedMs?: number
  done: boolean
  status?: 'running' | 'finished' | 'skipped'
  progress?: ToolProgress
}

/** 插件可读的完整聊天消息；只有声明 chat.read 时才会下发。 */
export interface UiPluginMessage {
  id: string
  role: 'user' | 'assistant'
  /** 本轮回答的角色名，插件消息头直接显示；老消息没有。 */
  roleName?: string
  content: string
  reasoning: string
  tools: UiPluginTool[]
  fileChanges?: StoredFileChange[]
  attachments?: ChatAttachmentMeta[]
  images?: ChatAttachmentImage[]
  notices: Array<{ message: string; warning: boolean }>
  stages: ChatStage[]
  streaming: boolean
  error?: string
  cancelled?: boolean
  usage?: Usage
  cost?: CostBreakdown
  modelCalls?: ModelCallDetail[]
  aux?: AuxTurn
  askUser?: AskUserPrompt
  finishReason?: string
  meta?: string
  createdAt: number
}

/**
 * 系统「变更信息」面板需要的宿主状态快照。
 * 这些值本来就由 App 的 React state 派生（fileChangeDigest / activeRound / infoFocus 等），
 * 插件侧无法自行算出，只能随 context 下发；视角与选中文件则由插件自己维护。
 * 仅 project.read 权限时下发。
 */
export interface UiPluginProjectPanelContext {
  view: 'info' | 'changes'
  sessionKey: string
  filters: ProjectInfoFilters
  modelName: string
  /** 会话累计被改过的文件（相对路径）。 */
  changedPaths: string[]
  /** 文件 → 被改动的行区间。 */
  changedRanges: Record<string, Array<[number, number]>>
  /** 当前聚焦那一轮改过的文件；null 表示没定位到轮次。 */
  roundPaths: string[] | null
  roundRanges: Record<string, Array<[number, number]>> | null
  roundChangeIds: string[] | null
  /** 来自聊天/版本列表的外部定位请求。 */
  focus: {
    path?: string
    paths?: string[]
    changeId?: string
    versionId?: string
    token: number
  } | null
  /** 本轮改动落在关联项目里的部分。 */
  foreignChanges: Array<{ root: string; name: string; paths: string[] }>
}

/**
 * 宿主界面外观：主题名 + 当前生效的全部 CSS 自定义属性 + 正文字体度量。
 * 插件把这些变量写到自己的 :root 上，就能用 var(--bg) / var(--text) 等还原宿主样式，
 * 不必猜颜色，也不必区分深浅色。
 */
export interface UiPluginAppearance {
  theme: AppTheme
  /** `--bg`、`--text`、`--border`… 的当前计算值，键名带前导 `--`。 */
  vars: Record<string, string>
  fontFamily: string
  fontSize: string
  lineHeight: string
  colorScheme: string
}

/** host.init / context.changed 共用的数据；敏感字段只在已声明权限时出现。 */
export interface UiPluginContext {
  apiVersion: 1
  instanceId: string
  slot: UiPluginSlot
  theme: AppTheme
  /** 宿主界面外观；插件声明 ui.theme 权限时下发，可直接用 var(--xxx) 还原宿主配色。 */
  appearance?: UiPluginAppearance
  /** 宿主窗口的真实内容尺寸（CSS 像素）；预览类插件据此按真实画布渲染并缩放。 */
  viewport?: { width: number; height: number }
  language: AppLanguage
  streaming: boolean
  project: { name: string; root: string } | null
  hasProject: boolean
  sessionId: string | null
  messages?: UiPluginMessage[]
  /** 已去掉 API Key 的设置副本；仅 chat.read 时下发。 */
  settings?: AppSettings
  compactions?: CompressionRecord[]
  historyTokens?: number
  previewNotice?: { title: string; detail: string } | null
  activeAnswers?: Array<{ runId: string; question: string }>
  editorOpen?: boolean
  /** 已收录回答对应的 assistant 消息 id，用于星标选中态。 */
  collectedAnswerIds?: string[]
  focusMessageAt?: { createdAt: number; token: number } | null
  /** 系统「变更信息」面板的宿主状态快照；仅声明 project.read 时下发。 */
  projectPanel?: UiPluginProjectPanelContext
}

export interface WindowApi {
  /** DeepSeek 账户余额低于设置金额时推送。 */
  balance: {
    onAlert(callback: (alert: BalanceAlert) => void): () => void
  }
  /** 子 AI 检索缓冲：按主缓冲（Session）存放每次智能搜索的原始请求与返回。 */
  retrievalBuffer: {
    list(sessionId: string, projectRoot: string | null): Promise<RetrievalRecord[]>
  }
  project: {
    get(): Promise<ProjectState>
    open(): Promise<ProjectState | null>
    switchTo(root: string): Promise<ProjectState>
    close(root: string): Promise<ProjectState>
    readDir(path: string, root: string): Promise<FileEntry[]>
    readFile(path: string, root: string): Promise<FileContent>
    /** 读取用户数据目录里的辅助扫描报告（userData: 伪路径）。 */
    readReport(path: string): Promise<FileContent>
    /** 只读取元数据，用于二进制/超大文件在右侧显示文件信息。 */
    stat(path: string, root: string): Promise<FileStat>
    writeFile(path: string, content: string, root: string): Promise<void>
    readInfo(root: string): Promise<ProjectInfoUpdateResult>
    updateInfo(root: string): Promise<ProjectInfoUpdateResult>
    /** 普通 QA 手动整理业务摘要与标签。 */
    distillManual(
      root: string,
      question: string,
      answer: string
    ): Promise<ManualDigestResult>
    /** 文件结构骨架：项目信息面板里展开文件看符号。 */
    outline(path: string, root: string): Promise<ProjectOutlineView>
    /** 一个文件与项目内其它文件的调用关系。 */
    fileGraph(path: string, root: string): Promise<ProjectFileGraphView>
    /** 某个符号的调用传导：逐层列出调用方，并带上相关业务摘要。 */
    symbolChain(path: string, symbol: string, root: string): Promise<ProjectSymbolChain>
    /** 该文件的历史功能修改记录与对应问答。 */
    fileHistory(path: string, root: string): Promise<ProjectFileHistoryEntry[]>
    /** 全项目的功能修改记录（跨文件，按时间倒序）。 */
    historyAll(root: string): Promise<ProjectFileHistoryEntry[]>
    /** 该文件相关的业务摘要条目（项目信息「业务摘要」里匹配这个文件的说法）。 */
    fileBusiness(path: string, root: string): Promise<string[]>
    associate(root: string, target: string): Promise<ProjectState>
    disassociate(root: string, target: string): Promise<ProjectState>
    setAssociationWritable(root: string, target: string, writable: boolean): Promise<ProjectState>
    /** 选择另一个已打开的项目并把它关联到当前项目。 */
    associateFolder(root: string): Promise<ProjectState | null>
    /** 打开/切换项目后检测未关联外部项目；该项目已选择「不再提示」时返回空数组。 */
    externalRefs(root: string): Promise<ExternalProjectRef[]>
    /** 打开检测到的外部项目并关联到当前项目（只读）；roots 省略时关联全部。 */
    associateExternal(root: string, roots?: string[]): Promise<ProjectState>
    /** 该项目不再弹出未关联外部项目提示。 */
    dismissExternalPrompt(root: string): Promise<void>
    /** 该项目在本地还有哪些数据（删除前展示清单）。 */
    dataUsage(root: string): Promise<ProjectDataUsage>
    /** 删除该项目的本地数据；versions 为 true 时连版本信息一起删（不可撤销）。 */
    purgeData(root: string, versions: boolean): Promise<ProjectPurgeResult>
    onChanged(callback: (state: ProjectState) => void): () => void
    onFileChanged(callback: (change: ProjectFileChange) => void): () => void
    /** 文件增删导致清单被自动重建时通知界面刷新。 */
    onInfoUpdated(callback: (event: ProjectInfoUpdatedEvent) => void): () => void
  }
  settings: {
    get(): Promise<AppSettings>
    save(settings: AppSettings): Promise<AppSettings>
    /** 主进程内部改动设置（如技能写授权）时通知渲染层刷新，避免旧设置覆盖新授权。 */
    onChanged(callback: (settings: AppSettings) => void): () => void
  }
  /**
   * 需求列表：独立落盘到 userData/requirements.json，按项目根索引。
   * 不复用 settings 的整份保存，避免别处用旧快照保存设置时把条目抹掉。
   */
  requirements: {
    read(root: string): Promise<RequirementItem[]>
    save(root: string, items: RequirementItem[]): Promise<RequirementItem[]>
    /** 关联关系变化导致条目归属改变时通知界面重读。 */
    onChanged(callback: () => void): () => void
  }
  /**
   * 项目补充提示词：按项目目录单独落盘，追加在系统提示词末尾。
   * 与角色提示词分开，改一个项目不会影响其他项目。
   */
  projectPrompt: {
    read(root: string): Promise<string>
    save(root: string, text: string): Promise<string>
  }
  /** 本地界面插件：安装目录由主进程复制和管理，取消安装返回 null。 */
  uiPlugins: {
    list(): Promise<UiPluginInfo[]>
    /** overwrite=true 时覆盖同 id 的旧版本，并沿用原启用状态。 */
    install(overwrite?: boolean): Promise<UiPluginInfo[] | null>
    /** 按路径安装（不弹选择框），源目录必须是插件目录。 */
    installFromPath(path: string, overwrite?: boolean): Promise<UiPluginInfo[]>
    /** 选目录并创建一个最小可运行的插件项目；返回项目根与插件 id。 */
    createProject(): Promise<{ root: string; id: string } | null>
    setEnabled(id: string, enabled: boolean): Promise<UiPluginInfo[]>
    remove(id: string): Promise<UiPluginInfo[]>
    openFolder(): Promise<void>
    onChanged(callback: (plugins: UiPluginInfo[]) => void): () => void
    /** 插件自己的 JSON 数据（设置页与其它页面共用同一份）。 */
    dataGet(id: string, key: string): Promise<unknown>
    dataSet(id: string, key: string, value: unknown): Promise<void>
    /** 插件角色：静态声明 + 设置页动态添加。 */
    rolesList(id: string): Promise<PluginRoleView[]>
    roleAdd(
      id: string,
      role: { name: string; description?: string; prompt: string; promptEn?: string; tools?: string[] }
    ): Promise<PluginRoleView>
    roleRemove(id: string, roleId: string): Promise<void>
  }
  /** 提示词库：只读列出项目里所有提示词，排查「模型为什么不听话」用。 */
  prompts: {
    list(): Promise<PromptEntry[]>
  }
  /** 项目测试计划：检测可用手段、编辑配置、执行所选步骤。 */
  tests: {
    view(root: string): Promise<TestProfileView>
    plan(
      root: string,
      changedPaths?: string[]
    ): Promise<{ steps: TestPlanStep[]; planPath: string; hasPlanFile: boolean }>
    savePlan(root: string, plan: TestPlanFile): Promise<TestProfileView>
    /** 工作区变动的相对路径；不是 git 项目时返回空数组。 */
    changedPaths(root: string): Promise<string[]>
    /** AI 生成的手动操作指引，按测试步骤 id 索引。 */
    guides(root: string): Promise<Record<string, ManualGuide>>
    /** 运行前由主进程弹一次确认；用户取消返回 null。 */
    run(root: string, ids: string[]): Promise<TestRunSummary | null>
    onEvent(callback: (event: TestRunEvent) => void): () => void
  }
  /** 拉取供应商在线模型列表；由主进程发请求，渲染进程不直接跨域。 */
  models: {
    list(profile: ModelProfile): Promise<ModelListResult>
  }
  skills: {
    list(): Promise<SkillView[]>
    tools(): Promise<ToolView[]>
    approve(id: string): Promise<SkillView[]>
    revoke(id: string): Promise<SkillView[]>
    audit(): Promise<SkillAuditView[]>
    openFolder(): Promise<void>
  }
  ollama: {
    status(model: string): Promise<OllamaStatus>
    deploy(model: string): Promise<OllamaStatus>
    pullModel(model: string): Promise<OllamaStatus>
    downloadState(): Promise<OllamaDownloadState>
    cancel(): Promise<void>
    onProgress(callback: (progress: OllamaProgress) => void): () => void
  }
  browser: {
    status(): Promise<BrowserStatus>
    install(): Promise<BrowserStatus>
    close(): Promise<void>
    revokeOrigin(projectRoot: string | null, origin: string): Promise<AppSettings>
  }
  sessions: {
    list(projectRoot: string | null): Promise<Session[]>
    get(id: string): Promise<Session | null>
    remove(id: string): Promise<void>
    /** 删除一组问答（提问 + 其回答），同时清理缓冲、台账与修改日志。 */
    deleteQa(id: string, questionAt: number): Promise<boolean>
    /** 归档：正文压成修改日志后从缓冲列表移除。 */
    archive(id: string): Promise<void>
    /** 按原因压缩指定缓冲；系统提示词变更时由界面调用。 */
    compact(id: string, reason: CompactReason): Promise<void>
    /** 压缩完成：该会话内容已被就地改写，正在查看的界面需要重新读盘。 */
    onCompacted(callback: (sessionId: string) => void): () => void
    /** 列出全部项目的缓冲，供后台自动归档扫描。 */
    listAll(): Promise<Session[]>
    /** 记住某个项目当前停留的缓冲；id 为 null 表示该项目处于空白新缓冲状态。 */
    setActive(projectRoot: string | null, id: string | null): Promise<void>
    onChanged(callback: () => void): () => void
  }
  /** 归档修改日志：只存总结与版本号，可搜索。 */
  modificationLog: {
    list(
      query?: string,
      limit?: number,
      projectRoot?: string | null
    ): Promise<ModificationLogEntry[]>
    /**
     * 首次追问某条日志：把归档问答还原成缓冲并返回。
     * 同一日志已有缓冲时直接复用，不会重复新建。
     */
    materialize(id: string, projectRoot?: string | null): Promise<Session | null>
  }
  /** 收录：把某条 AI 回答存成快照，跨项目集中查看。 */
  collections: {
    list(): Promise<CollectedAnswer[]>
    add(input: CollectedAnswerInput): Promise<CollectedAnswer[]>
    remove(id: string): Promise<CollectedAnswer[]>
    onChanged(callback: () => void): () => void
  }
  attachments: {
    /** 打开系统文件选择器并读取为文本附件。 */
    pick(projectRoot: string | null): Promise<AttachmentReadResult>
    /** 读取拖拽进来的本地文件路径。 */
    readPaths(paths: string[], projectRoot: string | null): Promise<AttachmentReadResult>
    /** 读取剪贴板里的文件或截图（粘贴时自动添加附件）。 */
    readClipboard(projectRoot: string | null): Promise<AttachmentReadResult>
    /** 把渲染层从剪贴板拿到的位图（data URL）压缩成图片附件。 */
    readImage(dataUrl: string, name?: string): Promise<AttachmentReadResult>
  }
  /**
   * 操作回放：录制本机鼠标/键盘动作，AI 改完代码后原样点一遍。
   * 只支持 X11/XWayland（Linux）；其他平台 available=false。
   */
  clicks: {
    probe(): Promise<ClickProbeResult>
    list(projectRoot: string | null): Promise<ClickScriptInfo[]>
    /** 开始录制。录制中按 Esc 或调用 stop 结束。 */
    startRecord(projectRoot: string | null): Promise<ClickProbeResult>
    stopRecord(): Promise<ClickScriptInfo | null>
    /** 丢弃本次录制，不落盘。 */
    cancelRecord(): Promise<void>
    /** 把回放前的启动命令写进脚本（重启被测程序用）。 */
    setLaunch(
      projectRoot: string | null,
      path: string,
      command: string,
      waitMs: number
    ): Promise<ClickScriptInfo | null>
    remove(projectRoot: string | null, path: string): Promise<void>
    replay(projectRoot: string | null, path: string): Promise<ClickReplayResult>
    /** 读取脚本全文，供界面查看/编辑启动命令。 */
    read(projectRoot: string | null, path: string): Promise<ClickScript | null>
    /** 在文件管理器里打开脚本目录。 */
    openFolder(): Promise<void>
    onRecordState(callback: (state: ClickRecordState) => void): () => void
  }
  chat: {
    send(request: ChatSendRequest): Promise<ChatSendResponse>
    cancel(runId: string): Promise<void>
    approve(
      approvalId: string,
      approved: boolean,
      paths?: string[],
      scope?: 'once' | 'operation'
    ): Promise<void>
    applyFileChange(change: StoredFileChange): Promise<StoredFileChange>
    /** 对比缓冲：返回该会话各轮真实请求快照的断点分析。 */
    bufferDiff(
      sessionId: string,
      focusMessageId?: string | null
    ): Promise<BufferDiffResult | null>
    /** 某一轮请求的完整原文（system + tools + 逐条 messages）；老轮次为 null。 */
    requestDetail(sessionId: string, archiveId: string): Promise<RequestArchive | null>
    /** 最新两次真实请求原文的逐行文本对比；不足两份时为 null。 */
    requestDiff(sessionId: string): Promise<RequestTextPair | null>
    onEvent(callback: (event: ChatEvent) => void): () => void
    onApproval(callback: (request: ApprovalRequest) => void): () => void
    /** 缓冲切换确认：主进程发现相似旧缓冲时请求界面弹框，结果用 resolveBufferSwitch 回传。 */
    onBufferSwitch(callback: (request: BufferSwitchRequest) => void): () => void
    resolveBufferSwitch(requestId: string, useExisting: boolean): Promise<void>
  }
  version: {
    /** 默认只取轻量元数据；limit=0 表示不分页（内部工具仍可用）。 */
    list(projectRoot: string, limit?: number, offset?: number): Promise<{ versions: FileVersion[]; total: number }>
    get(id: string): Promise<FileVersion | null>
    rollback(request: VersionRollbackRequest): Promise<VersionRollbackResult>
    rollbackSnapshot(request: VersionSnapshotRollbackRequest): Promise<VersionRollbackResult>
    rollbackSnapshots(request: VersionSnapshotsRollbackRequest): Promise<VersionRollbackResult>
    /** 全项目对比：当前磁盘上的全部文件 ↔ 指定版本的完整提交树。 */
    compareProject(
      projectRoot: string,
      versionId: string,
      scope?: ProjectCompareScope
    ): Promise<ProjectCompareListResult>
    /** 取某一行两侧的内容：该版本提交里的内容 + 当前磁盘内容。 */
    compareProjectFile(
      projectRoot: string,
      versionId: string,
      path: string
    ): Promise<ProjectCompareFileResult>
    onChanged(callback: () => void): () => void
  }
  /**
   * git 环境：版本功能依赖它。
   * 没装 git 时界面上要能说清原因并提供安装入口，而不是只显示「没有版本记录」。
   */
  git: {
    status(): Promise<GitEnvStatus>
    /** 一键下载安装自带 git（仅 Windows）。 */
    install(): Promise<GitInstallResult>
    onProgress(callback: (progress: GitInstallProgress) => void): () => void
    /** 手动指定 git 可执行文件；传 null 恢复自动查找。 */
    setPath(binary: string | null): Promise<GitEnvStatus>
  }
  debug: {
    get(): Promise<DebugState>
    clear(): Promise<void>
    setVerboseSse(verbose: boolean): Promise<void>
    onLine(callback: (line: string) => void): () => void
  }
  app: {
    platform: string
    versions: { electron: string; chrome: string; node: string }
    onMenu(callback: (action: MenuAction) => void): () => void
  }
  contact: {
    send(
      content: string,
      category: ContactCategory,
      images?: string[]
    ): Promise<ContactSendResponse>
    /** 先传截图拿到 fileName，再把它放进 send 的 images；内存截图与本地文件都走这里。 */
    uploadImage(name: string, mime: string, base64: string): Promise<ContactUploadResult>
    /** 拉整段会话；主进程启动 / 跨天同步时用 markRead=false，不会把未读红点消掉。 */
    thread(): Promise<ContactThread>
    onUnread(callback: (unread: number) => void): () => void
  }
  /** 窗口控制：顶栏的最小化 / 最大化 / 全屏按钮。 */
  windowControl: {
    state(): Promise<WindowControlState>
    minimize(): Promise<void>
    toggleMaximize(): Promise<WindowControlState>
    toggleFullScreen(): Promise<WindowControlState>
    onState(callback: (state: WindowControlState) => void): () => void
  }
}
