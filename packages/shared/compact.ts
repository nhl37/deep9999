/**
 * 压缩原因的界面文案：主进程 debug 日志与聊天流里的压缩提示共用一份，
 * 免得两边各写一套中文标签、说出来的原因还不一致。
 */
import type { CompactReason } from './types'

export const COMPACT_REASON_LABELS: Record<CompactReason, string> = {
  'external-change': '有文件被外部修改!',
  'system-prompt': '提示词变更',
  'tool-change': '工具定义变更',
  manual: '手动压缩',
  'buffer-reuse': '复用压缩'
}
