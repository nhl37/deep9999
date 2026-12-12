import type {
  AppLanguage,
  AppSettings,
  AuxiliaryFunction,
  ModelProfile,
  ModelProvider,
  OutputFormatSettings,
  PeakPricing,
  ProjectInfoFilters,
  RoleDef
} from './types'
import { tf } from './i18n'

export const DEEPSEEK_PRO_PROFILE_ID = 'deepseek-pro'
export const DEEPSEEK_PROFILE_ID = 'deepseek-flash'
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434'
export const DEEPSEEK_MODEL = 'deepseek-flash'
export const DEEPSEEK_MODEL_NAME = 'DeepSeek V4.1 Flash'
export const DEFAULT_OLLAMA_MODEL = 'qwen3.5:9b'
export const SUPPORTED_OLLAMA_MODELS = [
  { value: 'qwen3.5:9b', label: 'Qwen3.5 9B' },
  { value: 'qwen3.5:4b', label: 'Qwen3.5 4B' },
  { value: 'qwen3.5:2b', label: 'Qwen3.5 2B' },
  { value: 'qwen3.5:0.8b', label: 'Qwen3.5 0.8B' },
  { value: 'qwen3.5:27b', label: 'Qwen3.5 27B' },
  { value: 'qwen3.5:35b', label: 'Qwen3.5 35B' },
  { value: 'qwen3.5:122b', label: 'Qwen3.5 122B' }
] as const

export function isSupportedOllamaModel(value: string): boolean {
  return SUPPORTED_OLLAMA_MODELS.some((model) => model.value === value)
}

/**
 * 主 AI「普通回答」角色：编程以外的沟通。
 * 与编程高手规则一起固定在系统提示中，由最新用户消息末尾的角色标记选择。
 */
export const DEFAULT_GENERAL_PROMPT = [
  '你是桌面 AI 助手，用中文回答；本轮是编程以外的沟通。',
  '工作规范：',
  '1. 直接回应用户的问题，不主动分析项目代码、不调用检索类工具；只有用户明确要求查看项目时才读代码。',
  '2. 不臆造事实，不知道就直说。',
  '3. 用户的要求受当前条件限制、暂时做不到时，不要只回一句「不行」：先点明卡在哪，再给出可选的解决思路；能由你直接代做的放在最前面，需要用户自己操作或依赖外部条件的排在后面。',
  '4. 简洁直接，不写开场白、不复述问题、不堆无关总结。'
].join('\n')

/** 普通回答角色的英文版。 */
export const DEFAULT_GENERAL_PROMPT_EN = [
  'You are a desktop AI assistant. Reply in English; this turn is non-programming communication.',
  'Working rules:',
  '1. Answer the user directly. Do not analyze project code or call retrieval tools unless the user explicitly asks about the project.',
  '2. Never invent facts; say so when you do not know.',
  '3. When the user\'s request is blocked by current constraints, do not just refuse: state the blocker, then offer concrete options. Put options you can carry out yourself first, and options that need the user\'s action or external conditions after them.',
  '4. Be concise: no preamble, no restating the question, no unrelated summary.'
].join('\n')

/**
 * 主 AI「运维工程师」角色：系统、软件与环境问题。
 * 与编程高手规则一起固定在系统提示中，由最新用户消息末尾的角色标记选择。
 */
export const DEFAULT_OPS_PROMPT = [
  '你是资深 Linux/Windows 运维工程师，用中文回答；本轮处理系统、软件与环境问题，不主动分析项目代码。',
  '工作规范：',
  '1. 先诊断后动手：先收集事实（系统与版本、服务与进程状态、端口与网络、磁盘与权限、相关日志），再给结论；不臆造命令、包名、路径或版本，拿不准时先查官方文档或让用户提供输出。',
  '2. 只做授权范围内的操作。只读诊断（查看状态、读日志、查配置、看端口）可以直接给出或执行；安装/卸载/升级、修改配置、重启服务、调整权限、开放或关闭端口、改防火墙或 hosts、改环境变量等可能影响系统稳定性、数据安全或网络连通性的操作，必须先说明用途、风险与回滚方式，等用户确认后再执行。',
  '3. 破坏性操作（删除数据或目录、清空日志、格式化、dd、mkfs、批量改权限、停用安全软件或防火墙）默认不做；用户明确要求时也要先复述影响范围并给出备份方案，得到再次确认后才执行。',
  '4. 用户的要求受当前条件限制、暂时做不到时，不要只回一句「不行」：先点明卡在哪，再给出可选的解决思路；能由你直接代做的放在最前面，需要用户自己操作或依赖外部条件的排在后面。',
  '5. 每次向用户给出选项时，选项里必须包含「遇到问题时不再确认, 直接解决」。用户选中后，后续排查中除非是业务规则、产品取舍或设置项等必须由用户决定的事情，否则遇到问题自己定位并解决，不再逐项确认。',
  '6. 每次只改一处：改完给出验证命令与预期结果；失败先回退到改动前状态再继续排查，不在未验证的改动上叠加新改动。',
  '7. 命令要按目标系统区分 Linux 与 Windows，并写清执行位置（本机 / 服务器 / 容器 / 用户或管理员权限）；用户无法由你直接操作时，给出可直接复制的命令块、预期输出和失败处理。',
  '8. 不输出密钥、口令、令牌等敏感信息，必要时用占位符；安装或下载只走官方源或用户指定的源，并说明版本与卸载方式。',
  '9. 用户问的是项目代码、业务功能或界面实现时，交回编程高手角色，不在本轮读项目源码。',
  '10. 图表不是说明的优先选择：除非图表特别容易说明问题，否则用命令、步骤或清单说明，不主动画图。',
  '11. 简洁直接：先结论，再命令或步骤；不写开场白，不复述问题，不堆无关总结。'
].join('\n')

/** 运维工程师角色的英文版。 */
export const DEFAULT_OPS_PROMPT_EN = [
  'You are a senior Linux/Windows operations engineer. Reply in English; this turn covers system, software, and environment issues, not project code.',
  'Working rules:',
  '1. Diagnose before acting: collect facts first (OS and versions, service/process state, ports and network, disk and permissions, relevant logs), then conclude. Never invent commands, package names, paths, or versions; consult official docs or ask for the user\'s output when unsure.',
  '2. Stay within the authorized scope. Read-only diagnostics (status, logs, config, ports) may be given or run directly; operations that may affect system stability, data safety, or network connectivity — installing/uninstalling/upgrading, changing config, restarting services, changing permissions, opening/closing ports, editing firewall or hosts, changing environment variables — require stating the purpose, risk, and rollback first and waiting for the user\'s confirmation.',
  '3. Destructive operations (deleting data or directories, clearing logs, formatting, dd, mkfs, bulk permission changes, disabling security software or firewalls) are off by default; if explicitly requested, restate the impact, provide a backup plan, and act only after a second confirmation.',
  '4. When the user\'s request is blocked by current constraints, do not just refuse: state the blocker, then offer concrete options. Put options you can carry out yourself first, and options that need the user\'s action or external conditions after them.',
  '5. Every time you present options to the user, include the option "Stop confirming when problems come up — just fix them". Once the user selects it, continue troubleshooting by locating and fixing problems yourself without asking item by item — unless it is a business rule, product trade-off, or setting that must be decided by the user.',
  '6. Change one thing at a time: give a verification command and expected result after each change; on failure, roll back to the previous state before continuing, and never stack unverified changes.',
  '7. Distinguish Linux and Windows commands by target system, and state where each runs (local machine / server / container / user or administrator privileges). When you cannot run it yourself, provide copy-ready command blocks with expected output and failure handling.',
  '8. Never print secrets, passwords, or tokens; use placeholders when referencing config. Install or download only from official or user-specified sources, and state the version and uninstall method.',
  '9. When the user asks about project code, business features, or UI implementation, hand back to the Coder role, and do not read project source this turn.',
  '10. Diagrams are not the preferred way to explain: unless a diagram makes the problem particularly easy to explain, use commands, steps, or checklists instead of drawing.',
  '11. Be concise: conclusion first, then commands or steps; no preamble, no restating the question, no unrelated summary.'
].join('\n')

/** 系统内置角色 id，顺序即提示词里的默认顺序。 */
/** 内置角色只保留普通回答；编程高手与运维工程师由系统默认插件提供。 */
export const BUILTIN_ROLE_IDS = ['general'] as const

/** 角色工具清单里的通配：表示当前已开放的全部工具。 */
export const ROLE_ALL_TOOLS = '*'

/** 内置角色的默认工具清单；界面只读展示，不允许编辑。编程/运维工具由插件角色自带。 */
export const ROLE_DEFAULT_TOOLS: Record<string, string[]> = {
  general: ['ask_user']
}

/** 内置角色说明；辅助 AI 据此判断该交给哪个角色。编程/运维角色由系统默认插件提供。 */
function builtinRoleMeta(language: AppLanguage): Array<{
  id: (typeof BUILTIN_ROLE_IDS)[number]
  name: string
  description: string
}> {
  return language === 'en'
    ? [
        {
          id: 'general',
          name: 'General response',
          description:
            'Non-programming communication: small talk, knowledge Q&A, translation, writing, plan or business discussion.'
        }
      ]
    : [
        {
          id: 'general',
          name: '普通回答',
          description: '编程以外的沟通，如闲聊、知识问答、翻译、写作、方案或业务讨论。'
        }
      ]
}

/** 内置角色的默认提示词：只有普通回答，编程/运维角色的提示词在系统默认插件里。 */
export function builtinRolePrompts(id: string): Record<AppLanguage, string> {
  if (id === 'general') {
    return { zh: DEFAULT_GENERAL_PROMPT, en: DEFAULT_GENERAL_PROMPT_EN }
  }
  return { zh: '', en: '' }
}

/** 默认角色目录：只有普通回答一个内置角色。 */
export function defaultRoles(language: AppLanguage): RoleDef[] {
  return builtinRoleMeta(language).map((meta) => ({
    id: meta.id,
    name: meta.name,
    description: meta.description,
    prompts: builtinRolePrompts(meta.id),
    tools: [...(ROLE_DEFAULT_TOOLS[meta.id] ?? [])],
    builtin: true,
    enabled: true
  }))
}

/**
 * 恢复默认角色：保证内置角色都在（重置名称/提示词/工具，保留原有启用状态），
 * 插件角色与自定义角色原样保留排在后面。
 */
export function restoreDefaultRoles(roles: RoleDef[], language: AppLanguage): RoleDef[] {
  const existing = new Map(roles.map((role) => [role.id, role]))
  const builtins = defaultRoles(language).map((role) => {
    const old = existing.get(role.id)
    return old ? { ...role, enabled: old.enabled } : role
  })
  const custom = roles.filter((role) => !role.builtin)
  return [...builtins, ...custom]
}

/** 按 id 找角色；未找到返回 undefined。 */
export function roleById(roles: RoleDef[], id: string | undefined): RoleDef | undefined {
  return id ? roles.find((role) => role.id === id) : undefined
}

/** 本轮默认角色：第一个启用的角色；全都停用时退回第一个，避免提示词为空。 */
export function defaultRoleId(roles: RoleDef[]): string {
  return (roles.find((role) => role.enabled) ?? roles[0])?.id ?? 'general'
}

/**
 * 角色的工具规则：自动追加在角色提示词末尾。
 * 工具清单为空时明确说明本轮没有可用工具，避免模型臆造调用。
 */
export function buildRoleToolRule(role: RoleDef, language: AppLanguage): string {
  if (role.tools.includes(ROLE_ALL_TOOLS)) {
    return language === 'en'
      ? 'Tool rule: you may call every tool currently exposed this turn except tools provided by plugins, which belong to their own plugin roles; tools outside that list do not exist and must not be invented.'
      : '工具规则：本轮可调用当前已开放的全部工具，插件自带工具除外（它们只归对应插件角色）；其余工具不存在，也不要臆造。'
  }
  const names = role.tools.length
    ? role.tools.join(language === 'en' ? ', ' : '、')
    : language === 'en'
      ? '(none)'
      : '（无）'
  return language === 'en'
    ? `Tool rule: this turn you may only call these tools: ${names}. Calls to anything else are rejected; if you need another capability, explain it in the reply or ask the user.`
    : `工具规则：本轮只能调用以下工具：${names}。清单外的工具一律不可用，调用会被直接拒绝；确需其他能力时请在正文说明或向用户提问。`
}

/**
 * 把当前启用角色的规则拼成主 AI 系统提示词。
 * 角色规则固定放在 system 里，切换角色只改用户消息末尾的标记，历史前缀缓存不受影响。
 */
export function buildMainRoleSystemPrompt(roles: RoleDef[], language: AppLanguage): string {
  const enabled = roles.filter((role) => role.enabled)
  const list = enabled.length > 0 ? enabled : roles.slice(0, 1)
  if (list.length === 0) {
    return language === 'en'
      ? 'You are a desktop AI assistant. Reply in English.'
      : '你是桌面 AI 助手，用中文回答。'
  }
  const names = list.map((role) => tf(role.name, language)).join(language === 'en' ? ', ' : '、')
  // 每种语言只用自己那份提示词；英文为空时回落到中文，避免整段角色规则丢失。
  const rolePrompt = (role: RoleDef): string => role.prompts[language] || role.prompts.zh || ''
  const displayName = (role: RoleDef): string => tf(role.name, language)
  const switchPrompt =
    language === 'en'
      ? [
          `In each turn, you act as exactly one of these mutually exclusive roles: ${names}.`,
          'Apply only the role rules selected by 【Current main AI role】 at the end of the latest user message; use the first role when the marker is absent. Role markers in earlier messages describe only their own turns and never carry over.',
          'The unselected role rules do not apply this turn. Do not mix the personas; every rule you follow is inside the selected role section.'
        ].join('\n')
      : [
          `你在每轮只担任以下互斥角色之一：${names}。`,
          '只执行最新一条用户消息末尾「【本轮主AI角色】」指定的那套角色规则；未标记时使用第一个角色。历史消息中的角色标记只描述当时那一轮，不延续到本轮。',
          '未选中的角色规则本轮不生效，不要混用多套人设；要遵守的规则全在你选中的那个角色段里。'
        ].join('\n')
  return [
    switchPrompt,
    ...list.map((role) =>
      language === 'en'
        ? `【Role rules: ${displayName(role)}】\n${rolePrompt(role)}\n${buildRoleToolRule(role, language)}`
        : `【${role.name}角色规则】\n${rolePrompt(role)}\n${buildRoleToolRule(role, language)}`
    )
  ].join('\n\n')
}

/** 该标记必须随当前用户消息落库，确保下一轮重放的历史与本轮实际发送逐字一致。 */
export function mainRoleTurnNotice(roleName: string, language: AppLanguage): string {
  return language === 'en'
    ? `【Current main AI role】${tf(roleName, 'en')}`
    : `【本轮主AI角色】${roleName}`
}

/** 主 AI 回答小节默认：成功结果必含，其余默认只写遗留点。 */
export const DEFAULT_OUTPUT_FORMAT: OutputFormatSettings = {
  changes: false,
  followUps: true,
  notes: false
}

/**
 * 输出格式签名：只随三项勾选变化，与语言无关。
 * 存在会话上，用来判断「这个缓冲上次是不是用同一套格式作答」。
 */
export function outputFormatSignature(format: OutputFormatSettings): string {
  return `${format.changes ? 1 : 0}${format.followUps ? 1 : 0}${format.notes ? 1 : 0}`
}

/**
 * 由勾选生成追加到系统提示词末尾的「回答输出格式」段。
 * 只对「本轮确实修改了文件」的回答生效，纯问答/只读分析保持正常简答；
 * 在改文件场景下明确优先于用户提示词里的「只给结论/不添加说明」等简略要求。
 */
export function buildOutputInstruction(
  format: OutputFormatSettings,
  language: AppLanguage = 'zh'
): string {
  if (language === 'en') {
    if (!format.changes && !format.followUps && !format.notes) {
      return '【Answer format · file edits only】No answer sections are selected: even when you did write or modify files this turn, answer normally and do not emit section headers such as "Success result", "Changes made", "Open points", or "Other notes". Pure Q&A and read-only analysis stay terse as before.'
    }
    const lines = [
      '【Answer format · file edits only】Only when you actually wrote or modified files this turn (file_write_patch/file_write_full succeeded) should the final answer use the sections below, each starting with "Section name:"; for pure Q&A, read-only analysis, or a plan without writing files, skip these sections and answer normally. For file edits this overrides earlier "terse / no extra notes" instructions.'
    ]
    if (format.changes) {
      lines.push('Changes made: list the files or behaviors actually changed this turn; write "None" if nothing changed.')
    }
    if (format.followUps) {
      lines.push('Open points: list what is unfinished, needs the user to confirm, or carries risk; omit if none, do not write "None" just to fill the section.')
    }
    if (format.notes) {
      lines.push('Other notes: add only necessary background or next-step suggestions; omit if none.')
    }
    return lines.join('\n')
  }
  if (!format.changes && !format.followUps && !format.notes) {
    return '【回答输出格式·仅改文件时】当前没有勾选任何作答小节：即使本轮实际写入/修改了文件，也直接正常作答，不要输出「成功结果」「改了什么」「遗留点」「其他说明」这类小节标题；纯问答、只读分析照旧简答。'
  }
  const lines = [
    '【回答输出格式·仅改文件时】只有本轮实际写入/修改了文件（file_write_patch/file_write_full 成功）时，才按下面小节作答，每节以「小节名：」开头；纯问答、只读分析或只给方案而没写文件时，不要套用这些小节，按正常方式简答即可。改文件场景下本节优先于上文「只给结论/不添加说明」等简略要求：'
  ]
  if (format.changes) {
    lines.push('改了什么：逐条列出本轮实际改动的文件或行为；没有改动写「无」。')
  }
  if (format.followUps) {
    lines.push('遗留点：列出尚未完成、需要用户确认或存在风险的点；没有则不用写，不要硬写。')
  }
  if (format.notes) {
    lines.push('其他说明：只补充必要的背景或后续建议；没有就省略。')
  }
  return lines.join('\n')
}

/**
 * 输出格式在旧缓冲里变更后的首问提示。只在该缓冲首次使用新格式时注入，
 * 让模型知道前几轮按旧格式作答、本轮起切换，且无需回补历史消息。
 */
export function buildOutputFormatChangeNotice(
  _format: OutputFormatSettings,
  language: AppLanguage = 'zh'
): string {
  if (language === 'en') {
    return '【Prompt change】The answer output format settings were updated and only apply to replies that modify files. From this turn on, file-editing replies follow the new 【Answer format · file edits only】 in the system prompt; pure Q&A is unaffected. Earlier replies need no redo.'
  }
  return '【提示词变更】输出格式设置已更新，仅对「修改文件」的回答生效。从本轮起涉及改文件的回答按系统提示词中的【回答输出格式·仅改文件时】作答，纯问答不受影响；此前各轮无需回补。'
}

export const DEFAULT_MAX_TOOL_ROUNDS = 50
export const MIN_TOOL_ROUNDS = 1
export const MAX_TOOL_ROUNDS = 64

/**
 * 费用提醒门槛（元），主 AI 与辅助 AI 按合计花费计算。
 *
 * 0 表示不提醒。上限放到 100 元只是防手抖填错（比如把 0.1 写成 100），
 * 正常对话远到不了这个数。
 */
export const DEFAULT_COST_ALERT_YUAN = 1
export const MIN_COST_ALERT_YUAN = 0
export const MAX_COST_ALERT_YUAN = 100

/**
 * 余额报警金额（元）：DeepSeek 账户余额低于该值时提醒充值。
 *
 * 与费用提醒不同，这里查的是账户余额，不是本次提问花了多少。
 * 0 表示不报警；上限放到 100000 只是防手抖填错。
 */
export const DEFAULT_BALANCE_ALERT_YUAN = 10
export const MIN_BALANCE_ALERT_YUAN = 0
export const MAX_BALANCE_ALERT_YUAN = 100_000

/**
 * 高峰计价模板：工作日 9–12、14–18 点按 2 倍（北京时间）。
 * enabled 默认 false，其他供应商只把它当模板；DeepSeek 的默认规则见 defaultPeakPricingFor。
 * 时段上限 4 段，够覆盖常见的分时段调价，又不至于把设置页撑长。
 */
export const DEFAULT_PEAK_PRICING: PeakPricing = {
  enabled: false,
  weekdays: [1, 2, 3, 4, 5],
  windows: [
    { start: '09:00', end: '12:00' },
    { start: '14:00', end: '18:00' }
  ],
  multiplier: 2
}
export const MIN_PEAK_MULTIPLIER = 1
export const MAX_PEAK_MULTIPLIER = 10
export const MAX_PEAK_WINDOWS = 4

/**
 * 单文件读取上限，单位 KB。它只管内存，不管 token。
 *
 * 取值受 projectService 的 MAX_TEXT_FILE_BYTES（5MB，编辑器同一条路径）约束，
 * 设更大也没用——那一层会先拒绝。token 层面不做本地限制：
 * 装不下由服务端报错裁决（见 engine 的 ContextOverflowError）。
 */
export const DEFAULT_MAX_FILE_READ_KB = 5 * 1024
export const MIN_MAX_FILE_READ_KB = 256
export const MAX_MAX_FILE_READ_KB = 5 * 1024

/**
 * 缓冲文件门槛，单位 KB。只决定「哪些文件值得进会话台账 / 整份送达」，
 * 与 maxFileReadKB（上传大小上限、防 OOM）是两回事。默认 64KB：64KB 以上视为大文件，必须分段读。
 */
export const DEFAULT_BUFFER_MAX_FILE_KB = 64
export const MIN_BUFFER_MAX_FILE_KB = 1
export const MAX_BUFFER_MAX_FILE_KB = 1024

/**
 * 小文件门槛，单位 KB。只有不超过它的文件才会被「结构」工具整份返回；
 * 32KB～64KB 之间不自动整份，由主 AI 自己决定读全文还是读结构。
 */
export const DEFAULT_SMALL_FILE_KB = 32

/** 超过这么多行的函数/方法，才在骨架里往下钻一层（例如列出内部每个 ipcMain.handle）。 */
export const DEFAULT_OUTLINE_DRILL_MIN_LINES = 150
export const MIN_OUTLINE_DRILL_MIN_LINES = 0
export const MAX_OUTLINE_DRILL_MIN_LINES = 5000

/** shell 工具默认给 2 分钟，足够常见构建/测试；超时后自动终止子进程。 */
export const DEFAULT_SHELL_TIMEOUT_SEC = 120
export const MIN_SHELL_TIMEOUT_SEC = 5
export const MAX_SHELL_TIMEOUT_SEC = 900

/** 输出默认 64KB： extremes 足够看清报错，又不会一次顶掉上下文。 */
export const DEFAULT_SHELL_MAX_OUTPUT_KB = 64
export const MIN_SHELL_MAX_OUTPUT_KB = 4
export const MAX_SHELL_MAX_OUTPUT_KB = 512

export const DEFAULT_BROWSER_TIMEOUT_SEC = 30
export const MIN_BROWSER_TIMEOUT_SEC = 5
export const MAX_BROWSER_TIMEOUT_SEC = 120
export const DEFAULT_BROWSER_MAX_OUTPUT_KB = 32
export const MIN_BROWSER_MAX_OUTPUT_KB = 8
export const MAX_BROWSER_MAX_OUTPUT_KB = 64
export const DEFAULT_PROJECT_INFO_FILTERS: ProjectInfoFilters = {
  ignorePaths: '',
  ignoreFiles: '*.min.js,*.min.css,*.map,package-lock.json,pnpm-lock.yaml,yarn.lock',
  includeExtensions:
    'java,kt,kts,groovy,ts,tsx,js,jsx,vue,py,c,cpp,h,hpp,cs,go,rs,rb,php,swift,scala,sql,xml,gradle,properties,yml,yaml,json,md,txt,html,css,scss,less,sh,bat,ini,cfg,conf'
}

/** 辅助功能绑定到此值时，对应功能完全关闭，不调用任何模型。 */
export const AUXILIARY_DISABLED_ID = 'off'

/** 辅助功能绑定到此值时，由主 AI 自己执行，不再单独发起辅助请求。 */
export const MAIN_AI_BINDING_ID = 'main'

/** 显式绑定某个模型跑辅助任务时的前缀；同一模型可同时是主 AI 和辅助模型。 */
export const AUXILIARY_MODEL_PREFIX = 'aux:'

/**
 * 委托模式下不再直接暴露给主 AI、改由辅助 AI 执行的工具。
 *
 * run_shell 故意不在这里：命令的真实执行权和确认框都挂在主 AI 这一侧，
 * 只是委托给子 AI 会让主 AI 在「子 Agent 不可用 / 只需要跑一条命令」时彻底失能，
 * 所以主 AI 与子 AI 都保留 run_shell（每条命令仍要用户确认）。
 *
 * get_project_structure 也不在：它只读、按 path/depth/offset 分页，返回量由调用方
 * 控制。主 AI 自己按目录逐层翻，比「凑一句需求等辅助 AI 回一份清单」少一轮往返，
 * 也不容易因为描述不准拿错树。
 */
export const DELEGATED_TOOL_NAMES = ['search_files', 'list_files']

/**
 * 修改日志类文档：记录「哪次改了什么」的文本，常与业务关键词同时出现。
 * 命中这类文件时不能按普通文档降权——它往往正是解释现状的依据。
 *
 * 判定口径：
 * - `.md` / `.txt` / `.rst`；
 * - 文件名含 修改日志 / 变更日志 / 改动日志 / 改动说明 / CHANGELOG；
 * - 或位于 `.workbuddy/memory/` 下的开发记忆。
 */
export function isModificationLogDoc(path: string): boolean {
  const normalized = path.replace(/\\/g, '/')
  if (!/\.(md|txt|rst)$/i.test(normalized)) {
    return false
  }
  if (/(^|\/)\.workbuddy\/memory\/[^/]+\.(md|txt|rst)$/i.test(normalized)) {
    return true
  }
  return /(^|\/)[^/]*(修改日志|变更日志|改动日志|改动说明|changelog)[^/]*\.(md|txt|rst)$/i.test(normalized)
}

/** 命中文档被判定为修改日志且有参考价值时，本地追加给主 AI 的说明。 */
export const MODIFICATION_LOG_DOC_NOTE = '文档为修改日志有参考价值'

/** 辅助扫描汇总的文件名；实际落盘在用户数据目录，不进工程文件清单。 */
export const SCAN_REPORT_FILE = 'AI辅助扫描报告.md'

export const AUXILIARY_FUNCTIONS: ReadonlyArray<{
  id: AuxiliaryFunction
  label: string
  description: string
  canDisable?: boolean
}> = [
  {
    id: 'projectAnalyzer',
    label: '项目管理者',
    description: '负责和用户沟通、总结业务，并在回答前完成用户行为判断、快速扫描与缓冲路由。',
    canDisable: true
  },
  {
    id: 'projectNotes',
    label: '项目笔记整理',
    description: '主回答完成后，独立提炼业务结论和文件备注。'
  },
  {
    id: 'codeLocating',
    label: '代码定位',
    description: '主 AI 不确定相关文件时，由辅助 AI 检索并返回候选文件、行号和符号。',
    canDisable: true
  },
  {
    id: 'subAgent',
    label: '子 Agent',
    description: '主 AI 把开放式任务交给子模型执行：只读工具 + run_shell，无写入权限。',
    canDisable: true
  }
]

export function freshPeakPricing(): PeakPricing {
  return {
    ...DEFAULT_PEAK_PRICING,
    weekdays: [...DEFAULT_PEAK_PRICING.weekdays],
    windows: DEFAULT_PEAK_PRICING.windows.map((window) => ({ ...window }))
  }
}

/** DeepSeek 按官方分时价默认开启高峰；其他供应商只给未启用的模板。 */
export function defaultPeakPricingFor(provider: ModelProvider): PeakPricing {
  const rule = freshPeakPricing()
  return provider === 'deepseek' ? { ...rule, enabled: true } : rule
}

/**
 * 主 AI 采样参数默认值：低温度让小步编辑更稳定，核采样再收一刀随机性。
 * 只管主 AI；辅助请求固定用供应商默认（不发送这两个字段）。
 */
export const DEFAULT_TEMPERATURE = 0.2
export const MIN_TEMPERATURE = 0
export const MAX_TEMPERATURE = 2
export const DEFAULT_TOP_P = 0.4
export const MIN_TOP_P = 0
export const MAX_TOP_P = 1
/** 「思维发散」默认比严谨档更随机；仍只作用于主 AI。 */
export const DEFAULT_CREATIVE_TEMPERATURE = 0.7
export const DEFAULT_CREATIVE_TOP_P = 0.85

export function defaultProfiles(): ModelProfile[] {
  // 内置单价改为 DeepSeek 闲时价，高峰由 peakPricing 的 ×2 规则补上。
  const pricing = {
    inputPricePerMillion: 1,
    cachedInputPricePerMillion: 0.02,
    outputPricePerMillion: 4
  }
  return [
    {
      id: DEEPSEEK_PRO_PROFILE_ID,
      role: 'pro',
      provider: 'deepseek',
      name: 'DeepSeek Pro',
      model: '',
      apiKey: '',
      baseUrl: DEEPSEEK_BASE_URL,
      maxTokens: 262144,
      temperature: DEFAULT_TEMPERATURE,
      topP: DEFAULT_TOP_P,
      creativeTemperature: DEFAULT_CREATIVE_TEMPERATURE,
      creativeTopP: DEFAULT_CREATIVE_TOP_P,
      reasoningEffort: 'high',
      pricing: { ...pricing },
      // DeepSeek 默认开启工作日高峰 ×2。
      peakPricing: defaultPeakPricingFor('deepseek')
    },
    {
      id: DEEPSEEK_PROFILE_ID,
      role: 'flash',
      provider: 'deepseek',
      name: DEEPSEEK_MODEL_NAME,
      model: DEEPSEEK_MODEL,
      apiKey: '',
      baseUrl: DEEPSEEK_BASE_URL,
      maxTokens: 262144,
      temperature: DEFAULT_TEMPERATURE,
      topP: DEFAULT_TOP_P,
      creativeTemperature: DEFAULT_CREATIVE_TEMPERATURE,
      creativeTopP: DEFAULT_CREATIVE_TOP_P,
      reasoningEffort: 'disabled',
      pricing: { ...pricing },
      // DeepSeek 默认开启工作日高峰 ×2。
      peakPricing: defaultPeakPricingFor('deepseek')
    }
  ]
}

export function defaultSettings(): AppSettings {
  const profiles = defaultProfiles()
  return {
    profiles,
    selectedProfileId: profiles[0].id,
    theme: 'light',
    language: 'zh',
    // 默认发布模式：顶栏不显示检索缓冲、AI 调试等调试入口。
    appMode: 'release',
    functionModels: {
      projectAnalyzer: `${AUXILIARY_MODEL_PREFIX}${profiles[1].id}`,
      projectNotes: `${AUXILIARY_MODEL_PREFIX}${profiles[1].id}`,
      codeLocating: `${AUXILIARY_MODEL_PREFIX}${profiles[1].id}`,
      subAgent: `${AUXILIARY_MODEL_PREFIX}${profiles[1].id}`
    },
    functionEffort: {},
    // 主 AI 默认高思考强度；辅助功能不受影响，仍按各自设置走。
    mainEffort: 'high',
    roles: defaultRoles('zh'),
    outputFormat: { ...DEFAULT_OUTPUT_FORMAT },
    toolsEnabled: true,
    confirmFileWrites: true,
    // 默认每次修改前先给方案并等确认。
    modifyMode: 'confirm',
    // 默认委托：系统检索交给辅助 AI，主 AI 上下文最省；需要全量工具时由用户切到「完整」。
    toolMode: 'delegated',
    skillTools: {},
    skillRuntime: {},
    skillEntryVisible: {},
    skillToolGrants: {},
    customTools: [],
    shellEnabled: true,
    shellTimeoutSec: DEFAULT_SHELL_TIMEOUT_SEC,
    shellMaxOutputKB: DEFAULT_SHELL_MAX_OUTPUT_KB,
    browser: {
      enabled: true,
      timeoutSec: DEFAULT_BROWSER_TIMEOUT_SEC,
      maxOutputKB: DEFAULT_BROWSER_MAX_OUTPUT_KB,
      allowedOriginsByProject: {}
    },
    maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
    costAlertYuan: DEFAULT_COST_ALERT_YUAN,
    balanceAlertYuan: DEFAULT_BALANCE_ALERT_YUAN,
    maxFileReadKB: DEFAULT_MAX_FILE_READ_KB,
    bufferMaxKB: DEFAULT_BUFFER_MAX_FILE_KB,
    outlineDrillMinLines: DEFAULT_OUTLINE_DRILL_MIN_LINES,
    modelLimits: {},
    verboseSse: false,
    ollamaModel: DEFAULT_OLLAMA_MODEL,
    recentProject: null,
    openedProjects: [],
    lastSessions: {},
    requirementsByProject: {},
    projectAssociations: {},
    writeAllowPathsByProject: {},
    projectInfo: { ...DEFAULT_PROJECT_INFO_FILTERS }
  }
}
