import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, ListPlus, Trash2, X } from 'lucide-react'
import { tr, tfr } from '@shared/i18n'
import type { RequirementItem } from '@shared/types'
import type { Toast } from '../types'

/**
 * 需求列表：随手把输入框里的一句话记成一条需求，之后点一下填回输入框。
 * 条目按项目存进设置（settings.requirementsByProject），跟其他设置一起落盘到
 * userData/settings.json：不再受渲染进程 localStorage 被清、origin 变化影响，
 * 切换项目各看各的列表。
 */
/** 旧版本的存储位置：全局一份，只用于一次性迁移。 */
const LEGACY_KEY = 'deep9999.chat.requirements'
/** 迁移标记：值就是旧 key 的原文，出问题时还能手工找回。 */
const LEGACY_MIGRATED_KEY = 'deep9999.chat.requirements.migrated'
/** 快捷记录用，条目太多反而不好找。 */
const MAX_ITEMS = 50
/** 单条需求最多保留的字符数：再长的内容不适合当备忘条目。 */
const MAX_TEXT = 500

function newId(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : String(Math.random()).slice(2)
  return `${Date.now()}-${random}`
}

/** 解析一份 JSON 数组；内容坏掉时当空列表处理，不让界面报错。 */
function parseItems(raw: string | null): RequirementItem[] {
  if (!raw) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const items: RequirementItem[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') {
        continue
      }
      const row = entry as Partial<RequirementItem>
      const text = typeof row.text === 'string' ? row.text.trim() : ''
      if (!text) {
        continue
      }
      items.push({
        id: typeof row.id === 'string' && row.id ? row.id : newId(),
        text,
        createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0
      })
    }
    return items
  } catch {
    return []
  }
}

/**
 * 取旧版 localStorage 列表：只返回一次。
 * 原文留到 migrated key（不删），原 key 移除，避免下次打开又迁移一遍。
 */
function takeLegacyItems(): RequirementItem[] {
  try {
    if (window.localStorage.getItem(LEGACY_MIGRATED_KEY) !== null) {
      return []
    }
    const raw = window.localStorage.getItem(LEGACY_KEY)
    if (!raw) {
      return []
    }
    window.localStorage.setItem(LEGACY_MIGRATED_KEY, raw)
    window.localStorage.removeItem(LEGACY_KEY)
    return parseItems(raw)
  } catch {
    return []
  }
}

interface RequirementListProps {
  /** 当前项目已有的需求条目：由上层从 requirements.json 按项目读。 */
  items: RequirementItem[]
  /** 条目是否已读取完成：没读完就迁移会把旧数据写进空列表，再被读取结果覆盖。 */
  ready: boolean
  /** 列表变更：上层负责写回设置（落盘）。 */
  onChange: (items: RequirementItem[]) => void
  /** 输入框当前内容：「记入需求」存的就是这份文本。 */
  currentText: string
  /** 选中某条需求：用它替换输入框内容。 */
  onPick: (text: string) => void
  /** 记入成功后清空输入框，方便继续记下一条。 */
  onRecorded: () => void
  onToast: (text: string, tone?: Toast['tone']) => void
}

export default function RequirementList({
  items,
  ready,
  onChange,
  currentText,
  onPick,
  onRecorded,
  onToast
}: RequirementListProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const migratedRef = useRef(false)

  /** 旧版本存在 localStorage：第一次挂载时并进当前项目，之后不再重复迁移。 */
  useEffect(() => {
    if (migratedRef.current || !ready) {
      return
    }
    migratedRef.current = true
    const legacy = takeLegacyItems()
    if (legacy.length === 0) {
      return
    }
    const merged = [...items]
    for (const item of legacy) {
      if (!merged.some((row) => row.text === item.text)) {
        merged.push(item)
      }
    }
    onChange(merged.slice(0, MAX_ITEMS))
    onToast(tfr(`已把旧版需求列表的 ${legacy.length} 条迁移到当前项目`), 'info')
  }, [ready, items, onChange, onToast])

  /** 记入当前输入框内容：去重 → 置顶 → 超上限丢最早的一条。 */
  const record = (): void => {
    // 没读完就写会把磁盘上的旧条目覆盖成一份不完整的列表。
    if (!ready) {
      return
    }
    const value = currentText.trim()
    if (!value) {
      return
    }
    const text = value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value
    if (items.some((item) => item.text === text)) {
      onToast(tr('这条需求已在列表里'), 'info')
      setOpen(true)
      return
    }
    const next = [{ id: newId(), text, createdAt: Date.now() }, ...items]
    if (next.length > MAX_ITEMS) {
      onToast(tfr(`需求列表最多 ${MAX_ITEMS} 条，最早的一条已移除`), 'info')
    }
    onChange(next.slice(0, MAX_ITEMS))
    setOpen(true)
    onRecorded()
    onToast(tr('已记入需求列表'), 'success')
  }

  /** 点某条：内容填进输入框，同时把这条从列表去掉——快捷记录，用掉即清。 */
  const pick = (item: RequirementItem): void => {
    if (!ready) {
      return
    }
    onPick(item.text)
    const next = items.filter((row) => row.id !== item.id)
    onChange(next)
    if (next.length === 0) {
      setOpen(false)
    }
    onToast(tr('已填入输入框，该条已从需求列表移除'), 'info')
  }

  const remove = (id: string): void => {
    if (!ready) {
      return
    }
    onChange(items.filter((item) => item.id !== id))
  }

  const clearAll = (): void => {
    if (!ready) {
      return
    }
    onChange([])
    onToast(tr('需求列表已清空'), 'info')
  }

  return (
    <div className="requirement-bar">
      <div className="requirement-head">
        <button
          type="button"
          className="requirement-toggle"
          title={open ? tr('收起需求列表') : tr('展开需求列表')}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {`${tr('需求列表')} (${items.length})`}
        </button>
        <button
          type="button"
          className="requirement-record"
          disabled={!ready || currentText.trim() === ''}
          title={tr('把输入框内容记入需求列表（记完清空输入框）')}
          onClick={record}
        >
          <ListPlus size={12} /> {tr('记入需求')}
        </button>
        {open && items.length > 0 ? (
          <button
            type="button"
            className="requirement-clear"
            title={tr('清空需求列表')}
            onClick={clearAll}
          >
            <Trash2 size={11} /> {tr('清空')}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="requirement-list">
          {items.length === 0 ? (
            <span className="requirement-empty">
              {ready
                ? tr('还没有需求：在输入框写一句，再点「记入需求」')
                : tr('正在读取需求列表…')}
            </span>
          ) : (
            items.map((item) => (
              <span key={item.id} className="requirement-chip" title={item.text}>
                <button
                  type="button"
                  className="requirement-text"
                  title={tr('点击填入输入框（替换当前内容，并从列表移除）')}
                  onClick={() => pick(item)}
                >
                  {item.text}
                </button>
                <button
                  type="button"
                  className="requirement-remove"
                  title={tr('删除这条需求')}
                  onClick={() => remove(item.id)}
                >
                  <X size={10} />
                </button>
              </span>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
