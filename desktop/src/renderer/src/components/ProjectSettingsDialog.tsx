import { useEffect, useState } from 'react'
import { Link2, LockOpen, Settings2, X } from 'lucide-react'
import type { AppSettings, ProjectAssociation } from '@shared/types'
import TestPlanSection from './TestPlanSection'
import { confirmDialog } from './ConfirmDialog'
import { tr, tfr } from '@shared/i18n'

interface ProjectSettingsDialogProps {
  projectRoot: string
  projectName: string
  settings: AppSettings
  onSettingsSaved: (settings: AppSettings) => void
  onClose: () => void
}

/** 当前项目的设置：关联项目与 AI 写权限目录。两者都只对当前项目生效。 */
export default function ProjectSettingsDialog({
  projectRoot,
  projectName,
  settings,
  onSettingsSaved,
  onClose
}: ProjectSettingsDialogProps): React.JSX.Element {
  const [associations, setAssociations] = useState<ProjectAssociation[]>([])
  const [assocBusy, setAssocBusy] = useState(false)
  const [error, setError] = useState('')
  const [scopeInput, setScopeInput] = useState('')
  const [scopes, setScopes] = useState<string[]>(
    () => settings.writeAllowPathsByProject[projectRoot] ?? []
  )

  /** 关联信息不在项目信息文件里，直接读主进程当前项目的关联列表。 */
  useEffect(() => {
    let mounted = true
    void window.api.project
      .get()
      .then((state) => {
        if (mounted) {
          setAssociations(state.activeProject?.root === projectRoot ? state.associations : [])
        }
      })
      .catch(() => {
        if (mounted) {
          setAssociations([])
        }
      })
    return () => {
      mounted = false
    }
  }, [projectRoot])

  useEffect(() => {
    setScopes(settings.writeAllowPathsByProject[projectRoot] ?? [])
  }, [settings.writeAllowPathsByProject, projectRoot])

  // 可写关联项目：白名单为空时也要在「写权限目录」里可见（实际已允许写入，只是没显式配白名单）。
  const writableAssocs = associations.filter(
    (assoc) =>
      assoc.writable &&
      !scopes.includes(assoc.name) &&
      !scopes.includes(assoc.root)
  )

  const runAssocAction = async (
    action: () => Promise<{ associations: ProjectAssociation[] } | null>
  ): Promise<void> => {
    setAssocBusy(true)
    setError('')
    try {
      const state = await action()
      if (state) {
        setAssociations(state.associations)
      }
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : String(actionError))
    } finally {
      setAssocBusy(false)
    }
  }

  /** 保存当前项目的写权限目录；清空时删除该项目键，恢复「整个项目可写」。 */
  const saveScopes = async (list: string[]): Promise<void> => {
    const map = { ...settings.writeAllowPathsByProject }
    if (list.length) {
      map[projectRoot] = list
    } else {
      delete map[projectRoot]
    }
    try {
      const saved = await window.api.settings.save({ ...settings, writeAllowPathsByProject: map })
      onSettingsSaved(saved)
      setScopes(list)
      setError('')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    }
  }

  /** 相对写法为「项目名/子路径」（当前项目或关联项目），也可直接填绝对路径。 */
  const addScope = (): void => {
    const trimmed = scopeInput.trim().replace(/\\/g, '/')
    if (!trimmed) {
      return
    }
    const absolute = trimmed.startsWith('/')
    const value = absolute
      ? `/${trimmed.replace(/^\/+|\/+$/g, '')}`
      : trimmed.replace(/^\/+|\/+$/g, '')
    if (!value || value === '/' || (!absolute && value.includes('..'))) {
      return
    }
    if (!scopes.includes(value)) {
      void saveScopes([...scopes, value])
    }
    setScopeInput('')
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal project-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label={tr('项目设置')}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div className="modal-title">
            <Settings2 size={16} />
            <span>{tr('项目设置')} · {projectName}</span>
          </div>
          <button className="icon-btn" onClick={onClose} title={tr('关闭')}>
            <X size={15} />
          </button>
        </div>

        <div className="project-settings-scroll">
          {error ? <div className="project-info-error">{error}</div> : null}

          <div className="project-info-associations">
            <div className="section-head">
              <div>
                <strong>{tr('关联项目')}</strong>
              </div>
            </div>
            {associations.length === 0 ? (
              <p className="muted small">{tr('当前项目还没有关联其他项目。')}</p>
            ) : (
              <div className="assoc-list">
                {associations.map((assoc) => (
                  <div className="assoc-row" key={assoc.root}>
                    <Link2 size={13} />
                    <div className="assoc-info" title={assoc.root}>
                      <strong>{assoc.name}</strong>
                      <span className="muted small">{assoc.root}</span>
                    </div>
                    <button
                      className={`assoc-writable${assoc.writable ? ' on' : ''}`}
                      disabled={assocBusy}
                      title={
                        assoc.writable
                          ? tr('当前可写；点击改为只读')
                          : tr('允许 AI 写入该关联项目（若配了写权限目录会一并加入）')
                      }
                      onClick={() =>
                        void runAssocAction(() =>
                          window.api.project.setAssociationWritable(
                            projectRoot,
                            assoc.root,
                            !assoc.writable
                          )
                        )
                      }
                    >
                      {assoc.writable ? tr('可写') : tr('设为可写')}
                    </button>
                    <button
                      className="assoc-remove"
                      disabled={assocBusy}
                      title={tr('取消关联（仅移除关联关系，不删除项目文件）')}
                      onClick={() => {
                        void (async () => {
                          const confirmed = await confirmDialog({
                            title: tr('取消关联'),
                            message: tfr(`取消与「${assoc.name}」的关联？不会删除任何文件。`)
                          })
                          if (!confirmed) {
                            return
                          }
                          await runAssocAction(() =>
                            window.api.project.disassociate(projectRoot, assoc.root)
                          )
                        })()
                      }}
                    >
                      {tr('取消关联')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="project-info-write-scopes">
            <strong>{tr('写权限目录')}</strong>
            <p className="muted small">
              {tr('留空=全项目可写；添加后只可写这些目录。')}
            </p>
            <div className="write-scope-add">
              <input
                className="write-scope-input"
                value={scopeInput}
                placeholder={tr('StockSearch/src/main 或 /绝对路径')}
                onChange={(event) => setScopeInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addScope()
                  }
                }}
              />
              <button className="btn" onClick={addScope} disabled={!scopeInput.trim()}>
                {tr('添加目录')}
              </button>
            </div>
            {scopes.length || writableAssocs.length ? (
              <div className="write-scope-list">
                {scopes.map((path) => (
                  <span className="write-scope-chip" key={path}>
                    <code>{path}</code>
                    <button
                      className="write-scope-remove"
                      title={tr('移除该目录')}
                      onClick={() => void saveScopes(scopes.filter((item) => item !== path))}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {writableAssocs.map((assoc) => (
                  <span
                    className="write-scope-chip writable-assoc"
                    key={`assoc:${assoc.root}`}
                    title={tfr(`关联项目「${assoc.name}」已设为可写（在上方「关联项目」里调整）`)}
                  >
                    <LockOpen size={12} />
                    <code>@{assoc.name}</code>
                  </span>
                ))}
              </div>
            ) : (
              <p className="muted small">{tr('当前项目：整个项目可写')}</p>
            )}
          </div>

          <TestPlanSection projectRoot={projectRoot} />
        </div>

        <div className="modal-foot">
          <span className="muted small">{tr('只影响当前项目；关联默认只读。')}</span>
          <div className="modal-actions">
            <button className="btn primary" onClick={onClose}>
              {tr('关闭')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
