import type {
  ChatAttachment,
  ChatAttachmentImage,
  ChatAttachmentMeta,
  ChatAttachmentText
} from './types'

/** 单个文本附件最多读入的字符数；按"省钱"原则给prompt设硬上限。 */
export const MAX_ATTACHMENT_CHARS = 120_000
/** 单次提问最多携带的附件数量。 */
export const MAX_ATTACHMENTS = 10
/** 所有文本附件正文合计的字符上限。 */
export const MAX_TOTAL_ATTACHMENT_CHARS = 300_000

/** 图片限制：原图不要太大，发给模型前会压缩，控制视觉 token 成本。 */
export const MAX_IMAGES = 5
export const MAX_IMAGE_SOURCE_BYTES = 15 * 1024 * 1024
export const MAX_IMAGE_OUTPUT_BYTES = 1.5 * 1024 * 1024
export const MAX_IMAGE_SIDE = 1600

/** 仅上传附件、没有输入文字时用的提问文本。 */
export function attachmentPrompt(attachments: ChatAttachmentMeta[]): string {
  const names = attachments.map((item) => item.name).join('、')
  return `请分析我上传的附件：${names}`
}

export function attachmentMeta(attachment: ChatAttachment): ChatAttachmentMeta {
  const { id, name, path, displayPath, size } = attachment
  if (attachment.kind === 'image') {
    const { mimeType, width, height, resized } = attachment
    return { id, name, path, displayPath, size, kind: 'image', mimeType, width, height, resized }
  }
  return {
    id,
    name,
    path,
    displayPath,
    size,
    kind: 'text',
    truncated: attachment.truncated
  }
}

export function imageDataUrl(image: ChatAttachmentImage): string {
  return `data:${image.mimeType};base64,${image.base64}`
}

export function isTextAttachment(attachment: ChatAttachment): attachment is ChatAttachmentText {
  return attachment.kind === 'text'
}

export function isImageAttachment(attachment: ChatAttachment): attachment is ChatAttachmentImage {
  return attachment.kind === 'image'
}

export function formatAttachmentSize(size: number): string {
  if (size < 1024) {
    return `${size} B`
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}
