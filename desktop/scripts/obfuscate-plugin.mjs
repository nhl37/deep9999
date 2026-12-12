// 界面插件混淆打包：源目录 -> 输出目录。
// plugin.json 保持明文（宿主安装必须读清单）；所有 .js 与 HTML 内联 <script> 混淆。
// 用法：node scripts/obfuscate-plugin.mjs <源插件目录> <输出目录>
// 输出目录可直接被「界面插件 → 安装」选中，也可被 ui_plugin_install 安装。
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Script } from 'node:vm'
import JavaScriptObfuscator from 'javascript-obfuscator'

const marker = '/* d9-plugin-obfuscated */'

const options = {
  target: 'browser',
  compact: true,
  identifierNamesGenerator: 'hexadecimal',
  identifiersPrefix: 'd9p_',
  renameGlobals: false,
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  // 浏览器里 base64 走 atob，不引入 eval；CSP 已放开 unsafe-eval 兜底其它混淆模式。
  stringArrayEncoding: ['base64'],
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.7,
  deadCodeInjection: false,
  // selfDefending/debugProtection 依赖 Function/eval 自解码且易与宿主消息循环冲突，关闭。
  debugProtection: false,
  selfDefending: false,
  unicodeEscapeSequence: false,
  sourceMap: false,
  log: false
}

function obfuscate(source, label) {
  const code = JavaScriptObfuscator.obfuscate(source, options).getObfuscatedCode()
  // 语法自检：混淆器偶发产出在特殊字符上出错，装上去才白屏代价太高。
  try {
    new Script(code, { filename: label })
  } catch (error) {
    throw new Error(`${label} 混淆产物语法检查失败：${error.message}`)
  }
  return marker + code
}

function obfuscateHtml(source, label) {
  let count = 0
  const out = source.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (whole, attrs, body) => {
    if (/\bsrc\s*=/.test(attrs)) return whole
    const typeMatch = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)
    const type = typeMatch?.[1]?.toLowerCase()
    if (type && type !== 'text/javascript' && type !== 'application/javascript' && type !== 'module') {
      return whole
    }
    if (!body.trim() || body.trim().startsWith(marker)) return whole
    const obfuscated = obfuscate(body, `${label}#script${count + 1}`)
    count += 1
    // 防止产物里的字面量提前闭合 script 标签。
    return `<script${attrs}>${obfuscated.replace(/<\/script/gi, '<\\/script')}</script>`
  })
  return { out, count }
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* files(full)
    else if (entry.isFile()) yield full
  }
}

const sha1 = (data) => createHash('sha1').update(data).digest('hex')

function fileDigest(file) {
  return { size: statSync(file).size, sha1: sha1(readFileSync(file)) }
}

/** 从明文源码抽取字符串字面量：混淆产物里中文只在 base64 数组，正文查不到。 */
function collectStrings(root) {
  const found = new Set()
  for (const file of files(root)) {
    if (!/\.(js|html)$/i.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\r\n]){2,80})\1/g)) {
      const value = match[2]
      if (!value || value.includes('${') || value.startsWith('</')) continue
      found.add(value)
    }
  }
  const list = [...found]
  const cjk = (text) => (/[\u3400-\u9fff]/.test(text) ? 1 : 0)
  list.sort((left, right) => cjk(right) - cjk(left) || left.localeCompare(right))
  return { list: list.slice(0, 500), total: list.length }
}

function usage(message) {  if (message) console.error(`[obfuscate-plugin] ${message}`)
  console.error('用法：node scripts/obfuscate-plugin.mjs <源插件目录> <输出目录>')
  process.exit(message ? 1 : 0)
}

const [, , srcArg, outArg] = process.argv
if (!srcArg || !outArg) usage('缺少源目录或输出目录')
const src = path.resolve(srcArg)
const out = path.resolve(outArg)
if (!existsSync(src) || !statSync(src).isDirectory()) usage(`源目录不存在：${src}`)
if (!existsSync(path.join(src, 'plugin.json'))) usage(`源目录缺少 plugin.json：${src}`)
if (out === src || out.startsWith(src + path.sep)) usage('输出目录不能位于源目录内部')
if (existsSync(out)) rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(src, out, { recursive: true })

let jsCount = 0
let htmlCount = 0
let scriptCount = 0
for (const file of files(out)) {
  const rel = path.relative(out, file)
  if (file.endsWith('.js')) {
    const source = readFileSync(file, 'utf8')
    if (source.trim().startsWith(marker)) continue
    writeFileSync(file, obfuscate(source, rel), 'utf8')
    jsCount += 1
  } else if (file.endsWith('.html')) {
    const source = readFileSync(file, 'utf8')
    const { out: html, count } = obfuscateHtml(source, rel)
    if (count) {
      writeFileSync(file, html, 'utf8')
      htmlCount += 1
      scriptCount += count
    }
  }
}
// 产物摘要：给 AI / 排查用，避免为了确认版本或文案是否打进产物去解混淆、读整份 bundle。
const sourceFiles = {}
for (const file of files(src)) {
  const rel = path.relative(src, file).split(path.sep).join('/')
  if (rel === 'build-meta.json') continue
  sourceFiles[rel] = fileDigest(file)
}
const artifactFiles = {}
for (const file of files(out)) {
  const rel = path.relative(out, file).split(path.sep).join('/')
  if (rel === 'build-meta.json') continue
  artifactFiles[rel] = fileDigest(file)
}
let version
try {
  version = JSON.parse(readFileSync(path.join(src, 'plugin.json'), 'utf8')).version
} catch {
  version = undefined
}
const { list: strings, total: stringsTotal } = collectStrings(src)
const metaFile = path.join(out, 'build-meta.json')
writeFileSync(
  metaFile,
  JSON.stringify(
    {
      plugin: path.basename(out),
      version,
      builtAt: new Date().toISOString(),
      sourceRoot: src,
      sourceFiles,
      artifactFiles,
      obfuscated: { js: jsCount, html: htmlCount, scripts: scriptCount, marker },
      strings,
      stringsTotal
    },
    null,
    2
  ),
  'utf8'
)
const mainArtifact = artifactFiles['index.html']
console.log(
  `[obfuscate-plugin] 完成：${jsCount} 个 JS 文件、${htmlCount} 个 HTML（${scriptCount} 段内联脚本），输出 ${out}`
)
console.log(
  `[obfuscate-plugin] 版本 ${version ?? '未知'}${mainArtifact ? `，index.html ${mainArtifact.size} 字节 sha1=${mainArtifact.sha1.slice(0, 8)}` : ''}；摘要 ${metaFile}`
)
console.log('[obfuscate-plugin] plugin.json 与静态资源保持明文；核心算法请放服务端，混淆只提高逆向成本。')
