import type { AppLanguage } from './types'

/**
 * 界面文案字典。中文原文作 key，英文缺失时 t() 回退中文——这样次级界面不会被翻成
 * 半截英文，后续补词条只需往 EN 里加一行，不用改组件。
 *
 * 只放「界面文案」：工具名、字段名、IPC 通道、提示词规则不在这里（见 defaults/modes）。
 */
const EN: Record<string, string> = {
  // ---- 导航 / 通用 ----
  '收起左侧导航': 'Collapse sidebar',
  '展开左侧导航': 'Expand sidebar',
  '设置': 'Settings',
  '通用设置': 'General',
  '主 AI': 'Main AI',
  '辅助 AI': 'Auxiliary AI',
  '工具列表': 'Tools list',
  '当前可用的全部工具；主 AI 与各角色能调用哪些，到「角色」里配置。':
    'All currently available tools; configure what the Main AI and each role can call under Roles.',
  '自定义工具': 'Custom tools',
  '新建工具': 'New tool',
  '保存工具': 'Save tool',
  '可以调用 HTTP 接口，也可以写一段本地 JS 代码。':
    'Call an HTTP endpoint, or run a snippet of local JS code.',
  '实现方式': 'Implementation',
  '网络请求（HTTP）': 'HTTP request',
  '本地代码（JS）': 'Local code (JS)',
  '本地代码': 'Local code',
  '本地 JS 代码': 'Local JS code',
  '代码（参数在 args 里）': 'Code (parameters in args)',
  '代码不能为空。': 'Code cannot be empty.',
  '代码在本地沙箱执行：参数从 args 读取，可用 await；返回字符串或可 JSON 化的对象，结果会交给 AI。不提供 require / process。':
    'Code runs in a local sandbox: read parameters from args, await is supported, and the returned string or JSON value is passed to the AI. require / process are not available.',
  '载入示例': 'Load example',
  '参数（可选）': 'Parameters (optional)',
  '添加参数': 'Add parameter',
  '必填': 'Required',
  '说明（模型据此判断怎么填）': 'Description (how the model should fill it in)',
  'URL / 请求体 / 请求头里的 {参数} 会自动成为 string 参数；在这里声明可指定类型、说明和是否必填。':
    'Placeholders in the URL, body, or headers become string parameters automatically; declare them here to set their type, description, and whether they are required.',
  '本地代码工具的参数只能在这里声明，代码里用 args.参数名 读取。':
    'Local code tools can only declare parameters here; read them in code as args.<name>.',
  '参数名只能包含字母、数字、下划线，且不能以数字开头。':
    'Parameter names may only contain letters, digits, and underscores, and must not start with a digit.',
  '参数名重复，请换一个。': 'Duplicate parameter name, please change it.',
  '工具名只能包含字母、数字、下划线，且以字母开头。':
    'Tool names may only contain letters, digits, and underscores, and must start with a letter.',
  '工具名已存在，请换一个。': 'That tool name already exists.',
  'URL 必须是 http:// 或 https:// 地址。': 'URL must be an http:// or https:// address.',
  '查询指定城市的天气': 'Get the weather for a city',
  '方法': 'Method',
  '超时（秒，1–60）': 'Timeout (seconds, 1–60)',
  '请求头（每行 Name: Value）': 'Headers (one Name: Value per line)',
  '请求体（GET 不发送；可用 {参数} 占位）':
    'Body (not sent for GET; {placeholders} allowed)',
  '参数全部按字符串替换；缺参数时不会发请求，直接把缺项告诉模型。':
    'Parameters are substituted as strings; if one is missing, no request is sent and the model is told which are missing.',
  '工具名（模型调用时使用）': 'Tool name (used by the model)',
  '说明（告诉模型什么时候用）': 'Description (when the model should use it)',
  'URL（用 {参数} 占位）': 'URL (use {placeholders})',
  '删除自定义工具': 'Delete custom tool',
  '覆盖安装': 'Overwrite install',
  '同 id 的插件已安装，是否用当前目录覆盖旧版本？':
    'A plugin with the same id is installed. Overwrite it with this folder?',
  '新建插件项目': 'New plugin project',
  '创建中…': 'Creating…',
  '新建插件项目后回到聊天，直接说「给我做个插件」：AI 会先读插件手册，生成完自动安装并启用；后续改动说一声，它会覆盖安装。':
    'After creating a project, return to chat and say "make me a plugin": the AI reads the plugin guide, then installs and enables it automatically; later changes are overwrite-installed.',
  '输出设置': 'Output',
  '选择主 AI「修改文件后」的最终回答包含哪些小节；成功结果必含。仅对改文件的回答生效，纯问答不受影响；修改后不改动当前缓冲，下一次提问起生效。':
    'Choose which sections the Main AI final answer includes after it modifies files; the success result is always included. This only applies to answers that changed files, not pure Q&A; changes do not rewrite the current buffer and take effect from your next question.',
  '成功结果（必含）': 'Success result (required)',
  '成功结果始终包含，不能关闭': 'Success result is always included and cannot be turned off',
  '改了什么': 'Changes made',
  '遗留点': 'Open points',
  '其他说明': 'Other notes',
  '设置页面': 'Settings',
  '运行模式': 'Run mode',
  '调试模式': 'Debug mode',
  '发布模式': 'Release mode',
  '发布模式会隐藏顶栏的「检索缓冲」和「AI 调试」两个按钮；调试模式显示它们。默认发布模式。':
    'Release mode hides the Retrieval buffer and AI debug buttons in the top bar; debug mode shows them. Release is the default.',
  '界面外观': 'Appearance',
  '配色': 'Color theme',
  '深色': 'Dark',
  '浅色': 'Light',
  '跟随系统': 'Follow system',
  '语言': 'Language',
  '中文': 'Chinese',
  '英文': 'English',
  '助手行为': 'Assistant behavior',
  '保存': 'Save',
  '保存中…': 'Saving…',
  '取消': 'Cancel',
  '确定': 'OK',
  '确认操作': 'Confirm',
  'Esc 取消 · Enter 确认': 'Esc to cancel · Enter to confirm',
  '关联项目': 'Linked projects',
  '关闭项目': 'Close project',
  '关闭文件': 'Close file',
  '删除缓冲': 'Delete thread',
  '删除模型': 'Delete model',
  '关闭': 'Close',
  '关闭（Esc）': 'Close (Esc)',
  '隐藏': 'Hide',
  '显示': 'Show',
  '恢复默认': 'Restore default',
  '刷新': 'Refresh',
  '完成': 'Done',
  '继续': 'Continue',
  '删除会话': 'Delete session',
  '删除这个辅助模型': 'Delete this auxiliary model',
  '添加辅助模型': 'Add auxiliary model',
  '新增来源': 'Add provider',
  '拉取模型': 'Fetch models',
  '拉取中…': 'Fetching…',
  '先填写 API Key 再拉取': 'Enter an API key first, then fetch',
  '从服务端拉取可用模型列表': 'Fetch available models from the server',
  '填 Key 后点「拉取模型」自动列出': 'Enter a key, then click Fetch models to list them',
  '模型名称': 'Model name',
  '模型名称不能为空': 'Model name cannot be empty',
  '未填写模型名': 'No model name set',
  '显示名称': 'Display name',
  '模型来源': 'Provider',
  '接口地址（留空用预设）': 'API base URL (blank uses preset)',
  '自定义接口必须填写接口地址': 'Custom provider requires a base URL',
  '自定义接口根地址，例如 https://example.com/v1': 'Custom provider root URL, e.g. https://example.com/v1',
  '最大输出 Tokens': 'Max output tokens',
  'Temperature（采样温度）': 'Temperature',
  'Top P（核采样）': 'Top P (nucleus sampling)',
  '采样参数只对主 AI 生效（辅助请求不发送，用供应商默认）：Temperature 越低越确定，Top P 越低候选越少；默认 0.2 / 0.4；本地模型固定 0，不读这里的值。':
    'Sampling applies to the main AI only (auxiliary requests send nothing and use provider defaults): lower Temperature is more deterministic, lower Top P keeps fewer candidates. Defaults 0.2 / 0.4; local models always use 0 and ignore these values.',
  '思考强度': 'Reasoning effort',
  '低': 'Low',
  '中': 'Medium',
  '高': 'High',
  '未配置': 'Not configured',
  '未配置模型': 'No model configured',
  '未绑定功能': 'No function bound',
  '本地 Ollama · 独立请求，不参与主推理': 'Local Ollama · independent requests, not part of main reasoning',
  'Ollama 模型名称': 'Ollama model name',
  '请选择受支持的 Ollama 模型': 'Please select a supported Ollama model',
  '模型已就绪': 'Model ready',
  '正在准备本地模型…': 'Preparing local model…',
  '正在检查 Ollama…': 'Checking Ollama…',
  '刷新 Ollama 状态': 'Refresh Ollama status',
  '重新检查': 'Recheck',
  '部署中…': 'Deploying…',
  '一键部署': 'One-click deploy',
  '本地模型部署': 'Local model deployment',
  '主模型（主 AI）': 'Main model (Main AI)',
  '主模型名称留空时，暂由已配置的辅助模型代替。': 'If the main model name is blank, a configured auxiliary model is used instead.',
  '主 AI 的思维强度：越高越慢也越贵，默认高': 'Main AI reasoning effort: higher is slower and costlier; default is high',
  '辅助模型（辅助 AI）': 'Auxiliary models (Auxiliary AI)',
  '辅助模型配置方式': 'Auxiliary model setup',
  '按功能配置': 'By function',
  '按模型配置': 'By model',
  '辅助请求独立执行，不影响主 AI 的思考强度': 'Auxiliary requests run independently and do not affect the main AI reasoning effort',
  '一个功能最多绑定一个模型；绑定辅助模型即委托执行，绑定主 AI 即由主 AI 自己执行。': 'Each function binds at most one model; an auxiliary model delegates execution, the main AI runs it itself.',
  '单价为参考值，会随供应商调价变化，请按厂商账单核对后修改。': 'Prices are reference values and change with providers; verify against your provider bill before editing.',
  '设置与 API Key 只保存在本机用户目录。': 'Settings and API keys are stored only in your local user directory.',
  '系统提示词': 'System prompt',
  '编程高手角色规则': 'Coder role rules',
  '只在「编程高手」角色生效；普通回答、运维工程师不读这段。':
    'Applies to the Coder role only; the General response and Ops engineer roles do not read it.',
  '允许 AI 调用文件工具（读取、搜索、写入）': 'Allow AI to use file tools (read, search, write)',
  '允许 AI 执行 shell 命令（可能编辑或删除文件的命令需确认）':
    'Allow AI to run shell commands (commands that may edit or delete files need confirmation)',
  '修改前必须确认文件写入（取消后 AI 的修改直接写入磁盘；\n                  在修改确认画面勾选「不显示此画面」会自动取消此项）':
    'Require confirmation before writing files (if off, AI edits are written directly; checking "Do not show this again" in the confirmation dialog turns this off automatically)',
  '命令超时（秒）': 'Command timeout (s)',
  '命令输出上限（KB）': 'Command output limit (KB)',
  '最大工具轮数': 'Max tool rounds',
  '单文件读取上限（KB）': 'Single-file read limit (KB)',
  '防止超大文件占满内存': 'Prevent oversized files from filling memory',
  '发现 ${n} 个可关联项目': '${n} linkable project(s) found',
  '与当前项目互相关联': 'linked with the current project',
  '把「${a}」和「${b}」互相设为关联项目': 'Link "${a}" and "${b}" to each other',
  '添加关联可以让多个文件夹作为一个项目处理.(勾选要添加的)':
    'Linking lets several folders be handled as one project. (Check the ones to add.)',
  '添加项目关联': 'Link projects',
  '不再提示': 'Do not ask again',
  '未选择任何项目': 'No project selected',
  '该项目已不再提示': 'This project will not prompt again',
  '结构骨架下钻门槛（行）': 'Skeleton drill-down threshold (lines)',
  '输入单价（未命中）': 'Input price (cache miss)',
  '输入单价（缓存命中）': 'Input price (cache hit)',
  '输出单价（元/百万 Tokens）': 'Output price (CNY per million tokens)',
  '高峰计价': 'Peak pricing',
  '未启用': 'Off',
  '此刻平峰 · 按原价记账': 'Off-peak now · billed at base price',
  '此刻高峰 · 按 ×${m} 记账': 'Peak now · billed at ×${m}',
  '在设定的时间段内放大单价（供应商高峰价）':
    'Multiply unit prices inside the configured windows (provider peak rates)',
  '生效星期': 'Days',
  '高峰时段（本地时间）': 'Peak windows (local time)',
  '删除这个时段': 'Remove this window',
  '添加时段': 'Add window',
  '高峰倍数': 'Peak multiplier',
  '(高峰)': '(peak)',
  '只影响记账，不改你填的单价，也不影响请求内容或缓存。落在时段内的模型调用按「单价 × 倍数」计算费用，界面和费用提醒看到的都是放大后的金额；时段外仍按原价。结束时间不晚于开始时间表示跨零点。':
    'Only affects billing: your unit prices, request bodies and caches are untouched. Model calls inside the windows are billed as price × multiplier, and both the UI and the cost alert show the scaled amount; outside the windows the base price applies. An end time not later than the start time means the window crosses midnight.',
  '只作用于这个模型的费用记账，不改填写的单价。':
    'Only affects billing for this model; your unit prices stay unchanged.',
  '结束时间不晚于开始时间表示跨零点。时段内的调用按「单价 × 倍数」记账，时段外仍按原价。':
    'An end time not later than the start time means the window crosses midnight. Calls inside the window are billed as price × multiplier; outside it the base price applies.',
  '请先配置 API Key：没有 Key 的模型不会出现在主 AI 和辅助 AI 的可选列表里。':
    'Configure an API key first: models without a key do not appear in the main/auxiliary AI pickers.',
  '添加后请先在展开的卡片里配置 API Key（同供应商已有 Key 会自动借用）。':
    'After adding, configure the API key in the expanded card first (an existing key from the same provider is borrowed automatically).',
  '还没有配置 AI 模型': 'No AI model configured yet',
  '您还没有配置 AI 模型，是否现在配置？': 'No AI model is configured yet. Configure one now?',
  '现在配置': 'Configure now',
  '稍后再说': 'Later',
  '还没有 Key？按下面步骤申请：': 'No key yet? Follow these steps:',
  '打开申请页': 'Open the key page',
  '打开 DeepSeek 开放平台 platform.deepseek.com，用手机号或邮箱注册并登录':
    'Open the DeepSeek platform at platform.deepseek.com, sign up with a phone number or email, then sign in',
  '在左侧进入「API keys」，点「创建 API key」，名称随意填':
    'Open "API keys" on the left, click "Create API key", and name it as you like',
  '复制以 sk- 开头的密钥（只在创建时显示一次，请立即保存）':
    'Copy the key starting with sk- (shown only once — save it right away)',
  '到「充值」页面充值余额：按量计费，余额为 0 时调用会失败':
    'Top up your balance on the "Top up" page: billing is pay-as-you-go and calls fail with a zero balance',
  '把密钥粘贴到上方输入框，点右下角「保存」':
    'Paste the key into the field above, then click Save at the bottom right',
  '删除': 'Delete',
  '未命名模型': 'Unnamed model',
  '未填写模型': 'No model',
  '删除模型「${x}」？该模型的 API Key、单价和高峰计价会一起移除。':
    'Delete model "${x}"? Its API key, unit prices and peak pricing will be removed together.',
  '费用超出确认': 'Cost alert',
  '本次提问的累计花费': 'Cumulative cost of this question',
  '请填写主模型名称，或配置一个可用的辅助模型': 'Enter a main model name, or configure a usable auxiliary model',
  '自定义接口': 'Custom provider',

  // ---- 聊天 ----
  '先确认再修改': 'Confirm before modifying',
  '自动分析': 'Auto analyze',
  '修改方式：先确认再修改＝AI 先用 Mermaid 画出入口/输入/输出/位置/关键接口/中间物并等你确认，确认后才改文件；自动分析＝AI 直接分析并修改（写入确认弹窗仍照常生效）':
    'Modify mode: "Confirm before modifying" makes the AI draw a Mermaid plan (entry / input / output / location / key interfaces / intermediates) and wait for your confirmation before touching files; "Auto analyze" lets it analyze and edit directly (the write confirmation dialog still applies).',
  '修改方式固定为「先确认再修改」：AI 先给出方案与关键节点，等你确认后才改文件；这里只读展示，不能关闭':
    'Modify mode is fixed to "Confirm before modifying": the AI presents a plan and key points first and only edits files after your confirmation. It is shown read-only here and cannot be turned off.',
  'Mermaid 渲染失败，已显示源码': 'Mermaid rendering failed; showing the source',
  '查看源码': 'View source',
  '画面预览': 'Screen preview',
  '查看画面': 'View screen',
  '展开完整回答': 'Show full reply',
  '收起完整回答': 'Hide full reply',
  '正在渲染图…': 'Rendering diagram…',
  'AI 助手': 'AI Assistant',
  '展开回答': 'Expand answer',
  '收起回答': 'Collapse answer',
  'AI 正在回答：': 'AI is replying:',
  'AI 正在回答，请先停止或等待完成': 'AI is replying — stop it or wait until it finishes',
  'AI 生成中…': 'AI is generating…',
  '正在生成，可点击停止…': 'Generating — click to stop…',
  'AI 正在生成，请先停止后再关闭当前项目': 'AI is generating — stop it before closing the project',
  'AI 正在生成，请先停止后再切换项目': 'AI is generating — stop it before switching projects',
  'AI 正在生成，请先停止后再打开或切换项目': 'AI is generating — stop it before opening or switching projects',
  '向 AI 描述你的需求（Enter 发送）': 'Describe what you need (Enter to send)',
  'Enter 发送 · Shift/Ctrl+Enter 换行': 'Enter to send · Shift/Ctrl+Enter for a new line',
  '发送': 'Send',
  '请确认选择': 'Confirm your choices',
  '待确认': 'Pending confirmation',
  '单选': 'Choose one',
  '每个问题选择一项，选好后点击发送，也可补充说明；需要切换角色时，直接在输入框输入 / 选择。':
    'Choose one option per question, then click Send. You can also add a note; to switch roles, type / in the input box.',
  '停止': 'Stop',
  '新建会话': 'New session',
  '开始与 AI 结对编程': 'Start pairing with AI',
  '打开一个文件夹后，AI 才能读取项目文件并直接改代码。': 'Open a folder so AI can read project files and edit code.',
  '打开项目文件夹': 'Open project folder',
  '打开文件夹': 'Open folder',
  '打开文件夹…': 'Open folder…',
  '更换项目文件夹': 'Change project folder',
  '未打开项目': 'No project open',
  '就绪': 'Ready',
  '需求': 'Requirements',
  '文件': 'Files',
  '版本': 'Versions',
  '调试': 'Debug',
  '自动测试': 'Auto-test',
  '快速扫描': 'Quick scan',
  '缓冲路由': 'Buffer routing',
  '应用 AI 代码': 'Apply AI code',
  '添加附件（图片/文本/代码，最多 ${MAX_ATTACHMENTS} 个，也可直接拖入）': 'Add attachment (image/text/code, max ${MAX_ATTACHMENTS}; drag and drop also works)',
  '移除附件': 'Remove attachment',
  '查看图片': 'View image',
  '图片已压缩后再发送给模型，以节省 token': 'Images are compressed before sending to save tokens',
  '松开鼠标，将文件添加为附件': 'Release to add the file as an attachment',
  '无法识别拖入的文件路径，请点击回形针按钮选择附件': 'Cannot resolve the dropped path — use the paperclip button to choose a file',
  '折叠全部回答（只显示你的问题）': 'Collapse all replies (show only your questions)',
  '展开全部回答（恢复显示 AI 回答）': 'Expand all replies (show AI answers again)',
  '返回当前问题': 'Back to current question',
  '展开代码窗口（查看文件 / 变更对比）': 'Expand code panel (view files / diffs)',
  '收起代码窗口': 'Collapse code panel',
  '缓冲已超 200K，建议新建窗口': 'Buffer is over 200K — consider starting a new thread',
  '介绍一下这个项目的结构和主要模块。': 'Describe the structure and main modules of this project.',
  '帮我找出项目中可能存在的明显问题。': 'Find any obvious problems in this project.',
  '说明当前打开文件的作用。': 'Explain what the currently open file does.',
  '需求列表': 'Requirement list',
  '展开需求列表': 'Expand requirement list',
  '收起需求列表': 'Collapse requirement list',
  '记入需求': 'Save requirement',
  '把输入框内容记入需求列表（记完清空输入框）':
    'Save the input box content to the requirement list (the box is cleared afterwards)',
  '这条需求已在列表里': 'This requirement is already in the list',
  '已记入需求列表': 'Saved to the requirement list',
  '需求列表最多 ${x} 条，最早的一条已移除':
    'At most ${x} requirements — the oldest one was removed',
  '需求列表已清空': 'Requirement list cleared',
  '清空需求列表': 'Clear requirement list',
  '清空': 'Clear',
  '还没有需求：在输入框写一句，再点「记入需求」':
    'No requirements yet — type a line in the input box, then click Save requirement',
  '正在读取需求列表…': 'Loading requirement list…',
  '点击填入输入框（替换当前内容，并从列表移除）':
    'Click to fill the input box (replaces the content and removes this entry)',
  '已填入输入框，该条已从需求列表移除':
    'Filled into the input box — this entry was removed from the requirement list',
  '删除这条需求': 'Delete this requirement',
  '已把旧版需求列表的 ${x} 条迁移到当前项目':
    'Migrated ${x} entries from the legacy requirement list into the current project',

  // ---- 侧栏 / 会话 / 文件 / 版本 ----
  '可用缓冲': 'Available buffers',
  '归档日志': 'Archived logs',
  '可用缓冲已压缩': 'Thread compacted',
  '有文件被外部修改!': 'Files changed externally!',
  '提示词变更': 'System prompt changed',
  '手动压缩': 'Manual compaction',
  '复用压缩': 'Reuse compaction',
  '检索缓冲': 'Retrieval buffer',
  '对比上一次': 'Compare with previous',
  '回到原始数据': 'Raw data',
  '还没有检索记录，主 AI 调用智能搜索后自动生成':
    'No retrieval records yet — created automatically after the main AI runs a smart search',
  '选择左侧一条记录查看原始请求与返回':
    'Select a record on the left to inspect its raw request and response',
  '带上历史': 'History carried',
  '原始数据': 'Raw data',
  '语义': 'Semantic',
  '关键字': 'Keyword',
  '范围': 'Scope',
  '整个项目': 'Whole project',
  '耗时': 'Duration',
  '模式': 'Mode',
  '轮': 'rounds',
  '条': 'records',
  '条消息': 'messages',
  '仅清理工具明细': 'tool details cleared',
  '问题': 'Question',
  '还没有缓冲记录': 'No threads yet',
  '这个缓冲还没有消息': 'This thread has no messages',
  '这个缓冲正在回答，完成后才能删除': 'This thread is replying — delete it after it finishes',
  '这个缓冲正在回答，完成后才能压缩': 'This thread is replying — compact it after it finishes',
  '缓冲数据能提高 AI 推理能力、减少费用，但缓冲过大也会增加费用；点此手动压缩':
    'Buffer data improves AI reasoning and reduces cost, but an oversized buffer also increases cost; click to compact manually',
  '使用此缓冲': 'Use this thread',
  '搜索标题或对话内容': 'Search titles or messages',
  '没有匹配的缓冲': 'No matching threads',
  '还没有本地可用缓冲': 'No local buffers yet',
  '思考过程': 'Thinking',
  '· 当前': '· current',
  '你': 'You',
  '（已停止生成）': '(generation stopped)',
  '按名称过滤…': 'Filter by name…',
  '查看变更信息': 'View change info',
  '还没有打开项目': 'No project open',
  '刷新版本列表': 'Refresh versions',
  '加载更多（50 条）': 'Load 50 more',
  '加载中…': 'Loading…',
  '正在读取版本内容…': 'Loading version contents…',
  '已显示': 'Shown',
  '这个项目还没有版本记录。': 'No version history for this project yet.',
  '打开项目文件夹后，这里会按问答记录文件版本。': 'Open a project folder to record file versions per question.',
  '每个问答一个版本': 'one version per question',
  '问答': 'Q&A',
  '新建': 'New',
  '未命名问答': 'Untitled Q&A',
  '补充修改': 'Follow-up edit',
  '回滚': 'Rollback',
  '回到改前': 'Restore before',
  '回到改后': 'Restore after',
  '对比改前': 'Diff before',
  '对比改后': 'Diff after',
  '全部回到修改前': 'Restore all to before',
  '全部回到修改后': 'Restore all to after',
  '项目整体对比': 'Compare whole project',
  '让 AI 修改文件后，每次问答都会生成一个可回滚的版本。旧会话可在聊天下方的文件修改里直接点「回到改前 / 回到改后」。':
    'After AI edits files, every Q&A creates a rollback version. In older threads, use Restore before / Restore after in the file changes below the chat.',

  // ---- 文件信息 ----
  '项目内路径': 'Project path',
  '完整路径': 'Full path',
  '大小': 'Size',
  '最后修改': 'Last modified',
  '类型': 'Type',
  '复制路径': 'Copy path',
  '已复制${label}': 'Copied ${label}',
  '粘贴的图片': 'Pasted image',
  'Ollama 已安装，服务尚未启动': 'Ollama is installed, but the service is not running',
  '尚未安装 Ollama': 'Ollama is not installed',
  'Ollama 服务正在运行': 'Ollama service is running',
  'Ollama ${version} 正在运行': 'Ollama ${version} is running',
  '；版本过旧，需要升级': '; the version is too old and needs an upgrade',
  '；模型列表读取失败': '; failed to read the model list',
  '未知': 'Unknown',
  '无法以文本方式打开': 'cannot be opened as text',
  '二进制文件无法以文本方式打开': 'Binary files cannot be opened as text',
  '文件超过编辑器的文本读取上限（5MB），为节省内存只显示元数据。':
    'The file exceeds the editor text limit (5 MB); only metadata is shown to save memory.',
  '这是二进制文件，编辑器不做文本解码；如需查看内容请用系统中对应的应用打开。':
    'This is a binary file, so the editor does not decode it as text; open it with the appropriate system app to view its content.',
  '文件已不可读': 'Files are no longer readable',
  '查看文件信息': 'View file info',
  '关联项目已移除或路径失效，已剔除对应台账（缓冲未压缩）：':
    'Associated project removed or path invalid; ledger entries dropped (buffer not compacted):',
  'PNG 图片': 'PNG image',
  'JPEG 图片': 'JPEG image',
  'GIF 图片': 'GIF image',
  'WebP 图片': 'WebP image',
  'BMP 图片': 'BMP image',
  '图标文件': 'Icon file',
  'SVG 图片': 'SVG image',
  'PDF 文档': 'PDF document',
  'ZIP 压缩包': 'ZIP archive',
  'GZIP 压缩包': 'GZIP archive',
  'TAR 压缩包': 'TAR archive',
  '7z 压缩包': '7z archive',
  'RAR 压缩包': 'RAR archive',
  'JAR 包': 'JAR package',
  'WAR 包': 'WAR package',
  'Java 字节码': 'Java bytecode',
  '动态库': 'Shared library',
  '可执行文件': 'Executable',
  '原生模块': 'Native module',
  '字体文件': 'Font file',
  '视频': 'Video',
  '音频': 'Audio',
  '数据库文件': 'Database file',
  'Excel 表格': 'Excel spreadsheet',
  'Word 文档': 'Word document',
  'PPT 演示文稿': 'PowerPoint presentation',

  // ---- 弹窗 / 审批 ----
  '允许写入': 'Allow write',
  '允许执行': 'Allow run',
  '允许读取': 'Allow read',
  '允许打开': 'Allow open',
  '允许关闭': 'Allow close',
  '允许点击': 'Allow click',
  '允许输入': 'Allow type',
  '允许按键': 'Allow key',
  '拒绝': 'Deny',
  '拒绝执行': 'Deny run',
  '拒绝操作': 'Deny action',
  '拒绝授权': 'Deny grant',
  '修改文件': 'Modify file',
  '新建文件': 'New file',
  '局部修改': 'Partial edit',
  '写入文件': 'Write file',
  '执行命令': 'Run command',
  '执行结果': 'Result',
  '读取页面': 'Read page',
  '打开网页': 'Open page',
  '点击网页控件': 'Click page control',
  '输入网页文本': 'Type page text',
  '按下网页按键': 'Press page key',
  '浏览器': 'Browser',
  '页面': 'Page',
  '控件': 'Control',
  '按键': 'Key',
  '输入内容': 'Input',
  '（空文本）': '(empty text)',
  '写授权': 'Write grant',
  '费用提醒': 'Cost alert',
  '继续与否都不会改动已经拿到的工具结果。': 'Continuing or not does not change tool results already obtained.',
  '如果刚才误点了「暂不修改」，可在这里确认补上。': 'If you clicked "Skip for now" by mistake, you can confirm it here.',
  '暂不修改': 'Skip for now',
  '补充修改文件': 'Add follow-up edit',
  '确认后才会真正写入磁盘，暂不修改可在最终列表中补充。': 'Nothing is written until you confirm; skipped edits can be added in the final list.',
  '不显示此画面，下次直接修改': 'Do not show this again; write directly next time',
  '停下来': 'Stop here',
  '停下来出结论': 'Stop and conclude',
  '已拿到的工具结果不会因为停下来而丢失。': 'Tool results already obtained are not lost when you stop.',
  '工具轮数已达上限': 'Tool round limit reached',
  '只读': 'Read-only',
  '项目根目录': 'Project root',
  '项目路径': 'Project path',
  '项目允许写入的目录（不可扩大）': 'Directories the project may write to (cannot be expanded)',
  '关联项目需要写权限': 'Linked project needs write access',
  '开启写入并继续': 'Enable writing and continue',
  '点击「开启写入并继续」会立即把该关联项目改为可写，并从刚才中断处继续执行，不会重新询问模型。':
    'Clicking "Enable writing and continue" makes the linked project writable immediately and resumes from where it stopped without asking the model again.',
  '注意：这是破坏性或对外操作命令，请逐字核对后再决定是否允许执行。':
    'Warning: this command is destructive or has external effects. Read it character by character before allowing.',
  '命令将在上述目录以你的本机用户权限执行，不会传入已保存的 API Key；超时或输出过长会被自动终止/截断。':
    'The command runs in the directory above with your local user privileges; saved API keys are not passed in. Timeouts or oversized output are killed/truncated automatically.',
  '浏览器使用隔离会话，不继承你的登录状态。打开页面会记住当前项目的 origin 授权；点击、输入和按键每次都需确认。':
    'The browser uses an isolated session and does not inherit your login state. Opening a page remembers the origin grant for this project; clicks, typing, and key presses need confirmation each time.',
  '授权只对这组工具和当前项目生效，可在「设置 → 技能」中撤销；写入时仍会再次校验项目写权限目录。':
    'The grant applies only to this tool set and the current project; revoke it in Settings → Skills. Write access is still checked against the project allow-list.',
  '如果刚才误点了': 'If you clicked',
  '可在这里确认补上。': 'you can confirm it here.',

  // ---- 差异 / 编辑器 ----
  '修改前': 'Before',
  '修改后': 'After',
  '修改前（文件不存在）': 'Before (file did not exist)',
  '修改后（文件已删除）': 'After (file deleted)',
  '上一处修改': 'Previous change',
  '下一处修改': 'Next change',
  '回到第一处修改': 'Back to first change',
  '没有差异': 'No differences',
  '写入中…': 'Writing…',
  '只读对比': 'Read-only diff',
  '左侧为修改前内容，右侧为修改后内容；此窗口只读，不会影响项目文件。': 'Left is before, right is after; this window is read-only and does not affect project files.',
  '上方为原文件内容，新增/删除标记在行内显示；确认后写入项目文件。': 'Original content above, with additions/deletions marked inline; confirming writes to the project file.',
  '内容来自历史快照，仅供查看，不会改动项目文件。': 'Content comes from a historical snapshot — view only, project files are unchanged.',
  '点击跳转到对应位置': 'Click to jump to the location',
  '第 ${mark.changeIndex + 1} 处修改 · 第 ${mark.lineNumber} 行': 'Change ${mark.changeIndex + 1} · line ${mark.lineNumber}',
  '保存当前文件': 'Save current file',
  'Deep9999 工作台': 'Deep9999 Workbench',
  'AI 编程助手，支持项目浏览、代码编辑、工具调用与差异应用。': 'AI coding assistant with project browsing, code editing, tool calls, and diff application.',
  '打开一个文件夹后，可以在这里查看和编辑代码。': 'Open a folder to view and edit code here.',
  '拖动调整代码窗口宽度': 'Drag to resize the code panel',

  // ---- 工具卡 / 辅助 ----
  '读取文件': 'Read file',
  '读取整份': 'Read whole file',
  '读取片段': 'Read ranges',
  '按符号读取': 'Read by symbol',
  '搜索代码': 'Search code',
  '智能搜索': 'Smart search',
  '文件结构': 'File structure',
  '浏览目录': 'List directory',
  '项目结构': 'Project structure',
  '执行中…': 'Running…',
  '未执行': 'Not run',
  '无返回内容': 'No output',
  '调用参数': 'Arguments',
  '本工具产出': 'Tool output',
  '返回给主 AI 的结果': 'Result returned to the main AI',
  '收起': 'Collapse',
  '项目规则': 'Project rules',
  '项目规则AI提示词': 'Project rules AI prompt',
  '打开项目后可设置项目规则': 'Open a project to set project rules',
  '编辑': 'Edit',
  '未设置': 'Not set',
  '有未保存的改动': 'Unsaved changes',
  '项目规则已保存': 'Project rules saved',
  '字': 'chars',
  '保存后追加到系统提示末尾，只影响当前项目；改动后下一轮会压缩本项目的旧缓冲。':
    'Saved text is appended to the end of the system prompt and affects only this project; after a change the next turn compacts this project buffer.',
  '例如：回答本项目问题时，优先举测试文件里的例子…':
    'e.g. When answering questions about this project, prefer examples from the test files…',
  '展开全文': 'Show full text',
  '改前': 'Before',
  '改后': 'After',
  '发起本工具调用的模型轮次': 'Model round that issued this tool call',
  '含上文': 'Includes prior context',
  '本轮没有再调工具，直接给出结论。': 'No further tool calls this round; conclusion given directly.',
  '已是最后一步，不再计入后续请求。': 'Last step — not counted in later requests.',
  '正式回答 #${round}': 'Final answer #${round}',
  '回滚版本': 'Rollback version',
  '辅助 AI · 代码定位': 'Auxiliary AI · Locate',
  '辅助 AI · 子 Agent': 'Auxiliary AI · Sub-agent',
  '辅助 AI · 变更信息提炼': 'Auxiliary AI · Change info',
  '代码定位': 'Locate code',
  '子 Agent': 'Sub-agent',
  '快速扫描上下文': 'Quick context scan',
  '缓冲快速决策': 'Buffer decision',
  '变更信息': 'Change info',
  '概览': 'Overview',
  '变更信息提炼': 'Change info summary',
  '测试样例生成': 'Test authoring',
  '测试样例执行': 'Test running',
  '还没有辅助记录': 'No auxiliary records yet',
  '辅助步骤与扫描摘要单独存放；主 AI 调用仅汇总展示，工具正文仍在主对话。':
    'Auxiliary steps and scan summaries are stored separately; main AI calls are shown in aggregate, with tool bodies still in the main chat.',
  '辅助调用合计': 'Auxiliary calls total',
  '进行中': 'In progress',
  '已完成': 'Completed',
  '已跳过': 'Skipped',
  '失败': 'Failed',
  '打开报告': 'Open report',
  '（无提问文本）': '(no question text)',

  // ---- 变更信息 ----
  'Token 为本地估算，费用按输入 Token 换算，实际扣费以服务商账单为准。':
    'Tokens are estimated locally and cost is converted from input tokens; actual charges follow your provider bill.',
  '预计输入 Tokens': 'Estimated input tokens',
  '预计费用 · 缓存未命中': 'Estimated cost · cache miss',
  '预计费用 · 缓存命中': 'Estimated cost · cache hit',
  '当前计费模型': 'Billing model',
  '文件 / 目录': 'File / directory',
  'AI 扫描忽略文件': 'Ignored by AI scanning',
  '路径': 'Paths',
  '项目信息收录类型': 'Included file types',
  '多个扩展名用逗号分隔，留空=全部': 'Separate extensions with commas; empty = all',
  '例如 *.min.js,Secret.java': 'e.g. *.min.js,Secret.java',
  '例如 build,src/**/generated': 'e.g. build,src/**/generated',
  '重新更新': 'Refresh',
  '更新中…': 'Updating…',
  '复制内容': 'Copy content',
  '已复制': 'Copied',
  '复制失败': 'Copy failed',
  '字符数': 'Characters',
  '「路径 / 文件」是 AI 扫描和代码定位时直接忽略的目标；AI 只在命中批量垃圾（至少 3 个不同文件）时自动补充，也可以在这里或让 AI 直接修改。':
    'Paths / files are ignored by AI scanning and code location. AI only adds rules when hits contain bulk junk (at least 3 distinct files); you or AI can edit them directly here.',
  '「项目信息收录类型」只决定哪些扩展名进入文件清单，留空表示全部；「重新更新」只刷新文件清单，业务摘要与文件备注不会被改动。':
    'Included file types only control which extensions enter the file list (empty = all). Refresh only updates the file list; summaries and file notes are not changed.',
  '「重新更新」只刷新文件清单；业务摘要与文件备注由 AI 自动汇总，仅可查看，不会被重新更新改动。':
    'Refresh only updates the file list; AI-generated summaries and file notes are view-only and are not overwritten by a refresh.',

  // ---- Toast / 状态 ----
  '设置已保存': 'Settings saved',
  '已保存 ${target.path}': 'Saved ${target.path}',
  '已写入 ${request.path}': 'Wrote ${request.path}',
  '已补充修改 ${updated.path}': 'Updated ${updated.path}',
  '文件已更新：${change.path}': 'File updated: ${change.path}',
  '文件没有修改': 'File unchanged',
  '读取中…': 'Reading…',
  '请先打开项目文件夹': 'Open a project folder first',
  '当前模型还没有填写 API Key': 'The current model has no API key set',
  '请先在设置中填写主模型或辅助模型的模型名称': 'Set a model name for the main or an auxiliary model in Settings first',
  '变更信息尚未生成，可在右侧面板中点击「重新更新」。': 'Change info has not been generated — click Refresh in the right panel.',
  '已打开 ${opened?.name ??': 'Opened ${opened?.name ??',
  '已关闭 ${target?.name ??': 'Closed ${target?.name ??',
  '已打开的项目': 'Open projects',
  '联系我们': 'Contact us',
  '正在加载会话…': 'Loading conversation…',
  '还没有消息。写下你的问题或合作意向，我们会在这里回复你。':
    'No messages yet. Describe your question or partnership inquiry and we will reply here.',
  '输入消息，Enter 发送，Shift+Enter 换行':
    'Type a message — Enter to send, Shift+Enter for a new line',
  '客服': 'Support',
  '问题分类': 'Category',
  '问题反馈': 'Bug report',
  '咨询/建议': 'Questions / Suggestions',
  '投资/合作': 'Investment / Partnership',
  '开发/外包': 'Development / Outsourcing',
  'AI集成': 'AI integration',
  '其他': 'Other',
  '留言内容': 'Message',
  '留言内容不能为空': 'Message cannot be empty',
  '请填写您的问题、建议或合作意向': 'Enter your question, suggestion, or partnership inquiry',
  '每个客户端每天最多发送 3 条消息': 'Each client can send up to 3 messages per day',
  '今天还可发送 ${remaining} 条': '${remaining} messages remaining today',
  '发送中…': 'Sending…',
  '消息已发送，今天还可发送 ${remaining} 条': 'Message sent. You can send ${remaining} more today',
  '消息发送失败': 'Failed to send message',
  '添加图片（也可直接粘贴截图）': 'Add image (you can also paste a screenshot)',
  '移除图片': 'Remove image',
  '查看大图': 'View larger',
  '仅支持 PNG / JPG / WebP / GIF 图片': 'Only PNG / JPG / WebP / GIF images are supported',
  '单张图片不能超过 5MB': 'Each image must be 5MB or smaller',
  '每条消息最多 ${n} 张图片': 'Up to ${n} images per message',
  '${n} / ${m} 张图片 · ': '${n} / ${m} images · ',
  '图片内容为空': 'The image is empty',
  '关于': 'About',
  '关于 Deep9999': 'About Deep9999',
  '正在启动 Deep9999…': 'Starting Deep9999…',
  'Deep9999 AI 编程工作台 · 桌面版': 'Deep9999 AI coding workbench · Desktop',
  '查看修改内容': 'View changes',
  '查看版本修改内容': 'View version changes',
  '查看变更信息、Token 与费用估算（不会改动文件；在右侧面板中可重新更新文件清单）':
    'View change info, token and cost estimates (no files are changed; refresh the file list in the right panel)',
  '按问答记录的文件版本，可单文件或批量回滚': 'File versions recorded per Q&A; roll back single files or in bulk',
  '项目设置…': 'Project settings…',
  '已建立双向关联（只读）': 'Two-way link established (read-only)',
  '已快速关联「${name}」（只读，可在项目设置里改为可写）': 'Quick-linked "${name}" (read-only; make it writable in project settings)',
  '余额报警金额': 'Balance alert amount',
  '账户剩余余额': 'Account remaining balance',
  'DeepSeek 余额 ¥${balance}，已低于报警金额 ¥${limit}，请及时充值。':
    'DeepSeek balance ¥${balance} is below the alert amount ¥${limit}; please top up.',
  '快速关联「${item.name}」到当前项目（只读）': 'Quick-link "${item.name}" to this project (read-only)',
  '作为一个项目处理agent任务。': 'Treated as one project for agent tasks.',
  '当前文件（磁盘）': 'Current file (disk)',
  '当前文件（已不存在）': 'Current file (no longer exists)',
  '当前文件 ↔ ${target ===': 'Current file ↔ ${target ===',
  '当前文件 ↔ 版本 ${row.versionId.slice(0, 8)}': 'Current file ↔ version ${row.versionId.slice(0, 8)}',
  '该版本修改前': 'This version before',
  '该版本修改后': 'This version after',
  '该版本记录（${row.versionId.slice(0, 8)} 修改后）': 'Version record (${row.versionId.slice(0, 8)} after)',
  '左侧是当前磁盘上的内容，右侧是该版本保存的快照；此窗口只读。': 'Left is current disk content, right is the saved snapshot; read-only.',
  '左侧是当前磁盘上的内容，右侧是该版本记录里保存的「修改后」内容；此窗口只读。':
    'Left is current disk content, right is the "after" content stored in this version; read-only.',
  '这条记录没有保存修改内容，无法查看': 'This record has no saved changes to view',
  '文件已经是${label}的状态，无需回滚': 'The file is already in the "${label}" state; nothing to roll back',
  '已回滚 ${count} 个文件到${label}${result.rollbackVersionId ?': 'Rolled back ${count} files to ${label}${result.rollbackVersionId ?',
  '关闭 ${item.name}': 'Close ${item.name}',
  '删除会话「${session.title}」？': 'Delete thread "${session.title}"?',
  '删除会话「${title}」？删除后不可恢复，也不会归档。':
    'Delete thread "${title}"? This cannot be undone, and it is not archived.',
  '确定把 ${affected.length} 个文件恢复到「${version.question.slice(0, 24) ||': 'Restore ${affected.length} files to "${version.question.slice(0, 24) ||',
  '是否把「${previous.name}」和「${opened.name}」互相设为关联项目？\n': 'Link "${previous.name}" and "${opened.name}" to each other?\n',
  '已关闭写入确认：之后的修改会直接写入文件，可在「设置 → 通用设置」里恢复':
    'Write confirmation is off: later edits write directly to disk; restore it in Settings → General.',
  '历史缓冲快速决策失败': 'Buffer decision failed',
  '本地 Ollama 不可用，历史缓冲': 'Local Ollama unavailable, buffer',
  '本地 Ollama 不可用，项目笔记': 'Local Ollama unavailable, project notes',
  '已将本轮业务结论': 'Saved this turn\'s conclusions',
  '主 AI 推理：${effectiveProModel}': 'Main AI reasoning: ${effectiveProModel}',
  '主 AI · ${event.model}': 'Main AI · ${event.model}',
  '主 AI · ${mainModel}${auxiliary.length ?': 'Main AI · ${mainModel}${auxiliary.length ?',
  '错误': 'Error',
  '未知错误': 'Unknown error',
  'AI 请求执行命令': 'AI requests to run a command',
  'AI 调试': 'AI debug',
  '· 每个问答一个版本': '· one version per Q&A',
  '主 AI 使用哪个模型：选中后立即写入设置，对之后的提问生效（思考强度在「设置 → 主 AI」里调）':
    'Which model the main AI uses: saving takes effect for later questions (reasoning effort is set in Settings → Main AI)',
  '保存过滤配置并重新生成文件清单；AI 添加的业务摘要与文件备注不会被改动':
    'Save filter settings and regenerate the file list; AI-generated summaries and file notes are not changed',
  '元': 'CNY',
  '勾选后，每次提问只要发生写盘改动，就自动生成并执行测试用例（会额外消耗辅助 AI 额度）；关闭本应用后自动取消':
    'When checked, any file write triggers automatic test generation and execution (uses extra auxiliary AI quota); turned off when the app closes',
  '只把这个文件恢复到修改前': 'Restore only this file to before',
  '只把这个文件恢复到修改后': 'Restore only this file to after',
  '已经拿到的工具结果不会因为停下来而丢失。': 'Tool results already obtained are not lost when you stop.',
  '技能请求写入权限': 'Skill requests write permission',
  '把该版本的全部文件恢复到修改前': 'Restore all files in this version to before',
  '把该版本的全部文件恢复到修改后': 'Restore all files in this version to after',
  '混合模型费用按各模型价格快照汇总。': 'Mixed-model cost is summed from each model\'s price snapshot.',
  '用当前文件与该版本的修改前内容对比': 'Compare current file with this version\'s before content',
  '用当前文件与该版本的修改后内容对比': 'Compare current file with this version\'s after content',
  '用当前项目文件对比这个版本，列出该版本之后又被改动过的文件':
    'Compare this version with current project files and list files changed since then',
  '费用明细': 'Cost breakdown',
  '这一轮请求没有带入上一轮的工具结果，费用主要是本轮思考与输出。':
    'This request did not carry over the previous tool results; cost is mainly this round\'s reasoning and output.',
  'AI 准备写入': 'AI is about to write',
  '业务结论': 'Business conclusion',
  '修改前必须确认文件写入（取消后 AI 的修改直接写入磁盘； 在修改确认画面勾选「不显示此画面」会自动取消此项）':
    'Require write confirmation before modifying files (if unchecked, AI edits are written straight to disk; checking "Don\'t show this again" in the confirmation dialog unchecks this option)',
  '勾选后点「允许写入」会关闭写入确认；可在「设置 → 通用设置 → 修改前必须确认」里恢复':
    'Checking this and clicking "Allow write" turns off write confirmation; restore it under Settings > General > Require write confirmation',
  '发送回答': 'Send reply',
  '在右侧打开文件': 'Open file on the right',
  '工具卡片上的金额是「决定调用该工具的那一轮请求」的费用，包含此前所有工具结果（一次调用触发多个工具时为整次调用，不按工具拆分）；工具自己产出的正文要到下一轮请求才计费。':
    'The amount on a tool card is the cost of the request that decided to call that tool, including all earlier tool results (when one call triggers several tools it is one request, not split per tool); the text produced by the tool itself is billed on the next request.',
  '按回复生成时的价格快照计算，包含缓冲快速决策。开了高峰计价的话，金额已按当时的倍数放大，对账时用「单价 × 倍数」。':
    'Calculated from the price snapshot at reply time, including quick buffer decisions. If peak pricing is on, the amount already includes that multiplier; reconcile with price × multiplier.',
  '收起这条': 'Collapse this',
  '文件备注': 'File notes',
  '本地调用不产生云端 API 费用；服务未启动、模型未安装或调用失败时会自动回退主 AI。代码定位这类需要工具调用的任务也能绑本地模型，但本地推理明显更慢：有显卡时单次约 15–25 秒，纯 CPU 约 1–3 分钟。':
    'Local calls incur no cloud API cost; if the service is not running, the model is missing, or a call fails, it falls back to the main AI automatically. Tool-using tasks such as code location can also be bound to a local model, but local inference is noticeably slower: roughly 15-25 s per call with a GPU, 1-3 min on CPU only.',
  '正在生成…': 'Generating…',
  '直接点选，或自己补充：': 'Pick one directly, or add your own:',
  '超过该行数的函数会再往下钻一层（例如列出内部每个 ipcMain.handle、case 分支、state）。 默认 150 行；填 0 表示不钻取。':
    'Functions longer than this are drilled down one more level (e.g. listing every ipcMain.handle, case branch, state inside). Default 150 lines; enter 0 to disable drilling.',
  '辅助 AI 只做三件事：判断用哪份缓冲、快速扫描项目线索、有文件改动时压缩项目笔记。 它们的步骤、摘要和费用都会单独记在这里，不会混进主对话。':
    'Auxiliary AI does only three things: decide which buffer to use, quickly scan project clues, and compress project notes when files change. Their steps, summaries, and costs are recorded separately here, not mixed into the main conversation.',
  '这张图没有数据。': 'This chart has no data.',
  '这张图没有节点。': 'This chart has no nodes.',
  '这条笔记来自旧版本会话，没存下明细；内容已写入变更信息，可在顶栏「查看变更信息」里看到。':
    'This note comes from an older session and its details were not saved; the content was written into change info and can be seen via View change info in the top bar.',
  '这次改动不在任何一条已知调用链上。': 'This change is not on any known call chain.',
  '选供应商、填 Key、拉取模型即可切换主 AI。负责核心推理、根因分析和方案制定； 思维强度在这里设，聊天输入框右下角只负责切换模型。':
    'Pick a provider, enter a key, fetch models — that switches the main AI. It handles core reasoning, root-cause analysis, and planning; set reasoning strength here, the selector at the bottom-right of the chat box only switches models.',
  '项目笔记': 'Project notes',
  '以上内容已写进变更信息（业务摘要 / 文件备注），后续提问会随文件清单一起复用。':
    'The above has been written into change info (business summary / file notes) and will be reused together with the file list in later questions.',
  '本次授权目录（一行一个，相对项目根或 @关联项目/子路径）':
    'Directories authorized this time (one per line, relative to the project root or @linked-project/subpath)',
  '全部关联（只读）': 'Link all (read-only)',
  '设置关联…': 'Set up links…',
  '还有 ${n} 个已打开项目没关联到当前项目，关联后 AI 才能读写它们的代码。':
    '${n} other opened project(s) are not linked to the current project; link them so the AI can read and write their code.',
  '已关联 ${n} 个项目（只读，可在项目设置里改为可写）':
    'Linked ${n} project(s) (read-only; make them writable in project settings)',
  '已把关联项目「${name}」设为可写': 'Linked project "${name}" is now writable',
  '整理摘要': 'Organize summary',
  '整理中…': 'Organizing…',
  '用辅助 AI 把这条问答整理成业务摘要与标签（会产生费用）':
    'Use the auxiliary AI to turn this Q&A into a business summary and tags (incurs cost)',
  '已整理到 docs': 'Organized into docs',
  '已整理业务摘要与标签': 'Business summary and tags organized',
  '业务摘要已写进 docs，标签已写进变更信息。':
    'Business summary written to docs; tags written into change info.',
  '本轮没有新增业务摘要或标签': 'No new business summary or tags this round',
  '本轮没有新增业务摘要或标签。': 'No new business summary or tags this round.',
  '整理摘要失败，请稍后重试': 'Could not organize summary, please retry',
  '已写进项目根目录 docs 下的整理文档。':
    'Written to the docs under docs in the project root.',
  '以上内容已写进项目根目录 docs 下的整理文档。':
    'The above has been written to the docs under docs in the project root.',
  '这条笔记来自旧版本会话，没存下明细；内容已写进独立整理文档。':
    'This note comes from an older session and has no saved details; the content is in the standalone docs.',
  '画面': 'Screens',
  '流程': 'Flows',
  '标签': 'Tags',
  '整理文档': 'Organized docs',
  '整理文档独立存放在项目根目录 docs，不进入变更信息与 Token 估算。':
    'Organized docs live separately in docs at the project root; they are not part of change info or token estimates.',
  '业务摘要独立存放在项目根目录 docs。':
    'The business summary lives in docs at the project root.',
  '这个文件还没有标签，可在问答下方点「整理摘要」。':
    'No tags for this file yet; click "Organize summary" below an answer.',
  '该项目的问答还在进行，完成后再关闭':
    'This project\'s Q&A is still running; wait until it finishes',
  '这条修改记录还没有归档日志':
    'This change record has no archived log yet',
  '取消收录':
    'Remove from saved',
  '移除':
    'Remove',
  '已取消收录':
    'Removed from saved',
  '这条回答没有可收录的内容':
    'This answer has nothing to save',
  '当前对话还没有保存成会话，暂时不能收录':
    'This conversation has not been saved as a thread yet, so it cannot be saved',
  '已经添加收录列表。':
    'Added to the saved list.',
  '删除这组问答':
    'Delete this Q&A pair',
  '这条提问和它的回答会同时从缓冲与归档日志里移除，无法撤销。':
    'The question and its answer will be removed from both the thread and the archived log. This cannot be undone.',
  '删除失败：这组问答已经不在缓冲里':
    'Delete failed: this Q&A pair is no longer in the thread',
  '已删除这组问答':
    'Q&A pair deleted',
  '原会话已归档或删除，只能查看收录时的快照':
    'The original thread was archived or deleted; only the saved snapshot is available',
  '这条收录不属于任何项目，只能在这里查看快照':
    'This saved answer is not linked to any project; only the snapshot is available here',
  '这条问答已从缓冲删除，只能查看收录时的快照':
    'This Q&A pair was deleted from the thread; only the saved snapshot is available',
  '这条问答没有关联项目':
    'This Q&A pair has no linked project',
  '委托模式下辅助 AI 还没配好：请在「设置 → 辅助 AI」选择已配置模型，或到「模型设置」填好 Key':
    'Auxiliary AI is not configured in delegate mode: select a configured model under Settings → Auxiliary AI, or add a key in Model settings',
  '这条归档日志已不存在':
    'This archived log no longer exists',
  '这个缓冲正在回答，请先停止或等它完成':
    'This thread is replying — stop it or wait until it finishes',
  '归档日志只读预览':
    'Archived log — read-only preview',
  '这份归档问答还没有载入缓冲，发送消息后才会创建/续接缓冲。':
    'This archived Q&A has not been loaded into a thread yet; sending a message will create or resume one.',
  '拖动调整导航宽度':
    'Drag to resize the sidebar',
  '收起右侧窗口':
    'Collapse the right panel',
  '展开右侧窗口':
    'Expand the right panel',
  '管理插件':
    'Manage plugins',
  '恢复默认聊天':
    'Restore default chat',
  '变更信息常驻：文件改动、骨架、关系与问答都在这里':
    'Change info stays open: file changes, outlines, relations and Q&A are all here',
  '差异':
    'Diff',
  '文件信息':
    'File info',
  '正在读取变更信息…':
    'Loading change info…',
  '未关联项目':
    'No linked project',
  '收录':
    'Saved',
  '收藏的 AI 回答，跨项目集中查看':
    'Saved AI answers, collected across projects',
  '还没有收录任何回答':
    'No saved answers yet',
  '点 AI 回答右上角的星标，就能把这条回答收进这里。':
    'Click the star at the top right of an AI answer to save it here.',
  '（未记录提问）':
    '(question not recorded)',
  '手动指定':
    'Set manually',
  '软件自带':
    'Bundled',
  '系统':
    'System',
  '安装失败':
    'Installation failed',
  '这个路径跑不起来 git：':
    'Git does not run from this path:',
  '（空）':
    '(empty)',
  '正在准备下载…':
    'Preparing download…',
  '下载中':
    'Downloading',
  '下载中…':
    'Downloading…',
  '解压中…':
    'Extracting…',
  '版本功能需要 Git，当前检测不到。':
    'Version history needs Git, which was not found.',
  '没有它，改文件后不会生成可回滚的版本。':
    'Without it, file edits do not create rollback versions.',
  '安装 / 设置':
    'Install / set up',
  '一键安装 Git（约 45MB）':
    'Install Git in one click (about 45 MB)',
  '下发到软件目录，不需要管理员权限，不改系统 PATH。':
    'Installed into the app directory; no admin rights and no changes to your system PATH.',
  '也可以用系统的包管理器安装：':
    'You can also install it with your system package manager:',
  '在终端里执行下面这条命令：':
    'Run the following command in a terminal:',
  '复制':
    'Copy',
  '这条命令会要求输入系统密码。':
    'This command will ask for your system password.',
  '换一份 git？填它的完整路径，留空则恢复自动查找：':
    'Use another Git? Enter its full path; leave blank to restore auto-detection:',
  '已经装好但没被找到？直接指定 git 的完整路径：':
    'Installed but not detected? Enter the full path to Git:',
  '使用这个':
    'Use this',
  '当前：':
    'Current:',
  '改完点这里重新检测：':
    'Click here to recheck after changing:',
  '重新检测':
    'Recheck',
  '文件清单已更新':
    'File list updated',
  '变更信息视角':
    'Change info view',
  '回到概览：Token 估算、过滤规则、业务摘要与清单原文':
    'Back to overview: token estimate, filters, business summary and raw file list',
  '文件修改':
    'File changes',
  '向下滚动到「功能修改记录」：一行一个功能，点开看对应问答':
    'Scroll down to Feature changes: one feature per row, click to see its Q&A',
  '功能修改记录':
    'Feature changes',
  '文件清单':
    'File list',
  '尚未生成文件清单，可到「概览」里点「重新更新」生成。':
    'No file list yet — click Refresh in Overview to generate one.',
  '改动文件不在当前文件清单里，可到「概览」里点「重新更新」更新清单。':
    'Changed files are not in the current list — click Refresh in Overview to update it.',
  '当前没有改动文件，「文件修改」只列改过的文件。':
    'No files changed yet; File changes only lists edited files.',
  '本轮改动过的文件':
    'Files changed this round',
  '切换到该关联项目，在它自己的变更信息里查看改动':
    'Switch to that linked project to see its changes in its own change info',
  '本轮当前项目没有文件改动；改动都在关联项目里，点上面的按钮切过去查看。':
    'No files changed in this project this round; changes are in linked projects — use the button above to switch.',
  '本轮还没有文件改动。AI 写入文件后，这里会自动列出并展开所在目录。':
    'No file changes this round. Once AI writes files, they appear here with their folders expanded.',
  '清单过滤规则':
    'File list filters',
  '保存过滤配置并重新生成文件清单；业务摘要与文件备注不会被改动':
    'Save filters and regenerate the file list; the business summary and file notes stay unchanged',
  '暂无':
    'None',
  'AI 只在检索命中出现批量垃圾数据（备份/导出/临时目录、生成物、日志等，命中至少 3 个不同文件）时添加规则；命中的目录不进入文件清单，命中的文件不参与代码定位。规则由 AI 维护，此处只读。':
    'AI adds a rule only when search hits bulk junk (backups, exports, temp folders, build output, logs; at least 3 different files). Matched folders are excluded from the file list and matched files are not used for code location. Rules are maintained by AI and shown read-only here.',
  'Token 与费用（按文件清单估算）':
    'Tokens and cost (estimated from the file list)',
  '业务摘要':
    'Business summary',
  '现在还没有业务摘要':
    'No business summary yet',
  '变更信息原文（Token 估算依据）':
    'Raw change info (basis of the token estimate)',
  '未命名需求':
    'Untitled requirement',
  '本轮修改记录':
    'Changes this round',
  '按文件名或功能描述过滤':
    'Filter by file name or feature description',
  '这一轮没有可展示的修改记录。':
    'No changes to show this round.',
  '当前没有改过的文件，「文件修改」只列改过的文件。':
    'No files changed yet; File changes only lists edited files.',
  '这个项目还没有 AI 修改记录。':
    'No AI changes recorded for this project.',
  '没有匹配的功能修改记录。':
    'No matching feature change records.',
  '点击打开这条修改的归档日志：左侧切到「归档日志」并选中该条':
    'Open the archived log for this change: switch to Archived logs on the left and select it',
  '打开归档':
    'Open archived log',
  '在左侧版本列表里定位这次修改':
    'Locate this change in the version list on the left',
  '这条记录来自旧版本，没有关联版本':
    'This record is from an older version and has no linked version',
  '在右侧打开这个文件的详情':
    'Open this file\'s details on the right',
  '本轮改动':
    'Changed this round',
  '打开文件':
    'Open file',
  '与其它文件的关系':
    'Relations to other files',
  '分析中…':
    'Analyzing…',
  '重新分析':
    'Analyze again',
  '按语法树索引分析这个文件调用了谁、又被谁调用…':
    'Analyze via the syntax index who this file calls and who calls it…',
  '暂时拿不到关系图，可点「重新分析」重试。':
    'The relation graph is unavailable; click Analyze again to retry.',
  '索引里没有和这个文件相关的跨文件调用。':
    'No cross-file calls involving this file in the index.',
  '结构骨架':
    'Outline',
  '解析中…':
    'Parsing…',
  '这个文件没有可解析的结构。':
    'No parseable structure in this file.',
  '收起调用传导':
    'Hide call chain',
  '在函数名下方展开它的调用传导':
    'Expand its call chain below the function name',
  '没能解析出调用链，可再点一次重试。':
    'Could not resolve the call chain; click again to retry.',
  '本文件的修改记录':
    'Change history of this file',
  '这一轮没有改这个文件。':
    'This file was not changed this round.',
  '这个文件还没有被 AI 改过。':
    'This file has not been edited by AI yet.',
  '源码里没有这个符号的定义':
    'No definition of this symbol in the source',
  '未能解析出调用链':
    'Could not resolve the call chain',
  '相关业务':
    'Related business',
  '文件关系图':
    'File relation graph',
  '点击放大关系图':
    'Click to enlarge the graph',
  '放大':
    'Zoom in',
  '这个文件调用别人':
    'Files this file calls',
  '别人调用这个文件':
    'Files calling this file',
  '关闭放大视图':
    'Close enlarged view',
  '点节点打开对应文件；按 Esc 关闭':
    'Click a node to open its file; press Esc to close',
  '收录的回答':
    'Saved answer',
  '问':
    'Q',
  '复制回答':
    'Copy answer',
  '切换到原会话并定位到这条提问':
    'Switch to the original thread and locate this question',
  '打开原对话':
    'Open original conversation',
  '搜提示词内容、标题或文件名':
    'Search prompt text, titles or file names',
  '重新读取':
    'Reload',
  '没有匹配的提示词。':
    'No matching prompts.',
  '可改':
    'Editable',
  '复制全文':
    'Copy full text',
  '生效时机':
    'When it applies',
  '左侧选一条查看全文。':
    'Select an entry on the left to view the full text.',
  '个问题正在回答':
    'question(s) being answered',
  '回答风格':
    'Answer style',
  '态度严谨':
    'Rigorous',
  '思维发散':
    'Creative',
  '发送已点选的选项':
    'Send selected choices',
  '收录的 AI 回答，跨项目集中查看':
    'Saved AI answers, collected across projects',
  'AI 正在回答':
    'AI is replying',
  '删除：确认后直接从列表移除，不归档':
    'Delete: removed from the list immediately after confirmation, without archiving',
  '点击展开/收起这条回答':
    'Click to expand/collapse this answer',
  '已收录，点击取消':
    'Saved — click to remove',
  '收录这条回答，可在左侧「收录」里随时查看':
    'Save this answer so you can find it under Saved on the left',
  '删除这组问答，缓冲和归档日志一并移除':
    'Delete this Q&A pair from both the thread and the archived log',
  '路由打分':
    'Routing score',
  '收起执行步骤':
    'Collapse steps',
  '展开全部执行步骤':
    'Expand all steps',
  '执行步骤':
    'Steps',
  '本次主 AI 的总花费':
    'Total spend of the main AI this round',
  '主花费':
    'Main spend',
  '（当前还没有缓冲）': '(no buffer yet)',
  '项目外写入授权':
    'Out-of-project write grant',
  '覆盖文件':
    'Overwrite file',
  '这个位置不在当前项目的可写目录内。读取不受限制，写入需要你明确授权。':
    'This location is outside the current project\'s writable directories. Reads are unrestricted; writing requires your explicit grant.',
  '目的':
    'Purpose',
  '选「本次操作都允许」后，本次提问里同一目录下的后续写入不再询问；下次提问仍会重新确认。':
    'Choosing "Allow all this turn" skips further prompts for the same directory in this question; the next question asks again.',
  '仅本次允许':
    'Allow this time only',
  '本次操作都允许':
    'Allow all this turn',
  '选「本次操作都允许」后，本次提问里同一目录的后续命令不再询问。':
    'Choosing "Allow all this turn" skips further prompts for commands from the same directory in this question.',
  '搜索标题 / 问题 / 总结 / 版本号':
    'Search titles / questions / summaries / version IDs',
  '没有匹配的归档日志':
    'No matching archived logs',
  '点击预览归档问答，发送消息后才会创建缓冲':
    'Click to preview an archived Q&A; a thread is created when you send a message',
  '超期归档':
    'Expired archive',
  '修改后归档':
    'Archived after edit',
  '手动归档':
    'Manual archive',
  '删除这个模型':
    'Delete this model',
  '请先在「模型设置」里添加模型并填写模型名称与 API Key，再到「主 AI」里选择':
    'Add a model with a name and API key under Model settings first, then select it under Main AI',
  '模型设置':
    'Model settings',
  '界面插件':
    'UI plugins',
  '提示词':
    'Prompts',
  '负责核心推理、根因分析和方案制定；供应商、Key 与单价在「模型设置」里按模型配置。':
    'Handles core reasoning, root-cause analysis and planning; providers, keys and prices are configured per model in Model settings.',
  '还没有可用模型：请先到「模型设置」添加模型并填写 API Key。':
    'No model available: add one with an API key in Model settings first.',
  '主 AI 模型':
    'Main AI model',
  '未选择':
    'Not selected',
  '模型列表':
    'Models',
  '每个模型独立保存供应商、API Key 与单价；主 AI 与辅助 AI 都从这份列表里选。':
    'Each model stores its own provider, API key and prices; both the main and auxiliary AIs pick from this list.',
  ' · 缺 Key':
    ' · key missing',
  '添加模型':
    'Add model',
  '本地模型（Ollama）':
    'Local model (Ollama)',
  'Mermaid 渲染超时':
    'Mermaid render timed out',
  '点击放大':
    'Click to enlarge',
  '流程图':
    'Flowchart',
  '缩小':
    'Zoom out',
  '适应宽度':
    'Fit width',
  '适应':
    'Fit',
  '在右侧变更信息里查看这次修改':
    'View this change in the right-hand change info',
  '用当前项目全部文件对比这个版本的全部文件':
    'Compare all files in the current project with all files in this version',
  '卸载界面插件':
    'Uninstall UI plugin',
  '卸载':
    'Uninstall',
  '安装自己开发的 HTML / React / Vue 静态产物，替换主聊天或添加多个右侧窗口。':
    'Install your own static HTML / React / Vue build to replace the main chat or add extra right-side panels.',
  '刷新插件列表':
    'Refresh plugin list',
  '插件目录':
    'Plugin folder',
  '安装中…':
    'Installing…',
  '安装本地插件':
    'Install local plugin',
  '主聊天界面':
    'Main chat UI',
  'Deep9999 默认聊天':
    'Deep9999 default chat',
  '选择后立即生效，并保存到本机；禁用或卸载后自动恢复默认聊天。':
    'Takes effect immediately and is saved locally; disabling or uninstalling restores the default chat.',
  '还没有界面插件':
    'No UI plugins yet',
  '点击「安装本地插件」，选择包含 plugin.json 的插件目录。':
    'Click Install local plugin and choose a folder containing plugin.json.',
  '当前主聊天':
    'Current main chat',
  '已启用':
    'Enabled',
  '已禁用':
    'Disabled',
  '无宿主权限':
    'No host permissions',
  '本次回答的文件修改列表':
    'File changes in this answer',
  '查看本轮所有修改（右侧变更信息）':
    'View all changes this round (change info on the right)',
  '查看所有修改':
    'View all changes',
  '对比当前文件与修改前版本':
    'Compare current file with the before version',
  '对比当前文件与修改后版本':
    'Compare current file with the after version',
  '自动测试由本机执行，不耗模型额度':
    'Auto-tests run locally and do not consume model quota',
  '向 AI 描述你的需求\n输入 / 选择角色':
    'Describe what you need\nType / to choose a role',
  '（未配置 Key）':
    '(no key configured)',
  'AI 配置':
    'AI setup',
  '${x} 个改动文件':
    '${x} changed files',
  '${x} 个文件':
    '${x} files',
  '共 ${total} 个版本':
    '${total} versions',
  '外部更改':
    'External change',
  '${path}\n点击查看该文件的修改前 → 修改后差异':
    '${path}\nClick to view the before → after diff of this file',
  '${model}（缺 Key 或未在列表中）':
    '${model} (no key or not in the list)',
  '查看 ${path} 本轮的修改':
    'View this round\'s changes to ${path}',
  '确定卸载「${name}」吗？只会删除应用内副本，不会删除你开发时的源目录。':
    'Uninstall "${name}"? Only the in-app copy is removed; your source folder is left intact.',
  '插件开发约定与可用 API':
    'Plugin development conventions and available APIs',
  '目录根放置 plugin.json，entry 指向构建后的 HTML。React / Vue 请先构建为纯静态文件，并使用相对资源路径；插件在独立沙箱 iframe 中运行，没有 Node、Electron、任意写文件或 Shell 能力。':
    'Put plugin.json at the folder root with entry pointing to the built HTML. Build React/Vue as pure static files and use relative asset paths; plugins run in an isolated sandbox iframe with no Node, Electron, arbitrary file writes or Shell access.',
  '我的窗口':
    'My panel',
  '自定义界面':
    'Custom UI',
  '页面加载后向 parent 发送 source=deep9999-plugin、apiVersion=1、type=ready 和 URL 中的 instanceId；宿主返回 type=init。调用 API 时发送 type=request、requestId、method、params，宿主以 type=response 回应。context.changed 事件会推送最新上下文。':
    'On page load, send source=deep9999-plugin, apiVersion=1, type=ready and the instanceId from the URL to parent; the host replies with type=init. To call an API, send type=request, requestId, method and params; the host replies with type=response. The context.changed event pushes the latest context.',
  '方法：context.get、chat.send、project.readFile、ui.openFile、ui.notify。除 context.get 外均需在 permissions 中声明对应权限。':
    'Methods: context.get, chat.send, project.readFile, ui.openFile, ui.notify. All except context.get require the matching permission declared in permissions.',
  '「路径 / 文件」是 AI 扫描和代码定位时直接忽略的目标；AI 只在命中批量垃圾（至少 3 个不同文件）时自动补充，也可以直接修改。':
    'Paths / files are targets the AI skips directly during scanning and code location; AI only adds rules when it hits bulk junk (at least 3 different files), and you can edit them directly.',
  '关闭（不使用）':
    'Off (not used)',
  '项目管理者负责和用户沟通、总结业务，并在回答前完成用户行为判断（选择主 AI 角色）、扫描、项目笔记与代码定位；子 Agent 由辅助 AI 执行。所有技能统一跟随这里的模型。':
    'The project manager talks with the user, summarizes business context and classifies intent before answering (main AI role), quick-scans and scores buffers; the sub-agent is executed by the auxiliary AI. All skills follow the model configured here.',
  '还没有可用模型：请先到「模型设置」添加模型并填写 API Key，再回来选择辅助 AI。':
    'No model available: add one with an API key under Model settings first, then select the auxiliary AI here.',
  '辅助 AI 模型':
    'Auxiliary AI model',
  '（各功能分别设置）':
    '(configured per function)',
  '（未启用任何辅助功能）':
    '(no auxiliary function enabled)',
  '（由主 AI 直接执行）':
    '(run directly by the main AI)',
  '（未配置，请到模型设置补 Key）':
    '(not configured - add a key in Model settings)',
  '选择一次即可让所有辅助功能跟随该模型，并重置下方的思考强度。':
    'Choose once to make all auxiliary functions follow this model and reset their reasoning effort below.',
  '每个辅助功能可以单独设置思考强度，不影响其他功能共用的模型。':
    'Each auxiliary function can set its own reasoning effort without changing the model shared by the others.',
  '工具或终端权限已关闭，AI 无法执行命令；请先到「通用设置 → 助手行为」开启后再试。':
    'Tools or terminal permission is off, so the AI cannot run commands; enable it under Settings > General > Assistant behavior and try again.',
  '点按钮写入聊天输入框，交给 AI 按当前系统排查；它无法代填密码或点击 UAC 时会说明手动步骤。':
    'Click to fill the chat input and let the AI investigate your current system; if it cannot type a password or click UAC, it will explain the manual steps.',
  '已写入输入框':
    'Added to input',
  '让 AI 配置':
    'Let AI configure',
  '项目管理者':
    'Project manager',
  '负责和用户沟通、总结业务，并在回答前完成用户行为判断、快速扫描与缓冲路由。':
    'Talks with the user, summarizes business context and classifies intent, quick-scans and scores buffers before answering.',
  '项目笔记整理':
    'Project notes',
  '主回答完成后，独立提炼业务结论和文件备注。':
    'After the main answer, extracts business conclusions and file notes independently.',
  '主 AI 不确定相关文件时，由辅助 AI 检索并返回候选文件、行号和符号。':
    'When the main AI is unsure which files matter, the auxiliary AI searches and returns candidate files, line numbers and symbols.',
  '主 AI 把开放式任务交给子模型执行：只读工具 + run_shell，无写入权限。':
    'The main AI delegates open-ended tasks to a sub-model: read-only tools + run_shell, no write access.',
  'Git 安装 / 识别':
    'Git install / detection',
  '版本功能检测不到 Git，请帮我装好或找到可用的 Git，并让应用能识别它。':
    'Git was not detected for version history. Help me install or locate a working Git and make the app recognize it.',
  'Ollama 部署':
    'Ollama deployment',
  'Ollama 一键部署没有成功，请帮我排查并完成本地模型部署。':
    'One-click Ollama deployment failed. Help me troubleshoot and complete the local model deployment.',
  '浏览器 / Chromium 安装':
    'Browser / Chromium install',
  '浏览器或 Chromium 没有安装成功，请帮我装好并让技能面板能检测到。':
    'Browser or Chromium was not installed successfully. Help me install it and make the skills panel detect it.',
  '命令需要密码 / 管理员权限':
    'Commands need a password / admin rights',
  '应用内执行命令时遇到密码或管理员权限提示，请帮我改用不需要交互的方式完成。':
    'In-app commands hit a password or admin prompt. Help me switch to a non-interactive approach.',
  '主 AI · ${mainModel.model || mainModel.name}':
    'Main AI · ${mainModel.model || mainModel.name}',
  '辅助 AI 默认模型 ${DEEPSEEK_MODEL} 还没配好：请到「模型设置」给它填写模型名与 API Key，或在这里改选其他已配置模型。':
    'The default auxiliary AI model ${DEEPSEEK_MODEL} is not configured: add its name and API key in Model settings, or choose another configured model here.',
  '只作用于「${fn.label}」的辅助请求':
    'Applies only to auxiliary requests for "${fn.label}"',
  '写入':
    'Write',
  '命令':
    'Command',
  '网页操作':
    'Web action',
  '元操作':
    'Meta',
  '主 AI 可直接用':
    'Available to main AI',
  '交给辅助 AI':
    'Handed to auxiliary AI',
  '主 AI 不可用':
    'Unavailable to main AI',
  '主AI':
    'Main AI',
  '完整':
    'Full',
  '系统工具全部直接可用（最精确也最耗上下文）；技能入口按各技能设置暴露。':
    'All system tools are directly available (most precise but uses the most context); skill entries are exposed per each skill\'s setting.',
  '委托':
    'Delegated',
  '系统检索交给辅助 AI；命令（run_shell）主 AI 与辅助 AI 都可执行；技能入口与自带工具按辅助 AI 的模型绑定收放。（默认，最省上下文）':
    'System search is handed to the auxiliary AI; commands (run_shell) can run from both main and auxiliary AI; skill entries and built-in tools follow the auxiliary AI\'s model binding. (Default; uses the least context.)',
  '工具总开关已关闭':
    'The global tools switch is off',
  '浏览器技能已启用，由主 AI 直接调用（每次操作逐次审批）':
    'Browser skill is enabled and called directly by the main AI (each action needs approval)',
  '浏览器技能已关闭':
    'Browser skill is disabled',
  '子 Agent 功能已关闭':
    'Sub-agent feature is disabled',
  '委托技能的主接口，已暴露给主 AI':
    'Delegated skill main entry, exposed to the main AI',
  '已勾选向主 AI 暴露主接口':
    'Main entry is set to be exposed to the main AI',
  '技能由主 AI 控制，且未勾选暴露主接口':
    'Skill is controlled by the main AI and its main entry is not set to be exposed',
  '委托模式下交由辅助 AI 执行':
    'Handed to the auxiliary AI in delegated mode',
  '委托模式下仍由主 AI 直接调用':
    'Still called directly by the main AI in delegated mode',
  '完整模式下全部工具可用':
    'All tools are available in full mode',
  '主 AI 工具模式':
    'Main AI tool mode',
  '决定主 AI 能直接看到哪些工具。默认“委托”，最省上下文；“完整”工具全开，最精确但最耗上下文。':
    'Decides which tools the main AI can see directly. Delegated (default) uses the least context; Full opens all tools and is the most precise but uses the most context.',
  '技能':
    'Skills',
  '所有技能的辅助模型统一在「辅助 AI」页选择；这里只调整各技能的思考强度。':
    'All skills share the auxiliary model chosen on the Auxiliary AI page; only reasoning effort is adjusted here.',
  '还没有可用的主 AI 模型：请先到「设置 → 模型设置」填写模型与 API Key，并到「主 AI」里选择。':
    'No main AI model available: add a model and API key under Settings → Model settings first, then select it under Main AI.',
  '尚未读取到技能。':
    'No skills loaded yet.',
  '内置':
    'Bundled',
  '默认':
    'Default',
  '插件':
    'Plugin',
  '插件来源':
    'Plugin source',
  '系统默认插件提供，角色跟随插件存在；提示词不可查看或编辑，工具清单只读':
    'Provided by the system default plugin; the role follows the plugin. The prompt is read-only and tools are view-only.',
  '由插件「${name}」提供，角色跟随插件存在；提示词不可查看或编辑，工具清单只读':
    'Provided by plugin "${name}"; the role follows the plugin. The prompt is read-only and tools are view-only.',
  '角色':
    'Roles',
  '新建角色':
    'New role',
  '辅助 AI 会根据用户问题自动选择本轮角色；聊天标题会显示实际使用的角色名。':
    'The auxiliary AI picks a role for each question; the chat header shows the role actually used.',
  '至少要保留一个启用的角色。':
    'Keep at least one role enabled.',
  '至少要保留一个角色；可以停用，但不能全部删除。':
    'Keep at least one role; you can disable roles but not delete them all.',
  '自定义角色 ${index}':
    'Custom role ${index}',
  '启用该角色':
    'Enable this role',
  '删除角色':
    'Delete role',
  '已停用':
    'Disabled',
  '自定义':
    'Custom',
  '未填写说明':
    'No description',
  '可调用工具（只读）':
    'Callable tools (read-only)',
  '可调用工具':
    'Callable tools',
  '系统内置角色，提示词不可查看或编辑，工具清单只读':
    'Bundled role: the prompt is not viewable or editable, and the tool list is read-only',
  '角色名':
    'Role name',
  '说明（辅助 AI 据此选择角色）':
    'Description (the auxiliary AI uses it to pick this role)',
  '什么时候该用这个角色':
    'When to use this role',
  '这个角色的工作方式、输出要求；可调用工具规则会自动追加在末尾。':
    'How this role works and what it should output; callable-tool rules are appended automatically.',
  '中英各一份，按界面语言发送；某一种留空时回落到中文那份。':
    'One copy per language, sent according to the UI language; if one is empty, the Chinese copy is used.',
  '勾选后该角色本轮才能调用这些工具；清单外的调用会被拒绝':
    'Only checked tools can be called by this role this turn; calls outside the list are rejected',
  '全部工具（插件自带工具除外）':
    'All tools (excluding plugin-provided tools)',
  '${name}：没有可调用工具，模型只能直接回答或向用户提问。':
    '${name}: no callable tools; the model can only answer or ask the user.',
  '普通回答':
    'General response',
  '编程高手':
    'Coder',
  '运维工程师':
    'Ops engineer',
  '仓库查询助手':
    'Repo lookup assistant',
  '编程以外的沟通，如闲聊、知识问答、翻译、写作、方案或业务讨论。':
    'Non-programming communication: small talk, knowledge Q&A, translation, writing, plan or business discussion.',
  '看、改、排查项目代码，或询问具体功能、文件、报错、行为、界面、数据流、配置。':
    'Read, change, and troubleshoot project code, or ask about a specific feature, file, error, behavior, UI, data flow, or configuration.',
  '系统、软件或环境问题：安装升级、依赖运行时、服务进程、端口网络、磁盘权限、环境变量、日志与命令行。':
    'System, software, or environment issues: installs and upgrades, runtime dependencies, services, ports and network, disk permissions, environment variables, logs, and the command line.',
  '示例：使用插件自带的 linked_demo_repo 查询 GitHub 仓库':
    'Example: use the plugin-provided linked_demo_repo to query a GitHub repository',
  '主聊天':
    'Main chat',
  '右侧窗口':
    'Right panel',
  '读取当前对话':
    'Read current chat',
  '发送/停止消息':
    'Send/stop messages',
  '收录/删除问答':
    'Archive/delete Q&A',
  '读取当前项目':
    'Read current project',
  '整理项目手册':
    'Manage project notes',
  '切换模型':
    'Switch model',
  '读取附件':
    'Read attachments',
  '读取对比缓冲':
    'Read comparison buffers',
  '应用代码修改':
    'Apply code changes',
  '在宿主打开文件':
    'Open file in host',
  '显示通知':
    'Show notifications',
  '读取宿主界面样式':
    'Read host theme',
  '控制宿主窗口':
    'Control host window',
  '接收自动测试事件':
    'Receive auto-test events',
  '读取提示词库':
    'Read prompt library',
  '插件 API 说明':
    'Plugin API reference',
  'Deep9999 富聊天':
    'Deep9999 Rich Chat',
  '带工具卡、费用明细与对比缓冲的主聊天页':
    'Main chat page with tool cards, cost breakdown, and comparison buffers',
  'HelloDemo 角色':
    'HelloDemo Roles',
  '示例：插件声明角色，安装并启用后出现在「角色」设置里（默认不勾选，需手动启用）；面板可调用 ui.closePanel 关闭自身。':
    'Example: declares roles that appear under Roles after install and enable (unchecked by default; enable manually); the panel can call ui.closePanel to close itself.',
  'HelloDemo 联动':
    'HelloDemo Linked',
  '示例：设置页配置数据与角色，聊天页打开右侧面板查看同一份数据；自带一个可调用的 HTTP 工具。':
    'Example: configure data and roles on the settings page, then open the right panel from the chat page to view the same data; ships one callable HTTP tool.',
  'HelloDemo 聊天界面':
    'HelloDemo Chat UI',
  '示例：接管聊天主区，展示消息、发送、停止。':
    'Example: takes over the main chat area and shows messages, send, and stop.',
  'HelloDemo 设置页':
    'HelloDemo Settings',
  '示例：插件自带设置标签，通过 prompts.read 读取提示词库；面板可调用 ui.closePanel 关闭自身。':
    'Example: ships a settings tab and reads the prompt library via prompts.read; the panel can call ui.closePanel to close itself.',
  'HelloDemo 右侧面板':
    'HelloDemo Right Panel',
  '最小示例：右侧面板、上下文刷新、ui.notify 通知、ui.closePanel 关闭自身。':
    'Minimal example: right panel, context refresh, ui.notify notifications, and ui.closePanel to close itself.',
  '用户':
    'User',
  '待批准':
    'Pending approval',
  '注入上下文':
    'Context injection',
  '主 AI 执行':
    'Run by main AI',
  '功能已关闭':
    'Feature disabled',
  '委托辅助 AI':
    'Delegate to auxiliary AI',
  '系统提供的技能，运行方式只读':
    'Bundled skill; its runtime is read-only',
  '主 AI 控制':
    'Controlled by main AI',
  '浏览器技能固定由主 AI 执行，不可改绑':
    'Browser skill always runs on the main AI and cannot be rebound',
  '图表说明技能固定由主 AI 执行，不可改绑':
    'Chart skill always runs on the main AI and cannot be rebound',
  '默认开启；仅向主 AI 暴露，不继承 Chrome 登录状态。':
    'On by default; exposed only to the main AI; Chrome login state is not inherited.',
  '启用浏览器技能':
    'Enable browser skill',
  '所有技能统一跟随「辅助 AI」页选择的模型，不能单独改':
    'All skills follow the model chosen on the Auxiliary AI page and cannot be changed individually',
  '未安装浏览器':
    'Browser not installed',
  '后端已停止':
    'Backend stopped',
  '正在启动':
    'Starting',
  '正在安装':
    'Installing',
  '页面会话运行中':
    'Page session running',
  '后端异常':
    'Backend error',
  '使用独立安装的 Chromium':
    'Uses a separately installed Chromium',
  '使用系统浏览器':
    'Uses the system browser',
  '隔离会话，不读取系统浏览器资料':
    'Isolated session; system browser data is not read',
  '安装 Chromium':
    'Install Chromium',
  '关闭页面':
    'Close page',
  '单次操作超时（秒）':
    'Per-action timeout (s)',
  '快照上限（KB）':
    'Snapshot limit (KB)',
  '已授权网页来源':
    'Authorized web origins',
  '仅当前项目；动作仍需逐次审批':
    'Current project only; actions still need approval each time',
  '撤销':
    'Revoke',
  '尚无授权。首次打开网页经你确认后记录。':
    'No grants yet. The first page you open is recorded after you confirm.',
  '未打开项目，授权仅在本应用会话内有效。':
    'No project is open; grants are valid only for this app session.',
  '跨来源跳转、弹窗、危险协议及私网地址会被阻断。读取页面在已授权来源内静默执行，点击、输入和按键每次确认。':
    'Cross-origin navigation, popups, unsafe protocols and private addresses are blocked. Reading pages on authorized origins runs silently; clicks, typing and key presses need confirmation each time.',
  '模型与思考强度统一在「辅助 AI」页设置。':
    'Model and reasoning effort are set on the Auxiliary AI page.',
  ' 当前该功能已在「辅助 AI」页关闭，入口不可用。':
    ' This feature is disabled on the Auxiliary AI page, so the entry is unavailable.',
  '入口':
    'Entry',
  '已暴露给主 AI':
    'Exposed to main AI',
  '不暴露给主 AI':
    'Not exposed to main AI',
  '（系统提供，不可修改）':
    '(bundled, read-only)',
  '同时向主 AI 暴露入口':
    'Also expose the entry to the main AI',
  '由辅助 AI 执行':
    'Run by auxiliary AI',
  '，主 AI 只看到入口':
    ', the main AI only sees the entry',
  '；自带工具不进入主 AI 工具列表。':
    '; built-in tools are not added to the main AI tool list.',
  '技能自带工具':
    'Skill built-in tools',
  '仅技能内部使用':
    'Used internally by the skill only',
  '按需出现：用户原话命中触发词时才加入工具列表':
    'On demand: added to the tool list only when the user\'s words match a trigger keyword',
  '直接进入主 AI 工具列表':
    'Added directly to the main AI tool list',
  '首次调用时申请写入目录':
    'Write directory is requested on first call',
  '打开项目后才能查看和撤销写授权。':
    'Open a project to view and revoke write grants.',
  '技能可调用的系统工具':
    'System tools available to this skill',
  '系统提供 · 只读':
    'Bundled · read-only',
  '由技能文件声明 · 改技能文件里的 allowedTools 即可调整':
    'Declared in the skill file · edit allowedTools there to change',
  '不使用工具（单轮摘要）':
    'No tools used (single-turn summary)',
  '撤销批准':
    'Revoke approval',
  '批准并启用':
    'Approve and enable',
  '工具注册表':
    'Tool registry',
  '直接可用':
    'Directly available',
  '不可用':
    'Unavailable',
  '主 AI 直接可用':
    'Directly available to main AI',
  '这些工具会出现在主 AI 的工具列表里，由它直接调用。':
    'These tools appear in the main AI tool list and are called directly by it.',
  '主 AI 看不到它们，只由辅助 AI 在检索/扫描等内部环节调用。':
    'The main AI cannot see these; only the auxiliary AI calls them internally for search/scanning.',
  '主 AI 无法调用；调用会被主进程直接拒绝。':
    'The main AI cannot call these; calls are rejected by the main process.',
  '结构骨架下钻门槛':
    'Outline drill-down threshold',
  '行：超过就展开内部条目，0 = 不钻取':
    'lines: above this, inner entries are expanded; 0 = no drill-down',
  '下钻门槛':
    'Drill-down',
  '行，0 = 不钻取':
    'lines, 0 = off',
  '超过这么多行的符号会展开内部条目；0 = 不钻取':
    'Symbols longer than this expand their inner entries; 0 = no drill-down',
  '辅助功能「${auxFunctionLabel(boundFn)}」由辅助 AI 执行，入口已暴露':
    'Auxiliary function "${auxFunctionLabel(boundFn)}" runs on the auxiliary AI; its entry is exposed',
  '辅助功能「${auxFunctionLabel(boundFn)}」由主 AI 直接执行':
    'Auxiliary function "${auxFunctionLabel(boundFn)}" is run directly by the main AI',
  '「${auxFunctionLabel(boundFn)}」的执行方式与模型统一由「辅助 AI」页控制':
    '"${auxFunctionLabel(boundFn)}" runtime and model are both controlled on the Auxiliary AI page',
  '模型：${skillModelLabel(skill.id, skill.model)}':
    'Model: ${skillModelLabel(skill.id, skill.model)}',
  '模型：${boundOff ? \'已关闭\' : boundModel || \'未配置\'}':
    'Model: ${boundOff ? \'disabled\' : boundModel || \'not configured\'}',
  '适用场景：${skill.whenToUse}':
    'Use when: ${skill.whenToUse}',
  '触发词：${skill.triggerKeywords.join(\' / \')}':
    'Triggers: ${skill.triggerKeywords.join(\' / \')}',
  '${tool.description}\n委托运行时由技能内部调用，不出现在主 AI 工具列表。':
    '${tool.description}\nUnder delegated runtime it is called internally by the skill and is not in the main AI tool list.',
  '已授权：${grant.paths.map((path) => path || \'项目根\').join(\'、\')}':
    'Granted: ${grant.paths.map((path) => path || \'project root\').join(\', \')}',
  '（建议：${tool.suggestedPaths\n                                            .map((path) => path || \'项目根\')\n                                            .join(\'、\')}）':
    '(suggested: ${tool.suggestedPaths\n                                            .map((path) => path || \'project root\')\n                                            .join(\', \')})',
  '（${rows.length} 个）':
    '(${rows.length})',
  '整理':
    'Organize',
  '推理':
    'Reasoning',
  '执行':
    'Execute',
  '记录':
    'Record',
  '等待中':
    'Pending',
  '已取消':
    'Cancelled',
  '文件骨架':
    'Outline',
  '下载文件':
    'Download file',
  '查看版本':
    'View versions',
  '未打分':
    'Unscored',
  'token 优化流程':
    'Token optimization flow',
  '图片':
    'Image',
  '（已压缩）':
    '(resized)',
  '点击查看原图':
    'Click to view the original',
  '（内容过长，已截断）':
    '(content truncated)',
  '问题 ${n}':
    'Question ${n}',
  '项目设置':
    'Project settings',
  '@项目名/路径':
    '@project/path',
  '可读；设为可写才可写，权限独立。':
    'readable; writable only after enabling, with independent permissions.',
  '关联文件夹…':
    'Link folder…',
  '当前项目还没有关联其他项目。':
    'No linked projects yet.',
  '可写':
    'Writable',
  '设为可写':
    'Make writable',
  '当前可写；点击改为只读':
    'Currently writable; click to make read-only',
  '允许 AI 写入该关联项目（若配了写权限目录会一并加入）':
    'Allow the AI to write to this linked project (added to write scopes if configured)',
  '取消关联（仅移除关联关系，不删除项目文件）':
    'Unlink (removes the link only; project files are kept)',
  '取消关联':
    'Unlink',
  '取消与「${name}」的关联？不会删除任何文件。':
    'Unlink "${name}"? No files will be deleted.',
  '写权限目录':
    'Write scopes',
  '留空=全项目可写；添加后只可写这些目录。':
    'Empty = whole project writable; once added, only these directories are writable.',
  'StockSearch/src/main 或 /绝对路径':
    'StockSearch/src/main or /absolute/path',
  '添加目录':
    'Add directory',
  '移除该目录':
    'Remove this directory',
  '关联项目「${name}」已设为可写（在上方「关联项目」里调整）':
    'Linked project "${name}" is writable (change it under Linked projects above)',
  '当前项目：整个项目可写':
    'Current project: whole project writable',
  '只影响当前项目；关联默认只读。':
    'Applies to the current project only; linked projects are read-only by default.',
  '测试计划':
    'Test plan',
  '检测中…':
    'Detecting…',
  '已保存配置':
    'Config saved',
  '尚未生成 .aitest/plan.json，当前为检测建议值':
    'No .aitest/plan.json yet; showing detected suggestions',
  '项目清单已变化，命令可能过时；确认无误后保存配置即可清除此提示。':
    'The project manifest changed and commands may be stale; save the config once confirmed to clear this note.',
  '保存配置':
    'Save config',
  '运行中…':
    'Running…',
  '运行选中（${n}）':
    'Run selected (${n})',
  '只运行勾选的可运行步骤，执行前会弹出命令确认':
    'Run only the checked runnable steps; a command confirmation appears before execution',
  '零成本':
    'No cost',
  '需服务':
    'Needs service',
  '调模型':
    'Uses model',
  '执行中':
    'Running',
  '通过':
    'Passed',
  '跳过':
    'Skipped',
  '需手动处理':
    'Manual action needed',
  '本次运行：':
    'This run: ',
  '产物':
    'Artifacts',
  '正在检测项目…':
    'Detecting project…',
  '暂无检测结果':
    'No detection results',
  '可运行':
    'runnable',
  '需配置':
    'Needs setup',
  'Electron 应用':
    'Electron app',
  'Node 服务':
    'Node service',
  'Web 前端':
    'Web frontend',
  'Java 服务':
    'Java service',
  'Python 项目':
    'Python project',
  'Go 项目':
    'Go project',
  'Android 应用':
    'Android app',
  'iOS 应用':
    'iOS app',
  'HarmonyOS 应用':
    'HarmonyOS app',
  '代码库':
    'Library',
  '未识别':
    'Unknown',
  '类型检查':
    'Typecheck',
  '例：npm run typecheck':
    'e.g. npm run typecheck',
  '构建':
    'Build',
  '例：npm run build':
    'e.g. npm run build',
  '单元测试':
    'Unit tests',
  '例：npm test 或 mvn -q test':
    'e.g. npm test or mvn -q test',
  '端到端':
    'End-to-end',
  '例：npm run e2e（Playwright）':
    'e.g. npm run e2e (Playwright)',
  '${n} 个改动文件':
    '${n} changed files',
  '${n} 个文件':
    '${n} files',
  '${n} 条归档':
    '${n} archived',
  '${n} 字符':
    '${n} characters',
  '${n} 次修改':
    '${n} edits',
  '${n} 次问答':
    '${n} Q&A',
  ' +${n} 行':
    ' +${n} lines',
  ' ${n} 行':
    ' ${n} lines',
  '${n} 个符号 · 共 ${m} 行':
    '${n} symbols · ${m} lines total',
  '${n} 条文件关系 · 索引 ${m} 个定义':
    '${n} file relations · ${m} definitions indexed',
  '被调用 ${n} 次':
    'called ${n} times',
  '高频调用 ${n} 次，入口太多，不再逐层展开':
    'called ${n} times; too many entries to expand further',
  '切换到「${n}」':
    'Switch to "${n}"',
  '选择本轮角色':
    'Role for this turn',
  '本地 Ollama':
    'Local Ollama',
  '腾讯混元':
    'Tencent Hunyuan',
  '豆包（火山方舟）':
    'Doubao (Volcengine Ark)',
  '自定义 OpenAI 兼容接口':
    'Custom OpenAI-compatible endpoint',
  'Claude（Anthropic 兼容层）':
    'Claude (Anthropic-compatible)',
  'Grok（xAI）':
    'Grok (xAI)',
  '${n}（本地）':
    '${n} (local)',
  '示例：插件声明角色，安装并启用后自动出现在「角色」设置里；面板可调用 ui.closePanel 关闭自身。':
    'Example: the plugin declares roles; once installed and enabled they appear in Role settings; the panel can call ui.closePanel to close itself.',
  '审查员（只读示例）':
    'Reviewer (read-only demo)',
  '只读代码并给出审查结论；插件声明为不可编辑。':
    'Reads code and gives a review verdict; the plugin declares it read-only.',
  '讲解员（可编辑示例）':
    'Explainer (editable demo)',
  '把复杂逻辑讲清楚；插件允许用户在宿主里修改提示词与工具。':
    'Explains complex logic; the plugin lets users edit prompts and tools in the host.',
}

let activeLanguage: AppLanguage = 'zh'

/**
 * 把界面语言写到 html[data-lang] 并更新模块变量，供 tr() 读取。
 * 必须同步调用（父组件渲染期），这样子树渲染时 tr() 读到的已是新语言。
 */
export function applyUiLanguage(language: AppLanguage): void {
  activeLanguage = language
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.lang = language
  }
}

/** 当前界面语言。 */
export function currentUiLanguage(): AppLanguage {
  return activeLanguage
}

/** 中文界面原样返回；英文界面查字典，未收录的文案回退中文。 */
export function t(text: string, language: AppLanguage): string {
  return language === 'en' ? EN[text] ?? text : text
}

/** 无参数版本：从模块变量读当前语言。组件里用 tr('中文') 即可。 */
export function tr(text: string): string {
  return t(text, activeLanguage)
}

/** 无参数版本的 tf。 */
export function tfr(text: string): string {
  return tf(text, activeLanguage)
}

/**
 * 带 ${} 占位的文案（插值后的实参）：先查整句，再用模板 key 做捕获匹配，
 * 最后逐段替换字典里的短句。未命中原样返回。
 */
export function tf(text: string, language: AppLanguage): string {
  if (language !== 'en') {
    return text
  }
  if (EN[text]) {
    return EN[text]
  }
  // 模板 key：把 ${...} 变成捕获组，命中后用捕获值回填英文模板。
  for (const [key, value] of Object.entries(EN)) {
    if (!key.includes('${')) {
      continue
    }
    const parts = key.split(/\$\{[^}]+\}/)
    if (parts.length < 2) {
      continue
    }
    const re = new RegExp(
      '^' + parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)') + '$'
    )
    const match = re.exec(text)
    if (!match) {
      continue
    }
    let i = 1
    return value.replace(/\$\{[^}]+\}/g, () => match[i++] ?? '')
  }
  // 普通短句逐段替换（长的先来，避免短词先吃掉）。
  let out = text
  for (const key of Object.keys(EN).sort((a, b) => b.length - a.length)) {
    if (key.includes('${') || key.includes('\n')) {
      continue
    }
    if (out.includes(key)) {
      out = out.split(key).join(EN[key])
    }
  }
  return out
}
