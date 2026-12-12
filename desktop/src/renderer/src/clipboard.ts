/**
 * 复制到剪贴板：优先用 Clipboard API，失败时退回 textarea + execCommand。
 *
 * 点击按钮时窗口可能还没获得焦点，或运行环境没给 clipboard-write 权限，
 * 这时 writeText 会直接 reject；兜底路径在 Electron 渲染层一直可用。
 * 返回是否真的复制成功，调用方据此给出“已复制 / 复制失败”的反馈。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 继续走兜底
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}
