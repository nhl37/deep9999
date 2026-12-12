/**
 * 提示词库回归：确认清单能列出、文本非空、分类齐、动态条目不重复。
 *
 * 只看结构与覆盖，不校验措辞——措辞改了不该让测试红。
 */
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const out = mkdtempSync(join(tmpdir(), 'prompts-'))
await build({
  entryPoints: ['../../deep9999-core/src/prompts.ts'],
  outfile: join(out, 'prompts.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'silent',
  external: ['electron']
})
await build({
  entryPoints: ['../packages/shared/defaults.ts'],
  outfile: join(out, 'defaults.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'silent'
})

const { listPrompts } = await import(join(out, 'prompts.cjs'))
const {
  DEFAULT_GENERAL_PROMPT,
  buildMainRoleSystemPrompt,
  defaultRoles,
  mainRoleTurnNotice
} = await import(join(out, 'defaults.cjs'))
const list = listPrompts()

let passed = 0
let failed = 0
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(actual)}`}`)
  ok ? passed++ : failed++
}

check('条目数 > 20', list.length > 20, true)
check('没有空文本', list.filter((e) => !e.text.trim()).length, 0)
check('每条都有 id/title/when/source', list.every((e) => e.id && e.title && e.when && e.source), true)
check('id 唯一', new Set(list.map((e) => e.id)).size, list.length)

const categories = [...new Set(list.map((e) => e.category))].sort()
check('分类齐全', categories, ['aux', 'main', 'skill', 'tool'])

const byId = (id) => list.find((e) => e.id === id)
check('含项目管理者提示', Boolean(byId('aux.project-analyzer')), true)
check('项目笔记归纳并入项目管理者', byId('aux.project-analyzer').text.includes('你是项目知识整理器'), true)
check('项目笔记归纳不再单列', Boolean(byId('aux.project-notes')), false)
check('项目管理者提示含用户行为判断规则', byId('aux.project-analyzer').text.includes('用户行为判断规则'), true)
check('用户行为判断提示含 answerRole', byId('aux.project-analyzer').text.includes('answerRole'), true)
check('用户行为判断提示含 needScan', byId('aux.project-analyzer').text.includes('needScan'), true)
// 无意义输入必须在入口被拦下，否则会落回本地规则触发大量检索。
check('预检索提示拦截垃圾输入', byId('aux.project-analyzer').text.includes('无意义、随机或垃圾输入'), true)
check('预检索提示拦截纯状态描述', byId('aux.project-analyzer').text.includes('只描述状态、进度或结果'), true)
check('预检索提示要求扫描时给出关键词', byId('aux.project-analyzer').text.includes('至少给 1 个有效关键词'), true)
// 词表检索与词表录入已删除，提示词里不允许再出现这两组规则。
check('提示词不再含词表检索', byId('aux.project-analyzer').text.includes('词表检索'), false)
check('提示词不再含词表归纳', byId('aux.project-analyzer').text.includes('词表归纳'), false)
check('工具说明里含 search_files', Boolean(byId('tool.search_files')), true)

// 文本必须是真实的，不是占位：主 AI 默认提示词里应出现工作规范原文片段。
check('主提示取到真实常量', byId('main.system.default.zh').text.includes('工作规范'), true)

// 角色切换只能改最新用户消息末尾，不能改 system，否则整段历史前缀缓存失效。
const coderRoles = defaultRoles('自定义编程规则', 'zh')
const coderRequest = {
  system: buildMainRoleSystemPrompt(coderRoles, 'zh'),
  roleNotice: mainRoleTurnNotice('编程高手', 'zh')
}
const generalRequest = {
  system: buildMainRoleSystemPrompt(coderRoles, 'zh'),
  roleNotice: mainRoleTurnNotice('普通回答', 'zh')
}
check('切换角色时 system 逐字不变', coderRequest.system, generalRequest.system)
check('固定 system 同时携带两套角色规则',
  coderRequest.system.includes('自定义编程规则') && coderRequest.system.includes(DEFAULT_GENERAL_PROMPT),
  true
)
check('system 明确只采用最新用户消息角色',
  coderRequest.system.includes('最新一条用户消息末尾') && coderRequest.system.includes('不延续到本轮'),
  true
)
check('两种角色使用不同的本轮标记', coderRequest.roleNotice === generalRequest.roleNotice, false)
check('普通角色标记位于消息末尾协议中', generalRequest.roleNotice, '【本轮主AI角色】普通回答')
check('英文角色标记与 system 协议一致',
  mainRoleTurnNotice('General response', 'en') === '【Current main AI role】General response'
    && buildMainRoleSystemPrompt(defaultRoles('Custom coder rules', 'en'), 'en').includes(
      '【Current main AI role】'
    ),
  true
)

console.log(`\n${passed} 通过 / ${failed} 失败`)
process.exit(failed > 0 ? 1 : 0)
