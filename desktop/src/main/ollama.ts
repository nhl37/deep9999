import { app, net, shell } from 'electron'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { debugLog } from '@core/debug-log'
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync
} from 'node:fs'
import { createReadStream } from 'node:fs'
import { dirname, join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { OllamaDownloadState, OllamaProgress, OllamaStatus } from '@shared/types'
import { isSupportedOllamaModel, OLLAMA_BASE_URL } from '@shared/defaults'
import { readJson, userDataPath, writeJson } from '@core/store'

const OLLAMA_HOST = '127.0.0.1:11434'
const OLLAMA_ORIGIN = OLLAMA_BASE_URL
const INSTALL_WAIT_MS = 15 * 60 * 1000
const START_WAIT_MS = 90 * 1000
const DOWNLOAD_METADATA_TIMEOUT_MS = 120 * 1000
const DOWNLOAD_HEADER_TIMEOUT_MS = 60 * 1000
const DOWNLOAD_ATTEMPTS = 3
const DOWNLOAD_RETRY_DELAY_MS = 1500
const DOWNLOAD_HOSTS = new Set([
  'ollama.com',
  'github.com',
  'release-assets.githubusercontent.com'
])

type ProgressSink = (progress: OllamaProgress) => void
type CommandResult = { code: number | null; output: string }
type OpenRequestResult = {
  response: Electron.IncomingMessage
  status: number
  headers: Record<string, string | string[]>
  redirects: string[]
}

/** 下载任务落盘：关闭软件后仍能从这里恢复进度并自动续传。 */
type TaskMeta = { kind: 'installer' | 'model'; model?: string; fileName?: string }
type PersistedTask = TaskMeta & { progress: OllamaProgress; updatedAt: number }

const TASK_PERSIST_INTERVAL_MS = 800

let progressSink: ProgressSink = () => {}
let activeOperation: Promise<OllamaStatus> | null = null
let activeModel: string | null = null
let activeDownload: AbortController | null = null
let managedProcess: ReturnType<typeof spawn> | null = null
let managedProcessError = ''
let currentModel: string | null = null
let portableUpgradeRequired = false
let shuttingDown = false

function taskFile(): string {
  return userDataPath('ollama', 'download-task.json')
}

// 惰性加载：本模块在 app.whenReady() 之前就会被 import，
// 此时 core 的 configureRuntime 还没注入数据目录，顶层读盘会直接抛错。
let persistedTask: PersistedTask | null = null
let taskLoaded = false
let lastProgress: OllamaProgress | null = null
let activeTaskMeta: TaskMeta | null = null
let lastTaskPersistAt = 0

function currentTask(): PersistedTask | null {
  if (!taskLoaded) {
    taskLoaded = true
    try {
      persistedTask = readJson<PersistedTask | null>(taskFile(), null)
    } catch {
      persistedTask = null
    }
    if (!lastProgress) {
      lastProgress = persistedTask?.progress ?? null
    }
  }
  return persistedTask
}

function persistTask(task: PersistedTask | null, force = false): void {
  if (!force && task && Date.now() - lastTaskPersistAt < TASK_PERSIST_INTERVAL_MS) {
    return
  }
  lastTaskPersistAt = Date.now()
  persistedTask = task
  taskLoaded = true
  try {
    writeJson(taskFile(), task)
  } catch {
    // 落盘失败不应中断下载，只是失去本次的恢复点。
  }
}

function beginTask(meta: TaskMeta): void {
  activeTaskMeta = meta
  persistTask(
    {
      ...meta,
      progress: lastProgress ?? {
        phase: 'checking',
        message: '正在准备下载…',
        at: Date.now()
      },
      updatedAt: Date.now()
    },
    true
  )
}

function finishTask(): void {
  if (!activeTaskMeta && !currentTask()) {
    return
  }
  activeTaskMeta = null
  persistTask(null, true)
}

function emit(progress: OllamaProgress): void {
  // 退出时的 abort 不算用户取消，保留上次真实进度供下次启动展示。
  if (shuttingDown && progress.phase === 'error') {
    return
  }
  lastProgress = progress
  if (progress.phase === 'ready') {
    finishTask()
  } else if (activeTaskMeta) {
    persistTask({ ...activeTaskMeta, progress, updatedAt: Date.now() })
  }
  progressSink(progress)
}

export function getOllamaDownloadState(): OllamaDownloadState {
  return {
    progress: lastProgress,
    active: Boolean(activeOperation),
    model: currentTask()?.model ?? activeModel ?? undefined
  }
}

function architecture(): string {
  if (process.arch === 'x64') {
    return 'amd64'
  }
  if (process.arch === 'arm64') {
    return 'arm64'
  }
  throw new Error(`暂不支持 ${process.arch} 架构的 Ollama 自动部署`)
}

function packageInfo(): { url: string; fileName: string } {
  if (process.platform === 'win32') {
    const fileName = `ollama-windows-${architecture()}.zip`
    return { url: `https://ollama.com/download/${fileName}`, fileName }
  }
  if (process.platform === 'darwin') {
    return { url: 'https://ollama.com/download/Ollama-darwin.zip', fileName: 'Ollama-darwin.zip' }
  }
  if (process.platform === 'linux') {
    const fileName = `ollama-linux-${architecture()}.tar.zst`
    return { url: `https://ollama.com/download/${fileName}`, fileName }
  }
  throw new Error('当前系统暂不支持 Ollama 自动部署')
}

function rootDir(): string {
  return userDataPath('ollama')
}

function runtimeDir(): string {
  return join(rootDir(), 'runtime', `${process.platform}-${architecture()}`)
}

function portableBinary(): string | null {
  if (process.platform === 'darwin') {
    const appPath = join(runtimeDir(), 'Ollama.app')
    return existsSync(appPath) ? appPath : null
  }
  const name = process.platform === 'win32' ? 'ollama.exe' : 'ollama'
  const direct = join(runtimeDir(), name)
  if (existsSync(direct)) {
    return direct
  }
  return findFile(runtimeDir(), name)
}

function installedApp(): string | null {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA
    return local ? join(local, 'Programs', 'Ollama', 'ollama app.exe') : null
  }
  if (process.platform === 'darwin') {
    const home = app.getPath('home')
    return ['/Applications/Ollama.app', join(home, 'Applications', 'Ollama.app')].find(existsSync) ?? null
  }
  return null
}

function isInstalled(): boolean {
  return Boolean(portableBinary() || installedApp() || commandExists('ollama'))
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${OLLAMA_ORIGIN}${path}`, {
    ...init,
    signal: AbortSignal.timeout(2000)
  })
  if (!response.ok) {
    throw new Error(`Ollama 返回 HTTP ${response.status}`)
  }
  return (await response.json()) as T
}

async function listModels(): Promise<string[]> {
  const data = await fetchJson<{ models?: Array<{ name?: unknown }> }>('/api/tags')
  if (!Array.isArray(data.models)) {
    throw new Error('Ollama 模型列表格式无效')
  }
  return data.models.flatMap((model) =>
    typeof model.name === 'string' && model.name ? [model.name] : []
  )
}

async function probeService(): Promise<{
  running: boolean
  version?: string
  models: string[]
  modelsError?: string
}> {
  try {
    const data = await fetchJson<{ version?: unknown }>('/api/version')
    if (typeof data.version !== 'string' || !data.version) {
      throw new Error('11434 端口没有返回有效的 Ollama 版本')
    }
    try {
      return { running: true, version: data.version, models: await listModels() }
    } catch (error) {
      return {
        running: true,
        version: data.version,
        models: [],
        modelsError: error instanceof Error ? error.message : String(error)
      }
    }
  } catch {
    return { running: false, models: [] }
  }
}

function modelMatches(models: string[], model: string): boolean {
  const normalized = model.endsWith(':latest') ? model.slice(0, -7) : model
  return models.some((name) => {
    const candidate = name.endsWith(':latest') ? name.slice(0, -7) : name
    return candidate === normalized
  })
}

function requiresOllamaUpgrade(status: number, detail: string): boolean {
  return status === 412 || /requires a newer version of Ollama/i.test(detail)
}

function ollamaUpgradeError(model: string): Error {
  return new Error(
    `当前 Ollama 版本过旧，无法下载 ${model}。请完全退出 Ollama 后重新点击“一键部署”，软件将下载并启动官方最新便携版。`
  )
}

export async function getOllamaStatus(model: string): Promise<OllamaStatus> {
  if (!isSupportedOllamaModel(model)) {
    throw new Error('请选择受支持的 Ollama 模型')
  }
  const service = await probeService()
  const installed = isInstalled()
  const active = Boolean(activeOperation)
  return {
    running: service.running,
    installed,
    version: service.version,
    models: service.models,
    model,
    modelReady: service.running && modelMatches(service.models, model),
    active,
    upgradeRequired: portableUpgradeRequired,
    modelsError: Boolean(service.modelsError),
    message: service.running
      ? `Ollama ${service.version} 正在运行${portableUpgradeRequired ? '；版本过旧，需要升级' : ''}${service.modelsError ? '；模型列表读取失败' : ''}`
      : installed
        ? 'Ollama 已安装，服务尚未启动'
        : '尚未安装 Ollama'
  }
}

function errorDetail(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const message = current instanceof Error ? current.message : String(current)
    if (message && !parts.includes(message)) {
      parts.push(message)
    }
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined
  }
  return parts.join(': ').slice(0, 500)
}

function ollamaErrorMessage(error: unknown): string {
  const detail = errorDetail(error)
  if (/下载已取消|abort/i.test(detail) && !/timeout|timed?\s*out/i.test(detail)) {
    return '下载已取消'
  }
  if (/operation was aborted due to timeout|timed[_\s-]*out|timeout/i.test(detail)) {
    return '连接 Ollama 官方服务器超时，请检查网络或代理设置后重试。'
  }
  if (/127\.0\.0\.1|11434/.test(detail)) {
    return '无法连接本地 Ollama 服务，请确认服务已启动后重试。'
  }
  if (
    /fetch failed|net::|undici|econn|enotfound|eai_again|ehostunreach|enetunreach|err_|socket|network|connection/i.test(
      detail
    )
  ) {
    return `无法连接 Ollama 官方服务器（${detail}）。请检查网络、代理或防火墙后重试。`
  }
  return detail || 'Ollama 部署失败，请稍后重试。'
}

function requireModel(model: string): string {
  const normalized = model.trim()
  if (!isSupportedOllamaModel(normalized)) {
    throw new Error('请选择受支持的 Ollama 模型')
  }
  return normalized
}

function runExclusive(
  operation: () => Promise<OllamaStatus>,
  model?: string
): Promise<OllamaStatus> {
  if (activeOperation) {
    // 同一个模型的重复点击（含重启后自动续传）直接复用进行中的任务。
    if (model && activeModel === model) {
      return activeOperation
    }
    throw new Error('已有部署或下载任务正在进行，请等待完成')
  }
  const promise = operation().finally(() => {
    if (activeOperation === promise) {
      activeOperation = null
      activeModel = null
    }
  })
  activeOperation = promise
  activeModel = model ?? null
  return promise
}

export function deployOllama(model: string): Promise<OllamaStatus> {
  const selectedModel = requireModel(model)
  return runExclusive(async () => {
    currentModel = selectedModel
    try {
      emit({ phase: 'checking', message: '正在检查 Ollama 服务…', at: Date.now() })
      let service = await probeService()
      if (!service.running) {
        await ensureRunning(portableUpgradeRequired)
        service = await probeService()
      }
      if (!service.running) {
        throw new Error('Ollama 服务启动失败')
      }
      if (service.modelsError) {
        throw new Error(`无法读取 Ollama 模型列表：${service.modelsError}`)
      }
      if (!modelMatches(service.models, selectedModel)) {
        await pullModelWithUpgrade(selectedModel)
      } else {
        emit({
          phase: 'ready',
          message: `${selectedModel} 已就绪`,
          model: selectedModel,
          at: Date.now()
        })
      }
      return getOllamaStatus(selectedModel)
    } catch (error) {
      const original = error instanceof Error ? error.message : String(error)
      const message = ollamaErrorMessage(error)
      emit({ phase: 'error', message, model: selectedModel, at: Date.now() })
      if (message !== original) {
        throw new Error(message)
      }
      throw error
    }
  }, selectedModel)
}

export function pullOllamaModel(model: string): Promise<OllamaStatus> {
  const selectedModel = requireModel(model)
  return runExclusive(async () => {
    currentModel = selectedModel
    try {
      emit({ phase: 'checking', message: '正在检查 Ollama 服务…', at: Date.now() })
      let service = await probeService()
      if (!service.running) {
        await ensureRunning(portableUpgradeRequired)
        service = await probeService()
      }
      if (!service.running) {
        throw new Error('Ollama 服务启动失败')
      }
      await pullModelWithUpgrade(selectedModel)
      return getOllamaStatus(selectedModel)
    } catch (error) {
      const original = error instanceof Error ? error.message : String(error)
      const message = ollamaErrorMessage(error)
      emit({ phase: 'error', message, model: selectedModel, at: Date.now() })
      if (message !== original) {
        throw new Error(message)
      }
      throw error
    }
  }, selectedModel)
}

async function pullModel(model: string): Promise<void> {
  const controller = new AbortController()
  activeDownload = controller
  beginTask({ kind: 'model', model })
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let timedOut = false
  const resetIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
    }
    idleTimer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 2 * 60 * 1000)
  }
  resetIdleTimer()
  emit({
    phase: 'pulling',
    message: `正在下载 ${model}，首次下载可能需要较长时间…`,
    model,
    at: Date.now()
  })
  try {
    const response = await fetch(`${OLLAMA_ORIGIN}/api/pull`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: true }),
      signal: controller.signal
    })
    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '')
      if (requiresOllamaUpgrade(response.status, detail)) {
        portableUpgradeRequired = true
        throw ollamaUpgradeError(model)
      }
      throw new Error(
        `模型下载请求失败（HTTP ${response.status}）${detail.trim() ? `：${detail.trim()}` : ''}`
      )
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    while (true) {
      resetIdleTimer()
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split(/\r?\n/)
      pending = done ? '' : (lines.pop() ?? '')
      for (const line of lines) {
        handlePullLine(line, model)
      }
      if (done) {
        if (pending.trim()) {
          handlePullLine(pending, model)
        }
        break
      }
    }
    if (!modelMatches(await listModels(), model)) {
      throw new Error(`模型下载已结束，但 ${model} 尚未就绪`)
    }
  } catch (error) {
    if (timedOut) {
      throw new Error('模型下载超过 2 分钟没有新数据，请检查网络后重试')
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('下载已取消')
    }
    throw error
  } finally {
    if (idleTimer) {
      clearTimeout(idleTimer)
    }
    activeDownload = null
  }
}

async function pullModelWithUpgrade(model: string): Promise<void> {
  try {
    await pullModel(model)
    portableUpgradeRequired = false
  } catch (error) {
    if (!portableUpgradeRequired || !managedProcess || managedProcess.exitCode !== null) {
      throw error
    }
    stopOllama()
    await ensureRunning(true)
    const service = await probeService()
    if (!service.running) {
      throw new Error('Ollama 升级后服务启动失败')
    }
    await pullModel(model)
    portableUpgradeRequired = false
  }
}

function handlePullLine(line: string, requestedModel: string): void {
  if (!line.trim()) {
    return
  }
  let data: Record<string, unknown>
  try {
    data = JSON.parse(line) as Record<string, unknown>
  } catch {
    throw new Error('Ollama 返回了无法解析的下载进度')
  }
  if (typeof data.error === 'string') {
    if (requiresOllamaUpgrade(0, data.error)) {
      portableUpgradeRequired = true
      throw ollamaUpgradeError(requestedModel)
    }
    throw new Error(data.error)
  }
  const total = typeof data.total === 'number' && data.total > 0 ? data.total : undefined
  const completed = typeof data.completed === 'number' && data.completed >= 0 ? data.completed : undefined
  const status = typeof data.status === 'string' ? data.status : '正在下载模型'
  if (data.status === 'success') {
    emit({ phase: 'ready', message: `${requestedModel} 已就绪`, model: requestedModel, at: Date.now() })
    return
  }
  emit({
    phase: 'pulling',
    message: status,
    model: requestedModel,
    completed,
    total,
    percent: total && completed !== undefined ? Math.min(100, (completed / total) * 100) : undefined,
    at: Date.now()
  })
}

async function ensureRunning(forcePortable = false): Promise<void> {
  let portable = portableBinary()
  if (forcePortable) {
    await installPortable(true)
    portable = portableBinary()
  }
  if (portable) {
    if (process.platform === 'darwin') {
      const error = await shell.openPath(portable)
      if (error) {
        throw new Error(`无法启动 Ollama：${error}`)
      }
    } else {
      startPortable(portable)
    }
  } else if (process.platform === 'linux' && commandExists('ollama')) {
    startPortable('ollama')
  } else if (process.platform === 'darwin' && installedApp()) {
    const error = await shell.openPath(installedApp()!)
    if (error) {
      throw new Error(`无法启动 Ollama：${error}`)
    }
  } else if (process.platform === 'win32' && installedApp()) {
    spawnDetached(installedApp()!, [])
  } else {
    await installPortable()
  }
  await waitForService(START_WAIT_MS)
}

async function installPortable(updateExisting = false): Promise<void> {
  const binary = portableBinary()
  if (binary && !updateExisting) {
    return
  }
  if (process.platform === 'win32' || process.platform === 'darwin') {
    const { url, fileName } = packageInfo()
    const archive = await ensurePackage(url, fileName)
    const target = runtimeDir()
    if (updateExisting) {
      rmSync(target, { recursive: true, force: true })
    }
    mkdirSync(target, { recursive: true })
    emit({ phase: 'installing', message: '正在解压官方 Ollama 便携包…', at: Date.now() })
    if (process.platform === 'win32') {
      const escapedArchive = archive.replaceAll("'", "''")
      const escapedTarget = target.replaceAll("'", "''")
      const result = await runCommand('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedTarget}' -Force`
      ])
      assertCommand(result, 'Ollama 便携包解压失败')
    } else {
      const result = await runCommand('/usr/bin/ditto', ['-x', '-k', archive, target])
      assertCommand(result, 'Ollama 便携包解压失败')
    }
  } else {
    if (!commandExists('zstd')) {
      throw new Error('Linux 部署需要 zstd 解压工具，请先通过系统包管理器安装 zstd')
    }
    const { url, fileName } = packageInfo()
    const archive = await ensurePackage(url, fileName)
    emit({ phase: 'installing', message: '正在校验并解压官方 Ollama 便携包…', at: Date.now() })
    validateTarPaths(archive)
    const target = runtimeDir()
    if (updateExisting) {
      rmSync(target, { recursive: true, force: true })
    }
    mkdirSync(target, { recursive: true })
    const result = await runCommand('tar', [
      '--zstd',
      '-xf',
      archive,
      '-C',
      target,
      '--no-same-owner',
      '--no-same-permissions'
    ])
    assertCommand(result, 'Ollama 便携包解压失败')
  }
  const extractedBinary = portableBinary()
  if (!extractedBinary) {
    throw new Error('官方包中未找到 Ollama 可执行文件')
  }
  if (process.platform === 'linux') {
    spawnSync('chmod', ['755', extractedBinary])
  }
}

function validateTarPaths(archive: string): void {
  const result = spawnSync('tar', ['--zstd', '-tf', archive], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 120_000
  })
  assertCommand({ code: result.status, output: result.stderr ?? '' }, '无法读取 Ollama 官方包')
  for (const line of result.stdout.split(/\r?\n/)) {
    const name = line.replace(/^\.\//, '')
    if (!name) {
      continue
    }
    if (name.startsWith('/') || name.split('/').includes('..')) {
      throw new Error('Ollama 官方包包含不安全的文件路径，已停止解压')
    }
  }
}

function ollamaEnvironment(): NodeJS.ProcessEnv {
  const keys = [
    'PATH',
    'HOME',
    'USER',
    'SHELL',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TEMP',
    'TMP',
    'SystemRoot',
    'WINDIR',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'PATHEXT',
    'COMSPEC',
    'NUMBER_OF_PROCESSORS',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'CUDA_VISIBLE_DEVICES',
    'ROCR_VISIBLE_DEVICES',
    'HIP_VISIBLE_DEVICES',
    'GGML_VK_VISIBLE_DEVICES'
  ]
  const env: NodeJS.ProcessEnv = {}
  for (const key of keys) {
    if (process.env[key] !== undefined) {
      env[key] = process.env[key]
    }
  }
  return env
}

function startPortable(binary: string): void {
  if (managedProcess && managedProcess.exitCode === null) {
    return
  }
  managedProcessError = ''
  const modelsDir = join(rootDir(), 'models')
  mkdirSync(modelsDir, { recursive: true })
  const logPath = join(rootDir(), 'server.log')
  const fd = openSync(logPath, 'a')
  let child: ReturnType<typeof spawn>
  try {
    child = spawn(binary, ['serve'], {
      detached: process.platform !== 'win32',
      stdio: ['ignore', fd, fd],
      env: {
        ...ollamaEnvironment(),
        HOME: process.env.HOME ?? app.getPath('home'),
        OLLAMA_HOST,
        OLLAMA_MODELS: modelsDir
      }
    })
  } finally {
    closeSync(fd)
  }
  child.on('error', (error) => {
    managedProcessError = error.message
  })
  child.unref()
  managedProcess = child
}

function spawnDetached(binary: string, args: string[]): void {
  managedProcessError = ''
  const child = spawn(binary, args, {
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    env: ollamaEnvironment()
  })
  child.on('error', (error) => {
    managedProcessError = error.message
  })
  child.unref()
  managedProcess = child
}

async function waitForService(timeoutMs: number): Promise<void> {
  emit({ phase: 'waiting', message: '正在等待 Ollama 服务启动…', at: Date.now() })
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const service = await probeService()
    if (service.running) {
      return
    }
    if (managedProcessError) {
      throw new Error(`Ollama 启动失败：${managedProcessError}`)
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000))
  }
  let detail = ''
  try {
    detail = readFileSync(join(rootDir(), 'server.log'), 'utf8').slice(-2000)
  } catch {
    // 外部安装方式没有本地服务日志。
  }
  throw new Error(`等待 Ollama 启动超时${detail ? `：${detail}` : '，请确认安装已完成'}`)
}

function allowedUrl(raw: string): URL {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !DOWNLOAD_HOSTS.has(url.hostname)) {
    throw new Error(`Ollama 下载地址不受信任：${url.hostname}`)
  }
  return url
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('下载已取消')
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolvePause, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolvePause()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      reject(abortReason(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryableDownloadError(error: unknown): boolean {
  const detail = errorDetail(error)
  if (/SHA-256|不受信任|无法确认|HTTP 4\d\d/i.test(detail)) {
    return false
  }
  return /net::|err_|econn|enotfound|eai_again|ehostunreach|enetunreach|socket|network|connection|interrupted|aborted|premature|timed[_\s-]*out|timeout|HTTP 5\d\d/i.test(
    detail
  )
}

async function retryDownload<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  label: string
): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    if (signal.aborted) {
      throw abortReason(signal)
    }
    try {
      return await operation()
    } catch (error) {
      if (signal.aborted) {
        throw abortReason(signal)
      }
      if (!isRetryableDownloadError(error)) {
        throw error
      }
      lastError = error
      if (attempt < DOWNLOAD_ATTEMPTS) {
        emit({
          phase: 'checking',
          message: `${label}失败，正在重试（${attempt}/${DOWNLOAD_ATTEMPTS - 1}）…`,
          at: Date.now()
        })
        await pause(DOWNLOAD_RETRY_DELAY_MS, signal)
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function openRequest(
  rawUrl: string,
  options: { method: 'HEAD' | 'GET'; signal: AbortSignal; headers?: Record<string, string> }
): Promise<OpenRequestResult> {
  const url = allowedUrl(rawUrl)
  return new Promise((resolveRequest, reject) => {
    let settled = false
    const redirects: string[] = []
    const request = net.request({
      url: url.toString(),
      method: options.method,
      redirect: 'follow',
      ...(options.headers ? { headers: options.headers } : {})
    })
    const cleanup = (): void => {
      options.signal.removeEventListener('abort', onAbort)
    }
    const fail = (error: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(error)
    }
    const onAbort = (): void => {
      request.abort()
      fail(abortReason(options.signal))
    }
    if (options.signal.aborted) {
      onAbort()
      return
    }
    options.signal.addEventListener('abort', onAbort, { once: true })
    request.on('redirect', (_event, _method, redirectUrl, responseHeaders) => {
      try {
        const location =
          typeof redirectUrl === 'string' ? redirectUrl : responseHeaders.location?.[0]
        if (!location) {
          throw new Error('Ollama 官方下载跳转缺少目标地址')
        }
        redirects.push(allowedUrl(new URL(location, url).toString()).toString())
      } catch (error) {
        request.abort()
        fail(error)
      }
    })
    request.on('response', (response) => {
      const finish = (): void => {
        cleanup()
        response.off('end', finish)
        response.off('error', finish)
        response.off('aborted', finish)
      }
      response.once('end', finish)
      response.once('error', finish)
      response.once('aborted', finish)
      if (settled) {
        responseStream(response).resume()
        return
      }
      settled = true
      resolveRequest({
        response,
        status: response.statusCode,
        headers: response.headers,
        redirects
      })
    })
    request.on('error', fail)
    request.end()
  })
}

function responseStream(response: Electron.IncomingMessage): Readable {
  return response as unknown as Readable
}

async function readResponse(response: Electron.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of responseStream(response)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

async function resolvePackageUrl(url: string, signal: AbortSignal): Promise<string> {
  return retryDownload(async () => {
    const attemptSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(DOWNLOAD_METADATA_TIMEOUT_MS)
    ])
    const { response, status, redirects } = await openRequest(url, {
      method: 'HEAD',
      signal: attemptSignal
    })
    await readResponse(response)
    if (status < 200 || status >= 300) {
      throw new Error(`官方下载地址不可用（HTTP ${status}）`)
    }
    const canonical = redirects.find((candidate) => {
      const parsed = new URL(candidate)
      return parsed.hostname === 'github.com' && parsed.pathname.includes('/releases/download/')
    })
    if (!canonical) {
      throw new Error('无法解析 Ollama 官方发布版本')
    }
    return canonical
  }, signal, '解析官方下载地址')
}

async function releaseChecksum(
  packageUrl: string,
  fileName: string,
  signal: AbortSignal
): Promise<string> {
  const url = new URL(packageUrl)
  if (url.hostname !== 'github.com') {
    throw new Error('无法确认 Ollama 官方发布版本')
  }
  const checksumUrl = allowedUrl(
    new URL('sha256sum.txt', `${url.origin}${dirname(url.pathname)}/`).toString()
  ).toString()
  return retryDownload(async () => {
    const attemptSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(DOWNLOAD_METADATA_TIMEOUT_MS)
    ])
    const { response, status } = await openRequest(checksumUrl, {
      method: 'GET',
      signal: attemptSignal
    })
    const body = await readResponse(response)
    if (status !== 200) {
      throw new Error(`无法获取 Ollama 官方校验值（HTTP ${status}）`)
    }
    return parseChecksum(body.toString('utf8'), fileName)
  }, signal, '读取官方校验值')
}

function parseChecksum(text: string, fileName: string): string {
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+?)\s*$/i)
    if (!match) {
      continue
    }
    const candidate = match[2].replace(/^\.\//, '').replace(/\\/g, '/')
    if (candidate === fileName) {
      return match[1]
    }
  }
  throw new Error(`官方校验清单中没有 ${fileName}`)
}

async function fileHash(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

async function ensurePackage(url: string, fileName: string): Promise<string> {
  const controller = new AbortController()
  activeDownload = controller
  beginTask({ kind: 'installer', model: currentModel ?? undefined, fileName })
  try {
    emit({ phase: 'checking', message: '正在核对 Ollama 官方发布包…', at: Date.now() })
    const canonical = await resolvePackageUrl(url, controller.signal)
    const expected = await releaseChecksum(canonical, fileName, controller.signal)
    const directory = join(rootDir(), 'downloads')
    mkdirSync(directory, { recursive: true })
    const destination = join(directory, fileName)
    if (existsSync(destination) && (await fileHash(destination)) === expected) {
      finishTask()
      return destination
    }
    await downloadFile(canonical, destination, expected, controller, fileName)
    finishTask()
    return destination
  } finally {
    activeDownload = null
  }
}

async function downloadFile(
  initialUrl: string,
  destination: string,
  expectedHash: string,
  controller: AbortController,
  fileName: string
): Promise<void> {
  await retryDownload(async () => {
    await downloadFileAttempt(initialUrl, destination, expectedHash, controller, fileName)
  }, controller.signal, '下载 Ollama 官方包')
}

async function downloadFileAttempt(
  initialUrl: string,
  destination: string,
  expectedHash: string,
  parentController: AbortController,
  fileName: string
): Promise<void> {
  const attemptController = new AbortController()
  const signal = AbortSignal.any([parentController.signal, attemptController.signal])
  const temporary = `${destination}.part`
  const existingBytes = existsSync(temporary) ? statSync(temporary).size : 0
  const resumeFrom = existingBytes > 0 ? existingBytes : 0
  const hash = createHash('sha256')
  let downloaded = 0
  let keepPartial = true
  let lastUpdate = 0
  let headerTimer: ReturnType<typeof setTimeout> | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let timedOut = false
  const resetIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
    }
    idleTimer = setTimeout(() => {
      timedOut = true
      attemptController.abort(new Error('安装包下载超过 2 分钟没有新数据，请检查网络后重试'))
    }, 2 * 60 * 1000)
  }
  try {
    headerTimer = setTimeout(() => {
      attemptController.abort(new Error('连接 Ollama 下载服务器超时'))
    }, DOWNLOAD_HEADER_TIMEOUT_MS)
    const { response, status, headers } = await openRequest(initialUrl, {
      method: 'GET',
      signal,
      headers: resumeFrom ? { Range: `bytes=${resumeFrom}-` } : undefined
    })
    if (headerTimer) {
      clearTimeout(headerTimer)
      headerTimer = null
    }
    if (status < 200 || status >= 300 || !response) {
      keepPartial = false
      await readResponse(response)
      throw new Error(`Ollama 安装包下载失败（HTTP ${status}）`)
    }
    const headerValue = (value: string | string[] | undefined): string | undefined =>
      Array.isArray(value) ? value[0] : value
    const contentRange = headerValue(headers['content-range'])
    const contentLength = Number(headers['content-length'])
    const resumed = status === 206 && resumeFrom > 0
    const startBytes = resumed ? resumeFrom : 0
    const rangeTotal = contentRange?.match(/\/(\d+)\s*$/)?.[1]
    const total = rangeTotal
      ? Number(rangeTotal)
      : Number.isFinite(contentLength) && contentLength > 0
        ? startBytes + contentLength
        : undefined
    downloaded = startBytes
    if (resumed) {
      for await (const chunk of createReadStream(temporary)) {
        hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
    }
    resetIdleTimer()
    const report = (at: number): void => {
      emit({
        phase: 'downloading-installer',
        message: resumed
          ? `正在续传 Ollama 官方包（${fileName}）`
          : `正在下载 Ollama 官方包（${fileName}）`,
        downloadedBytes: downloaded,
        totalBytes: total,
        percent: total ? Math.min(100, (downloaded / total) * 100) : undefined,
        at
      })
    }
    report(Date.now())
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        resetIdleTimer()
        downloaded += chunk.length
        hash.update(chunk)
        const now = Date.now()
        if (now - lastUpdate >= 250) {
          lastUpdate = now
          report(now)
        }
        callback(null, chunk)
      }
    })
    await pipeline(responseStream(response), meter, createWriteStream(temporary, {
      flags: resumed ? 'a' : 'w'
    }))
    if (downloaded === 0) {
      keepPartial = false
      throw new Error('Ollama 官方包下载内容为空')
    }
    if (hash.digest('hex') !== expectedHash) {
      keepPartial = false
      throw new Error('Ollama 官方包 SHA-256 校验失败，请重试')
    }
    renameSync(temporary, destination)
    emit({ phase: 'installing', message: 'Ollama 官方包下载完成', at: Date.now() })
  } catch (error) {
    if (!keepPartial) {
      rmSync(temporary, { force: true })
    }
    if (parentController.signal.aborted) {
      throw abortReason(parentController.signal)
    }
    if (timedOut) {
      throw new Error('安装包下载超过 2 分钟没有新数据，请检查网络后重试')
    }
    if (attemptController.signal.aborted) {
      throw abortReason(attemptController.signal)
    }
    throw error
  } finally {
    if (headerTimer) {
      clearTimeout(headerTimer)
    }
    if (idleTimer) {
      clearTimeout(idleTimer)
    }
  }
}

function commandExists(command: string): boolean {
  const result = spawnSync(command, process.platform === 'win32' ? ['--version'] : ['--version'], {
    stdio: 'ignore',
    timeout: 5000
  })
  return !result.error && result.status === 0
}

function runCommand(command: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolveCommand, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32'
    })
    const timer = setTimeout(() => {
      try {
        if (process.platform !== 'win32' && child.pid) {
          process.kill(-child.pid, 'SIGKILL')
        } else {
          child.kill('SIGKILL')
        }
      } catch {
        child.kill('SIGKILL')
      }
      reject(new Error('Ollama 便携包解压超时'))
    }, 15 * 60 * 1000)
    const chunks: Buffer[] = []
    let size = 0
    const append = (chunk: Buffer): void => {
      if (size >= 1024 * 1024) {
        return
      }
      const kept = chunk.subarray(0, 1024 * 1024 - size)
      chunks.push(kept)
      size += kept.length
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolveCommand({ code, output: Buffer.concat(chunks).toString('utf8').trim() })
    })
  })
}

function assertCommand(result: CommandResult, fallback: string): void {
  if (result.code !== 0) {
    throw new Error(result.output ? `${fallback}：${result.output}` : fallback)
  }
}

function findFile(directory: string, name: string): string | null {
  if (!existsSync(directory)) {
    return null
  }
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) {
      return path
    }
    if (entry.isDirectory()) {
      const found = findFile(path, name)
      if (found) {
        return found
      }
    }
  }
  return null
}

export function setOllamaProgressSink(sink: ProgressSink): void {
  progressSink = sink
  if (lastProgress) {
    sink(lastProgress)
  }
}

/**
 * 应用启动时调用：若上次退出时有未完成的下载任务，自动从断点继续。
 * 模型层由 Ollama 自己保存 .partial blob，重新 POST /api/pull 即可续传；
 * 安装包层由 .part + Range 请求续传。
 */
export async function resumeOllamaDownload(): Promise<void> {
  shuttingDown = false
  const task = currentTask()
  if (!task) {
    return
  }
  if (!task.model || !isSupportedOllamaModel(task.model)) {
    finishTask()
    return
  }
  const model = task.model
  emit({
    phase: 'checking',
    message: `已从上次进度恢复，正在继续下载 ${model}…`,
    model,
    at: Date.now()
  })
  try {
    const status = await deployOllama(model)
    if (status.modelReady) {
      finishTask()
    }
  } catch (error) {
    if (!shuttingDown) {
      emit({ phase: 'error', message: ollamaErrorMessage(error), model, at: Date.now() })
    }
  }
}

export function cancelOllamaDownload(): void {
  if (!activeDownload) {
    return
  }
  activeDownload.abort(new Error('下载已取消'))
  emit({ phase: 'error', message: '下载已取消', model: currentModel ?? undefined, at: Date.now() })
  finishTask()
}

/**
 * 启动时确保本地 Ollama 服务可用：只有检测到本机运行时才自动拉起，避免在用户没装时反复报错。
 */
export async function ensureOllamaServiceStarted(): Promise<void> {
  try {
    const service = await probeService()
    if (service.running) {
      return
    }
    const hasLocal =
      Boolean(portableBinary()) ||
      Boolean(installedApp()) ||
      (process.platform === 'linux' && commandExists('ollama'))
    if (!hasLocal) {
      debugLog.info('[Ollama] 未检测到本地运行时，跳过自动启动')
      return
    }
    debugLog.info('[Ollama] 辅助 AI 使用本地模型，正在自动启动服务')
    await ensureRunning()
    debugLog.info('[Ollama] 服务已就绪')
  } catch (error) {
    debugLog.error('[Ollama] 自动启动失败', error)
  }
}

export function stopOllama(): void {
  shuttingDown = true
  // 退出前强制落盘一次，避免节流窗口内的最后进度丢失。
  const task = currentTask()
  if (task) {
    persistTask(task, true)
  }
  activeDownload?.abort(new Error('应用已退出'))
  const child = managedProcess
  managedProcess = null
  managedProcessError = ''
  if (!child || child.exitCode !== null) {
    return
  }
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    } else if (child.pid) {
      process.kill(-child.pid, 'SIGTERM')
    }
  } catch {
    child.kill('SIGTERM')
  }
}
