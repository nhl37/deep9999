// 扫描客户端对 @core/* 的引用，生成可编译的桩模块。
// 公开仓无私有核心时用它完成 typecheck / build / dist；运行时代理调用会明确报错。
// 用法：npm run core:stub（客户端新增 @core 引用后重跑即可，不需要核心仓）。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const clientRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcRoot = join(clientRoot, 'src')
const stubRoot = join(srcRoot, 'core-stub')

const modules = new Map()
const add = (mod, name) => {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return
  if (!modules.has(mod)) modules.set(mod, new Set())
  modules.get(mod).add(name)
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'core-stub') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) yield* walk(full)
    else if (/\.[jt]sx?$/.test(entry)) yield full
  }
}

for (const file of walk(srcRoot)) {
  const text = readFileSync(file, 'utf8')
  // import { a, type B, c as d } from '@core/mod'
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*?)\}\s+from\s+['"]@core\/([^'"]+)['"]/g)) {
    for (const raw of m[1].split(',')) {
      const spec = raw.trim().replace(/^type\s+/, '')
      const name = spec.split(/\s+as\s+/)[0].trim()
      add(m[2], name)
    }
  }
  // import('@core/mod').Member
  for (const m of text.matchAll(/import\(\s*['"]@core\/([^'"]+)['"]\s*\)\.([A-Za-z_$][\w$]*)/g)) add(m[1], m[2])
  // import '@core/mod'
  for (const m of text.matchAll(/import\s+['"]@core\/([^'"]+)['"]/g)) add(m[1], '')
}

if (existsSync(stubRoot)) rmSync(stubRoot, { recursive: true, force: true })
mkdirSync(stubRoot, { recursive: true })

for (const [mod, names] of modules) {
  const target = join(stubRoot, `${mod}.ts`)
  mkdirSync(dirname(target), { recursive: true })
  const lines = [
    '// 自动生成，勿手改；运行 `npm run core:stub` 重建。',
    'const missing = (name: string): never => {',
    '  throw new Error(`[Deep9999] 核心未加载：${name}。设置 DEEP9999_CORE 指向核心仓，或使用官方发行版。`)',
    '}',
    ''
  ]
  for (const name of names) {
    if (!name) continue
    const type = mod === 'project' && name === 'projectService'
      ? '{ contentHash(path: string, root?: string): string; getAssociationMap(): Record<string, any[]>; [key: string]: any }'
      : '{ <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any }'
    lines.push(`export const ${name}: ${type} = ((...args: any[]) => missing('${mod}.${name}')) as any`)
    const typeDecl = mod === 'skills/types' && name === 'DelegatedAgentResult'
      ? 'export type DelegatedAgentResult = { locations?: Array<{ path: string }>; content: string; [key: string]: any }'
      : `export type ${name} = any`
    lines.push(typeDecl)
  }
  writeFileSync(target, lines.join('\n') + '\n')
}

console.log(`已生成 ${modules.size} 个核心桩模块 → desktop/src/core-stub/`)
