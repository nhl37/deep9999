// git 版本回滚工具回归：node scripts/version-rollback-scenarios.mjs
import { build } from 'esbuild'
import Module, { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userData = mkdtempSync(join(tmpdir(), 'deep9999-gitver-'))
const require = createRequire(import.meta.url)

// core 不再依赖 electron：数据目录改由 configureRuntime 注入，测试时指向临时目录。
const entry = join(userData, 'entry.ts')
writeFileSync(
  entry,
  `export * as versions from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/git-versions.ts'))}\n` +
    `export { projectService } from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/project.ts'))}\n` +
    `export { configureRuntime } from ${JSON.stringify(join(process.cwd(), '../../deep9999-core/src/store.ts'))}\n`,
  'utf8'
)
const bundle = join(userData, 'versions.cjs')
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  external: ['electron'],
  logLevel: 'silent'
})
const { versions, projectService, configureRuntime } = require(bundle)
configureRuntime({ userDataDir: userData, appPath: process.cwd() })

const root = join(userData, 'demo')
mkdirSync(join(root, 'src'), { recursive: true })
projectService.open(root)
const fileA = 'src/app.ts'
const fileB = 'src/util.ts'
const write = (path, content) => writeFileSync(join(root, path), content, 'utf8')
const read = (path) => readFileSync(join(root, path), 'utf8')

const checks = []
const check = (name, condition) => {
  checks.push({ name, ok: Boolean(condition) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
}

// 模拟三次问答：v1 同时改两个文件，v2 改 app.ts，v3 改 util.ts。
write(fileA, 'const a = 1')
write(fileB, 'const b = 1')
const commit = (question, paths) =>
  versions.commitChanges({ projectRoot: root, sessionId: 's1', runId: null, question, kind: 'chat', paths })
const v1 = commit('第一版：初始化两个文件', [fileA, fileB])
write(fileA, 'const a = 2')
const v2 = commit('第二版：改 app', [fileA])
write(fileB, 'const b = 3')
const v3 = commit('第三版：改 util', [fileB])

check('生成了 3 个不同的 commit', [v1, v2, v3].every(Boolean) && new Set([v1, v2, v3]).size === 3)
const list = versions.listVersions(root)
check('git 里读到 3 个版本', list.length === 3)
check('最新 commit 排在最前', list[0].id === v3)

// 关键约束：项目里不能有 .git，元数据全在外部。
check('项目内没有 .git 目录', !existsSync(join(root, '.git')))
const metaDirs = readdirSync(join(userData, 'repos'))
check('外部仓库目录名以 .git 结尾', metaDirs.some((d) => d.endsWith('.git')))
const gitDirPath = join(userData, 'repos', metaDirs.find((d) => d.endsWith('.git')))

// 分支与 commit 标记
const branch = execFileSync('git', ['--git-dir', gitDirPath, 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
check('分支是 ai/deep9999', branch === 'ai/deep9999')
const subject = execFileSync('git', ['--git-dir', gitDirPath, 'log', '--format=%s', '-n', '1'], { encoding: 'utf8' })
check('commit message 带 [deep9999] 标记', subject.includes('[deep9999]'))

// 版本号解析
check('v1 解析为最早 commit', versions.resolveVersionRef(root, 'v1')?.id === v1)
check('v3 解析为最新 commit', versions.resolveVersionRef(root, 'v3')?.id === v3)
check('短 hash 可解析', versions.resolveVersionRef(root, v1.slice(0, 8))?.id === v1)
check('不存在的版本返回 null', versions.resolveVersionRef(root, 'v99') === null)

// 版本列表文本
const listText = versions.formatVersionList(root, 30)
check('列表含 v1 最早', listText.includes('v1  '))
check('列表含分支说明', listText.includes('ai/deep9999'))

// 冲突排查：回滚 v1 到修改前，v2 改过 app、v3 改过 util → 2 个后续冲突。
const insp = versions.inspectRollback(root, 'v1', 'before')
check('v1 预检存在 2 个后续冲突', insp?.conflicts.length === 2)
check('冲突路径覆盖两个文件', insp?.conflictPaths.includes(fileA) && insp?.conflictPaths.includes(fileB))
const report = versions.formatRollbackInspection(insp, 'check')
check('报告含覆盖提示', report.includes('回滚会覆盖'))
check('报告含"未执行"提示', report.includes('mode=check'))

// 限定单个文件时只报对应冲突
const inspOne = versions.inspectRollback(root, 'v1', 'before', [fileA])
check('限定 paths 只报 1 个冲突', inspOne?.conflicts.length === 1)
check('限定 paths 冲突指向 app.ts', inspOne?.conflicts[0].files[0].path === fileA)

// 已是目标状态检测：当前 util.ts 是 v3 after，回滚 v3 到 after 应 matchesTarget
const inspMatched = versions.inspectRollback(root, 'v3', 'after')
check('已是目标状态时 matchesTarget', inspMatched?.diffs.every((d) => d.matchesTarget))

// 实际回滚：v3 之前 util.ts 是 'const b = 1'
const beforeCount = versions.listVersions(root).length
const result = versions.rollbackVersion({ versionId: v3, target: 'before' }, (r, p) => {})
check('回滚恢复了 util.ts', read(fileB) === 'const b = 1')
check('回滚生成了新 commit', versions.listVersions(root).length === beforeCount + 1)
check('回滚 commit 标记为 rollback', versions.getVersion(result.rollbackVersionId)?.kind === 'rollback')

// 回滚后再次预检应显示已是目标
const afterRollback = versions.inspectRollback(root, 'v3', 'before')
check('回滚后再预检显示已是目标', afterRollback?.diffs.every((d) => d.matchesTarget))

// 删除场景：先建一个文件并提交（added），再回滚到它不存在的父版本 → 文件应被删除并提交。
const newFile = 'src/new.ts'
write(newFile, 'export const x = 1')
const added = commit('新增 new.ts', [newFile])
check('新增文件已提交', Boolean(added) && existsSync(join(root, newFile)))
const delResult = versions.rollbackVersion({ versionId: added, target: 'before' }, (r, p) => {})
check('回滚新增后文件被删除', !existsSync(join(root, newFile)))
check('删除回滚生成了新 commit', delResult.deletedPaths.includes(newFile) && delResult.rollbackVersionId !== added)

// 验证其他 AI 的未提交改动不会被误提交：写入一个未跟踪文件，不应进入版本。
write('other-ai.txt', 'from another ai')
const beforeOther = versions.listVersions(root).length
versions.commitChanges({ projectRoot: root, sessionId: 's1', runId: null, question: '只提交指定文件', kind: 'chat', paths: [fileA] })
const untracked = execFileSync('git', ['--git-dir', gitDirPath, 'ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' })
check('其他 AI 的未跟踪文件未被提交', untracked.includes('other-ai.txt'))

// ── native 场景：项目位于真实 git 仓库的子目录（monorepo 分支开发）──
// 关键约束：提交要落在该仓库，但用户的 HEAD / 暂存区 / 工作区都不能被动到。
const repoRoot = join(userData, 'realrepo')
mkdirSync(repoRoot, { recursive: true })
const g = (...args) => execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' }).trim()
g('init', '-q')
g('config', 'user.name', 'tester')
g('config', 'user.email', 'tester@example.com')
writeFileSync(join(repoRoot, 'README.md'), 'root\n', 'utf8')
g('add', '-A')
g('commit', '-q', '-m', 'init')
const mainBranch = g('symbolic-ref', '--short', 'HEAD')

const projectDir = join(repoRoot, 'app')
mkdirSync(join(projectDir, 'src'), { recursive: true })
projectService.open(projectDir)
const nFile = 'src/main.ts'
writeFileSync(join(projectDir, nFile), 'export const n = 1', 'utf8')
const nCommit = versions.commitChanges({
  projectRoot: projectDir,
  sessionId: 's2',
  runId: null,
  question: '原生仓库提交',
  kind: 'chat',
  paths: [nFile]
})
check('native 模式生成了 commit', Boolean(nCommit))
check('native 提交存在于项目所在仓库', nCommit ? g('cat-file', '-t', nCommit) === 'commit' : false)
check('native 分支 ai/deep9999 已建立', g('rev-parse', '--verify', 'refs/heads/ai/deep9999').length === 40)
check('native 项目目录内没有 .git', !existsSync(join(projectDir, '.git')))
check('native 当前分支未被切走', g('symbolic-ref', '--short', 'HEAD') === mainBranch)
const statusAfter = g('status', '--porcelain')
check('native 暂存区未被写入', !/^[AMD] {2}/m.test(statusAfter))
check('native HEAD 未被移动', g('rev-parse', 'HEAD').length === 40 && g('log', '--format=%s', '-n', '1') === 'init')

const nList = versions.listVersions(projectDir)
check('native 能读回 1 个版本', nList.length === 1)
check('native 版本路径是项目相对路径', nList[0]?.files[0]?.path === nFile)
check(
  'native 首次提交的 before 为空、after 正确',
  nList[0]?.files[0]?.existedBefore === false && nList[0]?.files[0]?.after === 'export const n = 1'
)
check('native 列表文案说明不动当前分支', versions.formatVersionList(projectDir).includes('不会改动当前分支'))

versions.rollbackVersion({ versionId: nCommit, target: 'before' }, () => {})
check('native 回滚删除了新增文件', !existsSync(join(projectDir, nFile)))
check('native 回滚后 HEAD 仍未被移动', g('log', '--format=%s', '-n', '1') === 'init')

// ── 版本标识稳定性：v 号必须来自提交自身，不能靠「数当前列表」──
const bodyOf = (hash) => g('log', '-1', '--format=%B', hash)
const subjectOf = (hash) => g('log', '-1', '--format=%s', hash)
const aiBranchRef = 'refs/heads/ai/deep9999'

check('提交里写了 AI-Version trailer', /^AI-Version: 1$/m.test(bodyOf(nCommit)))
check('subject 里也带 · vN 后缀', subjectOf(nCommit).endsWith('· v1'))
// tag 名用项目目录名：仓库里可能有多个项目共用同一条 ai/deep9999 分支。
check('版本打了 tag ai-app-v1', g('tag', '-l', 'ai-app-v1').trim() === 'ai-app-v1')
check('tag 指向该提交', g('rev-parse', 'ai-app-v1^{commit}') === nCommit)

// 同仓库第二个项目：版本互不串号（原实现没按项目路径过滤，会把另一个项目的提核算进来）
const projectDir2 = join(repoRoot, 'app2')
mkdirSync(join(projectDir2, 'src'), { recursive: true })
projectService.open(projectDir2)
writeFileSync(join(projectDir2, 'src/a.ts'), 'export const a = 1', 'utf8')
const c2 = versions.commitChanges({
  projectRoot: projectDir2,
  sessionId: 's3',
  runId: null,
  question: '第二个项目',
  kind: 'chat',
  paths: ['src/a.ts']
})
check('第二个项目从 v1 开始编号', /^AI-Version: 1$/m.test(bodyOf(c2)))
check('第二个项目只看到自己的 1 个版本', versions.listVersions(projectDir2).length === 1)
check('第一个项目看不到第二个项目的版本', versions.listVersions(projectDir).length === 2)

// 长问题：subject 会被截断，但 v 号不能跟着丢
writeFileSync(join(projectDir, 'src/long.ts'), 'export const l = 1', 'utf8')
const longQuestion = '这是一个很长的问题描述，用来验证 subject 被截断之后版本号是否还能保住'.repeat(3)
const cLong = versions.commitChanges({
  projectRoot: projectDir,
  sessionId: 's2',
  runId: null,
  question: longQuestion,
  kind: 'chat',
  paths: ['src/long.ts']
})
check('长问题 subject 仍以 · vN 结尾', /· v\d+$/.test(subjectOf(cLong)))
check('长问题的 v 号仍能从 trailer 读到', /^AI-Version: \d+$/m.test(bodyOf(cLong)))

// 历史来自别处（换数据目录/浅克隆/他人仓库）：新号要接着已有最大值，不能从头重算撞号。
// 用临时 index 造一棵真正改过 app/ 的树——`git log -- <path>` 会跳过没碰过该路径的提交。
const tip = g('rev-parse', aiBranchRef)
const tipTree = g('rev-parse', `${tip}^{tree}`)
const foreignIndex = join(userData, 'foreign.index')
const foreignEnv = { ...process.env, GIT_INDEX_FILE: foreignIndex }
execFileSync('git', ['-C', repoRoot, 'read-tree', tipTree], { env: foreignEnv })
writeFileSync(join(projectDir, 'src/foreign.ts'), 'export const f = 1', 'utf8')
execFileSync('git', ['-C', repoRoot, 'add', '-f', '--', 'app/src/foreign.ts'], { env: foreignEnv })
const foreignTree = execFileSync('git', ['-C', repoRoot, 'write-tree'], { env: foreignEnv, encoding: 'utf8' }).trim()
const foreign = execFileSync(
  'git',
  ['-C', repoRoot, 'commit-tree', foreignTree, '-p', tip, '-m', '[deep9999] 别处的历史 · v12\n\nAI-Kind: chat\nAI-Version: 12'],
  { encoding: 'utf8' }
).trim()
execFileSync('git', ['-C', repoRoot, 'update-ref', aiBranchRef, foreign, tip])
writeFileSync(join(projectDir, 'src/next.ts'), 'export const n2 = 2', 'utf8')
const cNext = versions.commitChanges({
  projectRoot: projectDir,
  sessionId: 's2',
  runId: null,
  question: '接续历史',
  kind: 'chat',
  paths: ['src/next.ts']
})
check('新版本号接着历史最大值（v13）', /^AI-Version: 13$/m.test(bodyOf(cNext)))
check('插入更晚的版本后 v1 仍解析为最早那个提交', versions.resolveVersionRef(projectDir, 'v1')?.id === nCommit)

// 老版本没有 tag（打 tag 之前的记录）：下次写盘要补齐，否则 `git tag -l` 里只有新版本，用户照样得两头对
execFileSync('git', ['-C', repoRoot, 'tag', '-d', 'ai-app-v1'])
writeFileSync(join(projectDir, 'src/fill.ts'), 'export const fill = 1', 'utf8')
versions.commitChanges({
  projectRoot: projectDir,
  sessionId: 's2',
  runId: null,
  question: '补 tag',
  kind: 'chat',
  paths: ['src/fill.ts']
})
check('历史版本缺失的 tag 被补齐', g('tag', '-l', 'ai-app-v1').trim() === 'ai-app-v1')

// ---- 按 intent 拆提交（一轮多需求 → 多条提交，可单独回滚其中一件事）----
const root2 = join(userData, 'grouped')
mkdirSync(join(root2, 'src'), { recursive: true })
const gA = 'src/a.ts'
const gB = 'src/b.ts'
const readG = (path) => readFileSync(join(root2, path), 'utf8')
const writeG = (path, content) => writeFileSync(join(root2, path), content, 'utf8')

const gA0 = 'const a = 1\nconst b = 1\n'
const gB0 = 'const c = 1\n'
writeG(gA, gA0)
writeG(gB, gB0)
const gv1 = versions.commitChanges({
  projectRoot: root2,
  sessionId: 'g1',
  runId: null,
  question: '初始化',
  kind: 'chat',
  paths: [gA, gB]
})
check('拆组项目先有一个基线版本', Boolean(gv1))

const gA1 = 'const a = 2\nconst b = 1\n'
const gA2 = 'const a = 2\nconst b = 2\n'
const gB1 = 'const c = 2\n'
writeG(gA, gA2)
writeG(gB, gB1)
const gv2 = versions.commitChanges({
  projectRoot: root2,
  sessionId: 'g1',
  runId: null,
  question: '两个需求一起改',
  kind: 'chat',
  paths: [gA, gB],
  changes: [
    {
      path: gA,
      kind: 'patch_file',
      intent: '登录校验',
      edits: [{ oldText: 'const a = 1', newText: 'const a = 2' }],
      oldContent: gA0,
      newContent: gA1
    },
    {
      path: gB,
      kind: 'patch_file',
      intent: '登录校验',
      edits: [{ oldText: 'const c = 1', newText: 'const c = 2' }],
      oldContent: gB0,
      newContent: gB1
    },
    {
      path: gA,
      kind: 'patch_file',
      intent: '列表分页',
      edits: [{ oldText: 'const b = 1', newText: 'const b = 2' }],
      oldContent: gA1,
      newContent: gA2
    }
  ]
})

const gList = versions.listVersions(root2)
check('一轮两个需求拆成两个提交', gList.length === 3)
const gRound = gList.filter((item) => item.id !== gv1)
check('两个提交都属于 v2', gRound.length === 2)
check('子版本号 v2.1 可解析', Boolean(versions.resolveVersionRef(root2, 'v2.1')))
check('子版本号 v2.2 可解析', Boolean(versions.resolveVersionRef(root2, 'v2.2')))
check(
  'v2.1 与 v2.2 指向不同提交',
  versions.resolveVersionRef(root2, 'v2.1')?.id !== versions.resolveVersionRef(root2, 'v2.2')?.id
)

const gListText = versions.formatVersionList(root2, 30)
check('列表里显示子版本号', gListText.includes('v2.1') && gListText.includes('v2.2'))
check('列表里显示需求名', gListText.includes('登录校验') && gListText.includes('列表分页'))

const gFiltered = versions.formatVersionList(root2, 30, '列表')
check('按 intent 过滤命中一个需求', gFiltered.includes('列表分页') && !gFiltered.includes('登录校验'))
const gMissed = versions.formatVersionList(root2, 30, '不存在的需求')
check('intent 未命中时给出候选标签', gMissed.includes('登录校验'))

const gPoints = versions.listChanges(root2, { version: 'v2.1' })
check('version_list_changes 只报该需求的文件', gPoints.includes(gA) && gPoints.includes(gB))
check('version_list_changes 不回代码内容', !gPoints.includes('const a = 2'))
check('version_list_changes 给出行号', /\d+-\d+|\d+\s/.test(gPoints))
const gPoints2 = versions.listChanges(root2, { intent: '列表分页' })
check('按 intent 查改动位置', gPoints2.includes(gA) && !gPoints2.includes(gB))

const gWhole = versions.resolveVersionRef(root2, 'v2')
check('v2 代表整轮（两个文件都在）', (gWhole?.files.length ?? 0) === 2)
check(
  'v2 的 before 是轮前状态',
  gWhole?.files.find((file) => file.path === gA)?.before === gA0
)
check(
  'v2 的 after 是轮后状态',
  gWhole?.files.find((file) => file.path === gA)?.after === gA2
)

rmSync(userData, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length > 0) {
  process.exitCode = 1
}
