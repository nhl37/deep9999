import { useMemo } from 'react'
import { Columns2, FileCode2, Files, ListTree } from 'lucide-react'
import type { StoredFileChange } from '@shared/types'
import { tr } from '@shared/i18n'
import { mergeFileChanges, splitFilePath } from '../file-changes'

interface ResponseFileListProps {
  changes: StoredFileChange[]
  /**
   * 「补充修改 / 重试修改」入口已按需求隐去（列表只露文件名 + 对比按钮）。
   * 接口先留着：待处理的修改仍可从修改确认画面重新发起，恢复按钮时直接接回来即可。
   */
  onApply?: (change: StoredFileChange) => void
  onViewChange?: (change: StoredFileChange) => void
  /** 点文件名：在右侧项目信息里看这个文件（含「与其它文件的关系」图）。 */
  onShowFileInfo?: (change: StoredFileChange) => void
  onCompareCurrent?: (change: StoredFileChange, target: 'before' | 'after') => void
  /** 本条回答的 id：右侧项目信息据此只标这一轮的改动（无定位场景可不传）。 */
  messageId?: string
  /** 在右侧项目信息里定位本轮改动的这些文件。 */
  onFocusRound?: (changes: StoredFileChange[], messageId: string) => void
}

/**
 * 一次回答的文件修改列表：一行一个文件，只显示文件名和「对比改前 / 对比改后」。
 * 目录前缀、修改理由、状态标签、改动次数都不在这里出现——那些信息在对比窗口里能看到。
 */
export default function ResponseFileList({
  changes,
  messageId,
  onViewChange,
  onShowFileInfo,
  onCompareCurrent,
  onFocusRound
}: ResponseFileListProps): React.JSX.Element | null {
  // 同一个文件本轮可能被改多次：这里按文件归并成一行。
  const groups = useMemo(() => mergeFileChanges(changes), [changes])

  if (changes.length === 0) {
    return null
  }

  return (
    <section className="response-file-list" aria-label={tr('本次回答的文件修改列表')}>
      <div className="response-file-list-head">
        <span className="response-file-list-title">
          <Files size={14} />
          {tr('文件修改')}
          <span className="badge">{groups.length}</span>
        </span>
        {onFocusRound ? (
          <div className="response-file-list-head-actions">
            <button
              className="mini-btn"
              onClick={() => onFocusRound(changes, messageId ?? '')}
              title={tr('查看所有修改')}
            >
              <ListTree size={12} />
              {tr('查看所有修改')}
            </button>
          </div>
        ) : null}
      </div>
      <div className="response-file-list-body">
        {groups.map((group) => {
          const merged = group.merged
          const hasSavedContent = Boolean(merged.oldContent || merged.newContent)
          const canView = group.appliedCount > 0 && (Boolean(merged.snapshot) || hasSavedContent)
          const { name } = splitFilePath(merged.path)
          return (
            <div className="response-file-row" key={group.key}>
              <div className="response-file-top">
                <FileCode2 size={14} className="response-file-icon" />
                <div className="response-file-main">
                  <div className="response-file-title">
                    <button
                      type="button"
                      className="response-file-path response-file-path-btn"
                      title={tr('查看文件信息')}
                      onClick={() =>
                        onShowFileInfo ? onShowFileInfo(merged) : onViewChange?.(merged)
                      }
                    >
                      <span className="response-file-name">{name}</span>
                    </button>
                  </div>
                </div>
                {canView ? (
                  <div className="response-file-actions">
                    <button
                      className="mini-btn"
                      onClick={() => onCompareCurrent?.(merged, 'before')}
                      title={tr('对比改前')}
                    >
                      <Columns2 size={12} />
                      {tr('对比改前')}
                    </button>
                    <button
                      className="mini-btn"
                      onClick={() => onCompareCurrent?.(merged, 'after')}
                      title={tr('对比改后')}
                    >
                      <Columns2 size={12} />
                      {tr('对比改后')}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
