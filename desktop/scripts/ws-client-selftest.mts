/**
 * 自测手写的 WebSocket 客户端（`src/main/websocket-client.ts`）：
 * 起一个本机最小回显服务端，逐项验握手、掩码、16/64 位长度、分片拼接、ping→pong、close。
 * 手写 WS 协议最容易错在帧边界，跑一次比读代码可靠；不经过界面，也不花 token。
 *
 * 用法：
 *   cd desktop && npx esbuild scripts/ws-client-selftest.mts --bundle --platform=node \
 *     --format=cjs --external:electron --outfile=.tmp/ws-client-selftest.cjs \
 *     && node .tmp/ws-client-selftest.cjs
 */

import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { NodeWebSocket, installWebSocketPolyfill } from '../src/main/websocket-client'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

interface Frame {
  opcode: number
  payload: Buffer
}

interface FrameBuffer {
  buffer: Buffer
  queue: Frame[]
}

function encodeFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const head: number[] = [fin ? 0x80 | opcode : opcode]
  if (payload.length < 126) {
    head.push(payload.length)
  } else if (payload.length < 65536) {
    head.push(126, (payload.length >>> 8) & 0xff, payload.length & 0xff)
  } else {
    head.push(127)
    const view = Buffer.alloc(8)
    view.writeBigUInt64BE(BigInt(payload.length))
    for (const byte of view) {
      head.push(byte)
    }
  }
  return Buffer.concat([Buffer.from(head), payload])
}

/** 服务端视角的解析：客户端发来的帧一定带掩码，解完再入队。 */
function decodeFrames(state: FrameBuffer, chunk: Buffer): void {
  state.buffer = state.buffer.length === 0 ? chunk : Buffer.concat([state.buffer, chunk])
  for (;;) {
    if (state.buffer.length < 2) {
      return
    }
    const first = state.buffer.readUInt8(0)
    const second = state.buffer.readUInt8(1)
    const fin = (first & 0x80) !== 0
    const opcode = first & 0x0f
    const masked = (second & 0x80) !== 0
    let length = second & 0x7f
    let offset = 2
    if (length === 126) {
      if (state.buffer.length < offset + 2) {
        return
      }
      length = state.buffer.readUInt16BE(offset)
      offset += 2
    } else if (length === 127) {
      if (state.buffer.length < offset + 8) {
        return
      }
      length = Number(state.buffer.readBigUInt64BE(offset))
      offset += 8
    }
    let mask: Buffer | null = null
    if (masked) {
      if (state.buffer.length < offset + 4) {
        return
      }
      mask = Buffer.from(state.buffer.subarray(offset, offset + 4))
      offset += 4
    }
    if (state.buffer.length < offset + length) {
      return
    }
    const payload = Buffer.from(state.buffer.subarray(offset, offset + length))
    state.buffer = state.buffer.subarray(offset + length)
    if (mask) {
      for (let index = 0; index < payload.length; index += 1) {
        payload.writeUInt8(payload.readUInt8(index) ^ mask.readUInt8(index & 3), index)
      }
    }
    state.queue.push({ opcode, payload })
    void fin
  }
}

interface ServerHandle {
  port: number
  pongs: () => number
  stop: () => void
}

async function startEchoServer(): Promise<ServerHandle> {
  let pongCount = 0
  const sockets = new Set<Socket>()
  const server: Server = createServer((_request, response) => {
    response.writeHead(400, { 'Content-Type': 'text/plain' })
    response.end('expect websocket upgrade')
  })
  server.on('upgrade', (request, rawSocket) => {
    const socket = rawSocket as Socket
    const key = String(request.headers['sec-websocket-key'] ?? '')
    if (!key) {
      socket.destroy()
      return
    }
    const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        ''
      ].join('\r\n')
    )
    sockets.add(socket)
    const state: FrameBuffer = { buffer: Buffer.alloc(0), queue: [] }
    socket.on('data', (chunk: Buffer) => {
      decodeFrames(state, chunk)
      for (;;) {
        const frame = state.queue.shift()
        if (!frame) {
          break
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(0xa, frame.payload))
          continue
        }
        if (frame.opcode === 0xa) {
          pongCount += 1
          continue
        }
        if (frame.opcode === 0x8) {
          socket.end(encodeFrame(0x8, Buffer.alloc(0)))
          continue
        }
        if (frame.opcode !== 0x1) {
          continue
        }
        const text = frame.payload.toString('utf8')
        if (text === 'split') {
          // 一条消息拆成两个帧：文本帧(无 fin) + 续帧(fin)
          socket.write(
            Buffer.concat([
              encodeFrame(0x1, Buffer.from('分片', 'utf8'), false),
              encodeFrame(0x0, Buffer.from('完成', 'utf8'), true)
            ])
          )
          continue
        }
        if (text === 'ping') {
          socket.write(encodeFrame(0x9, Buffer.from('hi', 'utf8')))
          continue
        }
        socket.write(encodeFrame(0x1, frame.payload))
      }
    })
    socket.on('error', () => sockets.delete(socket))
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    port,
    pongs: () => pongCount,
    stop: () => {
      for (const socket of sockets) {
        socket.destroy()
      }
      server.close()
    }
  }
}

function waitOpen(client: NodeWebSocket, timeoutMs = 3_000): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    client.onopen = () => {
      clearTimeout(timer)
      resolve(true)
    }
    client.onerror = () => {
      clearTimeout(timer)
      resolve(false)
    }
  })
}

function nextMessage(client: NodeWebSocket, timeoutMs = 3_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待消息超时')), timeoutMs)
    client.onmessage = (event) => {
      clearTimeout(timer)
      resolve(String(event.data))
    }
  })
}

/** 先挂 onmessage 再发送，避免响应比等待先到。 */
async function request(client: NodeWebSocket, text: string): Promise<string> {
  const wait = nextMessage(client)
  client.send(text)
  return wait
}

async function main(): Promise<void> {
  const watchdog = setTimeout(() => {
    console.error('✘ 自测超时（15s）')
    process.exit(3)
  }, 15_000)
  watchdog.unref()

  const server = await startEchoServer()
  const results: Array<{ name: string; ok: boolean; detail?: string }> = []
  const record = (name: string, ok: boolean, detail?: string): void => {
    results.push({ name, ok, detail })
  }

  const nativeWebSocket = typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'function'
  installWebSocketPolyfill()
  const polyfilled = typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'function'
  record(
    'polyfill 安装',
    polyfilled,
    nativeWebSocket ? '原生实现（未替换）' : '运行环境原本没有，已补上'
  )

  // 模拟 cdp.ts 的真实用法：它只认 globalThis.WebSocket
  const Ctor = (globalThis as { WebSocket?: new (url: string) => NodeWebSocket }).WebSocket
  if (Ctor) {
    const via = new Ctor(`ws://127.0.0.1:${server.port}/devtools/page/probe2`)
    const viaOpened = await waitOpen(via)
    const viaEcho = viaOpened ? await request(via, 'echo') : ''
    record('经 globalThis.WebSocket 连接', viaOpened && viaEcho === 'echo', viaEcho.slice(0, 40))
    via.close()
  }

  // 主客户端放在最后创建：握手是异步的，早创建会让 onopen 在挂上监听之前就烧掉
  const client = new NodeWebSocket(`ws://127.0.0.1:${server.port}/devtools/page/probe`)
  const opened = await waitOpen(client)
  record('握手 + 101 校验', opened)
  if (!opened) {
    report(results, server)
    return
  }

  const echoed = await request(client, 'echo')
  record('小文本回显', echoed === 'echo', echoed.slice(0, 40))

  const medium = 'm'.repeat(300)
  const mediumEcho = await request(client, medium)
  record('16 位长度（300B）', mediumEcho === medium, `${mediumEcho.length}B`)

  const large = 'L'.repeat(70_000)
  const largeEcho = await request(client, large)
  record('64 位长度（70000B）', largeEcho === large, `${largeEcho.length}B`)

  const split = await request(client, 'split')
  record('分片拼接', split === '分片完成', split)

  // 这个场景服务端只回 ping 帧、没有文本消息，所以不能等消息，只能等 pong
  client.send('ping')
  const pongDeadline = Date.now() + 2_000
  while (server.pongs() === 0 && Date.now() < pongDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  record('ping→pong', server.pongs() > 0, `pong=${server.pongs()}`)

  const closed = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 2_000)
    client.onclose = () => {
      clearTimeout(timer)
      resolve(true)
    }
    client.close()
  })
  record('close 触发 onclose', closed)

  clearTimeout(watchdog)
  report(results, server)
}

function report(results: Array<{ name: string; ok: boolean; detail?: string }>, server: ServerHandle): void {
  server.stop()
  for (const item of results) {
    console.log(`${item.ok ? '✔' : '✘'} ${item.name}${item.detail ? ` — ${item.detail}` : ''}`)
  }
  const failed = results.filter((item) => !item.ok).length
  console.log(`\n[ws-selftest] ${results.length - failed}/${results.length} 通过`)
  process.exit(failed === 0 ? 0 : 2)
}

void main()
