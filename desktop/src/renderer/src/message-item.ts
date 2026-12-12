import type { StoredMessage } from '@shared/types'
import type { ChatItem } from './types'

export function toChatItem(message: StoredMessage, index: number): ChatItem {
  return {
    id: `stored-${index}-${message.createdAt}`,
    role: message.role,
    roleId: message.roleId,
    roleName: message.roleName,
    content: message.content,
    reasoning: message.reasoning ?? '',
    tools: (message.tools ?? []).map((tool) => ({
      callId: tool.callId,
      name: tool.name,
      args: tool.arguments,
      result: tool.result,
      success: tool.success,
      elapsedMs: tool.elapsedMs,
      done: tool.status !== 'running',
      status: tool.status
    })),
    fileChanges: message.fileChanges,
    attachments: message.attachmentMeta,
    images: message.images,
    notices: [],
    streaming: false,
    cancelled: message.status === 'cancelled',
    error: message.error,
    usage: message.usage,
    cost: message.cost,
    modelCalls: message.modelCalls,
    aux: message.aux,
    askUser: message.askUser,
    stages: message.stages ?? [],
    finishReason: message.finishReason,
    meta: message.role === 'assistant' ? 'AI' : undefined,
    createdAt: message.createdAt
  }
}
