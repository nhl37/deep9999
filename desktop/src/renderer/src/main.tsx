import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './monaco'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// 样式与首屏都画好后再通知主进程显示窗口（主进程会等这条消息，避免启动时先露黑底）。
// 等三帧：Wayland 下合成器把首帧真正提交到窗口表面通常比 rAF 回调晚一帧，两帧时仍可能
// 让窗口先以空表面出现一瞬。
function notifyFirstPaint(): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event('deep9999:first-paint'))
      })
    })
  })
}

if (document.readyState === 'complete') {
  notifyFirstPaint()
} else {
  window.addEventListener('load', notifyFirstPaint, { once: true })
}
