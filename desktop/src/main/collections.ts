import { randomUUID } from 'node:crypto'
import type { CollectedAnswer, CollectedAnswerInput } from '@shared/types'
import { readJson, userDataPath, writeJson } from '@core/store'
import { debugLog } from '@core/debug-log'

/**
 * 收录列表：保存的是回答快照，而不是只存一条引用。
 *
 * 会话会被压缩、归档甚至删除，快照保证收录的内容以后随时都能打开；
 * 数据跨项目集中放在 `userData/collections.json`，界面按项目分组展示。
 */
const MAX_COLLECTED = 500

let cache: CollectedAnswer[] | null = null

function collectionsFile(): string {
  return userDataPath('collections.json')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** 正文比较前统一换行与首尾空白；实时消息与落库消息据此对齐。 */
export function normalizeAnswer(answer: string): string {
  return answer.replace(/\r\n/g, '\n').trim()
}

function normalize(raw: unknown): CollectedAnswer | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as Record<string, unknown>
  const sessionId = text(value.sessionId)
  const answer = text(value.answer)
  if (!sessionId || !answer) {
    return null
  }
  return {
    id: text(value.id) || randomUUID(),
    sessionId,
    sessionTitle: text(value.sessionTitle) || '未命名会话',
    projectRoot:
      typeof value.projectRoot === 'string' && value.projectRoot ? value.projectRoot : null,
    projectName:
      typeof value.projectName === 'string' && value.projectName ? value.projectName : null,
    question: text(value.question),
    answer,
    model: text(value.model) || undefined,
    createdAt: count(value.createdAt) || Date.now()
  }
}

function load(): CollectedAnswer[] {
  if (cache) {
    return cache
  }
  const raw = readJson<unknown>(collectionsFile(), [])
  const list = Array.isArray(raw)
    ? raw.map(normalize).filter((item): item is CollectedAnswer => item !== null)
    : []
  cache = list.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_COLLECTED)
  return cache
}

function persist(): void {
  if (!cache) {
    return
  }
  try {
    writeJson(collectionsFile(), cache)
  } catch (error) {
    debugLog.info(`[收录] 写盘失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

export function listCollectedAnswers(): CollectedAnswer[] {
  return [...load()]
}

/** 同一会话的同一段回答只留一条；再次收录时刷新快照并回到列表最前。 */
export function addCollectedAnswer(input: CollectedAnswerInput): CollectedAnswer[] {
  const list = load()
  const target = normalizeAnswer(input.answer)
  const existing = list.find(
    (item) => item.sessionId === input.sessionId && normalizeAnswer(item.answer) === target
  )
  if (existing) {
    existing.sessionTitle = input.sessionTitle
    existing.projectRoot = input.projectRoot
    existing.projectName = input.projectName
    existing.question = input.question
    existing.answer = input.answer
    existing.model = input.model
    existing.createdAt = Date.now()
  } else {
    list.unshift({ id: randomUUID(), createdAt: Date.now(), ...input })
  }
  list.sort((a, b) => b.createdAt - a.createdAt)
  if (list.length > MAX_COLLECTED) {
    list.length = MAX_COLLECTED
  }
  cache = list
  persist()
  return [...list]
}

export function removeCollectedAnswer(id: string): CollectedAnswer[] {
  cache = load().filter((item) => item.id !== id)
  persist()
  return [...cache]
}

