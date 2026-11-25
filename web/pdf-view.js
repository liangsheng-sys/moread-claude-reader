// PDF：pdf.js 官方 PDFViewer（连续滚动 + 文字层），划线画在 canvas 与文字层之间。
import { findQuote, mergeRects, fillColor, lineColor } from './anchor.js'

const wave = color => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='8' height='4'><path d='M0 3 Q2 0 4 3 T8 3' fill='none' stroke='${color}' stroke-width='1.4'/></svg>`)}") repeat-x left bottom`

export async function createPdfViewer({ stage, url, initial, onRelocate, onSelect, onAnnotationClick, getAnnotations, getOcrPage = () => null, onWordDblClick }) {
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
  const linkService = new PDFLinkService({ eventBus })
  const viewer = new PDFViewer({ container, eventBus, linkService, textLayerMode: 1, removePageBorders: false })
  linkService.setViewer(viewer)

  const pdf = await pdfjsLib.getDocument({
    url, cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
  }).promise
  viewer.setDocument(pdf)
  linkService.setDocument(pdf)
  const total = pdf.numPages

  const scaleKey = 'moread.pdfScale'
  const spreadKey = 'moread.pdfSpread'
  const SPREADS = { single: 0, odd: 1, even: 2 } // pdf.js SpreadMode：NONE / ODD（1-2 页并排）/ EVEN（封面单独，2-3 并排）
  const store = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
  const stored = k => { try { return localStorage.getItem(k) } catch { return null } }
  eventBus.on('pagesinit', () => {
    const spread = stored(spreadKey) in SPREADS ? stored(spreadKey) : 'single'
    viewer.spreadMode = SPREADS[spread]
    // 双页默认「适合页面」：两页并排后「适合宽度」会让一屏只看到页面上半截
    viewer.currentScaleValue = stored(scaleKey) ?? (spread === 'single' ? 'page-width' : 'page-fit')
    if (initial?.section) viewer.currentPageNumber = Math.min(initial.section, total)
    report(viewer.currentPageNumber)
  })
  eventBus.on('scalechanging', ({ scale, presetValue }) => {
    store(scaleKey, presetValue ?? String(scale))
  })
  const report = n => onRelocate({ section: n, fraction: total > 1 ? (n - 1) / (total - 1) : 1, label: `第 ${n} / ${total} 页` })
  eventBus.on('pagechanging', ({ pageNumber }) => report(pageNumber))
  eventBus.on('textlayerrendered', ({ pageNumber }) => { addOcrLayer(pageNumber); draw(pageNumber) })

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
    for (const { t, b: [x0, y0, x1, y1] } of lines) {
      const span = document.createElement('span')
      span.className = 'mo-ocr'
      span.textContent = t
      Object.assign(span.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, fontSize: `${(y1 - y0) * H * 0.92}px` })
      const br = document.createElement('br')
      br.className = 'mo-ocr-br'
      textLayer.append(span, br)
      spans.push([span, (x1 - x0) * W])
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
  container.addEventListener('click', e => {
    if (!document.getSelection()?.isCollapsed) return
    const page = e.target.closest?.('.page')
    for (const el of page?.querySelectorAll('.mo-hl') ?? []) {
      const r = el.getBoundingClientRect()
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2) {
        return onAnnotationClick(el.dataset.id, r)
      }
    }
  })

  document.addEventListener('keydown', e => {
    if (e.target.closest?.('textarea, input')) return
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { viewer.nextPage(); e.preventDefault() }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { viewer.previousPage(); e.preventDefault() }
  })

  const preset = v => v === 'page-width' || v === 'page-fit' || v === 'page-actual' ? v : ''
  const spreadName = () => Object.keys(SPREADS).find(k => SPREADS[k] === viewer.spreadMode) ?? 'single'

  return {
    // 阅读器「Aa」菜单里的显示选项
    displayGroups: () => [
      { key: 'spread', value: spreadName(), options: [['single', '单页'], ['odd', '双页'], ['even', '双页（封面单独）']] },
      { key: 'scale', value: preset(viewer.currentScaleValue), options: [['page-width', '适合宽度'], ['page-fit', '适合整页'], ['page-actual', '实际大小']] },
    ],
    setDisplay: (key, value) => {
      if (key === 'scale') viewer.currentScaleValue = value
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
    goTo: section => { viewer.currentPageNumber = section },
    refreshAnnotations: redrawAll,
    refreshOcr: () => {
      for (let i = 1; i <= total; i++) if (viewer.getPageView(i - 1)?.div?.querySelector('.textLayer')) { addOcrLayer(i); draw(i) }
    },
    zoom: delta => {
      if (delta === 0) viewer.currentScaleValue = viewer.spreadMode ? 'page-fit' : 'page-width'
      else viewer.currentScale = Math.max(0.3, Math.min(5, viewer.currentScale * (delta > 0 ? 1.1 : 1 / 1.1)))
    },
    next: () => viewer.nextPage(),
    prev: () => viewer.previousPage(),
    clearSelection: () => document.getSelection()?.removeAllRanges(),
    // 跳到某页并选中一句原文（搜索结果、大纲依据、术语出处）
    locate: async (section, quote) => {
      viewer.currentPageNumber = section
      if (!quote) return
      for (let i = 0; i < 30; i++) {
        const layer = viewer.getPageView(section - 1)?.div?.querySelector('.textLayer')
        const range = layer?.querySelector('span') && findQuote(layer, quote)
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
