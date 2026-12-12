import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  ApprovalRequest,
  BalanceAlert,
  BufferSwitchRequest,
  ChatEvent,
  ChatSendRequest,
  ChatSendResponse,
  ClickProbeResult,
  CollectedAnswer,
  CollectedAnswerInput,
  ContactSendResponse,
  ContactUploadResult,
  ContactThread,
  ExternalProjectRef,
  ClickRecordState,
  ClickReplayResult,
  ClickScript,
  ClickScriptInfo,
  GitInstallProgress,
  MenuAction,
  ModificationLogEntry,
  ModelListResult,
  OllamaDownloadState,
  OllamaProgress,
  OllamaStatus,
  PluginRoleView,
  ProjectFileChange,
  ProjectDataUsage,
  ProjectInfoUpdatedEvent,
  ProjectPurgeResult,
  ProjectState,
  PromptEntry,
  RequirementItem,
  RetrievalRecord,
  Session,
  StoredFileChange,
  TestPlanFile,
  TestPlanStep,
  TestProfileView,
  TestRunEvent,
  TestRunSummary,
  ManualGuide,
  UiPluginInfo,
  WindowApi,
  WindowControlState
} from '@shared/types'
import type { BrowserStatus } from '@shared/browser'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

// 首帧绘制完成（renderer/main.tsx 在首个 rAF 后派发）：主进程收到后才 show 窗口，
// 避免 Windows 上窗口先以黑底出现、再被页面帧覆盖。
window.addEventListener(
  'deep9999:first-paint',
  () => ipcRenderer.send('ui:first-paint'),
  { once: true }
)

const api: WindowApi = {
  balance: {
    onAlert: (callback) => subscribe<BalanceAlert>('balance:alert', callback)
  },
  retrievalBuffer: {
    list: (sessionId, projectRoot) =>
      ipcRenderer.invoke('retrievalBuffer:list', sessionId, projectRoot) as Promise<RetrievalRecord[]>
  },
  project: {
    get: () => ipcRenderer.invoke('project:get') as Promise<ProjectState>,
    open: () => ipcRenderer.invoke('project:open') as Promise<ProjectState | null>,
    switchTo: (root) => ipcRenderer.invoke('project:switch', root) as Promise<ProjectState>,
    close: (root) => ipcRenderer.invoke('project:close', root) as Promise<ProjectState>,
    readDir: (path, root) => ipcRenderer.invoke('project:readDir', path, root),
    readFile: (path, root) => ipcRenderer.invoke('project:readFile', path, root),
    readReport: (path) => ipcRenderer.invoke('project:readReport', path),
    stat: (path, root) => ipcRenderer.invoke('project:stat', path, root),
    writeFile: (path, content, root) => ipcRenderer.invoke('project:writeFile', path, content, root),
    readInfo: (root) => ipcRenderer.invoke('project:readInfo', root),
    updateInfo: (root) => ipcRenderer.invoke('project:updateInfo', root),
    distillManual: (root, question, answer) =>
      ipcRenderer.invoke('project:distillManual', root, question, answer),
    outline: (path, root) => ipcRenderer.invoke('project:outline', path, root),
    fileGraph: (path, root) => ipcRenderer.invoke('project:fileGraph', path, root),
    symbolChain: (path, symbol, root) =>
      ipcRenderer.invoke('project:symbolChain', path, symbol, root),
    fileHistory: (path, root) => ipcRenderer.invoke('project:fileHistory', path, root),
    historyAll: (root) => ipcRenderer.invoke('project:historyAll', root),
    fileBusiness: (path, root) => ipcRenderer.invoke('project:fileBusiness', path, root),
    associate: (root, target) => ipcRenderer.invoke('project:associate', root, target),
    disassociate: (root, target) => ipcRenderer.invoke('project:disassociate', root, target),
    setAssociationWritable: (root, target, writable) =>
      ipcRenderer.invoke('project:setAssociationWritable', root, target, writable),
    associateFolder: (root) => ipcRenderer.invoke('project:associateFolder', root),
    externalRefs: (root) =>
      ipcRenderer.invoke('project:externalRefs', root) as Promise<ExternalProjectRef[]>,
    associateExternal: (root, roots) =>
      ipcRenderer.invoke('project:associateExternal', root, roots) as Promise<ProjectState>,
    dismissExternalPrompt: (root) =>
      ipcRenderer.invoke('project:dismissExternalPrompt', root) as Promise<void>,
    dataUsage: (root) =>
      ipcRenderer.invoke('project:dataUsage', root) as Promise<ProjectDataUsage>,
    purgeData: (root, versions) =>
      ipcRenderer.invoke('project:purgeData', root, versions) as Promise<ProjectPurgeResult>,
    onChanged: (callback) => subscribe<ProjectState>('project:changed', callback),
    onFileChanged: (callback) => subscribe<ProjectFileChange>('project:fileChanged', callback),
    onInfoUpdated: (callback) =>
      subscribe<ProjectInfoUpdatedEvent>('project:infoUpdated', callback)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get') as Promise<AppSettings>,
    save: (next) => ipcRenderer.invoke('settings:save', next) as Promise<AppSettings>,
    onChanged: (callback) => subscribe<AppSettings>('settings:changed', callback)
  },
  requirements: {
    read: (root) =>
      ipcRenderer.invoke('requirements:read', root) as Promise<RequirementItem[]>,
    save: (root, items) =>
      ipcRenderer.invoke('requirements:save', root, items) as Promise<RequirementItem[]>,
    onChanged: (callback) => subscribe<null>('requirements:changed', callback)
  },
  projectPrompt: {
    read: (root) => ipcRenderer.invoke('projectPrompt:read', root) as Promise<string>,
    save: (root, text) =>
      ipcRenderer.invoke('projectPrompt:save', root, text) as Promise<string>
  },
  uiPlugins: {
    list: () => ipcRenderer.invoke('uiPlugins:list') as Promise<UiPluginInfo[]>,
    install: (overwrite) =>
      ipcRenderer.invoke('uiPlugins:install', overwrite === true) as Promise<UiPluginInfo[] | null>,
    installFromPath: (path, overwrite) =>
      ipcRenderer.invoke('uiPlugins:installFromPath', path, overwrite !== false) as Promise<
        UiPluginInfo[]
      >,
    createProject: () =>
      ipcRenderer.invoke('uiPlugins:createProject') as Promise<{ root: string; id: string } | null>,
    setEnabled: (id, enabled) =>
      ipcRenderer.invoke('uiPlugins:setEnabled', id, enabled) as Promise<UiPluginInfo[]>,
    remove: (id) => ipcRenderer.invoke('uiPlugins:remove', id) as Promise<UiPluginInfo[]>,
    openFolder: () => ipcRenderer.invoke('uiPlugins:openFolder') as Promise<void>,
    onChanged: (callback) => subscribe<UiPluginInfo[]>('uiPlugins:changed', callback),
    dataGet: (id, key) => ipcRenderer.invoke('uiPlugins:dataGet', id, key),
    dataSet: (id, key, value) => ipcRenderer.invoke('uiPlugins:dataSet', id, key, value),
    rolesList: (id) =>
      ipcRenderer.invoke('uiPlugins:rolesList', id) as Promise<PluginRoleView[]>,
    roleAdd: (id, role) =>
      ipcRenderer.invoke('uiPlugins:rolesAdd', id, role) as Promise<PluginRoleView>,
    roleRemove: (id, roleId) => ipcRenderer.invoke('uiPlugins:rolesRemove', id, roleId)
  },
  prompts: {
    list: () => ipcRenderer.invoke('prompts:list') as Promise<PromptEntry[]>
  },
  tests: {
    view: (root) => ipcRenderer.invoke('tests:view', root) as Promise<TestProfileView>,
    plan: (root, changedPaths) =>
      ipcRenderer.invoke('tests:plan', root, changedPaths) as Promise<{
        steps: TestPlanStep[]
        planPath: string
        hasPlanFile: boolean
      }>,
    savePlan: (root, plan) =>
      ipcRenderer.invoke('tests:savePlan', root, plan) as Promise<TestProfileView>,
    changedPaths: (root) => ipcRenderer.invoke('tests:changedPaths', root) as Promise<string[]>,
    guides: (root) =>
      ipcRenderer.invoke('tests:guides', root) as Promise<Record<string, ManualGuide>>,
    run: (root, ids) =>
      ipcRenderer.invoke('tests:run', root, ids) as Promise<TestRunSummary | null>,
    onEvent: (callback) => subscribe<TestRunEvent>('tests:event', callback)
  },
  models: {
    list: (profile) => ipcRenderer.invoke('models:list', profile) as Promise<ModelListResult>
  },
  skills: {
    list: () => ipcRenderer.invoke('skills:list'),
    tools: () => ipcRenderer.invoke('skills:tools'),
    approve: (id) => ipcRenderer.invoke('skills:approve', id),
    revoke: (id) => ipcRenderer.invoke('skills:revoke', id),
    audit: () => ipcRenderer.invoke('skills:audit'),
    openFolder: () => ipcRenderer.invoke('skills:open-folder')
  },
  ollama: {
    status: (model) => ipcRenderer.invoke('ollama:status', model) as Promise<OllamaStatus>,
    deploy: (model) => ipcRenderer.invoke('ollama:deploy', model) as Promise<OllamaStatus>,
    pullModel: (model) => ipcRenderer.invoke('ollama:pullModel', model) as Promise<OllamaStatus>,
    downloadState: () =>
      ipcRenderer.invoke('ollama:downloadState') as Promise<OllamaDownloadState>,
    cancel: () => ipcRenderer.invoke('ollama:cancel') as Promise<void>,
    onProgress: (callback) => subscribe<OllamaProgress>('ollama:progress', callback)
  },
  browser: {
    status: () => ipcRenderer.invoke('browser:status') as Promise<BrowserStatus>,
    install: () => ipcRenderer.invoke('browser:install') as Promise<BrowserStatus>,
    close: () => ipcRenderer.invoke('browser:close') as Promise<void>,
    revokeOrigin: (projectRoot, origin) =>
      ipcRenderer.invoke('browser:revokeOrigin', projectRoot, origin) as Promise<AppSettings>
  },
  sessions: {
    list: (projectRoot) =>
      ipcRenderer.invoke('sessions:list', projectRoot) as Promise<Session[]>,
    listAll: () => ipcRenderer.invoke('sessions:listAll') as Promise<Session[]>,
    get: (id) => ipcRenderer.invoke('sessions:get', id) as Promise<Session | null>,
    remove: (id) => ipcRenderer.invoke('sessions:remove', id),
    deleteQa: (id, questionAt) =>
      ipcRenderer.invoke('sessions:deleteQa', id, questionAt) as Promise<boolean>,
    archive: (id) => ipcRenderer.invoke('sessions:archive', id),
    compact: (id, reason) => ipcRenderer.invoke('sessions:compact', id, reason),
    onCompacted: (callback) => subscribe<string>('sessions:compacted', callback),
    setActive: (projectRoot, id) => ipcRenderer.invoke('sessions:setActive', projectRoot, id),
    onChanged: (callback) => subscribe<null>('sessions:changed', () => callback())
  },
  modificationLog: {
    list: (query, limit, projectRoot) =>
      ipcRenderer.invoke(
        'modificationLog:list',
        query,
        limit,
        projectRoot
      ) as Promise<ModificationLogEntry[]>,
    materialize: (id, projectRoot) =>
      ipcRenderer.invoke('modificationLog:materialize', id, projectRoot) as Promise<Session | null>
  },
  collections: {
    list: () => ipcRenderer.invoke('collections:list') as Promise<CollectedAnswer[]>,
    add: (input) =>
      ipcRenderer.invoke('collections:add', input) as Promise<CollectedAnswer[]>,
    remove: (id) => ipcRenderer.invoke('collections:remove', id) as Promise<CollectedAnswer[]>,
    onChanged: (callback) => subscribe<null>('collections:changed', () => callback())
  },
  attachments: {
    pick: (projectRoot) =>
      ipcRenderer.invoke('attachments:pick', projectRoot),
    readPaths: (paths, projectRoot) =>
      ipcRenderer.invoke('attachments:readPaths', paths, projectRoot),
    readClipboard: (projectRoot) =>
      ipcRenderer.invoke('attachments:readClipboard', projectRoot),
    readImage: (dataUrl, name) =>
      ipcRenderer.invoke('attachments:readImage', dataUrl, name)
  },
  clicks: {
    probe: () => ipcRenderer.invoke('clicks:probe') as Promise<ClickProbeResult>,
    list: (projectRoot) =>
      ipcRenderer.invoke('clicks:list', projectRoot) as Promise<ClickScriptInfo[]>,
    read: (projectRoot, path) =>
      ipcRenderer.invoke('clicks:read', projectRoot, path) as Promise<ClickScript | null>,
    startRecord: (projectRoot) =>
      ipcRenderer.invoke('clicks:record:start', projectRoot) as Promise<ClickProbeResult>,
    stopRecord: () =>
      ipcRenderer.invoke('clicks:record:stop') as Promise<ClickScriptInfo | null>,
    cancelRecord: () => ipcRenderer.invoke('clicks:record:cancel') as Promise<void>,
    setLaunch: (projectRoot, path, command, waitMs) =>
      ipcRenderer.invoke('clicks:setLaunch', projectRoot, path, command, waitMs) as Promise<
        ClickScriptInfo | null
      >,
    remove: (projectRoot, path) => ipcRenderer.invoke('clicks:remove', projectRoot, path) as Promise<void>,
    replay: (projectRoot, path) =>
      ipcRenderer.invoke('clicks:replay', projectRoot, path) as Promise<ClickReplayResult>,
    openFolder: () => ipcRenderer.invoke('clicks:openFolder') as Promise<void>,
    onRecordState: (callback) => subscribe<ClickRecordState>('clicks:recordState', callback)
  },
  chat: {
    send: (request: ChatSendRequest) =>
      ipcRenderer.invoke('chat:send', request) as Promise<ChatSendResponse>,
    cancel: (runId) => ipcRenderer.invoke('chat:cancel', runId),
    approve: (approvalId, approved, paths, scope) =>
      ipcRenderer.invoke('chat:approve', approvalId, approved, paths, scope),
    applyFileChange: (change) =>
      ipcRenderer.invoke('chat:applyFileChange', change) as Promise<StoredFileChange>,
    bufferDiff: (sessionId, focusMessageId) =>
      ipcRenderer.invoke('chat:bufferDiff', sessionId, focusMessageId ?? null),
    requestDetail: (sessionId, archiveId) =>
      ipcRenderer.invoke('chat:requestDetail', sessionId, archiveId),
    requestDiff: (sessionId) => ipcRenderer.invoke('chat:requestDiff', sessionId),
    onEvent: (callback) => subscribe<ChatEvent>('chat:event', callback),
    onApproval: (callback) => subscribe<ApprovalRequest>('chat:approval', callback),
    onBufferSwitch: (callback) => subscribe<BufferSwitchRequest>('chat:bufferSwitch', callback),
    resolveBufferSwitch: (requestId, useExisting) =>
      ipcRenderer.invoke('chat:bufferSwitchResult', requestId, useExisting) as Promise<void>
  },
  version: {
    list: (projectRoot, limit, offset) => ipcRenderer.invoke('version:list', projectRoot, limit, offset),
    get: (id) => ipcRenderer.invoke('version:get', id),
    rollback: (request) => ipcRenderer.invoke('version:rollback', request),
    rollbackSnapshot: (request) => ipcRenderer.invoke('version:rollbackSnapshot', request),
    rollbackSnapshots: (request) => ipcRenderer.invoke('version:rollbackSnapshots', request),
    compareProject: (projectRoot, versionId, scope) =>
      ipcRenderer.invoke('version:compareProject', projectRoot, versionId, scope),
    compareProjectFile: (projectRoot, versionId, path) =>
      ipcRenderer.invoke('version:compareProjectFile', projectRoot, versionId, path),
    onChanged: (callback) => subscribe<null>('version:changed', () => callback())
  },
  git: {
    status: () => ipcRenderer.invoke('git:status'),
    install: () => ipcRenderer.invoke('git:install'),
    onProgress: (callback) => subscribe<GitInstallProgress>('git:progress', callback),
    setPath: (binary) => ipcRenderer.invoke('git:setPath', binary)
  },
  debug: {
    get: () => ipcRenderer.invoke('debug:get'),
    clear: () => ipcRenderer.invoke('debug:clear'),
    setVerboseSse: (verbose) => ipcRenderer.invoke('debug:setVerboseSse', verbose),
    onLine: (callback) => subscribe<string>('debug:line', callback)
  },
  app: {
    platform: process.platform,
    versions: {
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node ?? ''
    },
    onMenu: (callback) => subscribe<MenuAction>('menu:action', callback)
  },
  contact: {
    send: (content, category, images) =>
      ipcRenderer.invoke('contact:send', content, category, images) as Promise<ContactSendResponse>,
    uploadImage: (name, mime, base64) =>
      ipcRenderer.invoke('contact:upload-image', name, mime, base64) as Promise<ContactUploadResult>,
    thread: () => ipcRenderer.invoke('contact:thread') as Promise<ContactThread>,
    onUnread: (callback) => subscribe<number>('contact:unread', callback)
  },
  windowControl: {
    state: () => ipcRenderer.invoke('window:state') as Promise<WindowControlState>,
    minimize: () => ipcRenderer.invoke('window:minimize') as Promise<void>,
    toggleMaximize: () =>
      ipcRenderer.invoke('window:toggleMaximize') as Promise<WindowControlState>,
    toggleFullScreen: () =>
      ipcRenderer.invoke('window:toggleFullScreen') as Promise<WindowControlState>,
    onState: (callback) => subscribe<WindowControlState>('window:state', callback)
  }
}

contextBridge.exposeInMainWorld('api', api)

/**
 * 页面自查专用结果桥：窗口是否全屏/最大化只有主进程知道，页面拿不到。
 * 只有自查拉起的实例（启动环境 D9_RESULT_BRIDGE=1）才暴露这个同步通道，
 * 正常运行的应用窗口不挂，避免多一个可被页面调用的主进程入口。
 */
if (process.env['D9_RESULT_BRIDGE'] === '1') {
  contextBridge.exposeInMainWorld('__d9Result', {
    getWindow: () => ipcRenderer.sendSync('result:window')
  })
}
