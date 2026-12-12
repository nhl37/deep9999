import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import type { AppLanguage, AppSettings, RoleDef, ToolView, UiPluginInfo } from '@shared/types'
import { DELEGATED_TOOL_NAMES, ROLE_ALL_TOOLS } from '@shared/defaults'
import { tr, tfr } from '@shared/i18n'

/**
 * 角色设置：
 * - 编程高手 / 运维工程师只能勾选启用/停用，提示词不可查看或编辑，工具只读查看，不可删除；
 * - 普通回答是用户的模式配置，可编辑提示词与工具，但不可删除；
 * - 自定义角色可编辑、可删除。
 */
export default function RoleSettingsPanel({
  settings,
  onChange,
  plugins
}: {
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => void
  /** 已安装的界面插件：用来把角色的 pluginId 还原成插件名，显示来源。 */
  plugins: UiPluginInfo[]
}): React.JSX.Element {
  const pluginById = useMemo(
    () => new Map(plugins.map((plugin) => [plugin.id, plugin])),
    [plugins]
  )
  const [tools, setTools] = useState<ToolView[]>([])
  const [error, setError] = useState('')
  // 内置角色不展开，默认不打开任何编辑区。
  const [openId, setOpenId] = useState<string | null>(null)
  // 提示词编辑的语言：中英各存一份，默认跟随界面语言。
  const [promptLang, setPromptLang] = useState<AppLanguage>(settings.language)

  useEffect(() => {
    let alive = true
    window.api.skills
      .tools()
      .then((list) => {
        if (alive) {
          setTools(list)
        }
      })
      .catch((e) => {
        if (alive) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })
    return () => {
      alive = false
    }
  }, [])

  const enabledCount = useMemo(
    () => settings.roles.filter((role) => role.enabled).length,
    [settings.roles]
  )

  /** 自定义工具以当前草稿为准，用户在「工具列表」里新增后不用先保存就能勾选。 */
  const availableTools = useMemo<ToolView[]>(() => {
    const builtin = tools.filter((tool) => tool.source !== 'user')
    const custom: ToolView[] = settings.customTools.map((tool) => ({
      name: tool.name,
      kind: tool.kind === 'code' ? 'code' : 'http',
      description:
        tool.description ||
        (tool.kind === 'code' ? '本地 JS 代码工具' : `HTTP ${tool.method ?? 'GET'} ${tool.url ?? ''}`),
      source: 'user'
    }))
    return [...builtin, ...custom]
  }, [tools, settings.customTools])

  /**
   * 可分配给角色的工具：
   * 插件自带工具只跟声明它的插件角色走；search_files 恒不暴露给主 AI；
   * 「委托」模式下 list_files 也交给辅助 AI；浏览器未启用时 browser_run 同样不可用。
   */
  const callableTools = useMemo(() => {
    const hidden = new Set<string>(['search_files'])
    if (settings.toolMode === 'delegated') {
      DELEGATED_TOOL_NAMES.forEach((name) => hidden.add(name))
    }
    return availableTools.filter((tool) => {
      if (tool.source === 'plugin' || hidden.has(tool.name)) {
        return false
      }
      if (tool.name === 'browser_run' && !settings.browser.enabled) {
        return false
      }
      return true
    })
  }, [availableTools, settings.toolMode, settings.browser.enabled])

  const updateRoles = (roles: RoleDef[]): void => {
    onChange({ roles })
  }

  const updateRole = (id: string, patch: Partial<RoleDef>): void => {
    onChange({
      roles: settings.roles.map((role) => (role.id === id ? { ...role, ...patch } : role))
    })
  }

  const toggleEnabled = (role: RoleDef): void => {
    if (role.enabled && enabledCount <= 1) {
      setError(tr('至少要保留一个启用的角色。'))
      return
    }
    setError('')
    updateRole(role.id, { enabled: !role.enabled })
  }

  const removeRole = (role: RoleDef): void => {
    if (settings.roles.length <= 1) {
      setError(tr('至少要保留一个角色；可以停用，但不能全部删除。'))
      return
    }
    const rest = settings.roles.filter((entry) => entry.id !== role.id)
    setError('')
    updateRoles(rest)
    if (openId === role.id) {
      setOpenId(null)
    }
  }

  const addRole = (): void => {
    let index = settings.roles.length + 1
    let id = `role-${index}`
    while (settings.roles.some((role) => role.id === id)) {
      index += 1
      id = `role-${index}`
    }
    const role: RoleDef = {
      id,
      name: tfr(`自定义角色 ${index}`),
      description: '',
      prompts: { zh: '', en: '' },
      tools: ['ask_user'],
      builtin: false,
      enabled: true
    }
    updateRoles([...settings.roles, role])
    setOpenId(id)
    setError('')
  }

  const toggleTool = (role: RoleDef, name: string): void => {
    const next = role.tools.includes(name)
      ? role.tools.filter((tool) => tool !== name)
      : [...role.tools, name]
    updateRole(role.id, { tools: next })
  }

  return (
    <>
      <div className="settings-section">
        <div className="section-head">
          <div>
            <h3>{tr('角色')}</h3>
            <span className="muted small">
              {tr('辅助 AI 会根据用户问题自动选择本轮角色；聊天标题会显示实际使用的角色名。')}
            </span>
          </div>
          <div className="row-gap">
            <button className="btn primary" onClick={addRole}>
              <Plus size={14} /> {tr('新建角色')}
            </button>
          </div>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
        <div className="skill-list">
          {settings.roles.map((role) => {
            /**
             * 编程高手、运维工程师：只有勾选和工具查看，提示词不可见/不可改；
             * 插件角色：默认同样只读、跟随插件存在；插件声明 editable 才允许在宿主里改；
             * 普通回答：作为用户的模式配置，可编辑但不能删除；
             * 自定义角色：可编辑、可删除。
             */
            const locked =
              (role.builtin && role.id !== 'general') || (!!role.pluginId && !role.editable)
            const open = openId === role.id
            // 插件来源：系统插件只显示「默认」，其它插件显示「插件 · 插件名」。
            const sourcePlugin = role.pluginId ? pluginById.get(role.pluginId) : undefined
            const sourceLabel = role.builtin
              ? tr('内置')
              : role.pluginId
                ? sourcePlugin?.system
                  ? tr('默认')
                  : `${tr('插件')} · ${sourcePlugin?.name ?? role.pluginId}`
                : tr('自定义')
            // 只读角色的工具清单：「*」展开成主 AI 实际可调用的工具，方便对照。
            const lockedTools = role.tools.includes(ROLE_ALL_TOOLS)
              ? callableTools.map((tool) => ({ name: tool.name, description: tool.description }))
              : role.tools.map((name) => ({
                  name,
                  description: availableTools.find((tool) => tool.name === name)?.description ?? ''
                }))
            return (
              <div className={`skill-row${open ? ' open' : ''}`} key={role.id}>
                <div className="skill-head">
                  <input
                    type="checkbox"
                    checked={role.enabled}
                    onChange={() => toggleEnabled(role)}
                    title={tr('启用该角色')}
                  />
                  <button
                    type="button"
                    className="skill-head-toggle"
                    onClick={() => setOpenId(open ? null : role.id)}
                  >
                    <ChevronRight size={14} className="skill-chevron" />
                    <span className="skill-head-copy">
                      <span className="skill-title">
                        <strong>{tr(role.name)}</strong>
                        <span
                          className={`skill-badge ${role.builtin ? 'builtin' : 'user'}`}
                          title={
                            role.pluginId
                              ? `${tr('插件来源')}：${sourcePlugin?.name ?? role.pluginId}`
                              : undefined
                          }
                        >
                          {sourceLabel}
                        </span>
                        {role.enabled ? null : <span className="skill-badge">{tr('已停用')}</span>}
                      </span>
                      <span className="muted small">
                        {role.description ? tr(role.description) : tr('未填写说明')}
                      </span>
                    </span>
                  </button>
                  {role.builtin || role.pluginId ? null : (
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => removeRole(role)}
                      title={tr('删除角色')}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                {open ? (
                  <div className="skill-body">
                    {locked ? (
                      <>
                        <div className="skill-tools-label">
                          {tr('可调用工具（只读）')}
                          <span className="muted small">
                            {role.pluginId
                              ? sourcePlugin?.system
                                ? tr('系统默认插件提供，角色跟随插件存在；提示词不可查看或编辑，工具清单只读')
                                : tfr(`由插件「${sourcePlugin?.name ?? role.pluginId}」提供，角色跟随插件存在；提示词不可查看或编辑，工具清单只读`)
                              : tr('系统内置角色，提示词不可查看或编辑，工具清单只读')}
                          </span>
                        </div>
                        <div className="skill-tool-grid">
                          {lockedTools.map((tool) => (
                            <div className="skill-tool" key={tool.name} title={tool.description}>
                              <span className="skill-tool-name">
                                <code>{tool.name}</code>
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="form-grid">
                          <label>
                            <span>{tr('角色名')}</span>
                            <input
                              value={role.name}
                              onChange={(event) =>
                                updateRole(role.id, { name: event.target.value })
                              }
                            />
                          </label>
                          <label>
                            <span>{tr('说明（辅助 AI 据此选择角色）')}</span>
                            <input
                              value={role.description}
                              placeholder={tr('什么时候该用这个角色')}
                              onChange={(event) =>
                                updateRole(role.id, { description: event.target.value })
                              }
                            />
                          </label>
                        </div>
                        <div className="section-head">
                          <span>{tr('系统提示词')}</span>
                          <div className="row-gap">
                            {(['zh', 'en'] as const).map((lang) => (
                              <button
                                key={lang}
                                type="button"
                                className={`btn ${promptLang === lang ? 'primary' : 'ghost'}`}
                                onClick={() => setPromptLang(lang)}
                              >
                                {lang === 'zh' ? tr('中文') : 'English'}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          rows={8}
                          value={role.prompts[promptLang]}
                          placeholder={tr('这个角色的工作方式、输出要求；可调用工具规则会自动追加在末尾。')}
                          onChange={(event) =>
                            updateRole(role.id, {
                              prompts: { ...role.prompts, [promptLang]: event.target.value }
                            })
                          }
                        />
                        <p className="muted small">
                          {tr('中英各一份，按界面语言发送；某一种留空时回落到中文那份。')}
                        </p>
                        <div className="skill-tools-label">
                          {tr('可调用工具')}
                          <span className="muted small">
                            {tr('勾选后该角色本轮才能调用这些工具；清单外的调用会被拒绝')}
                          </span>
                        </div>
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={role.tools.includes(ROLE_ALL_TOOLS)}
                            onChange={(event) =>
                              updateRole(role.id, {
                                tools: event.target.checked ? [ROLE_ALL_TOOLS] : []
                              })
                            }
                          />
                          <span>{tr('全部工具（插件自带工具除外）')}</span>
                        </label>
                        {role.tools.includes(ROLE_ALL_TOOLS) ? null : (
                          <div className="skill-tool-grid">
                            {callableTools.map((tool) => (
                              <label
                                className="skill-tool"
                                key={tool.name}
                                title={tool.description}
                              >
                                <span className="skill-tool-name">
                                  <input
                                    type="checkbox"
                                    checked={role.tools.includes(tool.name)}
                                    onChange={() => toggleTool(role, tool.name)}
                                  />
                                  <code>{tool.name}</code>
                                </span>
                              </label>
                            ))}
                          </div>
                        )}
                        {role.tools.length === 0 ? (
                          <p className="muted small">
                            {tfr(`${tr(role.name)}：没有可调用工具，模型只能直接回答或向用户提问。`)}
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
