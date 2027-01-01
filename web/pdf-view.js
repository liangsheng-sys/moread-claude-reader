// PDF：pdf.js 官方 PDFViewer（连续滚动 + 文字层），划线画在 canvas 与文字层之间。
import { findQuote, mergeRects, fillColor, lineColor, fixOldGb } from './anchor.js'

const wave = color => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='8' height='4'><path d='M0 3 Q2 0 4 3 T8 3' fill='none' stroke='${color}' stroke-width='1.4'/></svg>`)}") repeat-x left bottom`

// touch：手机版（web/m/reader.js）。只取看到的那几页（不在后台把整本拉完），双指缩放，点书页报 onTap
export async function createPdfViewer({ onLink, stage, url, initial, onRelocate, onSelect, onAnnotationClick, getAnnotations, isBatchFirst = () => false, getOcrPage = () => null, onWordDblClick, onOffset, keysBlocked = () => false , touch = false, onTap }) {
  const pdfjsLib = await import('/vendor/pdfjs/build/pdf.mjs')
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/build/pdf.worker.mjs'
  globalThis.pdfjsLib = pdfjsLib
  const { PDFViewer, EventBus, PDFLinkService } = await import('/vendor/pdfjs/web/pdf_viewer.mjs')

  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = '/vendor/pdfjs/web/pdf_viewer.css'
  document.head.append(link)

  stage.innerHTML = '<div class="pdf-container"><div class="pdfViewer"></div></div>'
  const container = stage.firstElementChild
  const eventBus = new EventBus()
  class BookLinks extends PDFLinkService {
    goToDestination(dest) {
      return onLink ? onLink(() => super.goToDestination(dest)) : super.goToDestination(dest)
    }
  }
  const linkService = new BookLinks({ eventBus })
  const viewer = new PDFViewer({ container, eventBus, linkService, textLayerMode: 1, removePageBorders: touch, ...(touch && { maxCanvasPixels: 8388608 }) })
  linkService.setViewer(viewer)

  const pdf = await pdfjsLib.getDocument({
    url, cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
    ...(touch && { disableAutoFetch: true, disableStream: true, rangeChunkSize: 262144 }),
  }).promise
  viewer.setDocument(pdf)
  linkService.setDocument(pdf)
  const total = pdf.numPages

  const scaleKey = 'moread.pdfScale'
  const spreadKey = 'moread.pdfSpread'
  const flipKey = 'moread.pdfFlip' // 翻页键：screen＝按屏（页比一屏高时先滚一屏），page＝按页（0.8 及以前）
  // 手机版：分页（默认，一屏一页，左右翻）/ 滚动。两种方式的缩放分开记
  const flowKey = 'moread.pdfFlow'
  const paged = () => viewer.scrollMode === 3   // pdf.js ScrollMode.PAGE
  const scaleKeyNow = () => paged() ? 'moread.pdfScalePaged' : scaleKey
  const scaleDefault = () => paged() || viewer.spreadMode ? 'page-fit' : 'page-width'
  const setFlow = v => {
    viewer.scrollMode = v === 'scroll' ? 0 : 3
    container.classList.toggle('paged', paged())
  }
  const darkKey = 'moread.pdfDark' // 深色主题下 PDF 页面：invert（默认）/ none / dim
  const SPREADS = { single: 0, odd: 1, even: 2 } // pdf.js SpreadMode：NONE / ODD（1-2 页并排）/ EVEN（封面单独，2-3 并排）
  const store = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
  const stored = k => { try { return localStorage.getItem(k) } catch { return null } }
  const darkMode = () => ['none', 'dim'].includes(stored(darkKey)) ? stored(darkKey) : 'invert'
  const applyDark = () => document.documentElement.setAttribute('data-pdf-dark', darkMode())
  applyDark()
  eventBus.on('pagesinit', () => {
    const spread = stored(spreadKey) in SPREADS ? stored(spreadKey) : 'single'
    viewer.spreadMode = SPREADS[spread]
    if (touch) setFlow(stored(flowKey))
    // 双页默认「适合页面」：两页并排后「适合宽度」会让一屏只看到页面上半截
    viewer.currentScaleValue = stored(scaleKeyNow()) ?? scaleDefault()
    restoreInitial()
    report(viewer.currentPageNumber)
  })
  // pdf.js 先按第 1 页的尺寸排好所有页，取完各页真实尺寸后再改，前面跳到的位置会整体错开几页。
  // 取完时（用户还没动过）再回一次上次读到的地方
  let touched = false
  for (const ev of ['pointerdown', 'wheel', 'keydown']) container.addEventListener(ev, () => { touched = true }, { passive: true, capture: true })
  document.addEventListener('keydown', () => { touched = true }, { capture: true, once: true })
  eventBus.on('pagesloaded', () => { if (!touched) restoreInitial() })
  function restoreInitial() {
    if (!initial?.section) return
    viewer.currentPageNumber = Math.min(initial.section, total)
    // 回到上次在这一页里滚到的地方（老进度没有 offset，就停在页顶）
    if (initial.offset > 0) requestAnimationFrame(() => scrollToOffset(viewer.currentPageNumber, initial.offset))
  }
  eventBus.on('scalechanging', ({ scale, presetValue }) => {
    store(scaleKeyNow(), presetValue ?? String(scale))
    if (touch) setTimeout(panAxes)
  })
  const report = n => onRelocate({ section: n, fraction: total > 1 ? (n - 1) / (total - 1) : 1, label: T('第 {n} / {total} 页', { n, total }), offset: offsetIn(n) })
  eventBus.on('pagechanging', ({ pageNumber }) => report(pageNumber))

  // ---- 页内位置：视口中线落在当前页的哪儿（0＝页顶，1＝页底），用来精确恢复进度、返回原处。
  // 用中线而不用顶边：pdf.js 的「当前页」是露出最多的那页，视口顶边常常还在上一页里 ----
  const pageRect = n => viewer.getPageView(n - 1)?.div?.getBoundingClientRect()
  const midline = () => { const c = container.getBoundingClientRect(); return c.top + c.height / 2 }
  function offsetIn(n) {
    const r = pageRect(n)
    if (!r?.height) return 0
    return Math.round(Math.max(0, Math.min(1, (midline() - r.top) / r.height)) * 1000) / 1000
  }
  function scrollToOffset(n, offset) {
    const r = pageRect(n)
    if (!r?.height) return
    container.scrollTop += r.top + offset * r.height - midline()
  }
  let offsetTimer
  container.addEventListener('scroll', () => {
    clearTimeout(offsetTimer)
    offsetTimer = setTimeout(() => onOffset?.(viewer.currentPageNumber, offsetIn(viewer.currentPageNumber)), 400)
  }, { passive: true })
  const renderHooks = new Set()
  eventBus.on('textlayerrendered', ({ pageNumber }) => { fixOldGb(viewer.getPageView(pageNumber - 1)?.div?.querySelector('.textLayer')); addOcrLayer(pageNumber); draw(pageNumber); renderHooks.forEach(f => f(pageNumber)) })

  // ---- 扫描页：把本机识别出的文字按行框叠成透明文字，和真文字层一样能选中、划线 ----
  function addOcrLayer(pageNumber) {
    const lines = getOcrPage(pageNumber)
    const textLayer = viewer.getPageView(pageNumber - 1)?.div?.querySelector('.textLayer')
    if (!lines?.length || !textLayer) return
    if ([...textLayer.querySelectorAll('span:not(.mo-ocr)')].some(s => s.textContent.trim())) return // 本来就有文字层
    textLayer.querySelectorAll('.mo-ocr, .mo-ocr-br').forEach(el => el.remove())
    const { width: W, height: H } = textLayer.getBoundingClientRect()
    if (!W || !H) return
    const spans = []
    // x：手动标为「不是正文」的行（排在最后，仍能选中复制）
    for (const { t, x, b: [x0, y0, x1, y1] } of lines) {
      // 识别框四周比字形多留了一圈白边（约框高的 0.15）：左右各收进框高的 0.12、字号取框高的 0.8 居中，
      // 选区和划线才贴住原字，不会整行往外胖一圈
      const bh = (y1 - y0) * H, pad = Math.min(bh * 0.12, (x1 - x0) * W * 0.25)
      const span = document.createElement('span')
      span.className = x ? 'mo-ocr mo-ocr-aside' : 'mo-ocr'
      span.textContent = t
      Object.assign(span.style, { left: `${(x0 + pad / W) * 100}%`, top: `${(y0 + (y1 - y0) * 0.1) * 100}%`, fontSize: `${bh * 0.8}px` })
      const br = document.createElement('br')
      br.className = 'mo-ocr-br'
      textLayer.append(span, br)
      spans.push([span, (x1 - x0) * W - 2 * pad])
    }
    // 先统一量宽度再缩放，避免逐个读写触发多次排版
    const widths = spans.map(([span]) => span.getBoundingClientRect().width)
    spans.forEach(([span, target], i) => { if (widths[i]) span.style.transform = `scaleX(${target / widths[i]})` })
  }

  // ---- 划线 ----
  function draw(pageNumber) {
    const pageView = viewer.getPageView(pageNumber - 1)
    const pageDiv = pageView?.div
    const textLayer = pageDiv?.querySelector('.textLayer')
    if (!textLayer) return
    pageDiv.querySelector('.mo-hl-layer')?.remove()
    const layer = document.createElement('div')
    layer.className = 'mo-hl-layer'
    textLayer.before(layer)
    const base = pageDiv.getBoundingClientRect()
    for (const a of getAnnotations().filter(a => a.section === pageNumber)) {
      const range = findQuote(textLayer, a.quote)
      if (!range) continue
      for (const r of mergeRects(range.getClientRects())) {
        const el = document.createElement('div')
        el.className = `mo-hl mo-${a.style}${a.author === 'claude' ? ' mo-claude' : ''}`
        el.dataset.id = a.id
        Object.assign(el.style, { left: `${r.left - base.left}px`, top: `${r.top - base.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` })
        if (a.style === 'highlight') el.style.background = fillColor(a.color)
        else if (a.style === 'underline') el.style.borderBottom = `2px solid ${lineColor(a.color)}`
        else el.style.background = wave(lineColor(a.color))
        layer.append(el)
      }
      if (isBatchFirst(a)) {
        const rs = mergeRects(range.getClientRects())
        const r0 = rs.reduce((m, r) => r.top < m.top || (r.top === m.top && r.left < m.left) ? r : m, rs[0])
        if (r0) {
          const ln = document.createElement('div')
          ln.className = 'mo-batch-line'
          Object.assign(ln.style, { left: `${r0.left - base.left}px`, top: `${r0.top - base.top - 3}px`, width: `${r0.right - r0.left}px`, background: lineColor(a.color) })
          layer.append(ln)
        }
      }
    }
  }
  const redrawAll = () => {
    for (let i = 1; i <= total; i++) if (viewer.getPageView(i - 1)?.div?.querySelector('.textLayer span')) draw(i)
  }

  // ---- 选区与点击 ----
  const readSel = () => {
    const sel = document.getSelection()
    if (!sel || sel.isCollapsed || !container.contains(sel.anchorNode)) return null
    const range = sel.getRangeAt(0)
    const page = range.startContainer.parentElement?.closest('.page')
    // 文字层按排版行断开：中文之间直接接上，西文之间补一个空格
    const text = sel.toString().trim().replace(/(.)\s*\n\s*(.)/gu, (_, a, b) =>
      /[\p{Script=Han}　-〿＀-￯]/u.test(a + b) || a === '-' ? a + b : `${a} ${b}`)
    if (!page || !text) return null
    // 选区前后几行文字：查词时用来取出处原句
    const spans = [...page.querySelectorAll('.textLayer span:not(.markedContent)')]
    const at = spans.indexOf(range.startContainer.parentElement?.closest('span:not(.markedContent)'))
    const context = at < 0 ? '' : spans.slice(Math.max(0, at - 6), at + 8).map(s => s.textContent).join(' ').replace(/\s+/g, ' ').trim()
    return { section: Number(page.dataset.pageNumber), text, rect: range.getBoundingClientRect(), context }
  }
  container.addEventListener('mouseup', () => setTimeout(() => onSelect(readSel()), 10))
  container.addEventListener('dblclick', () => setTimeout(() => { const s = readSel(); if (s) onWordDblClick?.(s) }, 20))
  let hadSel = false   // 手机版：按下时已经选着字，这一下是取消选择，不算点书页
  container.addEventListener('click', e => {
    if (!document.getSelection()?.isCollapsed) return
    const page = e.target.closest?.('.page')
    for (const el of page?.querySelectorAll('.mo-hl') ?? []) {
      const r = el.getBoundingClientRect()
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2) {
        return onAnnotationClick(el.dataset.id, r)
      }
    }
    if (touch && !hadSel && !e.target.closest?.('a')) onTap?.({ x: e.clientX, y: e.clientY })
  })
  if (touch) {
    let selTimer
    document.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(() => onSelect(readSel()), 300) })
    container.addEventListener('pointerdown', () => { hadSel = !(document.getSelection()?.isCollapsed ?? true) }, true)
    container.addEventListener('contextmenu', e => e.preventDefault())
    // 双指缩放：交给 pdf.js 的 updateScale（先拉伸画布，停手后再重画清楚）
    let pinch = 0
    const gap = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    container.addEventListener('touchstart', e => { pinch = e.touches.length === 2 ? gap(e) : 0 }, { passive: true })
    container.addEventListener('touchmove', e => {
      if (e.touches.length !== 2 || !pinch) return
      e.preventDefault()
      const d = gap(e), f = d / pinch
      if (Math.abs(f - 1) < 0.02) return
      const next = viewer.currentScale * f
      if (next > 0.2 && next < 6) viewer.updateScale({ drawingDelay: 400, scaleFactor: f, origin: [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2] })
      pinch = d
    }, { passive: false })
    // 分页时左右滑翻页；放大到比屏幕宽时，左右滑是挪动页面
    let sx = 0, sy = 0, swipe = false
    container.addEventListener('touchstart', e => {
      swipe = e.touches.length === 1 && paged() && !wide() && (document.getSelection()?.isCollapsed ?? true)
      sx = e.touches[0].clientX; sy = e.touches[0].clientY
    }, { passive: true })
    container.addEventListener('touchend', e => {
      if (!swipe || e.touches.length) return
      swipe = false
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5 || !(document.getSelection()?.isCollapsed ?? true)) return
      touched = true
      dx < 0 ? viewer.nextPage() : viewer.previousPage()
    }, { passive: true })
    panAxes()
  }
  function wide() { return container.scrollWidth > container.clientWidth + 2 }
  function panAxes() { container.style.touchAction = paged() && !wide() ? 'pan-y' : 'pan-x pan-y' }

  // ---- 翻页键 ----
  let flip = stored(flipKey) === 'page' ? 'page' : 'screen'
  const OVERLAP = 0.1 // 按屏滚动时留一成上一屏的内容，接得上
  // 视口顶边所在的那一页（页与页之间的空隙算下一页）；双页时取左边那页，同一行的页 top 相同
  function pageAtTop() {
    const top = container.getBoundingClientRect().top + 1
    const cur = viewer.currentPageNumber
    for (let n = Math.max(1, cur - 3); n <= Math.min(total, cur + 3); n++) {
      const r = pageRect(n)
      if (r && r.bottom > top) return n
    }
    return cur
  }
  // 下一行 / 上一行的第一页（单页时就是 ±1 页，双页时跳过并排的那页）
  function rowStep(n, dir) {
    const t = pageRect(n)?.top
    for (let m = n + dir; m >= 1 && m <= total; m += dir) {
      const r = pageRect(m)
      if (!r || t == null || Math.abs(r.top - t) > 2) {
        if (dir > 0) return m
        // 往前：这一行可能有两页，取这一行最左边（页码最小）的那页
        let first = m
        while (first > 1 && Math.abs((pageRect(first - 1)?.top ?? NaN) - (pageRect(m)?.top ?? NaN)) <= 2) first--
        return first
      }
    }
    return null
  }
  function screenDown() {
    const view = container.getBoundingClientRect()
    const n = pageAtTop()
    const r = pageRect(n)
    if (r && r.bottom > view.bottom + 2) {
      // 这一页的页底还没露出来：往下滚一屏（最多滚到页底贴住视口底边）
      container.scrollTop += Math.min(view.height * (1 - OVERLAP), r.bottom - view.bottom)
      return
    }
    if (paged()) return void viewer.nextPage()
    const next = rowStep(n, 1)
    if (next) viewer.scrollPageIntoView({ pageNumber: next })
  }
  function screenUp() {
    const view = container.getBoundingClientRect()
    const n = pageAtTop()
    const r = pageRect(n)
    if (r && r.top < view.top - 2) {
      container.scrollTop -= Math.min(view.height * (1 - OVERLAP), view.top - r.top)
      return
    }
    const prev = paged() ? n - 1 : rowStep(n, -1)
    if (!prev) return
    viewer.scrollPageIntoView({ pageNumber: prev })
    // 上一页比一屏高：停在它的页底（和往下翻时对称），而不是页顶
    const pr = pageRect(prev)
    if (pr && pr.height > view.height) container.scrollTop += pr.bottom - view.bottom
  }
  // 「适合整页」或双页时，←/→ 仍然整页翻
  const wholePageArrows = () => viewer.spreadMode !== 0 || viewer.currentScaleValue === 'page-fit'
  document.addEventListener('keydown', e => {
    if (e.target.closest?.('dialog')) return
    if (e.target.closest?.('textarea, input, select, [contenteditable]') || e.target.isContentEditable) return
    if (e.altKey || e.ctrlKey || e.metaKey) return // Alt+← 是「返回原处」
    const k = e.key
    if (flip === 'page') {
      if (k === 'ArrowRight' || k === 'PageDown') { viewer.nextPage(); e.preventDefault() }
      if (k === 'ArrowLeft' || k === 'PageUp') { viewer.previousPage(); e.preventDefault() }
      return
    }
    if ((k === 'ArrowRight' || k === 'ArrowLeft') && wholePageArrows()) {
      k === 'ArrowRight' ? viewer.nextPage() : viewer.previousPage()
      return e.preventDefault()
    }
    const down = k === 'PageDown' || k === 'ArrowDown' || k === 'ArrowRight' || (k === ' ' && !e.shiftKey)
    const up = k === 'PageUp' || k === 'ArrowUp' || k === 'ArrowLeft' || (k === ' ' && e.shiftKey)
    if (!down && !up) return
    // 空格落在按钮上是「按下按钮」；查词卡片、批注弹窗开着时不抢方向键和空格
    if (k === ' ' && e.target.closest?.('button, a, summary')) return
    if (keysBlocked()) return
    e.preventDefault()
    down ? screenDown() : screenUp()
  })


  // ---- 朗读：按页取文字（页面已画出文字层就用文字层，没画出来 / 在后台就直接读 pdf.js 的文字内容，扫描页用 OCR 结果），
  // 按句切开；高亮是给文字层的 span 加样式，不碰划线层。读完一页自动翻到下一页，没有文字的页跳过并提示 ----
  function ttsSource({ onDetach, note, lang }) {
    const CJK = /[\u3000-\u9fff\uff00-\uffef]/
    const seg = new Intl.Segmenter(lang || 'zh', { granularity: 'sentence' })
    let pg = null, idx = -1, following = true, selfUntil = 0, why = '', limited = false, endWhy = ''
    let dead = false   // 停止朗读后：还在找页的循环立刻收手，不再翻页
    const BLANK_MAX = 20   // 连着这么多页没有文字就不再往下找（长扫描书没识别时不会把全书翻一遍）
    let lit = []
    const sentences = () => pg?.sents ?? []
    const gotoPage = n => { selfUntil = Date.now() + 1200; viewer.currentPageNumber = n }
    const clear = () => { for (const e of lit) e.classList.remove('mo-tts-on'); lit = [] }
    const nextTick = ms => new Promise(res => setTimeout(res, ms))

    function assemble(strs) {
      let text = ''
      const map = []
      strs.forEach((raw, i) => {
        const t = (raw ?? '').replace(/\s+/g, ' ')
        if (!t.trim()) return
        if (text) {
          const last = text.at(-1), first = t[0]
          if (last === '-' && /[a-z]/.test(first) && /\p{L}/u.test(text.at(-2) ?? '')) {
            text = text.slice(0, -1)
            if (map.length) map.at(-1).end = text.length
          } else if (last !== ' ' && first !== ' ' && !CJK.test(last) && !CJK.test(first)) text += ' '
        }
        map.push({ i, start: text.length, end: text.length + t.length })
        text += t
      })
      return { text, map }
    }
    /** 取第 n 页的文字并按句切开 */
    async function loadPage(n) {
      const layer = viewer.getPageView(n - 1)?.div?.querySelector('.textLayer')
      const spans = layer ? [...layer.querySelectorAll('span')].filter(e => !e.classList.contains('markedContent') && !e.classList.contains('mo-ocr-aside') && !e.querySelector('span') && e.textContent.trim()) : []
      let strs, els = null
      if (spans.length) { strs = spans.map(e => e.textContent); els = spans }
      else {
        const tc = await (await pdf.getPage(n)).getTextContent()
        strs = tc.items.filter(i => typeof i.str === 'string').map(i => i.str)
        if (!strs.some(t => t.trim())) strs = (getOcrPage(n) ?? []).filter(l => !l.x).map(l => l.t)
      }
      const { text, map } = assemble(strs)
      const sents = []
      for (const { segment, index } of seg.segment(text)) {
        const t = segment.trim()
        if (!t || !/[\p{L}\p{N}]/u.test(t)) continue
        const a = index, b = index + segment.length
        sents.push({ text: t, raw: segment, a, b, section: n, spans: els ? map.filter(m => m.start < b && m.end > a).map(m => els[m.i]) : [] })
      }
      return { n, text, map, els, sents }
    }
    const waitLayer = async n => {
      for (let i = 0; i < 30; i++) {
        if (viewer.getPageView(n - 1)?.div?.querySelector('.textLayer span')) return true
        await nextTick(50)
      }
      return false
    }
    const rangeText = ns => ns.length === 1 ? `${ns[0]}` : `${ns[0]}–${ns.at(-1)}`
    /**
     * 从第 n 页起往 dir 方向找到有文字的一页（没有文字的页跳过并提示）。max：往后找不越过这一页（「读完本章」）。
     * 先只读文字、不翻页：找到有字的那一页才翻过去（跟随时），空白页不会一页页闪过；每一步都看是不是已经停止了。
     */
    async function findPage(n, dir, { go = false, max = Infinity } = {}) {
      const skipped = []
      const report = () => { if (skipped.length) note?.(T('第 {pages} 页没有文字，已跳过', { pages: rangeText(skipped.slice().sort((x, y) => x - y)) })) }
      for (; n >= 1 && n <= total; n += dir) {
        if (dead) return null
        if (dir > 0 && n > max) { limited = true; report(); return null }
        if (skipped.length >= BLANK_MAX) {
          report()
          endWhy = T('连续 {n} 页没有文字，已停止朗读（扫描版请先等本机识别完成）', { n: BLANK_MAX })
          return null
        }
        let p = await loadPage(n)
        if (dead) return null
        if (p.sents.length) {
          if (go && following) {
            gotoPage(n)
            // 翻过去之后用文字层重新取一遍，才有可以高亮的 span
            if (!document.hidden && await waitLayer(n)) { if (dead) return null; const q = await loadPage(n); if (q.sents.length) p = q }
            if (dead) return null
          }
          report()
          return p
        }
        skipped.push(n)
      }
      report()
      return null
    }
    function show() {
      const s = sentences()[idx]
      clear()
      for (const e of s.spans) { e.classList.add('mo-tts-on'); lit.push(e) }
      reveal()
      return { text: s.text, section: s.section }
    }
    function reveal() {
      const s = sentences()[idx]
      if (!s || !following || document.hidden || !s.spans.length) return
      if (!s.spans[0].isConnected) return
      const c = container.getBoundingClientRect()
      const top = s.spans[0].getBoundingClientRect().top, bottom = s.spans.at(-1).getBoundingClientRect().bottom
      if (top < c.top + 24 || bottom > c.bottom - 24) {
        selfUntil = Date.now() + 1200
        container.scrollTop += top - c.top - c.height * 0.3
      }
    }
    // 用户自己滚动 / 翻页 / 跳转：不再跟随
    const detach = () => { if (!following) return; following = false; onDetach?.() }
    const user = () => { if (Date.now() > selfUntil) detach() }
    const onKey = e => { if (!e.target.closest?.('textarea, input, select, [contenteditable]') && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', ' ', 'Home', 'End'].includes(e.key)) user() }
    const onDown = e => { if (e.target === container) user() } // 滚动条
    container.addEventListener('wheel', user, { passive: true })
    container.addEventListener('touchmove', user, { passive: true })
    container.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    const onPage = () => user()
    eventBus.on('pagechanging', onPage)

    return {
      why: () => why,
      limited: () => limited,
      endWhy: () => endWhy,
      setFollow: b => { following = b },
      reveal: () => { following = true; if (pg && !sentences()[idx]?.spans[0]?.isConnected) gotoPage(pg.n); reveal() },
      clear: () => {
        dead = true
        clear()
        container.removeEventListener('wheel', user); container.removeEventListener('touchmove', user); container.removeEventListener('pointerdown', onDown)
        document.removeEventListener('keydown', onKey, true); eventBus.off('pagechanging', onPage)
      },
      async begin() {
        following = true
        why = T('这一页没有可朗读的文字')
        const sel = document.getSelection()
        const selOk = sel && !sel.isCollapsed && container.contains(sel.anchorNode) && sel.toString().trim()
        if (selOk) {
          const rg = sel.getRangeAt(0)
          const n = Number(rg.startContainer.parentElement?.closest('.page')?.dataset.pageNumber)
          if (n) {
            const p = await loadPage(n)
            const el = rg.startContainer.parentElement?.closest('span:not(.markedContent)')
            const mi = p.els ? p.map.find(m => p.els[m.i] === el) : null
            if (mi && p.sents.length) {
              const off = mi.start + (rg.startContainer.nodeType === 3 ? Math.min(rg.startOffset, mi.end - mi.start) : 0)
              const i = p.sents.findIndex(s => s.b > off)
              if (i >= 0) {
                pg = p; idx = i
                const s = p.sents[i]
                // 选在句子中间：这一句从选中处读起
                const rest = s.raw.slice(Math.max(0, off - s.a)).trim()
                if (rest && /[\p{L}\p{N}]/u.test(rest)) s.text = rest
                return show()
              }
            }
          }
        }
        // 没有选中：从现在屏幕最上面看到的那一页、那一句读起
        const c = container.getBoundingClientRect()
        let n = viewer.currentPageNumber
        for (let m = Math.max(1, n - 3); m <= Math.min(total, n + 3); m++) { const rc = pageRect(m); if (rc && rc.bottom > c.top + 1) { n = m; break } }
        const p = await findPage(n, 1)
        if (!p) { why = T('这本书没有可朗读的文字（扫描版请先等本机识别完成）'); return null }
        pg = p
        idx = 0
        if (p.n === n && p.sents[0].spans.length) {
          const i = p.sents.findIndex(s => s.spans.at(-1)?.getBoundingClientRect().bottom > c.top + 4)
          if (i >= 0) idx = i
        }
        return show()
      },
      async next(stopAfter = Infinity) {
        if (pg && idx + 1 < pg.sents.length) { idx++; return show() }
        limited = false; endWhy = ''
        if ((pg?.n ?? 0) >= stopAfter) { limited = true; return null }
        const p = await findPage((pg?.n ?? 0) + 1, 1, { go: true, max: stopAfter })
        if (!p) return null
        pg = p; idx = 0
        return show()
      },
      async prev() {
        if (pg && idx > 0) { idx--; return show() }
        endWhy = ''
        const p = await findPage((pg?.n ?? 2) - 1, -1, { go: true })
        if (!p) return null
        pg = p; idx = p.sents.length - 1
        return show()
      },
    }
  }

  const preset = v => v === 'page-width' || v === 'page-fit' || v === 'page-actual' ? v : ''
  const spreadName = () => Object.keys(SPREADS).find(k => SPREADS[k] === viewer.spreadMode) ?? 'single'

  return {
    // 阅读器「Aa」菜单里的显示选项
    displayGroups: () => [
      { key: 'flow', value: paged() ? 'page' : 'scroll', options: [['page', T('分页')], ['scroll', T('滚动')]], hidden: !touch },
      { key: 'spread', value: spreadName(), options: [['single', T('单页')], ['odd', T('双页')], ['even', T('双页（封面单独）')]] },
      { key: 'scale', value: preset(viewer.currentScaleValue), options: [['page-width', T('适合宽度')], ['page-fit', T('适合整页')], ['page-actual', T('实际大小')]] },
      { key: 'pdfDark', title: T('深色主题下的页面'), value: darkMode(), options: [['invert', T('反色（默认）')], ['none', T('原样（带图的书）')], ['dim', T('调暗')]] },
      { key: 'flip', title: T('翻页键'), value: flip, options: [['screen', T('按屏（默认）')], ['page', T('按页')]] },
    ],
    setDisplay: (key, value) => {
      touched = true
      if (key === 'pdfDark') { store(darkKey, value); applyDark() }
      else if (key === 'flip') { flip = value === 'page' ? 'page' : 'screen'; store(flipKey, flip) }
      else if (key === 'flow') {
        const { currentPageNumber: n } = viewer, offset = offsetIn(n)
        setFlow(value); store(flowKey, value)
        viewer.currentScaleValue = stored(scaleKeyNow()) ?? scaleDefault()
        viewer.currentPageNumber = n
        if (!paged()) scrollToOffset(n, offset)
        panAxes()
      }
      else if (key === 'scale') viewer.currentScaleValue = value
      else if (key === 'spread' && value in SPREADS) {
        const before = viewer.currentPageNumber
        const wasSingle = viewer.spreadMode === 0
        viewer.spreadMode = SPREADS[value]
        store(spreadKey, value)
        // 单页 ↔ 双页时，顺手把适合宽度 / 适合整页换成更合适的那个；用户选了实际大小就不动
        if (wasSingle && value !== 'single' && viewer.currentScaleValue === 'page-width') viewer.currentScaleValue = 'page-fit'
        else if (!wasSingle && value === 'single' && viewer.currentScaleValue === 'page-fit') viewer.currentScaleValue = 'page-width'
        viewer.currentPageNumber = before
      }
    },
    ttsSource,
    goTo: section => { touched = true; viewer.currentPageNumber = section },
    // 返回原处用：记下当前页和页内位置，之后原样回去
    getPosition: () => ({ section: viewer.currentPageNumber, offset: offsetIn(viewer.currentPageNumber) }),
    restore: ({ section, offset }) => {
      touched = true
      viewer.currentPageNumber = section
      if (offset > 0) scrollToOffset(section, offset)
    },
    total,
    refreshAnnotations: redrawAll,
    // 扫描页文字顺序编辑（web/ocr-order.js）：在页面上叠一层框；pdf.js 重画页面（缩放等）后要重新叠
    pageDiv: n => viewer.getPageView(n - 1)?.div ?? null,
    onPageRendered: f => { renderHooks.add(f); return () => renderHooks.delete(f) },
    currentPage: () => viewer.currentPageNumber,
    refreshOcr: () => {
      for (let i = 1; i <= total; i++) if (viewer.getPageView(i - 1)?.div?.querySelector('.textLayer')) { addOcrLayer(i); draw(i) }
    },
    zoom: delta => {
      if (delta === 0) viewer.currentScaleValue = scaleDefault()
      else viewer.currentScale = Math.max(0.3, Math.min(5, viewer.currentScale * (delta > 0 ? 1.1 : 1 / 1.1)))
    },
    // 手机版点两侧：按屏翻
    screen: dir => { touched = true; dir > 0 ? screenDown() : screenUp() },
    next: () => viewer.nextPage(),
    prev: () => viewer.previousPage(),
    clearSelection: () => document.getSelection()?.removeAllRanges(),
    // 跳到某页并选中一句原文（搜索结果、大纲依据、术语出处）
    locate: async (section, quote, nth) => {
      touched = true
      viewer.currentPageNumber = section
      if (!quote) return
      for (let i = 0; i < 30; i++) {
        const layer = viewer.getPageView(section - 1)?.div?.querySelector('.textLayer')
        const range = layer?.querySelector('span') && findQuote(layer, quote, nth)
        if (range) {
          const sel = document.getSelection()
          sel.removeAllRanges()
          sel.addRange(range)
          range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
          return
        }
        await new Promise(res => setTimeout(res, 100))
      }
    },
  }
}
