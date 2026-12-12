export function formatCost(value: number): string {
  return `¥${value.toFixed(value > 0 && value < 0.0001 ? 8 : 6)}`
}

/** 卡片头部用的短金额：¥0.0597，不铺满六位小数。 */
export function formatCostShort(value: number): string {
  if (value > 0 && value < 0.0001) {
    return `¥${value.toFixed(8)}`
  }
  return `¥${value.toFixed(value >= 0.01 ? 4 : 6)}`
}

export function formatDuration(elapsedMs: number): string {
  return elapsedMs < 1000 ? `${elapsedMs}ms` : `${(elapsedMs / 1000).toFixed(1)}s`
}
