// EPUB：foliate-js 渲染。Claude 的批注只给「节号 + 逐字原文」，这里首次显示时解析成 CFI 并回存。
import '/vendor/foliate/view.js'
import { Overlayer } from '/vendor/foliate/overlayer.js'
import { findQuote, fillColor, lineColor } from './anchor.js'

const DRAW = { highlight: Overlayer.highlight, underline: Overlayer.underline, wavy: Overlayer.squiggly }

const bookCSS = ({ fontSize, gloss = false }) => {
  const dark = document.documentElement.dataset.mode === 'dark'
  return `
  @namespace epub "http://www.idpf.org/2007/ops";
  html { color-scheme: ${dark ? 'dark' : 'light'}; font-size: ${fontSize}% !important; }
  ${dark ? `html, body { background: transparent !important; color: #e3ddd2 !important; }
  a:link { color: #a5b8f0; }
  img { filter: brightness(.85); }` : ''}
  p, li, blockquote, dd { line-height: ${gloss ? 2.15 : 1.75}; text-align: justify; }
  pre, code { white-space: pre-wrap !important; font-size: .9em; }
  img, svg { max-width: 100%; height: auto; }
  aside[epub|type~="footnote"], aside[epub|type~="endnote"] { display: none; }
`
}

export async function createEpubViewer({ stage, url, initial, onRelocate, onSelect, onAnnotationClick, getAnnotations, saveCfi, onWordDblClick, onGlossClick, getGlosses = () => null }) {
  const view = document.createElement('foliate-view')
  view.className = 'epub-view'
  stage.append(view)
  await view.open(url)

  let fontSize = 100
  try { fontSize = Number(localStorage.getItem('moread.epubFont')) || 100 } catch {}
  let flow = 'paginated'
  try { flow = localStorage.getItem('moread.epubFlow') || 'paginated' } catch {}
  const r = view.renderer
  r.setAttribute('flow', flow)
  r.setAttribute('max-inline-size', '760px')
  let cols = '2'  // 'auto'：窗口够宽时双栏；'1' 始终单栏
  try { cols = localStorage.getItem('moread.epubCols') === '1' ? '1' : '2' } catch {}
  r.setAttribute('max-column-count', cols)
  r.setAttribute('gap', '6%')
  let glossOn = false // 词下注释：行距要拉开一点，注释才放得下
  const css = () => bookCSS({ fontSize, gloss: glossOn })
  r.setStyles?.(css())
  addEventListener('moread-theme', () => r.setStyles?.(css()))

  const byValue = new Map()
  const drawn = new Map() // section index -> Set(cfi)

  view.addEventListener('relocate', ({ detail: d }) => {
    const section = d.section?.current ?? 0
    onRelocate({
      section, fraction: d.fraction ?? 0, cfi: d.cfi, tocLabel: d.tocItem?.label?.trim(),
      label: `${Math.round((d.fraction ?? 0) * 100)}% · 位置 ${d.location?.current ?? '?'}/${d.location?.total ?? '?'}`,
    })
  })

  const toPage = (rect, doc) => {
    const frame = doc.defaultView?.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
    return { left: rect.left + frame.left, right: rect.right + frame.left, top: rect.top + frame.top, bottom: rect.bottom + frame.top, width: rect.width, height: rect.height }
  }

  view.addEventListener('load', ({ detail: { doc, index } }) => {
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
    doc.addEventListener('pointerup', () => setTimeout(() => onSelect(readSel()), 10))
    doc.addEventListener('dblclick', () => setTimeout(() => { const s = readSel(); if (s) onWordDblClick?.(s) }, 20))
    doc.addEventListener('keydown', onKey)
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
      Object.assign(t.style, { font: '10.5px system-ui, "Microsoft YaHei", sans-serif', fill: dark ? '#b9a8f2' : '#6b4fbb', stroke: dark ? '#1b1a18' : '#f7f4ec', strokeWidth: '2.5px', paintOrder: 'stroke', textAnchor: 'middle' })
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

  view.addEventListener('create-overlay', ({ detail: { index } }) => { drawSection(index); drawGlosses(index) })
  view.addEventListener('draw-annotation', ({ detail: { draw, annotation } }) => {
    const gl = glossBy.get(annotation.value)
    if (gl) return draw(drawGloss, { text: gl.gloss })
    const a = byValue.get(annotation.value)
    if (!a) return
    const style = DRAW[a.style] ?? Overlayer.highlight
    draw(style, a.style === 'highlight' ? { color: fillColor(a.color).replace(/,\s*[\d.]+\)$/, ', 1)') } : { color: lineColor(a.color), width: a.style === 'wavy' ? 1.5 : 2 })
  })
  view.addEventListener('show-annotation', ({ detail: { value, range } }) => {
    const gl = glossBy.get(value)
    if (gl) return onGlossClick?.(gl.word, toPage(range.getBoundingClientRect(), range.startContainer.ownerDocument), range.startContainer.parentElement?.closest('p, li, blockquote, div')?.textContent ?? '')
    const a = byValue.get(value)
    if (a) onAnnotationClick(a.id, toPage(range.getBoundingClientRect(), range.startContainer.ownerDocument))
  })

  function onKey(e) {
    if (e.target.closest?.('textarea, input')) return
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') view.goLeft()
    if (e.key === 'ArrowRight' || e.key === 'PageDown') view.goRight()
  }
  document.addEventListener('keydown', onKey)

  await view.init({ lastLocation: initial?.cfi ?? null, showTextStart: !initial })

  return {
    displayGroups: () => [
      { key: 'flow', value: flow, options: [['paginated', '翻页'], ['scrolled', '滚动']] },
      { key: 'cols', value: cols, options: [['1', '单栏'], ['2', '双栏（窗口够宽时）']], hidden: flow === 'scrolled' },
    ],
    setDisplay: (key, value) => {
      if (key === 'flow') {
        flow = value
        try { localStorage.setItem('moread.epubFlow', flow) } catch {}
        r.setAttribute('flow', flow)
      } else if (key === 'cols') {
        cols = value
        try { localStorage.setItem('moread.epubCols', cols) } catch {}
        r.setAttribute('max-column-count', cols)
      }
    },
    goTo: target => view.goTo(target),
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
    locate: async (section, quote) => {
      await view.goTo(section)
      if (!quote) return
      for (let i = 0; i < 20; i++) {
        const c = r.getContents().find(c => c.index === section)
        const range = c?.doc && findQuote(c.doc.body, quote)
        if (range) { await view.select(view.getCFI(section, range)); return }
        await new Promise(res => setTimeout(res, 100))
      }
    },
  }
}
