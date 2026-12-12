import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, FlaskConical, Play, RefreshCw, Save } from 'lucide-react'
import type {
  ManualGuide,
  TestCommandSet,
  TestPlanStep,
  TestProfileView,
  TestRunStepResult,
  TestRunSummary,
  TestTemplate
} from '@shared/types'
import { tr, tfr } from '@shared/i18n'

const TEMPLATE_LABELS: Record<TestTemplate, string> = {
  electron: 'Electron 应用',
  'node-service': 'Node 服务',
  'web-frontend': 'Web 前端',
  'java-service': 'Java 服务',
  python: 'Python 项目',
  go: 'Go 项目',
  android: 'Android 应用',
  ios: 'iOS 应用',
  harmony: 'HarmonyOS 应用',
  library: '代码库',
  unknown: '未识别'
}

const COMMAND_FIELDS: Array<{ key: keyof TestCommandSet; label: string; hint: string }> = [
  { key: 'typecheck', label: '类型检查', hint: '例：npm run typecheck' },
  { key: 'build', label: '构建', hint: '例：npm run build' },
  { key: 'unit', label: '单元测试', hint: '例：npm test 或 mvn -q test' },
  { key: 'e2e', label: '端到端', hint: '例：npm run e2e（Playwright）' }
]

function StatusBadge({ status }: { status: TestPlanStep['status'] }): React.JSX.Element {
  const text = status === 'ready' ? tr('可运行') : status === 'manual' ? tr('需配置') : tr('已停用')
  return <span className={`test-plan-badge ${status}`}>{text}</span>
}

/** 项目内测试计划：检测 → 选步骤 → 确认后执行；检测与选择不调用模型。 */
export default function TestPlanSection({ projectRoot }: { projectRoot: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<TestProfileView | null>(null)
  const [steps, setSteps] = useState<TestPlanStep[]>([])
  const [commands, setCommands] = useState<TestCommandSet>({})
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<Record<string, TestRunStepResult>>({})
  const [guides, setGuides] = useState<Record<string, ManualGuide>>({})
  const [summary, setSummary] = useState<TestRunSummary | null>(null)
  const [runningStep, setRunningStep] = useState('')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

  const load = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const [nextView, plan, nextGuides] = await Promise.all([
        window.api.tests.view(projectRoot),
        window.api.tests.plan(projectRoot),
        window.api.tests.guides(projectRoot)
      ])
      setView(nextView)
      setCommands(nextView.plan.commands)
      setSteps(plan.steps)
      setSelected(new Set(plan.steps.filter((step) => step.status === 'ready').map((step) => step.id)))
      setResults({})
      setGuides(nextGuides)
      setSummary(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRoot])

  useEffect(() => {
    const off = window.api.tests.onEvent((event) => {
      if (event.root !== projectRoot) {
        return
      }
      if (event.phase === 'step-start') {
        setRunningStep(event.stepId)
        setGuides((prev) => {
          if (!(event.stepId in prev)) {
            return prev
          }
          const next = { ...prev }
          delete next[event.stepId]
          return next
        })
      } else if (event.phase === 'step-done') {
        setResults((prev) => ({ ...prev, [event.stepId]: event.result }))
      } else if (event.phase === 'manual-guide') {
        setGuides((prev) => ({ ...prev, [event.stepId]: event.guide }))
      } else if (event.phase === 'done') {
        setSummary(event.summary)
        setRunningStep('')
      }
    })
    return off
  }, [projectRoot])

  const savePlan = async (): Promise<void> => {
    if (!view) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const plan = {
        ...view.plan,
        commands,
        manifestHash: view.profile.manifestHash,
        generatedAt: new Date().toISOString()
      }
      const saved = await window.api.tests.savePlan(projectRoot, plan)
      setView(saved)
      setCommands(saved.plan.commands)
      const planned = await window.api.tests.plan(projectRoot)
      setSteps(planned.steps)
      setSelected(new Set(planned.steps.filter((step) => step.status === 'ready').map((step) => step.id)))
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    } finally {
      setSaving(false)
    }
  }

  const runSelected = async (): Promise<void> => {
    const ids = steps
      .filter((step) => step.status === 'ready' && selected.has(step.id))
      .map((step) => step.id)
    if (ids.length === 0) {
      return
    }
    setRunning(true)
    setError('')
    setResults({})
    setGuides({})
    setSummary(null)
    try {
      const result = await window.api.tests.run(projectRoot, ids)
      if (result) {
        setSummary(result)
      }
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : String(runError))
    } finally {
      setRunning(false)
      setRunningStep('')
    }
  }

  const toggleStep = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const readyCount = steps.filter((step) => step.status === 'ready').length
  const selectedCount = steps.filter((step) => step.status === 'ready' && selected.has(step.id)).length
  const passedCount = summary?.results.filter((item) => item.status === 'passed').length ?? 0

  return (
    <div className="test-plan-section">
      <button className="test-plan-head" onClick={() => setOpen((prev) => !prev)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <FlaskConical size={15} />
        <strong>{tr('测试计划')}</strong>
        <span className="test-plan-summary">
          {view
            ? `${tr(TEMPLATE_LABELS[view.profile.template])} · ${readyCount}/${steps.length} ${tr('可运行')}`
            : tr('检测中…')}
          {view?.hasPlanFile ? ` · ${tr('已保存配置')}` : ''}
        </span>
      </button>

      {open ? (
        <div className="test-plan-body">
          {error ? <div className="project-info-error">{error}</div> : null}

          {view ? (
            <>
              <div className="test-plan-meta">
                <span className="test-plan-tag">{tr(TEMPLATE_LABELS[view.profile.template])}</span>
                {view.profile.languages.map((lang) => (
                  <span className="test-plan-tag" key={lang}>
                    {lang}
                  </span>
                ))}
                {view.profile.packageManager ? (
                  <span className="test-plan-tag">{view.profile.packageManager}</span>
                ) : null}
                <span className="muted small" title={view.planPath}>
                  {view.hasPlanFile ? view.planPath : tr('尚未生成 .aitest/plan.json，当前为检测建议值')}
                </span>
              </div>
              {view.stale ? (
                <div className="test-plan-stale">
                  {tr('项目清单已变化，命令可能过时；确认无误后保存配置即可清除此提示。')}
                </div>
              ) : null}

              <div className="test-plan-commands">
                {COMMAND_FIELDS.map((field) => (
                  <label className="test-plan-command" key={field.key}>
                    <span>{tr(field.label)}</span>
                    <input
                      value={commands[field.key] ?? ''}
                      placeholder={tr(field.hint)}
                      spellCheck={false}
                      onChange={(event) =>
                        setCommands((prev) => ({
                          ...prev,
                          [field.key]: event.target.value.trim() || undefined
                        }))
                      }
                    />
                  </label>
                ))}
              </div>

              <div className="test-plan-actions">
                <button className="btn" disabled={busy || running} onClick={() => void load()}>
                  <RefreshCw size={13} />
                  {tr('重新检测')}
                </button>
                <button className="btn" disabled={saving || running} onClick={() => void savePlan()}>
                  <Save size={13} />
                  {saving ? tr('保存中…') : tr('保存配置')}
                </button>
                <button
                  className="btn primary"
                  disabled={running || selectedCount === 0}
                  onClick={() => void runSelected()}
                  title={tr('只运行勾选的可运行步骤，执行前会弹出命令确认')}
                >
                  <Play size={13} />
                  {running ? tr('运行中…') : tfr(`运行选中（${selectedCount}）`)}
                </button>
              </div>

              <div className="test-plan-steps">
                {steps.map((step) => {
                  const result = results[step.id]
                  const guide = guides[step.id]
                  return (
                    <div className={`test-plan-step ${step.status}`} key={step.id}>
                      <div className="test-plan-step-main">
                        <input
                          type="checkbox"
                          checked={step.status === 'ready' && selected.has(step.id)}
                          disabled={step.status !== 'ready' || running}
                          onChange={() => toggleStep(step.id)}
                        />
                        <div className="test-plan-step-title">
                          <strong>{step.title}</strong>
                          <span className={`test-plan-badge cost ${step.cost}`}>
                            {step.cost === 'zero' ? tr('零成本') : step.cost === 'service' ? tr('需服务') : tr('调模型')}
                          </span>
                          <StatusBadge status={step.status} />
                          {runningStep === step.id ? (
                            <span className="test-plan-badge running">{tr('执行中')}</span>
                          ) : null}
                          {result ? (
                            <span className={`test-plan-badge ${result.status}`}>
                              {result.status === 'passed'
                                ? tr('通过')
                                : result.status === 'failed'
                                  ? tr('失败')
                                  : tr('跳过')}
                            </span>
                          ) : null}
                          {guide ? <span className="test-plan-badge guide">{tr('需手动处理')}</span> : null}
                        </div>
                        <p className="test-plan-step-reason">
                          {step.command ? <code>{step.command}</code> : null}
                          {step.command && step.reason ? ' · ' : ''}
                          {step.reason}
                          {step.detail ? `（${step.detail}）` : ''}
                        </p>
                      </div>
                      {result?.outputTail ? (
                        <pre className="test-plan-step-output">{result.outputTail}</pre>
                      ) : null}
                      {result && !result.outputTail && result.detail ? (
                        <p className="test-plan-step-reason">{result.detail}</p>
                      ) : null}
                      {guide ? (
                        <div className="test-plan-guide">
                          <div className="test-plan-guide-title">{guide.title}</div>
                          <ol>
                            {guide.steps.map((item, index) => (
                              <li key={index}>{item}</li>
                            ))}
                          </ol>
                          {guide.note ? (
                            <p className="test-plan-guide-note">{guide.note}</p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>

              {summary ? (
                <div className="test-plan-run-summary">
                  {tr('本次运行：')}
                  {passedCount}/{summary.results.length} {tr('通过')} · {tr('产物')}
                  <code title={summary.artifactDir}>{summary.artifactDir}</code>
                </div>
              ) : null}
            </>
          ) : (
            <p className="muted small">{busy ? tr('正在检测项目…') : tr('暂无检测结果')}</p>
          )}
        </div>
      ) : null}
    </div>
  )
}
