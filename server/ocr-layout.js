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

/**
 * 一页的识别结果 → { lines: 按阅读顺序排好的行, text: 正文, aside: 不算正文的行 }。
 * manual：用户（或 Claude 建议、用户确认）手动排的顺序，见 manualLayout；有就以它为准。
 */
export function layoutPage(raw, manual = null) {
  if (manual) return manualLayout(raw, manual)
  const sorted = usableLines(raw).sort(byRow)
  if (!sorted.length) return { lines: [], text: '', aside: [] }
  const { blocks, owner } = buildBlocks(sorted)
  // 有没有块被插队：某块的行在 y 序里断开后又接上
  const seen = new Set()
  let cut = false
  for (let i = 0; i < owner.length && !cut; i++) {
    if (i && owner[i] !== owner[i - 1] && seen.has(owner[i])) cut = true
    seen.add(owner[i])
  }
  if (!cut) return { lines: sorted, text: legacyText(sorted), aside: [] }

  const groups = xyCut(blocks)
  const lines = groups.flatMap(g => g.length === 1 ? g[0].lines : g.flatMap(b => b.lines).sort(byRow))
  if (lines.every((l, i) => l === sorted[i])) return { lines: sorted, text: legacyText(sorted), aside: [] }
  // 行距取各块内部的（多栏交错时整页算会乱）
  // 左右边界：块里长行够多（一栏正文）就用这一块自己的，零星几行的图注、标签沿用整页的（和以前一样各自成段）
  const pagePitch = pitchOf(blocks.flatMap(b => gapsOf(b.lines)))
  const page = pageMargins(sorted)
  const parts = groups.map(g => {
    if (g.length > 1) return joinOcr(g.flatMap(b => b.lines).sort(byRow), pagePitch, page)
    const b = g[0]
    return joinOcr(b.lines, pitchOf(gapsOf(b.lines)) ?? pagePitch, marginsOf(b.lines, (b.x1 - b.x0) * 0.5) ?? page)
  })
  return { lines, text: tidy(parts.join('\n')), aside: [] }
}

// ---------- 手动顺序（阅读器里「调整这一页的文字顺序」，存在 ocr-order.json，见 server/ocr-order.js） ----------
// 行用它在 ocr.json 这一页里的下标指代（低置信度的行也占下标，但不参与排版）。

/** 编辑界面用：这一页能参与排版的行（带下标）和自动排出的块（按自动顺序，每块是行下标）。 */
export function autoBlocks(raw) {
  const index = new Map((raw ?? []).map((l, i) => [l, i]))
  const sorted = usableLines(raw).sort(byRow)
  if (!sorted.length) return []
  const { lines } = layoutPage(raw)
  const pos = new Map(lines.map((l, i) => [l, i]))
  return buildBlocks(sorted).blocks
    .map(B => [...B.lines].sort((a, b) => pos.get(a) - pos.get(b)))
    .sort((a, b) => pos.get(a[0]) - pos.get(b[0]))
    .map(ls => ls.map(l => index.get(l)))
}

const span = ls => [Math.min(...ls.map(l => l.b[0])), Math.max(...ls.map(l => l.b[2]))]
// 后一块接在前一段的同一栏正下方（一栏被图、图注隔成两块之类）：并在一起拼，跨块的句子不被硬断成两段
function continues(run, block) {
  const last = run.at(-1), first = block[0]
  const [a0, a1] = span(run), [b0, b1] = span(block)
  if (overlap(a0, a1, b0, b1) < 0.5 * Math.min(a1 - a0, b1 - b0)) return false
  if (first.b[1] < last.b[3] - 0.5 * height(first)) return false
  return first.b[1] - last.b[3] < 6 * median(run.map(height))
}

/** manual: { blocks: [[行下标…]…], aside: [行下标…] } → { lines, text, aside }。块按给定顺序，块内行序不变。 */
export function manualLayout(raw, manual) {
  const pick = ids => (ids ?? []).map(i => raw?.[i]).filter(l => l && l.s >= MIN_SCORE && l.t.trim())
  const blocks = (manual.blocks ?? []).map(pick).filter(b => b.length)
  const aside = pick(manual.aside)
  const lines = blocks.flat()
  if (!lines.length) return { lines, text: '', aside }
  const runs = []
  for (const b of blocks) {
    if (runs.length && continues(runs.at(-1), b)) runs.at(-1).push(...b)
    else runs.push([...b])
  }
  const pagePitch = pitchOf(blocks.flatMap(gapsOf))
  const page = pageMargins(lines)
  const parts = runs.map(r => {
    const [x0, x1] = span(r)
    return joinOcr(r, pitchOf(gapsOf(r)) ?? pagePitch, marginsOf(r, (x1 - x0) * 0.5) ?? page)
  })
  return { lines, text: tidy(parts.join('\n')), aside }
}

export const ocrPageText = (raw, manual = null) => layoutPage(raw, manual).text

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

// 正文里第 from~to 个（不算空白的）字，保留西文之间的空格；正文与文字层逐字一致（tidy 只动空白和兼容字符）
function sliceText(text, flat, from, to) {
  const textAt = []
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) textAt.push(i)
  if (textAt.length !== flat.length) return flat.slice(from, to + 1)
  return text.slice(textAt[from], textAt[to] + 1)
}

/**
 * 一段引文从旧行序搬到新行序：旧行序里这段字各自来自哪一行的第几个字，在新行序里落在哪。
 * 返回 { runs: [[起, 止]…]（新正文里连续的几段，长的在前）, total: 引文字数 }；旧行序里找不到返回 null。
 */
function mapQuote(beforeLines, now, q) {
  const before = flatten(beforeLines)
  const at = before.flat.indexOf(q)
  if (at < 0) return null
  const pos = []
  for (let k = at; k < at + q.length; k++) {
    const [l, i] = before.src[k]
    const p = now.index.get(l)?.[i]
    if (p != null) pos.push(p)
  }
  pos.sort((a, b) => a - b)
  const runs = []
  let start = 0
  for (let k = 1; k <= pos.length; k++) {
    if (k < pos.length && pos[k] === pos[k - 1] + 1) continue
    runs.push([pos[start], pos[k - 1]])
    start = k
  }
  runs.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))
  return { runs, total: q.length }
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
  const m = mapQuote(layerLines(raw, fromVersion), now, q)
  const best = m?.runs[0]
  if (!best || best[1] - best[0] + 1 < 2) return null
  return sliceText(text, now.flat, best[0], best[1])
}

/**
 * 手动调整一页的阅读顺序后，这一页上的一条划线怎么办。before / after：layoutPage 的结果（调整前 / 后）。
 * 文字层 = 正文行 + 不算正文的行（排在最后）。返回 { status, quote? }：
 *   same      新文字层里原样找得到，不用改
 *   moved     引文的字在新正文里还是连着的一段（多半是去掉了标为「不是正文」的字）→ quote 换成这一段
 *   shortened 引文跨了被拆开的块：取新正文里最长的连续一段（至少一半的字）→ quote 换成这一段
 *   lost      对不上：原样保留，阅读器里标出来
 *   absent    调整前就对不上（引文不在这一页的识别文字里），不动
 */
export function remapForOrder(before, after, quote) {
  const q = normalizeChars(quote ?? '').replace(/\s+/g, '')
  if (q.length < 2) return { status: 'absent' }
  if (flatten([...after.lines, ...after.aside]).flat.includes(q)) return { status: 'same' }
  const now = flatten(after.lines)
  const m = mapQuote([...before.lines, ...before.aside], now, q)
  if (!m) return { status: 'absent' }
  const best = m.runs[0]
  const len = best ? best[1] - best[0] + 1 : 0
  if (len < 2) return { status: 'lost' }
  // 跨段的引文不带换行：中文之间直接接上，西文之间留一个空格（和阅读器里选中文字时一样）
  const out = sliceText(after.text, now.flat, best[0], best[1])
    .replace(/(.)\s*\n\s*(.)/gu, (_, a, b) => /[\p{Script=Han}　-〿＀-￯]/u.test(a + b) ? a + b : `${a} ${b}`)
  if (m.runs.length === 1) return { status: 'moved', quote: out }
  return len >= m.total * 0.5 ? { status: 'shortened', quote: out } : { status: 'lost' }
}
