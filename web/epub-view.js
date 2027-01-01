// EPUB：foliate-js 渲染。Claude 的批注只给「节号 + 逐字原文」，这里首次显示时解析成 CFI 并回存。
import { fontStyle, setting } from './m/device-style.js'
import '/vendor/foliate/view.js'
import { collapse, compare } from '/vendor/foliate/epubcfi.js'
import { Overlayer } from '/vendor/foliate/overlayer.js'
import { findQuote, fillColor, lineColor, fixOldGb } from './anchor.js'

const DRAW = { highlight: Overlayer.highlight, underline: Overlayer.underline, wavy: Overlayer.squiggly }

// 排版选项：字体 / 行距 / 正文宽度 / 两端对齐。默认值就是原来的效果。
const FONTS = {
  book: [T('跟随书'), ''],
  song: [T('宋体'), '"Songti SC", "Noto Serif SC", "Source Han Serif SC", SimSun, NSimSun, serif'],
  kai: [T('楷体'), 'KaiTi, "Kaiti SC", STKaiti, "楷体", serif'],
  hei: [T('黑体'), '"Microsoft YaHei", "PingFang SC", "Source Han Sans SC", SimHei, sans-serif'],
  serif: [T('衬线'), 'Georgia, "Times New Roman", "Noto Serif", serif'],
  sans: [T('无衬线'), '"Segoe UI", system-ui, Arial, "Microsoft YaHei", sans-serif'],
}
const LINE_H = { tight: [T('紧凑'), 1.5], normal: [T('默认'), 1.75], loose: [T('宽松'), 2.1] }
const WIDTHS = { narrow: [T('窄'), 600], normal: [T('默认'), 760], wide: [T('宽'), 980] }
const TYPO_DEFAULT = { font: 'book', lh: 'normal', width: 'normal', justify: true }
// 主题 → 书页的底色字色（浅色不覆盖，保持书自己的样子）
const BOOK_THEME = {
  dark: { fg: '#e3ddd2', link: '#a5b8f0' },
  sepia: { fg: '#3b2f20', link: '#8a5a2b' },
  green: { fg: '#1d2b20', link: '#2f7d4f' },
}

const bookCSS = ({ fontSize, gloss = false, typo = TYPO_DEFAULT }) => {
  const mode = document.documentElement.dataset.mode
  const dark = mode === 'dark'
  const th = BOOK_THEME[mode]
  const body = fontStyle('book'), code = fontStyle('code')
  const stack = body.family || FONTS[typo.font]?.[1]
  if (body.size) fontSize *= body.size / 16
  const lh = Math.max(LINE_H[typo.lh]?.[1] ?? 1.75, gloss ? 2.15 : 0)
  return `
  @namespace epub "http://www.idpf.org/2007/ops";
  html { color-scheme: ${dark ? 'dark' : 'light'}; font-size: ${fontSize}% !important; }
  ${th ? `html, body { background: transparent !important; color: ${th.fg} !important; }
  a:link { color: ${th.link}; }` : ''}
  ${dark ? 'img { filter: brightness(.85); }' : ''}
  ${stack ? `html, body, p, li, blockquote, dd, dt, td, th, h1, h2, h3, h4, h5, h6, div, span { font-family: ${stack} !important; }
  pre, code, kbd, samp { font-family: ui-monospace, Consolas, "Courier New", monospace !important; }` : ''}
  p, li, blockquote, dd { line-height: ${lh}; text-align: ${typo.justify ? 'justify' : 'start'}; }
  pre, code { white-space: pre-wrap !important; font-size: ${code.size ? code.size + 'px !important' : '.9em'}; ${code.family ? 'font-family:' + code.family + '!important;' : ''} }
  img, svg { max-width: 100%; height: auto; }
  aside[epub|type~="footnote"], aside[epub|type~="endnote"] { display: none; }
`
}

// touch：手机版（web/m/reader.js）。选字按 selectionchange 报（长按选字没有 pointerup），点书页报 onTap，url 可以是已经下载好的 File
export async function createEpubViewer({ onLink, stage, url, initial, onRelocate, onSelect, onAnnotationClick, getAnnotations, isNewAnnotation = () => false, isBatchFirst = () => false, saveCfi, onWordDblClick, onGlossClick, getGlosses = () => null, typeset = 'zh', onHotkey = () => false, keysBlocked = () => false , touch = false, onTap, onStep = () => {} }) {
  const view = document.createElement('foliate-view')
  view.className = 'epub-view'
  stage.append(view)
  // 旧一些的浏览器（Chrome 117 以前）没有这两个，解析书的信息要用
  Object.groupBy ??= (list, fn) => { const o = Object.create(null); let i = 0; for (const x of list) (o[fn(x, i++)] ??= []).push(x); return o }
  Map.groupBy ??= (list, fn) => { const m = new Map(); let i = 0; for (const x of list) { const k = fn(x, i++); m.has(k) ? m.get(k).push(x) : m.set(k, [x]) } return m }
  onStep(T('解析书'), 'parse')
  await view.open(url)
  onStep(T('排版'), 'render')

  let fontSize = 100
  try { fontSize = Number(localStorage.getItem('moread.epubFont')) || 100 } catch {}
  let flow = 'paginated'
  try { flow = localStorage.getItem('moread.epubFlow') || 'paginated' } catch {}
  const r = view.renderer
  r.setAttribute('flow', flow)
  let cols = '2'  // 'auto'：窗口够宽时双栏；'1' 始终单栏
  try { cols = localStorage.getItem('moread.epubCols') === '1' ? '1' : '2' } catch {}
  r.setAttribute('max-column-count', cols)
  const gap = () => r.setAttribute('gap', touch ? '11%' : (Number(setting('gap')) || 6) + '%')
  gap()
  if (touch) { r.setAttribute('load-fallback', ''); r.setAttribute('margin', '46px'); r.setAttribute('animated', '') }
  // 排版设置按书的语言分两套记：中文书一套，外文书一套
  const typoKey = `moread.epubTypo.${typeset === 'foreign' ? 'foreign' : 'zh'}`
  let typo = { ...TYPO_DEFAULT }
  try { Object.assign(typo, JSON.parse(localStorage.getItem(typoKey) ?? '{}')) } catch {}
  const applyWidth = () => r.setAttribute('max-inline-size', `${WIDTHS[typo.width]?.[1] ?? 760}px`)
  applyWidth()
  let glossOn = false // 词下注释：行距要拉开一点，注释才放得下
  const css = () => bookCSS({ fontSize, gloss: glossOn, typo })
  r.setStyles?.(css())
  addEventListener('moread-device-style', () => { gap(); r.setStyles?.(css()) })
  addEventListener('moread-theme', () => r.setStyles?.(css()))

  const byValue = new Map()
  const drawn = new Map() // section index -> Set(cfi)

  // 这一节看到了多少（0~1，到屏幕下沿 / 这一屏末尾为止）：书单里的分册按它判断读没读到结尾
  const seenInSection = () => {
    const p = view.renderer
    try {
      if (p.scrolled) return p.viewSize > 0 ? Math.min(1, p.end / p.viewSize) : null
      return p.pages > 2 ? Math.min(1, p.page / (p.pages - 2)) : null
    } catch { return null }
  }

  // 屏幕上显示的是这一节的哪一段（0~1，按去掉空白的字数，和服务端 read-pos.js 同一口径）。
  // EPUB 一个文件可能有上万字：服务端靠它判断「这一段读完了没」、哪些内容用户还没看到
  const bare = s => s.replace(/\s+/g, '').length
  const bodyChars = new WeakMap()
  const onScreen = range => {
    const doc = range?.startContainer?.ownerDocument
    if (!doc?.body) return {}
    try {
      const all = doc.createRange()
      all.selectNodeContents(doc.body)
      let total = bodyChars.get(doc)
      if (total == null) bodyChars.set(doc, total = bare(all.toString()))
      const upTo = (node, offset) => { const g = all.cloneRange(); g.setEnd(node, offset); return total ? Math.min(1, bare(g.toString()) / total) : 0 }
      const atEnd = (seenInSection() ?? 0) >= 0.999
      return { inFrom: upTo(range.startContainer, range.startOffset), inTo: atEnd || !total ? 1 : upTo(range.endContainer, range.endOffset) }
    } catch { return {} }
  }

  // Foliate 的 link 事件只包含书内链接。外部链接仍由原来的处理器打开。
  if (onLink) view.addEventListener('link', e => {
    e.preventDefault()
    onLink(() => view.goTo(e.detail.href))
  })
  view.addEventListener('relocate', ({ detail: d }) => {
    const section = d.section?.current ?? 0
    onRelocate({
      ...onScreen(d.range),
      section, fraction: d.fraction ?? 0, cfi: d.cfi, tocLabel: d.tocItem?.label?.trim(), secEnd: seenInSection(),
      label: T('{pct}% · 位置 {cur}/{total}', { pct: Math.round((d.fraction ?? 0) * 100), cur: d.location?.current != null ? d.location.current + 1 : '?', total: d.location?.total ?? '?' }),
    })
  })

  const toPage = (rect, doc) => {
    const frame = doc.defaultView?.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
    return { left: rect.left + frame.left, right: rect.right + frame.left, top: rect.top + frame.top, bottom: rect.bottom + frame.top, width: rect.width, height: rect.height }
  }

  // 渲染器在每次松手时都会「对齐到最近一页」，点按翻页时两个动画会打架，页面被拉回去：
  // 手指没真正滑动过，就不让它收到 touchmove / touchend
  function tapGuard(target, blocked = () => false) {
    let x = 0, y = 0, moved = false
    const opt = { capture: true, passive: true }
    target.addEventListener('touchstart', e => { const t = e.touches[0]; x = t.screenX; y = t.screenY; moved = false }, opt)
    target.addEventListener('touchmove', e => {
      const t = e.touches[0]
      if (blocked()) return e.stopImmediatePropagation()
      if (!moved && Math.hypot(t.screenX - x, t.screenY - y) < 10) return e.stopImmediatePropagation()
      moved = true
    }, opt)
    target.addEventListener('touchend', e => { if (!moved) e.stopImmediatePropagation() }, opt)
  }
  if (touch) tapGuard(view)
  // 有的书在章首写了「另起一页」，前面又垫了空标签：分栏后每章第一屏是空白。第一处有内容的地方之前，分页指令都去掉
  function dropLeadingBreaks(doc) {
    const win = doc.defaultView
    const w = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(), i = 0; n && i < 60; n = w.nextNode(), i++) {
      if (n.nodeType === 3) { if (n.nodeValue.trim()) return; continue }
      if (/^(img|image|svg|video|audio|table|hr)$/i.test(n.localName)) return
      const cs = win.getComputedStyle(n)
      if (cs.breakBefore !== 'auto') n.style.setProperty('break-before', 'auto', 'important')
      if (cs.breakAfter !== 'auto' && !n.textContent.trim() && !n.querySelector('img, svg')) n.style.setProperty('break-after', 'auto', 'important')
    }
  }
  let annTapped = 0   // 点中划线时不算点书页
  view.addEventListener('load', ({ detail: { doc, index } }) => {
    fixOldGb(doc.body)
    const readSel = () => {
      const sel = doc.getSelection()
      if (!sel || sel.isCollapsed) return null
      const range = sel.getRangeAt(0)
      const text = sel.toString().trim()
      if (!text) return null
      // 所在段落的文字：查词时用来取出处原句
      const node = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer
      const block = node?.closest?.('p, li, blockquote, dd, td, h1, h2, h3, h4, h5, h6, div')
      const context = (block?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500)
      return { section: index, text, cfi: view.getCFI(index, range), rect: toPage(range.getBoundingClientRect(), doc), context }
    }
    // iframe 里的点击不冒泡到外层：转一份出去，点书页就能关掉批注弹窗、查词卡片、显示菜单（和 PDF 一样）
    for (const [from, to] of [['pointerdown', 'mousedown'], ['click', 'click']]) doc.addEventListener(from, () => stage.dispatchEvent(new MouseEvent(to, { bubbles: true })))
    // 按住拖选文字时，两侧翻页热区让开，拖到页边也能接着选
    doc.addEventListener('pointerdown', () => stage.closest('main')?.classList.add('selecting'))
    doc.addEventListener('pointerup', () => {
      stage.closest('main')?.classList.remove('selecting')
      setTimeout(() => onSelect(readSel()), 10)
    })
    doc.addEventListener('dblclick', () => setTimeout(() => { const s = readSel(); if (s) onWordDblClick?.(s) }, 20))
    // iframe 里的按键不冒泡到外层：阅读器级的快捷键（Alt+← 返回原处）也要在这里转一手
    doc.addEventListener('keydown', e => { if (!onHotkey(e)) onKey(e) })
    doc.addEventListener('wheel', onWheel, { passive: false })
    if (!touch) return
    dropLeadingBreaks(doc)
    let selTimer
    doc.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(() => onSelect(readSel()), 300) })
    // 选着字的时候手指滑动是在调选区，不翻页
    tapGuard(doc, () => !(doc.getSelection()?.isCollapsed ?? true))
    doc.addEventListener('contextmenu', e => e.preventDefault())
    let hadSel = false
    doc.addEventListener('pointerdown', () => { hadSel = !(doc.getSelection()?.isCollapsed ?? true) }, true)
    doc.addEventListener('click', e => {
      if (hadSel || e.target.closest?.('a[href], audio, video, button, input')) return
      const f = doc.defaultView.frameElement.getBoundingClientRect()
      const x = e.clientX + f.left, y = e.clientY + f.top
      setTimeout(() => { if (Date.now() - annTapped > 200) onTap?.({ x, y }) })   // 划线的点击在后面才判断出来
    })
  })

  async function drawSection(index) {
    const content = r.getContents().find(c => c.index === index)
    if (!content?.doc) return
    const old = drawn.get(index) ?? new Set()
    const now = new Set()
    for (const a of getAnnotations().filter(a => a.section === index)) {
      let cfi = a.cfi
      if (!cfi) {
        const range = findQuote(content.doc.body, a.quote)
        if (!range) continue
        cfi = view.getCFI(index, range)
        a.cfi = cfi
        saveCfi(a.id, cfi)
      }
      byValue.set(cfi, a)
      now.add(cfi)
      await view.addAnnotation({ value: cfi })
    }
    for (const cfi of old) if (!now.has(cfi)) view.deleteAnnotation({ value: cfi })
    drawn.set(index, now)
  }

  // ---- 词下注释：用 foliate 的叠加层（SVG）把小字画在词的下方，不改书里的 DOM，所以不影响划线的定位 ----
  const glossBy = new Map()   // cfi -> { word, gloss }
  const glossDrawn = new Map() // 节 -> Set(cfi)
  const NS = 'http://www.w3.org/2000/svg'
  const drawGloss = (rects, { text }) => {
    const g = document.createElementNS(NS, 'g')
    const rc = rects[0]
    if (rc) {
      const t = document.createElementNS(NS, 'text')
      const dark = document.documentElement.dataset.mode === 'dark'
      Object.assign(t.style, { font: '10.5px system-ui, "Microsoft YaHei", sans-serif', fill: dark ? '#b9a8f2' : '#6b4fbb', stroke: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#f7f4ec', strokeWidth: '2.5px', paintOrder: 'stroke', textAnchor: 'middle' })
      t.setAttribute('x', rc.left + rc.width / 2)
      t.setAttribute('y', rc.bottom + 8)
      t.textContent = text
      g.append(t)
    }
    return g
  }
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  function findWord(root, word) {
    const re = new RegExp(`(?<![\\p{L}\\p{M}])${escRe(word)}(?![\\p{L}\\p{M}])`, 'iu')
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n; (n = walker.nextNode());) {
      const m = re.exec(n.nodeValue)
      if (!m) continue
      const range = root.ownerDocument.createRange()
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length)
      return range
    }
    return null
  }
  async function drawGlosses(index) {
    const content = r.getContents().find(c => c.index === index)
    if (!content?.doc) return
    const old = glossDrawn.get(index) ?? new Set()
    const now = new Set()
    const data = glossOn ? getGlosses()?.[index]?.items ?? [] : []
    for (const it of data.slice(0, 80)) {
      const range = findWord(content.doc.body, it.word)
      if (!range) continue
      const cfi = view.getCFI(index, range)
      glossBy.set(cfi, it)
      now.add(cfi)
      await view.addAnnotation({ value: cfi })
    }
    for (const cfi of old) if (!now.has(cfi)) { view.deleteAnnotation({ value: cfi }); glossBy.delete(cfi) }
    glossDrawn.set(index, now)
  }

  // 手机版：正文四周的空白在 iframe 外面，点那里也算点书页
  if (touch) view.addEventListener('click', e => onTap?.({ x: e.clientX, y: e.clientY }))

  view.addEventListener('create-overlay', ({ detail: { index } }) => { drawSection(index); drawGlosses(index) })
  view.addEventListener('draw-annotation', ({ detail: { draw, annotation } }) => {
    const gl = glossBy.get(annotation.value)
    if (gl) return draw(drawGloss, { text: gl.gloss })
    const a = byValue.get(annotation.value)
    if (!a) return
    const base = DRAW[a.style] ?? Overlayer.highlight
    // Claude 新留的 / 新回复的：外面加一圈柔光（叠加层在 shadow DOM 里，外面的样式进不去，直接写在元素上）
    const first = isBatchFirst(a)
    const style = (isNewAnnotation(a) || first) ? (rects, opts) => {
      const g = base(rects, opts)
      if (first) {
        // 这一批随读段评的第一条：第一行划线的顶部加一条细线
        const r = [...rects].sort((p, q) => p.top - q.top || p.left - q.left)[0]
        if (r) {
          const ln = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
          ln.setAttribute('x', r.left); ln.setAttribute('y', r.top - 3); ln.setAttribute('width', r.width); ln.setAttribute('height', 2)
          ln.setAttribute('rx', 1); ln.setAttribute('fill', lineColor(a.color)); ln.setAttribute('opacity', '.9')
          g.append(ln)
        }
      }
      if (!isNewAnnotation(a)) return g
      g.style.filter = 'drop-shadow(0 0 2px rgba(124, 92, 220, .9)) drop-shadow(0 0 6px rgba(124, 92, 220, .6))'
      if (a.style === 'highlight') g.style.opacity = '.45'
      return g
    } : base
    draw(style, a.style === 'highlight' ? { color: fillColor(a.color).replace(/,\s*[\d.]+\)$/, ', 1)') } : { color: lineColor(a.color), width: a.style === 'wavy' ? 1.5 : 2 })
  })
  view.addEventListener('show-annotation', ({ detail: { value, range } }) => {
    annTapped = Date.now()
    const gl = glossBy.get(value)
    if (gl) return onGlossClick?.(gl.word, toPage(range.getBoundingClientRect(), range.startContainer.ownerDocument), range.startContainer.parentElement?.closest('p, li, blockquote, div')?.textContent ?? '')
    const a = byValue.get(value)
    if (a) onAnnotationClick(a.id, toPage(range.getBoundingClientRect(), range.startContainer.ownerDocument))
  })

  function onKey(e) {
    if (e.target.closest?.('dialog')) return
    if (e.target.closest?.('textarea, input, select, [contenteditable]') || e.target.isContentEditable) return
    if (e.altKey || e.ctrlKey || e.metaKey) return // Alt+← 是「返回原处」
    const k = e.key
    if (k === 'ArrowLeft' || k === 'PageUp') return view.goLeft()
    if (k === 'ArrowRight' || k === 'PageDown') return view.goRight()
    // 翻页模式下 ↓ / ↑ / 空格也翻页；滚动模式交给浏览器自己滚
    if (flow !== 'paginated') return
    const down = k === 'ArrowDown' || (k === ' ' && !e.shiftKey)
    const up = k === 'ArrowUp' || (k === ' ' && e.shiftKey)
    if (!down && !up) return
    if (k === ' ' && e.target.closest?.('button, a, summary')) return // 空格落在按钮上是「按下按钮」
    if (keysBlocked()) return
    e.preventDefault()
    down ? view.next() : view.prev()
  }
  document.addEventListener('keydown', onKey)

  // ---- 翻页模式下滚轮翻页：累计到一定距离才翻，翻完冷却一会儿；触控板的惯性小滚动不连翻 ----
  const WHEEL_STEP = 90       // 累计多少像素算一次
  const WHEEL_COOL = 300      // 翻完之后至少隔这么久
  const WHEEL_GAP = 160       // 两次滚动隔这么久没动静，算新的一次手势
  let wheelAcc = 0, wheelLast = 0, wheelUntil = 0, wheelArmed = true, wheelPrev = 0
  function onWheel(e) {
    if (flow !== 'paginated' || e.ctrlKey) return // Ctrl+滚轮是缩放
    const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1)
    if (!dy || Math.abs(e.deltaX) > Math.abs(dy)) return
    e.preventDefault()
    const now = performance.now()
    const quiet = now - wheelLast > WHEEL_GAP
    const prev = wheelPrev
    wheelLast = now
    wheelPrev = Math.abs(dy)
    if (now < wheelUntil) return
    // 翻过一次之后：等手势停下，或者是鼠标滚轮那种一格一格、步子不变小的大步，才重新开始累计。
    // 触控板松手后的惯性滚动步子越来越小，不会再翻
    if (!wheelArmed) {
      if (!quiet && (Math.abs(dy) < 50 || Math.abs(dy) < prev)) return
      wheelArmed = true
      wheelAcc = 0
    }
    if (quiet || Math.sign(dy) !== Math.sign(wheelAcc)) wheelAcc = 0
    wheelAcc += dy
    if (Math.abs(wheelAcc) < WHEEL_STEP) return
    wheelAcc > 0 ? view.next() : view.prev()
    wheelAcc = 0
    wheelArmed = false
    wheelUntil = now + WHEEL_COOL
  }
  view.addEventListener('wheel', onWheel, { passive: false })


  // ---- 朗读：句子来自 foliate 的 tts.js（按句切分、给每句标记），高亮画在叠加层 SVG 里单独一个元素，
  // 不进叠加层的登记表，所以不会和批注高亮抢点击；朗读时页面跟着句子翻（翻页 / 跨章），用户自己翻页就不再跟。
  // 朗读的位置（哪一章、哪个文档、读到第几句）自己记着（own），不从当前视图现取：用户跳到别的章看，
  // 朗读照旧接着原来那章读，读完了从书里另取下一章的文档来读，不去翻动用户正在看的页面 ----
  function ttsSource({ onDetach, note, lang }) {
    const BLOCK_NS = 'http://www.w3.org/2001/10/synthesis'
    let sents = [], idx = -1, following = true, hlRange = null, hlEl = null, busy = 0, why = '', limit = Infinity, limited = false
    let own = null   // { tts, doc, sec }：朗读所在的文档（跟随时就是视图里的那个）
    let dead = false // 停止朗读后：还在进行的异步（跨章载入、回到朗读处）回来时什么都不做，不再画高亮、不再翻页
    const content = () => r.getContents()[0]
    const onView = () => !!own && content()?.doc === own.doc
    const clear = () => { hlEl?.remove(); hlEl = null }
    function draw() {
      clear()
      if (dead) return
      const ov = content()?.overlayer
      if (!ov || !hlRange || hlRange.startContainer.ownerDocument !== content()?.doc) return
      let rects
      try { rects = [...hlRange.getClientRects()] } catch { return }
      const g = document.createElementNS(NS, 'g')
      g.setAttribute('class', 'mo-tts-hl')
      const dark = document.documentElement.dataset.mode === 'dark'
      for (const rc of rects) {
        if (rc.width < 1) continue
        const el = document.createElementNS(NS, 'rect')
        el.setAttribute('x', rc.left - 1); el.setAttribute('y', rc.top); el.setAttribute('width', rc.width + 2); el.setAttribute('height', rc.height); el.setAttribute('rx', 3)
        el.setAttribute('fill', dark ? 'rgba(120,170,255,.28)' : 'rgba(70,120,230,.2)')
        g.append(el)
      }
      ov.element.append(g)
      hlEl = g
    }
    const visible = range => {
      const v = view.lastLocation?.range
      if (!v) return false
      try { return range.compareBoundaryPoints(Range.START_TO_START, v) >= 0 && range.compareBoundaryPoints(Range.END_TO_END, v) <= 0 } catch { return false }
    }
    async function follow() {
      if (dead) return
      if (!hlRange || !following || !onView()) return draw()
      if (!visible(hlRange)) { busy++; try { await r.scrollToAnchor(hlRange, true) } catch {} finally { setTimeout(() => busy--, 300) } }
      draw()
    }
    // 用户自己翻页 / 跳转：不再跟随（控制条出现「从这里读」）。我们自己的翻页 / 滚动在 busy 期间，或 reason 为 selection / anchor
    const onReloc = e => {
      const reason = e.detail?.reason
      if (busy > 0 || reason === 'selection' || reason === 'anchor') return draw()
      if (following) { following = false; onDetach?.() }
      draw()
    }
    r.addEventListener('relocate', onReloc)
    const hl = range => { hlRange = range }
    const setLang = doc => { if (doc && !doc.documentElement.lang) doc.documentElement.lang = lang || 'zh' }
    /** 视图里当前这一章的 tts。foliate 对同一个文档会复用旧的 tts 实例，高亮回调还指着上一次朗读：每次都重新绑上 */
    async function viewOwn() {
      const c = content()
      setLang(c?.doc)
      await view.initTTS('sentence', hl)
      view.tts.highlight = hl
      return { tts: view.tts, doc: c.doc, sec: c.index }
    }
    /** 不在视图里的一章：另取一份文档来读，不动视图 */
    async function loadOwn(sec) {
      const { TTS } = await import('/vendor/foliate/tts.js')
      const { textWalker } = await import('/vendor/foliate/text-walker.js')
      const doc = await view.book.sections[sec].createDocument()
      setLang(doc)
      return { tts: new TTS(doc, textWalker, hl, 'sentence'), doc, sec }
    }
    const adjacent = (sec, dir) => {
      const S = view.book.sections
      for (let i = sec + dir; i >= 0 && i < S.length; i += dir) if (S[i]?.linear !== 'no') return i
      return null
    }
    const clean = t => t.replace(/\s+/g, ' ').trim().replace(/([\u3000-\u9fff\uff00-\uffef]) (?=[\u3000-\u9fff\uff00-\uffef])/g, '$1')
    function parse(ssml) {
      if (!ssml) return []
      const doc = new DOMParser().parseFromString(ssml, 'application/xml')
      const out = []
      let curS = { mark: null, text: '' }
      const flush = () => { const t = clean(curS.text); if (t && /[\p{L}\p{N}]/u.test(t)) out.push({ mark: curS.mark, text: t }) }
      const walk = n => {
        for (const c of n.childNodes) {
          if (c.nodeType === 3 || c.nodeType === 4) curS.text += c.nodeValue
          else if (c.nodeType === 1) {
            if (c.localName === 'mark' && c.namespaceURI === BLOCK_NS) { flush(); curS = { mark: c.getAttribute('name'), text: '' } }
            else if (c.localName === 'break') curS.text += ' '
            else walk(c)
          }
        }
      }
      walk(doc.documentElement)
      flush()
      return out
    }
    const show = () => {
      if (dead) return null
      const s = sents[idx]
      own.tts.setMark(s.mark)
      follow()
      return { text: s.text, section: own.sec }
    }
    /** 朗读换到相邻的一章：跟随且视图就在朗读的这章时翻视图，否则另取文档 */
    async function goSection(dir) {
      if (dead) return false
      const to = adjacent(own.sec, dir)
      if (to == null) return false
      if (following && onView()) {
        busy++
        try { await (dir > 0 ? r.nextSection() : r.prevSection()) } catch { /* 到头了 */ }
        finally { setTimeout(() => busy--, 300) }
        if (content()?.index === to) { own = await viewOwn(); return true }
      }
      own = await loadOwn(to)
      return true
    }
    /** 载入下一块有字的 SSML；section 到头就换到下一章 */
    async function loadForward() {
      for (let guard = 0; guard < 300; guard++) {
        if (dead) return false
        let ssml = own.tts.next()
        if (!ssml) {
          if (own.sec >= limit) { limited = true; return false } // 「读完本章」：不再换到下一章
          if (!(await goSection(1)) || dead) return false
          ssml = own.tts.start()
        }
        const p = parse(ssml)
        if (p.length) { sents = p; idx = 0; return true }
      }
      return false
    }
    async function loadBackward() {
      for (let guard = 0; guard < 300; guard++) {
        if (dead) return false
        let ssml = own.tts.prev()
        if (!ssml) {
          if (!(await goSection(-1)) || dead) return false
          while (own.tts.next()) { /* 走到本章最后一块 */ }
          ssml = own.tts.resume()
        }
        const p = parse(ssml)
        if (p.length) { sents = p; idx = p.length - 1; return true }
      }
      return false
    }
    const markRange = mark => { let got = null; const old = hlRange; own.tts.highlight = rg => { got = rg }; try { own.tts.setMark(mark) } finally { own.tts.highlight = hl } hlRange = old; return got }
    /** 用视图里这一章、从 range（没有就从开头）处定位到那一句。返回是否找到有字的句子 */
    async function seek(range, exact = false) {
      own = await viewOwn()
      let ssml = null
      try { ssml = range ? own.tts.from(range) : own.tts.start() } catch { ssml = null }
      if (!ssml) { try { ssml = own.tts.start() } catch { ssml = null } }
      const first = /<mark name="([^"]*)"/.exec(ssml ?? '')?.[1]
      // 从块的开头重新取一遍整块（from 返回的是从选中处切掉前半的版本），好支持「上一句」
      let full
      try { full = own.tts.resume() } catch { full = ssml }
      sents = parse(full)
      if (!sents.length) return loadForward()
      if (exact) {
        // 选中处所在的那一句（选在句子中间也从这一句读起）
        const i = sents.findIndex(s => { const rg = s.mark != null && markRange(s.mark); return rg && rg.comparePoint(range.startContainer, range.startOffset) <= 0 })
        idx = i >= 0 ? i : 0
      } else {
        const i = first != null ? sents.findIndex(s => s.mark === first) : 0
        idx = i >= 0 ? i : 0
      }
      return true
    }
    /** 视图翻到朗读的那一章、那一句，并改用视图里的文档接着读（之后的高亮、翻页都在视图上） */
    async function sync() {
      if (dead) return
      if (!own || onView() || !hlRange) return follow()
      const cfi = view.getCFI(own.sec, hlRange)
      const at = sents[idx]?.text
      busy++
      try {
        await view.goTo(cfi)
        if (dead) return
        const c = content()
        const rg = c?.index === own.sec ? view.resolveCFI(cfi).anchor(c.doc) : null
        if (rg && await seek(rg)) { const i = sents.findIndex(s => s.text === at); if (i >= 0) idx = i; show() }
      } catch (e) { console.warn('[朗读] 回到朗读处', e) } finally { setTimeout(() => busy--, 300) }
    }
    /** 换句：到头了（全书首尾 / 读完本章）就留在原来那一句，途中翻走的视图翻回来 */
    async function step(load) {
      const saved = { own, sents, idx }
      if (await load()) return show()
      if (dead) return null
      const moved = own !== saved.own
      ;({ own, sents, idx } = saved)
      if (moved && following && !onView()) await sync()
      return null
    }
    return {
      why: () => why,
      limited: () => limited,
      setFollow: b => { following = b },
      // 回到朗读处：朗读的那章不在视图里（用户跳走了，或朗读已经另取文档读到了下一章）就先把视图翻过去
      reveal: () => { following = true; return sync() },
      clear: () => { dead = true; clear(); hlRange = null; r.removeEventListener('relocate', onReloc) },
      async begin() {
        following = true
        why = T('这一页没有可朗读的文字')
        const c = content()
        const sel = c.doc.getSelection()
        const selRange = sel && !sel.isCollapsed && sel.toString().trim() ? sel.getRangeAt(0).cloneRange() : null
        if (!(await seek(selRange ?? view.lastLocation?.range ?? null, !!selRange)) || dead) return null
        return show()
      },
      async next(stopAfter = Infinity) {
        limit = stopAfter
        limited = false
        if (idx + 1 < sents.length) { idx++; return show() }
        return step(loadForward)
      },
      async prev() {
        if (idx > 0) { idx--; return show() }
        return step(loadBackward)
      },
    }
  }

  // 跳到某一节里的某一处（不只是节首）：anchor 在那一节的文档载入后算出位置
  const goInside = (index, anchor) => view.renderer.goTo({ index, anchor })
  /** 节内比例 → 那个字所在的位置 */
  const rangeAt = (doc, frac) => {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
    let left = Math.floor(bare(doc.body.textContent) * frac)
    for (let n; (n = walker.nextNode());) {
      const len = bare(n.nodeValue)
      if (left >= len) { left -= len; continue }
      let i = 0
      for (; i < n.nodeValue.length; i++) if (!/\s/.test(n.nodeValue[i]) && left-- === 0) break
      const g = doc.createRange()
      g.setStart(n, i); g.setEnd(n, Math.min(n.nodeValue.length, i + 1))
      return g
    }
    return 0
  }

  await view.init({ lastLocation: initial?.cfi ?? null, showTextStart: !initial })

  return {
    displayGroups: () => [
      { key: 'flow', value: flow, options: [['paginated', T('翻页')], ['scrolled', T('滚动')]] },
      { key: 'cols', value: cols, options: [['1', T('单栏')], ['2', T('双栏（窗口够宽时）')]], hidden: flow === 'scrolled' },
      { key: 'font', title: T('字体'), inline: true, hidden: !!fontStyle('book').family, value: typo.font, options: Object.entries(FONTS).map(([k, v]) => [k, v[0]]) },
      { key: 'lh', title: T('行距'), inline: true, value: typo.lh, options: Object.entries(LINE_H).map(([k, v]) => [k, v[0]]) },
      { key: 'width', title: T('正文宽度'), inline: true, value: typo.width, options: Object.entries(WIDTHS).map(([k, v]) => [k, v[0]]) },
      { key: 'justify', title: T('对齐'), inline: true, value: typo.justify ? 'on' : 'off', options: [['on', T('两端对齐')], ['off', T('左对齐')]] },
    ],
    typesetNote: typeset === 'foreign' ? T('外文书') : T('中文书'),
    setDisplay: (key, value) => {
      if (key === 'flow') {
        flow = value
        try { localStorage.setItem('moread.epubFlow', flow) } catch {}
        r.setAttribute('flow', flow)
      } else if (key === 'cols') {
        cols = value
        try { localStorage.setItem('moread.epubCols', cols) } catch {}
        r.setAttribute('max-column-count', cols)
      } else if (key in TYPO_DEFAULT) {
        typo[key] = key === 'justify' ? value === 'on' : value
        try { localStorage.setItem(typoKey, JSON.stringify(typo)) } catch {}
        if (key === 'width') applyWidth()
        else r.setStyles?.(css())
      }
    },
    ttsSource,
    // 数字是节号，可以带小数（7.5 = 第 7 节的一半处，陪读分段用）
    goTo: target => typeof target === 'number' && !Number.isInteger(target) ? goInside(Math.floor(target), doc => rangeAt(doc, target % 1)) : view.goTo(target),
    // 跳到批注所在的那一屏：CFI 要这一节显示过才有，没有就按原文找
    goToAnn: a => goInside(a.section, doc => {
      let range = null
      try { range = a.cfi ? view.resolveCFI(a.cfi).anchor(doc) : null } catch { /* CFI 失效就按原文找 */ }
      return (range && !range.collapsed ? range : findQuote(doc.body, a.quote)) ?? 0
    }),
    // 目录：同一个文件里的几个小节靠锚点区分，只有节号会都跳到文件开头
    goToToc: async (section, title) => {
      const flat = items => (items ?? []).flatMap(t => [t, ...flat(t.subitems)])
      const plain = s => (s ?? '').replace(/\s+/g, '')
      for (const t of flat(view.book.toc)) {
        if (plain(t.label) !== plain(title) || !t.href) continue
        const to = await Promise.resolve(view.book.resolveHref(t.href)).catch(() => null)
        if (to?.index === section) return view.goTo(t.href)
      }
      return view.goTo(section)
    },
    goToFraction: frac => view.goToFraction(Math.max(0, Math.min(1, frac))),
    // 返回原处用：CFI 能精确回到那一屏
    getPosition: () => {
      const l = view.lastLocation
      return l ? { cfi: l.cfi, section: l.section?.current ?? 0, fraction: l.fraction ?? 0 } : null
    },
    restore: pos => view.goTo(pos.cfi ?? pos.section),
    bookmarkExcerpt: () => view.lastLocation?.range?.toString().replace(/\s+/g, ' ').trim() ?? '',
    // 比较屏幕开头，末尾可能随窗口大小和字号变化。
    compareStarts: (a, b) => compare(collapse(a), collapse(b)),
    refreshAnnotations: () => { for (const c of r.getContents()) drawSection(c.index) },
    // 词下注释开关 / 数据更新（EPUB 才有；PDF 版面是固定的，见 pdf-view）
    setGlosses: on => { if (glossOn !== on) { glossOn = on; r.setStyles?.(css()) } for (const c of r.getContents()) drawGlosses(c.index) },
    canGloss: true,
    zoom: delta => {
      fontSize = delta === 0 ? 100 : Math.max(60, Math.min(220, fontSize + delta * 10))
      try { localStorage.setItem('moread.epubFont', fontSize) } catch {}
      r.setStyles?.(css())
    },
    toggleFlow: () => {
      flow = flow === 'paginated' ? 'scrolled' : 'paginated'
      try { localStorage.setItem('moread.epubFlow', flow) } catch {}
      r.setAttribute('flow', flow)
      return flow
    },
    next: () => view.goRight(),
    prev: () => view.goLeft(),
    clearSelection: () => { for (const c of r.getContents()) c.doc?.getSelection()?.removeAllRanges() },
    // 跳到某节并选中一句原文（搜索结果、大纲依据、术语出处）
    locate: async (section, quote, nth, cfi) => {
      // 查找逐处跳：同一节里的下一处不用先回节首
      if (!(quote && r.getContents().some(c => c.index === section && c.doc))) await view.goTo(section)
      if (!quote) return
      for (let i = 0; i < 20; i++) {
        const c = r.getContents().find(c => c.index === section)
        // 同一节可能有多处相同的文字。优先用提问时的选区，旧消息或排版变更后按原文找。
        if (cfi && c?.doc) {
          try {
            const range = view.resolveCFI(cfi).anchor(c.doc)
            if (range?.toString().trim() === quote.trim()) { await view.select(view.getCFI(section, range)); return }
          } catch {}
        }
        const range = c?.doc && findQuote(c.doc.body, quote, nth)
        if (range) { await view.select(view.getCFI(section, range)); return }
        await new Promise(res => setTimeout(res, 100))
      }
    },
  }
}
