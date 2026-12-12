import type { ModificationLogEntry, ProjectFileHistoryEntry } from '@shared/types'

/**
 * 从归档日志里找出这条修改记录对应的那一条：
 * 优先版本号，其次改动点（文件 + 时间），再退到同一缓冲的同一提问，
 * 最后取该缓冲里时间最近的一条。都不命中说明这轮还没归档。
 */
export function matchModificationLog(
  logs: ModificationLogEntry[],
  entries: ProjectFileHistoryEntry[]
): ModificationLogEntry | null {
  for (const entry of entries) {
    if (entry.versionId) {
      const versionId = entry.versionId
      const hit = logs.find((log) => log.versionIds.includes(versionId))
      if (hit) {
        return hit
      }
    }
  }
  for (const entry of entries) {
    const hit = logs.find((log) =>
      (log.changes ?? []).some((change) => change.path === entry.path && change.at === entry.at)
    )
    if (hit) {
      return hit
    }
  }
  for (const entry of entries) {
    const hit = logs.find(
      (log) => log.sessionId === entry.sessionId && log.question === entry.question
    )
    if (hit) {
      return hit
    }
  }
  for (const entry of entries) {
    const candidates = logs.filter((log) => log.sessionId === entry.sessionId)
    if (candidates.length) {
      return candidates.reduce((best, log) =>
        Math.abs(log.at - entry.at) < Math.abs(best.at - entry.at) ? log : best
      )
    }
  }
  return null
}

/** 索引 key 用不可见分隔符拼，避免路径里出现分隔符时撞车。 */
const SEP = '\u0000'

/**
 * 批量版：把每条修改记录映射到它所属的归档日志 id。
 *
 * 项目信息的「功能修改记录」按它分组，让同一条归档里的多个功能合成一张卡片；
 * 匹配优先级与 {@link matchModificationLog} 完全一致，只是先建索引再查，
 * 避免逐条扫全量日志。匹配不到的不进索引，调用方自行兜底。
 */
export function buildLogIndex(
  logs: ModificationLogEntry[],
  entries: ProjectFileHistoryEntry[]
): Map<string, string> {
  const byVersion = new Map<string, string>()
  const byChange = new Map<string, string>()
  const byQuestion = new Map<string, string>()
  const bySession = new Map<string, ModificationLogEntry[]>()
  for (const log of logs) {
    for (const versionId of log.versionIds ?? []) {
      if (!byVersion.has(versionId)) {
        byVersion.set(versionId, log.id)
      }
    }
    for (const change of log.changes ?? []) {
      const key = `${change.path}${SEP}${change.at}`
      if (!byChange.has(key)) {
        byChange.set(key, log.id)
      }
    }
    const questionKey = `${log.sessionId}${SEP}${log.question}`
    if (!byQuestion.has(questionKey)) {
      byQuestion.set(questionKey, log.id)
    }
    const sameSession = bySession.get(log.sessionId)
    if (sameSession) {
      sameSession.push(log)
    } else {
      bySession.set(log.sessionId, [log])
    }
  }
  const index = new Map<string, string>()
  for (const entry of entries) {
    let logId = entry.versionId ? byVersion.get(entry.versionId) : undefined
    if (!logId) {
      logId = byChange.get(`${entry.path}${SEP}${entry.at}`)
    }
    if (!logId) {
      logId = byQuestion.get(`${entry.sessionId}${SEP}${entry.question}`)
    }
    if (!logId) {
      const candidates = bySession.get(entry.sessionId)
      if (candidates?.length) {
        logId = candidates.reduce((best, log) =>
          Math.abs(log.at - entry.at) < Math.abs(best.at - entry.at) ? log : best
        ).id
      }
    }
    if (logId) {
      index.set(entry.id, logId)
    }
  }
  return index
}
