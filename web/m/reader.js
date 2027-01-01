import { bookmarks } from './bookmarks.js'
import { jumpHistory, bindJumpMenu } from './jump-history.js'
import { annotationList, replyDrafts, threadPosition, positionThread } from './annotation-list.js'
import { chatHistory, chatDraft, openSource, sourceLinks } from './chat-history.js'
// 手机版阅读页。渲染和电脑版共用 /epub-view.js、/pdf-view.js，这里只管手机上的操作：
// 点两侧翻页、点中间出菜单，目录 / 批注 / 伴读 / 显示都从底部滑出。
import { openDeviceStyle, setting } from './device-style.js'
import { marked } from '/vendor/marked/marked.esm.js'
import { icon } from '/icons.js'
import { fillColor, lineColor, swatches } from '/anchor.js'
import { onServerEvent } from '/events.js'
import { batchFirsts, batchLabel, newMarks } from '/new-marks.js'
import { groupNames } from './mention.js'
import { guestButton, openGuests, groupButton, groupAudience } from './guests.js'
import { $, aboveLine, api, closeSheet, esc, fmtTime, mb, net, openSheet, sheetBody, sheetName, toast } from './lib.js'
import { onHostChange, showHost } from './host.js'
import { app, hideBars, keepForOffline, onApp, saveBook, savedBooks, unsaveBook } from './app.js'
import { lately, localPosition, me, overlay, realId, tmpId, undoDelete, write, writePosition, writeTime } from './outbox.js'

const id = new URLSearchParams(location.search).get('id')
const base = `/api/books/${encodeURIComponent(id)}`
const rd = $('#rd'), wait = $('#wait'), selEl = $('#sel')
const md = s => marked.parse(esc(s), { breaks: true })
const post = (url, body, method = 'POST') => api(url, { method, body })
const say = (html, retry) => { wait.hidden = false; wait.innerHTML = `<div>${html}</div>${retry ? `<button class="primary-m">${T('重试')}</button>` : ''}`; if (retry) wait.querySelector('button').onclick = () => location.reload() }

// 停在「连不上」那一页时，外壳重新连上了就自己再试
onApp(e => { if (e.type === 'online' && !wait.hidden && wait.querySelector('.primary-m')?.textContent === T('重试')) location.reload() })

say(T('正在打开…'))
let book, S, viewer, knownAt = null   // knownAt：这一页知道的、电脑上最后一次进度的时间
try {
  const [b, annotations, messages, k, status, prefs, lang] = await Promise.all([api(base), api(`${base}/annotations`), api(`${base}/messages`), api(`${base}/knowledge`), api('/api/status'), api('/api/m/prefs'), api(`${base}/lang`).catch(() => null)])
  overlay(id, { annotations, messages, bookmarks: k.bookmarks })
  b.progress = localPosition(id, b.progress, b.reading)
  knownAt = b.progress?.updatedAt ?? null
  book = b
  S = { annotations, messages, k, status, prefs, foreign: !!lang?.effective, pos: b.progress, sel: null, annFilter: 'all', tocView: 'toc', unread: false }
} catch (e) {
  say(T('连不上电脑。看看电脑是不是开着、手机上的 Tailscale 有没有连上。'), true)
  throw e
}
const isPdf = book.format === 'pdf'
const comic = ['cbz', 'cbr'].includes(book.format)
if (comic) {
  S.annFilter='page'
  const keys=rd.querySelector('.keys')
  const toggle=document.createElement('button')
  toggle.className='toggle-pins'
  toggle.dataset.togglePins=''
  toggle.onclick=()=>{ viewer.togglePins(); menu(false) }
  $('#name').after(toggle)
  keys.style.gridTemplateColumns='repeat(5,1fr)'
  keys.querySelector('[data-key=ann]').insertAdjacentHTML('afterend',`<button data-key="pin">${icon('plus',{size:22})}${T('写批注')}</button>`)
}
rd.classList.toggle('pdf', isPdf || comic)
document.title = $('#name').textContent = book.title
const tocAt = s => book.toc.filter(t => t.section != null && t.section <= s).pop()?.title
const where = s => comic ? T('第{n}页', { n: s + 1 }) : isPdf ? T('第{n}页', { n: s }) : (tocAt(s) ?? T('第{n}节', { n: s }))
const aiName = () => moreadAi.duo() ? T('伴读') : moreadAi.name()

// ---------- 位置、进度、阅读时长 ----------

const stamp = () => ({ reading: book.reading?.n ?? 1, readingSince: book.reading?.startedAt ?? null })
let saveTimer = null, stale = false, moved = false, openedAt = null, used = false
function showPos() {
  const p = S.pos
  if (!p) return
  const pc = `${Math.round((p.fraction ?? 0) * 100)}%`
  const chap = p.tocLabel ?? tocAt(p.section) ?? ''
  $('#chap').textContent = chap || book.title
  $('#loc').textContent = comic ? p.label : isPdf ? `${p.section} / ${book.sectionCount ?? viewer?.total ?? '?'}` : ''
  $('#pct').textContent = pc
  $('#slide').value = Math.round((p.fraction ?? 0) * 1000)
  $('#slideText').textContent = [chap, comic ? p.label : isPdf ? T('第{n}页', { n: p.section }) : pc].filter(Boolean).join(' · ')
  showMark()
}
function showMark() {
  const on = !!marks.current()
  if ($('#mark').getAttribute('aria-pressed') === String(on)) return
  $('#mark').setAttribute('aria-pressed', on)
  $('#mark').innerHTML = icon('bookmark', { size: 22, fill: on })
  $('#mark').classList.toggle('on', on)
}
async function save(leaving = false) {
  clearTimeout(offTimer); offTimer = null
  clearTimeout(saveTimer); saveTimer = null
  if (stale || !S.pos) return
  const { updatedAt, ...p } = S.pos
  try {
    const r = await writePosition(id, { ...p, ...stamp(), basedOn: knownAt, moved, ...(comic && leaving && { leaving: true }) })
    if (r.at) knownAt = r.at
    if (r.stale) { stale = true; return toast(T('电脑上换了一遍重读，这一页要重新打开'), T('重新打开'), () => location.reload(), 60000) }
    if (r.finished) { book.finished = { by: 'auto' }; toast(T('读完了这本书 🎉')) }
  } catch { /* 断网：下一次翻页再报最新的位置 */ }
}
function relocate(p) {
  clearTimeout(offTimer); offTimer = null
  if (S.pos && p.section !== S.pos.section) beat(true)
  S.pos = { ...p }
  const here = `${p.section}/${p.fraction}`
  if (openedAt == null) openedAt = here
  else if (used && here !== openedAt) moved = true   // 碰过屏幕才算翻页：字体载入后重新排版也会变
  showPos()
  hideSel()
  // 停 1.5 秒才算读到这里，和电脑版一致
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, 1500)
}
let offTimer
function onOffset(section, offset) {
  if (S.pos?.section !== section || S.pos.offset === offset) return
  if (comic && used) moved = true
  S.pos.offset = offset
  showMark()
  if (saveTimer) return
  clearTimeout(offTimer)
  offTimer = setTimeout(save, 1500)
}
// 认真读：页面在前台、3 分钟内动过
let lastTouch = Date.now(), at = Date.now(), active = 0
const touched = () => { tick(); used = true; lastTouch = Date.now() }
function tick() {
  const now = Date.now()
  if (!document.hidden) active += Math.max(0, Math.min(now, lastTouch + 180000) - at)
  at = now
}
function beat(settle = false, keepalive = false) {
  tick()
  const s = Math.min(120, Math.floor(active / 1000))
  if (s < (settle ? 1 : 5) || stale) return
  active = Math.max(0, active - s * 1000)
  writeTime(id, { activeSeconds: s, activeSection: S.pos?.section, ...stamp() }, keepalive)
}
setInterval(beat, 30000)
document.addEventListener('pointerdown', touched, { passive: true, capture: true })
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // 这时 document.hidden 已经是 true，把切走之前的这一段补上
    const now = Date.now()
    active += Math.max(0, Math.min(now, lastTouch + 180000) - at); at = now
    beat(true, true)
    if (saveTimer || (comic && offTimer)) save(true)
  } else { at = lastTouch = Date.now(); resync() }
})

/** 电脑上又读过：问要不要跟过去。问过之后，接着在手机上翻页就以手机为准 */
function elsewhere(p) {
  if (p.updatedAt === knownAt) return
  knownAt = p.updatedAt
  // 这台手机自己读到的，只是这一页拿的是旧资料：还没翻页就直接过去
  if (p.by === me) return void (!moved && viewer?.restore(p))
  const movedWithinPage = comic && Math.abs((p.offset ?? 0) - (S.pos?.offset ?? 0)) > .02
  if (movedWithinPage || (comic && p.section !== S.pos?.section) || Math.abs((p.fraction ?? 0) - (S.pos?.fraction ?? 0)) > 0.002) toast(T('电脑上读到了{where}', { where: p.tocLabel || where(p.section) }), T('跳过去'), () => jump(() => viewer.restore(p)), 10000)
}
addEventListener('outbox-behind', e => { if (e.detail.bookId === id) elsewhere(e.detail.progress) })

/** 从后台回来：推送这段时间是断的，补取新消息、批注；电脑上读到了别处就问要不要跟过去 */
async function resync() {
  try {
    const [b, annotations, messages, k, status] = await Promise.all([api(base), api(`${base}/annotations`), api(`${base}/messages`), api(`${base}/knowledge`), api('/api/status')])
    overlay(id, { annotations, messages, bookmarks: k.bookmarks })
    drafts.remap()
    if (annId) annId = realId(annId)
    const lastId = S.messages.at(-1)?.id
    if (messages.at(-1)?.id !== lastId && messages.at(-1)?.role === 'claude') S.unread = true
    Object.assign(S, { annotations, messages, k, status })
    groupNames(status.group)
    refreshBookmarks()
    showPos()
    viewer?.refreshAnnotations()
    refresh()
    const p = b.progress
    if ((b.reading?.n ?? 1) !== (book.reading?.n ?? 1)) return location.reload()
    if (p && !saveTimer) elsewhere(p)
  } catch { /* 还没连上，推送恢复后再说 */ }
}

// ---------- 跳转与返回原处 ----------
let backTimer
function hideBack() {
  clearTimeout(backTimer)
  $('#back').hidden = true
}
const jumps = jumpHistory({
  id, book, viewer: () => viewer,
  chapter: p => comic ? '' : (S.pos?.section === p.section && S.pos.tocLabel) || tocAt(p.section),
  onJump() {
    clearTimeout(backTimer)
    $('#back').hidden = false
    backTimer = setTimeout(hideBack, 10000)
  },
  onReturn() { hideBack(); menu(false) },
})
bindJumpMenu($('#jumpHistory'), jumps, book.format, icon)
function jump(fn) {
  closeSheet(); menu(false)
  return jumps.jump(fn)
}
$('#back').onclick = () => jumps.move(-1)

// ---------- 全屏 ----------
// 藏掉浏览器的顶栏。换页面时浏览器会自己退出全屏，所以记住选择，下次打开书点第一下时再进
const root = document.documentElement
let barsHidden = true   // 手机应用：默认藏掉系统栏
const goFull = () => root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {})
let wantFull = false
try { wantFull = localStorage.getItem('m.full') === '1' } catch {}
$('#full').hidden = !app && (!root.requestFullscreen || !document.fullscreenEnabled)
$('#full').onclick = () => {
  if (app) {
    barsHidden = !barsHidden
    try { localStorage.setItem('m.bars', barsHidden ? 'hide' : 'show') } catch {}
    return onFull()
  }
  const on = !document.fullscreenElement
  wantFull = false
  try { localStorage.setItem('m.full', on ? '1' : '0') } catch {}
  on ? goFull() : document.exitFullscreen()
}
const fullMode = matchMedia('(display-mode: fullscreen)')
const onFull = () => { if (app) hideBars(barsHidden); const on = app ? barsHidden : !!document.fullscreenElement || fullMode.matches; rd.classList.toggle('fs', on); $('#full').classList.toggle('on', on) }
document.addEventListener('fullscreenchange', onFull)
fullMode.addEventListener?.('change', onFull)
if (app) { wantFull = false; try { barsHidden = localStorage.getItem('m.bars') !== 'show' } catch {} }
onFull()

// ---------- 菜单与点按 ----------
const menu = on => { rd.classList.toggle('menu', on); if (on) hideSel() }
/** 往后 / 往前翻：点两侧、音量键都走这里 */
function turn(dir) { isPdf || comic ? viewer.screen(dir) : dir > 0 ? viewer.next() : viewer.prev() }
// 音量键（手机应用才收得到，默认关）
let volumeKeys = false
try { volumeKeys = localStorage.getItem('m.volume') === '1' } catch {}
app?.volume(volumeKeys)
window.moreadKey = dir => {
  if (!viewer || sheetName()) return
  touched(); hideSel(true); menu(false)
  turn(dir)
}
function onTap({ x }) {
  touched()
  if (wantFull) { wantFull = false; if (!document.fullscreenElement) goFull() }
  if (!selEl.hidden) return hideSel(true)
  if (rd.classList.contains('menu')) return menu(false)
  const { left, width: w } = rd.getBoundingClientRect()
  x -= left
  const zone = (Number(setting('tap')) || 30) / 100
  if (x > w * zone && x < w * (1-zone)) return menu(true)
  turn((x < w / 2 ? -1 : 1) * (setting('reverse') ? -1 : 1))
}
$('#home').onclick = () => { save(true); beat(true, true); location.href = '/m/' }
const marks = bookmarks({
  list: () => S.k.bookmarks, viewer: () => viewer, where, esc, icon, fmtTime, toast, jump, resolveId: realId,
  position: section => [S.pos?.tocLabel ?? tocAt(section), S.pos?.label].filter(Boolean).join(' · '),
  async write(method, id, body) {
    if (method === 'POST') {
      const local = { ...body, id: tmpId(), createdAt: new Date().toISOString() }
      const item = await write('bm+', method, `${base}/bookmarks`, body, local)
      // 推送比 POST 回信先到时，overlay 可能已把临时书签叠在正式书签旁边。
      if (item.id !== local.id) S.k.bookmarks = S.k.bookmarks.filter(b => b.id !== local.id)
      return item
    }
    return write(method === 'PATCH' ? 'bm~' : 'bm-', method, `${base}/bookmarks/${id}`, body)
  },
  changed: refreshBookmarks,
  empty: T('还没有书签。点右上角的书签图标，在当前位置加一个。'),
})
function refreshBookmarks() {
  showMark()
  if (sheetName() !== 'toc') return
  if (S.tocView === 'marks') marks.refresh()
  else if (comic) drawToc()
}
$('#mark').onclick = marks.toggle
const offline = () => toast(T('没有发出去，连上电脑后再试'))
const slide = $('#slide')
slide.oninput = () => {
  const f = slide.value / 1000
  $('#slideText').textContent = isPdf || comic ? T('第{n}页', { n: 1 + Math.round(f * (viewer.total - 1)) }) : `${Math.round(f * 100)}%`
}
slide.onchange = () => {
  const f = slide.value / 1000
  jumps.jump(() => isPdf ? viewer.goTo(1 + Math.round(f * (viewer.total - 1))) : viewer.goToFraction(f))
}
rd.querySelector('.keys').onclick = e => {
  const k = e.target.closest('[data-key]')?.dataset.key
  if (k) ({ toc: showToc, ann: showAnns, pin:()=>{ menu(false); viewer.setDisplay('pins','add') }, chat: showChat, look: showLook })[k]()
}
$('#search').onclick = showSearch

// ---------- 选字 ----------
let selPost
function onSelect(s) {
  if (!s) return hideSel()
  S.sel = s
  clearTimeout(selPost)
  selPost = setTimeout(() => post(`${base}/selection`, { section: s.section, text: s.text }).catch(() => {}), 600)
  if (!selEl.hidden) return placeSel(s.rect)
  menu(false)
  selEl.hidden = false
  selEl.innerHTML = `<div class="row1">${swatches(S.prefs.colors).slice(0, 7).map(c => `<button class="sw" data-color="${c.id}" aria-label="${esc(c.title)}"><i style="background:${lineColor(c.id)}"></i></button>`).join('')}</div>
    <div class="row2">${comic ? '<button data-act="dict">'+T('查词')+'</button>' : ''}<button data-act="copy">${T('复制')}</button>${comic ? '' : '<button data-act="wavy">'+TA('波浪线')+'</button>'}<button data-act="note">${T('写批注')}</button><button data-act="ask">${TA('问 Claude')}</button></div>`
  placeSel(s.rect)
}
/** 工具条平时在屏幕底部；选的字就在那儿时，挪到字的上方，不盖住 */
function placeSel(rect) {
  selEl.style.top = selEl.style.bottom = ''
  const top = selEl.offsetTop, above = (rect?.top ?? 0) - selEl.offsetHeight - 12
  const handle = 28   // 系统的选字拖柄挂在最后一行字下面
  if (rect && rect.bottom + handle > top && above > 8) { selEl.style.top = `${above}px`; selEl.style.bottom = 'auto' }
}
function hideSel(clear) {
  if (selEl.hidden) return
  selEl.hidden = true
  clearTimeout(selPost)
  if (S.sel) post(`${base}/selection`, {}).catch(() => {})
  S.sel = null
  if (clear) viewer.clearSelection()
}
selEl.addEventListener('pointerdown', e => e.preventDefault())
// WebKit 在 pointerdown 保留选区后可能不再发 click。只把单指轻点交给同一个按钮处理。
let toolbarTap
selEl.addEventListener('touchstart', e => {
  toolbarTap = e.touches.length === 1 ? e.touches[0] : null
}, { passive: true })
selEl.addEventListener('touchcancel', () => { toolbarTap = null })
selEl.addEventListener('touchend', e => {
  const start = toolbarTap, end = e.changedTouches[0], button = e.target.closest('button')
  toolbarTap = null
  if (!start || !button || !end || start.identifier !== end.identifier || selEl.hidden) return
  if (Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > 10) return
  e.preventDefault()
  button.click()
}, { passive: false })
selEl.onclick = async e => {
  const s = S.sel, color = e.target.closest('[data-color]')?.dataset.color, act = e.target.closest('[data-act]')?.dataset.act
  if (!s || (!color && !act)) return
  hideSel(true)
  if (color) return void addAnn(s, color)
  if (act === 'dict') return void comicLookup(s)
  if (act === 'copy') return void copy(s.text)
  if (act === 'wavy') return void addAnn(s, 'blue', '', 'wavy')
  if (act === 'ask') { draft.save(draft.get().text, { section: s.section, quote: s.text, cfi: s.cfi, pin: s.pin }); return showChat(true) }
  composeNote(s)
}
async function comicLookup(s) {
  const word=s.text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'').slice(0,80)
  if (!word) return
  const el=openSheet({name:'dictionary',title:esc(word),body:esc(T('查询中…'))})
  try {
    const data=await api('/api/lang/lookup?book='+encodeURIComponent(id)+'&word='+encodeURIComponent(word))
    if (sheetName()!=='dictionary' || el.querySelector('.sheet-title')?.textContent!==word) return
    sheetBody.textContent=''
    for (const result of data.results) {
      const title=document.createElement('strong')
      title.textContent=result.title
      const frame=document.createElement('iframe')
      frame.setAttribute('sandbox','')
      frame.style.cssText='border:0;width:100%;height:30vh;background:white'
      frame.srcdoc=result.doc
      sheetBody.append(title,frame)
    }
    if (!data.results.length) sheetBody.textContent=data.ai?.definition ?? T('没有找到词条')
    const save=document.createElement('button')
    save.className='primary-m'
    save.style.cssText='display:block;width:100%;margin-top:16px'
    save.textContent=data.vocab ? T('已在生词本') : T('加入生词本')
    save.disabled=!!data.vocab
    save.onclick=async()=>{
      save.disabled=true
      try {
        await post('/api/vocab',{ word:data.results[0]?.lemma ? data.results[0].matched : word,language:data.language,bookId:id,section:s.section,context:s.context?.slice(0,600) })
        save.textContent=T('已在生词本')
      } catch { save.disabled=false; toast(T('连接失败，请重试')) }
    }
    sheetBody.append(save)
  } catch { if (sheetName()==='dictionary') sheetBody.textContent=T('连接失败，请重试') }
}
async function copy(text) {
  // http 地址下没有 navigator.clipboard，退回老办法
  try { await navigator.clipboard.writeText(text) } catch {
    const t = document.createElement('textarea')
    t.value = text; t.style.cssText = 'position:fixed;opacity:0'
    document.body.append(t); t.select(); document.execCommand('copy'); t.remove()
  }
  toast(T('已复制'))
}
async function addAnn(s, color, note = '', style = 'highlight') {
  try {
    const body = { section: s.section, quote: s.text, pin:s.pin, cfi: s.cfi, style, color, note }
    const item = await write('ann+', 'POST', `${base}/annotations`, body, { ...body, id: tmpId(), author: 'me', replies: [], createdAt: new Date().toISOString() })
    if (!S.annotations.some(a => a.id === item.id)) S.annotations.push(item)
    viewer.refreshAnnotations()
    return item
  } catch { offline(); return null }
}
function composeNote(s) {
  const el = openSheet({
    name: 'note', title: T('写批注')+(comic?' · '+where(s.section):''), body: comic && s.pin ? '<div class="pin-view"></div>' : `<div class="q">${esc(s.text)}</div>`,
    foot: `<div class="ask"><textarea rows="2" placeholder="${T('写下你的想法…')}"></textarea><button class="send" aria-label="${T('保存')}">${icon('check', { size: 20 })}</button></div>`,
  })
  const ta = el.querySelector('textarea'), btn = el.querySelector('.send')
  let anchor, ask
  if (comic && s.pin) {
    viewer.preview(s,el.querySelector('.pin-view'))
    ask=document.createElement('button')
    ask.className='primary-m'
    ask.dataset.pinAsk=''
    ask.textContent=TA('问 Claude')
    btn.textContent=T('保存')
    btn.className='ghost-m'
    const row=document.createElement('div')
    row.className='pin-actions'
    ta.parentElement.after(row)
    row.append(btn,ask)
    ask.onclick=async()=>{
      const text=ta.value.trim()
      if (!text) return ta.focus()
      btn.disabled=ask.disabled=true
      anchor ??= await addAnn(s,'blue')
      if (anchor) {
        try {
          const id=realId(anchor.id)
          const item=await write('reply','POST',`${base}/annotations/${id}/replies`,{text,audience:audience()},
            {...anchor,id,replies:[{author:'me',text,at:new Date().toISOString()}]})
          put(item)
          if (ta.isConnected) showAnn(item.id,s.rect)
          if (!S.status.online && !S.status.group) toast(TA('已经留言，Claude 上线后会看到'))
          return
        } catch { offline() }
      }
      btn.disabled=ask.disabled=false
    }
  }
  ta.focus()
  btn.onclick = async () => {
    if (comic && !ta.value.trim()) return ta.focus()
    btn.disabled = true
    if (ask) ask.disabled = true
    try {
      const note = ta.value.trim()
      if (anchor) {
        // 提问只完成了落点保存，改存笔记时沿用这个点。
        const id = realId(anchor.id)
        put(await write('ann~','PATCH',`${base}/annotations/${id}`,{note},{...anchor,id,note}))
        viewer.refreshAnnotations()
      } else if (!await addAnn(s, swatches(S.prefs.colors)[0].id, note)) return
      if (ta.isConnected) closeSheet()
      toast(T('已保存'))
    } catch { offline() }
    finally {
      btn.disabled = false
      if (ask) ask.disabled = false
    }
  }
}

// ---------- 目录 / 书签 ----------
function showToc() {
  openSheet({ name: 'toc', tall: true })
  drawToc()
  sheetBody.querySelector('.on')?.scrollIntoView({ block: 'center' })
}
const seg = (items, on) => `<div class="seg" style="flex:1">${items.map(([k, l]) => `<button data-seg="${k}" class="${k === on ? 'on' : ''}">${l}</button>`).join('')}</div>`
function drawToc() {
  const el = document.querySelector('.sheet-title')
  el.innerHTML = seg([['toc', T('目录')], ['marks', T('书签')]], S.tocView)
  el.onclick = e => { const v = e.target.closest('[data-seg]')?.dataset.seg; if (v) { S.tocView = v; drawToc() } }
  const cur = S.pos?.section
  if (S.tocView === 'toc' && comic && !book.tocUsable && book.tocSource !== 'claude') {
    sheetBody.innerHTML = viewer.pageIndex(S.k.bookmarks)
    viewer.highlightIndex(sheetBody)
  } else if (S.tocView === 'toc') {
    const now = (!isPdf && book.toc.find(t => t.section === cur && t.title === S.pos?.tocLabel)) || book.toc.filter(t => t.section != null && t.section <= cur).pop()
    sheetBody.innerHTML = book.toc.map((t, i) => `<button class="li${t === now ? ' on' : ''}" data-i="${i}" style="padding-left:${t.depth * 16}px">${esc(t.title)}</button>`).join('') || `<div class="empty-m">${T('这本书没有目录')}</div>`
  } else {
    marks.mount(sheetBody)
  }
  sheetBody.onclick = e => {
    const page = e.target.closest('.comic-index button')
    if (page) return jump(() => viewer.goTo(+page.dataset.section))
    const t = book.toc[e.target.closest('[data-i]')?.dataset.i]
    if (t?.section != null) jump(() => isPdf ? viewer.goTo(t.section) : viewer.goToToc(t.section, t.title))
  }
}

// ---------- 批注 ----------
// 哪些算新、怎么自动消失：和电脑版同一套规则、同一份设置（/new-marks.js）
const { isNew, newIds, sync: syncNew } = newMarks({ list: () => S.annotations, prefs: () => S.prefs.newMark === true ? { enabled: true, clearOnOpen: true } : S.prefs.newMark, since: () => S.prefs.newSince })
/** 新的少了或多了：书页上的柔光、菜单上的小点跟着变 */
function refreshNew() {
  if (syncNew() && !isPdf) viewer?.refreshAnnotations()
  dots()
}
setInterval(() => { if (S.prefs.newMark?.clearAfter) refreshNew() }, 60000)
// x：那一条批注 / 回复（双伴读时按它的 by 上色、定名字）
const nameOf = (who, x) => who === 'claude' ? moreadAi.who(x) : TA('我')
const nameHtml = (who, x) => (who === 'claude' && moreadAi.nameTag(x)) || esc(nameOf(who, x))
const drafts = replyDrafts(id, realId)
const annList = annotationList({ body: sheetBody, redraw: drawAnns, drafts, esc, name: nameOf, fmtTime })
function showAnns(top) {
  openSheet({ name: 'ann', tall: true, onClose: annList.hide })
  drawAnns()
  if (top != null || annList.active) { sheetBody.scrollTop = top ?? 0; return }
  const near = [...sheetBody.querySelectorAll('[data-ann]')].find(el => Number(el.dataset.s) >= (S.pos?.section ?? 0))
  near?.scrollIntoView({ block: 'start' })
}
function drawAnns() {
  const el = document.querySelector('.sheet-title')
  const fresh = newIds()
  if (S.annFilter === 'new' && !fresh.size) S.annFilter = 'all'
  const duo = moreadAi.duo()
  if (S.annFilter === 'agy' && !duo) S.annFilter = 'all'
  el.innerHTML = seg([...(comic ? [['page',T('本页')]] : []),['all', T('全部')], ['me', T('我的')], ...(duo ? [['claude', 'Claude'], ['agy', 'Gemini']] : [['claude', esc(aiName())]]), ...(fresh.size ? [['new', `${T('新')} ${fresh.size}`]] : [])], S.annFilter)
  el.onclick = e => { const v = e.target.closest('[data-seg]')?.dataset.seg; if (v) { S.annFilter = v; drawAnns(); sheetBody.scrollTop = 0 } }
  const list = annList.filter(S.annotations.filter(a => S.annFilter==='page' ? viewer.onPage(a) : S.annFilter === 'all' || (S.annFilter === 'new' ? fresh.has(a.id) : S.annFilter === 'me' || !duo ? a.author === S.annFilter : a.author === 'claude' && moreadAi.speaker(a) === S.annFilter)))
  // 每一批随读段评的第一条前面写上是哪一批
  const firsts = annList.active || S.prefs.batchDivider === false ? new Set() : new Set([...batchFirsts(list).values()].map(a => a.id))
  sheetBody.innerHTML = list.map(a => {
    const preview = annList.preview(a)
    return `${firsts.has(a.id) ? `<div class="batch-m"><span>${esc(batchLabel(a))}</span></div>` : ''}<button class="li" data-ann="${a.id}" data-s="${a.section}"><small>${comic?viewer.badge(a):''}${esc(where(a.section))} · ${nameHtml(a.author, a)}${a.replies.length ? ` · ${T('{n} 条回复', { n: a.replies.length })}` : ''} ${fresh.has(a.id) ? `<span class="new">${T('新')}</span>` : ''}</small>${quoteRow(a)}${a.note && !annList.active ? `<div style="margin-top:6px">${esc(a.note.slice(0, 120))}${a.note.length > 120 ? '…' : ''}</div>` : ''}${preview || (comic && a.replies.length ? `<small class="pin-last">${nameHtml(a.replies.at(-1).author,a.replies.at(-1))} · ${esc(a.replies.at(-1).text || T('图片'))}</small>` : '')}</button>`
  }).join('')
    || (annList.empty ? `<div class="empty-m">${annList.empty}</div>` : comic ? `<div class="empty-m">${T('点「写批注」，再点画面上的位置。')}</div>` : `<div class="empty-m">${T('还没有批注。长按正文选字，就能划线、写批注。')}</div>`)
  sheetBody.onclick = e => {
    const a = S.annotations.find(a => a.id === e.target.closest('[data-ann]')?.dataset.ann)
    if (!a) return
    const from = { top: sheetBody.scrollTop, hit: annList.target(a) }
    jump(async () => {
      await (viewer.goToAnn ? viewer.goToAnn(a) : viewer.goTo(a.section))
      showAnn(a.id, null, from)
    })
  }
}
const quoteRow = a => comic && !viewer.hasQuote(a) ? '' : `<div class="q" style="--c:${lineColor(a.color)}">${esc(a.quote)}</div>`
let annId = null
let fromList = null
const posting = new Set()
function showAnn(aid, rect, from) {
  const a = S.annotations.find(a => a.id === aid)
  if (!a) return
  if (comic && !rect && !viewer.onPage(a)) viewer.goToAnn(a)
  hideSel(true); menu(false)
  const el = openSheet({
    name: 'one', body: '',
    foot: `<div class="ask"><textarea rows="1" data-mention placeholder="${TA('回复，Claude 会看到…')}"></textarea><button class="send" aria-label="${T('发送')}">${icon('arrow-right', { size: 20 })}</button></div>`,
    onClose: () => { annId = null; fromList = null; if (comic) viewer.thread(null) },
  })
  fromList = from
  annId = aid
  if (comic) viewer.thread(aid)
  const ta = el.querySelector('textarea'), btn = el.querySelector('.send')
  ta.value = drafts.get(aid) ?? ''
  ta.oninput = () => drafts.set(realId(aid), ta.value)
  btn.onclick = async () => {
    const raw = ta.value, text = raw.trim(), key = realId(aid)
    if (!text || posting.has(key)) return
    posting.add(key)
    drafts.set(key, raw)
    btn.disabled = true
    try {
      const cur = S.annotations.find(a => a.id === key)
      put(await write('reply', 'POST', `${base}/annotations/${aid}/replies`, { text, audience: audience() }, { ...cur, replies: [...cur.replies, { author: 'me', text, at: new Date().toISOString() }] }))
      const current = realId(aid)
      if (drafts.get(current) === raw) {
        drafts.set(current, '')
        if (annId === current) $('.sheet .ask textarea').value = ''
      }
      if (annId === current) { drawAnn(); sheetBody.scrollTop = sheetBody.scrollHeight }
      else if (sheetName() === 'ann') drawAnns()
      if (!S.status.online && !S.status.group) toast(TA('已经留言，Claude 上线后会看到'))
    } catch { offline() }
    posting.delete(key)
    btn.disabled = false
  }
  drawAnn(true)
  aboveLine(rect)
}
const put = item => { const i = S.annotations.findIndex(a => a.id === item.id); i >= 0 ? S.annotations[i] = item : S.annotations.push(item) }
function drawAnn(initial = false) {
  const previous = !initial && threadPosition(sheetBody, $('.sheet-title .ann-latest'))
  const a = S.annotations.find(a => a.id === annId)
  if (!a) return closeSheet()
  if (S.prefs.newMark?.clearOnOpen !== false && isNew(a)) { a.seenAt = new Date().toISOString(); post(`${base}/annotations/${a.id}/seen`, {}).catch(() => {}); refreshNew() }
  const title = document.querySelector('.sheet-title')
  title.innerHTML = `${fromList?.top != null ? `<button class="ann-back">${icon('arrow-left', { size: 16 })}${T('批注列表')}</button>` : ''}${comic ? viewer.badge(a) : ''}<span>${esc(where(a.section))}</span>`
  title.onclick = e => { if (e.target.closest('.ann-back')) showAnns(fromList.top) }
  sheetBody.innerHTML = `${comic ? '<div class="pin-view"></div>' : ''}${quoteRow(a)}
    ${a.note ? `<div class="talk" data-ann-note><div class="who">${nameHtml(a.author, a)}${moreadAi.toTag(a)} · ${fmtTime(a.createdAt)}</div><div class="md">${md(a.note)}</div></div>` : ''}
    ${a.replies.map(r => `<div class="talk" data-ann-reply><div class="who">${nameHtml(r.author, r)}${moreadAi.toTag(r)} · ${fmtTime(r.at)}</div>${pics(r.images)}<div class="md">${md(r.text)}</div></div>`).join('')}
    <div class="acts">${guestButton(a.id)}${swatches(S.prefs.colors).slice(0, 5).map(c => `<button class="sw${a.color === c.id ? ' on' : ''}" data-color="${c.id}" aria-label="${esc(c.title)}"><i style="background:${lineColor(c.id)}"></i></button>`).join('')}<span style="flex:1"></span><button class="ib" data-del aria-label="${T('删除')}">${icon('trash-2', { size: 20 }) || T('删除')}</button></div>`
  if (comic) viewer.preview(a,sheetBody.querySelector('.pin-view'))
  positionThread(sheetBody, title, previous, fromList?.hit)
  sheetBody.onclick = async e => {
    if (e.target.closest('[data-guests]')) return openGuests(base, realId(a.id), true)
    const color = e.target.closest('[data-color]')?.dataset.color
    try {
      if (color) { put(await write('ann~', 'PATCH', `${base}/annotations/${a.id}`, { color, style: 'highlight' }, { ...a, color, style: 'highlight' })); drawAnn(); viewer.refreshAnnotations() }
      else if (e.target.closest('[data-del]')) {
        const wasTmp = a.id.startsWith('tmp-')
        await write('ann-', 'DELETE', `${base}/annotations/${a.id}`, undefined, a)
        S.annotations = S.annotations.filter(x => x.id !== a.id)
        closeSheet(); viewer.refreshAnnotations(); dots()
        toast(T('已删除'), T('撤销'), async () => {
          try {
            const { id: _, ...body } = a
            // 还没发到电脑上的：重新加一条；删除还没补发的：取消删除就行
            put(undoDelete(`${base}/annotations/${a.id}`) ?? (wasTmp && realId(a.id) === a.id ? await write('ann+', 'POST', `${base}/annotations`, { section: a.section, quote: a.quote, pin:a.pin, cfi: a.cfi, style: a.style, color: a.color, note: a.note }, { ...body, id: tmpId() }) : await write('ann!', 'POST', `${base}/annotations/${a.id}/restore`, {}, a)))
            viewer.refreshAnnotations()
          } catch { offline() }
        })
      }
    } catch { offline() }
  }
}
const pics = images => (images ?? []).map(im => `<img class="att" loading="lazy" alt="${T('附图')}" src="${base}/attachments/${encodeURIComponent(im.id)}">`).join('')

// ---------- 伴读对话 ----------
const historyView = chatHistory(sheetBody, () => S.messages, drawChat)
const draft = chatDraft(id)
let sendingChat = false
function showChat(focus = false) {
  S.unread = false; dots()
  const el = openSheet({
    name: 'chat', tall: true,
    foot: `<button type="button" class="guest-open group-open" data-group></button><div class="cite" hidden></div><div class="ask"><textarea rows="1" data-mention placeholder="${TA('和 Claude 说点什么…')}"></textarea><button class="send" aria-label="${T('发送')}">${icon('arrow-right', { size: 20 })}</button></div>`,
    onClose: historyView.hide,
  })
  const ta = el.querySelector('textarea'), btn = el.querySelector('.send'), cite = el.querySelector('.cite')
  function drawCite() {
    const source = draft.get().cite
    cite.hidden = !source
    cite.innerHTML = source ? `<div class="q">${esc(where(source.section))} · ${esc(source.quote)}</div><button class="ib" aria-label="${T('不带这段')}">${icon('x', { size: 18 })}</button>` : ''
  }
  cite.onclick = e => { if (e.target.closest('button')) { draft.save(ta.value); drawCite() } }
  drawCite()
  ta.value = draft.get().text
  ta.oninput = () => draft.save(ta.value, draft.get().cite)
  btn.disabled = sendingChat
  btn.onclick = async () => {
    const current = draft.get()
    const text = ta.value.trim()
    if (sendingChat || (!text && !current.cite)) return
    sendingChat = btn.disabled = true
    try {
      const body = { text, audience: audience(), section: S.pos?.section, ...current.cite }
      const m = await write('ask', 'POST', `${base}/ask`, body, { ...body, id: tmpId(), role: 'user', at: new Date().toISOString() })
      if (!S.messages.some(x => x.id === m.id)) S.messages.push(m)
      if (draft.get() === current) {
        draft.save('')
        if (sheetName() === 'chat') {
          $('.sheet .ask textarea').value = ''
          $('.sheet .cite').hidden = true
        }
      }
      historyView.toLatest()
    } catch { offline() }
    finally {
      sendingChat = false
      if (sheetName() === 'chat') $('.sheet .send').disabled = false
    }
  }
  sheetBody.onclick = e => {
    const source = e.target.closest('[data-chat-source]')
    const follow = e.target.closest('[data-follow]')
    if (!source && !follow) return
    const m = S.messages[Number(source?.dataset.chatSource ?? follow.dataset.follow)]
    if (!m || !Number.isInteger(m.section)) return
    if (source) return jump(() => openSource(viewer, m, comic))
    const { section, quote, cfi, pin } = m
    draft.save(ta.value, { section, quote, cfi, pin })
    drawCite()
    ta.focus()
  }
  drawChat()
  if (focus === true) ta.focus()
}
// 伴读没开时，从手机上让电脑打开它（电脑上会弹出伴读窗口）
let startedAt = 0, startTimer
const startMs = () => moreadAi.duo() || moreadAi.defKey() === 'agy' ? 150000 : 90000   // Gemini 起得慢一些
const audience = () => groupAudience(S.status)
const starting = () => !S.status.online && Date.now() - startedAt < startMs()
async function startCompanion() {
  startedAt = Date.now()
  if (sheetName() === 'chat') drawChat()
  clearTimeout(startTimer)
  try {
    const r = await post('/api/companion/launch')
    if (!r.ok) throw new Error(r.error || T('没能启动'))
    // 连上时电脑会推送；一直没连上就说一声
    startTimer = setTimeout(async () => {
      S.status = await api('/api/status').catch(() => S.status)
      if (!S.status.online) toast(T('伴读还没连上。可能电脑上有窗口在等你确认，也可以再试一次'), null, null, 8000)
      if (sheetName() === 'chat') drawChat()
    }, startMs() + 1000)
  } catch (e) {
    startedAt = 0
    e.status ? toast(e.message) : offline()
    if (sheetName() === 'chat') drawChat()
  }
}
addEventListener('events-back', () => { startedAt = 0; resync() })   // 推送断过又接上：补取这段时间的
onHostChange(s => { startedAt = 0; if (s?.reader) resync() })
/** 双伴读时面板标题下的小字：谁正在说，否则谁在线 */
function duoState(busy) {
  const d = S.status.duo
  if (d.speaking) return T('{name} 正在说…', { name: moreadAi.nameOf(d.speaking) })
  if (busy) return `${esc(busy.label)}…`
  return T('{name} 在线', { name: (d.companions ?? []).filter(c => c.online).map(c => moreadAi.nameOf(c.backend)).join(T('、')) })
}
function drawChat() {
  groupButton($('[data-group]'), S.status, true, base)
  $('.sheet .ask textarea').placeholder = S.status.group ? T('输入 @ 点名，不点名则依次回答') : TA('和 Claude 说点什么…')
  const away = net.offline || lately(), online = S.status.online && !away, { busy } = S.status
  const duo = S.status.duo?.enabled ? S.status.duo : null
  document.querySelector('.sheet-title').innerHTML = `<span>${esc(aiName())}</span><small>${online ? (duo ? duoState(busy) : busy ? `${esc(busy.label)}…` : T('在线')) : away ? T('没连上电脑') : starting() ? T('正在启动…') : T('离线')}</small>${!online && !away && S.status.canLaunch && !starting() ? `<button class="start-m">${duo || moreadAi.duo() ? T('和 Claude、Gemini 一起读〔手机按钮〕') : TA('和Claude一起读')}</button>` : '<span class="sp"></span>'}<button class="ib host" aria-label="${T('电脑：开关阅读器和伴读')}">${icon('monitor', { size: 20 })}</button>`
  document.querySelector('.sheet-title').onclick = e => { if (e.target.closest('.start-m')) startCompanion(); else if (e.target.closest('.host')) showHost() }
  historyView.render((list, start, atEnd) => {
    const last = list.at(-1)
    let html = list.map((m, i) => `<div data-chat-row="${start+i}" class="msg-m ${m.role === 'claude' ? '' : 'me'}"><div class="bub">${m.role === 'claude' && (duo || m.participant) ? `<div class="bub-who">${moreadAi.nameTag(m, m.persona ? `${esc(m.persona.name)} · ${moreadAi.who(m)}` : undefined)}${moreadAi.toTag(m)}</div>` : ''}${m.quote ? `<div class="q" data-chat-source="${start+i}">${esc(m.quote)}</div>` : ''}${pics(m.images)}<div class="md">${md(m.text ?? '')}</div></div><time>${fmtTime(m.at)}${sourceLinks(m, start+i, where, esc, comic)}</time></div>`).join('')
    || `<div class="empty-m">${TA('读到哪里想聊，就在下面说。长按正文选一段，可以带着原文问 Claude。')}</div>`
    if (atEnd && last?.role === 'user') html += `<div class="hint">${away ? T('没连上电脑，先存在手机里，连上后自动发') : S.status.group ? T('输入 @ 点名，不点名则依次回答') : online ? (duo?.speaking ? T('{name} 正在说…', { name: moreadAi.nameOf(duo.speaking) }) : TA('Claude 收到了，写好就回')) : starting() ? TA('正在电脑上启动，Claude 连上后就会看到') : TA('Claude 现在不在线，消息先留着，上线后会看到')}</div>`
    return html
  })
}

// ---------- 查找 ----------
function showSearch() {
  openSheet({ name: 'search', tall: true, title: `<input type="text" id="sq" inputmode="search" enterkeyhint="search" style="flex:1;font-size:16px;font-weight:400;border-radius:12px;padding:10px 14px;min-width:0" placeholder="${T('在书中查找')}">` })
  const q = $('#sq')
  q.value = S.lastQ ?? ''
  q.focus()
  const run = async () => {
    const v = S.lastQ = q.value.trim()
    if (!v) return
    q.blur()
    sheetBody.innerHTML = `<div class="empty-m">${T('正在查找…')}</div>`
    try {
      const r = await api(`${base}/search?q=${encodeURIComponent(v)}`)
      if (sheetName() !== 'search') return
      S.hits = [...r.exact.map(h => ({ ...h, exact: true })), ...r.related]
      sheetBody.innerHTML = S.hits.map((h, i) => `<button class="li" data-h="${i}"><small>${esc(where(h.section))}${h.exact ? '' : ` · ${T('意思相近')}`}</small>${esc(h.context ?? h.text ?? '')}</button>`).join('') || `<div class="empty-m">${T('没有找到')}</div>`
    } catch { sheetBody.innerHTML = ''; offline() }
  }
  q.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) run() }
  sheetBody.onclick = e => {
    const h = S.hits?.[e.target.closest('[data-h]')?.dataset.h]
    if (h) jump(() => viewer.locate(h.section, h.exact ? S.lastQ : h.text.slice(0, 40), h.exact ? h.nth ?? undefined : undefined))
  }
  if (q.value) run()
}

// ---------- 显示 ----------
const THEMES = [['system', T('跟随系统'), 'linear-gradient(90deg,#fffdf8 50%,#242220 50%)'], ['light', T('浅色'), '#fffdf8'], ['sepia', T('米黄'), '#f1e7cf'], ['green', T('豆沙绿'), '#cde8d0'], ['dark', T('深色'), '#242220']]
function showLook() {
  openSheet({ name: 'look', title: T('显示〔面板〕') })
  const draw = () => {
    const groups = viewer.displayGroups().filter(g => !g.hidden && !['cols', 'width', 'spread'].includes(g.key) && !(g.key === 'flip'))
    const names = { flow: T('翻页方式'), scale: T('页面大小') }
    sheetBody.innerHTML = `<div class="opt"><div class="themes">${THEMES.map(([k, l, c]) => `<button data-theme="${k}" class="${moreadTheme.get() === k ? 'on' : ''}"><i style="background:${c}"></i>${l}</button>`).join('')}</div></div>
      <div class="opt"><label>${isPdf || comic ? T('缩放') : T('字号')}</label><div class="seg"><button data-zoom="-1" aria-label="${T('缩小')}">${icon(comic ? 'minus' : 'a-arrow-down', { size: 20 })}</button><button data-zoom="0">${T('默认')}</button><button data-zoom="1" aria-label="${T('放大')}">${icon(comic ? 'plus' : 'a-arrow-up', { size: 20 })}</button></div></div>
      <button class="li" data-look>${T('字体与布局')}</button>
      ${groups.map(g => `<div class="opt"><label>${g.title ?? names[g.key] ?? ''}</label><div class="${g.options.length > 3 ? 'many' : 'seg'}">${g.options.map(([v, l]) => `<button data-set="${g.key}" data-v="${v}" class="${g.value === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`).join('')}
      ${app ? `<div class="opt"><label>${T('音量键翻页')}</label><div class="seg">${[['0', T('关')], ['1', T('开')]].map(([v, l]) => `<button data-vol="${v}" class="${volumeKeys === (v === '1') ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="opt"><label>${T('没联网时也能读')}</label><div class="seg"><button data-keep id="keep">${keepText()}</button></div></div>` : ''}`
  }
  draw()
  sheetBody.onclick = e => {
    const b = e.target.closest('button')
    if (!b) return
    if ('look' in b.dataset) return openDeviceStyle()
    if (b.dataset.theme) moreadTheme.set(b.dataset.theme)
    else if (b.dataset.zoom) viewer.zoom(Number(b.dataset.zoom))
    else if (b.dataset.set) {
      viewer.setDisplay(b.dataset.set, b.dataset.v)
      if (b.dataset.set==='pins' && b.dataset.v==='add') { closeSheet(); menu(false); return }
    }
    else if (b.dataset.vol) { volumeKeys = b.dataset.vol === '1'; app.volume(volumeKeys); try { localStorage.setItem('m.volume', volumeKeys ? '1' : '0') } catch {} }
    else if ('keep' in b.dataset) return void toggleKeep()
    const top = sheetBody.scrollTop
    draw()
    sheetBody.scrollTop = top
  }
}
// 把这本书存到手机 / 从手机删掉（只删手机上的）
let keeping = null
const keepText = () => keeping ?? (savedBooks[id] ? T('已存到手机（{size}），点这里删掉', { size: mb(savedBooks[id]) }) : T('存到手机'))
const drawKeep = () => { const el = $('#keep'); if (el) el.textContent = keepText() }
async function toggleKeep() {
  if (keeping) return
  if (savedBooks[id]) { unsaveBook(id); return }
  keeping = T('正在存…'); drawKeep()
  try {
    await saveBook(id, (n, size) => { keeping = T('正在存 {n} / {size}', { n: mb(n), size: mb(size) }); drawKeep() })
    await keepForOffline(book)
    toast(T('存好了，没联网也能读'))
  } catch (e) { if (e.message !== 'removed') toast(T('没存成：{msg}', { msg: e.message })) }
  keeping = null; drawKeep()
}
onApp(e => { if (e.type === 'save' && e.id === id && e.state === 'removed') drawKeep() })
addEventListener('outbox-sent', () => {
  // 同一批补发可能刚提示了电脑上的新位置。保留「跳过去」等需要用户选择的操作。
  if (!$('.m-toast button')) toast(T('没联网时的进度和批注已经补上'))
  resync()
})
const themeColor = () => { $('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor }
addEventListener('moread-theme', () => setTimeout(themeColor))
themeColor()

// ---------- 伴读的动静 ----------
function dots() {
  $('#chatDot').hidden = !S.unread
  syncNew()
  $('#annDot').hidden = !newIds().size
  $('#aiName').textContent = aiName()
}
function refresh() {
  dots()
  const n = sheetName()
  if (n === 'chat') { S.unread = false; dots(); drawChat() }
  else if (n === 'one') drawAnn()
  else if (n === 'ann') { const y = sheetBody.scrollTop; drawAnns(); sheetBody.scrollTop = y }
}
let drawTimer
onServerEvent(async e => {
  if (e.type === 'status') {
    S.status = await api('/api/status')
    groupNames(S.status.group)
    moreadAi.apply(S.status)
    return refresh()
  }
  if (e.bookId !== id) return
  if (e.type === 'group-unavailable') return toast(T('点名的伴读当前不在，消息未转给其他人'))
  if (e.type === 'message') {
    if (!S.messages.some(m => m.id === e.item.id)) S.messages.push(e.item)
    if (e.item.role === 'claude' && sheetName() !== 'chat') {
      S.unread = true
      const t = e.item.text ?? ''
      toast(`${e.item.participant?.name ?? e.item.persona?.name ?? (moreadAi.duo() ? moreadAi.who(e.item) : aiName())}：${t.slice(0, 40)}${t.length > 40 ? '…' : ''}`, T('看看'), () => showChat(), 8000)
    }
    refresh()
  } else if (e.type === 'message-updated') {
    const i = S.messages.findIndex(m => m.id === e.item.id)
    if (i >= 0) S.messages[i] = e.item
  } else if (e.type === 'annotation' || e.type === 'annotation-deleted') {
    if (e.type === 'annotation') put(e.item)
    else S.annotations = await api(`${base}/annotations`)
    clearTimeout(drawTimer)
    drawTimer = setTimeout(() => viewer?.refreshAnnotations(), 150)
    refresh()
    if (e.quiet || e.type !== 'annotation' || annId === e.item.id) return
    const last = e.item.replies.at(-1), fresh = t => Date.now() - Date.parse(t) < 30000
    if (last?.author === 'claude' && fresh(last.at)) toast(TB('Claude 回复了你在{where}的批注', last, { where: where(e.item.section) }), T('看看'), () => showAnn(e.item.id, null, { hit: { field: e.item.replies.length - 1 } }))
    else if (e.item.author === 'claude' && !last && fresh(e.item.createdAt)) toast(TB('Claude 在{where}留了批注', e.item, { where: where(e.item.section) }), T('看看'), () => showAnn(e.item.id))
  } else if (e.type === 'bookmark') {
    S.k = await api(`${base}/knowledge`)
    overlay(id, { bookmarks: S.k.bookmarks })
    refreshBookmarks()
  } else if (e.type === 'reading') location.reload()
})

// ---------- 打开书 ----------

// 有的手机浏览器会在某一步一直没动静，也不报错：15 秒没进展就说清停在哪一步，并记到电脑的错误记录里
let stepTimer, frameAt = ''
const report = message => fetch('/api/errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, page: '/m/reader.html', where: `${book.format} ${id}`, stack: navigator.userAgent }) }).catch(() => {})
let fellBack = false
addEventListener('foliate-trace', ({ detail: { at, info } }) => {
  frameAt = [at, info].filter(Boolean).join(' ')
  if (at === 'no-load-event' && !fellBack) { fellBack = true; report(`phone chapter fallback: ${info}`) }
})
function step(label, code) {
  clearTimeout(stepTimer)
  if (!label) return
  stepTimer = setTimeout(() => {
    report(`phone open stalled at: ${code} ${frameAt}`)
    say(T('等了一阵没有进展，停在「{step}」这一步。可以再等等，或者重试。', { step: label }), true)
  }, 15000)
}

/** EPUB 要整本取回来才能翻。流量下、没下过的大书先问一句；下载时显示进度。PDF 只取看到的页，不走这里 */
async function fetchBook(knownHead) {
  if (app) return fetchViaApp()
  step(T('查看书的大小'), 'head')
  // 问不到大小就不问了，直接下载
  const head = knownHead ?? await fetch(`${base}/file`, { method: 'HEAD', signal: AbortSignal.timeout?.(8000) }).catch(() => null)
  const size = Number(head?.headers.get('content-length')) || 0
  const key = `m.got.${id}`, tag = head?.headers.get('etag') ?? String(size)
  let got = null
  try { got = localStorage.getItem(key) } catch {}
  if (size > 5e6 && got !== tag && navigator.connection?.type !== 'wifi') {
    step(null)
    wait.innerHTML = `<div>${T('这本书有 {size}，要先下载才能读。用流量的话会花掉这么多，在家里的 Wi-Fi 下打开更合适。', { size: mb(size) })}</div><button class="primary-m">${T('现在下载')}</button><button class="ghost-m">${T('返回书库')}</button>`
    await new Promise(res => { wait.querySelector('.primary-m').onclick = res; wait.querySelector('.ghost-m').onclick = () => { location.href = '/m/' } })
  }
  step(T('下载'), 'download')
  const res = await fetch(`${base}/file`)
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || res.status)
  wait.innerHTML = `<div></div><progress max="${size || 1}" value="0"></progress>`
  const chunks = [], text = wait.querySelector('div'), bar = wait.querySelector('progress')
  let n = 0
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value); n += value.length
    step(T('下载'), `download ${n}/${size}`)
    bar.value = n
    text.textContent = T('正在下载 {n} / {size}', { n: mb(n), size: mb(size) })
  }
  if (size && n !== size) throw new Error(T('下载中断了'))
  try { localStorage.setItem(key, tag) } catch {}
  say(T('正在打开…'))
  step(T('载入阅读程序'), 'import')
  return new File(chunks, 'book.epub', { type: 'application/epub+zip' })
}

/** 手机应用：直接存进手机，下次打开不用再下 */
async function fetchViaApp() {
  if (!savedBooks[id]) {
    if (net.offline) throw new Error(T('这本书还没存到手机，现在又连不上电脑'))
    const ask = book.size > 5e6 && app.metered()
    if (ask) {
      wait.innerHTML = `<div>${T('这本书有 {size}，要先下载才能读。用流量的话会花掉这么多，在家里的 Wi-Fi 下打开更合适。', { size: mb(book.size) })}</div><button class="primary-m">${T('现在下载')}</button><button class="ghost-m">${T('返回书库')}</button>`
      await new Promise(res => { wait.querySelector('.primary-m').onclick = res; wait.querySelector('.ghost-m').onclick = () => { location.href = '/m/' } })
    }
    wait.innerHTML = `<div>${T('正在打开…')}</div><progress max="1" value="0"></progress>`
    await saveBook(id, (n, size) => { wait.querySelector('progress').value = n / (size || 1); wait.querySelector('div').textContent = T('正在下载 {n} / {size}', { n: mb(n), size: mb(size) }) })
    say(T('正在打开…'))
    keepForOffline(book).catch(() => {})
  }
  step(T('载入阅读程序'), 'import')
  return new File([await (await fetch(`${base}/file`)).arrayBuffer()], 'book.epub', { type: 'application/epub+zip' })
}

const common = {
  onLink: jumps.jump,
  stage: $('#stage'), touch: true, initial: book.progress, typeset: S.foreign ? 'foreign' : 'zh',
  getAnnotations: () => S.annotations, isNewAnnotation: isNew, onRelocate: relocate, onSelect, onTap, onOffset,
  onAnnotationClick: (aid, rect) => { touched(); showAnn(aid, rect) },
  onHotkey: () => false, onWordDblClick: null, onGlossClick: null, getGlosses: () => null, keysBlocked: () => !!sheetName(),
  saveCfi: (aid, cfi) => post(`${base}/annotations/${aid}`, { cfi }, 'PATCH').catch(() => {}),
}
try {
  if (isPdf) {
    const ocr = book.ocr && book.ocr.stage !== 'none' ? await api(`${base}/ocr`).catch(() => ({})) : {}
    viewer = await (await import('/pdf-view.js')).createPdfViewer({ ...common, url: `${base}/file`, getOcrPage: n => ocr[n] })
  } else {
    const url = comic && !app ? `${base}/file` : await fetchBook()
    viewer = comic ? await (await import('./comic.js')).createComicViewer({ ...common, url, download:fetchBook, id, toast, initialOcr:book.comicOcr, action:toast, onPageNotes:()=>{ annList.reset(); S.annFilter='page'; showAnns() }, onCreate:composeNote })
      : await (await import('/epub-view.js')).createEpubViewer({ ...common, url, onStep: step })
  }
  step(null)
  wait.hidden = true
} catch (e) {
  step(null)
  say(T('打开失败：{msg}', { msg: esc(e.message) }), true)
  throw e
}
groupNames(S.status.group)
moreadAi.apply(S.status)
showPos()
dots()
if (net.offline) toast(T('没连上电脑，先用手机里存的。进度和批注连上后会自动补上'), T('知道了'), () => {}, 6000)
window.moreadViewer = () => viewer   // 自动化测试用
window.moreadTestAnns = list => { list.forEach(put); refresh(); refreshNew() }   // 同上
// 第一次用：说一下怎么操作
try { if (!comic && !localStorage.getItem('m.tip')) { localStorage.setItem('m.tip', '1'); toast(T('点两侧翻页，点中间打开菜单，长按选字'), T('知道了'), () => {}, 9000) } } catch {}
