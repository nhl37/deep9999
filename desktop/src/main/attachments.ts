import { randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, clipboard, dialog, nativeImage, type OpenDialogOptions } from 'electron'
import {
  isImageAttachment,
  isTextAttachment,
  MAX_ATTACHMENT_CHARS,
  MAX_ATTACHMENTS,
  MAX_IMAGE_OUTPUT_BYTES,
  MAX_IMAGE_SIDE,
  MAX_IMAGE_SOURCE_BYTES,
  MAX_IMAGES,
  MAX_TOTAL_ATTACHMENT_CHARS
} from '@shared/attachments'
import type {
  AttachmentReadResult,
  ChatAttachment,
  ChatAttachmentImage,
  ChatAttachmentText
} from '@shared/types'

/** 最多读取的字节数：UTF-8 单字符最多 4 字节，再多也没必要进 prompt。 */
const MAX_READ_BYTES = MAX_ATTACHMENT_CHARS * 4

/** 明确的图片格式。deepseek-flash 原生支持视觉输入，不必再当二进制拒绝。 */
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp'
}

/** 明确无法作为纯文本发给模型的常见格式（图片在上面单独处理）。 */
const BINARY_EXTENSIONS = new Set(
  [
    'svgz', 'pdf', 'zip', 'gz', 'tgz', 'tar', 'rar', '7z', 'exe', 'dll', 'so', 'dylib',
    'bin', 'class', 'jar', 'pyc', 'woff', 'woff2', 'ttf', 'otf', 'mp3', 'mp4', 'avi',
    'mov', 'docx', 'xlsx', 'pptx', 'sqlite', 'db'
  ].map((item) => `.${item}`)
)

function dialogParent(): BrowserWindow | null {
  const window = BrowserWindow.getFocusedWindow()
  return window && !window.isDestroyed() ? window : null
}

const ATTACHMENT_FILE_FILTERS = [
  {
    name: '图片（png / jpg / gif / webp / bmp）',
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']
  },
  {
    name: '文本 / 代码 / 数据文件',
    extensions: [
      'txt', 'md', 'markdown', 'log', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml',
      'toml', 'ini', 'conf', 'env', 'xml', 'html', 'htm', 'css', 'scss', 'less',
      'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java', 'kt', 'go', 'rs',
      'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'sh', 'bash', 'zsh', 'sql',
      'swift', 'scala', 'vue', 'svelte', 'gradle', 'properties', 'gitignore'
    ]
  },
  { name: '所有文件', extensions: ['*'] }
]

export async function pickAttachments(projectRoot: string | null): Promise<AttachmentReadResult> {
  const options: OpenDialogOptions = {
    title: '选择要发送给 AI 的附件',
    properties: ['openFile', 'multiSelections'],
    filters: ATTACHMENT_FILE_FILTERS
  }
  const parent = dialogParent()
  const { canceled, filePaths } = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (canceled || filePaths.length === 0) {
    return { attachments: [], errors: [] }
  }
  return readAttachmentFiles(filePaths, projectRoot)
}

/**
 * 从系统剪贴板读取附件：文件管理器复制文件给的是 text/uri-list（个别壳只写纯文本路径），
 * 截图工具复制的是位图，两种都转成和「选文件 / 拖放」一样的 ChatAttachment。
 */
export async function readClipboardAttachments(
  projectRoot: string | null
): Promise<AttachmentReadResult> {
  const paths = clipboardFilePaths()
  if (paths.length > 0) {
    return readAttachmentFiles(paths, projectRoot)
  }
  const image = clipboard.readImage()
  if (image.isEmpty()) {
    return { attachments: [], errors: [] }
  }
  const errors: string[] = []
  const clock = clockStamp()
  const buffer = image.toPNG()
  const encoded = await encodeForModel(buffer, `剪贴板图片-${clock}`, errors)
  if (!encoded) {
    return { attachments: [], errors }
  }
  const extension = encoded.mimeType === 'image/png' ? 'png' : 'jpg'
  const name = `剪贴板图片-${clock}.${extension}`
  return {
    attachments: [
      {
        id: randomUUID(),
        name,
        // 剪贴板图片没有磁盘路径；用唯一伪路径兼顾去重与追溯，不参与文件读写。
        path: `clipboard://${randomUUID()}/${name}`,
        displayPath: name,
        size: buffer.length,
        kind: 'image',
        mimeType: encoded.mimeType,
        base64: encoded.base64,
        width: encoded.width,
        height: encoded.height,
        resized: encoded.resized
      }
    ],
    errors
  }
}

/**
 * 渲染层把粘贴进来的位图（data URL）交给主进程压缩与限额。
 * 部分截图工具在 Linux 下不会让 clipboard.readImage() 读到内容，
 * 但渲染层的 clipboardData.files 里能拿到 File，这条链路更可靠。
 */
export async function readClipboardImageData(
  dataUrl: unknown,
  fallbackName?: unknown
): Promise<AttachmentReadResult> {
  if (typeof dataUrl !== 'string') {
    return { attachments: [], errors: [] }
  }
  const matched = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl.trim())
  if (!matched) {
    return { attachments: [], errors: ['剪贴板图片格式无法识别'] }
  }
  const buffer = Buffer.from(matched[2], 'base64')
  if (buffer.length === 0) {
    return { attachments: [], errors: ['剪贴板图片内容为空'] }
  }
  if (buffer.length > MAX_IMAGE_SOURCE_BYTES) {
    return {
      attachments: [],
      errors: [`剪贴板图片超过 ${Math.round(MAX_IMAGE_SOURCE_BYTES / 1024 / 1024)}MB，请先压缩后再添加`]
    }
  }
  const base =
    typeof fallbackName === 'string' && fallbackName.trim()
      ? fallbackName.trim().slice(0, 80)
      : '粘贴的图片'
  const errors: string[] = []
  const encoded = await encodeForModel(buffer, base, errors)
  if (!encoded) {
    return { attachments: [], errors }
  }
  const name = `${base}-${clockStamp()}.${encoded.mimeType === 'image/png' ? 'png' : 'jpg'}`
  return {
    attachments: [
      {
        id: randomUUID(),
        name,
        // 粘贴的位图没有磁盘路径；用唯一伪路径兼顾去重与追溯，不参与文件读写。
        path: `clipboard://${randomUUID()}/${name}`,
        displayPath: name,
        size: buffer.length,
        kind: 'image',
        mimeType: encoded.mimeType,
        base64: encoded.base64,
        width: encoded.width,
        height: encoded.height,
        resized: encoded.resized
      }
    ],
    errors
  }
}

/** HHMMSS，用于给剪贴板图片起可读的文件名。 */
function clockStamp(): string {
  const now = new Date()
  return [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((value) => String(value).padStart(2, '0'))
    .join('')
}

/** 剪贴板里的文件路径：优先 text/uri-list，退化成纯文本里的绝对路径。 */
function clipboardFilePaths(): string[] {
  const found: string[] = []
  pushFileUris(clipboard.read('text/uri-list'), found, false)
  if (found.length === 0) {
    // 部分文件管理器只把路径写进纯文本；只认确实存在的绝对路径，避免把普通文本当成附件。
    pushFileUris(clipboard.read('text/plain'), found, true)
  }
  return Array.from(new Set(found)).slice(0, MAX_ATTACHMENTS)
}

function pushFileUris(raw: string, target: string[], allowPlainPath: boolean): void {
  if (!raw) {
    return
  }
  for (const line of raw.split(/\r?\n/)) {
    const value = line.trim()
    if (!value || value.startsWith('#')) {
      continue
    }
    if (value.startsWith('file://')) {
      try {
        target.push(fileURLToPath(value))
      } catch {
        // 非法 file URI 直接跳过
      }
      continue
    }
    if (allowPlainPath && path.isAbsolute(value) && existsSync(value)) {
      target.push(value)
    }
  }
}

/** 从本地路径读取附件；路径来自系统选择器、渲染层拖放或剪贴板粘贴。 */
export async function readAttachmentFiles(
  paths: unknown,
  projectRoot: string | null
): Promise<AttachmentReadResult> {
  const candidates = Array.isArray(paths)
    ? paths.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
  const attachments: ChatAttachment[] = []
  const errors: string[] = []
  let totalChars = 0
  let imageCount = 0

  for (const filePath of candidates) {
    if (attachments.length >= MAX_ATTACHMENTS) {
      errors.push(`附件数量超过 ${MAX_ATTACHMENTS} 个，其余文件已忽略`)
      break
    }
    try {
      const stat = await fs.stat(filePath)
      if (!stat.isFile()) {
        errors.push(`${path.basename(filePath)}：不是普通文件`)
        continue
      }
      const extension = path.extname(filePath).toLowerCase()
      if (IMAGE_MIME_BY_EXT[extension]) {
        if (imageCount >= MAX_IMAGES) {
          errors.push(`图片超过 ${MAX_IMAGES} 张，其余图片已忽略`)
          continue
        }
        if (stat.size > MAX_IMAGE_SOURCE_BYTES) {
          errors.push(
            `${path.basename(filePath)}：原图超过 ${Math.round(MAX_IMAGE_SOURCE_BYTES / 1024 / 1024)}MB，请先压缩后再添加`
          )
          continue
        }
        const buffer = await fs.readFile(filePath)
        const image = await encodeForModel(buffer, path.basename(filePath), errors)
        if (!image) {
          continue
        }
        imageCount++
        attachments.push({
          id: randomUUID(),
          name: path.basename(filePath),
          path: filePath,
          displayPath: displayPath(filePath, projectRoot),
          size: stat.size,
          kind: 'image',
          mimeType: image.mimeType,
          base64: image.base64,
          width: image.width,
          height: image.height,
          resized: image.resized
        })
        continue
      }
      if (BINARY_EXTENSIONS.has(extension)) {
        errors.push(`${path.basename(filePath)}：该格式暂不支持（可添加图片或文本文件）`)
        continue
      }

      const bytesToRead = Math.min(stat.size, MAX_READ_BYTES)
      const buffer = Buffer.alloc(bytesToRead)
      if (bytesToRead > 0) {
        const handle = await fs.open(filePath, 'r')
        try {
          await handle.read(buffer, 0, bytesToRead, 0)
        } finally {
          await handle.close()
        }
      }
      // NUL 字节通常意味着二进制内容，送进 prompt 只会产生乱码和额外开销。
      if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) {
        errors.push(`${path.basename(filePath)}：检测到二进制内容，已跳过`)
        continue
      }

      let content = buffer.toString('utf8')
      const truncatedByBytes = stat.size > bytesToRead
      if (content.length > MAX_ATTACHMENT_CHARS) {
        content = content.slice(0, MAX_ATTACHMENT_CHARS)
      }
      const remaining = MAX_TOTAL_ATTACHMENT_CHARS - totalChars
      if (remaining <= 0) {
        errors.push(`附件总字符数超过 ${MAX_TOTAL_ATTACHMENT_CHARS}，其余文件已忽略`)
        break
      }
      const truncated = truncatedByBytes || content.length > remaining
      if (truncated && !truncatedByBytes) {
        content = content.slice(0, remaining)
      }
      totalChars += content.length

      attachments.push({
        id: randomUUID(),
        name: path.basename(filePath),
        path: filePath,
        displayPath: displayPath(filePath, projectRoot),
        size: stat.size,
        kind: 'text',
        content,
        truncated
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${path.basename(filePath)}：读取失败（${message}）`)
    }
  }

  return { attachments, errors }
}

/**
 * 图片压缩：最长边不超过 MAX_IMAGE_SIDE，再按需继续缩小到体积上限内。
 * 视觉 token 与图片尺寸直接相关，这一步是"省钱"而不是单纯省磁盘。
 */
async function encodeForModel(
  buffer: Buffer,
  name: string,
  errors: string[]
): Promise<{ mimeType: string; base64: string; width: number; height: number; resized: boolean } | null> {
  const source = nativeImage.createFromBuffer(buffer)
  if (source.isEmpty()) {
    errors.push(`${name}：无法识别图片内容`)
    return null
  }
  const original = source.getSize()
  if (original.width <= 0 || original.height <= 0) {
    errors.push(`${name}：图片尺寸无效`)
    return null
  }

  let side = MAX_IMAGE_SIDE
  for (let attempt = 0; attempt < 3; attempt++) {
    const scale = Math.min(1, side / Math.max(original.width, original.height))
    const width = Math.max(1, Math.round(original.width * scale))
    const height = Math.max(1, Math.round(original.height * scale))
    const working = scale < 1
      ? source.resize({ width, height, quality: 'good' })
      : source

    const hasAlpha = hasTransparency(working)
    const encoded = hasAlpha
      ? { mimeType: 'image/png', data: working.toPNG() }
      : { mimeType: 'image/jpeg', data: working.toJPEG(82) }
    if (encoded.data.length <= MAX_IMAGE_OUTPUT_BYTES) {
      return {
        mimeType: encoded.mimeType,
        base64: encoded.data.toString('base64'),
        width,
        height,
        resized: scale < 1
      }
    }
    side = Math.floor(side * 0.7)
  }
  errors.push(`${name}：压缩后仍超过 1.5MB，已跳过`)
  return null
}

function hasTransparency(image: Electron.NativeImage): boolean {
  try {
    const bitmap = image.toBitmap()
    for (let index = 3; index < bitmap.length; index += 4) {
      if (bitmap[index] !== 255) {
        return true
      }
    }
  } catch {
    // 取不到位图时按不透明处理，统一转 JPEG。
  }
  return false
}

function displayPath(filePath: string, projectRoot: string | null): string {
  if (!projectRoot) {
    return path.basename(filePath)
  }
  const relative = path.relative(projectRoot, filePath)
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join('/')
  }
  return path.basename(filePath)
}

/** 渲染层回传的附件在入 prompt 前再做一次硬校验，避免超长内容冲爆请求。 */
export function normalizeIncomingAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: ChatAttachment[] = []
  let totalChars = 0
  let imageCount = 0
  const maxBase64Chars = Math.ceil((MAX_IMAGE_OUTPUT_BYTES * 4) / 3) + 8

  for (const item of raw) {
    if (result.length >= MAX_ATTACHMENTS || totalChars >= MAX_TOTAL_ATTACHMENT_CHARS) {
      break
    }
    if (!item || typeof item !== 'object') {
      continue
    }
    const value = item as Partial<ChatAttachment>
    if (
      typeof value.name !== 'string' ||
      typeof value.path !== 'string' ||
      typeof value.displayPath !== 'string'
    ) {
      continue
    }
    const common = {
      id: typeof value.id === 'string' ? value.id : randomUUID(),
      name: value.name.slice(0, 300),
      path: value.path,
      displayPath: value.displayPath.slice(0, 500),
      size: Number.isFinite(value.size) ? Math.max(0, Number(value.size)) : 0
    }

    if (value.kind === 'image') {
      if (imageCount >= MAX_IMAGES) {
        continue
      }
      if (
        typeof value.base64 !== 'string' ||
        !value.base64 ||
        value.base64.length > maxBase64Chars ||
        typeof value.mimeType !== 'string' ||
        !value.mimeType.startsWith('image/')
      ) {
        continue
      }
      imageCount++
      result.push({
        ...common,
        kind: 'image',
        mimeType: value.mimeType.slice(0, 40),
        base64: value.base64,
        width: Number.isFinite(value.width) ? Math.max(1, Math.round(Number(value.width))) : 0,
        height: Number.isFinite(value.height) ? Math.max(1, Math.round(Number(value.height))) : 0,
        resized: Boolean(value.resized)
      })
      continue
    }

    if (value.kind !== 'text' || typeof value.content !== 'string') {
      continue
    }
    const remaining = MAX_TOTAL_ATTACHMENT_CHARS - totalChars
    const content = value.content.slice(0, Math.min(MAX_ATTACHMENT_CHARS, remaining))
    if (!content && result.length > 0) {
      break
    }
    totalChars += content.length
    result.push({
      ...common,
      kind: 'text',
      content,
      truncated: Boolean(value.truncated) || content.length < value.content.length
    })
  }
  return result
}

/** 把文本附件正文拼成模型可读的上下文块；图片走多模态 content，不占文本上下文。 */
export function buildAttachmentContext(attachments: ChatAttachment[]): string {
  return attachments
    .filter(isTextAttachment)
    .map((item: ChatAttachmentText) => {
      const label = item.truncated ? `${item.displayPath}（内容过长，已截断）` : item.displayPath
      return `附件：${label}\n\`\`\`\`\n${item.content}\n\`\`\`\``
    })
    .join('\n\n')
}

export function imageAttachments(attachments: ChatAttachment[]): ChatAttachmentImage[] {
  return attachments.filter(isImageAttachment)
}
