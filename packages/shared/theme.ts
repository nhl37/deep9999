import type { AppTheme } from './types'

/** 实际生效的配色，system 时按系统偏好解析。 */
export function resolveTheme(theme: AppTheme): 'dark' | 'light' {
  if (theme === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark'
  }
  return theme
}

/**
 * 窗口底色：必须与 styles.css 里 :root[data-theme='dark'] / :root 的 --bg 逐字一致。
 * 不一致时窗口 map 出来的头几帧会露出另一种底色（浅色主题启动先黑后白，像重新着色）。
 */
export const WINDOW_BACKGROUND: Record<'dark' | 'light', string> = {
  dark: '#131416',
  light: '#f7f7f8'
}

/** 主进程算窗口底色用：system 时按系统深浅色偏好解析（主进程没有 window.matchMedia）。 */
export function windowBackgroundColor(theme: AppTheme, systemPrefersDark: boolean): string {
  const resolved = theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : theme
  return WINDOW_BACKGROUND[resolved]
}

export const THEME_CHANGE_EVENT = 'deep9999:themechange'

/** 上次生效的配色缓存键：首帧渲染前据此铺底色，避免设置还没读到就先按错的主题画一帧。 */
const THEME_CACHE_KEY = 'deep9999-theme'

/** 读取上次生效的配色；读不到（首次启动 / 禁用存储）返回 null。 */
export function cachedTheme(): 'dark' | 'light' | null {
  try {
    const value = localStorage.getItem(THEME_CACHE_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    return null
  }
}

/** 把配色写到 html 的 data-theme，CSS 变量按此切换，并缓存给下次启动的首帧用。 */
export function applyTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') {
    return
  }
  const resolved = resolveTheme(theme)
  document.documentElement.dataset.theme = resolved
  try {
    localStorage.setItem(THEME_CACHE_KEY, resolved)
  } catch {
    // 存储不可用只影响下次启动的首帧，不影响当前主题。
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
}

/** 跟随系统时监听系统偏好变化。返回取消监听函数。 */
export function watchSystemTheme(theme: AppTheme, onChange: () => void): () => void {
  if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
    return () => {}
  }
  const query = window.matchMedia('(prefers-color-scheme: light)')
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** 当前生效的 Monaco 主题名，从 html 的 data-theme 读，供编辑器组件被动刷新。 */
export function currentMonacoTheme(): string {
  return document.documentElement.dataset.theme === 'dark'
    ? 'deep9999-dark'
    : 'deep9999-light'
}
