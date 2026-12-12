/**
 * 操作回放：把用户的鼠标/键盘动作录成脚本，AI 改完代码后在本机原样点一遍。
 *
 * 分工刻意划死：
 * - 录制与注入（系统级输入）交给 resources/click-replay/xreplay.py。Electron 主进程
 *   没有这类能力，Node 侧要上 node-gyp 原生模块、还要跟着 Electron ABI 重编，不划算。
 * - 脚本的存放、命名、启动命令、结果汇总留在这里，因为要认项目根和用户数据目录。
 *
 * 只支持 Linux 的 X11 / XWayland：Wayland 原生窗口既录不到事件也接不到注入。
 * probe() 把这条限制如实报给界面，不假装可用。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appPath, resourcesPath, userDataPath } from '@core/store'
import type {
  ClickProbeResult,
  ClickRecordState,
  ClickReplayResult,
  ClickReplayStep,
  ClickScript,
  ClickScriptInfo
} from '@shared/types'

/** 脚本目录（相对项目根）：与 .aitest/doc 并列，跟项目一起进版本库，换机器还能重放。 */
export const CLICK_DIR = '.aitest/clicks'
const LOG_DIR = '.aitest/clicks/logs'

export function clickScriptDir(projectRoot: string): string {
  return join(projectRoot, CLICK_DIR)
}

function enginePath(): string {
  const packaged = resourcesPath()
  if (packaged) {
    const candidate = join(packaged, 'click-replay', 'xreplay.py')
    if (existsSync(candidate)) {
      return candidate
    }
  }
  // 开发态：appPath() 是 desktop/，引擎在 desktop/resources 下
  return join(appPath(), 'resources', 'click-replay', 'xreplay.py')
}

function pythonBin(): string {
  return process.env.DEEP9999_PYTHON?.trim() || 'python3'
}

/** 校验脚本路径：必须在 .aitest/clicks 下、必须是 .json，防止路径穿越。 */
export function isClickScriptPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/')
  return normalized.startsWith(`${CLICK_DIR}/`) && normalized.endsWith('.json') && !normalized.includes('..')
}

function parseLines(buffer: string, chunk: string, onEvent: (event: Record<string, unknown>) => void): string {
  let rest = buffer + chunk
  let index = rest.indexOf('\n')
  while (index >= 0) {
    const line = rest.slice(0, index).trim()
    rest = rest.slice(index + 1)
    if (line.startsWith('{')) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>
        if (typeof parsed.ev === 'string') {
          onEvent(parsed)
        }
      } catch {
        // 半行/噪声，忽略
      }
    }
    index = rest.indexOf('\n')
  }
  return rest
}

// ── 环境探测 ───────────────────────────────────────────────────────────
export async function probeEngine(): Promise<ClickProbeResult> {
  const engine = enginePath()
  if (!existsSync(engine)) {
    return { available: false, message: '缺少回放引擎文件（xreplay.py）' }
  }
  return new Promise<ClickProbeResult>((resolve) => {
    const child = spawn(pythonBin(), [engine, 'probe'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8')
    })
    child.on('error', () => resolve({ available: false, message: `找不到 ${pythonBin()}` }))
    child.on('close', () => {
      const line = out.split('\n').find((item) => item.trim().startsWith('{'))
      if (!line) {
        resolve({ available: false, message: err.trim().split('\n')[0] || '回放引擎未返回探测结果' })
        return
      }
      try {
        const parsed = JSON.parse(line) as ClickProbeResult & { ev?: string }
        delete parsed.ev
        resolve(parsed)
      } catch {
        resolve({ available: false, message: '回放引擎探测结果无法解析' })
      }
    })
  })
}

// ── 脚本读写 ───────────────────────────────────────────────────────────
function readScriptFile(projectRoot: string, relativePath: string): ClickScript | null {
  if (!isClickScriptPath(relativePath)) {
    return null
  }
  const full = join(projectRoot, relativePath)
  if (!existsSync(full)) {
    return null
  }
  try {
    const parsed = JSON.parse(readFileSync(full, 'utf8')) as ClickScript
    return Array.isArray(parsed.steps) ? parsed : null
  } catch {
    return null
  }
}

export function readClickScript(projectRoot: string | null, relativePath: string): ClickScript | null {
  if (!projectRoot) {
    return null
  }
  return readScriptFile(projectRoot, relativePath)
}

export function listClickScripts(projectRoot: string | null): ClickScriptInfo[] {
  if (!projectRoot) {
    return []
  }
  const dir = clickScriptDir(projectRoot)
  if (!existsSync(dir)) {
    return []
  }
  const items: ClickScriptInfo[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) {
      continue
    }
    const relative = `${CLICK_DIR}/${name}`
    const script = readScriptFile(projectRoot, relative)
    if (!script) {
      continue
    }
    const full = join(projectRoot, relative)
    let createdAt = script.createdAt ?? ''
    if (!createdAt) {
      try {
        createdAt = new Date(statSync(full).mtimeMs).toISOString()
      } catch {
        createdAt = ''
      }
    }
    items.push({
      path: relative,
      title: script.title?.trim() || name.replace(/\.json$/, ''),
      steps: script.steps.length,
      createdAt,
      launch: script.launch?.command
    })
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return items
}

export function removeClickScript(projectRoot: string | null, relativePath: string): void {
  if (!projectRoot || !isClickScriptPath(relativePath)) {
    return
  }
  const full = join(projectRoot, relativePath)
  if (existsSync(full)) {
    unlinkSync(full)
  }
}

/** 把回放前的启动命令写回脚本；命令为空表示只回放、不动程序。 */
export function setClickScriptLaunch(
  projectRoot: string | null,
  relativePath: string,
  command: string,
  waitMs: number
): ClickScriptInfo | null {
  if (!projectRoot) {
    return null
  }
  const script = readScriptFile(projectRoot, relativePath)
  if (!script) {
    return null
  }
  const trimmed = command.trim()
  if (trimmed) {
    script.launch = { command: trimmed, waitMs: Math.max(0, Math.min(waitMs, 120_000)) }
  } else {
    delete script.launch
  }
  writeFileSync(join(projectRoot, relativePath), JSON.stringify(script, null, 2), 'utf8')
  return listClickScripts(projectRoot).find((item) => item.path === relativePath) ?? null
}

// ── 录制 ───────────────────────────────────────────────────────────────
interface RecordSession {
  root: string
  child: ChildProcess
  tempPath: string
  steps: number
  typing: string
  startedAt: number
  /** 落盘只做一次：Esc 结束与点停止都会走到同一个 close，重复落盘会产生两份脚本。 */
  finalizePromise?: Promise<ClickScriptInfo | null>
}

let session: RecordSession | null = null

export function recordSessionActive(): boolean {
  return session !== null
}

/** 录制中的临时文件放用户数据目录，避免录制中途崩溃在项目里留半成品。 */
function tempScriptPath(): string {
  const dir = userDataPath('tmp')
  mkdirSync(dir, { recursive: true })
  return join(dir, `click-record-${Date.now()}.json`)
}

export async function startRecord(
  projectRoot: string | null,
  onState: (state: ClickRecordState) => void
): Promise<ClickProbeResult> {
  if (!projectRoot) {
    return { available: false, message: '请先打开项目再录制' }
  }
  if (session) {
    return { available: true, message: '已在录制中' }
  }
  const probe = await probeEngine()
  if (!probe.available) {
    return probe
  }
  const engine = enginePath()
  const tempPath = tempScriptPath()
  const child = spawn(pythonBin(), [engine, 'record', '--out', tempPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, LANG: 'C', LC_ALL: 'C' }
  })
  const current: RecordSession = {
    root: projectRoot,
    child,
    tempPath,
    steps: 0,
    typing: '',
    startedAt: Date.now()
  }
  session = current
  let buffer = ''
  let stderrTail = ''
  const push = (): void => {
    onState({
      active: true,
      projectRoot,
      steps: current.steps,
      typing: current.typing || undefined,
      startedAt: current.startedAt
    })
  }
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer = parseLines(buffer, chunk.toString('utf8'), (event) => {
      if (event.ev === 'step') {
        current.steps = Number(event.index ?? current.steps + 1)
        current.typing = ''
        push()
      } else if (event.ev === 'typing') {
        current.typing = String(event.text ?? '')
        push()
      } else if (event.ev === 'ready') {
        push()
      } else if (event.ev === 'error') {
        current.typing = ''
        onState({ active: true, projectRoot, steps: 0, message: String(event.message ?? '') })
      }
    })
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-400)
  })
  child.on('error', () => {
    session = null
    onState({ active: false, projectRoot: null, steps: 0, message: `无法启动录制引擎：${pythonBin()}` })
  })
  child.on('close', () => {
    const natural = session === current
    if (natural) {
      session = null
    }
    void (async () => {
      // 用户按 Esc 时引擎会自己退出，这时也要把临时结果落盘，别等用户再点一次停止。
      const saved = natural ? await finalizeOnce(current) : null
      onState({
        active: false,
        projectRoot: null,
        steps: current.steps,
        saved,
        message: stderrTail.trim() || undefined
      })
    })()
  })
  push()
  return { available: true, message: '录制中，按 Esc 或点停止结束' }
}

/** 把录制临时文件搬到项目里，只执行一次（Esc 结束与点停止共用）。 */
function finalizeOnce(current: RecordSession): Promise<ClickScriptInfo | null> {
  if (!current.finalizePromise) {
    current.finalizePromise = finalizeRecord(current)
  }
  return current.finalizePromise
}

async function finalizeRecord(current: RecordSession): Promise<ClickScriptInfo | null> {
  if (!existsSync(current.tempPath)) {
    return null
  }
  let script: ClickScript | null = null
  try {
    script = JSON.parse(readFileSync(current.tempPath, 'utf8')) as ClickScript
  } catch {
    script = null
  } finally {
    try {
      unlinkSync(current.tempPath)
    } catch {
      // ignore
    }
  }
  if (!script || !script.steps?.length) {
    return null
  }
  const dir = clickScriptDir(current.root)
  mkdirSync(dir, { recursive: true })
  const stamp = new Date()
  const name = `操作-${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}-${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`
  let fileName = `${name}.json`
  let suffix = 2
  while (existsSync(join(dir, fileName))) {
    fileName = `${name}-${suffix}.json`
    suffix += 1
  }
  const relative = `${CLICK_DIR}/${fileName}`
  script.title = script.title?.trim() || fileName.replace(/\.json$/, '')
  writeFileSync(join(dir, fileName), JSON.stringify(script, null, 2), 'utf8')
  return listClickScripts(current.root).find((item) => item.path === relative) ?? null
}

/** 结束录制并把结果落到 .aitest/clicks/。步骤为 0 时丢弃，不产出空脚本。 */
export async function stopRecord(): Promise<ClickScriptInfo | null> {
  const current = session
  if (!current) {
    // 用户按了 Esc 时引擎已经退出，close 事件里已经落过盘，这里没有可返回的东西。
    return null
  }
  try {
    current.child.stdin?.write('stop\n')
  } catch {
    // 引擎可能已经自己退出（Esc），忽略
  }
  await new Promise<void>((resolve) => {
    if (current.child.exitCode !== null) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      try {
        current.child.kill('SIGKILL')
      } catch {
        // ignore
      }
      resolve()
    }, 5000)
    current.child.on('close', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  session = null
  return finalizeOnce(current)
}

export function cancelRecord(): void {
  if (!session) {
    return
  }
  try {
    session.child.kill('SIGKILL')
  } catch {
    // ignore
  }
  session = null
}

// ── 回放 ───────────────────────────────────────────────────────────────
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 跑回放前的启动命令：拿项目根当 cwd，输出进日志文件，不阻塞回放。 */
async function runLaunch(
  projectRoot: string,
  launch: { command: string; waitMs: number },
  logPath: string
): Promise<{ ok: boolean; output: string }> {
  const command = launch.command.trim()
  if (!command) {
    return { ok: true, output: '' }
  }
  let ok = true
  try {
    const child = spawn('bash', ['-lc', command], {
      cwd: projectRoot,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const chunks: string[] = []
    const collect = (chunk: Buffer): void => {
      chunks.push(chunk.toString('utf8'))
      if (chunks.join('').length > 4000) {
        chunks.splice(0, chunks.length - 1)
      }
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.on('error', () => {
      ok = false
    })
    // 不 unref：要在 waitMs 内收输出；命令自己若常驻，由 detach 保证它不挡我们退出。
    await sleep(Math.max(0, Math.min(launch.waitMs || 0, 120_000)))
    const output = chunks.join('').trim()
    try {
      writeFileSync(logPath, output, 'utf8')
    } catch {
      // ignore
    }
    return { ok, output: output.slice(-1500) }
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) }
  }
}

function formatReplayReport(result: ClickReplayResult): string {
  const head = `【操作回放 · ${result.executed}/${result.steps} 步 · ${result.failed === 0 ? '无失败步' : `${result.failed} 步失败`} · ${(result.elapsedMs / 1000).toFixed(1)}s】`
  const lines = [head, `脚本：${result.script}`]
  if (result.launch) {
    lines.push(`启动命令：${result.launch.command}（${result.launch.ok ? '已执行' : '执行异常'}）`)
  }
  const failed = result.stepLog.filter((step) => !step.ok || step.note)
  if (failed.length) {
    lines.push('异常步骤：')
    for (const step of failed.slice(0, 8)) {
      lines.push(`- 第 ${step.index} 步 ${step.kind}：${step.note || '失败'}`)
    }
  }
  lines.push('（回放只记录步骤是否送达，界面效果是否正常要看用户自己的屏幕；不要声称验证过界面结果。）')
  return lines.join('\n')
}

export async function replayClicks(
  projectRoot: string | null,
  relativePath: string,
  onStep?: (step: ClickReplayStep) => void
): Promise<ClickReplayResult> {
  const startedAt = Date.now()
  const empty = (message: string): ClickReplayResult => ({
    ok: false,
    script: relativePath,
    steps: 0,
    executed: 0,
    failed: 0,
    elapsedMs: Date.now() - startedAt,
    stepLog: [],
    message
  })
  if (!projectRoot) {
    return empty('未打开项目，无法回放')
  }
  if (!isClickScriptPath(relativePath)) {
    return empty('脚本路径不合法：必须是 .aitest/clicks 下的 .json')
  }
  const script = readScriptFile(projectRoot, relativePath)
  if (!script) {
    return empty(`找不到脚本 ${relativePath}，请先录制`)
  }
  const probe = await probeEngine()
  if (!probe.available) {
    return empty(probe.message || '回放引擎不可用')
  }
  const logDir = join(projectRoot, LOG_DIR)
  mkdirSync(logDir, { recursive: true })

  let launch: ClickReplayResult['launch']
  if (script.launch?.command?.trim()) {
    const launched = await runLaunch(projectRoot, script.launch, join(logDir, 'last-launch.log'))
    launch = { command: script.launch.command, ok: launched.ok, output: launched.output }
  }

  const fullPath = join(projectRoot, relativePath)
  const stepLog: ClickReplayStep[] = []
  const result = await new Promise<ClickReplayResult>((resolve) => {
    const child = spawn(pythonBin(), [enginePath(), 'replay', '--script', fullPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, LANG: 'C', LC_ALL: 'C' }
    })
    let buffer = ''
    let aborted = false
    let done = false
    let stderrTail = ''
    const finish = (payload: Record<string, unknown> | null): void => {
      if (done) {
        return
      }
      done = true
      const steps = Number(payload?.steps ?? script.steps.length)
      const executed = Number(payload?.executed ?? stepLog.length)
      const failed = Number(payload?.failed ?? stepLog.filter((step) => !step.ok).length)
      const base: ClickReplayResult = {
        ok: !aborted && failed === 0 && executed === steps,
        script: relativePath,
        steps,
        executed,
        failed,
        elapsedMs: Date.now() - startedAt,
        stepLog,
        message: ''
      }
      base.message = aborted
        ? `回放被 Esc 中止：执行到第 ${executed} 步`
        : formatReplayReport({ ...base, launch })
      resolve({ ...base, launch })
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer = parseLines(buffer, chunk.toString('utf8'), (event) => {
        if (event.ev === 'step') {
          const step: ClickReplayStep = {
            index: Number(event.index ?? 0),
            kind: String(event.kind ?? ''),
            ok: event.ok !== false,
            ms: Number(event.ms ?? 0),
            note: event.note ? String(event.note) : undefined
          }
          stepLog.push(step)
          onStep?.(step)
        } else if (event.ev === 'aborted') {
          aborted = true
        } else if (event.ev === 'done') {
          finish(event)
        } else if (event.ev === 'error') {
          finish(null)
        }
      })
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-400)
    })
    child.on('error', () => {
      finish(null)
    })
    child.on('close', () => {
      finish(null)
    })
    // 步数 × 最长间隔 × 2 的宽限期；脚本再长也不至于无限等下去。
    const timeoutMs = Math.min(10 * 60 * 1000, script.steps.length * 8000 + 15_000)
    setTimeout(() => {
      if (!done) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
        finish(null)
      }
    }, timeoutMs)
  })
  if (!result.message && (result.failed > 0 || result.executed < result.steps)) {
    result.message = `【操作回放 · 异常】脚本 ${relativePath} 执行中断，请检查引擎日志`
  }
  return result
}

export { formatReplayReport }
