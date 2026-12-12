// electron-builder afterPack 钩子：裁剪 Electron 自带语言包，只保留中英。
// 默认 55 种 .pak 约 40MB，小语种界面可回退 en-US，删掉不影响中英用户。
const fs = require('node:fs')
const path = require('node:path')

const KEEP = new Set(['en-US.pak', 'zh-CN.pak'])

module.exports = async function pruneLocales(context) {
  // Linux/Windows: <appOutDir>/locales；macOS: <appOutDir>/Resources/locales
  const candidates = [
    path.join(context.appOutDir, 'locales'),
    path.join(context.appOutDir, 'Resources', 'locales')
  ]
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue
    let removed = 0
    for (const name of fs.readdirSync(dir)) {
      if (KEEP.has(name)) continue
      const full = path.join(dir, name)
      if (fs.statSync(full).isFile()) {
        fs.unlinkSync(full)
        removed++
      }
    }
    console.log(`[prune-locales] ${dir}: 删除 ${removed} 个，保留 ${[...KEEP].join(', ')}`)
  }
}
