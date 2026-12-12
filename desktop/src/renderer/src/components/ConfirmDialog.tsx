import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert, HelpCircle } from 'lucide-react'
import { tr } from '@shared/i18n'

/** 勾选列表的一项；只由 multiChoiceDialog 使用。 */
export interface ConfirmItem {
  /** 回传用的唯一标识（如项目根目录）。 */
  key: string
  label: string
  /** 第二行的补充说明（路径、判定依据等）。 */
  detail?: string
}

/** 确认框入参；message 里的 \n 会原样换行。 */
export interface ConfirmOptions {
  message: string
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  /** 第三个按钮（如「不再提示」）；只由 choiceDialog 使用。 */
  extraLabel?: string
  /** 危险操作（删除 / 回滚）：确认按钮用红色。 */
  danger?: boolean
  /** 绿色确认（如缓冲切换）：问号和确认按钮用绿色。 */
  success?: boolean
  /** 勾选列表：有值时弹窗里显示可勾选条目，默认全选。 */
  items?: ConfirmItem[]
}

/** 三按钮确认框的选择结果。 */
export type ConfirmChoice = 'confirm' | 'cancel' | 'extra'

/** 带勾选列表的选择结果；非确认时 selected 为空。 */
export interface ConfirmMultiChoice {
  choice: ConfirmChoice
  selected: string[]
}

interface PendingConfirm {
  options: ConfirmOptions
  resolve: (confirmed: boolean) => void
  /** choiceDialog 走这里；普通 confirmDialog 只用 resolve。 */
  resolveChoice?: (choice: ConfirmChoice) => void
  /** multiChoiceDialog 走这里（带勾选列表）。 */
  resolveMulti?: (value: ConfirmMultiChoice) => void
}

/** 同一时刻只显示一个确认框，后到的排队等前一个结束。 */
const queue: PendingConfirm[] = []
let current: PendingConfirm | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function advance(): void {
  current = queue.shift() ?? null
  emit()
}

/**
 * 应用内确认框，替代 window.confirm。
 *
 * 原生 confirm 是操作系统级模态：关掉后 Chromium 常把键盘焦点丢在空处，
 * 输入框点不动，必须切出窗口再切回来才恢复。换成渲染进程内的弹窗后不再触碰窗口焦点。
 *
 * 用法：`if (!(await confirmDialog('删除？'))) return`
 */
export function confirmDialog(options: ConfirmOptions | string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({
      options: typeof options === 'string' ? { message: options } : options,
      resolve
    })
    if (!current) {
      advance()
    }
  })
}

/** 三按钮确认框：确认 / 取消 / 额外按钮（如「不再提示」）。 */
export function choiceDialog(
  options: ConfirmOptions & { extraLabel: string }
): Promise<ConfirmChoice> {
  return new Promise<ConfirmChoice>((resolve) => {
    queue.push({ options, resolve: () => {}, resolveChoice: resolve })
    if (!current) {
      advance()
    }
  })
}

/**
 * 带勾选列表的三按钮确认框：用户选要处理的条目再确认。
 * 列表默认全选；取消 / 额外按钮时 selected 为空。
 */
export function multiChoiceDialog(
  options: ConfirmOptions & { extraLabel: string; items: ConfirmItem[] }
): Promise<ConfirmMultiChoice> {
  return new Promise<ConfirmMultiChoice>((resolve) => {
    queue.push({ options, resolve: () => {}, resolveMulti: resolve })
    if (!current) {
      advance()
    }
  })
}

/** 挂在 App 根节点的宿主：渲染当前确认框，处理 Enter 确认 / Esc 取消与焦点还原。 */
export function ConfirmDialogHost(): React.JSX.Element | null {
  const [pending, setPending] = useState<PendingConfirm | null>(current)
  const [selected, setSelected] = useState<string[]>([])
  const selectedRef = useRef<string[]>([])
  const confirmRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)

  /** 勾选状态同时写 ref：settle 不依赖 state，避免闭包里拿到旧值。 */
  const updateSelected = useCallback((next: string[]): void => {
    selectedRef.current = next
    setSelected(next)
  }, [])

  useEffect(() => {
    const keys = (pending?.options.items ?? []).map((item) => item.key)
    selectedRef.current = keys
    setSelected(keys)
  }, [pending])

  useEffect(() => {
    const listener = (): void => setPending(current)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const settle = useCallback((choice: ConfirmChoice): void => {
    const target = current
    current = null
    if (queue.length) {
      advance()
    } else {
      emit()
    }
    if (!target) {
      return
    }
    if (target.resolveMulti) {
      target.resolveMulti({ choice, selected: choice === 'confirm' ? selectedRef.current : [] })
    } else if (target.resolveChoice) {
      target.resolveChoice(choice)
    } else {
      target.resolve(choice === 'confirm')
    }
  }, [])

  // 打开时记住原焦点、把焦点放到确认按钮；关闭后还回去。
  useEffect(() => {
    if (!pending) {
      const previous = restoreRef.current
      restoreRef.current = null
      previous?.focus?.()
      return
    }
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    confirmRef.current?.focus()
  }, [pending])

  useEffect(() => {
    if (!pending) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        settle('cancel')
      } else if (event.key === 'Enter') {
        event.preventDefault()
        settle('confirm')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [pending, settle])

  if (!pending) {
    return null
  }

  const { options } = pending
  const title = tr(options.title ?? '确认操作')
  const items = options.items ?? []
  return (
    <div className="modal-backdrop confirm-backdrop" onClick={() => settle('cancel')}>
      <div
        className="modal confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div className="modal-title">
            {options.success ? (
              <HelpCircle size={16} className="confirm-icon-success" />
            ) : (
              <CircleAlert size={16} />
            )}
            <span>{title}</span>
          </div>
        </div>
        <div className="confirm-body">
          {options.message}
          {items.length > 0 ? (
            <div className="confirm-items">
              {items.map((item) => (
                <label key={item.key} className="confirm-item">
                  <input
                    type="checkbox"
                    checked={selected.includes(item.key)}
                    onChange={(event) =>
                      updateSelected(
                        event.target.checked
                          ? [...selected, item.key]
                          : selected.filter((key) => key !== item.key)
                      )
                    }
                  />
                  <span className="confirm-item-main">
                    <span className="confirm-item-name">{item.label}</span>
                    {item.detail ? (
                      <span className="confirm-item-detail">{item.detail}</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
          ) : null}
        </div>
        <div className="modal-foot">
          <span className="muted small">{tr('Esc 取消 · Enter 确认')}</span>
          <div className="modal-actions">
            {options.extraLabel ? (
              <button className="btn" onClick={() => settle('extra')}>
                {tr(options.extraLabel)}
              </button>
            ) : null}
            <button className="btn" onClick={() => settle('cancel')}>
              {tr(options.cancelLabel ?? '取消')}
            </button>
            <button
              ref={confirmRef}
              className={`btn ${options.danger ? 'danger' : options.success ? 'success' : 'primary'}`}
              onClick={() => settle('confirm')}
            >
              {tr(options.confirmLabel ?? '确定')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
