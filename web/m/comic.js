// 位置沿用转换后 EPUB 的零基节号。双页只是显示方式，切换时保留选中的原页。
import { createComicLayer } from './comic-layer.js'
import { configure, ZipReader, BlobReader, BlobWriter, TextWriter } from '/vendor/foliate/vendor/zip.js'
const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
export async function createComicViewer({ stage, url, initial, initialOcr, onRelocate, getAnnotations, onAnnotationClick, onSelect, onWordDblClick, onLanguage, onCreate, onTap, keysBlocked, touch, id, toast, action }) {
  configure({ useWebWorkers: false })
  const file = typeof url === 'string' ? await (await fetch(url)).blob() : url
  const reader = new ZipReader(new BlobReader(file))
  const entries = await reader.getEntries()
  const pages = entries.filter(e => /^OEBPS\/img\/p\d+\./.test(e.filename)).sort((a,b) => a.filename.localeCompare(b.filename, 'en', { numeric: true }))
  const total = pages.length
  if (!total) throw Error(T('压缩包内没有可读的漫画图片'))
  const sizes = entries.find(e => e.filename === 'OEBPS/sizes.json')
  const ratios = sizes ? JSON.parse(await sizes.getData(new TextWriter())) : []
  const key = 'comic.' + (touch ? 'mobile.' : 'desktop.') + id
  const opt = { pins:'dots', layout: touch ? 'scroll' : 'single', direction: 'ltr', cover: 'alone', margin: touch ? '0' : '8' }
  try { Object.assign(opt, JSON.parse(localStorage.getItem(key))) } catch {}
  let section = clamp(initial?.section || 0, 0, total - 1), zoom = 1
  const spread = () => opt.layout === 'double'
  const scrolling = () => opt.layout === 'scroll'
  const first = n => !spread() || !n ? n : n - (n - Number(opt.cover === 'alone')) % 2
  const count = n => spread() && (n || opt.cover !== 'alone') && n < total - 1 ? 2 : 1
  const direction = () => opt.direction === 'rtl' ? -1 : 1
  const position = () => {
    const start = first(section)
    return { section, spreadStart: count(start) === 2 ? start : null, fraction: total === 1 ? 1 : section / (total - 1), secEnd: true,
      label: (count(start) === 2 ? (start + 1) + '–' + (start + 2) : String(section + 1)) + ' / ' + total }
  }
  const frame = document.createElement('div')
  stage.append(frame)
  const notes = document.createElement('div')
  notes.className = 'comic-notes'
  notes.style.cssText = 'position:absolute;right:16px;bottom:calc(32px + env(safe-area-inset-bottom));display:flex;gap:6px;max-width:85%;overflow-x:auto'
  stage.after(notes)
  function refreshAnnotations() {
    layer.refresh()
    const start = first(section)
    notes.replaceChildren()
    if (opt.pins === 'hide') return
    for (const a of getAnnotations()) {
      if (a.pin || a.section < start || a.section >= start + count(start)) continue
      const btn = document.createElement('button')
      btn.className = 'btn'
      btn.style.cssText = 'background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:7px 12px;white-space:nowrap'
      btn.textContent = T('第{n}页', { n: a.section + 1 }) + ' · ' + T('批注')
      btn.title = a.note
      btn.onclick = e => { e.stopPropagation(); onAnnotationClick(a.id, btn.getBoundingClientRect()) }
      notes.append(btn)
    }
  }
  const active = new Set()
  const layer = createComicLayer({ stage, id, opt, touch, total, initialOcr, getAnnotations, onAnnotationClick, onSelect, onWordDblClick, onLanguage, onCreate, toast, action,
    images: () => active,
    current: () => { const a = first(section); return count(a) === 2 ? [a,a+1] : [a] },
  })
  const report = () => { refreshAnnotations(); layer.relocate(); onRelocate(position()) }
  stage.style.cssText = 'overflow:auto;overscroll-behavior:contain;user-select:none;overflow-anchor:none'
  if (touch) {
    document.querySelector('meta[name=viewport]').content = 'width=device-width,initial-scale=1,maximum-scale=5,viewport-fit=cover'
    stage.addEventListener('click', e => { if ((visualViewport?.scale ?? 1) <= 1) onTap({ x: e.clientX }) })
  }
  function release(img) {
    active.delete(img)
    if (img.src) URL.revokeObjectURL(img.src)
    img.removeAttribute('src')
    img._job = null
  }
  async function load(img) {
    if (active.has(img)) return
    active.add(img)
    const job = img._job = {}
    try {
      const page = pages[Number(img.dataset.page)]
      const blob = await page.getData(new BlobWriter('image/' + page.filename.split('.').pop().replace('jpg','jpeg')))
      if (img._job !== job) return
      img.src = URL.createObjectURL(blob)
      await img.decode()
      layer.refresh()
      if (img._job === job && !ratios[img.dataset.page] && scrolling()) img.style.aspectRatio = img.naturalWidth + '/' + img.naturalHeight
    } catch { if (img._job === job) toast(T('漫画文件损坏或格式不支持，请检查压缩包和图片')) }
  }
  const observer = new IntersectionObserver(list => {
    for (const { target, isIntersecting } of list) if (target.isConnected) isIntersecting ? load(target) : release(target)
  }, { root: stage, rootMargin: '80% 0px' })
  const anchor = () => { stage.scrollTop = frame.children[section].offsetTop }
  function render() {
    observer.disconnect()
    for (const img of active) release(img)
    frame.replaceChildren()
    const long = scrolling(), start = long ? 0 : first(section), len = long ? total : count(start)
    frame.style.cssText = 'box-sizing:border-box;margin:auto;width:' + zoom * 100 + '%;padding:' + Number(opt.margin) + 'px;' +
      (long ? 'display:block' : 'display:flex;height:' + zoom * 100 + '%;flex-direction:' + (direction() > 0 ? 'row' : 'row-reverse'))
    for (let i = start; i < start + len; ++i) {
      const img = new Image()
      img.draggable = false
      img.dataset.page = i
      img.alt = T('第{n}页', { n: i + 1 })
      img.style.cssText = long ? 'display:block;width:100%;aspect-ratio:' + (ratios[i] || 0.7) + ';object-fit:contain'
        : 'width:' + 100 / len + '%;height:100%;object-fit:contain;object-position:' + (len === 1 ? 'center' : ((i === start) === (direction() > 0) ? 'right' : 'left'))
      frame.append(img)
      if (long) observer.observe(img)
      else load(img)
    }
    if (long) anchor()
    else { stage.scrollTop = 0; stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2 }
  }
  let raf
  stage.addEventListener('scroll', () => {
    if (!scrolling() || raf) return
    raf = requestAnimationFrame(() => {
      raf = null
      if (!scrolling()) return
      const y = stage.scrollTop + Math.min(90, stage.clientHeight * .2)
      let n = section
      while (n && frame.children[n].offsetTop > y) --n
      while (n < total - 1 && frame.children[n + 1].offsetTop <= y) ++n
      if (stage.scrollHeight - stage.clientHeight - stage.scrollTop < 1 && stage.scrollTop > 0) n = total - 1
      if (n !== section) { section = n; report() }
    })
  })
  let width = stage.clientWidth
  new ResizeObserver(() => {
    if (width === stage.clientWidth) return
    width = stage.clientWidth
    if (scrolling()) anchor()
  }).observe(stage)
  const goTo = n => {
    if (!Number.isInteger(n)) return
    section = clamp(n, 0, total - 1)
    if (scrolling()) anchor()
    else render()
    report()
  }
  const turn = d => {
    const a = first(section), dest = d > 0 ? a + count(a) : first(Math.max(0, a - 1))
    if (dest < total && dest !== a) goTo(dest)
    else if (dest === total && section < total - 1) goTo(total - 1)
  }
  if (!touch) {
    document.addEventListener('keydown', e => {
      if (keysBlocked() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('textarea,input,select,[contenteditable],dialog') || document.querySelector('dialog[open],.help-box:not([hidden])')) return
      const d = { ArrowRight: direction(), ArrowLeft: -direction(), PageDown: 1, PageUp: -1, ArrowDown: 1, ArrowUp: -1, ' ': e.shiftKey ? -1 : 1 }[e.key]
      if (!d || (e.key === ' ' && e.target.closest('button'))) return
      e.preventDefault()
      turn(d)
    })
    let last = 0
    stage.addEventListener('wheel', e => {
      if (scrolling() || zoom > 1 || e.ctrlKey || Math.abs(e.deltaY) < 6) return
      e.preventDefault()
      if (Date.now() - last > 300) { last = Date.now(); turn(Math.sign(e.deltaY)) }
    }, { passive: false })
  }
  render()
  report()
  const group = (key, title, options, hidden = false) => ({ key, title, options, hidden, inline: true, value: opt[key] })
  return {
    total, goTo, goToToc: goTo, locate: goTo, getPosition: position, restore: p => goTo(p.section),
    goToFraction: f => goTo(Math.round(f * (total - 1))), prev: () => turn(-direction()), next: () => turn(direction()),
    clearSelection() { getSelection()?.removeAllRanges() }, refreshAnnotations,
    goToAnn(a) {
      goTo(a.section)
      if (a.pin && scrolling()) {
        const img = frame.children[a.section]
        stage.scrollTop = img.offsetTop + a.pin.y*img.clientHeight - stage.clientHeight/2
      }
    },
    zoom(d) { zoom = d ? clamp(zoom + d * .25, .5, 4) : 1; render() },
    displayGroups: () => [
      group('pins', T('画面批注'), [['dots',T('圆点')], ['all',T('全部展开')], ['hide',T('隐藏')], ['add',T('写批注')]]),
      { ...group('ocr', T('本机 OCR'), [['off',T('关')],['demand',T('按需识别')],['all',T('全书识别')]]), value:layer.mode() },
      group('layout', T('漫画排版'), [['single', T('单页')], ...(!touch ? [['double', T('双页')]] : []), ['scroll', T('连续滚动')]]),
      group('direction', T('翻页方向'), [['ltr', T('从左到右')], ['rtl', T('从右到左')]]),
      group('cover', T('封面'), [['alone', T('封面独页')], ['pair', T('与下页并排')]], !spread()),
      group('margin', T('页边距'), [['0', T('无')], ['8', T('窄')], ['24', T('宽')]]),
    ],
    setDisplay(k, v) {
      if (k === 'ocr') return layer.recognize(v)
      if (k === 'pins' && v === 'add') {
        if (opt.pins === 'hide') opt.pins = 'dots'
        layer.add()
        return
      }
      opt[k] = v
      try { localStorage.setItem(key, JSON.stringify(opt)) } catch {}
      if (k === 'pins') return refreshAnnotations()
      zoom = 1; render(); report()
    },
    visible: () => [...frame.children].filter(im => !scrolling() || +im.dataset.page === section),
  }
}
