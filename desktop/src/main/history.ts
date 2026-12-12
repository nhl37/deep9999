import type { Session, StoredMessage } from '@shared/types'
import { estimateHistoryTokens } from '@shared/tokens'

/**
 * 当前缓冲的会话历史 token 估算。缓冲路由的 5K 自动新建、输入框的 200K 提示共用这个口径。
 * 只算正文 + 附带上下文 + 图片的固定估值；压缩判断不只看它，优先用真实 promptTokens。
 */
export function sessionHistoryTokens(session: Session): number {
  return estimateHistoryTokens(session.messages)
}

export interface PreparedHistory {
  /** 实际要发给模型的消息（完整原文，不做任何裁剪）。 */
  messages: StoredMessage[]
  /** 早期对话摘要；不再产生，恒为空。保留字段只为兼容调用方。 */
  digest?: string
  /** 本轮产生的新摘要，需要写回会话；恒为 null。 */
  update: { digest: string; digestUpTo: number } | null
  /** 本次发送的起始下标；恒为 0（每轮都从第一条开始，历史只追加不改写）。 */
  sendFrom: number
}

/**
 * 历史窗口：**不压缩**。
 *
 * 问答原文全程完整发送，不做摘要、不裁剪早期消息、不改写已发送过的内容。
 * 这样前缀永远是「上一条请求 + 追加」，服务端缓存命中最好；问答也不会因为
 * 被摘要而丢结论。
 *
 * 之前这里按 150k/80k 的阈值把早期消息压成摘要（user 200 字 / assistant 120 字），
 * 一旦越过阈值，追问就只剩一行「助手：……」——结论和文件坐标全丢。现已移除。
 *
 * 唯一还会收缩上下文的是 engine 的窗口防爆：只在真实输入逼近模型窗口时，
 * 省略较早的**工具结果**（不碰问答正文），保证请求不撞窗口上限。
 */
export function prepareHistory(session: Session): PreparedHistory {
  return {
    // 必须是快照，不能返回 session.messages 的活引用：本轮 user 在 appendMessage 之后会
    // 同时出现在这里和 engine 追加的那条里，请求尾部多一条重复 user，
    // 从它开始整段前缀缓存作废（部分服务端还会直接报错）。
    messages: session.messages.slice(),
    digest: undefined,
    update: null,
    sendFrom: 0
  }
}
