import { createContext, Script } from 'node:vm'
import type { AppSettings, CustomToolDef, CustomToolParam, ToolView } from '@shared/types'
import type { CustomToolExec } from '@core/engine'
import type { ProviderTool } from '@core/provider'
import { TOOL_SPECS } from '@core/tools'
import { listUiPlugins } from './ui-plugins'

/** 已解析的自定义工具：用户设置里的 + 已启用插件清单里的。 */
export interface ResolvedCustomTool {
  def: CustomToolDef
  source: 'user' | 'plugin'
  pluginId?: string
  pluginName?: string
}

const PLACEHOLDER = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g
const MAX_RESULT_CHARS = 64 * 1024
const MAX_CODE_CHARS = 100 * 1024
const RESERVED = new Set([
  ...TOOL_SPECS.map((spec) => spec.function.name.toLowerCase()),
  // 插件宿主工具占用这两个名字，用户/插件工具不能覆盖。
  'ui_plugin_guide',
  'ui_plugin_install'
])

/** 从 URL / 请求头 / 请求体里的 `{参数}` 推导参数；显式声明优先。 */
function parametersOf(def: CustomToolDef): CustomToolParam[] {
  if (def.parameters?.length) {
    return def.parameters
  }
  const names = new Set<string>()
  const scan = (text: string | undefined): void => {
    if (!text) {
      return
    }
    for (const match of text.matchAll(PLACEHOLDER)) {
      names.add(match[1])
    }
  }
  scan(def.url ?? '')
  scan(def.body)
  for (const value of Object.values(def.headers ?? {})) {
    scan(value)
  }
  return [...names].map((name) => ({
    name,
    type: 'string' as const,
    description: '',
    required: true
  }))
}

function toolSummary(def: CustomToolDef): string {
  return def.kind === 'code'
    ? '本地 JS 代码工具'
    : `HTTP ${def.method ?? 'GET'} ${def.url ?? ''}`
}

function providerSpec(def: CustomToolDef): ProviderTool['function'] {
  const params = parametersOf(def)
  const properties: Record<string, unknown> = {}
  for (const param of params) {
    properties[param.name] = {
      type: param.type,
      ...(param.description ? { description: param.description } : {})
    }
  }
  return {
    name: def.name,
    description: def.description || toolSummary(def),
    parameters: {
      type: 'object',
      properties,
      required: params.filter((param) => param.required).map((param) => param.name)
    }
  }
}

/** 用户工具 + 已启用插件工具；名称冲突时保留先出现的（用户工具优先）。 */
export function resolvedCustomTools(settings: AppSettings): ResolvedCustomTool[] {
  const taken = new Set(RESERVED)
  const result: ResolvedCustomTool[] = []
  const push = (def: CustomToolDef, source: 'user' | 'plugin', pluginId?: string, pluginName?: string): void => {
    const key = def.name.toLowerCase()
    if (taken.has(key)) {
      return
    }
    taken.add(key)
    result.push({
      def,
      source,
      ...(pluginId ? { pluginId } : {}),
      ...(pluginName ? { pluginName } : {})
    })
  }
  for (const def of settings.customTools) {
    push(def, 'user')
  }
  let plugins: ReturnType<typeof listUiPlugins> = []
  try {
    plugins = listUiPlugins()
  } catch {
    plugins = []
  }
  for (const plugin of plugins) {
    if (!plugin.enabled) {
      continue
    }
    for (const tool of plugin.tools ?? []) {
      push({ ...tool, id: `plugin:${plugin.id}:${tool.name}` }, 'plugin', plugin.id, plugin.name)
    }
  }
  return result
}

export function customToolNames(settings: AppSettings): string[] {
  return resolvedCustomTools(settings).map((item) => item.def.name)
}

/** 插件自带工具：只跟声明它的插件角色走，不参加角色的「全部工具」通配。 */
export function pluginToolNames(settings: AppSettings): string[] {
  return resolvedCustomTools(settings)
    .filter((item) => item.source === 'plugin')
    .map((item) => item.def.name)
}

/** 设置页展示用：启用中的自定义工具。 */
export function customToolViews(settings: AppSettings): ToolView[] {
  return resolvedCustomTools(settings).map((item) => ({
    name: item.def.name,
    kind: item.def.kind === 'code' ? 'code' : 'http',
    description: item.def.description || toolSummary(item.def),
    source: item.source,
    ...(item.pluginId ? { pluginId: item.pluginId } : {}),
    ...(item.pluginName ? { pluginName: item.pluginName } : {}),
    parameters: parametersOf(item.def).map((param) => ({
      name: param.name,
      type: param.type,
      description: param.description,
      required: param.required
    }))
  }))
}

function interpolate(
  template: string,
  args: Record<string, unknown>,
  encode: boolean
): { text: string; missing: string[] } {
  const missing: string[] = []
  const text = template.replace(PLACEHOLDER, (raw, name: string) => {
    const value = args[name]
    if (value === undefined || value === null || value === '') {
      missing.push(name)
      return raw
    }
    const textValue = String(value)
    return encode ? encodeURIComponent(textValue) : textValue
  })
  return { text, missing }
}

async function executeHttpTool(
  def: CustomToolDef,
  args: Record<string, unknown>,
  signal: AbortSignal
): Promise<{ success: boolean; result: string }> {
  const url = interpolate(def.url ?? '', args, true)
  const missing = [...url.missing]
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(def.headers ?? {})) {
    const next = interpolate(value, args, false)
    missing.push(...next.missing)
    headers[name] = next.text
  }
  const method = def.method ?? 'GET'
  const body =
    method === 'GET'
      ? { text: '', missing: [] as string[] }
      : interpolate(def.body ?? '', args, false)
  missing.push(...body.missing)
  const uniqueMissing = [...new Set(missing)]
  if (uniqueMissing.length) {
    return { success: false, result: `缺少必填参数：${uniqueMissing.join('、')}` }
  }
  if (signal.aborted) {
    return { success: false, result: '调用已取消。' }
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.min(60, Math.max(1, def.timeoutSec ?? 15)) * 1000)
  const forwardAbort = (): void => controller.abort()
  signal.addEventListener('abort', forwardAbort, { once: true })
  try {
    const response = await fetch(url.text, {
      method,
      headers: {
        ...(body.text && !Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...headers
      },
      ...(body.text ? { body: body.text } : {}),
      signal: controller.signal
    })
    const raw = await response.text()
    const text =
      raw.length > MAX_RESULT_CHARS
        ? `${raw.slice(0, MAX_RESULT_CHARS)}\n…（响应过长，已截断，共 ${raw.length} 字符）`
        : raw
    return {
      success: response.ok,
      result: `HTTP ${response.status} ${response.statusText}\n${text}`.trim()
    }
  } catch (error) {
    if (timedOut) {
      return { success: false, result: `请求超时（${def.timeoutSec ?? 15} 秒）。` }
    }
    if (signal.aborted) {
      return { success: false, result: '调用已取消。' }
    }
    return {
      success: false,
      result: `请求失败：${error instanceof Error ? error.message : String(error)}`
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', forwardAbort)
  }
}

/** 把代码返回值变成给模型看的文本；对象按 JSON 输出。 */
function formatValue(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (value === undefined) {
    return '（代码没有返回值）'
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

function truncateResult(text: string): string {
  return text.length > MAX_RESULT_CHARS
    ? `${text.slice(0, MAX_RESULT_CHARS)}\n…（结果过长，已截断，共 ${text.length} 字符）`
    : text
}

/**
 * 执行本地 JS 代码工具：参数放在 args 里，支持 await。
 * 用 vm 沙箱隔离，不提供 require / process；同步执行有超时，异步用 Promise.race 兜底。
 */
async function executeCodeTool(
  def: CustomToolDef,
  args: Record<string, unknown>,
  signal: AbortSignal
): Promise<{ success: boolean; result: string }> {
  const code = (def.code ?? '').trim()
  if (!code) {
    return { success: false, result: '代码为空。' }
  }
  if (code.length > MAX_CODE_CHARS) {
    return { success: false, result: '代码超过 100 KB 限制。' }
  }
  if (signal.aborted) {
    return { success: false, result: '调用已取消。' }
  }
  const seconds = Math.min(60, Math.max(1, def.timeoutSec ?? 15))
  const logs: string[] = []
  const log = (...values: unknown[]): void => {
    logs.push(values.map((value) => (typeof value === 'string' ? value : formatValue(value))).join(' '))
  }
  const sandbox: Record<string, unknown> = {
    args,
    fetch,
    console: { log, info: log, warn: log, error: log, debug: log },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortController,
    setTimeout,
    clearTimeout
  }
  let script: Script
  try {
    script = new Script(`(async () => {\n${code}\n})()`, {
      filename: `${def.name || 'custom-tool'}.js`
    })
  } catch (error) {
    return {
      success: false,
      result: `代码语法错误：${error instanceof Error ? error.message : String(error)}`
    }
  }
  const context = createContext(sandbox)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('__timeout__')), seconds * 1000)
  })
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) {
      reject(new Error('__abort__'))
      return
    }
    signal.addEventListener('abort', () => reject(new Error('__abort__')), { once: true })
  })
  try {
    const value = await Promise.race([
      script.runInContext(context, { timeout: seconds * 1000 }) as Promise<unknown>,
      timeout,
      aborted
    ])
    const output = [logs.length ? `console 输出：\n${logs.join('\n')}` : '', formatValue(value)]
      .filter(Boolean)
      .join('\n\n')
    return { success: true, result: truncateResult(output) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message === '__timeout__' || message.includes('Script execution timed out')) {
      return { success: false, result: `代码执行超时（${seconds} 秒）。` }
    }
    if (message === '__abort__') {
      return { success: false, result: '调用已取消。' }
    }
    return { success: false, result: `代码执行失败：${message}` }
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

/** 交给 core 引擎的执行器：HTTP 工具发请求，代码工具在本地沙箱执行。 */
export function customToolExecs(settings: AppSettings): CustomToolExec[] {
  return resolvedCustomTools(settings).map((item) => ({
    name: item.def.name,
    spec: providerSpec(item.def),
    execute: (args, signal) =>
      item.def.kind === 'code'
        ? executeCodeTool(item.def, args, signal)
        : executeHttpTool(item.def, args, signal)
  }))
}
