import { createHash } from 'node:crypto'
import { projectDataPath, readJson, userDataPath, writeJson } from '@core/store'
import type { ProjectFileHistoryEntry } from '@shared/types'

/**
 * 历史修改记录的归档索引。
 *
 * 会话是「缓冲」的容器，用户在界面里整理、删除缓冲后，那轮改动就从会话里消失了；
 * 但「这个文件被谁改过、因为什么改」属于项目资产，不能跟着缓冲一起丢。
 * 所以这里按项目根目录落一份只增不删的索引：每查一次就顺手把会话里新出现的记录并进来，
 * 同时补上 versionId（会话里后来才生成版本）这类后补字段。
 */
interface HistoryArchive {
  root: string
  updatedAt: number
  entries: ProjectFileHistoryEntry[]
}

/** 单项目上限：只保留最近的改动，避免索引无限膨胀。 */
const ARCHIVE_LIMIT = 4000

const cache = new Map<string, HistoryArchive>()

/** 新版：归档索引直接放项目目录下。 */
function archiveFile(root: string): string {
  return projectDataPath(root, 'project-history.json')
}

/** 旧版：按项目根 hash 存全局 project-history 目录，读时兼容。 */
function legacyArchiveFile(root: string): string {
  const key = createHash('sha1').update(root).digest('hex').slice(0, 16)
  return userDataPath('project-history', `${key}.json`)
}

function isEntry(value: unknown): value is ProjectFileHistoryEntry {
  if (!value || typeof value !== 'object') {
    return false
  }
  const entry = value as Partial<ProjectFileHistoryEntry>
  return typeof entry.id === 'string' && typeof entry.path === 'string'
}

function load(root: string): HistoryArchive {
  const cached = cache.get(root)
  if (cached) {
    return cached
  }
  // 新路径没有时回退旧位置：迁移未完成仍能读到既有归档。
  const raw =
    readJson<Partial<HistoryArchive> | null>(archiveFile(root), null) ??
    readJson<Partial<HistoryArchive> | null>(legacyArchiveFile(root), null)
  const archive: HistoryArchive = {
    root,
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
    entries: Array.isArray(raw?.entries) ? raw.entries.filter(isEntry) : []
  }
  cache.set(root, archive)
  return archive
}

function save(root: string, entries: ProjectFileHistoryEntry[]): void {
  const next: HistoryArchive = { root, updatedAt: Date.now(), entries }
  cache.set(root, next)
  try {
    writeJson(archiveFile(root), next)
  } catch {
    // 归档写盘失败不影响本次查询：内存里这份仍然可用。
  }
}

/**
 * 把本次从会话里扫到的记录并进归档，返回归档全量（按时间倒序）。
 * 扫不到的老记录继续留在归档里；扫得到的以本次任务级问答为准回填。
 */
export function mergeFileHistory(
  root: string,
  fresh: ProjectFileHistoryEntry[]
): ProjectFileHistoryEntry[] {
  const archive = load(root)
  if (fresh.length === 0) {
    return archive.entries
  }
  const byId = new Map(archive.entries.map((entry) => [entry.id, entry]))
  let changed = false
  for (const entry of fresh) {
    const previous = byId.get(entry.id)
    if (!previous) {
      byId.set(entry.id, entry)
      changed = true
      continue
    }
    // 后补的 versionId / intent / 问答是新增信息，要回填到归档里。
    // 会话还能扫到时，问答以本轮重新归并的「任务记录」为准：问题取最初提问、
    // 回答取最终回答、at 取最终修改时间，这样卡片点开才是完整写入问答。
    const merged: ProjectFileHistoryEntry = {
      ...previous,
      at: entry.at,
      versionId: previous.versionId ?? entry.versionId,
      intent: previous.intent ?? entry.intent,
      reason: previous.reason ?? entry.reason,
      question: entry.question || previous.question,
      answer: entry.answer || previous.answer,
      status: entry.status,
      edits: Math.max(previous.edits, entry.edits),
      lines: entry.lines || previous.lines
    }
    if (
      merged.at !== previous.at ||
      merged.versionId !== previous.versionId ||
      merged.intent !== previous.intent ||
      merged.reason !== previous.reason ||
      merged.question !== previous.question ||
      merged.answer !== previous.answer ||
      merged.status !== previous.status
    ) {
      byId.set(entry.id, merged)
      changed = true
    }
  }
  const entries = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, ARCHIVE_LIMIT)
  if (changed || entries.length !== archive.entries.length) {
    save(root, entries)
  }
  return entries
}

/** 归档里这个文件的记录（供项目信息面板直接查，不重扫会话）。 */
export function readFileHistory(
  root: string,
  path: string,
  limit = 60
): ProjectFileHistoryEntry[] {
  return load(root)
    .entries.filter((entry) => entry.path === path)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
}

/** 项目数据被删除后清掉内存里的归档索引，下次访问重新从盘上读（此时已不存在）。 */
export function forgetProjectArchive(root: string): void {
  cache.delete(root)
}
