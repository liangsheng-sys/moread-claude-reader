// 与服务端 extract.js 的 normalizeChars 相同：康熙部首、兼容汉字、全角字母数字 → 标准字符（一对一）
// 早年的国标字库里，80 个字没有正式编码，借用了 U+E815–E864 这段私有区（「刘䶮」的䶮、「奕䜣」的䜣）。不少老电子书还是这样存的，
// 现在的字体在这些位置没有字形，显示成空白。换成后来的正式编码；都是一个换一个，字数和位置不变。
// 其中 6 个是偏旁部件，正式编码占两个字符，换了会错位，保持原样。
const OLD_GB = '⺁\ue816\ue817\ue818⺄㑳㑇⺈⺋龴㖞㘚㘎⺌⺗㥮㤘龵㧏㧟㩳㧐龶龷㭎㱮㳠⺧\ue831龸⺪䁖䅟⺮䌷⺳⺶⺷\ue83b䎱䎬⺻䏝䓖䙡䙌龹䜣䜩䝼䞍⻊䥇䥺䥽䦂䦃䦅䦆䦟䦛䦷䦶龺\ue855䲣䲟䲠䲡䱷䲢䴓䴔䴕䴖䴗䴘䴙䶮龻'   // i18n-ignore
const oldGb = s => s.replace(/[\ue815-\ue864]/g, c => OLD_GB[c.charCodeAt(0) - 0xe815])
/** 把页面里的老编码换成正式编码，让它显示得出来。图标字体也爱用这段私有区，那种不动 */
export function fixOldGb(root) {
  if (!/[\ue815-\ue864]/.test(root?.textContent ?? '')) return
  const w = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n; (n = w.nextNode());) {
    if (!/[\ue815-\ue864]/.test(n.nodeValue) || /^(script|style)$/i.test(n.parentNode.localName)) continue
    if (/icon|symbol|awesome/i.test(n.parentNode.className + root.ownerDocument.defaultView.getComputedStyle(n.parentNode).fontFamily)) continue
    n.nodeValue = oldGb(n.nodeValue)
  }
}
const COMPAT = /[⺀-⿟豈-﫿０-９Ａ-Ｚａ-ｚ]/g   // i18n-ignore
const norm = s => oldGb(s).replace(COMPAT, c => c.normalize('NFKC'))

// 在 DOM 里按「逐字原文」定位 Range：忽略所有空白，兼容 PDF 文字层的断行与 EPUB 的排版空格。
// nth：查找命中在这一页 / 这一节里是第几处（从 0 数，书内查找逐处跳用）：此时和服务端查找一样不分大小写；
// 这一页里没那么多处（文字层和提取的文字略有出入）时退回第一处
const lower = c => { const l = c.toLowerCase(); return l.length === 1 ? l : c }
export function findQuote(root, quote, nth = null) {
  const doc = root.ownerDocument
  const ci = nth != null
  const q = [...norm(quote).replace(/\s+/g, '')].map(c => ci ? lower(c) : c).join('')
  if (!q) return null
  const map = []
  let flat = ''
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n; (n = walker.nextNode());) {
    const t = norm(n.nodeValue)
    for (let i = 0; i < t.length; i++) {
      if (/\s/.test(t[i])) continue
      flat += ci ? lower(t[i]) : t[i]
      map.push(n, i)
    }
  }
  let at = flat.indexOf(q)
  if (at < 0) return null
  for (let i = 0, next = at; i < (nth ?? 0); i++) {
    next = flat.indexOf(q, next + q.length)
    if (next < 0) break
    if (i === nth - 1) at = next
  }
  const range = doc.createRange()
  range.setStart(map[at * 2], map[at * 2 + 1])
  const end = at + q.length - 1
  range.setEnd(map[end * 2], map[end * 2 + 1] + 1)
  return range
}

/** 合并同一行上相邻的矩形，避免 PDF 文字层碎片化的高亮。 */
export function mergeRects(rects) {
  const out = []
  for (const r of [...rects].filter(r => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top || a.left - b.left)) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.top - r.top) < r.height * 0.5 && r.left <= last.right + 4) {
      last.right = Math.max(last.right, r.right)
      last.bottom = Math.max(last.bottom, r.bottom)
      last.top = Math.min(last.top, r.top)
    } else out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
  }
  return out
}

export const COLORS = {
  yellow: ['--hl-yellow', '--line-yellow'],
  green: ['--hl-green', '--line-green'],
  blue: ['--hl-blue', '--line-blue'],
  pink: ['--hl-pink', '--line-pink'],
  purple: ['--hl-purple', '--line-purple'],
}
export const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
// 自选颜色直接存成 #rrggbb：划线用它本身，荧光底色用半透明
const hex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
const rgba = (c, a) => `rgba(${parseInt(c.slice(1, 3), 16)}, ${parseInt(c.slice(3, 5), 16)}, ${parseInt(c.slice(5, 7), 16)}, ${a})`
export const fillColor = c => hex(c) ? rgba(c, .36) : cssVar((COLORS[c] ?? COLORS.yellow)[0])
export const lineColor = c => hex(c) ? c : cssVar((COLORS[c] ?? COLORS.yellow)[1])
/** 选区工具条上的颜色：四种自带的 + 设置里加的。 */
export const swatches = custom => [...Object.keys(COLORS).slice(0, 4).map(c => ({ id: c, title: T('划线') })), ...(custom ?? []).map(c => ({ id: c.hex, title: c.name || T('划线') }))]
