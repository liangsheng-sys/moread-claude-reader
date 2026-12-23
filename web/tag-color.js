// 标签颜色（1.4）：设置「标签颜色」打开后，每个标签按名字稳定地分到 10 种预设色之一，用户可以给某个标签改选。
// 关掉时 tagCls() 返回空串，页面和以前一模一样（浅灰）。颜色的 CSS 在这里注入，四种主题（浅色 / 米黄 / 豆沙绿 / 深色）各一套，
// 文字对比度都在 4.5:1 以上（scripts/test-tag-suggest.mjs 里算过）。
export const TAG_COLORS = 10
// 色相：红 橙 黄褐 绿 青 蓝 靛 紫 粉 石墨（最后一个饱和度低）
export const HUES = [4, 26, 42, 140, 175, 210, 238, 275, 328, 215]
// 每套主题：[底色 L, 底色 S, 字色 L, 字色 S]（最后一个色相的 S 另算）
export const TONES = { light: [91, 60, 26, 62], sepia: [88, 50, 24, 62], green: [90, 42, 20, 62], dark: [27, 32, 80, 70] }

// ---- 类目配色（1.5）----  i18n-ignore
// 「请 Claude 整理标签」产出的类目标签：杜威「900 历史与地理」「940 欧洲史」、中图法「K24 宋史」「TP31 计算机软件」。  i18n-ignore
// 同一个大类默认同色（用户可在设置里按大类改）。优先级：这个标签自己选的色 > 这个大类的色（用户改的 > 下面的默认）> 按名字哈希。  i18n-ignore
// 色号：0 红 1 橙 2 黄褐 3 绿 4 青 5 蓝 6 靛 7 紫 8 粉 9 石墨。  i18n-ignore
// 杜威十大类照 Seymour Library 的配色：000 浅紫 100 黄 200 青(aqua) 300 蓝 400 橙 500 紫 600 绿 700 玫瑰 800 荧光粉 900 红。  i18n-ignore
//   我们只有 10 色：000 浅紫 -> 靛、500 紫 -> 紫；700 玫瑰与 800 荧光粉撞了粉色，800（更鲜艳的粉）用粉，  i18n-ignore
//   700 用石墨（10 色里唯一剩下的，和粉、红都不会混；也算「艺术馆的灰」），所以十类各占一色、互不重复。  i18n-ignore
export const DDC_DEFAULT = [6, 2, 4, 5, 1, 7, 3, 9, 8, 0]
// 中图法 22 大类按学科相近归到 10 色（每个字母恰好一处）：  i18n-ignore
//   红 0 历史地理军事：K 历史地理、E 军事          橙 1 教育文化：G 文化科学教育体育  i18n-ignore
//   黄褐 2 经济：F 经济                             绿 3 生命与环境：Q 生物科学、R 医药卫生、S 农业科学、X 环境科学安全科学  i18n-ignore
//   青 4 哲学宗教：B 哲学宗教                       蓝 5 政治法律：A 马列毛邓、D 政治法律  i18n-ignore
//   靛 6 工程技术：T 工业技术、U 交通运输、V 航空航天  紫 7 自然科学：N 自然科学总论、O 数理科学和化学、P 天文学地球科学  i18n-ignore
//   粉 8 语言文学：H 语言文字、I 文学               石墨 9 综合与艺术：C 社会科学总论、J 艺术、Z 综合性图书  i18n-ignore
export const CLC_DEFAULT = { A: 5, D: 5, B: 4, C: 9, E: 0, F: 2, G: 1, H: 8, I: 8, J: 9, K: 0, N: 7, O: 7, P: 7, Q: 3, R: 3, S: 3, T: 6, U: 6, V: 6, X: 3, Z: 9 }
export const CLC_KEYS = Object.keys(CLC_DEFAULT)
/** 类目标签 → { scheme: 'ddc' | 'clc', key }；普通标签返回 null。 */
export function classOf(name) {
  const s = String(name ?? '').trim()
  let m = /^(\d)\d{2}(\.\d+)?\s+\S/.exec(s)
  if (m) return { scheme: 'ddc', key: m[1] }
  m = /^([A-Z])[A-Z]?\d*(\.\d+)?\s+\S/.exec(s)
  if (m && m[1] in CLC_DEFAULT) return { scheme: 'clc', key: m[1] }
  return null
}
const okIdx = v => Number.isInteger(v) && v >= 0 && v < TAG_COLORS
/** 某个大类的颜色：用户改的 > 默认。 */
export const classColor = (scheme, key, classColors = {}) => okIdx(classColors?.[scheme]?.[key]) ? classColors[scheme][key] : scheme === 'ddc' ? DDC_DEFAULT[Number(key)] : CLC_DEFAULT[key]

/** 名字 → 0~9，FNV-1a，同名永远同色。 */
export function autoIndex(name) {
  let h = 0x811c9dc5
  for (const c of String(name)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
  return h % TAG_COLORS
}
/** 标签的颜色：自己选的 > 类目的 > 按名字哈希。 */
export function colorIndex(name, map = {}, classColors = {}) {
  if (okIdx(map?.[name])) return map[name]
  const c = classOf(name)
  return c ? classColor(c.scheme, c.key, classColors) : autoIndex(name)
}

// 书上的色标（圆点 / 书脊）用比标签字色亮一点、更饱和的色：[L, S]，在四套主题的页面底色上都要 >= 3:1（自检里算过）  i18n-ignore
export const MARK_TONES = { light: [42, 70], sepia: [40, 70], green: [30, 75], dark: [66, 72] }
// 黄褐、绿、青的色相本身亮，浅色底上要再压暗一些才够 3:1；靛在深色底上要再提亮一些  i18n-ignore
const MARK_ADJ = { light: [0, 0, -9, -12, -13, 0, 0, 0, 0, 0], sepia: [0, 0, -9, -12, -13, 0, 0, 0, 0, 0], green: [0, 0, -2, -4, -5, 0, 0, 0, 0, 0], dark: [0, 0, 0, 0, 0, 0, 8, 0, 0, 0] }
export function markColor(mode, i) {
  const [l, s] = MARK_TONES[mode] ?? MARK_TONES.light
  const gray = i === TAG_COLORS - 1
  return `hsl(${HUES[i]} ${gray ? 12 : s}% ${l + (MARK_ADJ[mode]?.[i] ?? 0)}%)`
}

/** 书标的底色和字色（主题无关）。字对底的对比度 >= 4.5:1（自检里算过）。 */
export function labelColors(i) {
  const gray = i === TAG_COLORS - 1
  return { bg: `hsl(${HUES[i]} ${gray ? 10 : 78}% ${gray ? 80 : 74}%)`, fg: `hsl(${HUES[i]} ${gray ? 15 : 55}% 14%)` }
}

export function colors(mode, i) {
  const [bl, bs, fl, fs] = TONES[mode] ?? TONES.light
  const gray = i === TAG_COLORS - 1
  return { bg: `hsl(${HUES[i]} ${gray ? 14 : bs}% ${bl}%)`, fg: `hsl(${HUES[i]} ${gray ? 18 : fs}% ${fl}%)` }
}

export function css() {
  let out = '.tg { border-radius: 9px; padding: 0 7px; margin-right: 3px; white-space: nowrap; }\n.chip.tg { border-color: transparent; }\n'
  for (const mode of Object.keys(TONES)) {
    for (let i = 0; i < TAG_COLORS; i++) {
      const { bg, fg } = colors(mode, i)
      const sel = `html[data-mode="${mode}"] .tc${i}`
      out += `${sel} { background: ${bg}; color: ${fg}; }\n${sel}.on { background: ${fg}; color: ${bg}; }\n`
    }
  }
  for (const mode of Object.keys(TONES)) for (let i = 0; i < TAG_COLORS; i++) out += `html[data-mode="${mode}"] .mk${i} { background: ${markColor(mode, i)}; }\n`
  // 书标贴在封面上（不在页面底色上），四套主题用同一套：亮色底 + 深色字，像图书馆的书标  i18n-ignore
  for (let i = 0; i < TAG_COLORS; i++) out += `.cover .spine.mk${i} { background: ${labelColors(i).bg}; color: ${labelColors(i).fg}; }\n`
  out += `.mdots { display: inline-flex; gap: 3px; margin-right: 5px; vertical-align: middle; position: relative; top: -1px; }
.mdots i { width: 8px; height: 8px; border-radius: 50%; display: block; }
.cover .spine { position: absolute; left: 0; right: 0; bottom: 13%; z-index: 1; padding: 3px 6px; text-align: center; font: 700 10.5px/1.25 system-ui, sans-serif; letter-spacing: .02em; box-shadow: 0 1px 2px rgba(0,0,0,.3); }
.cover .spine b, .cover .spine span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cover .spine b { font-size: 11.5px; }
.continue .cover .spine { padding: 0; height: 6px; bottom: 26%; }
.continue .cover .spine b, .continue .cover .spine span { display: none; }
`
  return out
}

let prefs = { on: false, map: {}, cc: {}, marks: 'none' }
/** 页面拿到 /api/settings 之后调用。 */
export function setTagPrefs(tags) {
  prefs = { on: !!tags?.colors, map: tags?.colorMap ?? {}, cc: tags?.classColors ?? {}, marks: ['dots', 'spine'].includes(tags?.marks) ? tags.marks : 'none' }
  if (prefs.on || prefs.marks !== 'none') ensureCss()
}
function ensureCss() {
  if (document.getElementById('tagColorCss')) return
  const el = document.createElement('style')
  el.id = 'tagColorCss'
  el.textContent = css()
  document.head.append(el)
}
export const tagColorsOn = () => prefs.on
/** 标签元素要加的 class（颜色关着就是空串）。 */
export const tagCls = name => prefs.on ? ` tg tc${colorIndex(name, prefs.map, prefs.cc)}` : ''
export const tagPrefs = () => prefs

/** 一本书要显示的色标颜色（最多 n 个）：类目标签在前，再按标签顺序。 */
export function markIndexes(tags, n = 3) {
  const ts = [...new Set(tags ?? [])]
  const ordered = [...ts.filter(t => classOf(t)), ...ts.filter(t => !classOf(t))]
  return ordered.slice(0, n).map(name => ({ name, i: colorIndex(name, prefs.map, prefs.cc) }))
}
/** 书名前的圆点（marks = dots 时），否则空串。 */
export const marksDots = b => {
  if (prefs.marks !== 'dots') return ''
  const m = markIndexes(b?.tags)
  return m.length ? `<span class="mdots">${m.map(x => `<i class="mk${x.i}" title="${String(x.name).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])}"></i>`).join('')}</span>` : ''
}
/**
 * 书标（marks = spine 时，存盘的值沿用 'spine'）：像图书馆贴在书脊下部的横条，取第一个类目标签，没有就取第一个标签。
 * 类目标签写成两行「类名 / 类号」（「历史与地理」「900」），普通标签一行；小封面（继续读）只留色条。
 */
export const marksSpine = b => {
  if (prefs.marks !== 'spine' || !b?.tags?.length) return ''
  const first = b.tags.find(t => classOf(t)) ?? b.tags[0]
  const e = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const m = classOf(first) ? /^(\S+)\s+(.+)$/.exec(first) : null
  const text = m ? `<span>${e(m[2])}</span><b>${e(m[1])}</b>` : `<span>${e(first)}</span>`
  return `<i class="spine mk${colorIndex(first, prefs.map, prefs.cc)}" title="${e(first)}" data-no-i18n>${text}</i>`
}

/**
 * 给标签选色的面板内容：每个标签一行，10 个色块 + 「自动」。onPick(name, index | null)。
 * 书库页和设置页共用。
 */
export function colorEditor(el, tags, onPick, esc, T) {
  ensureCss()
  const names = [T('红'), T('橙'), T('黄'), T('绿'), T('青'), T('蓝'), T('靛'), T('紫'), T('粉'), T('石墨')]
  const row = name => {
    const cur = colorIndex(name, prefs.map, prefs.cc), own = Number.isInteger(prefs.map[name])
    return `<div class="tcrow"><span class="tg tc${cur}" data-no-i18n>#${esc(name)}</span><span class="tcsw">${Array.from({ length: TAG_COLORS }, (_, i) =>
      `<button class="tcdot tc${i} on${own && cur === i ? ' pick' : ''}" data-tcpick="${i}" data-tcname="${esc(name)}" title="${names[i]}" aria-label="${names[i]}"></button>`).join('')}<button class="tcauto${own ? '' : ' pick'}" data-tcpick="auto" data-tcname="${esc(name)}">${T('自动')}</button></span></div>`
  }
  el.innerHTML = tags.length ? tags.map(row).join('') : `<span class="hint">${T('还没有标签')}</span>`
  el.onclick = e => {
    const b = e.target.closest('[data-tcpick]')
    if (!b) return
    onPick(b.dataset.tcname, b.dataset.tcpick === 'auto' ? null : Number(b.dataset.tcpick))
  }
}
/** 类目配色面板：杜威 10 行、中图法 22 行；onPick(scheme, key, index | null)。 */
export function classEditor(el, onPick, esc, T) {
  ensureCss()
  const names = [T('红'), T('橙'), T('黄'), T('绿'), T('青'), T('蓝'), T('靛'), T('紫'), T('粉'), T('石墨')]
  const ddc = [T('总类、计算机与信息'), T('哲学与心理学'), T('宗教'), T('社会科学'), T('语言'), T('自然科学与数学'), T('技术'), T('艺术与休闲'), T('文学'), T('历史与地理')]
  const clc = { A: T('马克思主义、列宁主义'), B: T('哲学、宗教'), C: T('社会科学总论'), D: T('政治、法律'), E: T('军事'), F: T('经济'), G: T('文化、科学、教育、体育'), H: T('语言、文字'), I: T('文学'), J: T('艺术'), K: T('历史、地理'), N: T('自然科学总论'), O: T('数理科学和化学'), P: T('天文学、地球科学'), Q: T('生物科学'), R: T('医药、卫生'), S: T('农业科学'), T: T('工业技术'), U: T('交通运输'), V: T('航空、航天'), X: T('环境科学、安全科学'), Z: T('综合性图书') }
  const row = (scheme, key, label) => {
    const own = prefs.cc?.[scheme]?.[key], has = okIdx(own), cur = classColor(scheme, key, prefs.cc)
    return `<div class="tcrow"><span class="ccl"><b>${scheme === 'ddc' ? key + '00' : key}</b> ${esc(label)}</span><span class="tcsw">${Array.from({ length: TAG_COLORS }, (_, i) =>
      `<button class="tcdot mk${i}${has && cur === i ? ' pick' : ''}" data-ccpick="${i}" data-ccs="${scheme}" data-cck="${key}" title="${names[i]}" aria-label="${names[i]}"></button>`).join('')}<button class="tcauto${has ? '' : ' pick'}" data-ccpick="auto" data-ccs="${scheme}" data-cck="${key}">${T('默认')}</button><span class="tg tc${cur} ccnow" aria-hidden="true">${names[cur]}</span></span></div>`
  }
  el.innerHTML = `<div class="cch">${T('杜威十进分类法')}</div>${ddc.map((n, i) => row('ddc', String(i), n)).join('')}<div class="cch">${T('中国图书馆分类法（中图法）')}</div>${CLC_KEYS.map(k => row('clc', k, clc[k])).join('')}`
  el.onclick = e => {
    const b = e.target.closest('[data-ccpick]')
    if (b) onPick(b.dataset.ccs, b.dataset.cck, b.dataset.ccpick === 'auto' ? null : Number(b.dataset.ccpick))
  }
}
export const editorCss = `
.ccl { min-width: 210px; font-size: 13px; }
.ccl b { display: inline-block; min-width: 34px; font-variant-numeric: tabular-nums; }
.ccnow { font-size: 11px; line-height: 18px; margin-left: 4px; }
.cch { font-weight: 600; font-size: 13px; margin: 10px 0 2px; }
.cch:first-child { margin-top: 0; }
.tcrow { display: flex; align-items: center; gap: 10px; padding: 3px 0; flex-wrap: wrap; }
.tcrow > .tg { min-width: 90px; font-size: 12px; line-height: 20px; }
.tcsw { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.tcdot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid transparent; padding: 0; cursor: pointer; }
.tcdot.pick { border-color: var(--ink); }
.tcauto { font-size: 11px; border: 1px solid var(--line); background: none; border-radius: 10px; padding: 0 8px; color: var(--ink-2); cursor: pointer; }
.tcauto.pick { border-color: var(--ink); color: var(--ink); }
`
