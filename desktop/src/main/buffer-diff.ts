import { estimateHistoryTokens } from '@shared/tokens'
import type {
  BufferDiffResult,
  BufferDiffRow,
  BufferDiffTurn,
  BufferTokenPoint,
  RequestSnapshot,
  RequestSnapshotLine,
  Session,
  StoredMessage
} from '@shared/types'

/**
 * 缓冲对比：把每一轮**真正发出去**的请求快照按时间排开，逐轮找第一个不同的位置。
 *
 * 为什么需要它：界面上能看到的只有「回答」和「辅助步骤」，看不到发给模型的原文。
 * 缓存断掉时，用户只会看到「费用突然变贵」，无法判断是系统提示变了、某条历史被改写，
 * 还是根本没接上上一份缓冲。
 *
 * 对比只用 hash，不发任何模型请求，零成本。
 */

const messageIdOf = (message: StoredMessage, index: number): string =>
  // 与 renderer 的 toChatItem 保持同一格式，前端传回的 id 才对得上。
  `stored-${index}-${message.createdAt}`

/** 逐条对照：本轮 lines[i] 与上一轮 lines[i]。 */
function buildRows(
  current: RequestSnapshot,
  previous: RequestSnapshot | null
): BufferDiffRow[] {
  const prevLines = previous?.lines ?? []
  const total = Math.max(current.lines.length, prevLines.length)
  const rows: BufferDiffRow[] = []
  for (let index = 0; index < total; index++) {
    const now = current.lines[index]
    const before = prevLines[index]
    rows.push({
      index: index + 1,
      role: now?.role ?? before?.role ?? '',
      chars: now?.chars ?? 0,
      hash: now?.hash ?? '',
      head: now?.head ?? '（本轮没有这一条）',
      prev: before,
      changed: Boolean(before && now && before.hash !== now.hash)
    })
  }
  return rows
}

/** 找出第一个不同的位置：0 = 系统提示，1 起 = 历史消息序号。 */
function locateBreak(
  current: RequestSnapshot,
  previous: RequestSnapshot
): Pick<BufferDiffTurn, 'verdict' | 'breakAt' | 'detail'> {
  if (current.sessionId !== previous.sessionId) {
    return {
      verdict: 'buffer',
      detail: `换了缓冲：上一轮在「${previous.sessionId.slice(0, 8)}」，本轮在「${current.sessionId.slice(0, 8)}」，前缀当然不重合`
    }
  }
  if (current.system.hash !== previous.system.hash) {
    return {
      verdict: 'system',
      breakAt: 0,
      detail: '系统提示变了：从第 0 条就断，后面整段历史全部重新计价（工具定义、变更信息、提示词改动都会导致）'
    }
  }
  const shared = Math.min(current.lines.length, previous.lines.length)
  for (let index = 0; index < shared; index++) {
    if (current.lines[index].hash !== previous.lines[index].hash) {
      const now = current.lines[index]
      const before = previous.lines[index]
      return {
        verdict: 'line',
        breakAt: index + 1,
        detail: `第 ${index + 1} 条历史被改写了：上一轮 ${before.role} ${before.chars} 字符，本轮 ${now.role} ${now.chars} 字符（从这里往后整段前缀失效）`
      }
    }
  }
  if (current.lines.length !== previous.lines.length) {
    return {
      verdict: 'count',
      breakAt: shared + 1,
      detail: `条数变了：上一轮 ${previous.lines.length} 条，本轮 ${current.lines.length} 条；公共的 ${shared} 条逐字一致${
        current.lines.length > previous.lines.length ? '，后面是本轮新增' : '，本轮反而少了'
      }`
    }
  }
  return {
    verdict: 'same',
    detail: `与上一轮逐字一致（system + ${current.lines.length} 条历史），缓存该命中；若账单仍贵，问题在本轮 context 或附件，不在缓冲`
  }
}

function emptyTurn(message: StoredMessage, index: number): BufferDiffTurn {
  const snapshot = message.requestSnapshot!
  return {
    messageId: messageIdOf(message, index),
    createdAt: message.createdAt,
    model: snapshot.model,
    archiveId: snapshot.archiveId,
    systemHash: snapshot.system.hash,
    lineCount: snapshot.lines.length,
    chars: snapshot.system.chars + snapshot.lines.reduce((sum, line) => sum + line.chars, 0),
    verdict: 'first',
    detail: '这是能拿到的第一份快照，没有上一轮可比',
    rows: buildRows(snapshot, null)
  }
}

/** 把某条消息的位置映射成快照轮次下标：用户消息算到它后面那条回答上。 */
function resolveFocus(
  session: Session,
  focusMessageId: string | null,
  turnMessageIds: string[]
): number | null {
  if (!focusMessageId) {
    return null
  }
  const position = session.messages.findIndex((message, index) => messageIdOf(message, index) === focusMessageId)
  if (position < 0) {
    return null
  }
  // 从这条消息往后找第一条带快照的回答：用户消息与它的回答共用同一轮请求。
  for (let index = position; index < session.messages.length; index++) {
    const id = messageIdOf(session.messages[index], index)
    const turn = turnMessageIds.indexOf(id)
    if (turn >= 0) {
      return turn
    }
  }
  return null
}

export function buildBufferDiff(session: Session, focusMessageId: string | null): BufferDiffResult {
  const turns: BufferDiffTurn[] = []
  const turnMessageIds: string[] = []
  let previous: RequestSnapshot | null = null
  session.messages.forEach((message, index) => {
    const snapshot = message.requestSnapshot
    if (!snapshot) {
      return
    }
    const normalized: RequestSnapshot = { ...snapshot, sessionId: snapshot.sessionId || session.id }
    const base = emptyTurn(message, index)
    const turn: BufferDiffTurn = previous
      ? { ...base, ...locateBreak(normalized, previous), rows: buildRows(normalized, previous) }
      : base
    turns.push(turn)
    turnMessageIds.push(turn.messageId)
    previous = normalized
  })
  const tokenSeries = buildTokenSeries(session)
  return {
    sessionId: session.id,
    title: session.title,
    turns,
    tokenSeries,
    focusIndex:
      resolveFocus(session, focusMessageId, turnMessageIds) ??
      resolveTokenFocus(session, focusMessageId, tokenSeries),
    empty: turns.length === 0 && tokenSeries.length === 0
  }
}

/** 一条回答里第 1 轮模型调用真实返回的 promptTokens：它等于整份请求的大小。 */
function firstPromptTokens(message: StoredMessage): number | undefined {
  const calls = message.modelCalls ?? []
  const first =
    calls.find((call) => call.kind === 'assistant' && call.round === 1) ??
    calls.find((call) => call.kind === 'assistant')
  if (first && first.usage.promptTokens > 0) {
    return first.usage.promptTokens
  }
  return message.usage && message.usage.promptTokens > 0 ? message.usage.promptTokens : undefined
}

/**
 * 每轮真实请求大小的时间序列。
 *
 * 逐条快照只对新采集的轮次有效，老会话补不回来；但 promptTokens 历来就落库。
 * 前缀接上时「本轮 ≈ 上一轮 + 本轮新增」；一旦变小、或增幅远小于新增，
 * 就说明上一轮那整段历史没被带上（换缓冲 / 被裁剪 / 起点后移），断点就在这一轮。
 */
function buildTokenSeries(session: Session): BufferTokenPoint[] {
  const points: BufferTokenPoint[] = []
  let previousTokens: number | null = null
  let previousAssistant = -1
  session.messages.forEach((message, index) => {
    if (message.role !== 'assistant') {
      return
    }
    const promptTokens = firstPromptTokens(message)
    if (promptTokens === undefined) {
      return
    }
    // 本轮新增：上一条回答之后那几条用户消息（含附加上下文与附件）。
    const added = session.messages
      .slice(previousAssistant + 1, index)
      .filter((item) => item.role === 'user')
    const addedTokens = added.length > 0 ? estimateHistoryTokens(added) : 0
    previousAssistant = index
    const delta = previousTokens === null ? promptTokens : promptTokens - previousTokens
    const point: BufferTokenPoint = {
      index: points.length,
      messageId: messageIdOf(message, index),
      createdAt: message.createdAt,
      promptTokens,
      delta,
      addedTokens,
      suspect: false,
      detail: ''
    }
    points.push(withTokenVerdict(point, previousTokens))
    previousTokens = promptTokens
  })
  return points
}

/** 给一轮补上「接没接上」的判定与一句话说明。 */
function withTokenVerdict(
  point: BufferTokenPoint,
  previousTokens: number | null
): BufferTokenPoint {
  if (previousTokens === null) {
    return {
      ...point,
      suspect: false,
      detail: `第一轮：整份请求 ${point.promptTokens} token，没有上一轮可比`
    }
  }
  if (point.delta < 0) {
    return {
      ...point,
      suspect: true,
      detail: `比上一轮还少 ${-point.delta} token：上一轮那 ${previousTokens} token 的历史没被带上（换缓冲 / 被裁剪 / 起点后移）`
    }
  }
  if (point.addedTokens > 200 && point.delta < point.addedTokens * 0.5) {
    return {
      ...point,
      suspect: true,
      detail: `只多了 ${point.delta} token，而本轮新增内容约 ${point.addedTokens}：上一轮历史大部分没接上`
    }
  }
  return {
    ...point,
    suspect: false,
    detail: `接上了：上一轮 ${previousTokens} + 新增约 ${point.addedTokens}，实际 ${point.promptTokens}`
  }
}

/** 没有逐条快照时按 token 序列定位：用户消息算到它后面那条回答上。 */
function resolveTokenFocus(
  session: Session,
  focusMessageId: string | null,
  tokenSeries: BufferTokenPoint[]
): number | null {
  if (!focusMessageId) {
    return null
  }
  const position = session.messages.findIndex(
    (message, index) => messageIdOf(message, index) === focusMessageId
  )
  if (position < 0) {
    return null
  }
  for (let index = position; index < session.messages.length; index++) {
    if (session.messages[index].role !== 'assistant') {
      continue
    }
    const id = messageIdOf(session.messages[index], index)
    if (tokenSeries.some((point) => point.messageId === id)) {
      return tokenSeries.findIndex((point) => point.messageId === id)
    }
  }
  return null
}

/** 供界面显示：每条的「角色 长度 hash」压缩成一行，避免表格里再拼一次。 */
export function describeLine(line: RequestSnapshotLine): string {
  return `${line.role} · ${line.chars} 字符 · ${line.hash.slice(0, 8)}`
}
