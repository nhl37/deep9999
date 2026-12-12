import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { currentUiLanguage, tr } from '@shared/i18n'
import { insertComposerText } from '../composer-bridge'

export type AiConfigTopic = 'git' | 'ollama' | 'browser' | 'access'

const TOPICS: Record<AiConfigTopic, { label: string; goal: string }> = {
  git: {
    label: 'Git 安装 / 识别',
    goal: '版本功能检测不到 Git，请帮我装好或找到可用的 Git，并让应用能识别它。'
  },
  ollama: {
    label: 'Ollama 部署',
    goal: 'Ollama 一键部署没有成功，请帮我排查并完成本地模型部署。'
  },
  browser: {
    label: '浏览器 / Chromium 安装',
    goal: '浏览器或 Chromium 没有安装成功，请帮我装好并让技能面板能检测到。'
  },
  access: {
    label: '命令需要密码 / 管理员权限',
    goal: '应用内执行命令时遇到密码或管理员权限提示，请帮我改用不需要交互的方式完成。'
  }
}

function osLabel(platform: string): string {
  if (platform === 'win32') {
    return 'Windows'
  }
  if (platform === 'darwin') {
    return 'macOS'
  }
  return 'Linux'
}

/** 把当前场景拼成一段可直接发给主 AI 的排查任务。 */
function buildPrompt(topic: AiConfigTopic, detail?: string): string {
  const platform = window.api.app.platform
  const en = currentUiLanguage() === 'en'
  const lines = [
    en ? `Problem: ${tr(TOPICS[topic].goal)}` : `我这边遇到问题：${tr(TOPICS[topic].goal)}`,
    en ? `System: ${osLabel(platform)} (${platform})` : `当前系统：${osLabel(platform)}（${platform}）`
  ]
  if (detail?.trim()) {
    lines.push(en ? `Symptom / error: ${detail.trim()}` : `现象 / 报错：${detail.trim()}`)
  }
  lines.push(
    '',
    ...(en
      ? [
          'Investigate and configure it directly:',
          '1. First use read-only commands to check the current state and decide whether you can complete it here;',
          '2. Prefer methods that need no admin rights and no interactive input (winget --scope user, scoop, portable packages, brew, etc.);',
          '3. Explain the purpose of each command and verify the result after running it;',
          '4. If a sudo password or UAC click is unavoidable, tell me exactly which step to run manually in a system terminal - do not retry repeatedly;',
          '5. At the end, state clearly: what is done, whether it succeeded, and what I still need to do.'
        ]
      : [
          '请直接动手排查和配置：',
          '1. 先用只读命令确认现状，并判断你在当前环境能否完成；',
          '2. 优先使用不需要管理员权限、不需要交互输入的方式（如 winget --scope user、scoop、便携包、brew 等）；',
          '3. 每条命令说明目的，执行后验证结果；',
          '4. 如果必须输入 sudo 密码或点击 UAC 才能完成，直接告诉我哪一步要在系统终端手动执行，不要反复重试；',
          '5. 结束后明确告诉我：已经完成什么、是否成功、还需要我做什么。'
        ])
  )
  return lines.join('\n')
}

/**
 * 「让 AI 配置」入口：把场景和报错写进聊天输入框。
 *
 * 应用内命令没有终端和 UAC 按钮，静态步骤既容易过期又需要用户自己挑系统；
 * 交给主 AI 后它可以先判断能否完成，再选择非交互方案或明确告知手动步骤。
 */
export function AiConfigHelp({
  topic,
  detail
}: {
  topic: AiConfigTopic
  /** 当前状态或报错，会一并写进提示词，帮助 AI 定位。 */
  detail?: string
}): React.JSX.Element {
  const [done, setDone] = useState(false)
  /** 工具或终端权限关闭时 AI 无法执行命令，先如实提示，别把问题写进输入框再失败一次。 */
  const [shellReady, setShellReady] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.api.settings
      .get()
      .then((settings) => {
        if (!cancelled) {
          setShellReady(settings.toolsEnabled && settings.shellEnabled)
        }
      })
      .catch(() => {
        // 读不到设置就不拦，交给 AI 自己判断。
        if (!cancelled) {
          setShellReady(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const ask = (): void => {
    insertComposerText(buildPrompt(topic, detail))
    setDone(true)
    window.setTimeout(() => setDone(false), 2400)
  }

  return (
    <div className="ai-config-help">
      <div className="ai-config-help-text">
        <strong>{tr(TOPICS[topic].label)}</strong>
        <span className="muted">
          {shellReady === false
            ? tr('工具或终端权限已关闭，AI 无法执行命令；请先到「通用设置 → 助手行为」开启后再试。')
            : tr('点按钮写入聊天输入框，交给 AI 按当前系统排查；它无法代填密码或点击 UAC 时会说明手动步骤。')}
        </span>
      </div>
      <button type="button" className="btn" onClick={ask} disabled={shellReady === false}>
        <Sparkles size={12} /> {done ? tr('已写入输入框') : tr('让 AI 配置')}
      </button>
    </div>
  )
}
