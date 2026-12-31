import { onServerEvent } from '/events.js'

// 深色底配白字，浅色荧光笔颜色用于划线，编号使用同色系的深色。
export const pinColor = a => ({yellow:'#98600a',green:'#23774a',blue:'#2165b2',purple:'#7042be',pink:'#b33468'})[a.color] || (a.author==='me'?'#2165b2':'#7042be')
const clamp = n => Math.max(0, Math.min(1,n))
const node = (tag,cls,into) => {
  const el = document.createElement(tag)
  el.className = cls
  into.append(el)
  return el
}
const css = `
.comic-index { display:grid; grid-template-columns:repeat(auto-fill,minmax(45px,1fr)); gap:7px; margin:12px 0; }
.comic-index button { position:relative; padding:0; height:44px; color:var(--ink-2); border:1px solid var(--line); background:var(--paper); border-radius:7px; font:14px/1 system-ui; font-variant-numeric:tabular-nums; cursor:pointer; }
.comic-index button:hover,.comic-index .paired { color:var(--accent); border-color:var(--accent); background:var(--accent-soft); }
.comic-index button.current { color:var(--surface); background:var(--accent); border-color:var(--accent); font-weight:600; }
.comic-index .noted::after { content:''; position:absolute; left:calc(50% - 2px); bottom:4px; width:4px; height:4px; background:currentColor; border-radius:50%; }
.comic-index .marked::before { content:''; position:absolute; top:0; right:5px; width:7px; height:10px; background:currentColor; clip-path:polygon(0 0,100% 0,100% 100%,50% 68%,0 100%); }

.comic-plane { pointer-events:none; position:absolute; overflow:hidden; }
.comic-text { position:absolute; font:16px/1 sans-serif; transform-origin:0 0; color:transparent; white-space:pre; cursor:text; user-select:text; -webkit-user-select:text; pointer-events:auto; }
.comic-text::selection { background:#4f9cff66; color:transparent }
.comic-text:hover { background:#65aff838 }
.comic-float { position:absolute; inset:0; pointer-events:none; overflow:hidden }
.comic-dot { position:absolute; transform:translate(-50%,-50%); padding:0; border:0; border-radius:50%; width:32px; height:32px; display:grid; place-items:center; cursor:grab; background:none; touch-action:none; pointer-events:auto; }
.comic-dot::after { content:attr(data-number); position:relative; display:grid; place-items:center; min-width:20px; padding:0 2px; box-sizing:border-box; height:20px; font:700 12px/1 system-ui; border:2px solid #fff; color:white; background:var(--dot); border-radius:14px; box-shadow:0 1px 5px #0007,0 0 0 1px #13213755 }
.comic-dot.hot::after,.comic-dot:hover::after,.comic-dot[aria-expanded=true]::after { box-shadow:0 0 0 3px var(--dot),0 2px 8px #0009 }
.comic-target { position:absolute; pointer-events:none; transform:translate(-50%,-50%); border:3px solid var(--accent); border-radius:50%; width:42px; height:42px; box-shadow:0 0 0 2px white, inset 0 0 0 1px white; }
.comic-dot i { position:absolute; pointer-events:none; top:50%; left:50%; height:2px; background:var(--dot); box-shadow:0 0 0 1px #fff9; transform-origin:left; }
.comic-dot:active i { display:none }
.comic-dot[data-new]::before { content:''; position:absolute; z-index:1; right:3px; top:3px; width:6px; height:6px; background:#f45a3b; box-shadow:0 0 0 1.5px white; border-radius:50% }
.comic-stage.placing, .comic-stage.placing * { cursor:crosshair !important }
.comic-stage.placing ~ .comic-float button:not(.comic-cancel) { pointer-events:none; opacity:.4 }
.comic-stage.placing ~ .comic-notes { visibility:hidden }
.comic-snippet { display:block; width:100%; max-height:135px; margin:8px 0; border-radius:8px; object-fit:cover }
.comic-no { flex:none; display:inline-grid; place-items:center; border-radius:20px; background:var(--dot); color:white; font:700 12px/1 system-ui; height:20px; min-width:20px; padding:0 4px; margin-right:4px }
.comic-bubble b { display:flex; align-items:center; gap:6px; color:var(--ink-2); font-size:12px; font-weight:500; margin-bottom:4px }
.comic-bubble b::before { content:attr(data-number); background:var(--dot); color:white; font:700 12px/18px system-ui; min-width:18px; text-align:center; border-radius:10px }
.comic-bubble small { font-size:12px }
.comic-bubble { position:absolute; width:max-content; max-width:min(22em,76%); padding:9px 13px; background:var(--surface); color:var(--ink); font-size:14px; line-height:1.55; text-align:left; border:1px solid var(--line); border-left:4px solid var(--dot); border-radius:14px; box-shadow:0 3px 18px #1114; cursor:pointer; overflow-wrap:anywhere; pointer-events:auto; white-space:pre-line; }
.comic-bubble span { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:5; overflow:hidden }
.comic-bubble small { display:block; margin-top:4px; color:var(--ink-2) }
.comic-bubble:focus-visible, .comic-dot:focus-visible { outline:3px solid var(--accent) }
.comic-cancel { pointer-events:auto; cursor:pointer; color:inherit; background:none; border:0; padding:5px 4px 5px 12px; font:inherit; text-decoration:underline }
body:has(.comic-stage.placing) #comicAdd { color:var(--accent); background:var(--paper) }
.comic-hint { width:max-content; position:absolute; top:max(10px,env(safe-area-inset-top)); left:50%; transform:translateX(-50%); border-radius:18px; padding:5px 12px; font-size:12px; color:white; background:#122435dc; max-width:90%; text-align:center; }
`

// object-fit:contain 的留白不能算进页面；双页两张图各自靠书脊对齐。
function bounds(img) {
  const r = img.getBoundingClientRect()
  const scale = Math.min(r.width/img.naturalWidth,r.height/img.naturalHeight)
  const w = img.naturalWidth*scale, h = img.naturalHeight*scale
  const pos = img.style.objectPosition
  return { x:r.left+(r.width-w)*(pos.includes('right') ? 1 : pos.includes('left') ? 0 : .5),
    y:r.top+(r.height-h)/2, w,h }
}
const pinAt = (b,x,y) => ({ x:clamp((x-b.x)/b.w), y:clamp((y-b.y)/b.h) })
const overlap = (a,b) => Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)) *
  Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y))

// 比较四边和四角的遮挡量，优先避开定位点、其他评论、对白。
function place(el,x,y,width,height,obstacles,bounds) {
  const w=el.offsetWidth, h=el.offsetHeight
  let best, score=Infinity
  const options=[[22,-h/2],[-w-22,-h/2],[-w/2,22],[-w/2,-h-22],[18,18],[-w-18,18],[18,-h-18],[-w-18,-h-18]]
  // 画面外的空白优先，双页共用外边缘。留出侧边翻页按钮和底部整页批注的位置。
  for (const dx of [bounds.left-x-w-10,bounds.right-x+10]) {
    if (x+dx<5 || x+dx+w>width-5) continue
    for (const dy of [-h/2,8,-h-8,h/2+10,-1.5*h-10]) options.push([dx,dy])
  }
  for (const [dx,dy] of options) {
    const a = { x:Math.max(5,Math.min(width-w-5,x+dx)), y:Math.max(5,Math.min(height-h-5,y+dy)), w,h }
    const cover = Math.max(0,Math.min(a.x+w,bounds.right)-Math.max(a.x,bounds.left))
    const s = cover*h*.05 + Math.hypot(a.x+w/2-x,a.y+h/2-y) + obstacles.reduce((v,b)=>v+overlap(a,b)*b.weight,0) + Math.abs(a.x-x-dx)+Math.abs(a.y-y-dy)
    if (s < score) { best=a; score=s }
  }
  el.style.left = best.x+'px'
  el.style.top = best.y+'px'
  obstacles.push({ ...best,weight:100 })
}

export function createComicLayer({ stage,id,opt,touch,total,initialOcr,images,current,getAnnotations,numberOf,isNewAnnotation,onAnnotationClick,onSelect,onWordDblClick,onCreate,onLanguage,toast,action }) {
  node('style','',document.head).textContent = css
  const float = document.createElement('div')
  float.className='comic-float'
  stage.after(float)
  const hints=node('div','comic-hint',float)
  hints.hidden=true
  const dots=node('div','',float), bubbles=node('div','',float)
  const base='/api/books/'+encodeURIComponent(id)
  const planes=new Map()
  let lines={}, mode=initialOcr?.mode ?? 'off', busy=false, failed=false, done=0, revision=0, timer, raf
  let thread=null, highlighted=null, edges={left:0,right:0}, focus=null, hover=null, dragging=false, adding=false, hintTimer, obstacles=[]
  const status = () => failed ? T('识别失败，请检查本机 OCR 组件后重试') : busy ? T('已识别 {done}/{total} 页',{done,total}) : ''
  function hint(message,ms) {
    clearTimeout(hintTimer)
    hints.hidden=!message
    hints.textContent=message
    if (ms) hintTimer=setTimeout(()=>{ hints.hidden=true },ms)
  }
  async function post(url,body,method='POST') {
    const res=await fetch(base+url,{ method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body) })
    if (!res.ok) throw Error()
    return res.json()
  }
  async function recognize(choice) {
    const version=++revision
    clearTimeout(timer)
    const previous=mode
    if (choice) { mode=choice; if (choice==='off' && !adding) hint('') }
    try {
      const r=await post('/comic-ocr',{ pages:current(),mode:choice })
      if (version!==revision) return
      mode=r.mode; busy=r.busy; failed=r.error; done=r.done
      const changed=JSON.stringify(lines)!==JSON.stringify(r.lines)
      lines=r.lines
      if (changed) {
        clearPlanes()
        if (Object.values(lines).some(a=>a.length)) onLanguage?.()
        layout()
      }
      if (!adding) hint(status() || (choice && mode!=='off' ? T('已识别 {done}/{total} 页',{done,total}) : ''), failed ? 7000 : 2400)
      if (busy) { clearTimeout(timer);timer=setTimeout(()=>recognize(),2500) }
    } catch {
      if (version!==revision) return
      mode=previous
      if (choice) toast(T('连接失败，请重试'))
    }
  }
  onServerEvent(e=>{
    if (e.type!=='comic-ocr' || e.bookId!==id) return
    if (e.mode!==mode || current().includes(e.section) || !e.busy) {
      clearTimeout(timer)
      timer=setTimeout(()=>recognize(),120)
    }
  })
  function addText(p,b,n) {
    for (const l of lines[n] ?? []) {
      const [x,y,r,d]=l.b
      const el=node('span','comic-text',p)
      el.textContent=l.t
      el.style.left=x*100+'%'
      el.style.top=y*100+'%'
      if (l.vertical) el.style.writingMode='vertical-rl'
      el.style.transform='scale('+((r-x)*b.w/Math.max(1,el.offsetWidth))+','+((d-y)*b.h/Math.max(1,el.offsetHeight))+')'
    }
  }
  function selection() {
    const sel=getSelection()
    if (!sel.rangeCount || sel.isCollapsed || !sel.toString().trim()) return null
    const range=sel.getRangeAt(0)
    const parent=range.startContainer.parentElement?.closest('.comic-plane')
    if (!parent || !parent.contains(range.endContainer)) return null
    const section=+parent.dataset.page
    const rect=range.getBoundingClientRect(), b=parent.getBoundingClientRect()
    return { section,text:sel.toString().trim(),rect,context:(lines[section]??[]).map(l=>l.t).join(' '),
      pin:pinAt({x:b.x,y:b.y,w:b.width,h:b.height},rect.x+rect.width/2,rect.y+rect.height/2) }
  }
  let selectTimer, dbl=0
  document.addEventListener('selectionchange',()=>{
    clearTimeout(selectTimer)
    selectTimer=setTimeout(()=>{
      if (Date.now()-dbl<350 || adding) return
      const sel=selection()
      if (sel) onSelect(sel)
    },touch ? 240 : 80)
  })
  if (!touch) stage.addEventListener('dblclick',()=>{
    const sel=selection()
    if (sel) { dbl=Date.now(); onWordDblClick(sel) }
  })
  const color = a => pinColor(a)
  let closeTimer
  function leavePreview() {
    clearTimeout(closeTimer)
    closeTimer=setTimeout(()=>{ hover=null; if (!dragging) drawBubbles() },220)
  }
  function drawBubbles() {
    const stale=new Set(bubbles.children)
    const avoid=[...obstacles]
    for (const btn of dots.children) {
      const a=btn.ann
      btn.classList.toggle('hot', a.id===thread || a.id===highlighted)
      const open=!thread && !adding && (opt.pins==='all' || a.id===focus || a.id===hover)
      btn.setAttribute('aria-expanded',String(open))
      if (!open) continue
      const bubble=btn.bubble ??= node('button','comic-bubble',bubbles)
      if (!bubble.isConnected) bubbles.append(bubble)
      stale.delete(bubble)
      bubble.style.setProperty('--dot',color(a))
      if (!bubble.firstChild) { node('b','',bubble); node('span','',bubble); node('small','',bubble) }
      bubble.firstChild.dataset.number=btn.dataset.number
      const reply = !a.note && a.replies.at(-1)
      const speaker = reply || a
      bubble.firstChild.textContent=(speaker.author==='me'?T('我'):moreadAi.who(speaker))+' · '+T('第{n}页',{n:a.section+1})
      bubble.children[1].textContent=reply ? reply.text || T('图片') : a.note || a.quote
      bubble.lastChild.textContent=T('讨论')+(a.replies.length ? ' · '+a.replies.length : '')+'  ›'
      bubble.onpointerenter=()=>clearTimeout(closeTimer)
      bubble.onpointerleave=leavePreview
      bubble.onclick=e=>{ e.stopPropagation(); onAnnotationClick(a.id,btn.getBoundingClientRect()) }
      const gutter=Math.max(edges.left,float.clientWidth-edges.right)
      bubble.style.maxWidth=gutter>=206 ? Math.min(300,gutter-18)+'px' : ''
      place(bubble,btn.px,btn.py,float.clientWidth,float.clientHeight,avoid,edges)
    }
    for (const el of stale) el.remove()
  }
  async function move(a,pin,undo) {
    const old=a.pin
    try {
      const item=await post('/annotations/'+encodeURIComponent(a.id),{pin},'PATCH')
      a.pin=item.pin
      layout()
      if (!undo) action(T('已移动标注'),T('撤销'),()=>move(a,old,true))
    } catch { layout(); toast(T('移动失败，请重试')) }
  }
  // 识别结果、图片解码和滚动都可能在点按中间触发。保留原按钮和手势状态。
  function addDot(a,b,v,stale) {
    const tx=b.x+a.pin.x*b.w-v.x, ty=b.y+a.pin.y*b.h-v.y
    if (tx<0 || ty<0 || tx>v.width || ty>v.height) return
    // 只挪显示按钮，不改原图落点。邻近或重合的点向外错开，用短线连回原位。
    const size=touch?38:32
    let x,y
    for (let i=0;i<=64;i++) {
      const r=Math.ceil(i/8)*size, angle=i*Math.PI/4
      x=Math.max(17,Math.min(stage.clientWidth-17,tx+r*Math.cos(angle)))
      y=Math.max(17,Math.min(stage.clientHeight-17,ty+r*Math.sin(angle)))
      if (!obstacles.some(o=>o.dot && Math.hypot(o.x+14-x,o.y+14-y)<size-1)) break
    }
    const btn=stale.get(a.id) ?? node('button','comic-dot',dots)
    stale.delete(a.id)
    btn.pageBox=b;btn.viewport=v
    btn.ann=a;btn.px=x;btn.py=y
    btn.style.cssText='left:'+x+'px;top:'+y+'px'
    btn.style.setProperty('--dot',color(a))
    btn.dataset.number=numberOf(a)
    btn.toggleAttribute('data-new',!!isNewAnnotation?.(a))
    const stem=btn.firstChild ?? node('i','',btn)
    stem.style.cssText='width:'+Math.max(0,Math.hypot(tx-x,ty-y)-11)+'px;transform:rotate('+Math.atan2(ty-y,tx-x)+'rad)'
    btn.setAttribute('aria-label',T('批注')+' '+btn.dataset.number+' '+(a.note || a.quote))
    obstacles.push({ x:x-14,y:y-14,w:28,h:28,weight:150,dot:true })
    if (btn.onclick) return
    let origin, moved=false
    btn.onpointerenter=e=>{ if (e.pointerType==='mouse' && !dragging) { clearTimeout(closeTimer);hover=a.id;drawBubbles() } }
    btn.onpointerleave=leavePreview
    btn.onclick=e=>{
      e.stopPropagation()
      if (moved) { moved=false;return }
      if (opt.pins==='all') return onAnnotationClick(a.id,btn.getBoundingClientRect())
      hover=null; focus=focus===a.id ? null : a.id;drawBubbles()
    }
    btn.onpointerdown=e=>{
      if (e.button!==0 || !e.isPrimary) return
      origin={x:e.clientX,y:e.clientY}
      moved=false
      btn.setPointerCapture(e.pointerId)
    }
    btn.onpointermove=e=>{
      if (!origin || !btn.hasPointerCapture(e.pointerId)) return
      if (!moved && Math.hypot(e.clientX-origin.x,e.clientY-origin.y)<6) return
      dragging=moved=true
      bubbles.replaceChildren()
      const b=btn.pageBox,v=btn.viewport
      const pin=pinAt(b,e.clientX,e.clientY)
      btn.style.left=b.x+pin.x*b.w-v.x+'px'; btn.style.top=b.y+pin.y*b.h-v.y+'px'
    }
    btn.onpointerup=e=>{
      if (!origin) return
      origin=null
      if (moved) { dragging=false; hover=null; move(btn.ann,pinAt(btn.pageBox,e.clientX,e.clientY)) }
    }
    btn.onpointercancel=()=>{ origin=null;dragging=false;layout() }
  }
  function layout() {
    if (dragging) return
    const v=stage.getBoundingClientRect(), seen=new Set()
    const stale=new Map([...dots.children].map(el=>[el.ann.id,el]))
    obstacles=[]
    edges={left:v.width,right:0}
    const notes=stage.parentElement.querySelector('.comic-notes')?.getBoundingClientRect()
    if (notes?.height) obstacles.push({x:notes.left-v.left,y:notes.top-v.top,w:notes.width,h:notes.height,weight:100})
    for (const img of images()) {
      if (!img.naturalWidth || !img.isConnected) continue
      const b=bounds(img), n=+img.dataset.page
      if (b.y+b.h<v.top || b.y>v.bottom) continue
      edges.left=Math.min(edges.left,b.x-v.left)
      edges.right=Math.max(edges.right,b.x+b.w-v.left)
      seen.add(n)
      let p=planes.get(n)
      if (!p) { p=node('div','comic-plane',stage);p.dataset.page=n;planes.set(n,p) }
      p.style.cssText='left:'+(b.x-v.left+stage.scrollLeft)+'px;top:'+(b.y-v.top+stage.scrollTop)+'px;width:'+b.w+'px;height:'+b.h+'px'
      if (p.w!==b.w || p.h!==b.h) { p.w=b.w;p.h=b.h;p.replaceChildren();addText(p,b,n) }
      for (const {b:[l,t,r,d]} of lines[n]??[]) obstacles.push({x:b.x-v.x+l*b.w,y:b.y-v.y+t*b.h,w:(r-l)*b.w,h:(d-t)*b.h,weight:4})
      for (const a of getAnnotations()) if (opt.pins!=='hide' && a.section===n && a.pin) addDot(a,b,v,stale)
    }
    for (const btn of stale.values()) btn.remove()
    for (const [n,p] of planes) if (!seen.has(n)) { p.remove();planes.delete(n) }
    drawBubbles()
  }
  const refresh=()=>{ cancelAnimationFrame(raf);raf=requestAnimationFrame(layout) }
  stage.addEventListener('scroll',refresh,{passive:true})
  new ResizeObserver(refresh).observe(stage)
  stage.addEventListener('click',e=>{
    if (adding) {
      e.stopImmediatePropagation()
      for (const img of images()) {
        if (!img.naturalWidth) continue
        const b=bounds(img)
        if (e.clientX<b.x || e.clientX>b.x+b.w || e.clientY<b.y || e.clientY>b.y+b.h) continue
        setAdding(false)
        const section=+img.dataset.page
        onCreate({ section,text:T('第{n}页',{n:section+1}),pin:pinAt(b,e.clientX,e.clientY),rect:new DOMRect(e.clientX,e.clientY,1,1) })
        return
      }
    } else if (focus || selection() || e.target.closest('.comic-text')) {
      e.stopImmediatePropagation()
      focus=hover=null;drawBubbles()
    }
  },true)
  document.addEventListener('keydown',e=>{ if (e.key==='Escape') { setAdding(false) } })
  // 旧的绝对定位文字层会撑大滚动范围。先移除再测量新页面。
  function clearPlanes() {
    for (const p of planes.values()) p.remove()
    planes.clear()
  }
  function setAdding(on) {
    adding=on
    stage.classList.toggle('placing',on)
    hint(on ? T('点画面放置批注') : '')
    if (on) {
      const cancel=node('button','comic-cancel',hints)
      cancel.textContent=T('取消')
      cancel.onclick=()=>setAdding(false)
    }
    focus=hover=null
    drawBubbles()
  }
  return { refresh, clearPlanes,
    thread(id){ thread=id; focus=hover=null; drawBubbles() },
    highlight(id){ highlighted=id; drawBubbles() }, adding:()=>adding, mode:()=>mode, recognize, status,
    add(){ setAdding(!adding) },
    relocate(){
      focus=hover=null
      refresh()
      clearTimeout(timer)
      if (mode!=='off') timer=setTimeout(()=>recognize(),320)
    },
  }
}
