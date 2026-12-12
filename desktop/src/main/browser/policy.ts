import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export interface BrowserUrl {
  raw: string
  origin: string
  safe: string
  addresses: string[]
}

function isPrivateIp(address: string): boolean {
  const value = address.toLowerCase().split('%')[0]
  if (value === '::1' || value.startsWith('127.')) {
    return false
  }
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    )
  }
  return (
    value === '::' ||
    value.startsWith('fe80:') ||
    value.startsWith('fc') ||
    value.startsWith('fd') ||
    value.startsWith('::ffff:')
  )
}

export async function parseBrowserUrl(input: unknown): Promise<BrowserUrl> {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096) {
    throw new Error('action="open" 需要有效且不超过 4096 字符的 URL。')
  }
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('URL 格式无效。')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('浏览器只允许打开 HTTP 或 HTTPS 页面。')
  }
  if (url.username || url.password) {
    throw new Error('URL 不允许包含用户名或密码。')
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata.azure.internal' ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('不允许访问云元数据或内部服务地址。')
  }
  let addresses: string[] = []
  if (isIP(hostname) !== 0) {
    addresses = [hostname]
  } else if (hostname !== 'localhost') {
    try {
      addresses = (await lookup(hostname, { all: true, verbatim: true })).map((item) => item.address)
    } catch {
      throw new Error(`无法解析域名 ${hostname}。`)
    }
    if (addresses.length === 0) {
      throw new Error(`无法解析域名 ${hostname}。`)
    }
  }
  if (addresses.some((address) => isPrivateIp(address) && !address.startsWith('127.') && address !== '::1')) {
    throw new Error('不允许访问解析到私网、链路本地或元数据地址的域名。')
  }
  if (isIP(hostname) === 4 && isPrivateIp(hostname) && !hostname.startsWith('127.')) {
    throw new Error('默认不允许访问私网或链路本地地址；localhost 可用于本地开发。')
  }
  return {
    raw: url.toString(),
    origin: url.origin,
    safe: `${url.origin}${url.pathname}${url.search ? '?<已隐藏>' : ''}${url.hash ? '#<已隐藏>' : ''}`,
    addresses
  }
}

export function safeBrowserUrl(input: string): string {
  try {
    const url = new URL(input)
    return `${url.origin}${url.pathname}${url.search ? '?<已隐藏>' : ''}${url.hash ? '#<已隐藏>' : ''}`
  } catch {
    return '<无效 URL>'
  }
}

export function truncateBrowserOutput(input: string, maxKB: number): string {
  const maxBytes = Math.max(1024, Math.round(maxKB * 1024))
  const buffer = Buffer.from(input, 'utf8')
  if (buffer.length <= maxBytes) {
    return input
  }
  const headBytes = Math.floor(maxBytes * 0.7)
  const tailBytes = maxBytes - headBytes
  const head = buffer.subarray(0, headBytes).toString('utf8')
  const tail = buffer.subarray(buffer.length - tailBytes).toString('utf8')
  return `${head}\n…（浏览器输出已截断）…\n${tail}`
}

export function sanitizeBrowserSnapshot(input: string, maxKB: number): string {
  const text = input
    .replace(/https?:\/\/[^\s)\]"']+/g, (match) => safeBrowserUrl(match))
    .replace(/((?:password|passwd|token|secret|api[_-]?key|authorization)\s*[:=]\s*)[^\s,;]+/gi, '$1<已隐藏>')
    .replace(
      /^(\s*-\s*(?:textbox|searchbox|spinbutton|combobox)\s+"[^"]*"(?:\s+\[[^\]]+\])*:\s*)(?:"[^"]*"|[^\n]+)$/gm,
      '$1<已隐藏>'
    )
  return truncateBrowserOutput(text, maxKB)
}

export function extractRefLabels(snapshot: string): Map<string, string> {
  const labels = new Map<string, string>()
  for (const line of snapshot.split('\n')) {
    const match = line.match(/\[ref=([^\]]+)\]/)
    if (!match) {
      continue
    }
    const label = line
      .replace(/^\s*-\s*/, '')
      .replace(/\s*\[ref=[^\]]+\]\s*$/, '')
      .trim()
    if (label) {
      labels.set(match[1], label.slice(0, 240))
    }
  }
  return labels
}
