import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isIP } from 'node:net'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { app } from 'electron'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type {
  BrowserAction,
  BrowserApprovalInput,
  BrowserSettings,
  BrowserStatus
} from '@shared/browser'
import type { ApprovalDecision } from '@shared/types'
import { debugLog } from '@core/debug-log'
import {
  extractRefLabels,
  parseBrowserUrl,
  safeBrowserUrl,
  sanitizeBrowserSnapshot,
  truncateBrowserOutput,
  type BrowserUrl
} from './policy'

export interface BrowserRunOptions {
  settings: BrowserSettings
  projectRoot: string | null
  signal: AbortSignal
  requestApproval: (request: BrowserApprovalInput) => Promise<ApprovalDecision>
  saveOrigin: (projectRoot: string | null, origin: string) => void
}

export interface BrowserRunResult {
  success: boolean
  result: string
  deniedByUser?: boolean
}

interface McpTextResult {
  content?: unknown
  isError?: boolean
}

const ALLOWED_KEYS = new Set([
  'Enter',
  'Escape',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
  'Delete'
])

function nodeEnv(): Record<string, string> {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    ),
    ELECTRON_RUN_AS_NODE: '1'
  }
}

function resultText(result: McpTextResult): string {
  if (!Array.isArray(result.content)) {
    return ''
  }
  return result.content
    .map((item) => {
      if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
        return item.text
      }
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killTree(pid: number): void {
  if (!isAlive(pid)) {
    return
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' })
    return
  }
  const listing = spawnSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' })
  const children = new Map<number, number[]>()
  for (const line of listing.stdout.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)$/)
    if (!match) {
      continue
    }
    const child = Number(match[1])
    const parent = Number(match[2])
    const items = children.get(parent) ?? []
    items.push(child)
    children.set(parent, items)
  }
  const pending = [pid]
  const descendants: number[] = []
  while (pending.length) {
    const parent = pending.pop()!
    for (const child of children.get(parent) ?? []) {
      descendants.push(child)
      pending.push(child)
    }
  }
  for (const child of descendants.reverse()) {
    try {
      process.kill(child, 'SIGKILL')
    } catch {
      // 进程已退出。
    }
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // 进程已退出。
  }
}

class BrowserManager {
  private client: Client | null = null
  private transport: StdioClientTransport | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private state: BrowserStatus['state'] = 'stopped'
  private detail = ''
  private currentOrigin: string | null = null
  private currentUrl = ''
  private currentProject: string | null = null
  private refLabels = new Map<string, string>()
  private sessionOrigins = new Map<string, Set<string>>()
  private revokedOrigins = new Map<string, Set<string>>()
  private installerPid: number | null = null
  private generation = 0
  private enabled = false
  private intentionalClose = false

  private packageRoot(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'browser-mcp', 'node_modules')
      : join(app.getAppPath(), 'node_modules')
  }

  private workDir(): string {
    return join(app.getPath('userData'), 'browser-mcp')
  }

  private managedExecutable(): string | null {
    try {
      const require = createRequire(join(app.getAppPath(), 'package.json'))
      const playwright = require(join(this.packageRoot(), 'playwright')) as {
        chromium: { executablePath(): string }
      }
      const executable = playwright.chromium.executablePath()
      return existsSync(executable) ? executable : null
    } catch {
      return null
    }
  }

  private systemExecutable(): string | null {
    const candidates: string[] = []
    if (process.platform === 'win32') {
      const roots = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)']].filter(
        (value): value is string => Boolean(value)
      )
      for (const root of roots) {
        candidates.push(
          join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
        )
      }
    } else if (process.platform === 'darwin') {
      candidates.push(
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
      )
    } else {
      candidates.push(
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/microsoft-edge',
        '/usr/bin/microsoft-edge-stable'
      )
    }
    return candidates.find((candidate) => existsSync(candidate)) ?? null
  }

  private detectBrowser(): { executable: string; source: 'system' | 'managed' } | null {
    const system = this.systemExecutable()
    if (system) {
      return { executable: system, source: 'system' }
    }
    const managed = this.managedExecutable()
    return managed ? { executable: managed, source: 'managed' } : null
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
  }

  status(): BrowserStatus {
    const browser = this.detectBrowser()
    if (this.state === 'uninstalled' || this.state === 'error') {
      return { state: this.state, detail: this.detail || undefined }
    }
    if (!browser) {
      return { state: 'uninstalled', detail: '未检测到 Chrome、Edge 或托管 Chromium。' }
    }
    return {
      state: this.state,
      detail: this.detail || undefined,
      executable: browser.executable,
      source: browser.source
    }
  }

  async install(): Promise<BrowserStatus> {
    if (this.detectBrowser()) {
      return this.status()
    }
    await this.close()
    this.state = 'installing'
    this.detail = '正在下载托管 Chromium，请稍候。'
    const cli = join(this.packageRoot(), 'playwright', 'cli.js')
    const output: string[] = []
    let outputBytes = 0
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, [cli, 'install', 'chromium'], {
          env: nodeEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        })
        this.installerPid = child.pid ?? null
        const append = (chunk: Buffer): void => {
          if (outputBytes >= 16_384) {
            return
          }
          const kept = chunk.subarray(0, 16_384 - outputBytes)
          outputBytes += kept.length
          output.push(kept.toString('utf8'))
        }
        child.stdout.on('data', append)
        child.stderr.on('data', append)
        child.on('error', reject)
        child.on('close', (code) => {
          this.installerPid = null
          if (code === 0) {
            resolve()
          } else {
            reject(new Error(`Chromium 安装失败（退出码 ${code ?? '未知'}）。`))
          }
        })
      })
      this.state = 'stopped'
      this.detail = ''
    } catch (error) {
      this.state = 'error'
      this.detail = truncateBrowserOutput(
        `${error instanceof Error ? error.message : String(error)}\n${output.join('')}`,
        4
      )
    }
    return this.status()
  }

  private async start(target: BrowserUrl, timeoutSec: number): Promise<void> {
    if (this.client) {
      return
    }
    const origin = target.origin
    const browser = this.detectBrowser()
    if (!browser) {
      this.state = 'uninstalled'
      throw new Error('未安装浏览器（Chromium），无法执行网页操作。')
    }
    await mkdir(this.workDir(), { recursive: true })
    this.state = 'starting'
    this.detail = ''
    this.intentionalClose = false
    const args = [
      join(this.packageRoot(), '@playwright', 'mcp', 'cli.js'),
      '--isolated',
      '--headless',
      '--block-service-workers',
      '--no-webmcp',
      '--snapshot-mode',
      'none',
      '--idle-timeout',
      '0',
      '--executable-path',
      browser.executable,
      '--timeout-action',
      String(timeoutSec * 1000),
      '--timeout-navigation',
      String(timeoutSec * 1000),
      '--output-dir',
      this.workDir(),
      '--redact-url-params',
      'access_token,refresh_token,id_token,code,token,key,api_key'
    ]
    if (process.platform !== 'win32' && process.getuid?.() === 0) {
      args.push('--no-sandbox')
    }
    const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '')
    if (isIP(hostname) === 0 && hostname !== 'localhost' && target.addresses[0]) {
      args.push('--host-resolver-rules', `MAP ${hostname} ${target.addresses[0]}`)
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
      env: nodeEnv(),
      cwd: this.workDir(),
      stderr: 'pipe'
    })
    const client = new Client({ name: 'deep9999-browser', version: '0.1.0' })
    this.transport = transport
    this.client = client
    transport.stderr?.on('data', (chunk: Buffer) => {
      debugLog.info(`[Browser MCP] ${chunk.toString('utf8').slice(-1000)}`)
    })
    client.onclose = () => {
      if (!this.intentionalClose && this.client === client) {
        this.state = 'error'
        this.detail = '浏览器后端连接已断开，请重新打开页面。'
        this.currentOrigin = null
        this.currentUrl = ''
        this.refLabels.clear()
      }
    }
    try {
      await client.connect(transport)
      const guard = `async (page) => {
        const allowedOrigin = ${JSON.stringify(origin)};
        await page.route('**/*', async (route) => {
          const request = route.request();
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
            let targetOrigin = '';
            try { targetOrigin = new URL(request.url()).origin; } catch {}
            if (targetOrigin !== allowedOrigin) {
              await route.abort('blockedbyclient');
              return;
            }
          }
          await route.continue();
        });
        page.on('popup', (popup) => { void popup.close().catch(() => {}); });
        page.on('download', (download) => { void download.cancel().catch(() => {}); });
        page.on('filechooser', (chooser) => { void chooser.setFiles([]).catch(() => {}); });
        page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => {}); });
      }`
      await client.callTool(
        { name: 'browser_run_code_unsafe', arguments: { code: guard } },
        undefined,
        { timeout: timeoutSec * 1000 }
      )
      this.currentOrigin = origin
      this.state = 'running'
    } catch (error) {
      this.intentionalClose = true
      await client.close().catch(() => {})
      this.client = null
      this.transport = null
      this.state = 'error'
      throw error
    }
  }

  private async call(
    name: string,
    args: Record<string, unknown>,
    options: BrowserRunOptions
  ): Promise<McpTextResult> {
    if (!this.client) {
      throw new Error('浏览器后端未运行。')
    }
    return (await this.client.callTool(
      { name, arguments: args },
      undefined,
      {
        signal: options.signal,
        timeout: options.settings.timeoutSec * 1000,
        maxTotalTimeout: options.settings.timeoutSec * 1000
      }
    )) as McpTextResult
  }

  private projectKey(projectRoot: string | null): string {
    return projectRoot ?? ''
  }

  private allowedOrigins(options: BrowserRunOptions): Set<string> {
    const key = this.projectKey(options.projectRoot)
    const revoked = this.revokedOrigins.get(key) ?? new Set<string>()
    return new Set(
      [
        ...(options.settings.allowedOriginsByProject[key] ?? []),
        ...(this.sessionOrigins.get(key) ?? [])
      ].filter((origin) => !revoked.has(origin))
    )
  }

  private async requireCurrentPage(options: BrowserRunOptions): Promise<string> {
    const origin = this.currentOrigin
    if (!origin || !this.client) {
      throw new Error('当前没有打开的浏览器页面，请先调用 browser_run（action="open"）。')
    }
    if (!this.allowedOrigins(options).has(origin)) {
      await this.close()
      throw new Error('当前页面的 origin 授权已撤销，请重新打开并审批。')
    }
    return origin
  }

  private async approve(
    request: BrowserApprovalInput,
    options: BrowserRunOptions
  ): Promise<boolean> {
    const decision = await options.requestApproval(request)
    return decision.approved
  }

  private async executeNow(
    action: BrowserAction,
    args: Record<string, unknown>,
    options: BrowserRunOptions,
    generation: number
  ): Promise<BrowserRunResult> {
    if (!this.enabled || !options.settings.enabled) {
      return { success: false, result: '浏览器技能当前已关闭，请在技能设置中开启。' }
    }
    if (options.signal.aborted) {
      return { success: false, result: '任务已停止，浏览器操作未执行。' }
    }
    const projectKey = this.projectKey(options.projectRoot)
    if (this.currentProject !== null && this.currentProject !== projectKey) {
      await this.close(false)
    }
    this.currentProject = projectKey

    if (action === 'close') {
      await this.close(false)
      return { success: true, result: '浏览器页面已关闭。' }
    }

    let target: Awaited<ReturnType<typeof parseBrowserUrl>> | null = null
    if (action === 'open') {
      target = await parseBrowserUrl(args.url)
      const approved = await this.approve(
        {
          kind: 'browser_action',
          action,
          url: target.safe,
          origin: target.origin
        },
        options
      )
      if (!approved) {
        return { success: false, deniedByUser: true, result: '用户未批准打开该页面，浏览器未导航。' }
      }
      if (options.signal.aborted || generation !== this.generation) {
        return { success: false, result: '任务已停止，浏览器未导航。' }
      }
      if (this.currentOrigin !== target.origin) {
        await this.close(false)
        this.revokedOrigins.get(projectKey)?.delete(target.origin)
        await this.start(target, options.settings.timeoutSec)
      }
      const result = await this.call('browser_navigate', { url: target.raw }, options)
      const text = resultText(result)
      if (result.isError || /^### Error/m.test(text)) {
        throw new Error(truncateBrowserOutput(text || '页面打开失败。', 2))
      }
      this.currentUrl = target.safe
      this.refLabels.clear()
      const grants = this.sessionOrigins.get(projectKey) ?? new Set<string>()
      grants.add(target.origin)
      this.sessionOrigins.set(projectKey, grants)
      if (options.projectRoot) {
        try {
          options.saveOrigin(options.projectRoot, target.origin)
        } catch (error) {
          debugLog.info(`[Browser] 保存 origin 授权失败：${String(error)}`)
        }
      }
      return { success: true, result: `已打开：${target.safe}。下一步调用 browser_run（action="snapshot"）读取页面。` }
    }

    const origin = await this.requireCurrentPage(options)
    if (action === 'snapshot') {
      const result = await this.call('browser_snapshot', {}, options)
      const text = resultText(result)
      if (result.isError || /^### Error/m.test(text)) {
        throw new Error(truncateBrowserOutput(text || '读取页面快照失败。', 2))
      }
      const pageUrl = text.match(/^- Page URL:\s*(.+)$/m)?.[1]
      if (pageUrl) {
        this.currentUrl = safeBrowserUrl(pageUrl)
      }
      const snapshot = sanitizeBrowserSnapshot(text, options.settings.maxOutputKB)
      this.refLabels = extractRefLabels(snapshot)
      return { success: true, result: snapshot }
    }

    let mcpName: string
    let mcpArgs: Record<string, unknown>
    let approvalTarget: string | undefined
    let confirmText: string | undefined
    let confirmKey: string | undefined
    if (action === 'click') {
      const ref = args.ref
      if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(ref)) {
        return { success: false, result: 'action="click" 需要最近快照中的有效 ref。' }
      }
      approvalTarget = this.refLabels.get(ref) ?? ref
      mcpName = 'browser_click'
      mcpArgs = { element: approvalTarget, target: ref }
    } else if (action === 'type') {
      const ref = args.ref
      const text = args.text
      if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(ref)) {
        return { success: false, result: 'action="type" 需要最近快照中的有效 ref。' }
      }
      if (typeof text !== 'string' || text.length > 20_000) {
        return { success: false, result: 'action="type" 的 text 必须是不超过 20000 字符的字符串。' }
      }
      approvalTarget = this.refLabels.get(ref) ?? ref
      confirmText = text
      mcpName = 'browser_type'
      mcpArgs = { element: approvalTarget, target: ref, text, submit: false }
    } else {
      const key = args.key
      if (typeof key !== 'string' || !ALLOWED_KEYS.has(key)) {
        return { success: false, result: `action="press" 只允许：${[...ALLOWED_KEYS].join('、')}。` }
      }
      confirmKey = key
      mcpName = 'browser_press_key'
      mcpArgs = { key }
    }

    const approved = await this.approve(
      {
        kind: 'browser_action',
        action,
        url: this.currentUrl || origin,
        origin,
        target: approvalTarget,
        text: confirmText,
        key: confirmKey
      },
      options
    )
    if (!approved) {
      return { success: false, deniedByUser: true, result: '用户未批准该浏览器操作，页面未改变。' }
    }
    if (options.signal.aborted || generation !== this.generation) {
      return { success: false, result: '任务已停止，浏览器操作未执行。' }
    }
    this.refLabels.clear()
    const result = await this.call(mcpName, mcpArgs, options)
    const text = resultText(result)
    if (result.isError || /^### Error/m.test(text)) {
      if (/ERR_BLOCKED_BY_CLIENT|blockedbyclient|Navigation.*interrupted/i.test(text)) {
        return { success: false, result: '已阻断跨 origin 导航或弹窗，当前页面未继续加载。' }
      }
      throw new Error(truncateBrowserOutput(text || '浏览器操作失败。', 2))
    }
    const pageUrl = text.match(/^- Page URL:\s*(.+)$/m)?.[1]
    if (pageUrl) {
      let navigated: URL
      try {
        navigated = new URL(pageUrl)
      } catch {
        return { success: false, result: '已阻断跨 origin 导航或弹窗，当前页面未继续加载。' }
      }
      if (navigated.origin !== origin) {
        this.currentUrl = safeBrowserUrl(pageUrl)
        return { success: false, result: '已阻断跨 origin 导航或弹窗，当前页面未继续加载。' }
      }
      this.currentUrl = safeBrowserUrl(pageUrl)
    }
    return {
      success: true,
      result: `已完成浏览器${action === 'click' ? '点击' : action === 'type' ? '输入' : '按键'}操作。请调用 browser_run（action="snapshot"）确认最新页面。`
    }
  }

  execute(
    action: BrowserAction,
    args: Record<string, unknown>,
    options: BrowserRunOptions
  ): Promise<BrowserRunResult> {
    const generation = this.generation
    const run = this.queue.then(() => {
      if (generation !== this.generation) {
        return { success: false, result: '浏览器会话已关闭，排队操作未执行。' }
      }
      return this.executeNow(action, args, options, generation)
    })
    this.queue = run.catch(() => {})
    return run
  }

  revokeSessionOrigin(projectRoot: string | null, origin: string): void {
    const key = this.projectKey(projectRoot)
    this.sessionOrigins.get(key)?.delete(origin)
    const revoked = this.revokedOrigins.get(key) ?? new Set<string>()
    revoked.add(origin)
    this.revokedOrigins.set(key, revoked)
  }

  async close(invalidate = true): Promise<void> {
    if (invalidate) {
      this.generation += 1
    }
    const client = this.client
    const transport = this.transport
    const pid = transport?.pid
    this.intentionalClose = true
    this.client = null
    this.transport = null
    this.currentOrigin = null
    this.currentUrl = ''
    this.refLabels.clear()
    if (client) {
      await client.close().catch(() => {})
    }
    if (pid && isAlive(pid)) {
      killTree(pid)
    }
    this.state = this.detectBrowser() ? 'stopped' : 'uninstalled'
    this.detail = ''
  }

  shutdown(): void {
    this.generation += 1
    this.intentionalClose = true
    if (this.installerPid) {
      killTree(this.installerPid)
      this.installerPid = null
    }
    const pid = this.transport?.pid
    if (pid) {
      killTree(pid)
    }
    void this.client?.close().catch(() => {})
    this.client = null
    this.transport = null
    this.currentOrigin = null
    this.currentUrl = ''
    this.refLabels.clear()
  }
}

export const browserManager = new BrowserManager()
