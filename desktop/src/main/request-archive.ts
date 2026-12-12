import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RequestArchive, RequestArchiveMessage, StoredMessage } from '@shared/types'
import { debugLog } from '@core/debug-log'
import { projectDataPath, userDataPath } from '@core/store'
import { projectRootOfSession } from './sessions'

/**
 * 请求原文存档。
 *
 * 为什么不写进 sessions.json：首轮请求常见 40~80KB，几百轮就是几十 MB，
 * 而它只在用户点「看原文」时才需要。会话文件里只留一个 archiveId，
 * 全文放 userData/<项目目录>/requests/<sessionId>/<createdAt>-<runId>.json。
 */

/** 每个会话只留最近 N 份：足够复现最近几轮的断点，又不会无限增长。 */
const MAX_ARCHIVES_PER_SESSION = 20

/** 旧版全局位置：迁移未完成或会话已归档时仍要能读到。 */
function legacySessionDir(sessionId: string): string {
  return userDataPath('requests', sessionId.replace(/[^\w-]/g, '_') || 'unknown')
}

/** 会话原文目录按项目拆分：`<项目目录>/requests/<sessionId>/`。 */
function sessionDir(projectRoot: string | null, sessionId: string): string {
  return projectDataPath(
    projectRoot,
    'requests',
    sessionId.replace(/[^\w-]/g, '_') || 'unknown'
  )
}

/** 优先用调用方给的项目根，缺省时回查该会话所属项目。 */
function resolveRoot(sessionId: string, projectRoot?: string | null): string | null {
  return projectRoot !== undefined ? projectRoot : projectRootOfSession(sessionId)
}

/** 文件名里只允许安全字符，避免 archiveId 带路径分隔符。 */
function safe(text: string): string {
  return text.replace(/[^\w-]/g, '')
}

export function writeRequestArchive(
  archive: RequestArchive,
  projectRoot?: string | null
): string | null {
  if (!archive.sessionId) {
    return null
  }
  try {
    const dir = sessionDir(resolveRoot(archive.sessionId, projectRoot), archive.sessionId)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    const archiveId = `${archive.createdAt || Date.now()}-${safe(archive.runId) || 'run'}`
    writeFileSync(join(dir, `${archiveId}.json`), JSON.stringify(archive), 'utf8')
    prune(dir)
    return archiveId
  } catch (error) {
    debugLog.info(
      `[请求原文] 写盘失败：${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}

export function readRequestArchive(
  sessionId: string,
  archiveId: string,
  projectRoot?: string | null
): RequestArchive | null {
  if (!sessionId || !archiveId) {
    return null
  }
  const name = `${safe(archiveId)}.json`
  const candidates = [
    join(sessionDir(resolveRoot(sessionId, projectRoot), sessionId), name),
    // 兼容旧版全局 requests/ 目录：迁移失败或会话已归档时还能打开原文。
    join(legacySessionDir(sessionId), name)
  ]
  const file = candidates.find((candidate) => existsSync(candidate))
  if (!file) {
    return null
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as RequestArchive
  } catch (error) {
    debugLog.info(
      `[请求原文] 读取失败：${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}

/**
 * 把落库的一条 assistant 消息还原成请求里的消息序列：工具往返按当时顺序逐条还原，
 * 最后是正文。下一轮重建历史走的就是这个形态，所以对比缓冲补上它才等于完整一轮。
 */
export function storedMessageToArchiveMessages(message: StoredMessage): RequestArchiveMessage[] {
  const out: RequestArchiveMessage[] = []
  for (const flow of message.toolFlow ?? []) {
    if (flow.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: flow.content || null,
        ...(flow.toolCalls?.length
          ? {
              tool_calls: flow.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments }
              }))
            }
          : {}),
        ...(flow.reasoning ? { reasoning_content: flow.reasoning } : {})
      })
    } else if (flow.toolCallId) {
      out.push({ role: 'tool', tool_call_id: flow.toolCallId, content: flow.content })
    }
  }
  out.push({ role: 'assistant', content: message.content })
  return out
}

/** 摊平结果：每行内容 + 它属于哪一段，用来把差异定位到 system / tools / msg[n]。 */
export interface FlatArchive {
  lines: string[]
  bands: string[]
}

function contentLines(content: RequestArchiveMessage['content']): string[] {
  if (typeof content === 'string') {
    return content.split('\n')
  }
  if (!content) {
    return []
  }
  const out: string[] = []
  content.forEach((part) => {
    if (part.text !== undefined) {
      out.push(...part.text.split('\n'))
    } else if (part.image) {
      out.push(part.image)
    }
  })
  return out
}

/**
 * 把一份请求原文摊平成「一行一条」的纯文本。
 *
 * 顺序与真实请求逐字一致；system / 工具定义 / 每条消息各有一个 `==== ... ====` 标记行，
 * tool_calls 的 name 与 arguments、tool_call_id、reasoning_content 都单独占行，
 * 这样 diff 一标红就能看出断在哪个字段上。
 */
export function flattenArchive(archive: RequestArchive): FlatArchive {
  const lines: string[] = []
  const bands: string[] = []
  const push = (band: string, text: string): void => {
    lines.push(text)
    bands.push(band)
  }

  push('system', '==== system ====')
  archive.system.split('\n').forEach((line) => push('system', line))

  push('tools', `==== tools (${archive.tools.length}) ====`)
  archive.tools.forEach((tool) => {
    push('tools', `tool: ${tool.function?.name ?? '(匿名工具)'}`)
    if (tool.function?.description) {
      tool.function.description.split('\n').forEach((line) => push('tools', `  ${line}`))
    }
    if (tool.function?.parameters !== undefined) {
      push('tools', `  parameters: ${JSON.stringify(tool.function.parameters)}`)
    }
  })

  archive.messages.forEach((message, index) => {
    const calls = message.tool_calls ?? []
    const band = `msg[${index + 1}] ${message.role}`
    const head = [band]
    if (calls.length > 0) {
      head.push(`tool_calls=${calls.length}`)
    }
    if (message.tool_call_id) {
      head.push(`tool_call_id=${message.tool_call_id}`)
    }
    push(band, `==== ${head.join(' · ')} ====`)
    contentLines(message.content).forEach((line) => push(band, line))
    calls.forEach((call, callIndex) => {
      push(band, `⤷ tool_call ${callIndex + 1}: ${call.function?.name ?? ''}`)
      const args = call.function?.arguments ?? ''
      args.split('\n').forEach((line) => push(band, `  ${line}`))
    })
    if (message.tool_call_id) {
      push(band, `⤷ tool_call_id: ${message.tool_call_id}`)
    }
    if (message.reasoning_content) {
      push(band, '⤷ reasoning_content')
      message.reasoning_content.split('\n').forEach((line) => push(band, `  ${line}`))
    }
  })

  return { lines, bands }
}

/** 名字以时间戳开头，字典序就是时间序，从最旧的删起。 */
function prune(dir: string): void {
  try {
    const files = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
    while (files.length > MAX_ARCHIVES_PER_SESSION) {
      const oldest = files.shift()
      if (!oldest) {
        break
      }
      unlinkSync(join(dir, oldest))
    }
  } catch {
    // 清理失败不影响本轮落库。
  }
}
