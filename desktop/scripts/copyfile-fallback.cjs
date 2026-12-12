// 本机运行环境禁用了 copy_file_range 系统调用，Node 的 fs.copyFile 会直接 EPERM，
// 导致 electron-builder 拷贝 extraResources / 图标时打包中断。
// 这里用 readFile + writeFile 实现等价复制，并异步回调（同步回调会让上层 await 链提前结束）。
// 仅在打包时通过 NODE_OPTIONS 注入。
const fs = require('fs')

function copyFallback(src, dest) {
  fs.writeFileSync(dest, fs.readFileSync(src))
}

fs.copyFileSync = (src, dest) => copyFallback(src, dest)

fs.copyFile = (src, dest, flags, callback) => {
  const done = typeof flags === 'function' ? flags : callback
  setImmediate(() => {
    try {
      copyFallback(src, dest)
      done(null)
    } catch (error) {
      done(error)
    }
  })
}

if (fs.promises && fs.promises.copyFile) {
  fs.promises.copyFile = async (src, dest) => copyFallback(src, dest)
}
