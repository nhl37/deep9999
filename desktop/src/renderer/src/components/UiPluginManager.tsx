import { useState } from 'react'
import { FolderOpen, FolderPlus, Puzzle, RefreshCw, Trash2 } from 'lucide-react'
import type { UiPluginInfo, UiPluginPermission } from '@shared/types'
import { UI_PLUGIN_API_REFERENCE } from '@shared/ui-plugin-api'
import { tr, tfr } from '@shared/i18n'
import { confirmDialog } from './ConfirmDialog'

const SLOT_LABELS = {
  'chat.main': '主聊天',
  'panel.right': '右侧窗口'
} as const

const PERMISSION_LABELS: Record<UiPluginPermission, string> = {
  'chat.read': '读取当前对话',
  'chat.send': '发送/停止消息',
  'chat.manage': '收录/删除问答',
  'project.read': '读取当前项目',
  'project.notes': '整理项目手册',
  'settings.write': '切换模型',
  'attachments.read': '读取附件',
  'buffer.read': '读取对比缓冲',
  'workspace.write': '应用代码修改',
  'ui.openFile': '在宿主打开文件',
  'ui.notify': '显示通知',
  'ui.theme': '读取宿主界面样式',
  'ui.control': '控制宿主窗口',
  'tests.read': '接收自动测试事件',
  'prompts.read': '读取提示词库'
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^(?:[A-Za-z]*Error: )/, '')
}

interface UiPluginManagerProps {
  plugins: UiPluginInfo[]
  activeChatPluginId: string | null
  onChange: (plugins: UiPluginInfo[]) => void
  onActiveChatPluginChange: (id: string | null) => void
  /** 新建插件项目后关闭设置，直接回到聊天。 */
  onClose: () => void
}

export default function UiPluginManager({
  plugins: allPlugins,
  activeChatPluginId,
  onChange,
  onActiveChatPluginChange,
  onClose
}: UiPluginManagerProps): React.JSX.Element {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  // 系统默认插件随包内置、始终启用，不出现在管理列表里。
  const plugins = allPlugins.filter((plugin) => plugin.system !== true)
  const chatPlugins = plugins.filter((plugin) => plugin.enabled && plugin.slots.includes('chat.main'))

  const run = async (key: string, action: () => Promise<UiPluginInfo[] | null>): Promise<boolean> => {
    setBusy(key)
    setError('')
    try {
      const next = await action()
      if (next) {
        onChange(next)
      }
      return true
    } catch (caught) {
      setError(errorText(caught))
      return false
    } finally {
      setBusy('')
    }
  }

  const toggle = async (plugin: UiPluginInfo): Promise<void> => {
    const changed = await run(`${plugin.id}:enabled`, () =>
      window.api.uiPlugins.setEnabled(plugin.id, !plugin.enabled)
    )
    if (changed && plugin.enabled && activeChatPluginId === plugin.id) {
      onActiveChatPluginChange(null)
    }
  }

  const install = async (): Promise<void> => {
    setBusy('install')
    setError('')
    try {
      const next = await window.api.uiPlugins.install(false)
      if (next) {
        onChange(next)
      }
    } catch (caught) {
      const text = errorText(caught)
      // 同 id 已安装：确认后走覆盖安装，保留插件原来的启用状态。
      if (!text.includes('已安装')) {
        setError(text)
        return
      }
      const confirmed = await confirmDialog({
        title: tr('覆盖安装'),
        message: tfr('同 id 的插件已安装，是否用当前目录覆盖旧版本？'),
        confirmLabel: tr('覆盖安装')
      })
      if (!confirmed) {
        return
      }
      try {
        const next = await window.api.uiPlugins.install(true)
        if (next) {
          onChange(next)
        }
      } catch (error) {
        setError(errorText(error))
      }
    } finally {
      setBusy('')
    }
  }

  const createProject = async (): Promise<void> => {
    setBusy('create')
    setError('')
    try {
      const created = await window.api.uiPlugins.createProject()
      if (!created) {
        return
      }
      // 先关设置，再切项目；新目录已在主进程注册，switchTo 不会再报「项目未打开」。
      onClose()
      await window.api.project.switchTo(created.root)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy('')
    }
  }

  const remove = async (plugin: UiPluginInfo): Promise<void> => {
    const confirmed = await confirmDialog({
      title: tr('卸载界面插件'),
      message: tfr(`确定卸载「${tr(plugin.name)}」吗？只会删除应用内副本，不会删除你开发时的源目录。`),
      confirmLabel: tr('卸载'),
      danger: true
    })
    if (!confirmed) {
      return
    }
    const changed = await run(`${plugin.id}:remove`, () => window.api.uiPlugins.remove(plugin.id))
    if (changed && activeChatPluginId === plugin.id) {
      onActiveChatPluginChange(null)
    }
  }

  return (
    <div className="settings-section ui-plugin-manager">
      <div className="section-head">
        <div>
          <h3>{tr('界面插件')}</h3>
          <span className="muted small">
            {tr('安装自己开发的 HTML / React / Vue 静态产物，替换主聊天或添加多个右侧窗口。')}
          </span>
        </div>
        <div className="row-gap">
          <button
            type="button"
            className="icon-btn"
            title={tr('刷新插件列表')}
            disabled={Boolean(busy)}
            onClick={() => void run('refresh', () => window.api.uiPlugins.list())}
          >
            <RefreshCw size={14} className={busy === 'refresh' ? 'spin' : ''} />
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={Boolean(busy)}
            onClick={() => void run('folder', async () => {
              await window.api.uiPlugins.openFolder()
              return null
            })}
          >
            <FolderOpen size={14} />
            {tr('插件目录')}
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={Boolean(busy)}
            onClick={() => void createProject()}
          >
            <FolderPlus size={14} />
            {busy === 'create' ? tr('创建中…') : tr('新建插件项目')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={Boolean(busy)}
            onClick={() => void install()}
          >
            <Puzzle size={14} />
            {busy === 'install' ? tr('安装中…') : tr('安装本地插件')}
          </button>
        </div>
      </div>

      <p className="muted small ui-plugin-ai-hint">
        {tr('新建插件项目后回到聊天，直接说「给我做个插件」：AI 会先读插件手册，生成完自动安装并启用；后续改动说一声，它会覆盖安装。')}
      </p>

      <label className="ui-plugin-chat-picker">
        <span>{tr('主聊天界面')}</span>
        <select
          value={activeChatPluginId ?? ''}
          onChange={(event) => onActiveChatPluginChange(event.target.value || null)}
        >
          <option value="">{tr('Deep9999 默认聊天')}</option>
          {chatPlugins.map((plugin) => (
            <option key={plugin.id} value={plugin.id}>
              {tr(plugin.name)} · {plugin.version}
            </option>
          ))}
        </select>
        <span className="muted small">{tr('选择后立即生效，并保存到本机；禁用或卸载后自动恢复默认聊天。')}</span>
      </label>

      {plugins.length === 0 ? (
        <div className="ui-plugin-empty">
          <Puzzle size={24} />
          <strong>{tr('还没有界面插件')}</strong>
          <span>{tr('点击「安装本地插件」，选择包含 plugin.json 的插件目录。')}</span>
        </div>
      ) : (
        <div className="ui-plugin-list">
          {plugins.map((plugin) => (
            <article className={`ui-plugin-card${plugin.enabled ? '' : ' disabled'}`} key={plugin.id}>
              <div className="ui-plugin-card-head">
                <div>
                  <strong>{tr(plugin.name)}</strong>
                  <span className="ui-plugin-version">v{plugin.version}</span>
                  {activeChatPluginId === plugin.id ? (
                    <span className="skill-badge builtin">{tr('当前主聊天')}</span>
                  ) : null}
                </div>
                <label className="ui-plugin-enabled">
                  <input
                    type="checkbox"
                    checked={plugin.enabled}
                    disabled={Boolean(busy)}
                    onChange={() => void toggle(plugin)}
                  />
                  <span>{plugin.enabled ? tr('已启用') : tr('已禁用')}</span>
                </label>
              </div>
              <div className="ui-plugin-id">{plugin.id}</div>
              {plugin.description ? <p>{tr(plugin.description)}</p> : null}
              <div className="ui-plugin-badges">
                {plugin.slots.map((slot) => <span key={slot}>{tr(SLOT_LABELS[slot])}</span>)}
                {plugin.permissions.map((permission) => (
                  <span className="permission" key={permission}>{tr(PERMISSION_LABELS[permission])}</span>
                ))}
                {plugin.permissions.length === 0 ? <span className="permission">{tr('无宿主权限')}</span> : null}
              </div>
              <div className="ui-plugin-actions">
                <button
                  type="button"
                  className="btn ghost danger"
                  disabled={Boolean(busy)}
                  onClick={() => void remove(plugin)}
                >
                  <Trash2 size={13} />
                  {tr('卸载')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <details className="ui-plugin-help">
        <summary>{tr('插件 API 说明')}</summary>
        <p className="muted small">
          {tr('打包 zip（根目录含 plugin.json 与构建产物）→ 设置 → 界面插件 → 安装本地插件。插件运行在沙箱 iframe：无 Node / Electron / 任意文件读写 / Shell，资源必须用相对路径。')}
        </p>
        <p className="muted small">
          {tr('示例源码：仓库根目录 examples/ui-plugins/hellodemo-*（panel 右侧面板 + 通知、settings 设置标签 + 提示词、roles 角色声明、chat 主聊天界面、linked 全联动：设置页配数据与角色 + 聊天页打开面板看数据）。把单个目录打成 zip（根目录含 plugin.json）后从这里安装即可。')}
        </p>
        <pre>{`// plugin.json
{
  "id": "com.example.my-plugin",        // 必填，唯一
  "name": "我的插件",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "dist/index.html",          // chat.main / panel.right 的页面
  "slots": ["chat.main", "panel.right"],
  "panelTitle": "对比缓冲",             // panel.right 的标题
  "permissions": ["chat.send", "prompts.read"],
  "settings": [                        // 可选：每个条目在设置里生成一个标签
    { "id": "prompts", "title": "提示词", "entry": "dist/settings.html" }
  ],
  "roles": [                           // 可选：安装并启用后自动并入「角色」
    {
      "id": "reviewer",
      "name": "代码审查员",
      "description": "审查改动、找缺陷",
      "prompt": "你是严格的代码审查员……",   // 必填
      "promptEn": "You are a strict reviewer...",  // 可选
      "tools": ["file_read_full", "query_orders"], // 宿主工具名或本插件 tools[].name；"*" = 全部
      "editable": false                // 默认 false：宿主只读
    }
  ],
  "tools": [                           // 可选：插件自带工具，启用插件后可用
    {
      "name": "query_orders",          // 模型调用名；字母开头，字母/数字/下划线
      "description": "按订单号查询订单状态",   // 告诉模型什么时候用
      "method": "GET",                 // GET/POST/PUT/PATCH/DELETE
      "url": "https://api.example.com/orders?id={id}",  // {参数} 调用时替换
      "headers": { "Authorization": "Bearer sk-xxx" },  // 可选
      "body": "",                      // 可选；GET 不发送
      "timeoutSec": 15,                // 可选，1–60
      "parameters": [                  // 可选；不写则按 {占位} 自动生成 string 参数
        { "name": "id", "type": "string", "description": "订单号", "required": true }
      ]
    },
    {
      "name": "slugify",               // 也可以写本地代码：kind=code，参数在 args 里
      "description": "把文本转成短横线格式",
      "kind": "code",
      "code": "return args.text.toLowerCase().replace(/\\\\s+/g, '-')",
      "parameters": [
        { "name": "text", "type": "string", "description": "原文", "required": true }
      ]
    }
  ]
}`}</pre>
        <p className="muted small">
          {tr('画面窗口：chat.main 替换聊天主区；panel.right 是右侧面板（标题取 panelTitle）；settings 的每个条目只在插件被选中为主聊天时出现在设置标签栏，页面由 entry 指向的 HTML 自己渲染。')}
        </p>
        <p className="muted small">
          {tr('角色：id 实际为 plugin:<插件 id>:<角色 id>；插件停用或卸载后角色立即移除；新角色默认不勾选，也不能声明或传入 enabled，启用只能由用户在「角色」里手动勾选；editable=false 时名称/提示词/工具始终以清单为准，只保留用户的启用开关。tools 可填宿主工具名（见「工具列表」）或本插件 tools[] 声明的工具名。')}
        </p>
        <p className="muted small">
          {tr('插件工具：随插件安装并启用后出现在「工具列表」，停用或卸载立即移除；HTTP 工具由主进程发请求，code 工具在本地沙箱执行 JS，都不能直接读本地文件或执行命令。角色需在 tools 里勾选（或 "*"）才能调用，用户也可在「角色」里把它加进自己的角色。')}
        </p>
        <pre>{UI_PLUGIN_API_REFERENCE}</pre>
        <p className="muted small">
          {tr('新增插件 API 时同步改三处：PluginSurface 的 method 分支、权限校验、以及 packages/shared/ui-plugin-api.ts（AI 手册与新建项目的 PLUGIN_API.md 同源）。')}
        </p>
      </details>
      {error ? <div className="form-error">{error}</div> : null}
    </div>
  )
}
