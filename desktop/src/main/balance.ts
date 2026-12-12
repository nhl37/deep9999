import type { BalanceAlert, ModelProfile } from '@shared/types'
import { providerSpec } from '@shared/providers'
import { debugLog } from '@core/debug-log'

/** 两次余额查询的最小间隔：每次提问都查没必要，5 分钟足够及时。 */
const CHECK_INTERVAL_MS = 5 * 60_000
const TIMEOUT_MS = 8_000

let lastCheckedAt = 0
let inflight: Promise<BalanceAlert | null> | null = null

interface BalanceInfo {
  currency?: unknown
  total_balance?: unknown
}

/**
 * 查 DeepSeek 账户余额，低于报警金额时返回报警。
 *
 * 只支持 DeepSeek：其他供应商没有统一的余额接口。没填 key、报警金额为 0、
 * 网络失败都按「不报警」处理，不能因为查余额失败打断正常提问。
 */
export function checkBalanceAlert(
  profile: ModelProfile,
  limit: number
): Promise<BalanceAlert | null> {
  if (limit <= 0 || profile.provider !== 'deepseek' || !profile.apiKey.trim()) {
    return Promise.resolve(null)
  }
  if (inflight) {
    return inflight
  }
  const now = Date.now()
  if (now - lastCheckedAt < CHECK_INTERVAL_MS) {
    return Promise.resolve(null)
  }
  lastCheckedAt = now
  inflight = queryBalance(profile, limit).finally(() => {
    inflight = null
  })
  return inflight
}

async function queryBalance(
  profile: ModelProfile,
  limit: number
): Promise<BalanceAlert | null> {
  // 余额接口挂在根路径下；用户把 baseUrl 填成 .../v1 时要退回去，否则会 404。
  const baseUrl = (profile.baseUrl.trim() || providerSpec(profile.provider).baseUrl)
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '')
  try {
    const response = await fetch(`${baseUrl}/user/balance`, {
      headers: {
        Authorization: `Bearer ${profile.apiKey}`,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!response.ok) {
      debugLog.info(`[余额报警] 查询失败：HTTP ${response.status}`)
      return null
    }
    const data = (await response.json()) as {
      is_available?: unknown
      balance_infos?: unknown
    }
    const infos = Array.isArray(data.balance_infos) ? (data.balance_infos as BalanceInfo[]) : []
    const info = infos.find((item) => item.currency === 'CNY') ?? infos[0]
    const balance = Number(info?.total_balance)
    if (!Number.isFinite(balance)) {
      return null
    }
    const available = data.is_available !== false
    if (available && balance > limit) {
      return null
    }
    return {
      balance,
      limit,
      currency: typeof info?.currency === 'string' ? info.currency : 'CNY',
      available,
      checkedAt: new Date().toISOString()
    }
  } catch (error) {
    debugLog.info(
      `[余额报警] 查询异常：${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}
