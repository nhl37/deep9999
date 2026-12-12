// 项目信息读写回归：node scripts/project-info-scenarios.mjs
import { build } from 'esbuild'
import Module, { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userData = mkdtempSync(join(tmpdir(), 'deep9999-info-'))
const require = createRequire(import.meta.url)

// project-info.ts 依赖 electron.app.getPath('userData')，测试时替换成临时目录。
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return { app: { getPath: () => userData } }
  }
  return originalLoad.call(this, request, parent, isMain)
}
const bundle = join(userData, 'project-info.cjs')
const entry = join(userData, 'entry.ts')
writeFileSync(
  entry,
  `export * from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/project-info.ts'))}\n` +
    `export { configureRuntime } from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/store.ts'))}\n`,
  'utf8'
)
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  external: ['electron'],
  alias: { '@shared': join(process.cwd(), '../packages/shared') },
  logLevel: 'silent'
})
const info = require(bundle)
info.configureRuntime({ userDataDir: userData, appPath: process.cwd() })

const root = join(userData, 'demo')
mkdirSync(join(root, 'src', 'main'), { recursive: true })
writeFileSync(join(root, 'src', 'main', 'auth.ts'), 'export const login = () => {}')
writeFileSync(join(root, 'README.md'), '# demo')
const filters = {
  ignorePaths: '',
  ignoreFiles: '*.map',
  includeExtensions: 'ts,md'
}
const pricing = { inputPricePerMillion: 2, cachedInputPricePerMillion: 0.04, outputPricePerMillion: 8 }

const checks = []
const check = (name, condition) => {
  checks.push({ name, ok: Boolean(condition) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
}

check('初始无项目信息', !info.hasProjectInfo(root))
const generated = await info.updateProjectInfo(root, filters, pricing)
check('自动生成清单包含源码文件', generated.content.includes('auth.ts'))
check('生成后存在项目信息', info.hasProjectInfo(root))

const written = info.appendProjectNotes(root, {
  business: ' 新增登录验证码校验，错误时提示重新获取 ',
  fileNotes: [
    { path: './src/main/auth.ts', note: ' 验证码签发与校验 ' },
    { path: 'src/main/auth.ts', note: '重复文件' },
    { path: 'src/main/index.ts', note: 'index' }
  ]
})
check('写入业务结论', written.businessAdded)
check('只写有信息量的文件备注', written.filePaths.length === 1 && written.filePaths[0] === 'src/main/auth.ts')
const infoPath = join(
  userData,
  'project-info',
  require('node:crypto').createHash('sha256').update(root).digest('hex').slice(0, 16) + '.txt'
)
let content = readFileSync(infoPath, 'utf8')
check('业务摘要段落落盘', content.includes('## 业务摘要') && content.includes('新增登录验证码校验'))
check('文件备注段落落盘', content.includes('src/main/auth.ts：验证码签发与校验'))
check('文件名可说明的备注被跳过', !content.includes('index'))

const again = info.appendProjectNotes(root, {
  business: '新增登录验证码校验，错误时提示重新获取',
  fileNotes: [{ path: 'src/main/auth.ts', note: '另一个备注' }]
})
check('重复业务结论不写入', !again.businessAdded && again.filePaths.length === 0)

const snapshot = info.projectLayoutForPrompt(root, 800)
check('提示词骨架不含业务结论（避免破坏前缀缓存）', !snapshot.includes('新增登录验证码校验'))
check('提示词快照受字符预算约束', snapshot.length <= 800)

const beforeRead = require('node:fs').statSync(infoPath).mtimeMs
const viewed = info.readProjectInfoResult(root, pricing)
check('只读查看返回现有内容', viewed.content.includes('新增登录验证码校验'))
check('只读查看不写文件', require('node:fs').statSync(infoPath).mtimeMs === beforeRead)
check('只读查看解析文件统计', viewed.fileCount === 2)
check('只读查看不单列文件备注段', !viewed.content.includes('## 文件备注'))
check('文件备注内联到树行', viewed.content.includes('auth.ts — 验证码签发与校验'))
check('只读查看保留业务摘要', viewed.content.includes('## 业务摘要'))
check('渲染版路径只出现一次（字符数更少）', viewed.characterCount < content.length)

const extrasBefore = content.slice(content.indexOf('## 业务摘要'))
await info.updateProjectInfo(root, filters, pricing)
content = readFileSync(infoPath, 'utf8')
const extrasAfter = content.slice(content.indexOf('## 业务摘要'))
check('重新生成清单保留业务记录', content.includes('新增登录验证码校验') && content.includes('验证码签发与校验'))
check('重新更新不改写 AI 段落', extrasAfter === extrasBefore)
check('读取工具能看到业务记录', info.readProjectStructure(root).includes('新增登录验证码校验'))

Module._load = originalLoad
rmSync(userData, { recursive: true, force: true })
const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length) {
  process.exit(1)
}
