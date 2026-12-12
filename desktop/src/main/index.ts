import { app, BrowserWindow, Menu, dialog, nativeTheme, screen, shell } from 'electron'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { activeAuxiliaryProfiles } from '@shared/model-config'
import { windowBackgroundColor } from '@shared/theme'
import { broadcastWindowState, registerIpc, syncContactUnread } from './ipc'
import { projectService } from '@core/project'
import { configureRuntime } from '@core/store'
import { resumeOllamaDownload, ensureOllamaServiceStarted, stopOllama } from './ollama'
import { getSettings } from './settings'
import { syncUserSkills } from '@core/skills/user'
import { scheduleSessionMaintenance } from './session-maintenance'
import { ensureProjectDataMigration } from './project-data-migration'
import { browserManager } from './browser/manager'
import { installWebSocketPolyfill } from './websocket-client'
import { ensureLinuxDesktopIntegration } from './linux-desktop'
import {
  isUiPluginNavigation,
  registerUiPluginProtocol,
  registerUiPluginScheme,
  seedExamplePlugins,
  seedSystemPlugins
} from './ui-plugins'

let mainWindow: BrowserWindow | null = null

// 插件使用独立安全协议；必须在 app ready 前声明，iframe 与静态模块才能加载。
registerUiPluginScheme()

// 页面自查在主进程里连 CDP 调试端口，而主进程跑在 Electron 自带的 Node 上（没有
// Node 22 才有的全局 WebSocket）。必须在 registerIpc 之前补好：cdp.ts 是连接时才读。
installWebSocketPolyfill()

/**
 * Linux 桌面图标：dock 按窗口上报的 WM_CLASS（X11）/ app_id（Wayland）去找同名 .desktop，
 * 再画它的 Icon=。不声明时取不到名字，会回落成 Electron 默认图标。
 * - --class 决定 X11 的 WM_CLASS
 * - CHROME_DESKTOP 是 Chromium 决定 app_id / 桌面文件归属的环境变量（Electron 的
 *   app.setDesktopName 内部也是设它，但 Electron 33 的类型里没有这个 API，直接设变量）
 * 这两个值必须与 electron-builder.yml 的 StartupWMClass、linux-desktop.ts 写出的文件名
 * 三者一致。
 */
if (process.platform === 'linux') {
  process.env['CHROME_DESKTOP'] = 'deep9999-desktop.desktop'
  app.commandLine.appendSwitch('class', 'deep9999-desktop')
}

// 窗口打开动画会让窗口先用系统底色/半透明铺一帧：Windows 上是黑闪一下，Wayland/GNOME
// 上是整个窗口淡入，看起来是启动时整体暗一下再亮起来。全平台关掉窗口动画，窗口一出现
// 就是已绘制的内容。
app.commandLine.appendSwitch('wm-window-animations-disabled')

const TAKEOVER_TIMEOUT_MS = 8_000
const TAKEOVER_POLL_MS = 150

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 运行态证据：AI 排查「改了没生效」时，用这份文件比对运行版本与构建时间。
 * 缺失时 evidence 工具会明确标记 runtime=unavailable，而不是当成没问题。
 */
function writeRuntimeEvidence(): void {
  const appPath = app.getAppPath()
  const candidates = [
    appPath.endsWith('.asar') ? appPath : '',
    join(appPath, 'out', 'main', 'index.js'),
    __dirname
  ].filter(Boolean)
  let buildTime = ''
  for (const candidate of candidates) {
    try {
      const stat = statSync(candidate)
      if (stat.isFile()) {
        buildTime = stat.mtime.toISOString()
        break
      }
    } catch {
      // 候选路径不存在时继续看下一个。
    }
  }
  try {
    writeFileSync(
      join(app.getPath('userData'), 'runtime-evidence.json'),
      JSON.stringify({
        startedAt: new Date().toISOString(),
        pid: process.pid,
        execPath: process.execPath,
        appPath,
        resourcesPath: process.resourcesPath,
        isPackaged: app.isPackaged,
        version: app.getVersion(),
        electron: process.versions.electron,
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        buildTime
      })
    )
  } catch {
    // 取证文件写失败不影响启动。
  }
}

/**
 * 单实例接管：拿不到锁说明已有实例在跑，通知它退出并等锁释放，再用当前进程启动。
 * 这样再次打开软件时运行的一定是刚启动的这份构建，旧进程不会一直占着实例。
 */
async function acquireSingleInstance(): Promise<boolean> {
  if (app.requestSingleInstanceLock()) {
    return true
  }
  const deadline = Date.now() + TAKEOVER_TIMEOUT_MS
  while (Date.now() < deadline) {
    await delay(TAKEOVER_POLL_MS)
    if (app.requestSingleInstanceLock()) {
      return true
    }
  }
  return false
}

// 用户再次启动时：关闭当前实例，把单实例锁让给新进程接管。
app.on('second-instance', () => {
  app.quit()
})

/**
 * 窗口/任务栏图标：
 * - 打包后图标随 build/icon.png 一起打进 app.asar（见 electron-builder.yml 的 files）
 * - 开发时直接用源码里的 build/icon.png
 * 注意：不能读 out/icon.png，out 是 electron-vite 的构建目录，构建时会被清空。
 * Linux 下 Electron 默认会画自带的 Electron 图标，必须显式传 icon。
 */
function appIconPath(): string {
  return app.isPackaged
    ? join(app.getAppPath(), 'build/icon.png')
    : join(__dirname, '../../build/icon.png')
}

function createWindow(): BrowserWindow {
  // 启动即铺满工作区，且窗口创建尺寸就是最终尺寸：Wayland/GNOME 下「先按小尺寸 show()、
  // 再 maximize()」会播两次窗口动画并重排一次，表现为启动时整体暗一下再亮起来。一次到位
  // 就没有中间帧。minWidth/minHeight 只对小屏兜底。
  // 注意：不要用 fullscreen: true——那是系统级全屏，会盖住系统栏。真要全屏由顶栏的
  // 全屏按钮主动触发（setFullScreen）。代价：退出最大化后的还原尺寸也是工作区大小。
  const workArea = screen.getPrimaryDisplay().workArea
  const created = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    minWidth: 980,
    minHeight: 620,
    maximizable: true,
    resizable: true,
    show: false,
    // 隐藏状态下也照常出帧，show 前就能拿到首帧，避免 Windows 上空窗口先黑一帧。
    paintWhenInitiallyHidden: true,
    // 底色必须与页面 body 的 --bg 一致：写死深色时浅色主题会在窗口 map 的头几帧露出深底，
    // 再被页面帧盖成浅色，看起来像启动时重新着色一次。
    backgroundColor: windowBackgroundColor(getSettings().theme, nativeTheme.shouldUseDarkColors),
    autoHideMenuBar: true,
    title: 'www.deep9999.com',
    // 页面自身 <title> 变化时不要覆盖窗口标题
    // （renderer/index.html 里也是 www.deep9999.com，两处保持一致）
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      // APP_TEST 时窗口不显示，隐藏窗口会被 Chromium 当后台页节流：
      // 计时器被降频，页面自查可能迟迟读不到首帧，所以这里关掉节流。
      backgroundThrottling: process.env['APP_TEST'] !== '1'
    }
  })

  // Windows：先在隐藏状态下最大化。窗口显示后再放大，Windows 会把新扩出来的区域
  // 先画成黑色等重绘，看起来就是启动时黑闪一下。
  if (process.platform === 'win32') {
    created.maximize()
  }

  // APP_TEST=1 表示本进程是被页面自查拉起来的第二实例：不显示窗口，否则真实的
  // 界面窗口会弹出来并抢焦点（渲染照常进行，CDP 仍能读到页面）。
  const headlessForTest = process.env['APP_TEST'] === '1'
  // Windows 上 ready-to-show 可能先于首帧真正呈现，show 出来会有一次黑底闪现。
  // 额外等渲染进程回报首帧已绘制（main.tsx 在首个 rAF 后发送），再显示窗口；
  // 回报迟迟不来时用超时兜底，避免页面异常时窗口一直不出现。
  let readyToShow = false
  let firstPainted = false
  let shown = false
  const tryShow = (): void => {
    if (shown || headlessForTest || !readyToShow || !firstPainted) {
      return
    }
    shown = true
    // Windows 上首帧还要经 GPU 进程合成到窗口表面，等一两帧再 show，避免 map 时
    // 取不到已绘制的表面而露出黑底。
    setTimeout(
      () => {
        if (created.isDestroyed()) {
          return
        }
        created.show()
        // 尺寸已是工作区大小，这里只把窗口状态标成最大化（还原按钮/拖拽行为与系统一致），
        // 不再改变尺寸，因此不会触发重排。Wayland/GNOME 下 show() 之后窗口才被 map，
        // 紧接着调 maximize() 会被窗口管理器丢掉，所以仍等一帧。
        setTimeout(() => {
          if (!created.isDestroyed() && !created.isMaximized()) {
            created.maximize()
          }
        }, 120)
      },
      process.platform === 'win32' ? 120 : 0
    )
  }
  created.webContents.on('ipc-message', (_event, channel) => {
    if (channel === 'ui:first-paint') {
      firstPainted = true
      tryShow()
    }
  })
  created.once('ready-to-show', () => {
    readyToShow = true
    tryShow()
    setTimeout(() => {
      firstPainted = true
      tryShow()
    }, 800)
  })

  // 顶栏窗口按钮的状态回推：最大化/全屏可能是窗口管理器改的，按钮图标要跟着变。
  created.on('maximize', () => broadcastWindowState(created))
  created.on('unmaximize', () => broadcastWindowState(created))
  created.on('enter-full-screen', () => broadcastWindowState(created))
  created.on('leave-full-screen', () => broadcastWindowState(created))

  created.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  created.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && url.startsWith(devUrl)) {
      return
    }
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
  })

  // 沙箱插件只能在自己的 d9-plugin 页面内跳转，不能自导航到外部站点回传数据。
  created.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !isUiPluginNavigation(event.url)) {
      event.preventDefault()
    }
  })

  created.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'crashed' || details.reason === 'killed') {
      browserManager.shutdown()
    }
  })

  created.on('closed', () => {
    if (mainWindow === created) {
      mainWindow = null
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void created.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void created.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return created
}

function buildMenu(): Menu {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开文件夹…',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            mainWindow?.webContents.send('menu:action', 'openFolder')
          }
        },
        {
          label: '新建会话',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            mainWindow?.webContents.send('menu:action', 'newChat')
          }
        },
        { type: 'separator' },
        {
          label: '设置…',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            mainWindow?.webContents.send('menu:action', 'settings')
          }
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '联系我们',
          click: () => {
            mainWindow?.webContents.send('menu:action', 'contact')
          }
        },
        {
          label: '关于 Deep9999',
          click: () => {
            mainWindow?.webContents.send('menu:action', 'about')
          }
        }
      ]
    }
  ]
  return Menu.buildFromTemplate(template)
}

/**
 * 「联系我们」的未读同步时机：启动一次 + 每天第一次激活一次。
 *
 * <p>没有推送通道，为一条人工客服回复做秒级轮询不值当；跨天只看一个日期字符串，
 * 长挂机（开着一整天不关）也能在跨过零点后的第一次检查里拿到当天的回复。</p>
 *
 * <p>只记日期，不存消息正文：会话内容只存服务端，每次打开窗口重新拉。</p>
 */
function contactSyncFile(): string {
  return join(app.getPath('userData'), 'contact-sync.json')
}

/** 本地日期（YYYY-MM-DD）：跨天判断跟用户所在时区走，不用 UTC。 */
function localDate(): string {
  return new Date().toLocaleDateString('sv-SE')
}

function contactSyncedToday(): boolean {
  try {
    const saved = JSON.parse(readFileSync(contactSyncFile(), 'utf8')) as { lastSyncDate?: unknown }
    return saved.lastSyncDate === localDate()
  } catch {
    return false
  }
}

function markContactSynced(): void {
  try {
    mkdirSync(dirname(contactSyncFile()), { recursive: true })
    writeFileSync(contactSyncFile(), JSON.stringify({ lastSyncDate: localDate() }), 'utf8')
  } catch {
    // 写不进去只影响「今天是否已同步」的判断，下次启动会再拉一次
  }
}

async function syncContactOnce(): Promise<void> {
  await syncContactUnread()
  markContactSynced()
}

function scheduleContactDailySync(): void {
  void syncContactOnce()
  const timer = setInterval(() => {
    if (!contactSyncedToday()) {
      void syncContactOnce()
    }
  }, 60_000)
  // 后台计时器不该拖住进程退出
  timer.unref()
}

async function bootstrap(): Promise<void> {
  if (!(await acquireSingleInstance())) {
    dialog.showErrorBox(
      '无法启动 Deep9999',
      '已有一个实例正在运行，但未在 8 秒内退出。请手动关闭正在运行的 Deep9999 后再启动。'
    )
    app.exit(0)
    return
  }

  // 打包后的 AppImage 首次启动就把图标与 .desktop 写进用户目录：新机器双击即有 D9，
  // 不需要安装 deb/rpm。必须在窗口创建前完成，GNOME 才能按 app_id 找到它。
  ensureLinuxDesktopIntegration()

  await app.whenReady()
  // core 不依赖 electron：数据目录与安装目录在启动时注入一次。
  configureRuntime({
    userDataDir: app.getPath('userData'),
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath
  })
  writeRuntimeEvidence()
  // 旧版全局数据迁移到各项目目录：内部接管失败，不影响启动。
  ensureProjectDataMigration()
  // 示例插件默认装好：已存在的目录不覆盖，用户删掉后也不会再自动装回。
  seedExamplePlugins()
  // 系统默认插件：随包内置、每次启动同步、始终启用，不在插件管理列表显示。
  seedSystemPlugins()
  // 首次启动（尚无设置文件）跟随系统语言：中文系统用中文，其余用英文。
  const settings = getSettings(app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en')
  const localAuxiliary = activeAuxiliaryProfiles(settings).some(
    (profile) => profile.provider === 'ollama'
  )
  const restoredProjects = settings.openedProjects.includes(settings.recentProject ?? '')
    ? settings.openedProjects
    : [...settings.openedProjects, ...(settings.recentProject ? [settings.recentProject] : [])]
  projectService.restore(restoredProjects, settings.recentProject, settings.projectAssociations)
  syncUserSkills()
  registerUiPluginProtocol()
  registerIpc(() => mainWindow)
  Menu.setApplicationMenu(buildMenu())
  mainWindow = createWindow()
  // 跟随系统深浅色：系统偏好变化时窗口底色也要换，否则拖窗口边缘会露出旧底色。
  nativeTheme.on('updated', () => {
    if (!mainWindow || getSettings().theme !== 'system') {
      return
    }
    mainWindow.setBackgroundColor(
      windowBackgroundColor('system', nativeTheme.shouldUseDarkColors)
    )
  })
  // 界面上的「复制」按钮走 Clipboard API，需要写剪贴板权限（clipboard-sanitized-write）；
  // 其余网页权限（摄像头、定位、通知等）一律拒绝。
  mainWindow.webContents.session.setPermissionCheckHandler(
    (_wc, permission) => permission === 'clipboard-sanitized-write'
  )
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write')
  })

  // 启动后后台归档超过一周的缓冲（延迟 + 分批，不占首屏）。
  scheduleSessionMaintenance()

  // 联系我们：启动拉一次未读，之后每天第一次激活再拉（见 scheduleContactDailySync）。
  scheduleContactDailySync()

  // 上次退出时未完成的下载：自动从断点继续，进度经 ollama:progress 推给设置界面。
  void resumeOllamaDownload()
  if (localAuxiliary) {
    void ensureOllamaServiceStarted()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
    }
  })
}

void bootstrap()

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopOllama()
    app.quit()
  }
})
app.on('before-quit', () => browserManager.shutdown())

process.on('exit', () => {
  browserManager.shutdown()
  stopOllama()
})
