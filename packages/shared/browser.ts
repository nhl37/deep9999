export type BrowserAction = 'open' | 'snapshot' | 'click' | 'type' | 'press' | 'close'

/** 浏览器技能暴露给主 AI 的唯一工具名；动作由 action 参数区分。 */
export type BrowserToolName = 'browser_run'

export interface BrowserSettings {
  enabled: boolean
  timeoutSec: number
  maxOutputKB: number
  allowedOriginsByProject: Record<string, string[]>
}

export type BrowserBackendState =
  | 'uninstalled'
  | 'stopped'
  | 'starting'
  | 'installing'
  | 'running'
  | 'error'

export interface BrowserStatus {
  state: BrowserBackendState
  detail?: string
  executable?: string
  source?: 'system' | 'managed'
}

export interface BrowserApprovalInput {
  kind: 'browser_action'
  action: BrowserAction
  url: string
  origin: string
  target?: string
  text?: string
  key?: string
}
