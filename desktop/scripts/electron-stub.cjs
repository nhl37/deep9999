/**
 * 场景脚本在 Node 下跑主进程模块时的 electron 桩。
 * 目的只有一个：让 `import { dialog } from 'electron'` 之类不炸，不模拟任何真实行为。
 */
const noop = function () {}
const handler = {
  get: () => new Proxy(noop, handler),
  apply: () => new Proxy(noop, handler)
}
module.exports = new Proxy(noop, handler)
