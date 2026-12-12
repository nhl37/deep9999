/**
 * Linux 桌面图标自注册（只对打包产物生效）。
 *
 * 背景：GNOME/KDE 的 dock、任务栏、应用网格都不是读窗口自带的 icon，而是按窗口上报的
 * WM_CLASS（X11）或 app_id（Wayland）去 XDG 应用目录里找同名 .desktop，再画它 Icon=
 * 指定的图。AppImage 里虽然带着 deep9999-desktop.desktop，但它只在包内，没进
 * ~/.local/share/applications，所以双击 AppImage 启动时系统找不到对应条目，退回
 * Adwaita 的兜底齿轮图标。
 *
 * 这里让程序每次启动自己补上这两份文件，用户不需要安装 deb/rpm，也不需要手动集成：
 * - ~/.local/share/icons/hicolor/512x512/apps/deep9999-desktop.png（从包内 build/icon.png 复制）
 * - ~/.local/share/applications/deep9999-desktop.desktop
 * 两者都写在用户目录，不需要 root。图标用绝对路径，绕开 hicolor 图标缓存。
 *
 * 文件名 deep9999-desktop 必须与 electron-builder.yml 的 StartupWMClass、以及
 * index.ts 里 app.setDesktopName 的值保持一致，否则窗口还是匹配不上。
 */
import { app } from 'electron'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** .desktop 文件名，同时也是 WM_CLASS / app_id */
const DESKTOP_ID = 'deep9999-desktop'
const DESKTOP_FILE = `${DESKTOP_ID}.desktop`
/** 图标在 hicolor 里的名字（与 .desktop 里的 Icon= 同名，绝对路径失效时的兜底） */
const ICON_NAME = `${DESKTOP_ID}.png`

function dataHome(): string {
  return process.env['XDG_DATA_HOME'] || join(homedir(), '.local/share')
}

/** 包内图标：files 里显式带了 build/icon.png，打包后在 app.asar 里也能直接读 */
function iconSource(): string {
  return join(app.getAppPath(), 'build/icon.png')
}

/**
 * 写进 Exec= 的启动命令：
 * - 双击 AppImage 时 APPIMAGE 是用户看到的那份文件，用它保证下次从启动器点开还是同一个程序
 * - linux-unpacked / 其他打包形式没有 APPIMAGE，退回可执行文件本身
 */
function execCommand(): string {
  return process.env['APPIMAGE'] || process.execPath
}

/** Desktop Entry 规范：参数含空格或引号时要整体加引号并转义 */
function quoteExec(path: string): string {
  if (!/[\s"'\\`$]/.test(path)) {
    return path
  }
  return `"${path.replace(/(["`$\\])/g, '\\$1')}"`
}

function desktopEntry(exec: string, icon: string): string {
  return (
    [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      'Name=Deep9999',
      'Comment=Deep9999 AI 编程工作台',
      `Exec=${quoteExec(exec)}`,
      `Icon=${icon}`,
      'Terminal=false',
      'Categories=Development;',
      `StartupWMClass=${DESKTOP_ID}`,
      'StartupNotify=true',
      ''
    ].join('\n')
  )
}

function sameFile(source: string, target: string): boolean {
  try {
    const a = readFileSync(source)
    const b = readFileSync(target)
    return a.length === b.length && a.equals(b)
  } catch {
    return false
  }
}

/**
 * 幂等：内容没变就不写盘，避免每次启动都触发桌面环境的目录监听。
 * 任何失败都只打日志——注册桌面图标失败不该拦着软件启动。
 */
export function ensureLinuxDesktopIntegration(): void {
  // 只有 AppImage 需要自注册：deb/rpm 安装后系统已有 /usr/share/applications 条目，
  // 再往用户目录写一份会造成重名条目、卸载后残留。
  if (process.platform !== 'linux' || !app.isPackaged || !process.env['APPIMAGE']) {
    return
  }
  try {
    const iconTarget = join(dataHome(), 'icons/hicolor/512x512/apps', ICON_NAME)
    const source = iconSource()
    if (existsSync(source)) {
      mkdirSync(dirname(iconTarget), { recursive: true })
      if (!sameFile(source, iconTarget)) {
        copyFileSync(source, iconTarget)
      }
    }

    const desktopTarget = join(dataHome(), 'applications', DESKTOP_FILE)
    // 图标落地了就用绝对路径（不受图标主题缓存影响），没落地才退回按名字查
    const content = desktopEntry(execCommand(), existsSync(iconTarget) ? iconTarget : DESKTOP_ID)
    mkdirSync(dirname(desktopTarget), { recursive: true })
    if (!existsSync(desktopTarget) || readFileSync(desktopTarget, 'utf8') !== content) {
      writeFileSync(desktopTarget, content, 'utf8')
      chmodSync(desktopTarget, 0o755)
    }
  } catch (error) {
    console.warn('[linux-desktop] 注册桌面图标失败：', error)
  }
}
