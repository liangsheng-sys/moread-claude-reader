// 扫描页 OCR 行的阅读顺序。正文（sections.json）和阅读器的透明文字层都按这里排出的顺序，
// 两边逐字一致，划线、Claude 的批注引文才对得上。
//
// 做法（XY-cut 的简化版）：
//   1. 行先按 y 排（和以前一样）；
//   2. 把行归成「块」：下一行在上一行正下方不远、左右范围大半重叠、行高相近，就算同一块（同一栏的一段）；
//   3. 只有某一块被别的块的行「插队」（多栏、图文混排时按 y 排会交错）时才重排：
//      块之间能横切（上下）就按上下，能竖切（左右）就按左右，递归下去；切不开的一组照旧按 y 排。
//   没有插队的页（普通单栏页）结果和以前逐字相同。
import { joinLines, normalizeChars, tidy } from './extract.js'

export const MIN_SCORE = 0.5
// 文字层的排序版本：1 = 识别结果原样（文字层）/ 按 y 排（正文）；2 = 分栏分块
export const OCR_LAYOUT = 2

const byRow = (a, b) => (Math.abs(a.b[1] - b.b[1]) < 0.006 ? a.b[0] - b.b[0] : a.b[1] - b.b[1])
const median = xs => [...xs].sort((a, b) => a - b)[xs.length >> 1]
const height = l => l.b[3] - l.b[1]
const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0)

/** 参与排版的行：置信度够、不是空串。 */
export const usableLines = lines => (lines ?? []).filter(l => l.s >= MIN_SCORE && l.t.trim())

// 行距：相邻两行底边之差的中位数。OCR 的行框紧贴字形，比排版字号小，直接当行高会把普通行距误判成分段，
// 改用行距推算行高：正常行距 < 1.9 倍行高，段间距才会超过。
const pitchOf = gaps => {
  const g = gaps.filter(x => x > 0)
  return g.length >= 3 ? median(g) * 1000 : null
}
const gapsOf = ls => ls.slice(1).map((l, i) => l.b[3] - ls[i].b[3])

/** 一组行 → 文字。margins：正文左右边界（千分之一页宽），判断短行 / 缩进分段用。 */
const marginsOf = (ls, wide) => {
  const long = ls.filter(l => l.b[2] - l.b[0] > wide)
  return long.length >= 3 ? { left: median(long.map(l => l.b[0] * 1000)), right: median(long.map(l => l.b[2] * 1000)) } : null
}
// 整页的边界：长行（超过半页宽）的中位数，没有就取所有行的最左、最右
const pageMargins = ls => marginsOf(ls, 0.5) ?? { left: Math.min(...ls.map(l => l.b[0] * 1000)), right: Math.max(...ls.map(l => l.b[2] * 1000)) }
function joinOcr(ls, pitch, margins) {
  // 换成「向上为正」的坐标，单位为页面的千分之一
  return joinLines(ls.map(l => ({ text: l.t, y: -l.b[3] * 1000, h: pitch ? pitch / 1.5 : height(l) * 1000, x0: l.b[0] * 1000, x1: l.b[2] * 1000 })), margins)
}

/** 以前的做法：整页按 y 排、一起拼。 */
function legacyText(sorted) {
  return tidy(joinOcr(sorted, pitchOf(gapsOf(sorted)), marginsOf(sorted, 0.5) ?? {}))
}

/** 按 y 排好的行 → 块。 */
function buildBlocks(sorted) {
  const blocks = []
  const owner = []
  const placed = []
  for (const l of sorted) {
    const [x0, y0, x1, y1] = l.b
    const h = y1 - y0
    let best = null, bestScore = Infinity
    for (const B of blocks) {
      const p = B.lines.at(-1)
      const bh = median(B.lines.map(height))
      const ph = height(p)
      const near = r => h <= r * 1.5 && h >= r / 1.5
      if (!near(bh) && !near(ph)) continue
      let score
      if (overlap(y0, y1, p.b[1], p.b[3]) > 0.5 * Math.min(h, ph)) {
        // 同一行被识别成了两段：紧挨在上一段右边、没超出这一块的左右范围
        if (x0 >= p.b[2] - 0.2 * h && x0 - p.b[2] < 3 * bh && x1 <= B.x1 + h) score = -1
        else continue
      } else {
        if (y0 < p.b[1] + 0.5 * Math.min(h, ph)) continue
        const gap = y0 - p.b[3]
        if (gap > 6 * bh) continue
        const o = overlap(x0, x1, B.x0, B.x1), wB = B.x1 - B.x0
        if (o < 0.5 * Math.min(x1 - x0, wB)) continue
        // 一栏不会突然变宽（下面接着通栏的正文就另起一块，免得把两栏连成一片）
        if (B.lines.length >= 3 && x1 - x0 > 1.3 * wB) continue
        // 空得多（空行、段间距）也算同一栏：左右范围要差不多，中间也没夹着别的字（标题、图注）
        if (gap > 1.5 * bh && (o < 0.7 * Math.max(x1 - x0, wB) || placed.some(m => m.b[1] >= p.b[3] - 0.001 && m.b[3] <= y0 + 0.001 && overlap(m.b[0], m.b[2], Math.min(x0, B.x0), Math.max(x1, B.x1)) > 0))) continue
        score = gap
      }
      if (score < bestScore) { best = B; bestScore = score }
    }
    if (!best) { best = { lines: [], x0, x1, y0, y1 }; blocks.push(best) }
    best.lines.push(l)
    best.x0 = Math.min(best.x0, x0); best.x1 = Math.max(best.x1, x1)
    best.y0 = Math.min(best.y0, y0); best.y1 = Math.max(best.y1, y1)
    owner.push(best)
    placed.push(l)
  }
  return { blocks, owner }
}

// 沿一个方向把块分成互不重叠的几组（中间有空隙才分）
function split(items, lo, hi) {
  const s = [...items].sort((a, b) => lo(a) - lo(b))
  const out = [[s[0]]]
  let end = hi(s[0])
  for (const it of s.slice(1)) {
    if (lo(it) > end) out.push([it])
    else out.at(-1).push(it)
    end = Math.max(end, hi(it))
  }
  return out
}
// 先上下切、再左右切，递归；返回块的分组，单块的组已定序，多块的组切不开
function xyCut(blocks) {
  if (blocks.length <= 1) return [blocks]
  const rows = split(blocks, b => b.y0, b => b.y1)
  if (rows.length > 1) return rows.flatMap(xyCut)
  const cols = split(blocks, b => b.x0, b => b.x1)
  if (cols.length > 1 && !tableLike(cols)) return cols.flatMap(xyCut)
  return [blocks]
}

// 目录、表格：左右几列逐行对齐，其中一列是页码、编号这种很短的字（至少三行）。这种按行读才对，不拆成栏
const sameRow = (a, b) => overlap(a.b[1], a.b[3], b.b[1], b.b[3]) > 0.5 * Math.min(height(a), height(b))
function tableLike(cols) {
  const ls = cols.map(g => g.flatMap(b => b.lines))
  const paired = ls.map((mine, i) => mine.filter(l => ls.some((o, j) => j !== i && o.some(m => sameRow(l, m)))).length / mine.length)
  const short = ls.map(mine => median(mine.map(l => [...l.t.trim()].length)) <= 5)
  const aligned = ls.map((mine, i) => mine.length >= 3 && paired[i] >= 0.6)
  return aligned.some((a, i) => a && short[i]) && aligned.filter(Boolean).length >= 2
}

/** 一页的识别结果 → { lines: 按阅读顺序排好的行, text: 正文 }。 */
export function layoutPage(raw) {
  const sorted = usableLines(raw).sort(byRow)
  if (!sorted.length) return { lines: [], text: '' }
  const { blocks, owner } = buildBlocks(sorted)
  // 有没有块被插队：某块的行在 y 序里断开后又接上
  const seen = new Set()
  let cut = false
  for (let i = 0; i < owner.length && !cut; i++) {
    if (i && owner[i] !== owner[i - 1] && seen.has(owner[i])) cut = true
    seen.add(owner[i])
  }
  if (!cut) return { lines: sorted, text: legacyText(sorted) }

  const groups = xyCut(blocks)
  const lines = groups.flatMap(g => g.length === 1 ? g[0].lines : g.flatMap(b => b.lines).sort(byRow))
  if (lines.every((l, i) => l === sorted[i])) return { lines: sorted, text: legacyText(sorted) }
  // 行距取各块内部的（多栏交错时整页算会乱）
  // 左右边界：块里长行够多（一栏正文）就用这一块自己的，零星几行的图注、标签沿用整页的（和以前一样各自成段）
  const pagePitch = pitchOf(blocks.flatMap(b => gapsOf(b.lines)))
  const page = pageMargins(sorted)
  const parts = groups.map(g => {
    if (g.length > 1) return joinOcr(g.flatMap(b => b.lines).sort(byRow), pagePitch, page)
    const b = g[0]
    return joinOcr(b.lines, pitchOf(gapsOf(b.lines)) ?? pagePitch, marginsOf(b.lines, (b.x1 - b.x0) * 0.5) ?? page)
  })
  return { lines, text: tidy(parts.join('\n')) }
}

export const ocrPageText = raw => layoutPage(raw).text

/** 某一版排序下，文字层上的行序（阅读器按这个顺序叠 span，选中的文字、划线的引文都按它）。 */
export function layerLines(raw, version = OCR_LAYOUT) {
  if (version === 1) return (raw ?? []).filter(l => l.s >= MIN_SCORE)
  return layoutPage(raw).lines
}

// 去掉空白后的逐字序列，并记下每个字来自哪一行的第几个字（与 web/anchor.js 的 findQuote 同规则）
function flatten(lines) {
  let flat = ''
  const src = []
  const index = new Map()
  for (const l of lines) {
    const t = normalizeChars(l.t)
    const at = []
    for (let i = 0; i < t.length; i++) {
      if (/\s/.test(t[i])) continue
      at[i] = flat.length
      flat += t[i]
      src.push([l, i])
    }
    index.set(l, at)
  }
  return { flat, src, index }
}

/**
 * 旧版文字层上划的线，换到新顺序下应该引哪段原文。
 * 旧引文在新顺序里本来就找得到 → null（不用改）；旧引文覆盖的字在新顺序里散成几段时，取最长的连续一段
 * （串进正文的图注、装饰字会被甩掉）。找不到对应 → null。
 */
export function remapQuote(raw, quote, fromVersion) {
  const q = normalizeChars(quote ?? '').replace(/\s+/g, '')
  if (q.length < 2) return null
  const { lines, text } = layoutPage(raw)
  const now = flatten(lines)
  if (now.flat.includes(q)) return null
  const before = flatten(layerLines(raw, fromVersion))
  const at = before.flat.indexOf(q)
  if (at < 0) return null
  const pos = []
  for (let k = at; k < at + q.length; k++) {
    const [l, i] = before.src[k]
    const p = now.index.get(l)?.[i]
    if (p != null) pos.push(p)
  }
  pos.sort((a, b) => a - b)
  let best = [0, 0], start = 0
  for (let k = 1; k <= pos.length; k++) {
    if (k < pos.length && pos[k] === pos[k - 1] + 1) continue
    if (k - start > best[1] - best[0]) best = [start, k]
    start = k
  }
  if (best[1] - best[0] < 2) return null
  const from = pos[best[0]], to = pos[best[1] - 1]
  // 从正文里截，保留西文之间的空格；正文与文字层逐字一致（tidy 只动空白和兼容字符）
  const textAt = []
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) textAt.push(i)
  if (textAt.length !== now.flat.length) return now.flat.slice(from, to + 1)
  return text.slice(textAt[from], textAt[to] + 1)
}
