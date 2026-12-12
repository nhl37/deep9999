import { useEffect, useState } from 'react'
import { currentMonacoTheme, THEME_CHANGE_EVENT } from '@shared/theme'

/** 编辑器组件用：主题切换时重新渲染，拿到新的 Monaco 主题名。 */
export function useMonacoTheme(): string {
  const [theme, setTheme] = useState(currentMonacoTheme)
  useEffect(() => {
    const update = (): void => setTheme(currentMonacoTheme())
    window.addEventListener(THEME_CHANGE_EVENT, update)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, update)
  }, [])
  return theme
}
