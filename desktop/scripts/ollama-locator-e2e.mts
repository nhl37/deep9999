/**
 * 端到端验证：本地 Ollama 能否真的跑通「定位技能」的工具循环。
 *
 * 和 loc-quality-probe 的区别：那个脚本自己发 HTTP，只能测「模型行不行」；
 * 这个脚本走**真实链路** runCodeLocator → runAgentSkill → requestChat → requestOllama，
 * 能测出 provider 的格式转换、num_ctx、收尾轮、工具层兜底到底有没有生效。
 *
 * 跑法（esbuild 打包后 node 执行）：
 *   esbuild scripts/ollama-locator-e2e.mts --bundle --platform=node --format=cjs \
 *     --outfile=$HOME/.cache/deep9999-loc-probe/e2e.cjs \
 *     --alias:@shared=./src/shared --alias:electron=./scripts/electron-stub.cjs
 *   node $HOME/.cache/deep9999-loc-probe/e2e.cjs [项目根] [模型名] [--think] [--only=id,id]
 */
import { runCodeLocator } from '../../../deep9999-core/src/skills/builtin/code-locator'
import { projectService } from '../../../deep9999-core/src/project'
import { createReadTracker } from '../../../deep9999-core/src/read-tracker'
import type { ModelProfile } from '@shared/types'

interface Case {
  id: string
  query: string
  keywords: string[]
  expect: { path: string; note: string }
}

/**
 * 十条用例覆盖不同代码形态：工具通道 / 技能配置 / 裁剪函数 / 默认值 / 费用 / 开关 /
 * 流式解析 / 笔记 / 扫描入口 / 设置归一化。判定口径是「第一处候选的 path 对不对」，
 * 和 loc-quality-probe 的历史基线可以直接对比。
 */
const CASES: Case[] = [
  {
    id: 'ollama-tools',
    query: '把本地 Ollama 的消息和工具定义转成它能吃的格式、并决定上下文窗口大小的地方',
    keywords: ['num_ctx', 'toOllamaMessages'],
    expect: { path: 'deep9999-core/src/provider.ts', note: '工具通道' }
  },
  {
    id: 'locator-manifest',
    query: '定位技能最多允许跑几轮、能用哪些工具，是在哪里定义的',
    keywords: ['maxRounds', 'allowedTools'],
    expect: { path: 'deep9999-core/src/skills/builtin/code-locator.ts', note: '技能配置' }
  },
  {
    id: 'clip-tool-result',
    query: '工具结果太长时把中间行省略掉、只留头尾的那个函数',
    keywords: ['clipToolResult', 'toolResultTokens'],
    expect: { path: 'deep9999-core/src/skills/runner.ts', note: '裁剪函数' }
  },
  {
    id: 'buffer-keep',
    query: '路由判断模型没给出保留条数时，默认保留几条历史消息',
    keywords: ['keepMessages'],
    expect: { path: 'deep9999-core/src/buffer-router.ts', note: '默认值' }
  },
  {
    id: 'cost-calc',
    query: '计算一次模型调用花了多少钱的地方',
    keywords: ['calculateCost', 'pricing'],
    expect: { path: 'deep9999-core/src/cost.ts', note: '费用计算' }
  },
  {
    id: 'ipc-locate-available',
    query: '判断代码定位这个功能有没有被关掉的那段逻辑',
    keywords: ['locateAvailable', 'codeLocating'],
    expect: { path: 'src/main/ipc.ts', note: '功能开关' }
  },
  {
    id: 'consume-ollama',
    query: '解析 Ollama 的流式响应、把思考内容单独拆出来的函数',
    keywords: ['consumeOllama', 'thinking'],
    expect: { path: 'deep9999-core/src/provider.ts', note: '流式解析' }
  },
  {
    id: 'project-notes',
    query: 'AI 回答结束后提炼一句业务结论写进项目信息的地方',
    keywords: ['distillProjectNotes', '项目信息'],
    expect: { path: 'deep9999-core/src/project-notes.ts', note: '项目笔记' }
  },
  {
    id: 'scan-entry',
    query: '快速扫描是哪个函数发起的、扫描完怎么汇总成报告',
    keywords: ['scanContext', 'fallbackReport'],
    expect: { path: 'deep9999-core/src/context-scanner.ts', note: '扫描入口' }
  },
  {
    id: 'settings-normalize',
    query: '把用户配置读进来之后做默认值补齐和校验的地方',
    keywords: ['normalizeSettings', 'mergeSettings'],
    expect: { path: 'src/main/settings.ts', note: '设置归一化' }
  }
]

function arg(name: string, fallback: string): string {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const PROJECT_ROOT =
  process.argv[2] && !process.argv[2].startsWith('--')
    ? process.argv[2]
    : '/home/nhl/ai/java-project'
const MODEL =
  process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'qwen3.5:9b'
const THINK = process.argv.includes('--think')

const profile: ModelProfile = {
  id: 'local-e2e',
  role: 'flash',
  provider: 'ollama',
  name: '本地 e2e',
  model: MODEL,
  apiKey: '',
  baseUrl: 'http://127.0.0.1:11434',
  maxTokens: 2048,
  temperature: 0.2,
  topP: 0.4,
  reasoningEffort: THINK ? 'high' : 'disabled',
  pricing: { inputPricePerMillion: 0, cachedInputPricePerMillion: 0, outputPricePerMillion: 0 }
}

async function main(): Promise<void> {
  projectService.open(PROJECT_ROOT)
  const only = arg('only', '')
  const picked = only
    ? CASES.filter((item) => only.split(',').map((s) => s.trim()).includes(item.id))
    : CASES
  console.log(
    `端到端定位 · 模型=${MODEL} · think=${THINK ? '开' : '关'} · 用例=${picked.length} · 根=${PROJECT_ROOT}`
  )
  let pass = 0
  for (const [index, item] of picked.entries()) {
    const startedAt = Date.now()
    const controller = new AbortController()
    let content = ''
    let calls: Array<{ name: string; arguments: string }> = []
    let rounds = 0
    let error = ''
    try {
      const result = await runCodeLocator(
        { query: item.query, keywords: item.keywords, maxResults: 3, purposes: [] },
        {
          projectRoot: PROJECT_ROOT,
          profile,
          toolExec: {
            runId: `e2e-${startedAt}`,
            projectRoot: PROJECT_ROOT,
            shellEnabled: false,
            shellTimeoutSec: 30,
            shellMaxOutputKB: 64,
            maxFileReadKB: 512
          },
          readTracker: createReadTracker(),
          signal: controller.signal
        }
      )
      content = result.content
      calls = result.tools.map((tool) => ({ name: tool.name, arguments: tool.arguments }))
      rounds = result.modelCalls.length
    } catch (caught) {
      error = String((caught as Error)?.message ?? caught)
    }
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
    const first = content.match(/^\d+\.\s+(\S+?):(\d+)-(\d+)/m)
    const hitPath = first?.[1] ?? ''
    const ok = hitPath === item.expect.path
    if (ok) {
      pass++
    }
    console.log(
      `\n[${index + 1}/${picked.length}] ${item.id} ${ok ? 'HIT ' : 'MISS'} ${elapsed}s · ${
        item.expect.note
      } · 轮数=${rounds} · 工具=${calls.length}`
    )
    if (error) {
      console.log(`  错误：${error}`)
    }
    for (const call of calls) {
      console.log(`  调用 ${call.name} ${call.arguments.slice(0, 160)}`)
    }
    console.log(`  结果：${content.split('\n').slice(0, 4).join(' | ').slice(0, 300)}`)
  }
  console.log(`\n汇总：${pass}/${picked.length} 命中`)
}

void main()
