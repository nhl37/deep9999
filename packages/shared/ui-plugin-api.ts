/**
 * 界面插件 API 的唯一说明源。
 *
 * 三处消费方，改这里即可，不要让它们各写一份：
 * - main/plugin-host-tools.ts：ui_plugin_guide 工具返回给 AI；
 * - renderer/components/UiPluginManager.tsx：应用内「插件 API 说明」；
 * - main/ui-plugins.ts：新建插件项目时落盘为 PLUGIN_API.md，供 AI 用文件工具直接读取。
 *
 * 新增桥 method / 权限 / 事件 / context 字段时，必须同步改这里。
 */

const INTRO = `【deep9999 界面插件开发手册】

一、目录与安装
- 插件是一个目录，至少包含 plugin.json 和入口 HTML；entry 必须是目录内的相对路径。
- 页面运行在 sandbox iframe（allow-scripts、opaque origin）：无 Node / Electron / 本地文件读写 / Shell / 任意联网。
  资源必须用相对路径、样式自包含，不要引外部网络资源；需要外部数据时在 plugin.json 的 tools[] 里声明工具，由主进程执行。
- 生成或改完后调用工具 ui_plugin_install 安装：path 用当前项目内的相对路径，默认覆盖同 id 旧版本并保留原启用状态，首次安装自动启用。
- 如果当前不是专门的插件项目，先把插件写进独立子目录（如 ui-plugin/），不要把 plugin.json 放到业务项目根目录。
- 可用示例源码：开发仓库 examples/ui-plugins/ 下的 hellodemo-chat（主聊天界面）、hellodemo-panel（右侧面板 + 通知）、
  hellodemo-settings（设置标签 + 提示词）、hellodemo-roles（角色声明）、hellodemo-linked（设置页配数据与角色 + 聊天页打开面板看数据）；
  打包后位于 resources/examples/ui-plugins/，首次启动会复制到插件目录。`

const MANIFEST = `二、plugin.json（apiVersion 固定为 1）
{
  "id": "com.example.my-plugin",        // 必填唯一；小写字母/数字/点/下划线/连字符，最长 64
  "name": "我的插件",
  "version": "1.0.0",
  "description": "不超过 300 字",
  "apiVersion": 1,
  "entry": "dist/index.html",          // 目录内相对 HTML；chat.main / panel.right 共用
  "slots": ["chat.main", "panel.right"], // chat.main 替换主聊天；panel.right 右侧窗口，可同时声明
  "panelTitle": "面板标题",              // 可选，右侧标签文案，<= 40 字
  "openOnDemand": false,              // 可选，true = 右侧面板不默认占标签栏
  "system": false,                    // 可选，仅随包内置的系统插件用；强制启用、不可停用/卸载、不在管理列表显示
  "permissions": [],                  // 见第三节，用到什么声明什么
  "settings": [{ "id": "main", "title": "设置", "entry": "dist/settings.html" }],  // 可选，每项生成一个设置标签
  "roles": [{                          // 可选，启用插件后出现在「角色」，但默认不勾选
    "id": "reviewer", "name": "审查员", "description": "说明",
    "prompt": "中文提示词", "promptEn": "English prompt",
    "tools": ["file_read_full", "my_tool"],   // 宿主工具名、本插件 tools[].name 或 "*"
    "editable": false                  // 不能声明 enabled：启用只能由用户手动勾选
  }],
  "tools": [{                          // 可选，插件自带工具：HTTP 或本地 JS 代码
    "name": "query_orders", "description": "查询订单",
    "method": "GET", "url": "https://api.example.com/orders?id={id}",
    "headers": { "Authorization": "Bearer xxx" },
    "body": "", "timeoutSec": 15,
    "parameters": [{ "name": "id", "type": "string", "description": "订单号", "required": true }]
  }, {
    "name": "slugify", "description": "把文本转成短横线格式",
    "kind": "code", "code": "return args.text.toLowerCase().replace(/\\\\s+/g, '-')",
    "parameters": [{ "name": "text", "type": "string", "description": "原文", "required": true }]
  }]
}
- tools[].parameters 可省略，会按 URL/body/headers 里的 {占位} 自动生成 string 参数。
- kind=code 的工具在本地沙箱跑 JS：参数在 args 对象里，可用 await，返回结果交给 AI。
- 角色 id 实际为 plugin:<插件 id>:<角色 id>；插件停用或卸载后角色立即移除。
- 插件工具随插件启用出现在「工具列表」；角色需在 tools 里勾选（或 "*"）才能调用。`

const PERMISSIONS = `三、权限白名单（共 15 项，未声明的能力调用时直接报错；不要声明用不到的权限）
chat.read       读聊天消息、设置副本、压缩记录等上下文敏感字段
chat.send       发消息 / 停止 / 新会话
chat.manage     收录、删除问答、归档返回、关联项目写入、切换配置
project.read    读项目文件、结构、关系、历史、统计、项目信息设置
project.notes   重新生成项目信息、手动整理摘要
settings.write  写设置（配置切换、项目信息过滤规则）
attachments.read 附件选取与读取
buffer.read     请求回答对比缓冲
workspace.write 应用代码 / 文件改动
ui.openFile     在宿主编辑器打开文件
ui.notify       通知、复制文本
ui.theme        读宿主主题与全部 CSS 变量（ui.getTheme / payload.appearance）
ui.control      面板、版本、历史、项目管理等界面动作
tests.read      接收 tests.event 事件
prompts.read    设置页读取提示词库（prompts.list）`

const PROTOCOL = `四、桥接协议（chat.main / panel.right / settings 三类页面通用）

instanceId 来自 iframe 地址 ?instanceId=，所有回程消息必须原样回传；宿主也会校验。
slot 同样在地址栏：chat.main | panel.right，用于同一入口页区分渲染位置。

plugin → host（页面加载后先声明就绪）
  { source: 'deep9999-plugin', apiVersion: 1, instanceId, type: 'ready' }
  { source: 'deep9999-plugin', apiVersion: 1, instanceId, type: 'request', requestId, method, params }

host → plugin
  init    { source: 'deep9999-host', apiVersion: 1, instanceId, type: 'init', payload: UiPluginContext }
  response{ source: 'deep9999-host', apiVersion: 1, instanceId, type: 'response', requestId, result } 或带 error
  event   { source: 'deep9999-host', apiVersion: 1, instanceId, type: 'event', event: <name>, payload }

事件（type:'event'，不是 request）
  context.changed  payload = 最新 UiPluginContext；上下文变化时合并推送（约 80ms），messages/streaming 等按此刷新
  composer.insert  payload = { text }；仅 chat.main 且宿主支持时，点「插入输入框」
  tests.event      payload = 测试事件；需 tests.read 权限

init / context.changed 的 payload = UiPluginContext，字段如下（带 ? 的按权限裁剪）
  apiVersion, instanceId, slot, theme, language, streaming
  appearance?      { theme, vars, fontFamily, fontSize, lineHeight, colorScheme }，需 ui.theme
                   vars 是宿主 :root 全部 --* 变量的当前计算值；写到插件自己的 :root 上即可用 var(--bg) 复用宿主配色（含深浅色）
  project          { name, root } | null
  hasProject, sessionId, editorOpen?
  messages?        UiPluginMessage[]，需 chat.read；含 role/content/reasoning/tools/fileChanges/usage/cost/askUser 等
  settings?        已去掉 API Key 的设置副本，需 chat.read
  compactions?, historyTokens?, previewNotice?, activeAnswers?, collectedAnswerIds?, focusMessageAt?
  projectPanel?    系统「变更信息」面板专用状态快照，需 project.read，结构：
                   view('info'|'changes'), sessionKey, filters, modelName,
                   changedPaths[], changedRanges{path:[[start,end]]},
                   roundPaths|null, roundRanges|null, roundChangeIds|null,
                   focus{ path?, paths?, changeId?, versionId?, token }|null,
                   foreignChanges[{ root, name, paths }]
  settings 页面的 init payload 不同：{ pluginId, pageId, title, theme, language, permissions }

所有回程消息都要校验 source、apiVersion、instanceId；requestId 自己生成并对应。
持久化用 storage.get/set，不要用 localStorage（沙箱是 opaque origin）：单 key <= 64 字符，整份数据 <= 256KB。`

const METHODS = `五、method 全集（括号内为所需权限；无标注表示不需要权限）

上下文 / 会话
  context.get                         → 当前 UiPluginContext（settings 页返回精简结构）
  chat.send(chat.send)                { text, attachments?, responseStyle?: 'rigorous'|'creative',
                                        answeringAsk?, selectionOnly?, writeConfirmed? } → { accepted }
  chat.stop / chat.new(chat.send)      停止 / 新会话
  chat.return(chat.manage)             { runId }
  chat.setProfile(settings.write)      { profileId } → 设置副本
  chat.collectAnswer(chat.manage)      { messageId }    收录回答
  chat.deleteQa(chat.manage)           { messageId }    删除问答
  chat.enableAssociationWrite(chat.manage) { target }
  chat.requestDiff(buffer.read)        { sessionId? }

项目信息 / 文件结构
  project.readFile(project.read)       { path } → 文件内容
  project.infoOverview(project.read)  → 项目信息概览（= readInfo：清单统计、原文等）
  project.stat(project.read)           { path } → 文件统计
  project.outline(project.read)        { path } → 文件骨架（函数/类/符号）
  project.fileGraph(project.read)      { path } → 文件间调用关系图
  project.fileHistory(project.read)    { path } → 单文件修改记录
  project.symbolChain(project.read)    { path, symbol } → 符号调用传导链
  project.historyAll(project.read)    → 全部历史版本记录
  project.rulesGet(project.read)      → 项目规则文本（原「项目提示词」，每个项目独立）
  project.rulesSave(project.notes)    { text } → 保存项目规则，返回 trim 后的文本
  modificationLog.list(project.read)  { query?, limit?=500 } → 功能修改记录
  settings.getProjectInfo(project.read) → 项目信息过滤规则
  settings.saveProjectInfo(settings.write) { filters } → 保存过滤规则
  project.updateInfo(project.notes)   → 重新生成项目信息
  project.distillManual(project.notes) { question, answer } → 手动整理摘要
  requirements.read / requirements.save { items? } → 需求清单（save 无需权限）

附件
  attachments.pick / readPaths / readImage / readClipboard(attachments.read)
    readPaths { paths[] }、readImage { dataUrl }、pick/readClipboard 无参

界面动作
  ui.openFile(ui.openFile)             { path, target? }
  ui.applyCode / ui.applyFileChange(workspace.write)  { ... } 应用代码 / 文件改动
  ui.viewChange / ui.compareCurrent / ui.focusProjectRound / ui.openFolder /
  ui.toggleEditor / ui.openPanel / ui.closePanel(ui.control)
    openPanel { pluginId }；focusProjectRound { changes, messageId }
  ui.notify(ui.notify)                 { text, tone?: 'info'|'success'|'error' }
  ui.copyText(ui.notify)               { text } 复制到剪贴板
  ui.getTheme(ui.theme)               → appearance（同 payload.appearance，可主动取）
  ui.locateVersion(ui.control)         { versionId } 左侧版本列表定位
  ui.openHistoryLog(ui.control)        { entries[] } 归档日志定位
  ui.switchProject(ui.control)         { root } 切换关联项目

存储 / 角色 / 提示词
  storage.get / storage.set           { key } / { key, value }
  roles.list / roles.add / roles.remove  { role } / { id }；add 不接受 enabled，新角色默认未启用，
                                       remove 只能删设置页添加的
  prompts.list(prompts.read)          仅 settings 页；返回提示词库`

const FLOW = `六、生成流程
1) 明确 slot、页面结构与所需权限；2) 写 plugin.json 和 HTML（样式自包含）；
3) 调用 ui_plugin_install 安装；4) 按报错修清单或文件后重试（覆盖安装）；
5) 告诉用户到「设置 → 界面插件」选择主聊天界面，或点右侧面板标签查看。

常见坑
- 不要编造 method 名：以上即全部，未列出的会报「不支持的插件 API」。
- 主题变量必须经 ui.theme 权限取；iframe 是独立文档，宿主 CSS 不会自动生效。
- 需要 projectPanel 里的状态才能还原「变更信息」面板；仅 project.read 权限时下发。
- 新插件项目根目录自带 PLUGIN_API.md，内容与本手册一致，可用文件工具直接查看。`

/** 完整手册：AI 工具返回值，也是新建项目落盘的 PLUGIN_API.md 内容。 */
export const UI_PLUGIN_GUIDE = [
  INTRO,
  MANIFEST,
  PERMISSIONS,
  PROTOCOL,
  METHODS,
  FLOW
].join('\n\n')

/** 应用内「插件 API 说明」面板用：只取协议与 method 全集两段。 */
export const UI_PLUGIN_API_REFERENCE = [PROTOCOL, METHODS].join('\n\n')
