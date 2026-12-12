import type { RequirementItem } from '@shared/types'
import { readJson, userDataPath, writeJson } from '@core/store'
import { debugLog } from '@core/debug-log'

/**
 * 需求列表：按项目分开存，独立落在 `userData/requirements.json`。
 *
 * 不再跟着 settings.json 走：设置是整份覆盖保存，任何一个界面用旧快照保存设置
 * （设置对话框、项目信息面板、关闭写入确认等）都会把需求条目一起抹掉，
 * 表现就是「记进去过，重启后列表空了」。这里每次只替换当前项目那一段，
 * 其它项目的内容原样保留，写盘失败也会抛给界面而不是静默丢弃。
 */
const MAX_ITEMS = 50
const MAX_TEXT = 500

interface RequirementStore {
  version: 1
  /** 旧版存在 settings.json 里的条目已并入本文件；置 true 后不再回看旧字段。 */
  migratedFromSettings?: boolean
  /** 最近一次写入条目的项目键：没打开项目时用它兜底，避免条目被拆到空键下。 */
  lastRoot?: string
  byProject: Record<string, RequirementItem[]>
}

let cache: RequirementStore | null = null

function requirementsFile(): string {
  return userDataPath('requirements.json')
}

/** 归一化一份条目数组：丢掉没有正文的，超长的截断，按上限截取。 */
function normalizeItems(raw: unknown): RequirementItem[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const items: RequirementItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const row = entry as Partial<RequirementItem>
    const text = typeof row.text === 'string' ? row.text.trim() : ''
    if (!text) {
      continue
    }
    items.push({
      id: typeof row.id === 'string' && row.id ? row.id : `${Date.now()}-${items.length}`,
      text: text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text,
      createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0
    })
    if (items.length >= MAX_ITEMS) {
      break
    }
  }
  return items
}

function totalOf(store: RequirementStore): number {
  return Object.values(store.byProject).reduce((sum, list) => sum + list.length, 0)
}

function load(): RequirementStore {
  if (cache) {
    return cache
  }
  const raw = readJson<unknown>(requirementsFile(), null)
  const store: RequirementStore = { version: 1, byProject: {} }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const value = raw as Record<string, unknown>
    store.migratedFromSettings = value.migratedFromSettings === true
    store.lastRoot = typeof value.lastRoot === 'string' && value.lastRoot ? value.lastRoot : undefined
    const byProject = value.byProject
    if (byProject && typeof byProject === 'object' && !Array.isArray(byProject)) {
      for (const [root, items] of Object.entries(byProject as Record<string, unknown>)) {
        const list = normalizeItems(items)
        if (list.length > 0) {
          store.byProject[root] = list
        }
      }
    }
  }
  cache = store
  debugLog.info(
    `[需求列表] 读盘 ${requirementsFile()}：${Object.keys(store.byProject).length} 个项目 / ${totalOf(store)} 条`
  )
  return store
}

function persist(): void {
  if (!cache) {
    return
  }
  try {
    writeJson(requirementsFile(), cache)
  } catch (error) {
    // 写盘失败必须让界面看见：上一版就是静默失败，重启后无从判断。
    const detail = error instanceof Error ? error.message : String(error)
    debugLog.info(`[需求列表] 写盘失败：${detail}`)
    throw new Error(`需求列表保存失败：${detail}`)
  }
  debugLog.info(
    `[需求列表] 写盘 ${requirementsFile()}：${Object.keys(cache.byProject).length} 个项目 / ${totalOf(cache)} 条`
  )
}

/** 项目根比较用：去掉尾部分隔符，避免同一个项目因为写法不同而互相看不到。 */
function normalizeRoot(root: string): string {
  return root.replace(/[\\/]+$/, '')
}

/** 读某个项目的条目；`root` 为空字符串表示「未打开项目」。 */
export function listRequirements(root: string): RequirementItem[] {
  const store = load()
  const copy = (list: RequirementItem[]): RequirementItem[] => list.map((item) => ({ ...item }))
  const direct = store.byProject[root]
  if (direct) {
    debugLog.info(`[需求列表] 读取项目 ${root || '(未打开项目)'}：${direct.length} 条`)
    return copy(direct)
  }
  const target = normalizeRoot(root)
  for (const [key, list] of Object.entries(store.byProject)) {
    if (normalizeRoot(key) === target) {
      debugLog.info(`[需求列表] 键尾部分隔符不一致，按 ${key} 取到 ${list.length} 条`)
      return copy(list)
    }
  }
  // 没打开项目时回最近写入的一段：重启后项目尚未恢复也能看到上次的条目。
  if (!root) {
    const last = store.lastRoot ? store.byProject[store.lastRoot] : undefined
    if (last) {
      debugLog.info(`[需求列表] 未打开项目，按最近写入 ${store.lastRoot} 取到 ${last.length} 条`)
      return copy(last)
    }
  }
  // 不再按「文件里只有一段」回退：那会把别的项目的条目显示到当前项目上。
  // 关联项目之间共享条目由 listRequirementsGroup 按关联组处理。
  debugLog.info(
    `[需求列表] 读取项目 ${root || '(未打开项目)'}：0 条（文件里有 ${Object.keys(store.byProject).length} 段）`
  )
  return []
}

/** 覆盖某个项目的条目：空列表直接删键，文件里不留空数组。 */
export function saveRequirements(root: string, items: unknown): RequirementItem[] {
  const store = load()
  const list = normalizeItems(items)
  // 没打开项目时写回最近一段，避免把条目拆到空键下、下次打开项目就看不到。
  const key = !root && store.lastRoot && store.byProject[store.lastRoot] ? store.lastRoot : root
  if (list.length === 0) {
    delete store.byProject[key]
  } else {
    store.byProject[key] = list
    store.lastRoot = key
  }
  persist()
  debugLog.info(`[需求列表] 保存项目 ${key || '(未打开项目)'}：${list.length} 条`)
  return list.map((item) => ({ ...item }))
}

/**
 * 把旧版存在 settings.json 里的条目并入本文件：只增不减，并标记已迁移。
 * 返回是否发生过迁移，调用方据此决定要不要清空设置里的旧字段。
 */
export function migrateFromSettings(
  legacy: Record<string, RequirementItem[]> | undefined
): boolean {
  const store = load()
  if (store.migratedFromSettings) {
    return false
  }
  let added = 0
  for (const [root, items] of Object.entries(legacy ?? {})) {
    const merged = [...(store.byProject[root] ?? [])]
    for (const item of normalizeItems(items)) {
      if (!merged.some((row) => row.text === item.text)) {
        merged.push(item)
        added += 1
      }
    }
    if (merged.length > 0) {
      store.byProject[root] = merged.slice(0, MAX_ITEMS)
    }
  }
  store.migratedFromSettings = true
  persist()
  debugLog.info(`[需求列表] 从设置迁移 ${added} 条`)
  return true
}

/** 归一化组内项目根：去空、去重（忽略尾部分隔符差异），保持传入顺序。 */
function normalizeGroupRoots(roots: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of Array.isArray(roots) ? roots : []) {
    if (typeof raw !== 'string') {
      continue
    }
    const value = raw.trim()
    const key = normalizeRoot(value)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(value)
  }
  return result
}

/** 项目根在文件里实际使用的键（兼容尾部分隔符写法不一致）。 */
function keyOf(store: RequirementStore, root: string): string | null {
  if (store.byProject[root]) {
    return root
  }
  const target = normalizeRoot(root)
  for (const key of Object.keys(store.byProject)) {
    if (normalizeRoot(key) === target) {
      return key
    }
  }
  return null
}

/** 组内已经有数据的那几段，按传入顺序排列，键去重。 */
function groupSegments(
  store: RequirementStore,
  roots: string[]
): Array<[string, RequirementItem[]]> {
  const segments: Array<[string, RequirementItem[]]> = []
  const seen = new Set<string>()
  for (const root of roots) {
    const key = keyOf(store, root)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    segments.push([key, store.byProject[key]])
  }
  return segments
}

/** 合并多段：按正文去重，新条目在前，超上限截掉最早的。 */
function mergeItems(lists: RequirementItem[][]): RequirementItem[] {
  const merged: RequirementItem[] = []
  for (const list of lists) {
    for (const item of list) {
      if (merged.some((row) => row.text === item.text)) {
        continue
      }
      merged.push({ ...item })
    }
  }
  merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  return merged.slice(0, MAX_ITEMS)
}

/**
 * 关联组代表键：优先最近写入的那段，其次组内已有数据的第一个键，都没有才用组内第一个根。
 * 组内共享一份条目，写盘只落在代表键上。
 */
function resolveGroupKey(
  store: RequirementStore,
  roots: string[],
  segments: Array<[string, RequirementItem[]]>
): string {
  const lastRoot = store.lastRoot
  if (lastRoot) {
    const hit = segments.find(([key]) => normalizeRoot(key) === normalizeRoot(lastRoot))
    if (hit) {
      return hit[0]
    }
  }
  if (segments.length > 0) {
    return segments[0][0]
  }
  return roots[0] ?? ''
}

/**
 * 读一个关联组的条目：组内各项目共享同一份。
 * 组内有多段（关联前各自记过）时合并去重并落成一段，否则删掉的条目会从另一段复活。
 */
export function listRequirementsGroup(roots: string[]): RequirementItem[] {
  const group = normalizeGroupRoots(roots)
  if (group.length === 0) {
    return listRequirements('')
  }
  const store = load()
  const segments = groupSegments(store, group)
  const copy = (list: RequirementItem[]): RequirementItem[] => list.map((item) => ({ ...item }))
  if (segments.length <= 1) {
    const list = segments[0]?.[1] ?? []
    debugLog.info(`[需求列表] 读取关联组（${group.length} 个项目）：${list.length} 条`)
    return copy(list)
  }
  const merged = mergeItems(segments.map(([, list]) => list))
  const key = resolveGroupKey(store, group, segments)
  for (const [other] of segments) {
    if (other !== key) {
      delete store.byProject[other]
    }
  }
  if (merged.length > 0) {
    store.byProject[key] = merged
    store.lastRoot = key
  } else {
    delete store.byProject[key]
  }
  try {
    persist()
  } catch (error) {
    // 收敛失败不影响本次读取：条目还在内存里，下次保存会再试一次。
    const detail = error instanceof Error ? error.message : String(error)
    debugLog.info(`[需求列表] 关联组收敛写盘失败：${detail}`)
  }
  debugLog.info(`[需求列表] 关联组多段合并 ${segments.length} → 1：${merged.length} 条`)
  return copy(merged)
}

/** 覆盖一个关联组的条目：写代表键，组内其它键删掉。 */
export function saveRequirementsGroup(roots: string[], items: unknown): RequirementItem[] {
  const group = normalizeGroupRoots(roots)
  if (group.length === 0) {
    return saveRequirements('', items)
  }
  const store = load()
  const list = normalizeItems(items)
  const segments = groupSegments(store, group)
  const key = resolveGroupKey(store, group, segments)
  const others = segments.filter(([other]) => other !== key).map(([, other]) => other)
  // 组内其它段并入一次：读完之后才关联进来的项目，条目不会因为这次保存丢掉。
  const finalList = others.length > 0 ? mergeItems([list, ...others]) : list
  for (const [other] of segments) {
    if (other !== key) {
      delete store.byProject[other]
    }
  }
  if (finalList.length === 0) {
    delete store.byProject[key]
  } else {
    store.byProject[key] = finalList
    store.lastRoot = key
  }
  persist()
  debugLog.info(
    `[需求列表] 保存关联组（${group.length} 个项目，键 ${key || '(未打开项目)'}）：${finalList.length} 条`
  )
  return finalList.map((item) => ({ ...item }))
}

/**
 * 关联切断时把共享的那份搬到 `target`（发起切断的项目），旧组其它键删掉。
 * 目标键原来若有条目，合并去重后一起留下。
 */
export function moveRequirementsGroup(roots: string[], target: string): RequirementItem[] {
  const group = normalizeGroupRoots(roots)
  const store = load()
  const segments = groupSegments(store, group)
  const merged = mergeItems(segments.map(([, list]) => list))
  const dest =
    (target ? keyOf(store, target) : null) || target || segments[0]?.[0] || store.lastRoot || ''
  const existing = dest ? (store.byProject[dest] ?? []) : []
  const keep = existing.length > 0 ? mergeItems([existing, merged]) : merged
  for (const [key] of segments) {
    if (key !== dest) {
      delete store.byProject[key]
    }
  }
  if (dest && keep.length > 0) {
    store.byProject[dest] = keep
    store.lastRoot = dest
  } else if (dest) {
    delete store.byProject[dest]
  }
  persist()
  debugLog.info(
    `[需求列表] 关联切断：${merged.length} 条留在 ${dest || '(无目标)'}，删除 ${segments.length - (dest ? 1 : 0)} 段`
  )
  return keep.map((item) => ({ ...item }))
}
