/**
 * 极简 WebSocket 客户端：只为「主进程连 CDP 读一次页面」服务。
 *
 * 为什么需要它：页面自查由主进程发起，而主进程跑在 Electron 自带的 Node 20 上，
 * 没有 Node 22 才提供的全局 WebSocket；核心仓 cdp.ts 又是直接取
 * globalThis.WebSocket。这里补一个同形状的实现，避免为一个握手引入依赖。
 *
 * 已实现：握手（校验 Sec-WebSocket-Accept）、客户端发送必加掩码、16/64 位长度、
 * 分片拼接、ping→pong、close。不做扩展协商，二进制帧不送给上层（CDP 只用文本帧）。
 */

import { createHash, randomBytes } from 'node:crypto'
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Socket } from 'node:net'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
/** 单条消息上限：CDP 的快照量级远小于此，超了直接断开，避免吃满内存。 */
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024

const OP_CONTINUATION = 0x0
const OP_TEXT = 0x1
const OP_BINARY = 0x2
const OP_CLOSE = 0x8
const OP_PING = 0x9
const OP_PONG = 0xa

export class NodeWebSocket {
  onopen: (() => void) | null = null
  onerror: ((error: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null

  private request: ClientRequest | null = null
  private socket: Socket | null = null
  // subarray 返回的是 Buffer<ArrayBufferLike>，这里显式标明，免得每帧多一次复制
  private incoming: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  private fragments: Buffer[] = []
  private fragmentOpcode = 0
  private closed = false

  constructor(target: string) {
    this.handshake(target)
  }

  send(data: string): void {
    if (this.closed) {
      throw new Error('WebSocket 已断开')
    }
    this.writeFrame(OP_TEXT, Buffer.from(data, 'utf8'))
  }

  close(): void {
    if (this.closed) {
      return
    }
    try {
      this.writeFrame(OP_CLOSE, Buffer.alloc(0))
    } catch {
      // 对端已经走了：不影响收尾
    }
    this.finish()
  }

  private handshake(target: string): void {
    let url: URL
    try {
      url = new URL(target)
    } catch {
      this.fail(new Error(`调试地址无法解析：${target}`))
      return
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      this.fail(new Error(`调试地址不是 WebSocket 协议：${url.protocol}`))
      return
    }
    const secure = url.protocol === 'wss:'
    const key = randomBytes(16).toString('base64')
    const expected = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
    const request = (secure ? httpsRequest : httpRequest)({
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || (secure ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      agent: false,
      headers: {
        Host: url.host,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13'
      }
    })
    this.request = request
    request.on('upgrade', (response: IncomingMessage, rawSocket, head: Buffer) => {
      const socket = rawSocket as Socket
      const accept = String(response.headers['sec-websocket-accept'] ?? '')
      if (response.statusCode !== 101 || accept !== expected) {
        socket.destroy()
        this.fail(new Error(`调试端口拒绝了 WebSocket 握手（HTTP ${response.statusCode ?? 0}）`))
        return
      }
      this.socket = socket
      socket.setNoDelay(true)
      socket.on('data', (chunk: Buffer) => this.receive(chunk))
      socket.on('error', (error: Error) => this.fail(error))
      socket.on('close', () => this.finish())
      this.onopen?.()
      // 握手响应可能已经带上首帧（CDP 极少如此）：放到微任务里，让调用方先挂上 onmessage
      if (head.length > 0) {
        queueMicrotask(() => this.receive(head))
      }
    })
    request.on('response', (response: IncomingMessage) => {
      response.resume()
      this.fail(new Error(`调试端口拒绝了 WebSocket 请求（HTTP ${response.statusCode ?? 0}）`))
    })
    request.on('error', (error: Error) => this.fail(error))
    request.end()
  }

  /** 客户端→服务端必须加掩码，否则对端按协议直接断开。 */
  private writeFrame(opcode: number, payload: Buffer): void {
    const socket = this.socket
    if (!socket || socket.destroyed) {
      throw new Error('WebSocket 已断开')
    }
    const length = payload.length
    const head: number[] = [0x80 | opcode]
    if (length < 126) {
      head.push(0x80 | length)
    } else if (length < 65536) {
      head.push(0x80 | 126, (length >>> 8) & 0xff, length & 0xff)
    } else {
      head.push(0x80 | 127)
      const view = Buffer.alloc(8)
      view.writeBigUInt64BE(BigInt(length))
      for (const byte of view) {
        head.push(byte)
      }
    }
    const mask = randomBytes(4)
    for (let index = 0; index < 4; index += 1) {
      head.push(mask.readUInt8(index))
    }
    const masked = Buffer.allocUnsafe(length)
    for (let index = 0; index < length; index += 1) {
      masked.writeUInt8(payload.readUInt8(index) ^ mask.readUInt8(index & 3), index)
    }
    socket.write(Buffer.concat([Buffer.from(head), masked]))
  }

  private receive(chunk: Buffer): void {
    if (this.closed) {
      return
    }
    this.incoming = this.incoming.length === 0 ? chunk : Buffer.concat([this.incoming, chunk])
    for (;;) {
      if (this.incoming.length < 2) {
        return
      }
      const first = this.incoming.readUInt8(0)
      const second = this.incoming.readUInt8(1)
      const fin = (first & 0x80) !== 0
      const opcode = first & 0x0f
      const masked = (second & 0x80) !== 0
      let length = second & 0x7f
      let offset = 2
      if (length === 126) {
        if (this.incoming.length < offset + 2) {
          return
        }
        length = this.incoming.readUInt16BE(offset)
        offset += 2
      } else if (length === 127) {
        if (this.incoming.length < offset + 8) {
          return
        }
        const big = this.incoming.readBigUInt64BE(offset)
        offset += 8
        if (big > BigInt(MAX_MESSAGE_BYTES)) {
          this.fail(new Error('WebSocket 消息超过上限'))
          return
        }
        length = Number(big)
      }
      if (length > MAX_MESSAGE_BYTES) {
        this.fail(new Error('WebSocket 消息超过上限'))
        return
      }
      let mask: Buffer | null = null
      if (masked) {
        if (this.incoming.length < offset + 4) {
          return
        }
        mask = Buffer.from(this.incoming.subarray(offset, offset + 4))
        offset += 4
      }
      if (this.incoming.length < offset + length) {
        return
      }
      const payload = Buffer.from(this.incoming.subarray(offset, offset + length))
      this.incoming = this.incoming.subarray(offset + length)
      if (mask) {
        for (let index = 0; index < payload.length; index += 1) {
          payload.writeUInt8(payload.readUInt8(index) ^ mask.readUInt8(index & 3), index)
        }
      }
      this.handleFrame(fin, opcode, payload)
      if (this.closed) {
        return
      }
    }
  }

  private handleFrame(fin: boolean, opcode: number, payload: Buffer): void {
    if (opcode === OP_PING) {
      try {
        this.writeFrame(OP_PONG, payload)
      } catch {
        // 对端已断开：等 close 事件收尾
      }
      return
    }
    if (opcode === OP_PONG) {
      return
    }
    if (opcode === OP_CLOSE) {
      this.finish()
      return
    }
    if (opcode === OP_TEXT || opcode === OP_BINARY) {
      this.fragmentOpcode = opcode
      this.fragments = [payload]
    } else if (opcode === OP_CONTINUATION) {
      this.fragments.push(payload)
    } else {
      return
    }
    if (!fin) {
      return
    }
    const message =
      this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments)
    const messageOpcode = this.fragmentOpcode
    this.fragments = []
    this.fragmentOpcode = 0
    if (message.length > MAX_MESSAGE_BYTES) {
      this.fail(new Error('WebSocket 消息超过上限'))
      return
    }
    if (messageOpcode === OP_TEXT) {
      this.onmessage?.({ data: message.toString('utf8') })
    }
  }

  private finish(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    const socket = this.socket
    this.socket = null
    this.request = null
    socket?.destroy()
    this.onclose?.()
  }

  private fail(error: unknown): void {
    if (this.closed) {
      return
    }
    this.closed = true
    const socket = this.socket
    this.socket = null
    const request = this.request
    this.request = null
    socket?.destroy()
    request?.destroy()
    this.onerror?.(error)
    this.onclose?.()
  }
}

/**
 * 只在运行时确实没有 WebSocket 时挂上（Node 22 的原生实现优先）。
 * 必须在页面自查启动之前调用：cdp.ts 是在 connect 时才读 globalThis.WebSocket。
 */
export function installWebSocketPolyfill(): void {
  const scope = globalThis as { WebSocket?: unknown }
  if (typeof scope.WebSocket === 'function') {
    return
  }
  scope.WebSocket = NodeWebSocket
}
