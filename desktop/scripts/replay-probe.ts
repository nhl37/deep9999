/**
 * 离线核对 buildToolReplay 的产物体积与内容：
 * 直接拿会话里已落盘的那条助手消息（含整轮工具记录），把旧重放文本和新生成的对照打印。
 * 用法：npx esbuild scripts/replay-probe.ts --bundle ... && node /tmp/replay-probe.cjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildToolReplay } from '@core/engine'

interface StoredMessageLike {
  id: string
  messages: Array<{ role: string; replay?: string; tools?: Parameters<typeof buildToolReplay>[0] }>
}

const file = join(homedir(), '.config', 'deep9999-desktop', 'sessions.json')
const sessions = JSON.parse(readFileSync(file, 'utf8')) as Array<{
  id: string
  messages: Array<{ role: string; replay?: string; tools?: Parameters<typeof buildToolReplay>[0] }>
}>
const target = (sessions as StoredMessageLike[])
  .map((session) => ({ session, message: session.messages.find((item) => item.replay && item.tools?.length) }))
  .filter((item) => item.message)
  .sort((a, b) => ((b.message?.replay?.length ?? 0) - (a.message?.replay?.length ?? 0)))[0]

if (!target?.message) {
  console.log('没有找到带重放的助手消息')
  process.exit(0)
}

const old = target.message.replay ?? ''
const result = buildToolReplay(target.message.tools ?? [])
console.log(`会话 ${target.session.id}`)
console.log(`旧重放 ${old.length} 字符 → 新重放 ${result.text.length} 字符（省 ${(
  (1 - result.text.length / old.length) *
  100
).toFixed(0)}%，快照 ${result.files.length} 条）`)
console.log('--- 新重放前 1200 字符 ---')
console.log(result.text.slice(0, 1200))
console.log('--- 新重放各块体积 ---')
for (const part of result.text.split('\n· ')) {
  const head = part.split('\n')[0].slice(0, 80)
  console.log(`${String(part.length).padStart(6)}  ${head}`)
}
writeFileSync(join(__dirname, '.replay-new.txt'), result.text, 'utf8')
