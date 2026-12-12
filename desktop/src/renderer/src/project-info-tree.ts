/**
 * 项目信息面板的树解析。
 *
 * 项目信息本身是给大模型看的文本清单（缩进树 + 行末备注 + 业务摘要），
 * 面板要的是控件能渲染的结构，所以在渲染层把这份文本翻成节点；
 * 主进程不需要为「给人看」再算一遍目录。
 */

export interface InfoTreeNode {
  name: string
  /** 相对项目根的路径（无 ./ 前缀）。 */
  path: string
  kind: 'dir' | 'file'
  /** AI 写在项目信息里的功能描述（旧版文件备注）。 */
  note?: string
  /** 文件行末跟随的业务/功能标签。 */
  tags: string[]
  /** 该节点在项目信息里的原始行（去掉缩进、含备注），用于判断内容有没有变。 */
  raw: string
  children: InfoTreeNode[]
}

export interface InfoTree {
  nodes: InfoTreeNode[]
  /** 文件备注：相对路径 → 功能描述（旧版）。 */
  notes: Map<string, string>
  /** 文件行末标签：相对路径 → 标签名列表。 */
  tags: Map<string, string[]>
  /** 业务摘要条目。 */
  business: string[]
  fileCount: number
  directoryCount: number
}

/** 备注分隔符与 core 的 inlineTreeNotes 保持一致，不要改成普通横线。 */
const NOTE_SEPARATOR = ' — '

export function normalizeInfoPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim()
}

export function parseProjectInfoTree(content: string): InfoTree {
  const nodes: InfoTreeNode[] = []
  const notes = new Map<string, string>()
  const tags = new Map<string, string[]>()
  const business: string[] = []
  const stack: InfoTreeNode[] = []
  /** 项目信息行号 → 文件路径，用于把标签段里的 `L3` 还原到文件。 */
  const pathByLine = new Map<number, string>()
  let fileCount = 0
  let directoryCount = 0
  let section = ''

  for (const [index, raw] of content.split('\n').entries()) {
    const text = raw.trim()
    if (!text) {
      continue
    }
    if (text.startsWith('## ')) {
      section = text.slice(3).trim()
      continue
    }
    if (section === '标签') {
      const separator = text.indexOf(':')
      if (separator <= 0) {
        continue
      }
      const name = text.slice(0, separator).trim()
      for (const match of text.slice(separator + 1).matchAll(/L(\d+)/g)) {
        const path = pathByLine.get(Number(match[1]))
        if (!path || !name) {
          continue
        }
        const list = tags.get(path) ?? []
        if (!list.includes(name)) {
          list.push(name)
        }
        tags.set(path, list)
      }
      continue
    }
    if (text.startsWith('# ')) {
      const stats = text.match(/#\s*文件：(\d+)，目录：(\d+)/)
      if (stats) {
        fileCount = Number(stats[1])
        directoryCount = Number(stats[2])
      }
      continue
    }
    if (section === '业务摘要') {
      if (text.startsWith('- ')) {
        const note = text.slice(2).trim()
        if (note && note !== '（暂无）') {
          business.push(note)
        }
      }
      continue
    }
    if (section) {
      continue
    }
    // 根行只是占位，节点从它的子行开始。
    if (text === './' || text === '.') {
      stack.length = 0
      continue
    }

    const indent = raw.length - raw.trimStart().length
    const depth = Math.max(1, Math.floor(indent / 2))
    const isDir = text.endsWith('/')
    let name = isDir ? text.slice(0, -1) : text
    let note: string | undefined
    let nodeTags: string[] = []
    if (!isDir) {
      const at = text.indexOf(NOTE_SEPARATOR)
      if (at > 0) {
        name = text.slice(0, at)
        note = text.slice(at + NOTE_SEPARATOR.length).trim() || undefined
      }
      const bracket = name.match(/\s+\[([^\]]+)\]$/)
      if (bracket) {
        nodeTags = bracket[1]
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean)
        name = name.slice(0, bracket.index).trim()
      }
    }
    if (!name) {
      continue
    }

    stack.length = Math.min(stack.length, Math.max(0, depth - 1))
    const parent = stack[stack.length - 1]
    const node: InfoTreeNode = {
      name,
      path: parent ? `${parent.path}/${name}` : name,
      kind: isDir ? 'dir' : 'file',
      note,
      tags: nodeTags,
      raw: text,
      children: []
    }
    if (parent) {
      parent.children.push(node)
    } else {
      nodes.push(node)
    }
    if (isDir) {
      stack.push(node)
    } else {
      pathByLine.set(index + 1, node.path)
      if (note) {
        notes.set(node.path, note)
      }
      if (nodeTags.length) {
        tags.set(node.path, nodeTags)
      }
    }
  }

  return { nodes, notes, tags, business, fileCount, directoryCount }
}

/**
 * 与上一次的项目信息比较，找出内容发生变化的节点。
 *
 * 只按「这一行以前是否一模一样地存在」判断：文件备注被改写、文件新增都会命中，
 * 清单整体重排不会让所有节点都变成「变更」。
 */
export function changedInfoPaths(previous: string, next: string): Set<string> {
  const changed = new Set<string>()
  if (!previous.trim() || previous === next) {
    return changed
  }
  const seen = new Set(
    previous
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  )
  const walk = (list: InfoTreeNode[]): void => {
    for (const node of list) {
      if (!seen.has(node.raw)) {
        changed.add(node.path)
      }
      walk(node.children)
    }
  }
  walk(parseProjectInfoTree(next).nodes)
  return changed
}

/** 目录树里所有「文件」节点的路径，供按文件名搜索与高亮使用。 */
export function collectInfoFiles(nodes: InfoTreeNode[], into: InfoTreeNode[] = []): InfoTreeNode[] {
  for (const node of nodes) {
    if (node.kind === 'file') {
      into.push(node)
    } else {
      collectInfoFiles(node.children, into)
    }
  }
  return into
}
