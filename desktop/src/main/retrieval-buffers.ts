import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import type { RetrievalRecord } from '@shared/types'
import { projectDataPath, readJson, writeJson } from '@core/store'

/**
 * 子 AI 检索缓冲：一个主缓冲（Session）一份，记录主 AI 每次智能搜索的原始请求与返回。
 *
 * 只追加不覆盖；下一次检索会从这里取最近几条作为子 AI 的历史输入，并在记录里写回
 * 实际带上了哪些 id，方便在界面里核对「上一次的内容确实进了这一次」。
 */

/** 单份检索缓冲最多保留的记录数，防止长缓冲无限膨胀。 */
const MAX_RECORDS = 200
/** 注入子 AI 的历史最多带最近几条。 */
const HISTORY_RECORDS = 5
/** 注入文本总长上限，避免历史把定位子 AI 的输入撑爆。 */
const HISTORY_CHARS = 4000
/** 单个落点/关键词的展示长度。 */
const HISTORY_ITEM_LIMIT = 6

function bufferFile(sessionId: string, projectRoot: string | null): string {
  return projectDataPath(projectRoot, 'retrieval-buffers', `${sessionId}.json`)
}

/** 读取某个主缓冲下的全部检索记录，按时间正序。损坏条目直接跳过。 */
export function listRetrievalRecords(
  sessionId: string,
  projectRoot: string | null
): RetrievalRecord[] {
  const raw = readJson<unknown>(bufferFile(sessionId, projectRoot), [])
  if (!Array.isArray(raw)) {
    return []
  }
  return raw
    .filter(
      (item): item is RetrievalRecord =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as RetrievalRecord).id === 'string' &&
        typeof (item as RetrievalRecord).createdAt === 'number' &&
        typeof (item as RetrievalRecord).query === 'string'
    )
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** 追加一条记录；超过上限时丢最旧的。 */
export function appendRetrievalRecord(
  input: Omit<RetrievalRecord, 'id' | 'createdAt'>
): RetrievalRecord {
  const record: RetrievalRecord = {
    ...input,
    id: randomUUID(),
    createdAt: Date.now()
  }
  const records = listRetrievalRecords(record.sessionId, record.projectRoot)
  records.push(record)
  writeJson(
    bufferFile(record.sessionId, record.projectRoot),
    records.slice(Math.max(0, records.length - MAX_RECORDS))
  )
  return record
}

/** 主缓冲删除/归档时同步清掉检索缓冲，避免留下没有归属的调试数据。 */
export function removeRetrievalBuffer(sessionId: string, projectRoot: string | null): void {
  const file = bufferFile(sessionId, projectRoot)
  if (existsSync(file)) {
    rmSync(file, { force: true })
  }
}

function clip(text: string, limit: number): string {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

function shortPath(path: string): string {
  const parts = path.split('/')
  return parts.length <= 3 ? path : `…/${parts.slice(-2).join('/')}`
}

/**
 * 组装注入给定位子 AI 的历史文本。
 *
 * 只给「上次查了什么、落到哪」，不给上次的完整返回：历史是线索不是结论，
 * 子 AI 仍要自己判断这轮候选是否真是实现位置。
 */
export function retrievalHistoryFor(
  sessionId: string,
  projectRoot: string | null
): { text: string; ids: string[] } {
  const records = listRetrievalRecords(sessionId, projectRoot).slice(-HISTORY_RECORDS)
  if (records.length === 0) {
    return { text: '', ids: [] }
  }
  const lines: string[] = []
  for (const record of records) {
    const keywords = record.keywords.slice(0, 5).join('、')
    const locations = (record.locations ?? [])
      .slice(0, HISTORY_ITEM_LIMIT)
      .map((loc) => `${shortPath(loc.path)}:${loc.start}`)
      .join('、')
    const time = new Date(record.createdAt).toLocaleTimeString('zh-CN', { hour12: false })
    lines.push(
      [
        `- ${time} · ${record.mode === 'semantic' ? '语义' : '关键字'} · ${clip(record.query, 100)}`,
        keywords ? `  关键词：${keywords}` : '',
        locations ? `  落点：${locations}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    )
  }
  let text = lines.join('\n')
  if (text.length > HISTORY_CHARS) {
    text = text.slice(text.length - HISTORY_CHARS)
    // 截断后从下一行开始，避免把半条记录喂给模型。
    const firstBreak = text.indexOf('\n')
    text = firstBreak >= 0 ? text.slice(firstBreak + 1) : text
  }
  return { text, ids: records.map((record) => record.id) }
}
