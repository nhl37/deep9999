// git 环境回归：node scripts/git-env-scenarios.mjs
//
// 覆盖三件容易回归的事：
//   1. 解析顺序（手动指定 → 自带 → 系统 PATH）
//   2. 找不到 git 时是「明确报告没装」，不是抛错
//   3. 安装提示里当前系统那条被正确标出来
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userData = mkdtempSync(join(tmpdir(), 'deep9999-gitenv-'))
const require = createRequire(import.meta.url)
const bundle = join(userData, 'git-env.cjs')
const entry = join(userData, 'entry.ts')
writeFileSync(
  entry,
  `export * from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/git-env.ts'))}\n` +
    `export * from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/git-path.ts'))}\n` +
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
const gitEnv = require(bundle)
gitEnv.configureRuntime({ userDataDir: userData, appPath: process.cwd() })

let passed = 0
let failed = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    passed += 1
    console.log(`  ok  ${name}`)
  } else {
    failed += 1
    console.log(`FAIL  ${name}\n  实际 ${JSON.stringify(actual)}\n  期望 ${JSON.stringify(expected)}`)
  }
}

// 1. 系统 PATH 里的 git（本机装了才成立，没装就跳过这一组）
const pristine = process.env.PATH
const systemStatus = gitEnv.detectGitEnv()
if (systemStatus.found) {
  check('系统 git 被认成 system', [systemStatus.source, systemStatus.found], ['system', true])
  check('版本号去掉 git version 前缀', /^\d+\.\d+/.test(systemStatus.version ?? ''), true)
} else {
  console.log('  --  本机没有系统 git，跳过 system 组')
}

// 2. 自带 git 优先于系统 PATH
const bundledDir = join(userData, 'git', 'bin')
mkdirSync(bundledDir, { recursive: true })
const fakeGit = join(bundledDir, 'git')
writeFileSync(fakeGit, '#!/bin/sh\necho "git version 9.9.9-fake"\n', 'utf8')
chmodSync(fakeGit, 0o755)
check('自带优先于系统', gitEnv.detectGitEnv().source, 'bundled')
check('自带版本号读得到', gitEnv.detectGitEnv().version, '9.9.9-fake')

// 3. 手动指定覆盖自带
gitEnv.setGitOverride(fakeGit)
check('手动指定优先于自带', gitEnv.detectGitEnv().source, 'override')

// 4. 手动指定的路径不存在时回退，而不是整体不可用
gitEnv.setGitOverride(join(userData, 'nope', 'git'))
check('错误路径回退到自带', gitEnv.detectGitEnv().source, 'bundled')
gitEnv.setGitOverride(null)

// 5. 什么都没有时明确报告没装（清空 PATH，且把自带目录挪走）
const hidden = join(userData, 'git-hidden')
const { renameSync } = await import('node:fs')
renameSync(join(userData, 'git'), hidden)
process.env.PATH = ''
const missing = gitEnv.detectGitEnv()
process.env.PATH = pristine
renameSync(hidden, join(userData, 'git'))
check('没有 git 时 found=false', [missing.found, missing.version], [false, null])
check('没有 git 时不抛错且给出安装提示', missing.hints.length > 0, true)

// 6. 当前系统那条提示被标出来
const current = gitEnv.detectGitEnv().hints.filter((hint) => hint.current)
check('只有一条当前系统提示', current.length, 1)
check(
  '当前系统命中 Linux 系',
  process.platform === 'win32' ? current[0].os : current[0].needsPassword,
  process.platform === 'win32' ? 'Windows' : true
)

// 7. 非 Windows 不允许软件内安装（避免界面给出走不通的按钮）
check('非 Windows 时 canAutoInstall=false', gitEnv.detectGitEnv().canAutoInstall, process.platform === 'win32')

// 8. 下载地址拼装：镜像目录能访问时用最新版，不能时退回兜底版本。
//    这里不真的下载 45MB，只验证「挑版本 + 拼文件名」这段逻辑。
const target = await gitEnv.resolveBundledGitUrl()
check('版本号是三段数字', /^\d+\.\d+\.\d+$/.test(target.version), true)
check(
  '拼出 MinGit 包地址',
  /\/v\d+\.\d+\.\d+\.windows\.1\/MinGit-\d+\.\d+\.\d+-(64-bit|32-bit|arm64)\.zip$/.test(target.url),
  true
)

console.log(`\n${passed} 通过 / ${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
