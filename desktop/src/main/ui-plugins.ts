import { randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, dialog, net, protocol, shell, type BrowserWindow } from 'electron'
import type {
  CustomToolMethod,
  CustomToolParam,
  PluginRoleView,
  UiPluginInfo,
  UiPluginPermission,
  UiPluginRole,
  UiPluginSettingPage,
  UiPluginSlot,
  UiPluginToolDef
} from '@shared/types'
import { UI_PLUGIN_GUIDE } from '@shared/ui-plugin-api'

const PLUGIN_SCHEME = 'd9-plugin'
const MANIFEST_NAME = 'plugin.json'
const MAX_MANIFEST_BYTES = 64 * 1024
const VALID_PERMISSIONS = new Set<UiPluginPermission>([
  'chat.read',
  'chat.send',
  'chat.manage',
  'project.read',
  'project.notes',
  'settings.write',
  'attachments.read',
  'buffer.read',
  'workspace.write',
  'ui.openFile',
  'ui.notify',
  'ui.theme',
  'ui.control',
  'tests.read',
  'prompts.read'
])
const VALID_SLOTS = new Set<UiPluginSlot>(['chat.main', 'panel.right'])

/** 新建插件项目时写入的最小页面：完成 init 握手并显示连接状态，AI 在此基础上继续改。 */
const PLUGIN_PROJECT_TEMPLATE = `<!doctype html>
<!--
  最小握手示例。完整 API 见同目录 PLUGIN_API.md，用它完善插件前先读那份：
  · 全部 method、权限白名单、init / context.changed / composer.insert / tests.event 事件，
    UiPluginContext、appearance、projectPanel 的字段结构都在里面；不要编造 method 名。
  · 主题：plugin.json 声明 ui.theme，用 ui.getTheme 或 payload.appearance.vars
    把宿主 --* 变量写到自己的 :root，即可复用宿主深浅色样式。
  · 持久化用 storage.get/set，不要用 localStorage（沙箱是 opaque origin）。
    样式自包含，不引外部网络资源；所有回程消息必须校验并原样回传 instanceId。
-->
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>界面插件</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      padding: 24px;
      font: 14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif;
      background: Canvas;
      color: CanvasText;
    }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 12px; opacity: 0.75; }
    .card {
      border: 1px solid color-mix(in srgb, CanvasText 18%, transparent);
      border-radius: 10px;
      padding: 16px;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>插件已加载</h1>
    <p id="status">等待宿主初始化…</p>
  </div>
  <script>
    // 宿主会在 iframe 地址上带 instanceId，回传消息时必须原样带回。
    const instanceId = new URLSearchParams(location.search).get('instanceId') || ''
    const pending = new Map()
    let seq = 0

    function call(method, params) {
      return new Promise((resolve, reject) => {
        const requestId = 'r' + ++seq
        pending.set(requestId, { resolve, reject })
        parent.postMessage(
          { source: 'deep9999-plugin', apiVersion: 1, instanceId, type: 'request', requestId, method, params: params || {} },
          '*'
        )
      })
    }

    window.addEventListener('message', function (event) {
      const message = event.data
      if (!message || message.source !== 'deep9999-host' || message.apiVersion !== 1) return
      if (message.instanceId !== instanceId) return
      if (message.type === 'init') {
        const slot = message.payload && message.payload.slot
        document.getElementById('status').textContent =
          '已连接宿主 · ' + (slot === 'chat.main' ? '主聊天' : '右侧窗口')
        return
      }
      if (message.type === 'response') {
        const task = pending.get(message.requestId)
        if (!task) return
        pending.delete(message.requestId)
        if (message.error) task.reject(new Error(message.error))
        else task.resolve(message.result)
      }
    })

    parent.postMessage({ source: 'deep9999-plugin', apiVersion: 1, instanceId, type: 'ready' }, '*')
  </script>
</body>
</html>
`
// 放开 unsafe-eval：混淆后的插件代码会用 eval/Function 自解码字符串数组，缺此项会白屏。
// iframe 已是 allow-scripts + opaque origin + unsafe-inline，能跑内联脚本就等于能跑任意 JS，
// 这里额外放开 eval 不扩大实际能力边界，只是让混淆产物能正常执行。
const PLUGIN_CSP = [
  "default-src 'none'",
  `script-src ${PLUGIN_SCHEME}: 'unsafe-inline' 'unsafe-eval'`,
  `style-src ${PLUGIN_SCHEME}: 'unsafe-inline'`,
  `img-src ${PLUGIN_SCHEME}: data: blob:`,
  `font-src ${PLUGIN_SCHEME}: data:`,
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

interface InstalledState {
  enabled: boolean
  installedAt: number
}

type StateFile = Record<string, InstalledState>

function pluginsRoot(): string {
  return join(app.getPath('userData'), 'ui-plugins')
}

/** 示例插件源码位置：开发态在仓库 examples/ui-plugins，打包后在 resources/examples/ui-plugins。 */
function examplePluginsRoot(): string | null {
  const candidates = [
    join(app.getAppPath(), '..', 'examples', 'ui-plugins'),
    join(app.getAppPath(), 'examples', 'ui-plugins'),
    join(process.resourcesPath, 'examples', 'ui-plugins')
  ]
  return candidates.find((dir) => existsSync(dir)) ?? null
}

/**
 * 首次启动把示例插件复制进用户插件目录。
 * 示例一律以「未启用」状态登记；用 .examples-seeded 记录示例修订号：
 * - 用户卸载/删除的示例不会被装回；
 * - 已安装示例只在源清单版本更高时覆盖升级（保留启用状态）；
 * - SEED_REVISION 变化时重新检查一遍示例目录。
 */
const SEED_REVISION = 3

function versionParts(version: string): number[] {
  return version
    .split(/[.-]/)
    .slice(0, 3)
    .map((part) => Number(part) || 0)
}

function isNewerVersion(next: string, previous: string): boolean {
  const a = versionParts(next)
  const b = versionParts(previous)
  for (let index = 0; index < 3; index += 1) {
    const left = a[index] ?? 0
    const right = b[index] ?? 0
    if (left !== right) {
      return left > right
    }
  }
  return false
}

export function seedExamplePlugins(): void {
  const source = examplePluginsRoot()
  if (!source) {
    return
  }
  const root = pluginsRoot()
  const marker = join(root, '.examples-seeded')
  let markerValue = ''
  try {
    markerValue = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
  } catch {
    markerValue = ''
  }
  if (markerValue === String(SEED_REVISION)) {
    return
  }
  mkdirSync(root, { recursive: true })
  const seeded: string[] = []
  const updated: string[] = []
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const from = join(source, entry.name)
    if (!existsSync(join(from, MANIFEST_NAME))) {
      continue
    }
    const to = join(root, entry.name)
    if (existsSync(to)) {
      // 已安装的示例只在源清单版本更高时才覆盖，避免冲掉用户改过的旧示例。
      try {
        const next = readManifest(from)
        const previous = readManifest(to)
        if (isNewerVersion(next.version, previous.version)) {
          rmSync(to, { recursive: true, force: true })
          cpSync(from, to, { recursive: true })
          updated.push(entry.name)
        }
      } catch {
        // 清单损坏的示例不覆盖，等用户自己处理。
      }
      continue
    }
    try {
      cpSync(from, to, { recursive: true })
      seeded.push(entry.name)
    } catch {
      // 示例装不上不影响启动。
    }
  }
  if (seeded.length || updated.length) {
    const state = readState()
    for (const id of seeded) {
      state[id] = { enabled: false, installedAt: Date.now() }
    }
    for (const id of updated) {
      // 覆盖升级保留用户原来的启用状态。
      state[id] = { enabled: state[id]?.enabled ?? false, installedAt: Date.now() }
    }
    try {
      writeState(state)
    } catch {
      // 状态写不进去时插件会按默认启用，不值得因此中断启动。
    }
  }
  try {
    writeFileSync(marker, String(SEED_REVISION))
  } catch {
    // 标记写不进去最多下次再试一遍，可忽略。
  }
}

/**
 * 系统默认插件随包位置：开发态在仓库 desktop/resources/builtin-plugins，
 * 打包后在 resources/builtin-plugins。每次启动都同步，始终启用，不进用户插件列表。
 */
function builtinPluginsRoot(): string | null {
  const candidates = [
    join(app.getAppPath(), 'resources', 'builtin-plugins'),
    join(app.getAppPath(), '..', 'resources', 'builtin-plugins'),
    join(process.resourcesPath, 'builtin-plugins')
  ]
  return candidates.find((dir) => existsSync(dir)) ?? null
}

/** 随包系统插件落盘；已存在时按版本升级覆盖，并强制保持启用。 */
export function seedSystemPlugins(): void {
  const source = builtinPluginsRoot()
  if (!source) {
    return
  }
  const root = pluginsRoot()
  mkdirSync(root, { recursive: true })
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.isDirectory() || !existsSync(join(source, entry.name, MANIFEST_NAME))) {
      continue
    }
    const from = join(source, entry.name)
    const to = join(root, entry.name)
    try {
      const manifest = readManifest(from)
      if (manifest.system !== true) {
        continue
      }
      const current = existsSync(join(to, MANIFEST_NAME)) ? readManifest(to) : null
      if (!current || isNewerVersion(manifest.version, current.version)) {
        rmSync(to, { recursive: true, force: true })
        cpSync(from, to, { recursive: true })
      }
      const state = readState()
      state[entry.name] = { enabled: true, installedAt: Date.now() }
      writeState(state)
    } catch {
      // 单个系统插件装失败不影响启动。
    }
  }
}

function statePath(): string {
  return join(pluginsRoot(), 'state.json')
}

function readState(): StateFile {
  try {
    const parsed: unknown = JSON.parse(readFileSync(statePath(), 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const result: StateFile = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        continue
      }
      const candidate = value as Partial<InstalledState>
      result[id] = {
        enabled: candidate.enabled !== false,
        installedAt:
          typeof candidate.installedAt === 'number' && Number.isFinite(candidate.installedAt)
            ? candidate.installedAt
            : 0
      }
    }
    return result
  } catch {
    return {}
  }
}

function writeState(state: StateFile): void {
  const file = statePath()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}

/** 插件自己的 JSON 数据（设置页写入、其它页面读取）；随插件目录一起卸载。 */
const MAX_PLUGIN_DATA_BYTES = 256 * 1024

function pluginDataFile(id: string): string | null {
  if (!safePluginId(id)) {
    return null
  }
  const dir = join(pluginsRoot(), id)
  return existsSync(dir) ? join(dir, '.data.json') : null
}

type PluginData = Record<string, unknown>

function readPluginData(id: string): PluginData {
  const file = pluginDataFile(id)
  if (!file || !existsSync(file)) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as PluginData)
      : {}
  } catch {
    return {}
  }
}

function writePluginData(id: string, data: PluginData): void {
  const file = pluginDataFile(id)
  if (!file) {
    throw new Error('插件不存在或已被卸载')
  }
  const text = `${JSON.stringify(data, null, 2)}\n`
  if (Buffer.byteLength(text, 'utf8') > MAX_PLUGIN_DATA_BYTES) {
    throw new Error('插件数据超过 256KB，请精简后再保存')
  }
  writeFileSync(file, text, 'utf8')
}

export function getPluginData(id: string, key: string): unknown {
  if (!key || key.length > 64) {
    throw new Error('storage.get 需要 1-64 字符的 key')
  }
  return readPluginData(id)[key] ?? null
}

export function setPluginData(id: string, key: string, value: unknown): void {
  if (!key || key.length > 64) {
    throw new Error('storage.set 需要 1-64 字符的 key')
  }
  const data = readPluginData(id)
  data[key] = value ?? null
  writePluginData(id, data)
}

/** 插件在数据里登记的角色（由 settings 页动态添加），和清单里的静态角色分开存。 */
function dataRoles(id: string): UiPluginRole[] {
  const raw = readPluginData(id)['roles']
  if (!Array.isArray(raw)) {
    return []
  }
  const roles: UiPluginRole[] = []
  for (const item of raw) {
    const role = normalizeRoleEntry(item)
    if (role) {
      roles.push(role)
    }
  }
  return roles
}

function normalizeRoleEntry(value: unknown): UiPluginRole | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const role = value as Record<string, unknown>
  const id = safePluginId(role['id']) ? (role['id'] as string) : ''
  const name = typeof role['name'] === 'string' ? role['name'].trim().slice(0, 40) : ''
  const prompt = typeof role['prompt'] === 'string' ? role['prompt'].trim() : ''
  if (!id || !name || !prompt) {
    return null
  }
  const description =
    typeof role['description'] === 'string' ? role['description'].trim().slice(0, 200) : ''
  const promptEn = typeof role['promptEn'] === 'string' ? role['promptEn'].trim() : ''
  const tools = Array.isArray(role['tools'])
    ? Array.from(
        new Set(
          role['tools']
            .filter((tool): tool is string => typeof tool === 'string')
            .map((tool) => tool.trim())
            .filter(Boolean)
        )
      ).slice(0, 64)
    : []
  return {
    id,
    name,
    description,
    prompt,
    ...(promptEn ? { promptEn } : {}),
    tools,
    ...(role['editable'] === true ? { editable: true } : {})
  }
}

/** 宿主真正加载的角色目录：清单静态角色 + 设置页动态添加的角色，仅限已启用插件。 */
export function pluginRoleCatalog(): Array<{
  pluginId: string
  role: UiPluginRole
  system?: boolean
}> {
  return listUiPlugins()
    .filter((plugin) => plugin.enabled)
    .flatMap((plugin) =>
      [...(plugin.roles ?? []), ...dataRoles(plugin.id)].map((role) => ({
        pluginId: plugin.id,
        role,
        ...(plugin.system === true ? { system: true } : {})
      }))
    )
}

export function listPluginRoles(id: string): PluginRoleView[] {
  const plugin = listUiPlugins().find((item) => item.id === id)
  if (!plugin) {
    throw new Error('插件不存在或已被卸载')
  }
  return [
    ...(plugin.roles ?? []).map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description ?? '',
      prompt: role.prompt,
      ...(role.promptEn ? { promptEn: role.promptEn } : {}),
      tools: [...role.tools],
      editable: role.editable === true,
      dynamic: false
    })),
    ...dataRoles(id).map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description ?? '',
      prompt: role.prompt,
      ...(role.promptEn ? { promptEn: role.promptEn } : {}),
      tools: [...role.tools],
      editable: role.editable === true,
      dynamic: true
    }))
  ]
}

/** 设置页添加角色：校验后写进插件数据，随后由调用方刷新角色设置。 */
export function addPluginRole(id: string, input: unknown): PluginRoleView {
  if (!pluginDataFile(id)) {
    throw new Error('插件不存在或已被卸载')
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('roles.add 需要 role 对象')
  }
  const role = input as Record<string, unknown>
  if (role['enabled'] !== undefined) {
    throw new Error('角色是否启用只能由用户在宿主里手动勾选，roles.add 不接受 enabled')
  }
  const name = typeof role['name'] === 'string' ? role['name'].trim() : ''
  const prompt = typeof role['prompt'] === 'string' ? role['prompt'].trim() : ''
  if (!name) {
    throw new Error('角色名称不能为空')
  }
  if (!prompt) {
    throw new Error('角色提示词不能为空')
  }
  const data = readPluginData(id)
  const existing = dataRoles(id)
  let localId = `dyn-${Date.now().toString(36)}`
  while (existing.some((item) => item.id === localId)) {
    localId += 'x'
  }
  const entry: UiPluginRole = {
    id: localId,
    name: name.slice(0, 40),
    description:
      typeof role['description'] === 'string' ? role['description'].trim().slice(0, 200) : '',
    prompt,
    tools: Array.isArray(role['tools'])
      ? Array.from(
          new Set(
            role['tools']
              .filter((tool): tool is string => typeof tool === 'string')
              .map((tool) => tool.trim())
              .filter(Boolean)
          )
        ).slice(0, 64)
      : [],
    ...(typeof role['promptEn'] === 'string' && role['promptEn'].trim()
      ? { promptEn: role['promptEn'].trim() }
      : {})
  }
  data['roles'] = [...existing, entry]
  writePluginData(id, data)
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description ?? '',
    prompt: entry.prompt,
    ...(entry.promptEn ? { promptEn: entry.promptEn } : {}),
    tools: [...entry.tools],
    editable: false,
    dynamic: true
  }
}

/** 只允许删除设置页添加的角色；plugin.json 里声明的角色删不掉。 */
export function removePluginRole(id: string, roleId: string): void {
  const data = readPluginData(id)
  const existing = dataRoles(id)
  if (!existing.some((role) => role.id === roleId)) {
    throw new Error('只能删除本插件在设置页添加的角色')
  }
  data['roles'] = existing.filter((role) => role.id !== roleId)
  writePluginData(id, data)
}

function pathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function safePluginId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value)
}

function safeRelativeEntry(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value.toLowerCase().endsWith('.html') ||
    value.includes('\\') ||
    value.includes('\0') ||
    isAbsolute(value)
  ) {
    return false
  }
  const segments = value.split('/')
  return segments.every((segment) => segment && segment !== '.' && segment !== '..')
}

function requiredString(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`${label}必须是 1–${maxLength} 个字符的非空文本`)
  }
  return value.trim()
}

/** 只接受版本化白名单清单，未知权限直接拒绝，避免清单写成任意能力后由前端误放行。 */
function readManifest(root: string): Omit<UiPluginInfo, 'enabled' | 'installedAt'> {
  const file = join(root, MANIFEST_NAME)
  if (!existsSync(file) || statSync(file).size > MAX_MANIFEST_BYTES) {
    throw new Error(`插件目录必须包含不超过 64KB 的 ${MANIFEST_NAME}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${MANIFEST_NAME} 不是有效的 JSON`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${MANIFEST_NAME} 顶层必须是对象`)
  }
  const manifest = raw as Record<string, unknown>
  if (!safePluginId(manifest['id'])) {
    throw new Error('插件 id 只能包含小写字母、数字、点、下划线和连字符，最长 64 字符')
  }
  if (manifest['apiVersion'] !== 1) {
    throw new Error('插件 apiVersion 必须为 1')
  }
  const entry = manifest['entry']
  if (!safeRelativeEntry(entry)) {
    throw new Error('entry 必须是插件目录内的相对 HTML 路径，不能包含 .. 或绝对路径')
  }
  const entryFile = resolve(root, entry)
  if (!pathInside(root, entryFile) || !existsSync(entryFile)) {
    throw new Error('插件入口文件不存在或越出插件目录')
  }
  const realRoot = realpathSync(root)
  const realEntry = realpathSync(entryFile)
  if (!pathInside(realRoot, realEntry) || !statSync(realEntry).isFile()) {
    throw new Error('插件入口必须是插件目录内的真实文件，不能通过符号链接指向外部')
  }
  const rawSlots = manifest['slots']
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) {
    throw new Error('slots 至少声明 chat.main 或 panel.right 之一')
  }
  const slots = [...new Set(rawSlots)] as unknown[]
  if (!slots.every((slot): slot is UiPluginSlot => VALID_SLOTS.has(slot as UiPluginSlot))) {
    throw new Error('slots 只支持 chat.main 和 panel.right')
  }
  const rawPermissions = manifest['permissions'] ?? []
  if (!Array.isArray(rawPermissions)) {
    throw new Error('permissions 必须是字符串数组')
  }
  const permissions = [...new Set(rawPermissions)] as unknown[]
  if (
    !permissions.every((permission): permission is UiPluginPermission =>
      VALID_PERMISSIONS.has(permission as UiPluginPermission)
    )
  ) {
    throw new Error('插件声明了不支持或未开放的权限')
  }
  const description = manifest['description'] ?? ''
  if (typeof description !== 'string' || description.length > 300) {
    throw new Error('description 必须是不超过 300 字符的文本')
  }
  const panelTitle = manifest['panelTitle']
  if (panelTitle !== undefined && (typeof panelTitle !== 'string' || panelTitle.length > 40)) {
    throw new Error('panelTitle 必须是不超过 40 字符的文本')
  }
  const openOnDemand = manifest['openOnDemand']
  if (openOnDemand !== undefined && typeof openOnDemand !== 'boolean') {
    throw new Error('openOnDemand 必须是布尔值')
  }
  // 插件自带设置页：每个条目由宿主在设置画面生成一个标签，内容由插件自己的 HTML 渲染。
  const rawSettings = manifest['settings'] ?? []
  if (!Array.isArray(rawSettings)) {
    throw new Error('settings 必须是数组')
  }
  const settings: UiPluginSettingPage[] = []
  const settingIds = new Set<string>()
  for (const item of rawSettings) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('settings 的每一项都必须是对象')
    }
    const page = item as Record<string, unknown>
    if (!safePluginId(page['id'])) {
      throw new Error('设置页 id 只能包含小写字母、数字、点、下划线和连字符，最长 64 字符')
    }
    const pageId = page['id'] as string
    if (settingIds.has(pageId)) {
      throw new Error(`设置页 id ${pageId} 重复`)
    }
    settingIds.add(pageId)
    const title = requiredString(page['title'], '设置页标题', 40)
    const pageEntry = page['entry']
    if (!safeRelativeEntry(pageEntry)) {
      throw new Error('设置页 entry 必须是插件目录内的相对 HTML 路径')
    }
    const pageFile = resolve(root, pageEntry)
    if (!pathInside(root, pageFile) || !existsSync(pageFile)) {
      throw new Error(`设置页入口不存在或越出插件目录：${pageEntry}`)
    }
    if (!pathInside(realRoot, realpathSync(pageFile)) || !statSync(pageFile).isFile()) {
      throw new Error(`设置页入口必须是插件目录内的真实文件：${pageEntry}`)
    }
    settings.push({ id: pageId, title, entry: pageEntry })
  }
  // 插件自带角色：安装并启用后由宿主自动并入「角色」设置，卸载/停用即移除。
  const rawRoles = manifest['roles'] ?? []
  if (!Array.isArray(rawRoles)) {
    throw new Error('roles 必须是数组')
  }
  const pluginRoles: UiPluginRole[] = []
  const roleIds = new Set<string>()
  for (const item of rawRoles) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('roles 的每一项都必须是对象')
    }
    const role = item as Record<string, unknown>
    if (!safePluginId(role['id'])) {
      throw new Error('角色 id 只能包含小写字母、数字、点、下划线和连字符，最长 64 字符')
    }
    const roleId = role['id'] as string
    if (roleIds.has(roleId)) {
      throw new Error(`角色 id ${roleId} 重复`)
    }
    roleIds.add(roleId)
    if (role['enabled'] !== undefined) {
      throw new Error(`角色 ${roleId} 不能声明 enabled：启用状态由用户在宿主手动勾选`)
    }
    const roleName = requiredString(role['name'], '角色名称', 40)
    const description = typeof role['description'] === 'string' ? role['description'].trim() : ''
    const prompt = typeof role['prompt'] === 'string' ? role['prompt'].trim() : ''
    if (!prompt) {
      throw new Error(`角色 ${roleId} 缺少 prompt`)
    }
    const promptEn = typeof role['promptEn'] === 'string' ? role['promptEn'].trim() : ''
    const rawTools = role['tools'] ?? []
    if (!Array.isArray(rawTools)) {
      throw new Error(`角色 ${roleId} 的 tools 必须是数组`)
    }
    const tools = Array.from(
      new Set(
        rawTools
          .filter((tool): tool is string => typeof tool === 'string')
          .map((tool) => tool.trim())
          .filter(Boolean)
      )
    ).slice(0, 64)
    pluginRoles.push({
      id: roleId,
      name: roleName,
      description,
      prompt,
      ...(promptEn ? { promptEn } : {}),
      tools,
      ...(role['editable'] === true ? { editable: true } : {})
    })
  }
  // 插件自带工具：安装并启用后并入可用工具，由主进程按 HTTP 请求或本地代码执行。
  const rawTools = manifest['tools'] ?? []
  if (!Array.isArray(rawTools)) {
    throw new Error('tools 必须是数组')
  }
  const pluginTools: UiPluginToolDef[] = []
  const toolNames = new Set<string>()
  for (const item of rawTools) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('tools 的每一项都必须是对象')
    }
    const tool = item as Record<string, unknown>
    const toolName = typeof tool['name'] === 'string' ? tool['name'].trim() : ''
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(toolName)) {
      throw new Error('工具 name 只能包含字母、数字、下划线，且以字母开头，最长 64 字符')
    }
    if (toolNames.has(toolName.toLowerCase())) {
      throw new Error(`工具 name ${toolName} 重复`)
    }
    toolNames.add(toolName.toLowerCase())
    const kind = tool['kind'] === 'code' ? 'code' : 'http'
    const url = typeof tool['url'] === 'string' ? tool['url'].trim() : ''
    if (kind === 'http') {
      try {
        const parsed = new URL(url.replace(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g, 'x'))
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || url.length > 2048) {
          throw new Error('protocol')
        }
      } catch {
        throw new Error(`工具 ${toolName} 的 url 必须是 http/https 地址`)
      }
    }
    const code = typeof tool['code'] === 'string' ? tool['code'] : ''
    if (kind === 'code' && (!code.trim() || code.length > 100 * 1024)) {
      throw new Error(`工具 ${toolName} 的 code 不能为空且不超过 100KB`)
    }
    const methods: CustomToolMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
    const method = methods.includes(tool['method'] as CustomToolMethod)
      ? (tool['method'] as CustomToolMethod)
      : 'GET'
    const description =
      typeof tool['description'] === 'string' ? tool['description'].trim().slice(0, 500) : ''
    const headers: Record<string, string> = {}
    if (tool['headers'] !== undefined) {
      if (!tool['headers'] || typeof tool['headers'] !== 'object' || Array.isArray(tool['headers'])) {
        throw new Error(`工具 ${toolName} 的 headers 必须是对象`)
      }
      for (const [key, value] of Object.entries(tool['headers'] as Record<string, unknown>)) {
        if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || typeof value !== 'string' || value.length > 1024) {
          throw new Error(`工具 ${toolName} 的 headers 含有非法条目 ${key}`)
        }
        headers[key] = value
      }
    }
    const body = typeof tool['body'] === 'string' ? tool['body'] : ''
    if (body.length > 65536) {
      throw new Error(`工具 ${toolName} 的 body 不能超过 64KB`)
    }
    const parameters: CustomToolParam[] = []
    if (tool['parameters'] !== undefined) {
      if (!Array.isArray(tool['parameters'])) {
        throw new Error(`工具 ${toolName} 的 parameters 必须是数组`)
      }
      for (const entry of tool['parameters']) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new Error(`工具 ${toolName} 的 parameters 每一项都必须是对象`)
        }
        const param = entry as Record<string, unknown>
        const paramName = typeof param['name'] === 'string' ? param['name'].trim() : ''
        if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(paramName)) {
          throw new Error(`工具 ${toolName} 的参数名 ${paramName || '(空)'} 不合法`)
        }
        parameters.push({
          name: paramName,
          type:
            param['type'] === 'number' || param['type'] === 'boolean' ? param['type'] : 'string',
          description:
            typeof param['description'] === 'string' ? param['description'].trim().slice(0, 200) : '',
          required: param['required'] !== false
        })
      }
    }
    const timeoutSec =
      typeof tool['timeoutSec'] === 'number' && Number.isFinite(tool['timeoutSec'])
        ? Math.min(60, Math.max(1, Math.round(tool['timeoutSec'])))
        : 15
    pluginTools.push({
      name: toolName,
      description,
      ...(kind === 'code'
        ? { kind: 'code' as const, code }
        : {
            method,
            url,
            ...(Object.keys(headers).length ? { headers } : {}),
            ...(body ? { body } : {})
          }),
      timeoutSec,
      ...(parameters.length ? { parameters } : {})
    })
  }
  return {
    id: manifest['id'],
    ...(manifest['system'] === true ? { system: true } : {}),
    name: requiredString(manifest['name'], '插件名称', 80),
    version: requiredString(manifest['version'], '插件版本', 32),
    description: description.trim(),
    apiVersion: 1,
    entry,
    slots,
    permissions,
    ...(settings.length ? { settings } : {}),
    ...(pluginRoles.length ? { roles: pluginRoles } : {}),
    ...(pluginTools.length ? { tools: pluginTools } : {}),
    ...(typeof panelTitle === 'string' && panelTitle.trim() ? { panelTitle: panelTitle.trim() } : {}),
    ...(openOnDemand === true ? { openOnDemand: true } : {})
  }
}

/** 全部插件，含系统默认插件；角色目录、面板渲染、启停都走这个。 */
export function listAllUiPlugins(): UiPluginInfo[] {
  const root = pluginsRoot()
  if (!existsSync(root)) {
    return []
  }
  const state = readState()
  const plugins: UiPluginInfo[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !safePluginId(entry.name)) {
      continue
    }
    try {
      const manifest = readManifest(join(root, entry.name))
      if (manifest.id !== entry.name) {
        continue
      }
      plugins.push({
        ...manifest,
        // 系统插件始终启用，状态文件里即使被写坏也不影响。
        enabled: manifest.system === true ? true : state[entry.name]?.enabled !== false,
        installedAt: state[entry.name]?.installedAt ?? 0
      })
    } catch {
      // 损坏或手工改坏的插件不参与运行；安装入口会显示完整校验错误。
    }
  }
  return plugins.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
}

/** 完整插件列表（含系统插件）：面板渲染、角色目录、IPC 都用它；管理界面自行过滤系统插件。 */
export function listUiPlugins(): UiPluginInfo[] {
  return listAllUiPlugins()
}

function pluginById(id: string): UiPluginInfo {
  if (!safePluginId(id)) {
    throw new Error('插件 id 不合法')
  }
  const plugin = listUiPlugins().find((item) => item.id === id)
  if (!plugin) {
    throw new Error('插件不存在或清单已损坏')
  }
  return plugin
}

export async function installUiPlugin(
  win: BrowserWindow | null,
  overwrite = false
): Promise<UiPluginInfo[] | null> {
  const picked = win
    ? await dialog.showOpenDialog(win, {
        title: '选择界面插件目录',
        buttonLabel: '安装插件',
        properties: ['openDirectory']
      })
    : await dialog.showOpenDialog({
        title: '选择界面插件目录',
        buttonLabel: '安装插件',
        properties: ['openDirectory']
      })
  const source = picked.filePaths[0]
  if (picked.canceled || !source) {
    return null
  }
  return installUiPluginFromPath(source, overwrite)
}

/**
 * 从指定目录安装插件（不弹选择框）。
 * overwrite=true 时覆盖同 id 的旧版本，并沿用旧的启用状态；首次安装默认启用。
 */
export function installUiPluginFromPath(
  source: string,
  overwrite = false
): UiPluginInfo[] {
  if (!source || typeof source !== 'string' || !isAbsolute(source)) {
    throw new Error('插件目录必须是绝对路径')
  }
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error('插件目录不存在')
  }
  const sourceRoot = realpathSync(source)
  const manifest = readManifest(sourceRoot)
  const root = pluginsRoot()
  mkdirSync(root, { recursive: true })
  const realRoot = realpathSync(root)
  const destination = join(realRoot, manifest.id)
  const previous = readState()[manifest.id]
  const exists = existsSync(destination)
  if (exists && !overwrite) {
    throw new Error(`插件 ${manifest.id} 已安装；请先卸载旧版本，或选择覆盖安装`)
  }
  const temporary = join(realRoot, `.installing-${randomUUID()}`)
  if (pathInside(sourceRoot, temporary)) {
    throw new Error('插件源目录不能包含应用插件安装目录')
  }
  try {
    cpSync(sourceRoot, temporary, { recursive: true, dereference: false })
    const copied = readManifest(temporary)
    if (copied.id !== manifest.id) {
      throw new Error('复制后的插件清单不一致')
    }
    if (exists) {
      rmSync(destination, { recursive: true, force: true })
    }
    renameSync(temporary, destination)
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true })
    throw error
  }
  const state = readState()
  state[manifest.id] = {
    // 覆盖安装沿用旧的启用状态；首次安装默认启用。
    enabled: previous?.enabled ?? true,
    installedAt: Date.now()
  }
  writeState(state)
  return listUiPlugins()
}

/** 新建插件项目：用户选目录后写入最小可运行的 plugin.json + index.html。 */
export async function createUiPluginProject(
  win: BrowserWindow | null
): Promise<{ root: string; id: string } | null> {
  const picked = win
    ? await dialog.showSaveDialog(win, {
        title: '新建界面插件项目',
        buttonLabel: '创建项目',
        defaultPath: join(app.getPath('documents'), 'my-ui-plugin'),
        properties: ['createDirectory', 'showOverwriteConfirmation']
      })
    : await dialog.showSaveDialog({
        title: '新建界面插件项目',
        buttonLabel: '创建项目',
        defaultPath: join(app.getPath('documents'), 'my-ui-plugin'),
        properties: ['createDirectory', 'showOverwriteConfirmation']
      })
  if (picked.canceled || !picked.filePath) {
    return null
  }
  const root = picked.filePath
  if (existsSync(root)) {
    throw new Error('目标文件夹已存在，请换一个名字')
  }
  mkdirSync(root, { recursive: true })
  const name = dirname(root) === root ? 'my-ui-plugin' : root.split(sep).pop() || 'my-ui-plugin'
  const id =
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 40) || `ui-plugin-${Date.now().toString(36)}`
  const manifest = {
    id,
    name,
    version: '1.0.0',
    description: '用 AI 生成的界面插件。',
    apiVersion: 1,
    entry: 'index.html',
    slots: ['panel.right'],
    panelTitle: name.slice(0, 40),
    permissions: []
  }
  writeFileSync(join(root, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  writeFileSync(join(root, 'index.html'), PLUGIN_PROJECT_TEMPLATE, 'utf8')
  // API 说明落在项目根：AI 用 file_read_full / outline / 项目信息扫描都能直接拿到，
  // 不必依赖每轮注入的 ui_plugin_guide 工具。
  writeFileSync(join(root, 'PLUGIN_API.md'), `${UI_PLUGIN_GUIDE}\n`, 'utf8')
  return { root, id }
}

export function setUiPluginEnabled(id: string, enabled: boolean): UiPluginInfo[] {
  const target = pluginById(id)
  if (target.system === true) {
    throw new Error('系统默认插件不能停用')
  }
  const state = readState()
  const current = state[id]
  state[id] = {
    enabled,
    installedAt: current?.installedAt ?? statSync(join(pluginsRoot(), id)).birthtimeMs
  }
  writeState(state)
  return listUiPlugins()
}

export function removeUiPlugin(id: string): UiPluginInfo[] {
  const target = pluginById(id)
  if (target.system === true) {
    throw new Error('系统默认插件不能卸载')
  }
  const root = realpathSync(pluginsRoot())
  const destination = resolve(root, id)
  if (!pathInside(root, destination) || destination === root) {
    throw new Error('插件卸载路径不合法')
  }
  rmSync(destination, { recursive: true, force: true })
  const state = readState()
  delete state[id]
  writeState(state)
  return listUiPlugins()
}

export async function openUiPluginFolder(): Promise<void> {
  const root = pluginsRoot()
  mkdirSync(root, { recursive: true })
  const error = await shell.openPath(root)
  if (error) {
    throw new Error(error)
  }
}

/** 只向启用插件提供其目录内真实文件，禁止路径穿越、符号链接越界和任意网络连接。 */
export function registerUiPluginProtocol(): void {
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    const deny = (status: number, text: string): Response =>
      new Response(text, { status, headers: { 'Content-Security-Policy': PLUGIN_CSP } })
    try {
      const url = new URL(request.url)
      if (!safePluginId(url.hostname)) {
        return deny(403, 'Invalid plugin id')
      }
      const plugin = pluginById(url.hostname)
      if (!plugin.enabled) {
        return deny(403, 'Plugin disabled')
      }
      const pathname = decodeURIComponent(url.pathname)
      if (pathname.includes('\\') || pathname.includes('\0')) {
        return deny(403, 'Invalid path')
      }
      const parts = pathname.split('/').filter(Boolean)
      if (parts.some((part) => part === '.' || part === '..')) {
        return deny(403, 'Path traversal denied')
      }
      const root = realpathSync(join(pluginsRoot(), plugin.id))
      const candidate = resolve(root, ...parts)
      if (!pathInside(root, candidate) || !existsSync(candidate)) {
        return deny(404, 'Not found')
      }
      const realFile = realpathSync(candidate)
      if (!pathInside(root, realFile) || !statSync(realFile).isFile()) {
        return deny(403, 'Invalid file')
      }
      const fileResponse = await net.fetch(pathToFileURL(realFile).toString())
      const headers = new Headers(fileResponse.headers)
      headers.set('Content-Security-Policy', PLUGIN_CSP)
      headers.set('X-Content-Type-Options', 'nosniff')
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(fileResponse.body, {
        status: fileResponse.status,
        statusText: fileResponse.statusText,
        headers
      })
    } catch {
      return deny(404, 'Not found')
    }
  })
}

/** 协议方案注册必须在 app ready 之前调用。 */
export function registerUiPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

export function isUiPluginNavigation(url: string): boolean {
  return url.startsWith(`${PLUGIN_SCHEME}://`)
}

