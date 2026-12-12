import type { PeakPricing } from './types'

/**
 * 高峰计价的纯函数计算。放在 shared 是因为主进程（记账）和渲染层（设置里显示
 * 「现在是什么价」）必须用同一套判断，否则界面说在高峰、账单却按平峰算。
 *
 * 只看本地时间：用户填的就是自己看到的钟点，跨时区换算会把 8 点算成别的时段。
 */

/** "08:00" / "8:00" → 当天分钟数；格式不对或越界返回 null。 */
export function parseClockMinutes(text: unknown): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (!match) {
    return null
  }
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) {
    return null
  }
  return hours * 60 + minutes
}

/**
 * 该时刻是否处于高峰。星期取 Date.getDay()（0=周日）；
 * 结束时间不晚于开始时间视为跨零点（如 22:00–02:00），按环形区间判断。
 */
export function isPeakTime(rule: PeakPricing | null | undefined, at: Date = new Date()): boolean {
  if (!rule || !rule.enabled) {
    return false
  }
  const weekdays = Array.isArray(rule.weekdays) ? rule.weekdays : []
  if (!weekdays.includes(at.getDay())) {
    return false
  }
  const now = at.getHours() * 60 + at.getMinutes()
  for (const window of Array.isArray(rule.windows) ? rule.windows : []) {
    const start = parseClockMinutes(window?.start)
    const end = parseClockMinutes(window?.end)
    if (start === null || end === null || start === end) {
      continue
    }
    if (start < end) {
      if (now >= start && now < end) {
        return true
      }
    } else if (now >= start || now < end) {
      return true
    }
  }
  return false
}

/** 该时刻的计价倍数：平峰恒为 1，高峰取配置的倍数（非法或 ≤1 也按 1）。 */
export function priceMultiplierAt(
  rule: PeakPricing | null | undefined,
  at: Date = new Date()
): number {
  if (!isPeakTime(rule, at)) {
    return 1
  }
  const multiplier = Number(rule?.multiplier)
  return Number.isFinite(multiplier) && multiplier > 1 ? multiplier : 1
}
