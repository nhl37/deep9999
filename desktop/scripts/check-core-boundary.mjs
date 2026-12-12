// 核心边界闸门：node scripts/check-core-boundary.mjs
//
// 核心仓（deep9999-core）已独立到与客户端仓平级的目录，判据三条，越界即失败：
//   1. core 不得依赖 electron（core 要能脱离客户端单独编译、单独分发）
//   2. core 不得引用客户端代码（依赖方向只能是 client -> core -> shared）
//   3. 客户端不得用相对路径跨仓摸 core 源码（只允许 @core/...）
//
// 核心仓位置默认为 ../../deep9999-core，可用 DEEP9999_CORE 覆盖。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const clientRoot = join(import.meta.dirname, '..')
const repoRoot = join(clientRoot, '..')
const coreRoot = resolve(clientRoot, process.env.DEEP9999_CORE ?? '../../deep9999-core')
const coreDir = join(coreRoot, 'src')
const clientDir = join(clientRoot, 'src')

if (!existsSync(coreDir)) {
  if (process.env.DEEP9999_CORE) {
    console.error(`找不到核心源码：${coreDir}`)
    console.error('DEEP9999_CORE 指定的路径不是有效的核心仓根目录（应包含 src/）。')
    process.exit(1)
  }
  console.warn('未检出核心源码仓，跳过边界检查（公开仓使用随仓混淆包或内置桩构建）。')
  process.exit(0)
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      walk(path, out)
    } else if (/\.(ts|tsx|mts)$/.test(name)) {
      out.push(path)
    }
  }
  return out
}

/** 相对客户端仓上一级显示，两个仓都在视野里。 */
const show = (file) => relative(join(repoRoot, '..'), file)

const violations = []

for (const file of walk(coreDir)) {
  const src = readFileSync(file, 'utf8')
  if (/from ['"]electron['"]/.test(src)) {
    violations.push(`${show(file)}: core 依赖了 electron`)
  }
  for (const m of src.matchAll(/from ['"](\.[^'"]+)['"]/g)) {
    const target = resolve(file, '..', m[1])
    if (target.includes('/desktop/src/') || target.includes('/deep9999/desktop/')) {
      violations.push(`${show(file)}: core 反向引用了客户端 ${m[1]}`)
    }
  }
}

for (const file of walk(clientDir)) {
  const src = readFileSync(file, 'utf8')
  if (/from ['"][^'"]*deep9999-core\//.test(src)) {
    violations.push(`${show(file)}: 客户端用相对路径跨仓引用 core，应改用 @core/*`)
  }
}

if (violations.length > 0) {
  console.error('核心边界检查未通过：')
  for (const item of violations) {
    console.error(`  - ${item}`)
  }
  process.exitCode = 1
} else {
  console.log(
    `核心边界检查通过：${show(coreDir)} 不依赖 electron / 客户端，客户端只经 @core/* 引用核心。`
  )
}
