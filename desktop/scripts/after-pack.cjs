/**
 * electron-builder afterPack 统一入口（配置里 afterPack 只接受单个函数，不能用数组）。
 * 1) prune-locales：裁剪 Electron 语言包，只留 en-US / zh-CN
 * 2) patch-win-exe：Windows 无 Wine 时补写 exe 图标与版本信息
 */
const pruneLocales = require('./prune-locales.cjs')
const patchWinExe = require('./patch-win-exe.cjs')

module.exports = async function afterPack (context) {
  await pruneLocales(context)
  await patchWinExe(context)
}
