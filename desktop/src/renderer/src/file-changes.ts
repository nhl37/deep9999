import type { StoredFileChange } from '@shared/types'

/**
 * 文件修改记录的归并与取用。
 *
 * 一次回答里同一个文件可能被改多次（先补丁、后补丁、再整份写入），
 * 底层是一条一条独立记录（每条的 id = `runId:callId`）。
 * 界面上按文件归并成一行，展开才看得到每一次，
 * 否则用户看到的是三行一模一样的路径，分不清是三次修改还是重复渲染。
 */

/** 拆出文件名与所在目录：卡片上只露文件名，目录淡一档放在后面。 */
export function splitFilePath(path: string): { dir: string; name: string } {
  const normalized = path.replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  if (index < 0) {
    return { dir: '', name: normalized }
  }
  return { dir: normalized.slice(0, index), name: normalized.slice(index + 1) }
}

/** 一次修改在界面上的状态：整组已落盘 / 部分落盘 / 全部失败 / 还没落盘。 */
export type FileChangeGroupStatus = 'applied' | 'partial' | 'failed' | 'pending'

export interface FileChangeGroup {
  /** 归并键（项目根 + 相对路径），关联项目里的同名文件不会被并到一起。 */
  key: string
  path: string
  projectRoot: string
  /** 按发生顺序保存的每次修改。 */
  changes: StoredFileChange[]
  /**
   * 合并视图：本轮第一次落盘前的内容 → 最后一次落盘后的内容。
   * 「查看修改」「对比当前」「回滚」都基于它，看到的是这个文件本轮的全部变化。
   */
  merged: StoredFileChange
  status: FileChangeGroupStatus
  appliedCount: number
  failedCount: number
  pendingCount: number
}

function snapshotBefore(change: StoredFileChange): string {
  return change.snapshot?.before ?? change.oldContent
}

function snapshotAfter(change: StoredFileChange): string {
  return change.snapshot?.after ?? change.newContent
}

/**
 * 把同一文件的多次修改压成一组。
 *
 * 合并视图只取「真正落过盘」的记录作为端点：
 * 被拒绝的补丁如果留在末尾，它的 newContent 从没写进磁盘，
 * 拿它当「改后」去回滚，会把用户没同意过的内容写回文件。
 */
export function mergeFileChanges(changes: StoredFileChange[]): FileChangeGroup[] {
  const groups = new Map<string, StoredFileChange[]>()
  for (const change of changes) {
    const key = `${change.projectRoot ?? ''}::${change.path}`
    const list = groups.get(key) ?? []
    list.push(change)
    groups.set(key, list)
  }

  return [...groups.entries()].map(([key, list]) => {
    const applied = list.filter((change) => change.status === 'applied')
    const endpoints = applied.length > 0 ? applied : list
    const first = endpoints[0]
    const last = endpoints[endpoints.length - 1]
    const before = snapshotBefore(first)
    const after = snapshotAfter(last)
    const existedBefore =
      first.snapshot?.existedBefore ??
      (before.length > 0 || (first.kind === 'patch_file' && Boolean(first.edits?.length)))
    const existedAfter = last.snapshot?.existedAfter ?? after.length > 0
    const reasons = [...new Set(list.map((change) => change.reason).filter(Boolean))] as string[]
    const appliedCount = applied.length
    const failedCount = list.filter((change) => change.status === 'failed').length
    const pendingCount = list.length - appliedCount - failedCount

    const merged: StoredFileChange = {
      ...last,
      // 合并视图只用于查看/对比/回滚，不参与「补充修改」的按 id 更新，所以 id 单独标记。
      id: `${first.id}::merged`,
      path: first.path,
      oldContent: before,
      newContent: after,
      snapshot: { before, after, existedBefore, existedAfter },
      edits: list.flatMap((change) => change.edits ?? []),
      reason: reasons.length > 0 ? reasons.join('；') : undefined,
      versionId: last.versionId ?? first.versionId,
      status: appliedCount === list.length ? 'applied' : 'skipped'
    }

    const status: FileChangeGroupStatus =
      appliedCount === list.length
        ? 'applied'
        : appliedCount > 0
          ? 'partial'
          : failedCount > 0
            ? 'failed'
            : 'pending'

    return {
      key,
      path: first.path,
      projectRoot: first.projectRoot,
      changes: list,
      merged,
      status,
      appliedCount,
      failedCount,
      pendingCount
    }
  })
}

/** 按工具调用 ID 找它产生的那条修改记录（记录 id 是 `runId:callId`）。 */
export function findChangeForTool(
  changes: StoredFileChange[] | undefined,
  callId: string
): StoredFileChange | undefined {
  if (!changes?.length) {
    return undefined
  }
  return changes.find((change) => change.id === callId || change.id.endsWith(`:${callId}`))
}
