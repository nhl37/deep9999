/**
 * 旧版全局数据 → 项目目录的一次性迁移。
 *
 * 旧版把 sessions.json、scan-reports、requests 都放在 userData 根下，
 * 多个项目混在一起。迁移按 core 的 projectDirName 规则拆到 `<userData>/<项目目录>/`：
 * - 源文件全部保留，不做删除/重命名，失败也不影响应用继续读旧路径；
 * - 目标已存在时按 id / 文件名合并去重，不覆盖已有数据；
 * - 成功后写标记文件，后续启动直接跳过；失败只记 debugLog，下次启动按同样规则重试。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { SCAN_REPORT_FILE } from '@shared/defaults'
import { debugLog } from '@core/debug-log'
import {
  projectDataPath,
  readJson,
  userDataPath,
  writeJson
} from '@core/store'

let attempted = false

/** 标记文件只能惰性取路径：本模块在 configureRuntime 之前就会被 import。 */
function markerFile(): string {
  return userDataPath('.project-data-migrated')
}

function logFailure(stage: string, error: unknown): void {
  debugLog.info(
    `[项目数据迁移] ${stage}失败，继续兼容旧路径：${error instanceof Error ? error.message : String(error)}`
  )
}

/** 迁移会话对象的项目归属：新字段优先，旧数据从文件修改记录回填。 */
function inferProjectRoot(session: Record<string, unknown>): string | null {
  if (typeof session.projectRoot === 'string' && session.projectRoot) {
    return session.projectRoot
  }
  const messages = Array.isArray(session.messages) ? session.messages : []
  for (const message of messages) {
    if (!message || typeof message !== 'object') {
      continue
    }
    const changes = Array.isArray((message as { fileChanges?: unknown }).fileChanges)
      ? ((message as { fileChanges?: unknown[] }).fileChanges ?? [])
      : []
    for (const change of changes) {
      if (!change || typeof change !== 'object') {
        continue
      }
      const root = (change as { projectRoot?: unknown }).projectRoot
      if (typeof root === 'string' && root) {
        return root
      }
    }
  }
  return null
}

/** 读旧版全局 sessions.json，返回带项目归属的原始会话对象。 */
function legacySessions(): Array<{ session: Record<string, unknown>; root: string | null }> {
  const raw = readJson<unknown>(userDataPath('sessions.json'), [])
  if (!Array.isArray(raw)) {
    return []
  }
  const result: Array<{ session: Record<string, unknown>; root: string | null }> = []
  for (const value of raw) {
    if (!value || typeof value !== 'object') {
      continue
    }
    const session = value as Record<string, unknown>
    if (typeof session.id !== 'string' || !session.id) {
      continue
    }
    result.push({ session, root: inferProjectRoot(session) })
  }
  return result
}

/** 按 id 合并 JSON 数组：目标已有条目优先，只追加源里缺的。 */
function mergeJsonArray(
  file: string,
  source: Array<Record<string, unknown>>,
  idOf: (item: Record<string, unknown>) => string
): void {
  const raw = readJson<unknown>(file, [])
  const existing = Array.isArray(raw)
    ? raw.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    : []
  const ids = new Set(existing.map((item) => idOf(item)).filter(Boolean))
  let added = false
  for (const entry of source) {
    const id = idOf(entry)
    if (!id || ids.has(id)) {
      continue
    }
    existing.push(entry)
    ids.add(id)
    added = true
  }
  if (added || !existsSync(file)) {
    writeJson(file, existing)
  }
}

/** 源文件存在、目标不存在时才复制：迁移幂等，且不覆盖新数据。 */
function copyIfAbsent(source: string, target: string): void {
  if (!existsSync(source) || existsSync(target)) {
    return
  }
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(source, target)
}

/** 会话：按 projectRoot 分组写入各项目目录。 */
function migrateSessions(): void {
  const groups = new Map<string | null, Array<Record<string, unknown>>>()
  for (const { session, root } of legacySessions()) {
    const group = groups.get(root) ?? []
    group.push(session)
    groups.set(root, group)
  }
  for (const [root, sessions] of groups) {
    mergeJsonArray(projectDataPath(root, 'sessions.json'), sessions, (item) =>
      typeof item.id === 'string' ? item.id : ''
    )
  }
}

/** 扫描报告：旧全局报告无法判断归属，统一复制到 `_no-project`。 */
function migrateScanReports(): void {
  copyIfAbsent(
    userDataPath('scan-reports', SCAN_REPORT_FILE),
    projectDataPath(null, 'scan-reports', SCAN_REPORT_FILE)
  )
}

/** 请求原文：用旧 sessions 的 sessionId→projectRoot 映射，把会话目录搬进对应项目。 */
function migrateRequests(): void {
  const mapping = new Map<string, string | null>()
  for (const { session, root } of legacySessions()) {
    const id = typeof session.id === 'string' ? session.id : ''
    if (!id) {
      continue
    }
    mapping.set(id, root)
    // 旧目录名把 sessionId 里的非常规字符替换成了下划线，这里两套键都登记。
    mapping.set(id.replace(/[^\w-]/g, '_'), root)
  }
  const sourceRoot = userDataPath('requests')
  if (!existsSync(sourceRoot)) {
    return
  }
  for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const sessionId = entry.name
    const root = mapping.get(sessionId) ?? null
    const sourceDir = join(sourceRoot, sessionId)
    const targetDir = projectDataPath(root, 'requests', sessionId)
    for (const file of readdirSync(sourceDir, { withFileTypes: true })) {
      if (!file.isFile()) {
        continue
      }
      copyIfAbsent(join(sourceDir, file.name), join(targetDir, file.name))
    }
  }
}

/** 按行合并 JSONL：目标已有行优先，只追加源里缺的，避免重复展示。 */
function mergeJsonlLines(sourceLines: string[], target: string): void {
  const lines = sourceLines.map((line) => line.trim()).filter(Boolean)
  if (!lines.length) {
    return
  }
  const existing = existsSync(target)
    ? readFileSync(target, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : []
  const seen = new Set(existing)
  let added = false
  for (const line of lines) {
    if (seen.has(line)) {
      continue
    }
    seen.add(line)
    existing.push(line)
    added = true
  }
  if (added) {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, `${existing.join('\n')}\n`, 'utf8')
  }
}

function mergeJsonl(source: string, target: string): void {
  if (!existsSync(source)) {
    return
  }
  mergeJsonlLines(readFileSync(source, 'utf8').split('\n'), target)
}

/**
 * 修改日志：全部并进项目目录 `<userData>/<项目目录>/modification-log.jsonl`。
 *
 * - 上一版曾写到 `modification-log/<项目目录>/`，目录名就是项目目录名，直接并回去；
 * - 最早的全局 `logs/modification-log.jsonl` 每条带 projectRoot，按项目拆分；
 *   解析不出归属的脏行统一落 `_no-project`，原文保留。
 * 源文件不删除，读取端按记录 id 去重，迁移失败也不影响旧路径继续可用。
 */
function migrateModificationLog(): void {
  const legacyFeatureRoot = userDataPath('modification-log')
  if (existsSync(legacyFeatureRoot)) {
    for (const entry of readdirSync(legacyFeatureRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue
      }
      mergeJsonl(
        join(legacyFeatureRoot, entry.name, 'modification-log.jsonl'),
        userDataPath(entry.name, 'modification-log.jsonl')
      )
    }
  }
  const legacyGlobal = userDataPath('logs', 'modification-log.jsonl')
  if (!existsSync(legacyGlobal)) {
    return
  }
  const groups = new Map<string | null, string[]>()
  for (const line of readFileSync(legacyGlobal, 'utf8').split('\n')) {
    if (!line.trim()) {
      continue
    }
    let root: string | null = null
    try {
      const entry = JSON.parse(line) as { projectRoot?: unknown }
      root = typeof entry.projectRoot === 'string' && entry.projectRoot ? entry.projectRoot : null
    } catch {
      // 脏行无法判断归属，归入 _no-project
    }
    const group = groups.get(root) ?? []
    group.push(line)
    groups.set(root, group)
  }
  for (const [root, lines] of groups) {
    mergeJsonlLines(lines, projectDataPath(root, 'modification-log.jsonl'))
  }
}

/**
 * 首次访问项目数据时调用：幂等迁移旧全局数据。
 *
 * 返回 true 表示迁移已完成（或此前已完成）；false 表示本次有步骤失败，
 * 调用方应继续兼容读取旧路径。
 */
export function ensureProjectDataMigration(): boolean {
  if (attempted) {
    return existsSync(markerFile())
  }
  attempted = true
  try {
    const marker = markerFile()
    if (existsSync(marker)) {
      return true
    }
    let ok = true
    const steps: Array<[string, () => void]> = [
      ['会话', migrateSessions],
      ['扫描报告', migrateScanReports],
      ['请求原文', migrateRequests],
      ['修改日志', migrateModificationLog]
    ]
    for (const [stage, run] of steps) {
      try {
        run()
      } catch (error) {
        ok = false
        logFailure(stage, error)
      }
    }
    if (ok) {
      writeFileSync(marker, new Date().toISOString(), 'utf8')
      debugLog.info('[项目数据迁移] 完成')
    }
    return ok
  } catch (error) {
    logFailure('初始化', error)
    return false
  }
}
