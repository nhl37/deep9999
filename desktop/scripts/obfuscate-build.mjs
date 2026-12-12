// 发布包轻量混淆：只处理 out/main，renderer/preload 保持原样。
// 目的只是让 asar extract 后不能一眼读代码；最终仍开源，不追求抗逆向。
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import JavaScriptObfuscator from 'javascript-obfuscator'

const marker = '/* deep9999-obfuscated */'
const mainOut = path.resolve(import.meta.dirname, '..', 'out', 'main')

const options = {
  target: 'node',
  compact: true,
  identifierNamesGenerator: 'hexadecimal',
  identifiersPrefix: 'd9_',
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  // base64 编码在 Node target 下用 Buffer 解码；不启用 rc4，避免依赖 atob。
  stringArrayEncoding: ['base64'],
  // 控制流/自防御/调试保护全部关：最终开源，且这些选项容易打断 Node 动态 require。
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  selfDefending: false,
  renameGlobals: false,
  disableConsoleOutput: false, // 保留 [请求]/[缓存] 诊断日志
  sourceMap: false,
  log: false
}

async function* jsFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* jsFiles(full)
    else if (entry.isFile() && entry.name.endsWith('.js')) yield full
  }
}

let count = 0
for await (const file of jsFiles(mainOut)) {
  const source = await readFile(file, 'utf8')
  if (source.startsWith(marker)) continue
  const result = JavaScriptObfuscator.obfuscate(source, options).getObfuscatedCode()
  await writeFile(file, marker + result, 'utf8')
  console.log(`[obfuscate] ${path.relative(process.cwd(), file)} ${source.length} -> ${result.length}`)
  count++
}
console.log(`[obfuscate] done, ${count} file(s)`)
