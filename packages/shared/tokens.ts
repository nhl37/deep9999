/**
 * 本地 token 估算，主进程与渲染层共用同一口径。
 * 中文按 1 字 1 token，ASCII 按 4 字符 1 token，换行也算 1 token。
 */
export function estimateTokens(text: string): number {
  let cjk = 0
  let otherUnicode = 0
  let ascii = 0
  let lineBreaks = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0x20000 && code <= 0x2fa1f)
    ) {
      cjk++
    } else if (code > 127) {
      otherUnicode++
    } else if (char === '\n' || char === '\r') {
      lineBreaks++
    } else {
      ascii++
    }
  }
  return Math.ceil(cjk + otherUnicode + ascii / 4 + lineBreaks)
}

interface HistoryLikeMessage {
  content: string
  context?: string
  /** 老版本折成文本的工具记录，保留字段只为兼容旧会话，不再发送。 */
  replay?: string
  images?: unknown[]
  /** 按调用位置保存的工具往返原文；重建历史时会真正发出去，必须计入大小。 */
  toolFlow?: ReadonlyArray<{
    content: string
    reasoning?: string
    toolCalls?: ReadonlyArray<{ name: string; arguments: string }>
  }>
}

/** 会话历史的 token 估算：正文 + 附带上下文 + 图片的固定估值 + 工具往返原文。 */
export function estimateHistoryTokens(messages: readonly HistoryLikeMessage[]): number {
  return messages.reduce((sum, message) => {
    const flow = (message.toolFlow ?? []).reduce(
      (flowSum, item) =>
        flowSum +
        estimateTokens(item.content ?? '') +
        estimateTokens(item.reasoning ?? '') +
        (item.toolCalls ?? []).reduce(
          (callSum, call) => callSum + estimateTokens(call.name) + estimateTokens(call.arguments),
          0
        ),
      0
    )
    return (
      sum +
      estimateTokens(message.content ?? '') +
      estimateTokens(message.context ?? '') +
      (message.images?.length ?? 0) * 1_200 +
      flow
    )
  }, 0)
}

/**
 * 压缩只在「用户新问题」的准备阶段发生：缓冲真实大小超过这个数才动切点。
 * 正常会话（几十 K）永远不压缩——每轮重发即便全命中缓存也不贵，
 * 压缩本身反而会打断前缀缓存，所以它只能是被迫的、一次性的动作。
 */
export const COMPACT_TRIGGER_TOKENS = 150_000
/**
 * 复用历史缓冲时，整份缓冲的内容体量超过这个值就自动压缩。
 * 与路由的 150k 安全阀独立：150k 决定「要不要换新缓冲」，这里决定「要不要把旧载荷压掉」。
 */
export const AUTO_COMPACT_BUFFER_TOKENS = 500_000
/**
 * 一次压到位：保留部分压到这个估算值以下，留足滞回，
 * 避免下一问刚越线又压一次（那等于每问付一次重建）。
 */
export const COMPACT_TARGET_TOKENS = 80_000
/**
 * run 内防爆：真实输入达到模型窗口的这个比例，才允许应急改写历史。
 * 正常永远不触发；触发时宁可付一次重建，也不能撞窗口报错。
 */
export const CONTEXT_EMERGENCY_RATIO = 0.75

/**
 * 缓冲的真实大小：优先用上一次调用返回的 promptTokens（最准），
 * 没有历史调用时才退回本地估算。
 */
export function sessionBufferTokens(session: {
  messages: readonly HistoryLikeMessage[]
  lastPromptTokens?: number
}): number {
  const real = session.lastPromptTokens
  return real && real > 0 ? real : estimateHistoryTokens(session.messages)
}

/**
 * 缓冲自身体量：只数会话里实际存着的内容，不看真实请求大小。
 *
 * 判容量折扣必须用这个而不是 `sessionBufferTokens`：后者取上一次请求的
 * promptTokens，压缩一次就掉到 80k，容量判定会跟着复位；而缓冲里存的东西
 * 一点没少。压缩与否是两件事，容量判定只认内容体量。
 */
export function bufferFootprintTokens(session: {
  messages: readonly HistoryLikeMessage[]
}): number {
  return estimateHistoryTokens(session.messages)
}
