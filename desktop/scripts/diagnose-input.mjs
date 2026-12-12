/**
 * 诊断「输入框点不动」：连到带 --remote-debugging-port=9333 启动的应用，
 * 检查输入框中心点到底被哪个元素命中、窗口是否聚焦。
 *
 * 用法：
 *   1) 启动应用时加调试参数：electron . --remote-debugging-port=9333
 *   2) node scripts/diagnose-input.mjs
 */
const targets = await (await fetch('http://127.0.0.1:9333/json/list')).json()
const page = targets.find((t) => t.type === 'page')
if (!page) {
  console.error('没找到页面目标，确认应用带 --remote-debugging-port=9333 启动')
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
const expr = `(() => {
  const ta = document.querySelector('.composer textarea')
  if (!ta) return { error: '找不到输入框' }
  const r = ta.getBoundingClientRect()
  const x = r.left + r.width / 2, y = r.top + r.height / 2
  const hit = document.elementFromPoint(x, y)
  const stack = document.elementsFromPoint(x, y).slice(0, 6).map((e) => ({
    tag: e.tagName,
    cls: String(e.className).slice(0, 60),
    pointerEvents: getComputedStyle(e).pointerEvents,
    zIndex: getComputedStyle(e).zIndex
  }))
  const cs = getComputedStyle(ta)
  return {
    命中元素: hit ? hit.tagName + '.' + String(hit.className).slice(0, 60) : null,
    点击点: { x: Math.round(x), y: Math.round(y) },
    层级: stack,
    输入框: {
      disabled: ta.disabled,
      readOnly: ta.readOnly,
      pointerEvents: cs.pointerEvents,
      visibility: cs.visibility
    },
    窗口聚焦: document.hasFocus(),
    body类名: document.body.className
  }
})()`

const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('渲染进程无响应（主线程可能卡死）')), 5000)
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression: expr, returnByValue: true }
    }))
  })
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id === 1) { clearTimeout(timer); resolve(msg) }
  })
  ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')) })
})

const value = result.result?.result?.value
console.log(value ? JSON.stringify(value, null, 2) : JSON.stringify(result, null, 2))
ws.close()
process.exit(0)
