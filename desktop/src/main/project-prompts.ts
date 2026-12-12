import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { debugLog } from '@core/debug-log'
import { projectDataPath } from '@core/store'

/**
 * 项目规则（原「项目提示词」）：按项目目录单独落盘，只影响当前项目。
 *
 * 不写进 settings.json：设置是整份覆盖保存，别处用旧快照保存会把项目提示词抹掉
 * （requirements.ts 已经踩过这个坑）。这里直接走项目自己的数据目录，
 * 与 sessions.json / project-info.txt 同级，删项目数据时一并清除。
 */
const MAX_PROMPT_CHARS = 8000
const cache = new Map<string, string>()

function normalizeRoot(root: string): string {
  return (root ?? '').replace(/[\\/]+$/, '')
}

function promptFile(root: string): string {
  return projectDataPath(root || null, 'system-prompt.txt')
}

function readFromDisk(root: string): string {
  const file = promptFile(root)
  try {
    if (!existsSync(file)) {
      return ''
    }
    const text = readFileSync(file, 'utf8').trim()
    return text.length > MAX_PROMPT_CHARS ? text.slice(0, MAX_PROMPT_CHARS) : text
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    debugLog.info(`[项目规则] 读取失败 ${file}：${detail}`)
    return ''
  }
}

/** 读某个项目的补充提示词；root 为空表示「未打开项目」。 */
export function readProjectPrompt(rawRoot: string): string {
  const root = normalizeRoot(rawRoot)
  if (!cache.has(root)) {
    cache.set(root, readFromDisk(root))
  }
  return cache.get(root) ?? ''
}

/** 覆盖某个项目的补充提示词；空串表示清空。写盘失败抛给界面。 */
export function saveProjectPrompt(rawRoot: string, text: unknown): string {
  const root = normalizeRoot(rawRoot)
  const value = typeof text === 'string' ? text.trim().slice(0, MAX_PROMPT_CHARS) : ''
  const file = promptFile(root)
  mkdirSync(dirname(file), { recursive: true })
  try {
    writeFileSync(file, value, 'utf8')
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    debugLog.info(`[项目规则] 写盘失败 ${file}：${detail}`)
    throw new Error(`项目规则保存失败：${detail}`)
  }
  cache.set(root, value)
  debugLog.info(`[项目规则] 保存 ${file}：${value.length} 字`)
  return value
}
