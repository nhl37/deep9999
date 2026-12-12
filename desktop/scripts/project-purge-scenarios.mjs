// 项目数据删除回归：node scripts/project-purge-scenarios.mjs
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import Module, { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userData = mkdtempSync(join(tmpdir(), 'deep9999-purge-'))
const require = createRequire(import.meta.url)

// project-purge.ts 依赖 electron 与 core 的运行时目录，测试时都换成临时目录。
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return { app: { getPath: () => userData } }
  }
  return originalLoad.call(this, request, parent, isMain)
}

const core = join(process.cwd(), '../../deep9999-core/src')
const bundle = join(userData, 'project-purge.cjs')
const entry = join(userData, 'entry.ts')
writeFileSync(
  entry,
  `export { projectDataUsage, purgeProjectData, clearProjectVersions } from ${JSON.stringify(
    join(process.cwd(), 'src/main/project-purge.ts')
  )}\n` + `export { configureRuntime, projectDirName } from ${JSON.stringify(join(core, 'store.ts'))}\n`,
  'utf8'
)
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  external: ['electron'],
  alias: {
    '@shared': join(process.cwd(), '../packages/shared'),
    '@core': core
  },
  logLevel: 'silent'
})
const mod = require(bundle)
mod.configureRuntime({ userDataDir: userData, appPath: process.cwd() })

const checks = []
const check = (name, condition) => {
  checks.push({ name, ok: Boolean(condition) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
}

/** 造一个项目的本地数据目录。 */
function seedDataDir(root) {
  const dir = join(userData, mod.projectDirName(root))
  mkdirSync(join(dir, 'requests', 's1'), { recursive: true })
  writeFileSync(join(dir, 'sessions.json'), '[]', 'utf8')
  writeFileSync(join(dir, 'modification-log.jsonl'), '', 'utf8')
  writeFileSync(join(dir, 'requests', 's1', 'a.json'), 'x'.repeat(2048), 'utf8')
  return dir
}

/** 造一个独立版本仓库，带一条 [deep9999] 提交在 ai/deep9999 上。 */
function seedVersionRepo(root) {
  const gitDir = join(
    userData,
    'repos',
    `${createHash('sha256').update(root).digest('hex').slice(0, 16)}.git`
  )
  const run = (...args) =>
    execFileSync('git', ['--git-dir', gitDir, '--work-tree', root, ...args], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    })
  mkdirSync(join(userData, 'repos'), { recursive: true })
  execFileSync('git', ['--git-dir', gitDir, 'init', '-q'], { stdio: 'ignore' })
  run('config', 'user.name', 'deep9999')
  run('config', 'user.email', 'ai@deep9999.local')
  writeFileSync(join(root, 'a.txt'), 'v1', 'utf8')
  run('add', '-f', 'a.txt')
  run('commit', '-q', '-m', '[deep9999] demo · v1')
  run('update-ref', 'refs/heads/ai/deep9999', 'HEAD')
  return gitDir
}

const root = join(userData, 'demo-project')
mkdirSync(root, { recursive: true })

// 1. 清单：列出条目、说明与总大小
const dataDir = seedDataDir(root)
const usage = await mod.projectDataUsage(root)
check('清单目录指向项目数据目录', usage.dir === dataDir)
check('清单列出会话台账', usage.items.some((item) => item.name === 'sessions.json'))
check('清单列出请求原文目录', usage.items.some((item) => item.name === 'requests'))
check('总大小包含子目录文件', usage.totalBytes >= 2048)
check('无版本时 versionCount 为 0', usage.versionCount === 0)

// 2. 只删数据：版本仓库保留
const gitDir = seedVersionRepo(root)
check('版本仓库已就绪', existsSync(join(gitDir, 'HEAD')))
check('有版本时 versionCount > 0', (await mod.projectDataUsage(root)).versionCount > 0)
const dataOnly = await mod.purgeProjectData(root, false)
check('数据目录已删除', !existsSync(dataDir))
check('删除结果带条目数', dataOnly.removedItems >= 3)
check('未删版本时 versionsRemoved 为 false', dataOnly.versionsRemoved === false)
check('保留版本时仓库仍在', existsSync(join(gitDir, 'HEAD')))

// 3. 数据 + 版本一起删
seedDataDir(root)
const both = await mod.purgeProjectData(root, true)
check('数据与版本一起删时 versionsRemoved 为 true', both.versionsRemoved === true)
check('版本仓库已删除', !existsSync(gitDir))
check('删完后清单为空', (await mod.projectDataUsage(root)).items.length === 0)

// 4. 数据目录不存在时也不报错
const empty = await mod.purgeProjectData(root, true)
check('空目录删除不报错', empty.removedItems === 0 && empty.removedBytes === 0)

// 5. 项目在自己的 git 仓库里：只剔除本项目提交，其它项目版本保留
const repoRoot = join(userData, 'shared-repo')
const subRoot = join(repoRoot, 'sub')
mkdirSync(join(repoRoot, 'other'), { recursive: true })
mkdirSync(subRoot, { recursive: true })
const repo = (...args) =>
  execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  })
repo('init', '-q')
repo('config', 'user.name', 'deep9999')
repo('config', 'user.email', 'ai@deep9999.local')
writeFileSync(join(repoRoot, 'other', 'b.txt'), 'other', 'utf8')
repo('add', '-f', 'other/b.txt')
repo('commit', '-q', '-m', '[deep9999] 其它项目 · v1')
writeFileSync(join(subRoot, 'a.txt'), 'sub', 'utf8')
repo('add', '-f', 'sub/a.txt')
repo('commit', '-q', '-m', '[deep9999] 本项目 · v2')
repo('update-ref', 'refs/heads/ai/deep9999', 'HEAD')
repo('tag', 'ai-sub-v2')
const subUsage = await mod.projectDataUsage(subRoot)
check('子项目能认出自己的版本', subUsage.versionCount === 1)
check('子项目标记为与其它项目共用分支', subUsage.versionShared === true)
await mod.clearProjectVersions(subRoot)
check(
  '重写后分支只剩其它项目的提交',
  repo('rev-list', '--count', 'ai/deep9999').trim() === '1'
)
check('分支上的文件只剩其它项目', repo('show', '--name-only', '--format=', 'ai/deep9999').trim() === 'other/b.txt')
check('本项目 tag 已删除', repo('tag', '-l', 'ai-sub-v2').trim() === '')
check('重写后本项目看不到版本', (await mod.projectDataUsage(subRoot)).versionCount === 0)

Module._load = originalLoad
rmSync(userData, { recursive: true, force: true })
const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length) {
  process.exit(1)
}
