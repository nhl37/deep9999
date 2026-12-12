import type {
  AskUserPrompt,
  AuxTurn,
  ChatAttachmentImage,
  ChatAttachmentMeta,
  ChatStage,
  CostBreakdown,
  ModelCallDetail,
  StoredFileChange,
  ToolProgress,
  Usage
} from '@shared/types'

export interface ToolUi {
  callId: string
  name: string
  args: string
  result?: string
  success?: boolean
  elapsedMs?: number
  done: boolean
  status?: 'running' | 'finished' | 'skipped'
  /** 下载类工具的实时进度。 */
  progress?: ToolProgress
}

export interface NoticeUi {
  message: string
  warning: boolean
}

export interface ChatItem {
  id: string
  role: 'user' | 'assistant'
  /** 回答这一轮主 AI 担任的角色 id / 名称，消息头直接显示角色名。 */
  roleId?: string
  roleName?: string
  content: string
  reasoning: string
  tools: ToolUi[]
  fileChanges?: StoredFileChange[]
  attachments?: ChatAttachmentMeta[]
  /** 图片附件的正文，仅用于点击查看；文本正文已并入 context。 */
  images?: ChatAttachmentImage[]
  notices: NoticeUi[]
  stages: ChatStage[]
  streaming: boolean
  error?: string
  cancelled?: boolean
  usage?: Usage
  cost?: CostBreakdown
  modelCalls?: ModelCallDetail[]
  /** 辅助 AI 的步骤与摘要，合并展示在主消息的思考和工具调用流中。 */
  aux?: AuxTurn
  /** 本轮 AI 以提问结束时的候选答案，渲染成可点按钮。 */
  askUser?: AskUserPrompt
  finishReason?: string
  meta?: string
  createdAt: number
}

export interface EditorTab {
  path: string
  content: string
  savedContent: string
  language: string
}

export interface DiffRequest {
  path: string
  oldContent: string
  newContent: string
  language: string
  title: string
  /** 只读模式用于查看历史修改或与当前文件对比，不提供写入按钮。 */
  readOnly?: boolean
  leftLabel?: string
  rightLabel?: string
  note?: string
}

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'success' | 'error'
}

/** 打开文件并把编辑器定位到指定行；没有行号时可用 snippet 让宿主动查找。 */
export interface OpenFileTarget {
  /** 第一处行号，用于定位光标。 */
  line?: number
  /** 引用里提到的全部行号（`a.ts:45,46`），这些行都会在编辑器里被标记。 */
  lines?: number[]
  snippet?: string
}

export type OpenFileHandler = (path: string, target?: OpenFileTarget) => void
