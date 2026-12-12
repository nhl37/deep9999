import { readJson, userDataPath, writeJson } from '@core/store'
import { debugLog } from '@core/debug-log'

/**
 * 「未关联外部项目」提示的用户选择：按项目根记录不再提示。
 * 独立落盘，不塞进 settings，避免其它界面用旧设置快照覆盖时把选择清掉。
 */
interface ExternalPromptStore {
  version: 1
  /** 已选择「不再提示」的项目根。 */
  dismissed: string[]
}

let cache: ExternalPromptStore | null = null

function promptsFile(): string {
  return userDataPath('external-project-prompts.json')
}

function normalizeRoot(root: string): string {
  return (root ?? '').replace(/[\\/]+$/, '')
}

function load(): ExternalPromptStore {
  if (cache) {
    return cache
  }
  const raw = readJson<Partial<ExternalPromptStore>>(promptsFile(), {})
  cache = {
    version: 1,
    dismissed: Array.isArray(raw.dismissed)
      ? raw.dismissed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : []
  }
  return cache
}

export function isExternalPromptDismissed(root: string): boolean {
  const key = normalizeRoot(root)
  if (!key) {
    return false
  }
  return load().dismissed.some((item) => normalizeRoot(item) === key)
}

export function dismissExternalPrompt(root: string): void {
  const key = normalizeRoot(root)
  if (!key || isExternalPromptDismissed(key)) {
    return
  }
  const store = load()
  store.dismissed = [...store.dismissed, key]
  try {
    writeJson(promptsFile(), store)
  } catch (error) {
    // 写盘失败只影响下次是否再提示，不该阻断当前操作。
    debugLog.info(`[external-projects] 保存不再提示失败：${(error as Error).message}`)
  }
}
