/**
 * 离线跑一次页面自查，用来验证 page-check 链路（不经界面、不花 token）。
 *
 * 用法：
 *   cd desktop && npx esbuild scripts/page-check-probe.ts --bundle --platform=node --format=cjs \
 *     --external:electron --outfile=.tmp/page-check-probe.cjs \
 *     --alias:@core=../deep9999-core/src --alias:@shared=../packages/shared \
 *   && node .tmp/page-check-probe.cjs <项目根> [expect1,expect2]
 *
 * 注意：必须在核心里先 configureRuntime，否则产物目录取不到（只影响落盘，不影响判定）。
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runPageCheck } from '@core/page-check'
import { configureRuntime } from '@core/store'
import { buildTestPlan } from '@core/test-plan/select'
import { loadTestProfileView } from '@core/test-plan/view'
import { executeTestRun, formatTestRunResult } from '@core/test-plan/execute'

const root = process.argv[2]
if (!root) {
  console.log('用法：node page-check-probe.cjs <项目根> [selector,selector]')
  process.exit(1)
}
const expect = (process.argv[3] ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)

// 注意：不要把 userData 放 /tmp —— 这台机器上是 10MB tmpfs，写产物会 ENOSPC
const userDataDir = join(homedir(), '.cache', 'deep9999-probe', `run-${process.pid}`)
mkdirSync(userDataDir, { recursive: true })
configureRuntime({ userDataDir, appPath: process.cwd() })

async function main(): Promise<void> {
  const controller = new AbortController()
  const started = Date.now()

  // PLAN=1：模拟「改了界面文件」，看计划里是否自动带上页面自查并真的跑起来
  if (process.env['PLAN'] === '1') {
    const view = loadTestProfileView(root)
    const steps = buildTestPlan(
      view.profile,
      view.plan,
      ['desktop/src/renderer/src/App.tsx'],
      root
    )
    console.log(steps.map((step) => `${step.id} [${step.status}] ${step.reason}`).join('\n'))
    const pageSteps = steps.filter((step) => step.runner === 'page')
    // 让计划里的 page 步骤也尊重 SKIP_BUILD，便于隔离变量
    if (process.env['SKIP_BUILD'] === '1') {
      console.log('[probe] 注意：计划路径暂不支持 skipBuild，本次仍会构建')
    }
    const summary = await executeTestRun(
      { root, steps: pageSteps, allSteps: steps, plan: view.plan, hasPlanFile: view.hasPlanFile, stale: view.stale },
      { signal: controller.signal }
    )
    console.log(formatTestRunResult(summary, { root, steps: pageSteps, allSteps: steps, plan: view.plan, hasPlanFile: view.hasPlanFile, stale: view.stale }))
    process.exit(0)
  }

  // WINDOW=fullscreen|maximized：验证窗口结果断言（可见启动 + 主进程结果桥）
  const windowMode = process.env['WINDOW']
  const expectWindow =
    windowMode === 'fullscreen'
      ? { fullscreen: true }
      : windowMode === 'maximized'
        ? { maximized: true }
        : undefined
  const result = await runPageCheck({
    root,
    expect,
    expectWindow,
    signal: controller.signal,
    skipBuild: process.env['SKIP_BUILD'] === '1'
  })
  console.log(result.content)
  console.log(`\n[probe] ok=${result.ok} elapsed=${Date.now() - started}ms artifact=${result.artifactDir ?? '—'}`)
  process.exit(result.ok ? 0 : 2)
}

void main()
