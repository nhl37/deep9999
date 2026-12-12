/**
 * 启动后后台维护：把静置超过一周的历史缓冲归档成修改日志。
 *
 * 用 setTimeout 让出启动关键路径，再分批扫描；每批之间再让一次事件循环，
 * 界面首帧和输入框不会被磁盘读写拖住。归档是纯本地操作，零 token。
 */
import { archiveSessionById, listAllSessions } from './sessions'
import { removeRetrievalBuffer } from './retrieval-buffers'
import { forgetActiveSession } from './settings'
import { debugLog } from '@core/debug-log'
import { BrowserWindow } from 'electron'

const AUTO_ARCHIVE_AGE_MS = 7 * 24 * 3_600_000
/** 最近更新的缓冲无论多旧都保留，避免常用缓冲被自动清掉。 */
const KEEP_RECENT_COUNT = 15
/** 单批处理的会话数：批次越小越不容易在界面上留下卡顿。 */
const BATCH_SIZE = 5

async function archiveExpired(): Promise<void> {
  const now = Date.now()
  const all = listAllSessions()
  // 按最近更新排序，最近 15 条即使超过一周也保留。
  const keepIds = new Set(
    [...all].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, KEEP_RECENT_COUNT).map((s) => s.id)
  )
  const expired = all.filter(
    (session) =>
      session.messages.length > 0 &&
      now - session.updatedAt >= AUTO_ARCHIVE_AGE_MS &&
      !keepIds.has(session.id)
  )
  if (!expired.length) {
    debugLog.info(
      `[归档扫描] 无需归档（共 ${all.length} 份，保留最近 ${keepIds.size} 份缓冲）`
    )
    return
  }
  debugLog.info(
    `[归档扫描] 发现 ${expired.length} 份超过一周且不在最近 ${KEEP_RECENT_COUNT} 条的缓冲，开始后台归档`
  )
  for (let index = 0; index < expired.length; index += BATCH_SIZE) {
    const batch = expired.slice(index, index + BATCH_SIZE)
    for (const session of batch) {
      const logId = archiveSessionById(session.id, 'auto-expired')
      if (logId) {
        forgetActiveSession(session.id)
        removeRetrievalBuffer(session.id, session.projectRoot)
        debugLog.info(`[归档] 超期缓冲 ${session.id} → 修改日志 ${logId}`)
      }
    }
    // 让出事件循环：渲染进程此时仍能正常响应输入与滚动。
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  debugLog.info(`[归档扫描] 完成，已归档 ${expired.length} 份`)
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('sessions:changed', null)
    }
  }
}

/** 在 app ready 之后调用；后台排队执行，不等待它完成。 */
export function scheduleSessionMaintenance(): void {
  setTimeout(() => {
    void archiveExpired().catch((error: unknown) => {
      debugLog.error('[归档扫描] 失败', error)
    })
  }, 5_000)
}
