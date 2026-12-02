// 剩余阅读时间估计。纯函数，浏览器（阅读器）和服务端（书库卡片）共用。
// 单位：PDF 按页，EPUB 按字数（sectionChars 是每节字数）。
// 读速取这本书自己的：有效阅读秒数 ÷ 已读量；读得太少（不到 5 分钟，或不到 5 页 / 2000 字）
// 就用保守默认值——中文约 1 页 1.5 分钟（学习类书带图带代码，读得慢）；EPUB 中文每分钟 400 字，外文每分钟约 1000 字符（≈200 词）。
export const DEFAULT_SEC_PER_PAGE = 90
export const DEFAULT_CHARS_PER_MIN = { cjk: 400, other: 1000 }
const MIN_SECONDS = 300, MIN_PAGES = 5, MIN_CHARS = 2000

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))

/**
 * @param b { format, sectionBase, sectionCount, toc, sectionChars?, cjk?, readSeconds, furthest, pastFurthest? }
 *   pastFurthest：以前每一遍读到的最远处（第 n 遍重读时）。readSeconds 是全部遍数的总时长，已读量也要把以前几遍算进去
 * @param pos { section, fraction, offset? }
 * @returns { chapterMin, bookMin, real } | null
 */
export function estimate(b, pos) {
  if (!pos || pos.section == null || !b.sectionCount) return null
  const base = b.sectionBase ?? 0
  const pdf = b.format === 'pdf'
  const cur = pos.section
  // 章节边界：目录里比当前节更靠后的下一项；目录有顶层章就只看顶层
  const entries = (b.toc ?? []).filter(t => t.section != null)
  const top = entries.filter(t => (t.depth ?? 0) === 0)
  const marks = (top.length >= 2 ? top : entries).map(t => t.section).sort((x, y) => x - y)
  const nextMark = marks.find(s => s > cur)
  let total, done, chapterEnd, defaultRate // defaultRate：每单位秒数
  if (pdf) {
    total = b.sectionCount
    done = cur - base + clamp(pos.offset ?? 0, 0, 1)
    chapterEnd = nextMark != null ? nextMark - base : total
    defaultRate = DEFAULT_SEC_PER_PAGE
  } else {
    const chars = b.sectionChars
    if (!chars?.length) return null
    const cum = [0]
    for (const c of chars) cum.push(cum.at(-1) + c)
    total = cum.at(-1)
    if (!total) return null
    const i = clamp(cur - base, 0, chars.length - 1)
    done = clamp((pos.fraction ?? 0) * total, cum[i], cum[i + 1])
    chapterEnd = nextMark != null ? cum[clamp(nextMark - base, 0, chars.length)] : total
    defaultRate = 60 / DEFAULT_CHARS_PER_MIN[b.cjk ? 'cjk' : 'other']
  }
  // 已读量：最远读到的位置和当前位置里取大的（EPUB 的最远位置只有节号，取那一节的开头）
  const unitsTo = sec => { const f = sec - base; return pdf ? f : (() => { let s = 0; for (let k = 0; k < f && k < b.sectionChars.length; k++) s += b.sectionChars[k]; return s })() }
  let readUnits = done
  if (b.furthest != null) readUnits = Math.max(readUnits, unitsTo(b.furthest))
  for (const f of b.pastFurthest ?? (b.reading?.past ?? []).map(r => r.furthest).filter(x => x != null)) readUnits += Math.max(0, unitsTo(f))
  const enough = (b.readSeconds ?? 0) >= MIN_SECONDS && readUnits >= (pdf ? MIN_PAGES : MIN_CHARS)
  const rate = enough ? clamp(b.readSeconds / readUnits, defaultRate * 0.25, defaultRate * 4) : defaultRate
  const toMin = units => Math.max(0, units) * rate / 60
  return { chapterMin: toMin(chapterEnd - done), bookMin: toMin(total - done), real: enough }
}

/** 分钟数 → 「不到 1 分钟」「12 分钟」「1 小时 20 分钟」 */
export function fmtMinutes(min) {
  if (min < 1) return T('不到 1 分钟')
  const m = Math.round(min)
  if (m < 60) return T('{m} 分钟', { m })
  const h = Math.floor(m / 60), r = m % 60
  return r ? T('{h} 小时 {r} 分钟', { h, r }) : T('{h} 小时', { h })
}
