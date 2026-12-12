/**
 * 快速扫描的共享策略：问题分类、关键词上限、按命中量分档。
 *
 * 路由层（决定要不要扫、产出关键词）与扫描层（决定给多少代码）都用这里的口径，
 * 避免两边各写一套阈值导致「判了该扫但按别的档输出」。
 */

/* ------------------------------------------------------------------ *
 * 关键词
 * ------------------------------------------------------------------ */

/** AI 一次最多给几个关键词：只设上限，不设下限，给 0~12 个都合法。 */
export const MAX_SCAN_KEYWORDS = 12

/** 关键词分隔符：路由经常把「中文释义 + 英文标识符」拼成一条，不拆开就永远 0 命中。 */
const KEYWORD_SEPARATORS = /[\s\u3000、，,／/|·•・;；:：]+/

/**
 * 把一条关键词拆成可做字面量检索的最小单元：
 * - 按空白与顿号/斜杠/竖线等分隔符切；
 * - 每段若同时含中英文（「主AI配置」「模型选择 model-pill」），再按字符类型切成
 *   英文标识符段与中文段，各自独立成词；
 * - 长度 < 2 的碎片丢弃（单字母、单字既搜不准也搜不完）。
 *
 * 中文段整段保留是有意的：界面文案本身就是有效检索词（「思考强度」能在 JSX 里命中），
 * 拆成单字反而会命满整个项目。
 */
function expandKeyword(raw: string): string[] {
  const out: string[] = []
  for (const piece of raw.split(KEYWORD_SEPARATORS)) {
    const text = piece.trim()
    if (!text) {
      continue
    }
    if (!/[\u4e00-\u9fa5]/.test(text) || !/[A-Za-z]/.test(text)) {
      out.push(text)
      continue
    }
    for (const run of text.match(/[\u4e00-\u9fa5]+|[A-Za-z_$][\w$.-]*|\d+/g) ?? []) {
      out.push(run)
    }
  }
  return out
}

/**
 * 清洗 AI 返回的关键词：拆词、去空白、丢弃空串、大小写不敏感去重、截断到上限。
 * 不做「少于 N 个就判不合格」的校验——数量少是正常情况，命中少时反而给更多上下文。
 *
 * 拆词是必须的：路由给的往往是「思维强度 reasoningEffort」这种复合短语，
 * 直接拿去按字面量检索必然 0 命中，整份扫描就白跑（实测单轮 ¥0.03 换来零信息）。
 * 超过上限时优先保留含英文标识符的词——中文释义词命中面太宽，压不住锚点。
 */
export function sanitizeScanKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      continue
    }
    for (const token of expandKeyword(item)) {
      const keyword = token.trim().slice(0, 60)
      if (keyword.length < 2) {
        continue
      }
      const key = keyword.toLowerCase()
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      tokens.push(keyword)
    }
  }
  if (tokens.length <= MAX_SCAN_KEYWORDS) {
    return tokens
  }
  const identifiers = tokens.filter((token) => /[A-Za-z_]/.test(token))
  const rest = tokens.filter((token) => !/[A-Za-z_]/.test(token))
  return [...identifiers, ...rest].slice(0, MAX_SCAN_KEYWORDS)
}

/**
 * 正则模式的关键词清洗：不拆词——分隔符（`|`、空格等）本身可能是正则的一部分。
 * 只做去空白、限长、去重，顺序保持原样。
 */
export function sanitizeScanPatterns(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const patterns: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      continue
    }
    const pattern = item.trim().slice(0, 200)
    if (pattern.length < 2 || seen.has(pattern)) {
      continue
    }
    seen.add(pattern)
    patterns.push(pattern)
    if (patterns.length >= MAX_SCAN_KEYWORDS) {
      break
    }
  }
  return patterns
}

/* ------------------------------------------------------------------ *
 * 分档：按去重后的命中位置数决定每个位置给多少行代码
 * ------------------------------------------------------------------ */

export type ScanTier = 'A' | 'B' | 'C' | 'D'

export interface ScanTierRule {
  tier: ScanTier
  /** 每个命中位置给几行代码；0 = 压成位置区间摘要（保留全部位置，不进代码）。 */
  linesPerHit: number
  /** 单个位置输出（含路径、行号、命中词、代码）的 token 硬上限。 */
  maxTokensPerHit: number
  /** 辅助面板 / 落盘里的档位说明。 */
  label: string
}

/**
 * 档位边界（用户 2026-12-09 指定）：
 *   A  ≤30 处     5 行 / 1K
 *   B  31~70 处   3 行 / 0.5K
 *   C  71~200 处  1 行 / 0.2K
 *   D  >200 处    不逐个展开，压缩到总行数 300 行以内
 *
 * 这里只管「能展开的位置每个给几行」；命中量大到不该逐个展开时，由
 * splitHitsByDistribution 的「密集模式」先把它们收成文件级摘要，剩下的零散位置
 * 再用本表定档。两者是串联关系，不互相校准。
 */
export const SCAN_TIER_RULES: Record<ScanTier, ScanTierRule> = {
  A: { tier: 'A', linesPerHit: 5, maxTokensPerHit: 1000, label: '每处 5 行（单处 ≤1K token）' },
  B: { tier: 'B', linesPerHit: 3, maxTokensPerHit: 500, label: '每处 3 行（单处 ≤0.5K token）' },
  C: { tier: 'C', linesPerHit: 1, maxTokensPerHit: 200, label: '每处 1 行（单处 ≤0.2K token）' },
  D: { tier: 'D', linesPerHit: 0, maxTokensPerHit: 0, label: '压缩到总行数 300 行以内' }
}

/** 按命中量定档，纯数量口径。 */
export function resolveScanTier(hitCount: number): ScanTierRule {
  if (hitCount <= 30) {
    return SCAN_TIER_RULES.A
  }
  if (hitCount <= 70) {
    return SCAN_TIER_RULES.B
  }
  if (hitCount <= 200) {
    return SCAN_TIER_RULES.C
  }
  return SCAN_TIER_RULES.D
}

/**
 * 子 AI（代码定位）专用定档：不启用 A/B，≤200 处统一每处 1 行（C 档）；
 * 超过 200 处或渲染超 300 行，走与主 AI 相同的 D 档位置摘要。
 */
export function resolveLocateTier(hitCount: number): ScanTierRule {
  return hitCount <= 200 ? SCAN_TIER_RULES.C : SCAN_TIER_RULES.D
}

/* ------------------------------------------------------------------ *
 * 密集模式：命中多、文件少 → 位置重复，不该逐个展开
 * ------------------------------------------------------------------ */

/**
 * 触发条件（用户 2026-12-02 指定，只看文件数，不看头部占比）：
 *   31~70 处且文件 < 10 → 原本 B 档要 3 行 × 70 = 210 行
 *   >70  处且文件 < 30 → 原本 C 档要 1 行 × 200 = 200 行，文件再少就该收成位置摘要
 * 文件数少说明是同一批内容被反复命中（字典 / 常量 / 分发逻辑 / 同类分支），
 * 逐个展开没有新信息，改为「每个文件一条位置摘要」，零散残余再按数量重新定档。
 */
export const SCAN_DENSE_HIT_MAX = 100
export const SCAN_DENSE_SMALL_FILES = 10
export const SCAN_DENSE_MEDIUM_FILES = 30
/** 密集模式下单文件命中达到这个数才收进摘要；1~2 处的零星文件留给零散侧。 */
export const SCAN_DENSE_MIN_HITS = 3

export function isDenseDistribution(hitCount: number, fileCount: number): boolean {
  if (hitCount > 30 && hitCount <= SCAN_DENSE_HIT_MAX) {
    return fileCount < SCAN_DENSE_SMALL_FILES
  }
  if (hitCount > SCAN_DENSE_HIT_MAX) {
    return fileCount < SCAN_DENSE_MEDIUM_FILES
  }
  return false
}

/* ------------------------------------------------------------------ *
 * 分布切分：头部文件只给数量，零散位置给代码
 * ------------------------------------------------------------------ *
 *
 * 检索结果常是双峰的：少数字典/常量/聚合文件吃掉大部分命中，真正的实现点
 * 零散散在别处。只看总数分档会把最有价值的零散位置一起压掉，
 * 所以 D 档（>200 处）先按文件分布切一刀：
 *   - 命中够多的文件只报路径 + 处数，命中不太多时再附行号区间；
 *   - 零散位置按剩余数量单独定档，给真正的代码摘录。
 * 没有文件命中够多（分布均匀）时保持原逻辑，不做切分。
 */

/**
 * 单个文件只要有这么多处命中就收进聚集摘要，不看它占全局的比例：
 * 一个文件被命中很多次，本身就是「位置没散开」，逐个展开只会重复。
 * 再叠加一个占比下限，避免小样本里 6 处就被当成聚集。
 */
export const SCAN_CLUSTER_MIN_RATIO = 0.12
export const SCAN_CLUSTER_MIN_HITS = 6
/** 聚集文件最多算几个，且不超过总文件数的这个比例。 */
export const SCAN_CLUSTER_MAX_FILES = 3
export const SCAN_CLUSTER_MAX_FILE_RATIO = 0.4
/**
 * 单个聚集文件的命中数超过它，就只给路径 + 处数，不再给行号区间。
 * 命中越多，区间越碎、信息密度越低，列出来反而占满预算。
 */
export const SCAN_CLUSTER_LINE_HINT_MAX = 40

export interface ScanClusterFile {
  path: string
  /** 该文件的去重命中位置数。 */
  hits: number
  /** 命中该文件的独立关键词数，用来区分「实现热点」和「同一串文本重复」。 */
  keywords: string[]
  /** 升序去重后的命中行号。 */
  lines: number[]
}

export interface ScanDistributionSplit<T> {
  /** 是否真的切了。false 时 clustered 为空、scattered 就是原始列表。 */
  detached: boolean
  /**
   * 是否走「密集模式」（命中多、文件少）。密集模式下 clustered 可能覆盖全部命中，
   * scattered 为空也照常输出摘要；常规模式同样允许零散侧为空。
   */
  denseMode: boolean
  clustered: ScanClusterFile[]
  scattered: T[]
  /** 原始命中的文件数。 */
  fileCount: number
  /** 头部单文件 / 前三文件的命中占比，写进报告方便解释口径。 */
  top1Ratio: number
  top3Ratio: number
}

/**
 * 按文件分布切分命中位置。泛型只要求 path/line，queries 可选（用来统计独立关键词数）。
 *
 * 两种模式共用「按文件命中数取头部」（均只在 D 档生效）：
 * 1. 密集模式：命中 31~100 且文件 <10、或 >100 且文件 <30。单文件 ≥3 处就收进摘要。
 * 2. 常规模式：单文件 ≥max(6, 全局 12%) 就收进摘要，不看它占全局多少，
 *    最多取 3 个文件（且 ≤40% 文件数）。
 */
export function splitHitsByDistribution<T extends { path: string; line: number; queries?: string[] }>(
  locations: T[]
): ScanDistributionSplit<T> {
  const byPath = new Map<string, T[]>()
  for (const loc of locations) {
    const list = byPath.get(loc.path)
    if (list) {
      list.push(loc)
    } else {
      byPath.set(loc.path, [loc])
    }
  }
  const total = locations.length
  const fileCount = byPath.size
  const unchanged: ScanDistributionSplit<T> = {
    detached: false,
    denseMode: false,
    clustered: [],
    scattered: locations,
    fileCount,
    top1Ratio: 0,
    top3Ratio: 0
  }
  if (total === 0) {
    return unchanged
  }
  // 聚集摘要是一种压缩手段，只在 D 档（>200 处）启用。
  // A/B/C 已按命中数定好每处行数，展开量在预算内；提前切分布会让「命中很少却看不到代码」。
  if (total <= 200) {
    return unchanged
  }

  const ranked = [...byPath.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
  )
  const top1Ratio = ranked[0][1].length / total
  const top3Ratio = ranked.slice(0, 3).reduce((sum, item) => sum + item[1].length, 0) / total
  const denseMode = isDenseDistribution(total, fileCount)

  // 不再要求「头部吃掉全局 40%」才切：任意文件命中够多就单独收成摘要，
  // 哪怕它只占少数（例：一个常量文件 19 处、其余散在 24 个文件里）。
  const minHits = denseMode
    ? SCAN_DENSE_MIN_HITS
    : Math.max(SCAN_CLUSTER_MIN_HITS, Math.ceil(total * SCAN_CLUSTER_MIN_RATIO))
  const maxFiles = denseMode
    ? fileCount
    : Math.max(1, Math.min(SCAN_CLUSTER_MAX_FILES, Math.floor(fileCount * SCAN_CLUSTER_MAX_FILE_RATIO)))
  const clusterPaths = new Set<string>()
  const clustered: ScanClusterFile[] = []
  for (const [path, list] of ranked) {
    if (clustered.length >= maxFiles || list.length < minHits) {
      break
    }
    const keywords = new Set<string>()
    for (const loc of list) {
      for (const query of loc.queries ?? []) {
        keywords.add(query.toLowerCase())
      }
    }
    clusterPaths.add(path)
    clustered.push({
      path,
      hits: list.length,
      keywords: [...keywords],
      lines: [...new Set(list.map((item) => item.line))].sort((a, b) => a - b)
    })
  }
  if (clustered.length === 0) {
    return { ...unchanged, top1Ratio, top3Ratio }
  }

  // 零散侧为 0 也算切成功：单个文件命中很多次时全部收进摘要，
  // 零散残留多时就按剩余数量走 A~E 档，两者都不亏。
  const scattered = locations.filter((loc) => !clusterPaths.has(loc.path))
  return { detached: true, denseMode, clustered, scattered, fileCount, top1Ratio, top3Ratio }
}

/** 把升序行号压成最多 maxRanges 段区间文本，例如 `L120-128, L210-215 …`。 */
export function compressLineRanges(lines: number[], maxRanges = 3): string {
  if (lines.length === 0) {
    return ''
  }
  const ranges: { start: number; end: number }[] = []
  let start = lines[0]
  let prev = lines[0]
  for (const line of lines.slice(1)) {
    // 间隔 ≤2 行的命中视为同一段，避免碎成一堆单行区间。
    if (line - prev <= 3) {
      prev = line
      continue
    }
    ranges.push({ start, end: prev })
    start = line
    prev = line
  }
  ranges.push({ start, end: prev })
  const shown = ranges
    .slice(0, maxRanges)
    .map((range) => (range.start === range.end ? `L${range.start}` : `L${range.start}-${range.end}`))
  return ranges.length > maxRanges ? `${shown.join(', ')} …` : shown.join(', ')
}
