// 位置沿用转换后 EPUB 的零基节号。双页只是显示方式，切换时保留选中的原页。
import { createComicLayer, pinColor } from './comic-layer.js'
import { comicEntries } from './comic-source.js'
import { configure, BlobWriter, TextWriter } from '/vendor/foliate/vendor/zip.js'
const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
export async function createComicViewer({ stage, url, download, initial, initialOcr, onZoom, onPageNotes, isNewAnnotation, onOffset, onRelocate, getAnnotations, onAnnotationClick, onSelect, onWordDblClick, onLanguage, onCreate, onTap, keysBlocked, touch, id, toast, action }) {
  configure({ useWebWorkers: false })
  const entries = await comicEntries(url, download)
  const pages = entries.filter(e => /^OEBPS\/img\/p\d+\./.test(e.filename)).sort((a,b) => a.filename.localeCompare(b.filename, 'en', { numeric: true }))
  const total = pages.length
  if (!total) throw Error(T('压缩包内没有可读的漫画图片'))
  const sizes = entries.find(e => e.filename === 'OEBPS/sizes.json')
  const ratios = sizes ? JSON.parse(await sizes.getData(new TextWriter())) : []
  const key = 'comic.' + (touch ? 'mobile.' : 'desktop.') + id
  const opt = { scale:'page', pins:'dots', layout: touch ? 'scroll' : 'single', direction: 'ltr', cover: 'alone', margin: touch ? '0' : '8' }
  try { Object.assign(opt, JSON.parse(localStorage.getItem(key))) } catch {}
  let section = clamp(initial?.section || 0, 0, total - 1), zoom = 1
  const spread = () => opt.layout === 'double'
  const scrolling = () => opt.layout === 'scroll'
  // 单张横图已经是一幅跨页。书脊从下一张竖图重新配对，前翻、后翻及直接跳转共用同一张表。
  let starts = []
  function pairPages() {
    starts = []
    for (let n = 0; n < total;) {
      const alone = (!n && opt.cover === 'alone') || ratios[n] > 1 || ratios[n+1] > 1
      starts[n] = n
      if (!alone && n+1 < total) { starts[n+1] = n; n += 2 }
      else n++
    }
  }
  pairPages()
  const first = n => spread() ? starts[n] : n
  const count = n => spread() && starts[n+1] === n ? 2 : 1
  let offset = initial?.offset ?? 0
  const direction = () => opt.direction === 'rtl' ? -1 : 1
  const position = () => {
    const start = first(section)
    return { section, offset, spreadStart: count(start) === 2 ? start : null, fraction: total === 1 ? 1 : section / (total - 1), secEnd: true,
      label: (count(start) === 2 ? (start + 1) + '–' + (start + 2) : String(section + 1)) + ' / ' + total }
  }
  const frame = document.createElement('div')
  stage.append(frame)
  const notes = document.createElement('div')
  notes.className = 'comic-notes'
  notes.style.cssText = 'position:absolute;right:16px;bottom:calc(32px + env(safe-area-inset-bottom));display:flex;gap:6px;max-width:85%;overflow-x:auto'
  stage.after(notes)
  let flashTimer, positionTarget
  const target=document.createElement('div')
  target.className='comic-target'
  target.hidden=true
  stage.after(target)
  let savedPins = opt.pins
  let lastPins = opt.pins==='hide' ? 'dots' : opt.pins
  const onPage = a => a.section >= first(section) && a.section < first(section)+count(first(section))
  // 每页单独编号，按批注保存顺序排列。拖动、切换左右翻页都不改号。
  const numbers = new Map()
  let indexed, indexedLength
  function renumber() {
    numbers.clear()
    const last=new Map()
    indexed=getAnnotations()
    indexedLength=indexed.length
    for (const a of indexed) if (a.pin) {
      const n=(last.get(a.section) ?? 0)+1
      last.set(a.section,n)
      numbers.set(a.id,n)
    }
  }
  const numberOf = a => {
    if (indexed!==getAnnotations() || indexedLength!==indexed.length || !numbers.has(a.id)) renumber()
    return numbers.get(a.id)
  }
  function hasQuote(a) {
    const text=a.quote?.replace(/\s/g,'')
    const n=a.section+1
    return text && text!=='第'+n+'页' && text!==T('第{n}页',{n}).replace(/\s/g,'') // i18n-ignore 兼容已存的中文页码
  }
  function badge(a) {
    return a.pin ? `<span class="comic-no" style="--dot:${pinColor(a)}">${numberOf(a)}</span>` : ''
  }
  function refreshAnnotations() {
    stage.classList.toggle('pins-hidden',opt.pins==='hide')
    for (const button of document.querySelectorAll('[data-toggle-pins]')) {
      button.textContent=opt.pins==='hide'?T('显示批注'):T('隐藏批注')
    }
    renumber()
    layer.refresh()
    notes.replaceChildren()
    if (opt.pins === 'hide') return
    const list = getAnnotations().filter(a=>!a.pin && onPage(a))
    if (!list.length) return
    const a=list[0]
    const btn = document.createElement('button')
    btn.className = 'btn'
    btn.style.cssText = 'background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:6px 12px;white-space:nowrap;box-shadow:0 2px 8px #1112'
    btn.textContent = list.length===1 ? T('第{n}页', { n:a.section+1 })+' · '+T('批注') : T('整页批注')+' · '+list.length
    btn.title = list.map(a=>a.note || a.quote).join('\n')
    btn.onclick = e => {
      e.stopPropagation()
      if (list.length===1) onAnnotationClick(a.id, btn.getBoundingClientRect())
      else onPageNotes()
    }
    notes.append(btn)
  }
  // 当前页已经解码的像素只在本机截取，用来对照这次讨论的落点，不上传附件。
  function preview(a, container) {
    if (!a.pin) return
    const im = frame.querySelector('img[data-page="'+a.section+'"]')
    if (!im) return
    const canvas = document.createElement('canvas')
    canvas.className='comic-snippet'
    canvas.width=640; canvas.height=230
    canvas.setAttribute('aria-label',T('画面批注'))
    container.append(canvas)
    const paint = () => {
      if (!canvas.isConnected || !im.naturalWidth) return
      const w=im.naturalWidth, h=im.naturalHeight
      const sw=Math.min(w*.62,h*canvas.width/canvas.height), sh=sw*canvas.height/canvas.width
      const x=a.pin.x*w,y=a.pin.y*h
      const sx=clamp(x-sw/2,0,w-sw), sy=clamp(y-sh/2,0,h-sh)
      const ctx=canvas.getContext('2d')
      ctx.drawImage(im,sx,sy,sw,sh,0,0,canvas.width,canvas.height)
      ctx.beginPath();ctx.arc((x-sx)/sw*canvas.width,(y-sy)/sh*canvas.height,20,0,2*Math.PI)
      ctx.strokeStyle='white';ctx.lineWidth=9;ctx.stroke()
      ctx.strokeStyle=pinColor(a);ctx.lineWidth=5;ctx.stroke()
    }
    if (im.naturalWidth) paint()
    else im.addEventListener('load',paint,{once:true})
  }
  const active = new Set()
  const layer = createComicLayer({ stage, id, opt, touch, total, initialOcr, getAnnotations, onAnnotationClick, onSelect, onWordDblClick, onLanguage, onCreate, toast, action,
    numberOf, isNewAnnotation, images: () => active,
    current: () => { const a = first(section); return count(a) === 2 ? [a,a+1] : [a] },
  })
  const report = () => { refreshAnnotations(); layer.relocate(); onRelocate(position()) }
  stage.style.cssText = 'overflow:auto;overscroll-behavior:contain;user-select:none;overflow-anchor:none'
  stage.classList.add('comic-stage')
  const paged = new Map()
  function image(n) {
    const img = new Image()
    img.draggable = false
    img.dataset.page = n
    img.alt = T('第{n}页', { n:n+1 })
    img.style.cssText = 'display:block;min-width:0;object-fit:contain'
    return img
  }
  function release(img) {
    active.delete(img)
    if (img.src) URL.revokeObjectURL(img.src)
    img.removeAttribute('src')
    img._job?.abort()
    img._job = null
  }
  async function load(img) {
    if (active.has(img)) return
    active.add(img)
    const job = img._job = new AbortController()
    const n = +img.dataset.page
    try {
      const page = pages[n]
      const type = 'image/' + page.filename.split('.').pop().replace('jpg','jpeg')
      const blob = await page.getData(new BlobWriter(type), { signal: job.signal })
      if (img._job !== job) return
      img.src = URL.createObjectURL(blob)
      await img.decode()
      if (img._job !== job) return
      if (!ratios[n]) {
        ratios[n] = img.naturalWidth / img.naturalHeight
        if (scrolling()) img.style.aspectRatio = ratios[n]
        else if (img.isConnected) sizeFrame()
      }
      if (img.isConnected) layer.refresh()
    } catch {
      if (img._job !== job) return
      release(img)
      if (img.isConnected) action(T('图片载入失败'), T('重试'), () => {
        if (img.isConnected) load(img)
      })
    }
  }
  const observer = new IntersectionObserver(list => {
    for (const { target, isIntersecting } of list) {
      if (target.isConnected && scrolling()) isIntersecting ? load(target) : release(target)
    }
  }, { root: stage, rootMargin: '80% 0px' })

  // 翻页只换书页，保留前后各一组解码好的图片。快速连翻时取消已离开窗口的任务。
  function prepare(n) {
    if (!paged.has(n)) paged.set(n, image(n))
    const img = paged.get(n)
    load(img)
    return img
  }
  let preload
  function showPages() {
    clearTimeout(preload)
    const start = first(section), end = start + count(start)
    const prev = first(Math.max(0, start-1)), next = end < total ? end + count(end) : end
    for (const [n,img] of paged) if (scrolling() || n < prev || n >= next) {
      release(img)
      paged.delete(n)
    }
    if (scrolling()) {
      if (frame.className === 'strip') return
      frame.className = 'strip'
      const strip = pages.map((_,n) => {
        const img = image(n)
        img.style.width = '100%'
        img.style.aspectRatio = ratios[n] || .7
        observer.observe(img)
        return img
      })
      frame.replaceChildren(...strip)
    } else {
      if (frame.className === 'strip') {
        observer.disconnect()
        for (const img of active) release(img)
        frame.className = ''
      }
      const pair = [prepare(start)]
      if (end === start+2) pair.push(prepare(start+1))
      frame.replaceChildren(...pair)
      preload = setTimeout(() => {
        for (let n=end; n<next; ++n) prepare(n)
        for (let n=prev; n<start; ++n) prepare(n)
      }, 120)
    }
  }

  const here = () => frame.children[scrolling() ? section : section-first(section)]
  const maxY = () => stage.scrollHeight - stage.clientHeight
  const maxX = () => stage.scrollWidth - stage.clientWidth
  const margin = () => Number(opt.margin)
  // 双页共用高度，按每张的实际宽高比靠书脊拼合。缩放的是画面本身，不放大两侧空白。
  function sizeFrame() {
    target.hidden=true
    layer.clearPlanes()
    const m = margin()
    frame.style.cssText = 'margin:auto;box-sizing:border-box;padding:' + m + 'px'
    if (scrolling()) {
      frame.style.width = zoom * 100 + '%'
    } else {
      const imgs = [...frame.children]
      const ratio = im => ratios[im.dataset.page] || .7
      const sum = imgs.reduce((a,im) => a + ratio(im), 0)
      const h = Math.max(1, Math.min((stage.offsetWidth-2*m)/sum, stage.offsetHeight-2*m))
      Object.assign(frame.style, {
        display:'flex', alignItems:'center', minHeight:'100%',
        flexDirection:direction() > 0 ? 'row' : 'row-reverse',
        width:opt.scale === 'width' ? zoom*100+'%' : h*sum*zoom+2*m+'px',
      })
      for (const img of imgs) {
        img.style.width = ratio(img)/sum*100+'%'
        img.style.aspectRatio = ratio(img)
      }
    }
    stage.style.cursor = !touch && (maxX()>1 || (!scrolling() && maxY()>1)) ? 'grab' : ''
    stage.style.touchAction = touch && maxX() <= 1 ? 'pan-y pinch-zoom' : 'auto'
    layer.refresh()
  }
  function anchor() {
    stage.scrollLeft = maxX() / 2
    stage.scrollTop = here().offsetTop - margin() + offset * here().offsetHeight
  }
  function render() {
    showPages()
    sizeFrame()
    anchor()
  }
  // 仅在跨页时触发 relocate。页内移动和重新排版不会重置阅读计时。
  function track() {
    let n = section
    if (scrolling()) {
      const y = stage.scrollTop + Math.min(90, stage.clientHeight * .2)
      while (n && frame.children[n].offsetTop > y) --n
      while (n < total-1 && frame.children[n+1].offsetTop <= y) ++n
      if (maxY() - stage.scrollTop < 1 && stage.scrollTop > 0) n = total-1
    }
    const changed = n !== section
    section = n
    const img = here()
    offset = clamp((stage.scrollTop - img.offsetTop + margin()) / (img.offsetHeight || 1), 0, 1)
    if (changed) report()
    else onOffset(section, offset)
  }
  let raf
  stage.addEventListener('scroll', () => {
    if (!target.hidden) positionTarget()
    if (raf) return
    raf = requestAnimationFrame(() => { raf = null; track() })
  }, { passive:true })
  let width = stage.offsetWidth, height = stage.offsetHeight
  new ResizeObserver(() => {
    if (width === stage.offsetWidth && height === stage.offsetHeight) return
    width = stage.offsetWidth
    height = stage.offsetHeight
    sizeFrame()
    anchor()
  }).observe(stage)
  const goTo = (n, at = 0) => {
    if (!Number.isInteger(n)) return
    target.hidden=true
    section = clamp(n, 0, total-1)
    offset = Number.isFinite(at) ? clamp(at,0,1) : 0
    if (scrolling()) anchor()
    else {
      render()
      if (at === 1) offset = maxY()/Math.max(1,here().offsetHeight)
    }
    report()
  }
  const turn = (d, fromBottom = false) => {
    const a = first(section), dest = d > 0 ? a + count(a) : first(Math.max(0, a-1))
    if (dest < total && dest !== a) goTo(dest, fromBottom ? 1 : 0)
    else if (dest === total && section < total-1) goTo(total-1)
  }
  function screen(d) {
    if (d > 0 ? stage.scrollTop < maxY()-1 : stage.scrollTop > 1) {
      stage.scrollTop += d * Math.round(stage.clientHeight * .88)
    } else if (!scrolling()) turn(d, d < 0)
  }
  // 放大时让光标下的格子留在原处。使用工具栏则以视口中心为基准。
  function magnify(value, x=stage.clientWidth/2, y=stage.clientHeight/2) {
    const img = here()
    const fx = (stage.scrollLeft+x-frame.offsetLeft)/frame.offsetWidth
    const fy = (stage.scrollTop+y-img.offsetTop)/img.offsetHeight
    zoom = clamp(value,.5,4)
    onZoom?.(zoom)
    sizeFrame()
    stage.scrollLeft = frame.offsetLeft + fx*frame.offsetWidth - x
    stage.scrollTop = img.offsetTop + fy*img.offsetHeight - y
    track()
  }
  if (touch) {
    document.querySelector('meta[name=viewport]').content = 'width=device-width,initial-scale=1,maximum-scale=5,viewport-fit=cover'
    let start, swiped = false
    const enlarged = () => zoom > 1 || maxX() > 1 || (window.visualViewport?.scale ?? 1) > 1.01
    stage.addEventListener('pointerdown', e => {
      swiped = false
      start = e.isPrimary && !layer.adding() && !enlarged() && !keysBlocked() && !e.target.closest('.comic-text') ? { x:e.clientX, y:e.clientY } : null
    })
    stage.addEventListener('pointercancel', () => { start=null })
    stage.addEventListener('pointerup', e => {
      if (!start || enlarged()) return
      const dx = e.clientX - start.x, dy = e.clientY - start.y
      start = null
      if (Math.abs(dx) < Math.max(45, Math.abs(dy)*1.6)) return
      swiped = true
      turn(-Math.sign(dx) * direction())
    })
    stage.addEventListener('click', e => {
      if (!swiped && (window.visualViewport?.scale ?? 1) <= 1) onTap({ x:e.clientX })
    })
  } else {
    let drag
    stage.addEventListener('pointerdown', e => {
      if (e.button || !e.isPrimary || layer.adding() || !stage.style.cursor || e.target.closest('.comic-text') || e.target === stage) return
      drag = { x:e.clientX, y:e.clientY, left:stage.scrollLeft, top:stage.scrollTop }
      stage.setPointerCapture(e.pointerId)
      stage.style.cursor = 'grabbing'
    })
    stage.addEventListener('pointermove', e => {
      if (!drag || !stage.hasPointerCapture(e.pointerId)) return
      stage.scrollLeft = drag.left + drag.x - e.clientX
      stage.scrollTop = drag.top + drag.y - e.clientY
    })
    stage.addEventListener('lostpointercapture', () => {
      if (drag) { drag=null; stage.style.cursor='grab' }
    })
    stage.addEventListener('dblclick', e => {
      if (e.button || keysBlocked() || e.target.closest('.comic-text') || layer.adding()) return
      const r = stage.getBoundingClientRect()
      magnify(zoom === 1 ? 2 : 1, e.clientX-r.left, e.clientY-r.top)
    })
    document.addEventListener('keydown', e => {
      if (keysBlocked() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('textarea,input,select,[contenteditable],dialog') || document.querySelector('dialog[open],.help-box:not([hidden])')) return
      if (e.key === ' ' && e.target.closest('button')) return
      const d = { ArrowRight:direction(), ArrowLeft:-direction(), PageDown:1, PageUp:-1, ArrowDown:1, ArrowUp:-1, ' ':e.shiftKey ? -1 : 1 }[e.key]
      if (!d) return
      e.preventDefault()
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') turn(d)
      else screen(d)
    })
    let last = 0
    stage.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const r = stage.getBoundingClientRect()
        magnify(zoom * Math.exp(-clamp(e.deltaY,-120,120)*.0025), e.clientX-r.left, e.clientY-r.top)
        return
      }
      if (scrolling() || Math.abs(e.deltaY) < 6 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const d = Math.sign(e.deltaY), now = Date.now()
      if (d > 0 ? stage.scrollTop < maxY()-1 : stage.scrollTop > 1) { last=now; return }
      e.preventDefault()
      if (now-last > 300) turn(d, d < 0)
      last = now
    }, { passive:false })
  }
  render()
  report()
  // 目录只用页码和本地标记，打开侧栏不下载其余图片，也不会提前露出后文。
  function pageIndex(bookmarks) {
    const marked = new Set(bookmarks.map(b=>b.section))
    const noted = new Set(getAnnotations().map(a=>a.section))
    const buttons = pages.map((_,n)=>{
      const label = [T('第{n}页',{n:n+1}), marked.has(n) && T('书签'), noted.has(n) && T('批注')].filter(Boolean).join(' · ')
      const cls = [marked.has(n) && 'marked', noted.has(n) && 'noted'].filter(Boolean).join(' ')
      return `<button data-section="${n}" class="${cls}" title="${label}" aria-label="${label}">${n+1}</button>`
    })
    return `<div class="comic-index" dir="${direction()>0 ? 'ltr':'rtl'}">${buttons.join('')}</div>`
  }
  function highlightIndex(container) {
    const grid = container.querySelector('.comic-index')
    if (!grid) return
    grid.dir = direction()>0 ? 'ltr':'rtl'
    for (const b of grid.querySelectorAll('.current,.paired')) {
      b.classList.remove('current','paired')
      b.removeAttribute('aria-current')
    }
    const current = grid.children[section]
    current.classList.add('current')
    current.setAttribute('aria-current','page')
    const start = first(section)
    if (count(start) === 2) grid.children[section === start ? start+1 : start].classList.add('paired')
    current.scrollIntoView({block:'nearest'})
  }
  function flash(img,pin) {
    positionTarget=()=>placeTarget(img,pin)
    positionTarget()
    target.hidden=false
    clearTimeout(flashTimer)
    flashTimer=setTimeout(()=>{ target.hidden=true; positionTarget=null },1700)
  }
  function placeTarget(img,pin) {
    // 显示在浮层上，不会撑大书页或影响选字。
    const r=img.getBoundingClientRect(), v=stage.getBoundingClientRect()
    target.style.left=r.left-v.left+pin.x*r.width+'px'
    target.style.top=r.top-v.top+pin.y*r.height+'px'
  }
  const group = (key, title, options, hidden = false) => ({ key, title, options, hidden, inline: true, value: opt[key] })
  return {
    togglePins(){
      if (layer.adding()) layer.add()
      if (opt.pins==='hide') opt.pins=lastPins
      else { lastPins=opt.pins; opt.pins='hide' }
      refreshAnnotations()
    },
    pinsHidden:()=>opt.pins==='hide',
    onPage, badge, hasQuote, preview, thread:layer.thread, highlight:layer.highlight,
    total, pageIndex, highlightIndex, screen: d => screen(d * direction()), goTo, goToToc: goTo, locate: goTo, getPosition: position, restore: p => goTo(p.section, p.offset),
    goToFraction: f => goTo(Math.round(f * (total - 1))), prev: () => turn(-direction()), next: () => turn(direction()),
    clearSelection() { getSelection()?.removeAllRanges() }, refreshAnnotations,
    goToAnn(a) {
      goTo(a.section)
      if (a.pin) {
        const img = here()
        stage.scrollLeft = img.offsetLeft + a.pin.x*img.clientWidth - stage.clientWidth/2
        stage.scrollTop = Math.max(img.offsetTop-margin(), img.offsetTop + a.pin.y*img.clientHeight - stage.clientHeight*.36)
        if (a.role || !a.quote || opt.pins==='hide') flash(img,a.pin)
      }
    },
    zoom(d) { magnify(d ? zoom + d * .25 : 1) },
    displayGroups: () => [
      group('pins', T('画面批注'), [['dots',T('编号标记')], ['all',T('全部展开')], ['hide',T('隐藏')], ['add',T('写批注')]]),
      { ...group('ocr', T('本机 OCR'), [['off',T('关')],['demand',T('按需识别')],['all',T('全书识别')]]), value:layer.mode() },
      group('layout', T('漫画排版'), [['single', T('单页')], ...(!touch ? [['double', T('双页')]] : []), ['scroll', T('连续滚动')]]),
      group('scale', T('页面大小'), [['page', T('适合整页')], ['width', T('适合宽度')]], scrolling()),
      group('direction', T('翻页方向'), [['ltr', T('从左到右')], ['rtl', T('从右到左')]]),
      group('cover', T('封面'), [['alone', T('封面独页')], ['pair', T('与下页并排')]], !spread()),
      group('margin', T('页边距'), [['0', T('无')], ['8', T('窄')], ['24', T('宽')]]),
    ],
    setDisplay(k, v) {
      if (k === 'ocr') return layer.recognize(v)
      if (k === 'pins' && v === 'add') {
        if (opt.pins === 'hide') { opt.pins = 'dots'; refreshAnnotations() }
        layer.add()
        return
      }
      opt[k] = v
      // H 和手机快捷开关只影响本次阅读。
      if (k === 'pins') savedPins=v
      try { localStorage.setItem(key, JSON.stringify({...opt,pins:savedPins})) } catch {}
      if (k === 'pins') { if(layer.adding()) layer.add(); return refreshAnnotations() }
      if (k === 'cover') pairPages()
      if (k === 'layout' || k === 'scale') { zoom = 1; onZoom?.(zoom) }
      render()
      report()
    },
    visible: () => [...frame.children].filter(im => !scrolling() || +im.dataset.page === section),
  }
}
