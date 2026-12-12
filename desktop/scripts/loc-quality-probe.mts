/**
 * 代码定位质量探针（纯模型能力基线）。
 *
 * 它自己发 HTTP、自己复刻 runner 的循环：同一份 system prompt、同一套 toolRegistry
 * 工具定义、同一个 clipToolResult 裁剪、同一个 parseLocatorOutput 解析 —— 只把模型端点换掉。
 * 用途是「同一个模型在不同参数下的能力对照」（num_ctx、是否带额外约束、云端 vs 本地）。
 *
 * 要注意：它**不走**真实的 provider.ts / runner.ts，所以验证不到工具通道、收尾轮、
 * 格式转换这些改动 —— 那些请用 `ollama-locator-e2e.mts`，它走 runCodeLocator 全链路。
 *
 * 跑法：
 *   esbuild scripts/loc-quality-probe.mts --bundle --platform=node --format=cjs \
 *     --outfile=.tmp/loc-probe/probe.cjs --alias:@shared=./src/shared \
 *     --alias:electron=./scripts/electron-stub.cjs
 *   node .tmp/loc-probe/probe.cjs --target ollama --limit 3
 *   DEEPSEEK_API_KEY=xxx node .tmp/loc-probe/probe.cjs --target deepseek
 */
import fs from 'node:fs'
import path, { resolve } from 'node:path'
import {
  INSTRUCTIONS,
  parseLocatorOutput,
  codeLocatorSkill
} from '../../../deep9999-core/src/skills/builtin/code-locator'
import { clipToolResult } from '../../../deep9999-core/src/skills/runner'
import { projectService } from '../../../deep9999-core/src/project'
import { executeReadOnlyTool } from '../../../deep9999-core/src/tools'
import { toolRegistry } from '../../../deep9999-core/src/tools/registry'

interface Case {
  id: string
  query: string
  keywords: string[]
  expect: { path: string; marker: string }
}

/** 评测集：全部是「拿自然语言描述找代码」，没有直接给文件名，正是定位的真实用法。 */
const CASES: Case[] = [
  {
    id: 'ollama-context-tiers',
    query: '本地 Ollama 请求里，上下文窗口开多大是怎么算的',
    keywords: ['num_ctx', 'OLLAMA_CONTEXT_TIERS'],
    expect: { path: 'deep9999-core/src/provider.ts', marker: 'const OLLAMA_CONTEXT_TIERS' }
  },
  {
    id: 'locator-manifest',
    query: '定位技能最多允许跑几轮、能用哪些工具，是在哪里定义的',
    keywords: ['maxRounds', 'allowedTools'],
    expect: { path: 'deep9999-core/src/skills/builtin/code-locator.ts', marker: '只给 3 轮' }
  },
  {
    id: 'clip-tool-result',
    query: '工具结果太长时把中间行省略掉、只留头尾的那个函数',
    keywords: ['clipToolResult', 'toolResultTokens'],
    expect: { path: 'deep9999-core/src/skills/runner.ts', marker: 'export function clipToolResult' }
  },
  {
    id: 'buffer-keep',
    query: '路由判断模型没给出保留条数时，默认保留几条历史消息',
    keywords: ['keepMessages'],
    expect: { path: 'deep9999-core/src/buffer-router.ts', marker: '宁可多带，不要丢上下文' }
  },
  {
    id: 'cost-calc',
    query: '计算一次模型调用花了多少钱的地方',
    keywords: ['calculateCost', 'pricing'],
    expect: { path: 'deep9999-core/src/cost.ts', marker: 'export function calculateCost' }
  },
  {
    id: 'ipc-locate-available',
    query: '判断代码定位这个功能有没有被关掉的那段逻辑',
    keywords: ['locateAvailable', 'codeLocating'],
    expect: { path: 'src/main/ipc.ts', marker: 'const locateAvailable' }
  },
  {
    id: 'consume-ollama',
    query: '解析 Ollama 的流式响应、把思考内容单独拆出来的函数',
    keywords: ['consumeOllama', 'thinking'],
    expect: { path: 'deep9999-core/src/provider.ts', marker: 'async function consumeOllama' }
  },
  {
    id: 'project-notes',
    query: '生成项目笔记、把项目认知提炼成要点的地方',
    keywords: ['distillProjectNotes', '项目笔记'],
    expect: { path: 'deep9999-core/src/project-notes.ts', marker: 'export async function distillProjectNotes' }
  },
  {
    id: 'scan-entry',
    query: '快速扫描并生成扫描报告的入口函数',
    keywords: ['scanContext', '扫描'],
    expect: { path: 'src/main/context-scaner-placeholder.ts', marker: 'export async function scanContext' }
  },
  {
    id: 'settings-normalize',
    query: '读取配置文件之后补齐默认值、对每个字段做校验的地方',
    keywords: ['normalizeSettings'],
    expect: { path: 'src/main/settings.ts', marker: 'export function normalizeSettings' }
  }
]
// 修正第 9 条拼写（避免手误写错路径导致假阴性）
CASES[8].expect.path = 'deep9999-core/src/context-scanner.ts'

// 核心仓已独立到与 deep9999 平级的 deep9999-core；定位要把两个仓都纳入根目录。
const PROJECT_ROOT = process.env.DEEP9999_PROJECT_ROOT ?? resolve(process.cwd(), '../..')
const ALLOWED = new Set([
  'search_files',
  'file_read_structinfo',
  'list_files',
  'get_project_structure',
  'run_shell'
])
const MAX_ROUNDS = codeLocatorSkill.manifest.maxRounds ?? 3
const MAX_TOOL_CALLS = codeLocatorSkill.manifest.maxToolCalls ?? 10
const TOOL_RESULT_TOKENS = codeLocatorSkill.manifest.toolResultTokens ?? 3000

function arg(name: string, fallback: string): string {
  const eq = process.argv.find((item) => item.startsWith(`--${name}=`))
  if (eq) {
    return eq.slice(name.length + 3)
  }
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) {
    return process.argv[index + 1]
  }
  return fallback
}

const TARGET = arg('target', 'ollama')
const LIMIT = Number(arg('limit', String(CASES.length)))
const NUM_CTX = Number(arg('num-ctx', '8192'))
const OLLAMA_URL = arg('url', 'http://127.0.0.1:11434')
const MODEL = arg('model', TARGET === 'ollama' ? 'qwen3.5:9b' : 'deepseek-flash')
/** 追加到 system prompt 末尾的实验性约束，用来验证「失败是能力问题还是提示词问题」。 */
const EXTRA = arg('extra', '')

interface ModelTurn {
  content: string
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>
  promptTokens: number
  completionTokens: number
  elapsedMs: number
  raw: Record<string, unknown>
  doneReason?: string
}

async function callOllama(messages: unknown[], tools: unknown[]): Promise<ModelTurn> {
  const started = Date.now()
  const payload = JSON.stringify({
    model: MODEL,
    messages,
    tools,
    stream: false,
    think: false,
    options: { num_ctx: NUM_CTX, num_predict: 1024, temperature: 0 }
  })
  // 服务被 OOM 杀掉或 systemd 抢端口时会直接 fetch failed，重试两次再判定。
  let res: Response | undefined
  let lastError = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      res = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload
      })
      break
    } catch (error) {
      lastError = String((error as Error)?.message ?? error)
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 3000))
      }
    }
  }
  if (!res) {
    throw new Error(`连接 Ollama 失败（重试 3 次）：${lastError}`)
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
  const body = (await res.json()) as {
    message?: {
      content?: string
      tool_calls?: Array<{
        id?: string
        function?: { name?: string; arguments?: unknown; index?: number }
      }>
    }
    prompt_eval_count?: number
    eval_count?: number
    done_reason?: string
  }
  const rawCalls = body.message?.tool_calls ?? []
  return {
    content: body.message?.content ?? '',
    toolCalls: rawCalls.map((call, index) => ({
      id: call.id ?? `call_${index}`,
      name: call.function?.name ?? '',
      args:
        typeof call.function?.arguments === 'string'
          ? (JSON.parse(call.function.arguments) as Record<string, unknown>)
          : ((call.function?.arguments as Record<string, unknown>) ?? {})
    })),
    doneReason: body.done_reason,
    promptTokens: body.prompt_eval_count ?? 0,
    completionTokens: body.eval_count ?? 0,
    elapsedMs: Date.now() - started,
    raw: rawCalls as unknown as Record<string, unknown>
  }
}

async function callDeepseek(messages: unknown[], tools: unknown[]): Promise<ModelTurn> {
  const key = process.env.DEEPSEEK_API_KEY ?? ''
  if (!key) {
    throw new Error('缺少 DEEPSEEK_API_KEY 环境变量')
  }
  const started = Date.now()
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL,
      messages,
      tools,
      tool_choice: 'auto',
      max_tokens: 1024,
      temperature: 0
    })
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
  const body = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null
        tool_calls?: Array<{
          id?: string
          function?: { name?: string; arguments?: string }
        }>
      }
      finish_reason?: string
    }>
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  const message = body.choices?.[0]?.message
  const rawCalls = message?.tool_calls ?? []
  return {
    content: message?.content ?? '',
    toolCalls: rawCalls.map((call, index) => ({
      id: call.id ?? `call_${index}`,
      name: call.function?.name ?? '',
      args: JSON.parse(call.function?.arguments || '{}') as Record<string, unknown>
    })),
    promptTokens: body.usage?.prompt_tokens ?? 0,
    completionTokens: body.usage?.completion_tokens ?? 0,
    elapsedMs: Date.now() - started,
    raw: {}
  }
}

const call = TARGET === 'ollama' ? callOllama : callDeepseek

interface LocationCheck {
  path: string
  startLine: number
  endLine: number
  symbol?: string
  confidence: string
  pathExists: boolean
  lineValid: boolean
  markerInRange: boolean
  spanLines: number
}

function inspect(locations: ReturnType<typeof parseLocatorOutput>, expectPath: string, marker: string): LocationCheck[] {
  return locations.map((item) => {
    const abs = path.join(PROJECT_ROOT, item.path)
    let text = ''
    try {
      text = fs.readFileSync(abs, 'utf8')
    } catch {
      return {
        ...item,
        pathExists: false,
        lineValid: false,
        markerInRange: false,
        spanLines: 0
      }
    }
    const lines = text.split('\n')
    const lineValid = item.startLine >= 1 && item.endLine <= lines.length && item.startLine <= item.endLine
    const slice = lines.slice(Math.max(0, item.startLine - 1), item.endLine).join('\n')
    const samePath = item.path.endsWith(expectPath) || item.path === expectPath
    return {
      ...item,
      pathExists: true,
      lineValid,
      markerInRange: samePath && lineValid && slice.includes(marker),
      spanLines: item.endLine - item.startLine + 1
    }
  })
}

function grade(checks: LocationCheck[]): string {
  const exact = checks.find((c) => c.markerInRange && c.spanLines <= 120)
  if (exact) {
    return checks[0] === exact ? 'exact-top1' : 'exact-not-top1'
  }
  const loose = checks.find((c) => c.markerInRange)
  if (loose) {
    return 'loose-span'
  }
  if (checks.some((c) => c.pathExists && c.lineValid)) {
    return 'path-only'
  }
  return 'miss'
}

async function runCase(item: Case, index: number, total: number): Promise<Record<string, unknown>> {
  const tools = toolRegistry.toProviderTools([...ALLOWED])
  const messages: unknown[] = [
    { role: 'system', content: EXTRA ? `${INSTRUCTIONS}\n\n${EXTRA}` : INSTRUCTIONS },
    {
      role: 'user',
      content: [
        `要定位的内容：${item.query}`,
        `关键词：${item.keywords.join(', ')}`,
        `检索范围：整个项目`,
        `最多返回 3 处。`
      ].join('\n')
    }
  ]
  const rounds: Array<Record<string, unknown>> = []
  let content = ''
  let toolCallsUsed = 0
  let toolTokens = 0
  let promptTokens = 0
  let completionTokens = 0
  let totalMs = 0

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const turn = await call(messages, tools)
    promptTokens += turn.promptTokens
    completionTokens += turn.completionTokens
    totalMs += turn.elapsedMs
    content = turn.content
    rounds.push({
      round: round + 1,
      elapsedMs: turn.elapsedMs,
      promptTokens: turn.promptTokens,
      completionTokens: turn.completionTokens,
      toolCalls: turn.toolCalls.map((c) => ({ name: c.name, args: c.args })),
      contentChars: turn.content.length,
      doneReason: turn.doneReason,
      contentTail: turn.content.slice(-80)
    })
    if (turn.toolCalls.length === 0) {
      break
    }
    // 复刻 runner：assistant 原样回传 tool_calls，工具结果按 Ollama/OpenAI 各自格式回填。
    if (TARGET === 'ollama') {
      messages.push({
        role: 'assistant',
        content: turn.content,
        tool_calls: turn.toolCalls.map((c, i) => ({
          id: c.id,
          function: { index: i, name: c.name, arguments: c.args }
        }))
      })
    } else {
      messages.push({
        role: 'assistant',
        content: turn.content || null,
        tool_calls: turn.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.args) }
        }))
      })
    }
    for (const c of turn.toolCalls) {
      let result = ''
      if (toolCallsUsed >= MAX_TOOL_CALLS) {
        result = '已达到技能的工具调用上限，未执行。'
      } else if (!ALLOWED.has(c.name)) {
        result = `技能 code-locator 未授权工具 ${c.name}，未执行。这个技能只回坐标、不读正文。`
      } else {
        toolCallsUsed++
        try {
          const outcome = executeReadOnlyTool(c.name, JSON.stringify(c.args), PROJECT_ROOT, 1024)
          result = outcome?.result ?? ''
        } catch (error) {
          result = `工具执行失败：${String((error as Error)?.message ?? error)}`
        }
      }
      const budget = Math.max(1200, TOOL_RESULT_TOKENS - toolTokens)
      const clipped = clipToolResult(result, budget)
      toolTokens += Math.ceil(clipped.length / 3)
      // 记录工具返回，否则无法判断「是工具没命中」还是「模型看漏了」。
      const lastRound = rounds[rounds.length - 1] as { toolResults?: unknown[] }
      lastRound.toolResults ??= []
      lastRound.toolResults.push({
        name: c.name,
        rawChars: result.length,
        preview: clipped.slice(0, 240)
      })
      if (TARGET === 'ollama') {
        messages.push({ role: 'tool', tool_name: c.name, content: clipped })
      } else {
        messages.push({ role: 'tool', tool_call_id: c.id, content: clipped })
      }
    }
  }

  const locations = parseLocatorOutput(content, 3)
  const checks = inspect(locations, item.expect.path, item.expect.marker)
  const verdict = grade(checks)
  const line = `[${index + 1}/${total}] ${item.id.padEnd(20)} ${verdict.padEnd(14)} ` +
    `${(totalMs / 1000).toFixed(1)}s  ${locations.length} 条`
  console.log(line)
  for (const c of checks) {
    console.log(
      `        ${c.path}:${c.startLine}-${c.endLine} ` +
        `path=${c.pathExists ? 'ok' : 'X'} line=${c.lineValid ? 'ok' : 'X'} ` +
        `marker=${c.markerInRange ? 'HIT' : '-'} span=${c.spanLines}`
    )
  }

  return {
    id: item.id,
    query: item.query,
    expect: item.expect,
    verdict,
    locations: checks,
    rounds,
    toolCallsUsed,
    promptTokens,
    completionTokens,
    totalMs,
    rawContent: content.slice(0, 2000)
  }
}

async function main(): Promise<void> {
  // executeReadOnlyTool 的 root 必须先在 projectService 里注册，否则每个工具都返回「项目未打开」。
  projectService.open(PROJECT_ROOT)
  console.log(`目标=${TARGET} 模型=${MODEL} num_ctx=${NUM_CTX} 用例=${LIMIT} 根目录=${PROJECT_ROOT}`)
  const results: Array<Record<string, unknown>> = []
  const ONLY = arg('only', '')
  const picked = ONLY
    ? CASES.filter((item) => ONLY.split(',').map((s) => s.trim()).includes(item.id))
    : CASES.slice(0, LIMIT)
  for (const [index, item] of picked.entries()) {
    try {
      results.push(await runCase(item, index, picked.length))
    } catch (error) {
      console.log(`[${index + 1}/${picked.length}] ${item.id} 失败：${String((error as Error)?.message ?? error)}`)
      results.push({ id: item.id, verdict: 'error', error: String((error as Error)?.message ?? error) })
    }
  }
  const tally: Record<string, number> = {}
  for (const r of results) {
    const v = String(r.verdict)
    tally[v] = (tally[v] ?? 0) + 1
  }
  console.log(`\n汇总(${TARGET}): ${JSON.stringify(tally)}`)
  const avgMs =
    results.filter((r) => typeof r.totalMs === 'number').reduce((s, r) => s + Number(r.totalMs), 0) /
    Math.max(1, results.filter((r) => typeof r.totalMs === 'number').length)
  console.log(`平均耗时: ${(avgMs / 1000).toFixed(1)}s`)
  // 必须写在项目目录之外：search_files 会扫到项目内的 json，被自己上一轮的输出污染。
  const out = path.join(
    process.env.HOME ?? '/tmp',
    '.cache/deep9999-loc-probe',
    `result-${TARGET}-${NUM_CTX}${EXTRA ? '-extra' : ''}.json`
  )
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify({ target: TARGET, model: MODEL, numCtx: NUM_CTX, tally, avgMs, results }, null, 2))
  console.log(`结果写入 ${out}`)
}

void main()
