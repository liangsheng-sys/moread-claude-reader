// 「读到哪」的位置（1.8.1）：节号 + 节内比例，如 7.35 = 第 7 节的 35%。
// PDF 一页就是一节，整数就够；EPUB 一个文件是一节，可能有上万字，只记节号会把「刚打开这个文件」当成「读完了它」。
// 节内比例按去掉空白后的字数算（阅读器从书页 DOM 数，服务端从解析出的文字数，两边空白不同、字数一致）。
import { normalizeChars } from './extract.js'

export const CHARS_PER_PAGE = 600   // EPUB 没有页，按 600 字算一页（「每 10 页」= 6000 字，和随读段评的密度同一口径）
export const EPS = 0.0005
export const round4 = x => Math.round(x * 10000) / 10000

/** 读到的位置（不含）：小于它的都读过。没有节内比例的（PDF、1.8.0 及以前的记录）按整节读过算。 */
export const reachOf = s => s?.furthest == null ? null : s.furthest + (s.furthestIn ?? 1)

/** 一个陪读单元的结尾（不含）。 */
export const endOf = u => u.endPos ?? u.end + 1
/** 单元是一节里的一部分（长 EPUB 文件切出来的）。 */
export const isPartial = u => !Number.isInteger(u.start) || !Number.isInteger(endOf(u))

/** 节内比例 → 在 text 里的下标。 */
export function offsetAt(text, frac) {
  if (frac <= 0) return 0
  if (frac >= 1) return text.length
  let total = 0
  for (const c of text.matchAll(/\S+/g)) total += c[0].length
  let left = Math.round(total * frac)
  for (const c of text.matchAll(/\S+/g)) {
    if (left <= c[0].length) return c.index + left
    left -= c[0].length
  }
  return text.length
}

/** 每个段落结尾的节内比例（切段时尽量落在段落之间）。 */
export function paragraphBreaks(text) {
  const lens = text.split(/\n+/).map(p => p.replace(/\s+/g, '').length)
  const total = lens.reduce((a, b) => a + b, 0)
  const out = []
  let n = 0
  for (const l of lens) if (l) out.push(round4((n += l) / total))
  return out.slice(0, -1)
}

/** 把一节切成 k 段，返回中间的切点（节内比例，递增），尽量落在段落之间。 */
export function cutsOf(k, breaks = []) {
  const out = []
  for (let i = 1; i < k; i++) {
    const want = i / k
    const near = breaks.reduce((best, b) => best == null || Math.abs(b - want) < Math.abs(best - want) ? b : best, null)
    const cut = round4(near != null && Math.abs(near - want) <= 0.35 / k ? near : want)
    if (cut > (out.at(-1) ?? 0) && cut < 1) out.push(cut)
  }
  return out
}

const squash = t => normalizeChars(t ?? '').replace(/\s+/g, '')
const squashed = new WeakMap()   // 节对象 -> 去掉空白的文字
/** 原文在这一节里的位置（节内比例；end = 要结尾的位置），找不到返回 null。 */
export function quoteFrac(section, quote, { end = false } = {}) {
  if (!section?.text) return null
  let s = squashed.get(section)
  if (s == null) squashed.set(section, s = squash(section.text))
  const q = squash(quote), i = s.indexOf(q)
  return i < 0 || !s.length ? null : (i + (end ? q.length : 0)) / s.length
}

// ---------- 临时放开还没读到的部分 ----------
// chapter_entry 任务（进入章节时先读整章）、词下注释（要给整节标注）。upto 是位置（不含）。
const permits = new Map()
export function grantRead(bookId, upto, ms = 30 * 60000) {
  permits.set(bookId, { upto: Math.max(upto, readPermit(bookId) ?? -1), until: Date.now() + ms })
}
export function readPermit(bookId) {
  const p = permits.get(bookId)
  return p && p.until > Date.now() ? p.upto : null
}
