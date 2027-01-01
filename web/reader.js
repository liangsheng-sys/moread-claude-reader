import { annotationList, replyDrafts, revealMatch, threadPosition, positionThread } from './m/annotation-list.js'
import { chatHistory, chatDraft, openSource, sourceLinks } from './m/chat-history.js'
import { openDeviceStyle } from './m/device-style.js'
import { marked } from '/vendor/marked/marked.esm.js'
import { icon } from './icons.js'
import { fillColor, lineColor, swatches } from './anchor.js'
import { createFiction, kindGroup, setKind, suggestKind } from './fiction.js'
import { initLang } from './lang.js'
import { initTts } from './tts.js'
import { onServerEvent } from './events.js'
import { estimate, fmtMinutes } from './eta.js'
import { attach, thumbsHtml } from './attach.js'
import { batchFirsts, batchLabel, newMarks } from '/new-marks.js'
import '/m/mention.js'
import { guestButton, openGuests, groupButton, groupAudience } from '/m/guests.js'

const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const md = s => marked.parse(esc(s), { breaks: true })
const inField = el => !!(el?.closest?.('textarea, input, select, [contenteditable]') || el?.isContentEditable)
const api = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) })
  if (!res.ok) throw new Error(`${res.status}`)
  return res.json()
}
const fmtTime = iso => {
  const d = new Date(iso), n = new Date()
  return d.toDateString() === n.toDateString() ? moreadLang.time(d) : moreadLang.dateTime(d)
}
const toast = text => {
  const el = document.createElement('div')
  el.className = 'toast'
  el.textContent = text
  document.body.append(el)
  setTimeout(() => el.remove(), 3200)
}

// 带按钮的轻提示（陪读没派出去时用）：停留久一点，连续几条合成一条
let actionToast = null
function toastActions(text, actions = [], ms = 8000) {
  actionToast?.el.remove()
  clearTimeout(actionToast?.timer)
  const el = document.createElement('div')
  el.className = 'toast'
  el.textContent = text
  for (const [label, fn] of actions) {
    const b = document.createElement('button')
    b.textContent = label
    b.onclick = () => { el.remove(); fn() }
    el.append(b)
  }
  document.body.append(el)
  actionToast = { el, timer: setTimeout(() => { el.remove(); actionToast = null }, ms) }
}
const toastAction = (text, label, fn) => toastActions(text, label ? [[label, fn]] : [])

const params = new URLSearchParams(location.search)
const id = params.get('id')
const base = `/api/books/${id}`
let book = await api(base)
document.title = `${book.title} · ${T('CC伴读')}`
$('#title').textContent = book.title
const isPdf = book.format === 'pdf'
const comic = ['cbz', 'cbr'].includes(book.format)

const tocTitleAt = s => book.toc.filter(t => t.section != null && t.section <= s).pop()?.title
const where = s => comic ? T('第{n}页', { n: s + 1 }) : isPdf ? T('第{n}页', { n: s }) : (tocTitleAt(s) ?? T('第{n}节', { n: s }))

// ---------- 第 n 遍（用户手动开启的正式重读，server/readings.js） ----------
const readingNo = () => book.reading?.n ?? 1
/** 这条批注是第几遍留下的：按每一遍的开始时间推算 */
function readingOfTime(iso) {
  const t = Date.parse(iso)
  let n = 1
  for (const r of book.reading?.past ?? []) if (r.endedAt && t >= Date.parse(r.endedAt)) n = Math.max(n, r.n + 1)
  return n
}
const readingTag = a => { if (readingNo() < 2 || !a.createdAt) return ''; const n = readingOfTime(a.createdAt); return n < readingNo() ? `<span class="old-tag" title="${esc(T('第 {n} 遍读的时候留下的', { n }))}">${T('第 {n} 遍', { n })}</span>` : '' }
let switching = false   // 正在开启 / 撤回第 n 遍：不再上报进度，马上重新打开
// 进度上报带上这一页打开时是第几遍；服务端发现已经换了一遍就丢掉这次上报（返回 stale），这一页重新打开
const readingStamp = () => ({ reading: readingNo(), readingSince: book.reading?.startedAt ?? null })
function reopenForReading() {
  if (switching) return
  switching = true
  clearTimeout(progressTimer); clearTimeout(offsetTimer)
  location.href = `/reader.html?id=${encodeURIComponent(id)}`
}
function askReread() {
  const n = readingNo() + 1
  toastActions(book.finished ? T('开始第 {n} 遍：从头读起，目录和随读段评按这一遍重新算，以前的批注照样显示。', { n }) : T('还没读完。开始第 {n} 遍会回到开头、章节从头算；这一遍读到哪会记在纪念页，批注都在。', { n }),
    [[T('开始第 {n} 遍', { n }), startReread], [T('算了'), () => {}]], 20000)
}
async function startReread() {
  switching = true
  clearTimeout(progressTimer); clearTimeout(offsetTimer)
  const r = await api(`${base}/reread`, { method: 'POST', body: {} }).catch(() => ({ error: T('没能开启，这本书可能还没解析好') }))
  if (r.error) { switching = false; return toast(r.error) }
  location.href = `/reader.html?id=${encodeURIComponent(id)}&reread=${r.n}`
}
async function undoReread() {
  switching = true
  clearTimeout(progressTimer); clearTimeout(offsetTimer)
  const r = await api(`${base}/reread`, { method: 'DELETE' }).catch(() => ({ error: T('已经读了一阵子，不能撤回了') }))
  if (r.error) { switching = false; return toast(r.error) }
  location.href = `/reader.html?id=${encodeURIComponent(id)}`
}

// PDF 书：伴读消息、笔记里的「第 N 页」「p.N」「pN」变成能点的链接（代码、已有链接里的不动）
// 列举「第 75、80、102 页」「75、80、102页」：每个数字各是一个链接。没有「第」时只认「几个数字用顿号 / 逗号 / 和 隔开、紧跟『页』」，不误伤普通数字
const PAGE_RE = /(?<![\p{N}.])(第\s*)?(\d{1,5}(?:\s*(?:[、,，]|和|及|与)\s*\d{1,5})+)\s*页|第\s*(\d{1,5})\s*(?:[-–~～至到]\s*\d{1,5}\s*)?页|(?<![\p{L}\p{N}_])p(?:\.\s?)?(\d{1,5})(?![\p{L}\p{N}_])/gu   // i18n-ignore
function linkPages(html) {
  const total = book.sectionCount ?? Infinity
  const t = document.createElement('template')
  t.innerHTML = html
  const walker = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT)
  const nodes = []
  for (let n; (n = walker.nextNode());) if (!n.parentElement?.closest('a, code, pre')) nodes.push(n)
  const mk = (page, text) => {
    const a = document.createElement('a')
    a.className = 'pagelink'
    a.href = '#'
    a.dataset.page = page
    a.title = T('跳到第 {page} 页', { page })
    a.textContent = text
    return a
  }
  for (const n of nodes) {
    const text = n.nodeValue
    const frag = document.createDocumentFragment()
    let last = 0
    for (const m of text.matchAll(PAGE_RE)) {
      if (m[2]) {
        // 列举：逐个数字做链接，最后一个连「页」一起
        const nums = [...m[2].matchAll(/\d+/g)].map(x => ({ page: Number(x[0]), at: x.index, len: x[0].length }))
        if (nums.some(x => !(x.page >= 1 && x.page <= total))) continue
        const start = m.index + (m[1]?.length ?? 0)
        let pos = m.index
        nums.forEach((x, i) => {
          const from = start + x.at
          const to = i === nums.length - 1 ? m.index + m[0].length : from + x.len
          frag.append(text.slice(last, i === 0 ? m.index : from))
          if (i === 0 && m[1]) frag.append(m[1])
          frag.append(mk(x.page, text.slice(from, to)))
          last = to
          pos = to
        })
        continue
      }
      const page = Number(m[3] ?? m[4])
      if (!(page >= 1 && page <= total)) continue
      frag.append(text.slice(last, m.index), mk(page, m[0]))
      last = m.index + m[0].length
    }
    if (last) { frag.append(text.slice(last)); n.replaceWith(frag) }
  }
  return t.innerHTML
}
const mdp = s => isPdf || comic ? linkPages(md(s)) : md(s)

const settingsRes = await api('/api/settings')
const S = {
  sumHistOpen: false, sumHist: null,   // 学习摘要的历史版本（点「历史 N」才取）
  annotations: await api(`${base}/annotations`),
  notes: await api(`${base}/notes`),
  messages: await api(`${base}/messages`),
  k: await api(`${base}/knowledge`),
  status: await api('/api/status'),
  colors: settingsRes.settings.highlightColors ?? [],
  showModel: settingsRes.settings.companion?.showModel !== false,
  newMark: settingsRes.settings.newMark ?? { enabled: false },
  newSince: settingsRes.newMarkSince ?? new Date().toISOString(),
  sidebarPrefs: settingsRes.settings.sidebar ?? {},
  batchPrefs: settingsRes.settings.annotationBatch ?? { sidebarDivider: true, markOnPage: false },
  expanded: new Set(),   // 侧栏「批注」页里展开了讨论的卡片
  replyOpen: new Set(),  // 展开的卡片里打开了回复框的
  drafts: replyDrafts(id),
  ocrLayer: book.ocr && book.ocr.stage !== 'none' ? await api(`${base}/ocr`) : {},
  companion: await api(`${base}/companion`).catch(() => null),
  pos: book.progress,
  furthest: book.furthest,
  tab: 'toc',
  tocView: 'toc',
  annFilter: comic ? 'page' : 'all',
  favSort: 'pos',
  termQuery: '',
  search: { q: '', result: null, loading: false },
  selection: null,
  unread: false,
}
try {
  S.tab = localStorage.getItem('moread.tab') || 'toc'
  S.tocView = localStorage.getItem('moread.tocView') || 'toc'
} catch {}

const panel = $('#panel')
const historyView = chatHistory(panel, () => S.messages, renderChat)
const draft = chatDraft(id)
// 小说：侧栏多一个「人物」页（web/fiction.js）
const fic = book.kind === 'fiction'
  ? createFiction({ base, book, api, esc, md, where, toastAction, request: t => request(t), rerender: () => S.tab === 'people' && renderPanel() })
  : null
if (fic) $('#tabs [data-tab=chat]').insertAdjacentHTML('beforebegin', `<button data-tab="people">${T('人物')}</button>`)
else if (S.tab === 'people') S.tab = 'toc'
const selbar = $('#selbar')
const pop = $('#popover')
let popId = null
let selPost

let viewer
let rawLocate // 不记「返回原处」的 locate：查找逐处跳的第二处起用
let lang // 读外文书：查词 / 词下注释 / 翻译（见 lang.js）

// ---------- 进度与阅读时长 ----------

// 剩余阅读时间：顶栏位置文字旁的一小段，点一下在「本章剩余 / 全书剩余 / 隐藏」之间循环（页码仍在左边，点它跳页）
const ETA_MODES = ['chapter', 'book', 'off']
let etaMode = 'chapter'
try { const m = localStorage.getItem('moread.etaMode'); if (ETA_MODES.includes(m)) etaMode = m } catch {}
function renderEta() {
  const el = $('#eta')
  if (!el || !S.pos) return
  const e = estimate({ ...book, format: isPdf ? 'pdf' : 'epub', furthest: Math.max(S.furthest ?? -1, S.pos.section) }, S.pos)
  if (!e) { el.hidden = true; return }
  el.hidden = false
  const tip = e.real ? T('按你读这本书的速度估算') : T('读得还不多，先按默认速度估算')
  if (etaMode === 'chapter') { el.textContent = e.chapterMin < 1 ? T('本章快读完了') : T('本章还剩约 {t}', { t: fmtMinutes(e.chapterMin) }); el.title = T('{tip}。点击切换：全书剩余 / 不显示', { tip }) }
  else if (etaMode === 'book') { el.textContent = e.bookMin < 1 ? T('全书快读完了') : T('全书还剩约 {t}', { t: fmtMinutes(e.bookMin) }); el.title = T('{tip}。点击切换：不显示 / 本章剩余', { tip }) }
  else { el.innerHTML = icon('timer', { size: 14 }); el.title = T('剩余时间已隐藏，点击显示本章剩余') }
  el.classList.toggle('off', etaMode === 'off')
}
$('#eta').onclick = () => {
  etaMode = ETA_MODES[(ETA_MODES.indexOf(etaMode) + 1) % ETA_MODES.length]
  try { localStorage.setItem('moread.etaMode', etaMode) } catch {}
  renderEta()
}

let progressTimer
function relocate(p) {
  if (!switching && Number.isInteger(p.section)) noteTimeSection(p.section)
  S.pos = { ...S.pos, ...p }
  if (comic) {
    viewer?.highlightIndex(panel)
    if (viewer && S.tab==='ann' && S.annFilter==='page') { renderPanel(); panel.scrollTop=0 }
  }
  $('#where').textContent = [p.tocLabel ?? (isPdf ? tocTitleAt(p.section) : ''), p.label].filter(Boolean).join(' · ')
  $('#progressBar i').style.width = `${Math.round((p.fraction ?? 0) * 100)}%`
  renderEta()
  hideSelbar()
  hidePopover()
  renderBookmarkButton()
  syncOrderBtn()
  noteMoveForBack()
  // 停留 1.5 秒才算「读到这里」，快速翻过的页不计入已读范围
  clearTimeout(progressTimer)
  clearTimeout(offsetTimer); offsetTimer = null
  if (switching) return
  progressTimer = setTimeout(() => {
    progressTimer = null
    // PDF：发出去时带上此刻的页内位置（停下来之后可能又在这一页里滚过）
    api(`${base}/progress`, { method: 'POST', body: { ...(S.pos.offset != null && S.pos.section === p.section ? { ...p, offset: S.pos.offset } : p), ...readingStamp() } }).then(r => {
      if (r.stale) return reopenForReading()
      if (r.finished) {
        book.finished = { at: new Date().toISOString(), by: 'auto' }
        renderFinished()
        celebrateFinished()
      } else if (r.partsDone?.length) celebratePart(r.partsDone[0])
    }).catch(() => {})
    if (S.furthest == null || p.section > S.furthest) S.furthest = p.section
    if (S.tab === 'toc' || S.tab === 'lang') renderPanel()
    if (fic && S.tab === 'people') fic.refresh().then(renderPanel)
  }, 1500)
}

// PDF 在同一页里滚动：只更新页内位置（不算翻页，不打断上面的 1.5 秒计时）
let offsetTimer
function onOffset(section, offset) {
  if (!S.pos || S.pos.section !== section || S.pos.offset === offset) return
  S.pos.offset = offset
  renderEta()
  if (progressTimer || switching) return // 翻页的那次保存还没发，发的时候会带上
  clearTimeout(offsetTimer)
  offsetTimer = setTimeout(() => {
    offsetTimer = null
    const { section, fraction, label, tocLabel, cfi, offset } = S.pos
    api(`${base}/progress`, { method: 'POST', body: { section, fraction, label, tocLabel, cfi, offset, ...readingStamp() } }).then(r => r.stale && reopenForReading()).catch(() => {})
  }, 1500)
}

// 「在读」：页面在前台、窗口有焦点、3 分钟内有过操作。切到别的程序、别的标签页、最小化都立刻不算，
// 只是鼠标从窗口上划过也不算（窗口没有焦点时的鼠标移动不记）。不算在读的时间另记为「开着没读」。
let lastActive = Date.now()
// 朗读（听书）：朗读中的时间一律记作「开着没读」，见下面 beat()
let tts = null
const focused = () => document.visibilityState === 'visible' && document.hasFocus()
// 按状态累计毫秒：每次状态可能变化（开始 / 暂停朗读、焦点、切到后台、有动作）时，把上一段按那一段的状态记进
// 「认真读」或「开着没读」，心跳时按累计值上报。朗读中不算认真读：挂着听无法确认用户在读，也不该把随读段评 /
// 分册读完的「读够时间」刷满；位置照常记（自动翻页会触发进度保存）。用户暂停朗读自己翻着读，就照常计时。
// 不按「心跳那一刻的状态」把整段归类：播放 0.4 秒、暂停 0.1 秒地来回切，也只有暂停的那些时间算认真读。
const acc = { active: 0, idle: 0 }
let accAt = Date.now()
const activeNow = () => focused() && Date.now() - lastActive < 3 * 60000 && !tts?.isPlaying()
let accActive = activeNow()
function accrue() {
  const now = Date.now()
  if (accActive) {
    const a = Math.max(0, Math.min(now, lastActive + 3 * 60000) - accAt)   // 3 分钟没动静之后的那部分不算
    acc.active += a
    acc.idle += now - accAt - a
  } else acc.idle += now - accAt
  accAt = now
  accActive = activeNow()
}
/** 取出累计的整秒（零头留到下次）；一次最多报 120 秒，多出来的（睡眠等）丢掉 */
function takeSecs(round = false) {
  accrue()
  const out = {}
  for (const k of ['active', 'idle']) {
    const s = round ? Math.round(acc[k] / 1000) : Math.floor(acc[k] / 1000)
    out[k] = Math.min(120, s)
    acc[k] = s > 120 ? 0 : Math.max(0, acc[k] - s * 1000)
  }
  return out
}
for (const ev of ['mousemove', 'keydown', 'wheel', 'pointerdown']) document.addEventListener(ev, () => { if (focused()) { if (!accActive) accrue(); lastActive = Date.now(); if (!accActive) accActive = activeNow() } }, { passive: true })
for (const ev of ['focus', 'blur']) addEventListener(ev, accrue)
document.addEventListener('visibilitychange', accrue)
// 这段时间是在哪一节读的：换节时先把上一节的时间结算掉（书单分册按节记读书时间，不能把在甲读的时间算给刚翻到的乙）
let timeSection = null
function beat({ settle = false } = {}) {
  accrue()
  if (settle && acc.active < 1000 && acc.idle < 1000) return
  const { active, idle } = takeSecs()
  const at = timeSection != null ? { activeSection: timeSection, ...readingStamp() } : {}
  // 书单里的分册读到结尾后还要认真读够时间才算读完，可能在心跳时才凑够
  const body = { ...(active > 0 && { activeSeconds: active, ...at }), ...((idle > 0 || !active) && { idleSeconds: idle }) }
  api(`${base}/progress`, { method: 'POST', body }).then(r => { if (r?.partsDone?.length) celebratePart(r.partsDone[0]) }).catch(() => {})
}
function noteTimeSection(section) {
  if (section === timeSection) return
  if (timeSection != null) beat({ settle: true })
  timeSection = section
}
setInterval(() => {
  // EPUB 的内容在 iframe 里，事件不冒泡到外层；iframe 有焦点时 document.hasFocus() 也为真
  if (!isPdf && focused()) for (const f of document.querySelector('foliate-view')?.renderer?.getContents?.() ?? []) if (f.doc?.hasFocus()) { if (!accActive) accrue(); lastActive = Date.now(); accActive = activeNow() }
  beat()
}, 30000)
// 离开阅读器（回书库、关标签页）时补报最后不到 30 秒，书库的「刚才读了多久」才对得上；
// 没在读（不在前台 / 好久没动 / 朗读中）的这一段补报成「开着没读」
addEventListener('pagehide', () => {
  if (comic && (progressTimer || offsetTimer) && !switching && viewer && S.pos) {
    clearTimeout(progressTimer)
    clearTimeout(offsetTimer)
    fetch(`${base}/progress`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...viewer.getPosition(), ...readingStamp(), leaving: true }) }).catch(() => {})
  }
  const { active, idle } = takeSecs(true)
  if (active < 1 && idle < 1) return
  const body = { ...(active > 0 && { activeSeconds: active, ...(timeSection != null && { activeSection: timeSection, ...readingStamp() }) }), ...(idle > 0 && { idleSeconds: idle }) }
  fetch(`${base}/progress`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {})
})

// ---------- 顶栏：书签 / 在线状态 / 主题 / 读完 ----------

function renderFinished() {
  const el = $('#finished')
  if (!el) return
  const f = book.finished
  el.innerHTML = f ? icon('check', { size: 14 }) + ' ' + T('已读完') : T('标记读完')
  el.classList.toggle('on', !!f)
  el.title = f ? (f.by === 'me' ? T('你标记于 {date}；重翻不会改掉。点击取消', { date: moreadLang.date(f.at) }) : T('读到正文结尾时自动标记于 {date}；重翻不会改掉。点击取消', { date: moreadLang.date(f.at) })) : T('没翻到最后一页也可以手动标记读完')
}
$('#finished').onclick = async () => {
  const was = !!book.finished
  const r = await api(`${base}/finished`, { method: 'POST', body: { on: !book.finished } })
  book.finished = r.finished || null
  renderFinished()
  if (!was && book.finished) celebrateFinished()   // 手动标记读完也和自动读完一样，问一句下一本
}

/** 读完时的提示：恭喜 + 纪念页 / 再读一遍；书单里后面还有下一本时加一个「下一本」（书库里有就直接打开，没有就去书单页那一项） */
function celebrateFinished() {
  const text = readingNo() > 1 ? T('读完了这本书 🎉 第 {n} 遍读完了。以后随便重翻不会改掉「已读完」', { n: readingNo() }) : T('读完了这本书 🎉 以后随便重翻不会改掉「已读完」')
  const actions = [[T('看看纪念页'), () => { location.href = `/book.html?id=${id}` }], [T('再读一遍（第 {n} 遍）', { n: readingNo() + 1 }), askReread]]
  api(`${base}/next-in-list`).catch(() => null).then(r => {
    if (r?.next) actions.unshift(nextAction(r.next))
    // 没有下一本：只有书单的主读全部读完了才说「书单读完了」
    toastActions(r?.listsDone?.length ? `${text} ${T('书单「{name}」也读完了。', { name: r.listsDone[0].name })}` : text, actions, 15000)
  })
}

/** 「下一本」按钮：书库里有就直接打开（下一本是合集里的一部分时跳到那一部分），没有就去书单页那一项 */
function nextAction(n) {
  if (!n.inLibrary) return [n.part ? T('下一本：《{book}》里的「{title}」（还不在书库里）', { book: n.bookTitle, title: n.title }) : T('下一本：《{title}》（还不在书库里）', { title: n.title }), () => { location.href = `/lists.html?id=${n.listId}` }]
  const url = `/reader.html?id=${encodeURIComponent(n.bookId)}${n.section != null ? `&section=${n.section}` : ''}`
  return [n.part ? T('下一本：《{book}》里的「{title}」，现在打开', { book: n.bookTitle, title: n.title }) : T('下一本：《{title}》，现在打开', { title: n.title }), () => { if (n.bookId === id && n.section != null) viewer.locate(n.section, ''); else location.href = url }]   // 同一本合集里的下一部分：原地跳过去
}

/** 书单里的一条是这本书的一部分（合集里的一篇 / 一册），读到那一部分结尾时：和读完整本书一样问一句下一本 */
function celebratePart(p) {
  toastActions(T('读完了《{book}》里的「{title}」 🎉', { book: p.bookTitle || book.title, title: p.title }), p.next ? [nextAction(p.next)] : [[T('看看书单'), () => { location.href = `/lists.html?id=${p.listId}` }]], 15000)
}

const bookmarkHere = () => S.k.bookmarks.find(b => b.section === S.pos?.section)
function renderBookmarkButton() {
  const on = !!bookmarkHere()
  $('#bookmark').innerHTML = icon('star', { size: 17, fill: on })
  $('#bookmark').title = on ? T('移除这里的书签（B）') : T('在这里加书签（B）')
}
$('#bookmark').onclick = async () => {
  if (!S.pos) return
  const b = bookmarkHere()
  if (b) await api(`${base}/bookmarks/${b.id}`, { method: 'DELETE' })
  else await api(`${base}/bookmarks`, { method: 'POST', body: { section: S.pos.section, cfi: S.pos.cfi, label: [S.pos.tocLabel ?? tocTitleAt(S.pos.section), S.pos.label].filter(Boolean).join(' · ') } })
  toast(b ? T('已移除书签') : T('已加书签'))
}

const waiting = new Set()   // 用户在 Claude 忙时发的消息 id（见 clearWaiting）
// 模型名：web/model-label.js（claude-opus-5-5 → Opus 5.5；gemini-4-hydrogen-medium → Hydrogen (Medium)）
const modelName = id => moreadModel.short(id)
/** 双伴读：顶栏两位各一个点；面板下方写谁正在说、然后轮到谁 */
function renderDuoStatus() {
  const d = S.status.duo, list = d.companions ?? []
  const nameOf = k => moreadAi.nameOf(k)
  const speaking = c => d.speaking === c.backend
  const doing = c => speaking(c) ? T('正在说') : c.busy?.label ?? (c.busy ? T('忙着') : T('在线'))
  delete $('#presence').dataset.model
  $('#presence').innerHTML = list.map(c => `<span class="who-pres by-${c.backend}${c.online ? '' : ' off'}" title="${esc(`${nameOf(c.backend)}${T('：')}${c.online ? doing(c) : T('离线')}${c.model && c.online && S.showModel ? ` · ${moreadModel.label(c.model)}` : ''}`)}"><span class="dot-status ${c.online ? (speaking(c) || c.busy ? 'busy' : 'on') : ''}"></span>${nameOf(c.backend)}</span>`).join('')
  const online = list.filter(c => c.online)
  if (!online.length || !(d.speaking || online.some(c => c.busy))) clearWaiting()
  $('#presence').title = ''
  const context = online.find(c => c.busy?.kind === 'context')
  const next = d.next && d.next !== d.speaking ? T('然后是 {name}', { name: nameOf(d.next) }) : ''
  $('#chatHint').textContent = d.speaking ? [T('{name} 正在说…', { name: nameOf(d.speaking) }), next].filter(Boolean).join(' · ')
    : context ? T('换书了，{name} 正在整理上下文', { name: nameOf(context.backend) })
    : S.status.group ? T('输入 @ 点名，不点名则依次回答')
    : online.length > 1 ? T('两位都在线，@ 可以点名')
    : online.length ? T('只有 {name} 在线', { name: nameOf(online[0].backend) }) : T('两位都不在线：下次在终端说话时 Claude 才会看到')
}
const audience = () => groupAudience(S.status)
function renderStatus() {
  groupButton($('[data-group]'), S.status, false, base)
  $('#chatInput').placeholder = S.status.group ? T('输入 @ 点名，不点名则依次回答') : TA('和 Claude 说点什么…（Ctrl+Enter 发送；可粘贴图片）')
  if (S.status.duo?.enabled) return renderDuoStatus()
  const online = S.status.online
  const busy = online && S.status.busy
  const label = !online ? TA('Claude 离线') : busy ? TA('Claude {label}…', { label: busy.label }) : S.status.model ? TA('Claude 在线 · {model}', { model: esc(modelName(S.status.model)) }) : TA('Claude 在线')
  $('#presence').innerHTML = `<span class="dot-status ${online ? (busy ? 'busy' : 'on') : ''}"></span>${label}`
  if (S.status.model && online) $('#presence').dataset.model = S.status.model; else delete $('#presence').dataset.model
  if (!busy || !online) clearWaiting()
  $('#presence').title = online
    ? `${S.status.model ? TA('伴读用的模型：{model}。', { model: S.status.model }) : ''}${TA('伴读模式已连接：提问会实时送达，Claude 也会主动陪读。今日主动批注 {n}/{max}', { n: S.status.annotations, max: S.status.annotationMax })}`
    : TA('用「和Claude一起读」启动后，提问会实时送达，Claude 也会主动陪读')
  $('#chatHint').textContent = S.status.group ? T('输入 @ 点名，不点名则依次回答') : busy?.kind === 'context' ? TA('换书了，Claude 正在整理上下文，现在发的消息等它回来就送到')
    : online ? TA('Claude 在线，会实时收到') : TA('Claude 不在伴读模式：下次在终端说话时才会看到')
}

const THEMES = [['system', icon('sun-moon', { size: 17 }), T('跟随系统')], ['light', icon('sun', { size: 17 }), T('浅色')], ['sepia', '●', T('米黄')], ['green', '●', T('豆沙绿')], ['dark', icon('moon', { size: 17 }), T('深色')]]
const THEME_COLOR = { sepia: '#c9a35a', green: '#6fae7a' }
function renderTheme() {
  const [, themeIcon, label] = THEMES.find(t => t[0] === moreadTheme.get()) ?? THEMES[0]
  $('#theme').innerHTML = themeIcon
  $('#theme').style.color = THEME_COLOR[moreadTheme.get()] ?? ''
  $('#theme').title = T('主题：{label}（点击切换）', { label })
}
$('#theme').onclick = () => {
  const i = THEMES.findIndex(t => t[0] === moreadTheme.get())
  moreadTheme.set(THEMES[(i + 1) % THEMES.length][0])
  renderTheme()
}
addEventListener('moread-theme', () => setTimeout(() => viewer?.refreshAnnotations(), 50))

// ---------- 侧栏 ----------

function setTab(tab) {
  if (tab !== 'chat') historyView.hide()
  if (tab !== 'ann') annList.hide()
  S.tab = tab
  try { localStorage.setItem('moread.tab', tab) } catch {}
  if (tab === 'chat') S.unread = false
  for (const b of $('#tabs').children) {
    b.classList.toggle('on', b.dataset.tab === tab)
    b.querySelector('.dot')?.remove()
    if (b.dataset.tab === 'chat' && S.unread) b.insertAdjacentHTML('beforeend', '<span class="dot"></span>')
  }
  $('#composer').hidden = tab !== 'chat'
  renderPanel()
}
$('#tabs').onclick = e => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) setTab(t) }
// 侧栏开 / 关跨会话记住（全局一份：这是读书习惯和屏幕大小决定的，不随书变）。
// 只记 ☰ 和 [ 这两个开关；为了查找、看目录临时打开的不算。窄屏时侧栏是浮层，一直默认收起、也不记
const side = $('#side')
const wide = () => innerWidth >= 860
const SIDE_KEY = 'moread.side'
function toggleSide() {
  side.hidden = !side.hidden
  if (wide() && !chromeOff) try { localStorage.setItem(SIDE_KEY, side.hidden ? 'closed' : 'open') } catch {}
}
const showSearch = () => {
  side.hidden = false
  setTab('search')
  setTimeout(() => { const i = $('#searchInput'); i?.focus(); i?.select() }, 0)
}
$('#toggleSide').onclick = toggleSide
$('#searchBtn').onclick = showSearch
if (!wide()) side.hidden = true
else try { if (localStorage.getItem(SIDE_KEY) === 'closed') side.hidden = true } catch {}

// ---------- 专注模式：顶栏、侧栏收起，只留书页 ----------
// 「Aa」里打开后，每次进书都先收起；不开时也能按 F 临时收起 / 展开。收起时鼠标移到窗口顶边，顶栏滑出来
const FOCUS_KEY = 'moread.focusMode'
let focusPref = 'off'
try { if (localStorage.getItem(FOCUS_KEY) === 'on') focusPref = 'on' } catch {}
let chromeOff = false, sideBeforeFocus = false
const header = $('header')
const peekStrip = document.createElement('div')
peekStrip.className = 'peek-strip'
document.body.append(peekStrip)
function setChrome(off) {
  if (off === chromeOff) return
  chromeOff = off
  if ($('#comicFocus')) $('#comicFocus').innerHTML = icon(off ? 'minimize' : 'maximize', {size:16})
  if (off) { sideBeforeFocus = !side.hidden; side.hidden = true }
  else side.hidden = !sideBeforeFocus
  document.body.classList.toggle('chrome-off', off)
  document.body.classList.remove('peek')
}
let peekTimer
const peek = on => {
  clearTimeout(peekTimer)
  if (on) return document.body.classList.add('peek')
  // 离开顶栏一会儿再收；「Aa」面板、跳页输入框开着、鼠标又回到顶栏时等一等
  const later = () => {
    peekTimer = setTimeout(() => {
      if (!chromeOff) return
      if (!$('#displayMenu').hidden || header.contains(document.activeElement) || header.matches(':hover')) return later()
      document.body.classList.remove('peek')
    }, 600)
  }
  later()
}
peekStrip.addEventListener('mouseenter', () => chromeOff && peek(true))
header.addEventListener('mouseenter', () => chromeOff && peek(true))
header.addEventListener('mouseleave', () => chromeOff && peek(false))
if (focusPref === 'on') {
  setChrome(true)
  // 每次打开浏览器后第一次进书提示一下怎么把顶栏叫回来
  try { if (!sessionStorage.getItem('moread.focusHint')) { sessionStorage.setItem('moread.focusHint', '1'); setTimeout(() => toast(T('专注模式：鼠标移到窗口顶边显示顶栏，按 F 展开顶栏和侧栏')), 800) } } catch {}
}

const KIND = { insight: T('理解'), struggle: T('困惑'), interest: T('兴趣'), habit: T('习惯'), milestone: T('进展') }
// x：那一条批注 / 回复 / 消息（双伴读时按它的 by 上色、定名字）。双伴读时没有具体作者的（摘要、记忆）用中性的头像
const avatar = (who, x) => who !== 'claude' ? `<span class="avatar me">${T('我')}</span>`
  : moreadAi.duo() && !x ? '<span class="avatar claude">AI</span>'
  : `<span class="avatar claude${moreadAi.cls(x)}"${moreadAi.duo() ? ` title="${moreadAi.who(x)}"` : ''}>${moreadAi.who(x)[0]}</span>`
const whoName = (who, x) => who === 'claude' ? moreadAi.who(x) : TA('我')
// 伴读写的东西上的模型名（小号灰字）；设置里关了「显示伴读使用的模型」、或旧数据没有 model 时不显示
const modelTag = (who, model) => who === 'claude' && model && S.showModel ? `<span class="model-tag" title="${esc(model)}">${esc(moreadAi.duo() ? moreadModel.short(model) : moreadModel.label(model))}</span>` : ''
// 伴读角色说的话（say 时伴读会话选了角色卡）：显示角色头像和名字；没有头像就显示名字的第一个字
const msgAvatar = m => m.persona ? `<span class="avatar claude persona${moreadAi.cls(m)}" title="${esc(m.persona.name)}">${esc([...m.persona.name][0] ?? 'C')}<img src="/api/personas/${encodeURIComponent(m.persona.id)}/avatar" alt="" onerror="this.remove()"></span>` : avatar(m.role, m)
// 收藏星标：默认鼠标移到那条消息 / 卡片上才显示没收藏的（已收藏的一直在），设置里可选常驻
document.documentElement.classList.toggle('star-hover', !S.sidebarPrefs.starAlways)
const star = (on, attr) => `<button class="star${on ? ' on' : ''}" ${attr} title="${on ? T('取消收藏') : T('收藏')}">${icon('star', { size: 14, fill: on })}</button>`
const readTo = s => S.furthest != null && s <= S.furthest
// 用户读到过（以前几遍也算）：大纲可见范围、搜索结果的「未读」用这个，重读时不把读过的内容当成没读
const knownTo = s => readTo(s) || (book.reading?.knownFurthest != null && s <= book.reading.knownFurthest)

function renderPanel() {
  const keepScroll = panel.scrollTop
  const render = {
    toc: renderToc, ann: renderAnnotations, fav: renderFavorites, notes: renderNotes, chat: renderChat, search: renderSearch,
    people: fic ? () => fic.render(panel) : null,
    lang: () => { lang.renderLangPanel(panel); lang.bindLangPanel(panel) },
  }[S.tab] ?? renderToc
  render()
  if (S.tab === 'ann') for (const id of S.replyOpen) cardAtt(id)
  if (S.tab !== 'chat' && (S.tab !== 'toc' || S.tocView !== 'toc')) panel.scrollTop = keepScroll
}

function renderToc() {
  const views = [['toc', T('目录')], ['outline', T('大纲')], ['terms', S.k.terms.length ? T('术语 {n}', { n: S.k.terms.length }) : T('术语')], ['marks', S.k.bookmarks.length ? T('书签 {n}', { n: S.k.bookmarks.length }) : T('书签')]]
  const head = `<div class="chips">${views.map(([k, l]) => `<button class="chip${S.tocView === k ? ' on' : ''}" data-tocview="${k}">${l}</button>`).join('')}</div>`
  const cur = S.pos?.section
  let body = ''
  if (S.tocView === 'toc' && comic && viewer && !book.tocUsable && book.tocSource !== 'claude') {
    body = viewer.pageIndex(S.k.bookmarks)
    body += (S.companion?.units ?? []).filter(u => u.state === 'missed' || u.state === 'queued').map(u=>missRow(u)).join('')
  } else if (S.tocView === 'toc') {
    const rebuild = `<button class="link-btn" data-request="toc">${TA('请 Claude 根据书里的目录页重建')}</button>`
    if (book.tocSource === 'claude') body += `<div class="toc-note">${TA('这是 Claude 根据书里印的目录页重建的目录。')}<button class="link-btn" data-restoretoc>${TA('恢复书自带的目录')}</button></div>`
    else if (!book.tocUsable) body += `<div class="toc-note">${book.toc.length ? TA('这本书自带的目录不能用来分章（比如每页一个书签），Claude 现在只能按每 10 页一段陪读。') : TA('这本书没有目录，Claude 现在只能按每 10 页一段陪读。')}${rebuild}</div>`
    if (!book.toc.length) body += book.tocUsable ? `<div class="empty">${T('这本书没有目录')}</div>` : ''
    else {
      // 同一个文件里有几个小节时，按阅读器认出的小节标题高亮，不能都算成最后一个
      const current = (!isPdf && book.toc.find(t => t.section === cur && t.title === S.pos?.tocLabel)) || book.toc.filter(t => t.section != null && cur != null && t.section <= cur).pop()
      const { rows, loose } = companionByRow()
      body += loose.map(missRow).join('')
      body += book.toc.map((t, i) => {
        const units = rows.get(i) ?? []
        const n = units.reduce((n, u) => n + (u.state === 'done' ? u.count : 0), 0)
        return `<div class="toc-item${t === current ? ' current' : ''}${t.section != null && readTo(t.section) ? ' read' : ''}" data-section="${t.section ?? ''}" data-toc="${esc(t.title)}" style="padding-left:${8 + t.depth * 14}px">${esc(t.title)}${n ? `<i class="cm" title="${esc(TA('Claude 随读留了 {n} 条批注', { n }))}"></i>` : ''}${isPdf && t.section ? `<span class="num">${t.section}</span>` : ''}</div>` +
          units.filter(u => u.state === 'missed' || u.state === 'queued').map(u => missRow(u, t.depth)).join('')
      }).join('')
    }
    if (!book.toc.length) body += companionByRow().loose.map(missRow).join('')
  } else if (S.tocView === 'outline') {
    const chapters = book.chapters.filter(c => knownTo(c.start))
    body = chapters.length ? chapters.map(c => {
      const o = S.k.outlines[c.start]
      return `<div class="outline"><div class="outline-title" data-section="${c.start}">${esc(c.title)}<span class="num">${isPdf ? c.start : ''}</span></div>${o
        ? `<ol>${o.points.map(p => `<li>${esc(p.text)}${p.quote ? `<details><summary>${T('依据')}</summary><div class="quote full" data-locate="${p.section ?? c.start}" data-quote="${esc(p.quote)}">${esc(p.quote)}</div></details>` : ''}</li>`).join('')}</ol>`
        : `<button class="link-btn" data-request="outline" data-start="${c.start}" data-title="${esc(c.title)}">${TA('请 Claude 写这一章的大纲')}</button>`}</div>`
    }).join('') : `<div class="empty">${TA('读过的章节会出现在这里，<br>Claude 可以为每章写要点大纲。')}</div>`
  } else if (S.tocView === 'terms') {
    const q = S.termQuery.trim().toLowerCase()
    const list = [...S.k.terms].sort((a, b) => (a.section ?? 0) - (b.section ?? 0))
      .filter(t => !q || [t.term, t.definition, ...t.aliases].some(x => x.toLowerCase().includes(q)))
    body = `<input type="text" id="termSearch" placeholder="${esc(T('搜索术语…'))}" value="${esc(S.termQuery)}" style="margin-bottom:10px">` +
      (list.length ? list.map(t => `<div class="card" data-locate="${t.section ?? ''}" data-quote="${esc(t.quote ?? '')}"><div class="head"><b style="color:var(--ink);font-size:14px">${esc(t.term)}</b>${t.aliases.length ? `<span>${esc(t.aliases.join(' / '))}</span>` : ''}<span style="flex:1"></span>${t.section != null ? `<span>${esc(where(t.section))}</span>` : ''}<button class="icon-btn" data-delterm="${t.id}" title="${T('删除')}" style="padding:0 4px">${icon('x', { size: 14 })}</button></div><div>${esc(t.definition)}</div></div>`).join('')
        : `<div class="empty">${S.k.terms.length ? TA('没有匹配的术语') : TA('术语表还是空的。<br>Claude 读完一章时会顺手整理新概念。')}</div>`) +
      `<button class="link-btn" data-request="terms">${TA('请 Claude 整理目前读过部分的术语')}</button>`
  } else if (S.tocView === 'marks') {
    const list = [...S.k.bookmarks].sort((a, b) => a.section - b.section)
    body = list.length ? list.map(b => `<div class="toc-item" data-bookmark="${b.id}"><span>${icon('star', { size: 14, fill: true })}</span><span style="flex:1">${esc(b.label || where(b.section))}</span><span class="num">${fmtTime(b.createdAt)}</span><button class="icon-btn" data-delbm="${b.id}" title="${T('删除')}" style="padding:0 4px">${icon('x', { size: 14 })}</button></div>`).join('')
      : `<div class="empty">${T('还没有书签。<br>点顶栏的 ☆ 在当前位置加书签。')}</div>`
  }
  panel.innerHTML = head + body + `<div class="hint" style="margin:14px 0 4px;text-align:center"><a href="/book.html?id=${id}" style="color:var(--ink-3)" title="${esc(T('读了多久、留下了什么、收藏'))}">${T('这本书的纪念页')} ${icon('arrow-right', { size: 13 })}</a></div>`
  if (comic && panel.querySelector('.comic-index')) viewer?.highlightIndex(panel)
  else if (S.tocView === 'toc') panel.querySelector('.current')?.scrollIntoView({ block: 'center' })
  const input = $('#termSearch')
  if (input) input.oninput = () => { S.termQuery = input.value; const pos = input.selectionStart; renderPanel(); const n = $('#termSearch'); n.focus(); n.setSelectionRange(pos, pos) }
}

// ---------- 陪读记录：每一段的随读段评状态 ----------

const REASON = { quick: TA('读得快，跳过了'), offline: TA('当时 Claude 不在线'), quota: TA('当天次数用完了'), unsent: TA('当时没派出去'), unknown: TA('没派出去') }
const unitLabel = u => isPdf ? (u.start === u.end ? T('第 {n} 页', { n: u.start }) : T('第 {a}–{b} 页', { a: u.start, b: u.end })) : T('「{title}」', { title: u.title })
// 精确到秒：四舍五入成分钟会出现「读了约 3 分钟，不到 3 分钟」
const dur = s => { s = Math.round(s); const m = Math.floor(s / 60), r = s % 60; return m ? (r ? T('{m} 分 {r} 秒', { m, r }) : T('{m} 分钟', { m })) : T('{r} 秒', { r }) }

/** 把每个单元挂到目录里它所在的那一条下面；目录前面的（或没有目录时）单独放。 */
function companionByRow() {
  const rows = new Map(), loose = []
  for (const u of S.companion?.units ?? []) {
    let best = -1
    book.toc.forEach((t, i) => { if (t.section != null && t.section <= u.start && (best < 0 || t.section >= book.toc[best].section)) best = i })
    if (best < 0) { if (u.state === 'missed' || u.state === 'queued') loose.push(u); continue }
    if (!rows.has(best)) rows.set(best, [])
    rows.get(best).push(u)
  }
  return { rows, loose }
}

function missRow(u, depth = 0) {
  const pad = `style="margin-left:${8 + depth * 14}px"`
  if (u.state === 'queued') return `<div class="toc-miss queued" ${pad}><span>${esc(unitLabel(u))} · ${TA('等 Claude 上线后补发')}</span><button class="x" data-dismiss="${u.start}" title="${TA('不用补了')}">${icon('x', { size: 13 })}</button></div>`
  const why = [
    u.reason === 'quick' && u.active != null ? (u.inferred ? T('认真读了 {a}，按当时的规则要 {b} 才算读完', { a: dur(u.active), b: dur(u.need) }) : T('认真读了 {a}，要 {b} 才算读完', { a: dur(u.active), b: dur(u.need) })) : '',
    u.at ? (u.inferred ? T('读完于 {t}', { t: fmtTime(u.at) }) : `${fmtTime(u.at)}`) : '',
    u.inferred ? T('从以前的记录推断') : '',
  ].filter(Boolean).join(' · ')
  return `<div class="toc-miss" ${pad} title="${esc(why)}"><span data-section="${u.start}" style="cursor:pointer">${esc(unitLabel(u))} · ${REASON[u.reason] ?? REASON.unknown}</span><button data-resend="${u.start}">${T('补发')}</button><button class="x" data-dismiss="${u.start}" title="${T('不用补了')}">${icon('x', { size: 13 })}</button></div>`
}

let resendAt = 0
async function resend(start) {
  resendAt = Date.now()
  const r = await api(`${base}/companion/resend`, { method: 'POST', body: { start } }).catch(() => ({ ok: false, error: T('没发出去，稍后再试') }))
  toast(r.ok ? TA('已请 Claude 补写这一段') : r.queued ? TA('Claude 现在不在线，上线后会自动补上') : r.reason === 'quota' ? TA('今天的段评次数用完了，明天再补') : r.error ?? TA('没发出去，稍后再试'))
}

async function refreshCompanion() {
  S.companion = await api(`${base}/companion`).catch(() => S.companion)
  if (S.tab === 'toc' && S.tocView === 'toc') renderPanel()
}

// 读的时候某段没派出去：轻提示一下，连着几段就合成一条
let missedRecent = []
function onMissed(m) {
  if (Date.now() - resendAt < 3000) return   // 刚点了补发：结果由补发自己提示
  if (Date.now() - (missedRecent.at(-1)?.t ?? 0) > 10000) missedRecent = []
  missedRecent.push({ ...m, t: Date.now() })
  if (missedRecent.length > 1) {
    return toastAction(T('有 {n} 段没派段评', { n: missedRecent.length }), T('查看'), () => { side.hidden = false; S.tocView = 'toc'; setTab('toc') })
  }
  const what = m.reason === 'quick' ? TA('{unit}读得快，没请 Claude 写段评', { unit: unitLabel(m) }) : TA('{unit}没派段评：{reason}', { unit: unitLabel(m), reason: { offline: TA('Claude 不在线'), quota: TA('今天的次数用完了') }[m.reason] ?? TA('没发出去') })
  toastAction(what, T('补发'), () => resend(m.start))
}

// ---------- 「新」批注：Claude 新留的批注、在任何批注下新写的回复 ----------
// 规则和手机版共用：/new-marks.js
const { isNew, newIds, sync: syncNewMarks } = newMarks({ list: () => S.annotations, prefs: () => S.newMark, since: () => S.newSince })
// 点开看过（条件 a）：记到服务端批注上，刷新、重开都还在
function markSeen(a) {
  if (!a || !S.newMark.clearOnOpen || !isNew(a)) return
  a.seenAt = new Date().toISOString()
  api(`${base}/annotations/${a.id}/seen`, { method: 'POST' }).catch(() => {})
  refreshNewMarks()
}
function refreshNewMarks() {
  if (!syncNewMarks()) return
  if (!isPdf) viewer?.refreshAnnotations()
  if (S.tab === 'ann') renderPanel()
}
// 「过 N 分钟消失」：每分钟看一眼
setInterval(() => { if (S.newMark.enabled && S.newMark.clearAfter) refreshNewMarks() }, 60000)

const isBatchFirst = a => !!a.taskId && S.batchPrefs.markOnPage && batchFirsts(S.annotations).get(a.taskId)?.id === a.id
// 讨论里的一条回复（文字 + 附图缩略图）
const replyRow = r => `<div class="reply" data-ann-reply>${avatar(r.author, r)}<div style="flex:1;min-width:0">${(moreadAi.duo() || r.participant) && r.author === 'claude' ? `<div class="model-line">${moreadAi.nameTag(r)} ${modelTag(r.author, r.model)}${moreadAi.toTag(r)}</div>` : modelTag(r.author, r.model) ? `<div class="model-line">${modelTag(r.author, r.model)}</div>` : ''}${r.text ? `<div class="md">${mdp(r.text)}</div>` : ''}${thumbsHtml(r.images, base)}</div></div>`
// 批注回复框的贴图：每个输入框一份，输入框重画后接回同一份
const replyAtts = new Map()
function replyAtt(key, ta, strip) {
  let a = replyAtts.get(key)
  if (a) a.bind(ta, strip)
  else replyAtts.set(key, a = attach({ textarea: ta, strip, base, toast }))
  return a
}
const cardAtt = annId => {
  const ta = panel.querySelector(`[data-replyfor="${annId}"]`)
  return ta && replyAtt('card:' + annId, ta, panel.querySelector(`[data-replystrip="${annId}"]`))
}

// 卡片展开后的样子（原地展开和「全部展开」共用）：完整原文、讨论、回复入口
const expandBody = a => {
  const mine = a.author === 'me'
  const more = `${a.replies.length || a.note ? `<button class="link-btn" data-export="${a.id}">${T('导出讨论')}</button>` : ''}<button class="link-btn" data-cardmore="${a.id}" title="${esc(T('打开批注面板：改颜色、删除、存为想法'))}">${T('更多…')}</button>`
  const replies = a.replies.length ? `<div class="fav-replies">${a.replies.map(replyRow).join('')}</div>` : ''
  const foot = S.replyOpen.has(a.id)
    ? `<div class="attach-strip" data-replystrip="${a.id}" hidden></div><textarea rows="2" data-mention data-replyfor="${a.id}" placeholder="${esc(mine ? TA('写点想法，或问问 Claude…（Ctrl+Enter 发送，可粘贴图片）') : TA('回复 Claude…（Ctrl+Enter 发送，可粘贴图片）'))}">${esc(S.drafts.get(a.id) ?? '')}</textarea><div class="card-actions">${guestButton(a.id)}${more}<span style="flex:1"></span><button class="btn" data-cardcancel="${a.id}">${TA('取消')}</button><button class="btn primary" data-cardsend="${a.id}">${mine ? TA('问 Claude') : TA('回复')}</button></div>`
    : `<div class="card-actions"><button class="link-btn" data-cardreply="${a.id}">${T('回复')}</button>${guestButton(a.id)}${more}<span style="flex:1"></span><button class="link-btn" data-cardfold="${a.id}">${T('收起')}</button></div>`
  return `<div class="card-expand">${replies}${foot}</div>`
}

// 「批注」页的筛选。双伴读时伴读那一项分成 Claude、Gemini 两项
const annList = annotationList({ body: panel, redraw: renderPanel, drafts: S.drafts, esc, name: whoName, fmtTime })
let shownAnns = []
const byFilter = a => S.annFilter==='page' ? viewer?.onPage(a) : S.annFilter === 'all' || (S.annFilter === 'me' || !moreadAi.duo() ? a.author === S.annFilter : a.author === 'claude' && moreadAi.speaker(a) === S.annFilter)
const filterChips = fresh => [...(comic ? [['page', T('本页')]] : []), ['all', TA('全部')], ['me', TA('我的')], ...(moreadAi.duo() ? [['claude', 'Claude'], ['agy', 'Gemini']] : [['claude', moreadAi.name()]]), ...(fresh.size ? [['new', `${T('新')} ${fresh.size}`]] : [])]
/** 这条批注里伴读最后写的那一句（批注本身或回复） */
const lastAi = a => a.replies.filter(r => r.author === 'claude').at(-1) ?? a
function renderAnnotations() {
  if (S.annFilter === 'agy' && !moreadAi.duo()) S.annFilter = 'all'
  const fresh = newIds()
  if (S.annFilter === 'new' && !fresh.size) S.annFilter = 'all'
  const list = annList.filter(S.annotations.filter(a => S.annFilter === 'new' ? fresh.has(a.id) : byFilter(a)))
  shownAnns = list
  const firsts = !annList.active && S.batchPrefs.sidebarDivider !== false ? new Set([...batchFirsts(list).values()].map(a => a.id)) : new Set()
  // 重画前记下回复框的焦点和光标，画完放回去（Claude 回复了、别的批注变了都会重画）
  const focus = document.activeElement?.dataset?.replyfor
  const caret = focus ? document.activeElement.selectionStart : 0
  const withReplies = list.filter(a => a.replies.length)
  const allOpen = withReplies.length > 0 && withReplies.every(a => S.expanded.has(a.id))
  const toggleAll = withReplies.length ? `<button class="link-btn" data-expandall="${allOpen ? 'fold' : 'open'}" title="${allOpen ? T('收起所有批注下的讨论') : T('展开所有批注下的讨论')}">${allOpen ? T('全部折叠') : T('全部展开')}</button>` : ''
  const pageTools = comic ? `<div class="comic-tools"><strong>${esc(S.annFilter==='page' ? S.pos?.label ?? '' : T('批注'))}</strong><span style="flex:1"></span><button class="link-btn" data-toggle-pins>${viewer?.pinsHidden()?T('显示批注'):T('隐藏批注')}</button><button class="link-btn" data-add-pin>${icon('plus',{size:15})} ${T('写批注')}</button></div>` : ''
  panel.innerHTML = pageTools + `<div class="chips ann-chips">${filterChips(fresh).map(([k, l]) => `<button class="chip${S.annFilter === k ? ' on' : ''}" data-filter="${k}">${l}</button>`).join('')}<span style="flex:1"></span>${toggleAll}</div>` +
    (list.length ? list.map(a => {
      const open = S.expanded.has(a.id)
      const isFresh = fresh.has(a.id)
      const newTip = a.author === 'claude' && !a.replies.some(r => r.author === 'claude') ? TB('Claude 新留的批注', a) : TB('Claude 新写了回复', lastAi(a))
      const divider = firsts.has(a.id) ? `<div class="batch-divider" title="${esc(TB('这一批批注是 Claude 同一次随读写的', a))}"><span>${esc(batchLabel(a))}</span></div>` : ''
      const excerpt = comic && !viewer.hasQuote(a) ? '' : `<div class="quote${open || S.expandAll ? ' full' : ''}" style="border-color:${lineColor(a.color)}">${esc(a.quote)}</div>`
      const preview = (!open || annList.active) && annList.preview(a)
      const latest = comic && !open && !preview && a.replies.length ? `<div class="comic-last">${esc(whoName(a.replies.at(-1).author,a.replies.at(-1)))} · ${esc(a.replies.at(-1).text || T('图片'))}</div>` : ''
      return divider + `<div class="card${isFresh ? ' is-new' : ''}${open ? ' open' : ''}" data-ann="${a.id}" data-section="${a.section}"><div class="head">${comic ? viewer?.badge(a) ?? '' : ''}${avatar(a.author, a)}${a.author === 'claude' ? moreadAi.nameTag(a) : ''}<span>${esc(where(a.section))}</span>${a.proactive ? `<span title="${esc(TB('Claude 主动留下的', a))}">· ${TA('随读')}</span>` : ''}${readingTag(a)}${isFresh ? `<span class="new-tag" title="${esc(newTip)}">${TA('新')}</span>` : ''}<span style="flex:1"></span>${a.replies.length ? `${icon('message-square', { size: 13 })} ${a.replies.length}` : ''}${star(a.favoritedAt, `data-favann="${a.id}"`)}</div>${modelTag(a.author, a.model) || moreadAi.toTag(a) ? `<div class="model-line">${modelTag(a.author, a.model)}${moreadAi.toTag(a)}</div>` : ''}${excerpt}${a.ocrUnmatched ? `<div class="hint" title="${esc(a.ocrQuote ?? a.quote)}">${TA('这一页的文字顺序调整过，这条划线在页面上对不上了，内容都还在')}</div>` : ''}${a.note && (open || !annList.active) ? `<div class="md" data-ann-note>${mdp(a.note)}</div>` : ''}${preview || latest}${open ? expandBody(a) : ''}</div>`
    }).join('')
      : annList.empty ? `<div class="empty">${annList.empty}</div>` : comic ? `<div class="empty">${T('点「写批注」，再点画面上的位置。')}</div>` : `<div class="empty">${TA('还没有批注。<br>选中文字就能划线，或者让 Claude 在书上留言。')}</div>`)
  if (focus) {
    const ta = panel.querySelector(`[data-replyfor="${focus}"]`)
    if (ta) { ta.focus(); ta.setSelectionRange(caret, caret) }
  }
}
// 弹窗和展开卡片共享文字。只有这次送出的内容仍在输入框时才清空。
const posting = new Set()
function updateDraft(id, text) {
  S.drafts.set(id, text)
  const card = panel.querySelector(`[data-replyfor="${id}"]`)
  if (card && card.value !== text) card.value = text
  if (popId === id && $('#replyInput').value !== text) $('#replyInput').value = text
}
async function submitAnnotation(id, input, att, { note, compose = false, card = false } = {}) {
  if (!input || posting.has(id)) return
  const raw = input.value, text = raw.trim()
  if (!text && !att?.count()) return input.focus()
  posting.add(id)
  updateDraft(id, raw)
  if (compose) popCompose = false
  try {
    if (att?.pending()) {
      await att.wait()
      const current = card ? panel.querySelector(`[data-replyfor="${id}"]`) : popId === id && $('#replyInput')
      if (!current || current.value !== raw) return
    }
    const images = att?.ready() ?? []
    if (!text && !images.length) return
    if (note) {
      await api(`${base}/annotations/${id}`, { method: 'PATCH', body: { note: note.note ? `${note.note}\n\n${text}` : text } })
    } else {
      await api(`${base}/annotations/${id}/replies`, { method: 'POST', body: { text, images, audience: audience() } })
      att?.removeSent(images)
      toast(S.status.group ? T('已发到讨论') : S.status.online ? TA('已发给 Claude') : TA('已发给 Claude，回终端说一声就行'))
    }
    if (S.drafts.get(id) === raw || (!text && !S.drafts.get(id))) {
      updateDraft(id, '')
      if (card && !att?.count()) S.replyOpen.delete(id)
      if (note && compose && popId === id) hidePopover()
    }
    if (S.tab === 'ann') renderPanel()
  } catch {
    if (compose && popId === id) popCompose = true
    toast(note ? T('没存上，写的字还留着，点开这条划线可以再存') : T('没发出去，再试一次'))
  } finally { posting.delete(id) }
}
function sendCardReply(annId) {
  return submitAnnotation(annId, panel.querySelector(`[data-replyfor="${annId}"]`), cardAtt(annId), { card: true })
}
panel.addEventListener('input', e => { const i = e.target.dataset?.replyfor; if (i) updateDraft(i, e.target.value) })
panel.addEventListener('keydown', e => {
  const i = e.target.dataset?.replyfor
  if (i && !e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendCardReply(i) }
})
syncNewMarks()

// 收藏：这本书里收藏的批注和伴读消息。点一条跳回原文；按书中位置或收藏时间排
function renderFavorites() {
  const items = [
    ...S.annotations.filter(a => a.favoritedAt).map(a => ({ kind: 'ann', item: a, section: a.section, at: a.favoritedAt })),
    ...S.messages.filter(m => m.favoritedAt).map(m => ({ kind: 'msg', item: m, section: m.section, at: m.favoritedAt })),
  ]
  items.sort(S.favSort === 'pos'
    ? (a, b) => (a.section ?? 1e9) - (b.section ?? 1e9) || a.at.localeCompare(b.at)
    : (a, b) => b.at.localeCompare(a.at))
  const sorts = `<div class="chips">${[['pos', T('按位置')], ['time', T('按收藏时间')]].map(([k, l]) => `<button class="chip${S.favSort === k ? ' on' : ''}" data-favsort="${k}">${l}</button>`).join('')}<span style="flex:1"></span><a class="link-btn" href="/favorites.html" title="${esc(T('所有书的收藏'))}">${T('全部书')}${icon('chevron-right', { size: 14 })}</a></div>`
  panel.innerHTML = sorts + (items.length ? items.map(({ kind, item: x, section }) => {
    const pos = section != null ? `<span>${esc(where(section))}</span>` : ''
    if (kind === 'ann') {
      return `<div class="card" data-ann="${x.id}" data-section="${x.section}"><div class="head"><span class="fav-tag">${T('批注')}</span>${avatar(x.author, x)}${x.author === 'claude' ? moreadAi.nameTag(x) : ''}${pos}<span style="flex:1"></span>${star(true, `data-favann="${x.id}"`)}</div><div class="quote" style="border-color:${lineColor(x.color)}">${esc(x.quote)}</div>${x.note ? `<div class="md">${mdp(x.note)}</div>` : ''}${x.replies.length ? `<div class="fav-replies">${x.replies.map(replyRow).join('')}</div>` : ''}</div>`
    }
    const jump = section != null ? (x.quote ? `data-locate="${section}" data-quote="${esc(x.quote)}"` : `data-section="${section}"`) : 'style="cursor:default"'
    return `<div class="card" ${jump}><div class="head"><span class="fav-tag">${T('对话')}</span>${msgAvatar(x)}${x.role === 'claude' ? moreadAi.nameTag(x) : ''}${pos}<span style="flex:1"></span>${star(true, `data-favmsg="${x.id}"`)}</div>${x.quote ? `<div class="quote">${esc(x.quote)}</div>` : ''}${x.text ? `<div class="md">${mdp(x.text)}</div>` : ''}${thumbsHtml(x.images, base)}</div>`
  }).join('') : `<div class="empty">${T('还没有收藏。<br>批注、伴读对话上的 ☆ 点一下，就会收在这里。')}</div>`)
}

function sumHistHtml() {
  if (!S.sumHist) return `<div class="sum-hist"><div class="muted">${T('读取中…')}</div></div>`
  const where = n => n == null ? '' : isPdf ? ` · ${T('覆盖到第 {n} 页', { n })}` : ` · ${T('覆盖到第 {n} 节', { n })}`
  return `<div class="sum-hist">${S.sumHist.map(v => `<div class="v"><div class="top"><span>${fmtTime(v.updatedAt)}${where(v.upto)} · ${T('{n} 字', { n: [...v.content].length })}${v.by === 'user' ? ` · ${T('你恢复的')}` : ''}</span><button class="btn" data-sumrestore="${v.i}">${T('恢复这版')}</button></div><details><summary>${T('展开内容')}</summary><div class="md" data-no-i18n>${mdp(v.content)}</div></details></div>`).join('')}</div>`
}
async function loadSumHist() {
  S.sumHist = (await api(`${base}/summary/history`).catch(() => ({ versions: [] }))).versions
}

function renderNotes() {
  const sum = S.k.summary
  const mems = S.k.memories
  panel.innerHTML = `<div style="display:flex;gap:6px;margin-bottom:10px"><button class="btn" id="newNote" style="flex:1">${icon('plus', { size: 14 })} ${T('写笔记')}</button><a class="btn" href="${base}/export.md" download title="${esc(T('导出这本书的摘要、大纲、术语、划线、笔记和对话'))}">${T('导出 Markdown')}</a></div><div id="noteForm"></div>` +
    (sum ? `<div class="card summary" style="cursor:default"><div class="head">${avatar('claude')}<b style="color:var(--ink)">${T('学习进度摘要')}</b><span style="flex:1"></span>${S.k.summaryHistoryCount ? `<button class="chip${S.sumHistOpen ? ' on' : ''}" data-sumhist style="margin-right:6px">${T('历史 {n}', { n: S.k.summaryHistoryCount })}</button>` : ''}<time>${fmtTime(sum.updatedAt)}</time></div><div class="md">${mdp(sum.content)}</div>${S.sumHistOpen ? sumHistHtml() : ''}</div>` : '') +
    (mems.length ? `<details class="card" style="cursor:default"><summary class="head" style="cursor:pointer">${avatar('claude')}<b style="color:var(--ink)">${TA('Claude 记住的 {n} 件事', { n: mems.length })}</b></summary>${[...mems].reverse().map(m => `<div class="mem"><span class="tag">${esc(KIND[m.kind] ?? m.kind)}</span>${esc(m.content)}<time> · ${fmtTime(m.createdAt)}</time></div>`).join('')}</details>` : '') +
    (S.notes.length ? [...S.notes].reverse().map(n => `<div class="card" style="cursor:default"><div class="head">${avatar(n.author, n)}<b style="color:var(--ink)">${esc(n.title || T('无题'))}</b><span style="flex:1"></span><time>${fmtTime(n.updatedAt)}</time></div><div class="md">${mdp(n.content)}</div></div>`).join('')
      : (sum ? '' : `<div class="empty">${TA('还没有笔记。<br>可以请 Claude 帮你做章节总结、知识点梳理或练习题。')}</div>`))
}

// 用户在 Claude 忙的时候发的消息：显示「写完就来」，Claude 回话了或不忙了就去掉
function clearWaiting(rerender = true) {
  if (!waiting.size) return
  waiting.clear()
  if (rerender && S.tab === 'chat') renderPanel()
}
function renderChat() {
  historyView.render((list, start) => list.length
    ? `<div class="chat">${list.map((m, i) => `<div data-chat-row="${start+i}" class="msg ${m.role === 'claude' ? 'claude' : 'me'}">${msgAvatar(m)}<div class="body">${(moreadAi.duo() || m.participant) && m.role === 'claude' ? `<div class="who">${moreadAi.nameTag(m, m.persona ? `${esc(m.persona.name)} · ${moreadAi.who(m)}` : undefined)}${moreadAi.toTag(m)}</div>` : m.persona ? `<div class="who">${esc(m.persona.name)}</div>` : ''}${m.quote ? `<div class="quote" data-chat-source="${start+i}">${esc(m.quote)}</div>` : ''}${thumbsHtml(m.images, base)}${m.text ? `<div class="md">${mdp(m.text)}</div>` : ''}<time>${fmtTime(m.at)}${sourceLinks(m, start+i, where, esc, comic)}</time>${modelTag(m.role, m.model)}${star(m.favoritedAt, `data-favmsg="${m.id}"`)}${waiting.has(m.id) ? `<div class="wait-hint">${TA('Claude 正在忙别的，写完就来')}</div>` : ''}</div></div>`).join('')}</div>`
    : comic ? `<div class="empty">${T('点「问这一页」框选画面，或点铅笔在图上写批注。')}</div>`
    : `<div class="empty">${TA('这里是你和 Claude 的伴读对话。<br>选中文字点「问 Claude」，或在下面直接留言。')}</div>`)
}

const LIST_MAX = 100 // 侧栏只列前 100 处；底部的逐处跳用全部命中
function renderSearch() {
  const { q, result, loading } = S.search
  const mark = (ctx, m) => esc(ctx).replace(esc(m), `<mark>${esc(m)}</mark>`)
  const cur = find.active && find.q === q ? find.i : -1
  const list = result?.exact.slice(0, LIST_MAX) ?? []
  panel.innerHTML = `<form id="searchForm" style="display:flex;gap:6px;margin-bottom:12px"><input type="text" id="searchInput" placeholder="${esc(T('在书中查找…（Enter 查找 / 下一处）'))}" value="${esc(q)}"><button class="btn primary">${T('查找')}</button></form>` +
    (loading ? `<div class="empty">${T('查找中…')}</div>` : !result ? `<div class="empty">${T('精确查找字词，同时按意思找相关段落。')}</div>` :
      `<div class="hint" style="margin-bottom:6px">${T('精确匹配 {n} 处', { n: result.total })}${result.total > list.length ? T('（列出前 {n} 处）', { n: list.length }) : ''}${list.length ? ` · ${T('Enter / Shift+Enter 在书里逐处跳')}` : ''}</div>` +
      list.map((h, i) => `<div class="hit${i === cur ? ' current' : ''}" data-hit="${i}"><span class="num">${esc(where(h.section))}${knownTo(h.section) ? '' : ` · ${T('未读')}`}</span>…${mark(h.context, h.match)}…</div>`).join('') +
      (result.related.length ? `<div class="hint" style="margin:14px 0 6px">${T('意思相关')}</div>` + result.related.map(r => `<div class="hit" data-locate="${r.section}" data-quote="${esc(r.text.slice(0, 20))}"><span class="num">${esc(where(r.section))}${knownTo(r.section) ? '' : ` · ${T('未读')}`}</span>${esc(r.text)}…</div>`).join('') : '') +
      `<button class="btn" id="askFind" style="margin-top:14px">${TA('没找到？让 Claude 找')}</button>`)
  const input = $('#searchInput')
  // 查过的词再按 Enter：跳到下一处（Shift+Enter 上一处），像浏览器的查找
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return
    if (find.hits.length && input.value.trim() === find.q) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1) }
  })
  $('#searchForm').onsubmit = async e => {
    e.preventDefault()
    const q = input.value.trim()
    if (!q) return
    S.search = { q, result: null, loading: true }
    renderPanel()
    try { S.search.result = await api(`${base}/search?q=${encodeURIComponent(q)}&max=1000`) } catch { toast(T('查找失败')) }
    S.search.loading = false
    openFind(q, S.search.result)
    renderPanel()
    $('#searchInput')?.focus()
  }
  // 记不清原话时：交给 Claude 按意思找（search_book / grep_book），找到后在伴读面板回复
  const ask = $('#askFind')
  if (ask) ask.onclick = () => request(`帮我在这本书里找：「${S.search.q}」。我记不清原话，可能是意思相近的说法。请用 search_book / grep_book 多换几种说法找，找到后用 say 告诉我在第几页 / 哪一节、附上原文；找不到就说没找到。`)   // i18n-ignore
}

// ---------- 书内查找：阅读区底部「‹ 3/17 ›」逐处跳（参考浏览器 / Readest 的查找条） ----------

const find = { active: false, q: '', hits: [], total: 0, i: -1, jumped: false }
const findBar = document.createElement('div')
findBar.className = 'find-bar'
findBar.hidden = true
findBar.innerHTML = `<span class="q"></span><button data-find="-1" title="${esc(T('上一处（Shift+Enter）'))}">${icon('chevron-left', { size: 14 })}</button><span class="n"></span><button data-find="1" title="${esc(T('下一处（Enter）'))}">${icon('chevron-right', { size: 14 })}</button><button data-find="close" title="${esc(T('关闭（Esc）'))}">${icon('x', { size: 14 })}</button>`
$('main').append(findBar)
findBar.addEventListener('mousedown', e => e.preventDefault()) // 别把书里当前命中的选区点掉
findBar.onclick = e => {
  const b = e.target.closest('[data-find]')?.dataset.find
  if (b === 'close') closeFind()
  else if (b) findStep(Number(b))
}
function renderFindBar() {
  findBar.hidden = !find.active
  if (!find.active) return
  findBar.querySelector('.q').textContent = find.q
  const more = find.total > find.hits.length ? '+' : ''
  findBar.querySelector('.n').textContent = find.i < 0 ? T('{n} 处', { n: `${find.hits.length}${more}` }) : `${find.i + 1}/${find.hits.length}${more}`
}
function openFind(q, result) {
  Object.assign(find, { active: !!result?.exact.length, q, hits: result?.exact ?? [], total: result?.total ?? 0, i: -1, jumped: false })
  if (result && !result.exact.length) find.active = false
  renderFindBar()
}
function closeFind() {
  if (!find.active) return
  find.active = false
  renderFindBar()
  viewer?.clearSelection()
  if (S.tab === 'search') panel.querySelectorAll('.hit.current').forEach(el => el.classList.remove('current'))
}
// 位置先后：PDF 按页，EPUB 按节；同一页 / 节里按第几处
const hitAfterHere = dir => {
  const s = S.pos?.section ?? 0
  if (dir > 0) { const i = find.hits.findIndex(h => h.section >= s); return i < 0 ? 0 : i }
  for (let i = find.hits.length - 1; i >= 0; i--) if (find.hits[i].section <= s) return i
  return find.hits.length - 1
}
function findGo(i) {
  if (!find.hits.length) return
  find.i = (i + find.hits.length) % find.hits.length
  const h = find.hits[find.i]
  // 第一次跳记下原处（Alt+← / 返回条回到查找前的地方），之后逐处跳不再一处处记
  ;(find.jumped ? rawLocate : viewer.locate)(h.section, h.match, h.nth ?? 0)
  find.jumped = true
  renderFindBar()
  if (S.tab === 'search' && !$('#side').hidden) {
    panel.querySelectorAll('.hit.current').forEach(el => el.classList.remove('current'))
    const el = panel.querySelector(`[data-hit="${find.i}"]`)
    if (el) { el.classList.add('current'); el.scrollIntoView({ block: 'nearest' }) }
  }
}
// 还没跳过：从当前位置往后（往前）找最近的一处
const findStep = dir => findGo(find.i < 0 ? hitAfterHere(dir) : find.i + dir)

async function request(text) {
  await api(`${base}/ask`, { method: 'POST', body: { text, section: S.pos?.section } })
  toast(S.status.online ? TA('已请 Claude 处理') : TA('已留言，下次在终端说话时 Claude 会看到'))
}

// 对话里的图加载完才有高度：伴读页保持滚在最底
// 没记宽高的老图载入后会变高：只在本来就停在底部附近时跟到底，往上翻看旧消息时不打扰
panel.addEventListener('load', e => { if (e.target.classList?.contains('att') && S.tab === 'chat' && panel.scrollHeight - panel.scrollTop - panel.clientHeight < e.target.offsetHeight + 80) panel.scrollTop = panel.scrollHeight }, true)
panel.addEventListener('click', async e => {
  const t = e.target
  const source = t.closest('[data-chat-source]')
  if (source) {
    const m = S.messages[Number(source.dataset.chatSource)]
    if (m && Number.isInteger(m.section)) {
      if (!wide()) side.hidden = true
      await openSource(viewer, m, comic)
    }
    return
  }
  const follow = t.closest('[data-follow]')
  if (follow) {
    const { section, quote, cfi, pin } = S.messages[Number(follow.dataset.follow)]
    if (chatAtt.source()) return toast(T('请先发送或移除已有附图'))
    saveDraft({ section, quote, cfi, pin })
    chatInput.focus()
    return
  }
  if (t.closest('[data-export]')) return openExport(t.closest('[data-export]').dataset.export)
  const pl = t.closest('.pagelink')
  if (pl) { e.preventDefault(); e.stopPropagation(); return viewer?.goTo(Number(pl.dataset.page) - Number(comic)) }
  if (fic && S.tab === 'people' && await fic.onClick(e)) return
  const hit = t.closest('[data-hit]')
  if (hit) {
    if (!find.active || find.q !== S.search.q) openFind(S.search.q, S.search.result)
    return findGo(Number(hit.dataset.hit))
  }
  const fa = t.closest('[data-favann]')
  if (fa) { e.stopPropagation(); return setFav('annotations', fa.dataset.favann, !S.annotations.find(a => a.id === fa.dataset.favann)?.favoritedAt) }
  const fm = t.closest('[data-favmsg]')
  if (fm) { e.stopPropagation(); return setFav('messages', fm.dataset.favmsg, !S.messages.find(m => m.id === fm.dataset.favmsg)?.favoritedAt) }
  const fs = t.closest('[data-favsort]')
  if (fs) { S.favSort = fs.dataset.favsort; return renderPanel() }
  const sh = t.closest('[data-sumhist]')
  if (sh) {
    S.sumHistOpen = !S.sumHistOpen
    if (S.sumHistOpen) { S.sumHist = null; renderPanel(); await loadSumHist() }
    return renderPanel()
  }
  const sr = t.closest('[data-sumrestore]')
  if (sr) {
    if (!confirm(T('把这一版恢复成当前的学习摘要？现在的这一版会留在历史里，不会丢。'))) return
    try { await api(`${base}/summary/restore`, { method: 'POST', body: { index: Number(sr.dataset.sumrestore) } }) } catch { return toast(T('没有成功')) }
    S.k = await api(`${base}/knowledge`)
    await loadSumHist()
    toast(T('已恢复这一版摘要'))
    return renderPanel()
  }
  if (t.closest('a[href]')) return
  if (comic && t.closest('[data-toggle-pins]')) return viewer.togglePins()
  if (comic && t.closest('[data-add-pin]')) { if (!wide()) side.hidden=true; return viewer.setDisplay('pins','add') }
  const ea = t.closest('[data-expandall]')
  if (ea) {
    const list = shownAnns.filter(a => a.replies.length)
    // 全部展开时没有讨论的卡片也显示完整原文
    S.expandAll = ea.dataset.expandall === 'open'
    for (const a of list) {
      if (ea.dataset.expandall === 'open') S.expanded.add(a.id)
      else { S.expanded.delete(a.id); S.replyOpen.delete(a.id) }
    }
    return renderPanel()
  }
  // 展开的卡片里：回复、更多（打开原来的面板）、收起；点在别处（选字、点输入框）不跳页也不收起
  const guest = t.closest('[data-guests]')
  if (guest) return openGuests(base, guest.dataset.guests)
  const cardBtn = t.closest('[data-cardreply],[data-cardmore],[data-cardfold],[data-cardsend],[data-cardcancel]')
  if (cardBtn) {
    const d = cardBtn.dataset
    if (d.cardreply) { S.replyOpen.add(d.cardreply); renderPanel(); return panel.querySelector(`[data-replyfor="${d.cardreply}"]`)?.focus() }
    if (d.cardcancel) { S.replyOpen.delete(d.cardcancel); S.drafts.set(d.cardcancel, ''); replyAtts.get('card:' + d.cardcancel)?.clear(); return renderPanel() }
    if (d.cardfold) { S.expanded.delete(d.cardfold); S.replyOpen.delete(d.cardfold); return renderPanel() }
    if (d.cardsend) return sendCardReply(d.cardsend)
    if (d.cardmore) {
      const card = cardBtn.closest('[data-ann]')
      return openAnn(d.cardmore, card.getBoundingClientRect())
    }
  }
  if (t.closest('.card-expand')) return
  const f = t.closest('[data-filter]')
  if (f) { S.annFilter = f.dataset.filter; panel.scrollTop = 0; return renderPanel() }
  const tv = t.closest('[data-tocview]')
  if (tv) { S.tocView = tv.dataset.tocview; try { localStorage.setItem('moread.tocView', S.tocView) } catch {} return renderPanel() }
  if (t.id === 'newNote') return noteForm()
  if (t.closest('[data-restoretoc]')) return api(`${base}/toc`, { method: 'DELETE' })
  const rs = t.closest('[data-resend]')
  if (rs) return resend(Number(rs.dataset.resend))
  const dm = t.closest('[data-dismiss]')
  if (dm) return api(`${base}/companion/dismiss`, { method: 'POST', body: { start: Number(dm.dataset.dismiss) } })
  const req = t.closest('[data-request]')
  if (req) {
    return request({
      outline: `请为「${req.dataset.title}」这一章写大纲（save_chapter_outline）。`,   // i18n-ignore
      terms: '请把我目前读过部分的重要术语整理进术语表（save_term）。',   // i18n-ignore
      toc: '这本书自带的目录不好用，请根据书里印的目录页重建目录（save_toc）。',   // i18n-ignore
    }[req.dataset.request])
  }
  const delterm = t.closest('[data-delterm]')
  if (delterm) { e.stopPropagation(); return api(`${base}/terms/${delterm.dataset.delterm}`, { method: 'DELETE' }) }
  const delbm = t.closest('[data-delbm]')
  if (delbm) { e.stopPropagation(); return api(`${base}/bookmarks/${delbm.dataset.delbm}`, { method: 'DELETE' }) }
  const bm = t.closest('[data-bookmark]')
  if (bm) {
    const b = S.k.bookmarks.find(x => x.id === bm.dataset.bookmark)
    return b && viewer?.goTo(!isPdf && !comic && b.cfi ? b.cfi : b.section)
  }
  if (t.closest('summary')) return
  const loc = t.closest('[data-locate]')
  if (loc && loc.dataset.locate !== '') return viewer.locate(Number(loc.dataset.locate), loc.dataset.quote)
  const ann = t.closest('[data-ann]')
  const sec = t.closest('[data-section]')
  // 设置里选了「原地展开」：「批注」页上有讨论的卡片在卡片里展开 / 收起，展开时照样翻到那一页
  const ca = ann && S.tab === 'ann' && S.annotations.find(x => x.id === ann.dataset.ann)
  const annHit = ca && annList.target(ca)
  if (ca && S.sidebarPrefs.cardExpand && ca.replies.length && S.annFilter !== 'new') {
    if (S.expanded.has(ca.id) && !annHit) { S.expanded.delete(ca.id); S.replyOpen.delete(ca.id); return renderPanel() }
    S.expanded.add(ca.id)
    if (S.drafts.get(ca.id)) S.replyOpen.add(ca.id)
    viewer?.goToAnn(ca)
    markSeen(ca)
    renderPanel()
    return revealMatch(panel, panel.querySelector(`[data-ann="${ca.id}"]`), annHit)
  }
  if (ann) return openAnn(ann.dataset.ann, ann.getBoundingClientRect(), annHit)
  if (sec && sec.dataset.section !== '') return !isPdf && sec.dataset.toc ? viewer?.goToToc(Number(sec.dataset.section), sec.dataset.toc) : viewer?.goTo(Number(sec.dataset.section))
})
/** 翻到批注那一处，再打开它（翻页会关掉弹窗，所以等翻完）。 */
async function openAnn(annId, rect, hit) {
  const a = S.annotations.find(x => x.id === annId)
  if (!a) return
  if (comic) {
    if (!wide()) side.hidden=true
    viewer.goToAnn(a)
    return showPopover(annId, rect, { hit })
  }
  await viewer?.goToAnn(a)
  setTimeout(() => showPopover(annId, rect, { hit }), 300)
}

// 收藏 / 取消收藏：服务端改完会推实时更新，侧栏、弹窗跟着刷新
async function setFav(coll, itemId, on) {
  try { await api(`${base}/${coll}/${itemId}/favorite`, { method: 'POST', body: { on } }) } catch { toast(T('没收藏成功，再试一次')) }
}

function noteForm() {
  $('#noteForm').innerHTML = `<div class="card" style="cursor:default"><input type="text" id="nfTitle" placeholder="${esc(T('标题'))}"><textarea id="nfBody" rows="5" placeholder="${esc(T('支持 Markdown'))}" style="margin-top:6px"></textarea><div style="display:flex;gap:6px;margin-top:6px;justify-content:flex-end"><button class="btn" id="nfCancel">${T('取消')}</button><button class="btn primary" id="nfSave">${T('保存')}</button></div></div>`
  $('#nfTitle').focus()
  $('#nfCancel').onclick = () => { $('#noteForm').innerHTML = '' }
  $('#nfSave').onclick = async () => {
    const content = $('#nfBody').value.trim()
    if (!content) return
    await api(`${base}/notes`, { method: 'POST', body: { title: $('#nfTitle').value.trim(), content } })
  }
}

const setChatPlaceholder = () => { $('#chatInput').placeholder = TA('和 Claude 说点什么…（Ctrl+Enter 发送；可粘贴图片）') }   // 静态 HTML 里的 placeholder 提取不到，这里包一层
setChatPlaceholder()
// 伴读的名字中途变了（这次快捷换了另一个后端）：不重载。静态文字 moreadAi 已就地重换；这里重画常驻元素，其余动态文字下次渲染时自然用新名字
window.addEventListener('moread:ai', () => {
  setChatPlaceholder()
  renderStatus()
  if (!panel.querySelector('textarea')?.value && !document.activeElement?.closest?.('#panel')) renderPanel()   // 正在写字时不重画，免得丢草稿
})
let sendingChat = false
async function openExport(key) {
  const { openDiscussionExport } = await import('./discussion-export.js')
  openDiscussionExport(book, S.messages, S.annotations, key)
}
$('#exportChat').onclick = () => openExport('chat')
const chatAtt = attach({ textarea: $('#chatInput'), strip: $('#chatStrip'), base, toast, onChange: source => {
  if (source) {
    const label = document.createElement('small')
    label.textContent = where(source.section) + ' · ' + (source.pin ? T('框选区域') : T('整页'))
    $('#chatStrip').append(label)
  }
} })
const chatInput = $('#chatInput')
const citeBox = document.createElement('div')
citeBox.className = 'chat-cite'
chatInput.before(citeBox)
function saveDraft(cite) {
  draft.save(chatInput.value, cite)
  citeBox.hidden = !cite
  citeBox.innerHTML = cite ? `<span>${esc(where(cite.section))} · ${esc(cite.quote)}</span><button aria-label="${T('不带这段')}">${icon('x', { size: 16 })}</button>` : ''
}
citeBox.onclick = e => { if (e.target.closest('button')) saveDraft(null) }
chatInput.value = draft.get().text
saveDraft(draft.get().cite)
chatInput.oninput = () => draft.save(chatInput.value, draft.get().cite)

async function sendChat() {
  if (sendingChat) return
  sendingChat = $('#chatSend').disabled = true
  try {
    await chatAtt.wait()
    const raw = chatInput.value, text = raw.trim()
    const images = chatAtt.ready(), source = chatAtt.source()
    const { cite } = draft.get()
    if (!text && !images.length && !cite) return
    const section = source?.section ?? cite?.section ?? S.pos?.section
    await api(`${base}/ask`, { method: 'POST', body: { text, images, audience: audience(), section, quote: cite?.quote, cfi: cite?.cfi, pin: source?.pin ?? cite?.pin } })
    if (chatInput.value === raw && draft.get().cite === cite) {
      chatInput.value = ''
      saveDraft(null)
    }
    chatAtt.removeSent(images)
    historyView.toLatest()
  } catch { toast(T('没发出去，再试一次')) }
  finally { sendingChat = $('#chatSend').disabled = false }
}
$('#chatSend').onclick = sendChat
chatInput.addEventListener('keydown', e => { if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendChat() })

// ---------- 选区工具条 ----------

const place = (el, rect, below = false) => {
  el.hidden = false
  const w = el.offsetWidth, h = el.offsetHeight
  let left = Math.min(Math.max(8, rect.left + (rect.right - rect.left) / 2 - w / 2), innerWidth - w - 8)
  let top = below || rect.top - h - 10 < 50 ? rect.bottom + 10 : rect.top - h - 10
  top = Math.min(top, innerHeight - h - 8)
  Object.assign(el.style, { left: `${left}px`, top: `${top}px` })
}
function showSelbar(sel) {
  S.selection = sel
  clearTimeout(selPost)
  // 告诉服务端当前选区，Claude 在终端里能直接看到
  selPost = setTimeout(() => api(`${base}/selection`, { method: 'POST', body: sel ? { section: sel.section, text: sel.text } : {} }).catch(() => {}), 400)
  if (!sel) return hideSelbar()
  hidePopover()
  selbar.innerHTML = `<div class="row">${swatches(S.colors).map(c => `<button class="sw" data-color="${c.id}" title="${esc(c.title)}" style="background:${fillColor(c.id).replace(/,\s*[\d.]+\)$/, ', .9)')}"></button>`).join('')}<span class="sep"></span><button class="icon-btn" data-act="wavy">${TA('波浪线')}</button><button class="icon-btn" data-act="note" title="${esc(TA('划线并写批注'))}">${TA('笔记〔划线并写批注〕')}</button>${lang?.buttons(sel) ?? ''}<button class="icon-btn" data-act="ask">${TA('问 Claude')}</button><button class="icon-btn" data-act="copy">${TA('复制')}</button></div>`
  place(selbar, sel.rect)
}
function hideSelbar() { selbar.hidden = true }
selbar.addEventListener('mousedown', e => { if (!e.target.closest('textarea')) e.preventDefault() })
selbar.addEventListener('click', async e => {
  const sel = S.selection
  if (!sel) return
  const color = e.target.closest('[data-color]')?.dataset.color
  const act = e.target.closest('[data-act]')?.dataset.act
  if (color || act === 'wavy') {
    await api(`${base}/annotations`, { method: 'POST', body: { section: sel.section, quote: sel.text, pin:sel.pin, cfi: sel.cfi, style: color ? 'highlight' : 'wavy', color: color ?? 'blue' } })
    viewer.clearSelection(); hideSelbar()
  } else if (act === 'note') {
    // 一步到位：按第一种颜色划线，直接打开批注输入框（参考 Kindle 的「笔记」）
    const item = await api(`${base}/annotations`, { method: 'POST', body: { section: sel.section, quote: sel.text, pin:sel.pin, cfi: sel.cfi, style: 'highlight', color: swatches(S.colors)[0]?.id ?? 'yellow' } })
    if (!S.annotations.some(a => a.id === item.id)) S.annotations.push(item)
    viewer.clearSelection(); hideSelbar()
    viewer.refreshAnnotations()
    showPopover(item.id, sel.rect, { compose: true })
  } else if (lang?.act(act, sel)) {
    viewer.clearSelection(); hideSelbar()
  } else if (act === 'copy') {
    await navigator.clipboard.writeText(sel.text).catch(() => {})
    toast(T('已复制')); hideSelbar()
  } else if (act === 'ask') {
    selbar.insertAdjacentHTML('beforeend', `<div class="ask"><div class="attach-strip" id="askStrip" hidden></div><textarea id="askInput" data-mention rows="2" placeholder="${esc(TA('想问什么？留空就是「帮我讲讲这段」（可粘贴图片）'))}"></textarea><div style="display:flex;justify-content:flex-end;gap:6px"><button class="btn primary" id="askSend">${TA('发给 Claude')}</button></div></div>`)
    selbar.querySelector('[data-act=ask]').disabled = true
    place(selbar, sel.rect)
    $('#askInput').focus()
    const input = $('#askInput'), button = $('#askSend')
    const askAtt = attach({ textarea: input, strip: $('#askStrip'), base, toast, onChange: () => {
      if (!selbar.hidden && input.isConnected) place(selbar, sel.rect)
    } })
    const send = async () => {
      if (button.disabled) return
      button.disabled = true
      try {
        await askAtt.wait()
        const text = input.value.trim()
        const images = askAtt.ready()
        await api(`${base}/ask`, { method: 'POST', body: { audience: audience(), section: sel.section, quote: sel.text, cfi: sel.cfi, pin:sel.pin, text, images } })
        askAtt.removeSent(images)
        if (!selbar.hidden && input.isConnected && input.value.trim() === text && !askAtt.count()) {
          viewer.clearSelection(); hideSelbar()
        }
        if (!side.hidden) { setTab('chat'); historyView.toLatest() }
        toast(S.status.group ? T('已发到讨论') : S.status.online ? TA('已发给 Claude') : TA('已发给 Claude，回终端说一声就行'))
      } catch { toast(T('没发出去，再试一次')) }
      finally { button.disabled = false }
    }
    button.onclick = send
    input.addEventListener('keydown', e => { if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send() })
  }
})

// ---------- 批注详情 / 讨论 ----------

// compose：刚用「笔记」划的线，输入框就是写批注（Ctrl+Enter 保存）；什么都没写就关掉，这条划线也不留
let popRect = null, popCompose = false, popHit = null
function showPopover(annId, rect, { compose, hit } = {}) {
  const a = S.annotations.find(x => x.id === annId)
  if (!a) return
  // 同一条批注重画（Claude 回复了、改了颜色）：输入框里写了一半的字和位置都留着
  const same = popId === annId && !pop.hidden
  const draft = same ? $('#replyInput')?.value ?? '' : S.drafts.get(annId)
  const hadFocus = same && document.activeElement?.id === 'replyInput'
  const caret = hadFocus && [document.activeElement.selectionStart, document.activeElement.selectionEnd]
  const previous = same && threadPosition(pop.querySelector('.thread-body'), pop.querySelector('.ann-latest'))
  if (!same) { popCompose = !!compose; popHit = hit }
  popRect = same && popRect ? popRect : rect
  popId = annId
  hideSelbar()
  markSeen(a)
  if (comic) { viewer.thread(annId); viewer.highlight(null) }
  const mine = a.author === 'me'
  const placeholder = esc(popCompose ? TA('写批注…（Ctrl+Enter 保存）') : mine ? TA('写点想法，或问问 Claude…') : TA('回复 Claude…（可粘贴图片）'))
  const right = popCompose
    ? `<button class="btn" data-reply>${TA('问 Claude')}</button><button class="btn primary" data-savenote>${TA('保存')}</button>`
    : `${mine ? `<button class="btn" data-savenote>${TA('存为想法')}</button>` : ''}<button class="btn primary" data-reply>${mine ? TA('问 Claude') : TA('回复')}</button>`
  pop.innerHTML = `<div class="head" style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--ink-3)">${comic?viewer.badge(a):''}${avatar(a.author, a)}<span class="who${a.author === 'claude' && moreadAi.duo() ? ` who-name${moreadAi.cls(a)}` : ''}">${whoName(a.author, a)}</span>${modelTag(a.author, a.model)}${moreadAi.toTag(a)}<span>${esc(where(a.section))} · ${fmtTime(a.createdAt)}</span>${readingTag(a)}<span style="flex:1"></span>${star(a.favoritedAt, 'data-favpop')}<button class="icon-btn" data-close-pin title="${T('关闭（Esc）')}">${icon('x',{size:16})}</button></div>
    <div class="thread-body">
    ${comic ? '<div class="pin-view"></div>' : ''}
    ${!comic || viewer.hasQuote(a) ? `<div class="quote full" style="border-color:${lineColor(a.color)}">${esc(a.quote)}</div>` : ''}
    ${a.note ? `<div class="md" data-ann-note>${mdp(a.note)}</div>` : ''}
    <div class="replies">${a.replies.map(replyRow).join('')}</div>
    </div><div class="thread-foot">
    <div class="attach-strip" id="replyStrip" style="margin-top:10px" hidden></div><textarea id="replyInput" data-mention rows="${popCompose ? 3 : 2}" style="margin-top:10px" placeholder="${placeholder}"></textarea>
    <div class="actions">${popCompose ? '' : guestButton(a.id)}${mine ? `${swatches(S.colors).map(c => `<button class="sw" data-recolor="${c.id}" title="${esc(c.title)}" style="width:16px;height:16px;border-radius:50%;border:0;background:${fillColor(c.id).replace(/,\s*[\d.]+\)$/, ', .9)')}"></button>`).join('')}<button class="icon-btn" data-del>${T('删除')}</button>` : ''}<span class="thread-buttons">${right}</span></div></div>`
  const thread = pop.querySelector('.thread-body')
  const input = $('#replyInput')
  input.value = draft
  input.oninput = () => updateDraft(annId, input.value)
  if (!popCompose) replyAtt('pop:' + annId, input, $('#replyStrip'))
  input.addEventListener('keydown', e => {
    if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); pop.querySelector(popCompose ? '[data-savenote]' : '[data-reply]')?.click() }
  })
  if (comic) viewer.preview(a,pop.querySelector('.pin-view'))
  // 从侧栏看讨论时沿用侧栏的空间。标题和输入框固定，只有讨论内容滚动。
  const r = side.getBoundingClientRect()
  const dock = wide() && !side.hidden && r.width >= 300 && (comic || (S.tab === 'ann' && a.replies.length > 0))
  pop.classList.toggle('pin-dock', dock)
  if (dock) {
    pop.hidden = false
    Object.assign(pop.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' })
  } else {
    pop.style.width = ''
    place(pop, popRect, true)
    if (comic) {
      const dot = [...document.querySelectorAll('.comic-dot')].find(el => el.ann.id === annId)
      const x = dot?.getBoundingClientRect().x ?? rect.left
      pop.style.left = (x > innerWidth / 2 ? 12 : Math.max(8, innerWidth - pop.offsetWidth - 12)) + 'px'
    }
  }
  positionThread(thread, pop.querySelector('.head'), previous, popHit)
  if (!same && !hit && comic && (a.replies.length || popCompose)) thread.scrollTop = thread.scrollHeight
  if (popCompose && !same) input.focus()
  else if (hadFocus) {
    input.focus({preventScroll:true})
    input.setSelectionRange(...caret)
  }
}
function hidePopover() {
  if (pop.hidden) return
  // 「笔记」打开的输入框：关掉时写了字就存下，什么都没写就当没划过
  if (popCompose) {
    const a = S.annotations.find(x => x.id === popId)
    const text = $('#replyInput')?.value.trim()
    if (a && text) submitAnnotation(a.id, $('#replyInput'), null, { note: a })
    else if (a && !a.note && !a.replies.length) api(`${base}/annotations/${a.id}`, { method: 'DELETE' }).catch(() => {})
  }
  if (comic) viewer.thread(null)
  pop.classList.remove('pin-dock')
  pop.style.width = ''
  popCompose = false
  pop.hidden = true; popId = null; popRect = null; popHit = null
}
async function deleteAnnotation(a) {
  popCompose = false
  await api(`${base}/annotations/${a.id}`, { method: 'DELETE' })
  hidePopover()
  // 撤销：服务端把删掉的批注留了一会儿，原样放回（同一个 id、批注、颜色、讨论都在）
  toastAction(a.note || a.replies.length ? T('已删除批注') : T('已删除划线'), T('撤销'), async () => {
    try { await api(`${base}/annotations/${a.id}/restore`, { method: 'POST' }) } catch { toast(T('删除太久了，没法撤销')) }
  })
}
pop.addEventListener('click', async e => {
  if (e.target.closest('[data-close-pin]')) return hidePopover()
  const pl = e.target.closest('.pagelink')
  if (pl) { e.preventDefault(); hidePopover(); return viewer?.goTo(Number(pl.dataset.page) - Number(comic)) }
  const a = S.annotations.find(x => x.id === popId)
  if (!a) return
  const text = $('#replyInput')?.value.trim()
  if (e.target.closest('[data-guests]')) return openGuests(base, a.id)
  if (e.target.closest('[data-favpop]')) return setFav('annotations', a.id, !a.favoritedAt)
  if (e.target.closest('[data-del]')) return deleteAnnotation(a)
  const rc = e.target.closest('[data-recolor]')?.dataset.recolor
  if (rc) await api(`${base}/annotations/${a.id}`, { method: 'PATCH', body: { color: rc, style: 'highlight' } })
  if (e.target.closest('[data-savenote]') && text)
    return submitAnnotation(a.id, $('#replyInput'), null, { note: a, compose: popCompose })
  if (e.target.closest('[data-reply]'))
    return submitAnnotation(a.id, $('#replyInput'), replyAtts.get('pop:' + a.id), { compose: popCompose })
})
document.addEventListener('mousedown', e => {
  if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('#imgBox')) hidePopover()
  if (!selbar.hidden && !selbar.contains(e.target)) hideSelbar()
})
document.addEventListener('keydown', e => { if (e.key === 'Escape') { hidePopover(); hideSelbar() } })

// ---------- 实时更新（Claude 留批注 / 说话 / 整理知识） ----------

// 打开时书还在解析（比如升级后重新读目录）：解析完把目录、章节补上。
// 监听注册前就解析完的话收不到通知，所以注册后也查一次。
let refetching = false
async function refetchIfParsing() {
  if (book.sectionCount != null || refetching) return
  refetching = true
  try {
    const fresh = await api(base)
    if (fresh.sectionCount == null) return
    book = { ...book, ...fresh, finished: book.finished }
    if (S.tab === 'toc') renderPanel()
    refreshCompanion()
  } finally { refetching = false }
}

let refreshTimer
const KNOWLEDGE = new Set(['outline', 'term', 'bookmark', 'summary', 'memory'])
onServerEvent(async e => {
  if (e.type === 'status') {
    S.status = await api('/api/status')
    moreadAi.apply(S.status)   // 名字跟着在线的伴读走：变了就就地更新（不重载，用户在读书），见下面的 moread:ai
    return renderStatus()
  }
  if (e.bookId !== id) return
  if (e.type === 'group-unavailable') return toast(T('点名的伴读当前不在，消息未转给其他人'))
  // 在书库 / 纪念页开启或撤回了第 n 遍：这一页的进度已经不对了，重新打开（不然翻一页就把旧进度写回去）
  if (e.type === 'reading') return reopenForReading()
  if (e.type === 'book') {
    if (e.ocr !== undefined) onOcrStatus(e.ocr)
    if (e.status?.stage === 'ready') refetchIfParsing()
    return
  }
  if (e.type === 'companion') {
    if (e.missed) onMissed(e.missed)
    return refreshCompanion()
  }
  if (e.type === 'toc') {
    book = { ...book, ...(await api(base)), finished: book.finished }
    toast(book.tocSource === 'claude' ? TA('Claude 重建了目录') : TA('已恢复书自带的目录'))
    if (S.tab === 'toc') renderPanel()
    return
  }
  if (e.type === 'annotation' || e.type === 'annotation-deleted') {
    S.annotations = await api(`${base}/annotations`)
    syncNewMarks()
    // 只是看过了 / 收藏了：重画就好，不弹提示
    if (e.quiet) {
      if (!isPdf) viewer.refreshAnnotations()
      if (popId === e.item?.id) showPopover(popId, pop.getBoundingClientRect())
      return setTab(S.tab)
    }
    S.status = await api('/api/status')
    if (e.item?.proactive) S.companion = await api(`${base}/companion`).catch(() => S.companion)
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => viewer.refreshAnnotations(), 100)
    if (e.type === 'annotation' && popId === e.item.id) showPopover(popId, pop.getBoundingClientRect())
    if (e.item?.author === 'claude' && !e.item.replies.length && Date.now() - Date.parse(e.item.createdAt) < 5000) toast(TB('Claude 在{where}留了批注', e.item, { where: where(e.item.section) }))
    // 只提示刚写的回复：存 CFI、改颜色等也会推这条更新，那时最后一条回复早就看过提示了
    else if (e.item?.replies?.at(-1)?.author === 'claude' && popId !== e.item.id && Date.now() - Date.parse(e.item.replies.at(-1).at) < 30000) {
      // 用户没在看这条：可能是段评时 Claude 回在了用户的划线下，给个入口跳过去
      const it = e.item
      toastAction(it.author === 'me' && !it.note ? TB('Claude 回复了你在{where}的划线', it.replies.at(-1), { where: where(it.section) }) : TB('Claude 回复了你在{where}的批注', it.replies.at(-1), { where: where(it.section) }), TA('看看'), () => {
        openAnn(it.id, { left: innerWidth / 2 - 160, right: innerWidth / 2 + 160, top: 120, bottom: 140, width: 320, height: 20 }, { field: it.replies.length - 1 })
      })
    }
  } else if (e.type === 'note') {
    S.notes = await api(`${base}/notes`)
    if (e.item.author === 'claude') toast(TB('Claude 写了笔记：{title}', e.item, { title: e.item.title }))
  } else if (e.type === 'message') {
    S.messages.push(e.item)
    if (e.item.role === 'user' && S.status.online && S.status.busy) waiting.add(e.item.id)
    else if (e.item.role === 'claude') waiting.clear()
    if (e.item.role === 'claude' && (S.tab !== 'chat' || $('#side').hidden)) {
      S.unread = true
      toast(TA('{name}：{text}', { name: e.item.participant?.name ?? e.item.persona?.name ?? (moreadAi.duo() ? moreadAi.who(e.item) : moreadAi.name()), text: `${e.item.text.slice(0, 40)}${e.item.text.length > 40 ? '…' : ''}` }))
    }
  } else if (e.type === 'message-updated') {
    const i = S.messages.findIndex(m => m.id === e.item.id)
    if (i >= 0) S.messages[i] = e.item
  } else if (e.type === 'fiction') {
    if (!fic) return
    await fic.refresh()
  } else if (KNOWLEDGE.has(e.type)) {
    S.k = await api(`${base}/knowledge`)
    if (e.type === 'summary' && S.sumHistOpen) await loadSumHist()
    renderBookmarkButton()
    if (e.type === 'outline') toast(TA('Claude 更新了章节大纲'))
  } else return
  setTab(S.tab)
})
refetchIfParsing()

// ---------- 扫描版：本机文字识别 ----------

let ocrSetup = null, setupTimer = null, setupAuto = false
const ocrHint = T('文字由本机的 RapidOCR 从扫描页识别，不联网、不上传；可能有个别错字。')
const ocrHintRunning = T('文字由本机的 RapidOCR 从扫描页识别，不联网、不上传；可能有个别错字。识别完的页已经可以选中、划线和查找。')
function renderOcr() {
  const o = book.ocr
  const el = $('#ocr')
  el.hidden = !o
  if (!o) return
  const stage = o.stage
  // 当前页是识别出的文字时，可以调整这一页的文字顺序（web/ocr-order.js）
  const orderBtn = `<button class="icon-btn" data-ocr="order" hidden title="${esc(T('这一页的文字顺序乱了（图上的字、图注、分栏插进正文）？自己理顺，或请 Claude 整理'))}">${T('本页文字顺序')}</button>`
  const doneTag = () => o.done ? `<span class="ocr-tag" title="${esc(ocrHint)}">${T('已识别 {done}/{total} 页', { done: o.done, total: book.sectionCount })}</span>` : `<span class="ocr-tag off" title="${esc(T('扫描版：页面只是图片，不能选中文字或查找'))}">${T('扫描版')}</span>`
  if (stage === 'done') el.innerHTML = `<span class="ocr-tag" title="${esc(ocrHint)}">${T('本机识别文字')}</span>${orderBtn}`
  else if (stage === 'running' || stage === 'queued') el.innerHTML = `<span class="ocr-tag" title="${esc(ocrHintRunning)}">${stage === 'queued' ? T('排队识别') : T('本机识别中 {done}/{total}', { done: o.done, total: o.total })}</span><button class="icon-btn" data-ocr="stop">${T('暂停')}</button>`
  else if (ocrSetup && !ocrSetup.ready) el.innerHTML = `${doneTag()}<button class="icon-btn" data-ocr="setup" title="${esc(T('要先装好本机的文字识别组件，才能把扫描页转成文字'))}">${ocrSetup.installing && !ocrSetup.installing.finished ? T('正在安装识别组件…') : T('安装文字识别组件')}</button>`
  else el.innerHTML = `${doneTag()}<button class="icon-btn" data-ocr="start" title="${esc(TA('用本机的文字识别把扫描页转成文字（不联网、不上传）。之后能查找、划线，Claude 也能直接读文字。'))}">${o.done ? TA('继续识别') : TA('识别文字（OCR）')}</button>${o.done ? orderBtn : ''}`
  syncOrderBtn()
}
// 只在本机识别出文字的页上出现（普通文字层 PDF、还没识别的页都没有）
function syncOrderBtn() {
  const b = document.querySelector('[data-ocr="order"]')
  if (b) b.hidden = !isPdf || !S.ocrLayer?.[S.pos?.section]?.length
}
let orderEditor = null
async function openOrderEditor() {
  orderEditor ??= (await import('./ocr-order.js')).createOcrOrderEditor({
    api, base, esc, toast, getViewer: () => viewer,
    afterSave: async () => {
      S.ocrLayer = await api(`${base}/ocr`)
      S.annotations = await api(`${base}/annotations`)
      viewer?.refreshOcr?.()
      setTab(S.tab)
    },
  })
  orderEditor.open(S.pos.section)
}
$('#ocr').onclick = async e => {
  const act = e.target.closest('[data-ocr]')?.dataset.ocr
  if (!act) return
  if (act === 'order') return openOrderEditor()
  if (act === 'setup') return toggleSetupPanel()
  e.target.disabled = true
  const res = await fetch(`${base}/ocr`, { method: act === 'start' ? 'POST' : 'DELETE' })
  if (!res.ok) toast((await res.json().catch(() => ({}))).error ?? T('操作失败'))
}
let ocrFetched = 0
async function onOcrStatus(o) {
  if (o?.stage === 'error' && o.error) toast(o.error)
  book.ocr = o ? { ...book.ocr, ...o } : book.ocr
  renderOcr()
  // 每多识别 10 页（或识别结束）就把新的文字层拿过来，翻到的页立刻能选中文字
  const done = o?.done ?? 0
  if (done - ocrFetched >= 10 || (o?.stage !== 'running' && done !== ocrFetched)) {
    ocrFetched = done
    S.ocrLayer = await api(`${base}/ocr`)
    viewer?.refreshOcr?.()
    syncOrderBtn()
    if (o?.stage === 'done') toast(TA('文字识别完成：现在可以查找、划线，Claude 也能直接读这本书了'))
  }
}
ocrFetched = Object.keys(S.ocrLayer).length

// ---------- 识别组件（Python + RapidOCR）缺失时的一键安装（server/ocr-setup.js） ----------
async function loadOcrSetup(fresh) {
  try { ocrSetup = await (await fetch(`/api/ocr/setup${fresh ? '?fresh=1' : ''}`)).json() } catch { return }
  renderOcr()
  renderSetupPanel()
  const inst = ocrSetup.installing
  if (inst && !inst.finished) { clearTimeout(setupTimer); setupTimer = setTimeout(() => loadOcrSetup(), 1500) }
  else if (inst?.stage === 'done' && setupAuto) {
    // 装好了：接着识别当前这本
    setupAuto = false
    $('#ocrSetup')?.remove()
    const res = await fetch(`${base}/ocr`, { method: 'POST' })
    toast(res.ok ? T('识别组件装好了，开始识别文字') : T('识别组件装好了，点「识别文字」开始'))
  }
}
function toggleSetupPanel() {
  if ($('#ocrSetup')) return $('#ocrSetup').remove()
  const el = document.createElement('div')
  el.id = 'ocrSetup'
  el.onclick = async e => {
    const act = e.target.closest('[data-s]')?.dataset.s
    if (act === 'close') return el.remove()
    if (act !== 'install') return
    setupAuto = true
    await fetch('/api/ocr/setup/install', { method: 'POST' })
    loadOcrSetup()
  }
  document.body.append(el)
  renderSetupPanel()
  loadOcrSetup(true)
}
const SETUP_STAGES = { check: T('检查环境'), python: T('正在安装 Python（需要联网，几分钟）'), locate: T('查找刚装好的 Python'), pip: T('正在下载并安装识别组件（需要联网，几分钟）'), verify: T('检查安装结果') }
function renderSetupPanel() {
  const el = $('#ocrSetup')
  if (!el || !ocrSetup) return
  const inst = ocrSetup.installing, cmd = esc(ocrSetup.manual ?? 'pip install rapidocr onnxruntime pypdfium2')
  const lines = inst?.lines?.length ? `<pre class="log">${esc(inst.lines.slice(-3).join('\n'))}</pre>` : ''
  let body
  if (ocrSetup.ready && inst?.stage !== 'done') body = `<p>${T('识别组件已经装好了。')}</p>`
  else if (ocrSetup.manualOnly) body = `<p>${T('请在终端安装 OCR 组件，再设置 ocr.python。')}</p><pre class="log">${cmd}</pre><p>config.local.json</p><pre class="log">{"ocr":{"python":"./.venv/bin/python"}}</pre>`
  else if (inst && !inst.finished) body = `<p class="stage"><span class="spin"></span>${SETUP_STAGES[inst.stage] ?? T('处理中')}</p>${lines}<p class="muted">${T('可以先关掉这个窗口继续读，装好后会提示。')}</p>`
  else if (inst?.stage === 'failed') body = `<p class="err">${T('没装成：{error}', { error: esc(inst.error) })}</p>${lines}<p class="muted">${T('也可以自己在命令行运行：')}<code>${cmd}</code></p><p class="row"><button class="btn primary" data-s="install">${T('再试一次')}</button></p>`
  else body = `<p>${T('扫描版要先装上本机的文字识别组件（RapidOCR），之后识别全程在本机，不联网、不上传。')}</p><p class="muted">${ocrSetup.python ? T('已找到 Python {version}，还缺 {missing}。', { version: esc(ocrSetup.python.version), missing: esc(ocrSetup.missing.join(', ')) }) : T('这台电脑还没有 Python，会先装 Python（约 30 MB）。')}${T('需要联网，大约下载 150 MB，几分钟。')}</p><p class="row"><button class="btn primary" data-s="install">${T('安装文字识别组件')}</button></p><p class="muted">${T('想自己装：')}<code>${cmd}</code></p>`
  el.innerHTML = `<div class="hd"><b>${T('安装文字识别组件')}</b><button class="icon-btn" data-s="close" title="${T('关闭')}">${icon('x', { size: 14 })}</button></div>${body}`
}
if (book.ocr && book.ocr.stage !== 'done' && isPdf) loadOcrSetup()

// ---------- 返回原处：程序性跳转（目录、查找、批注、书签、跳页……）前记下当前位置 ----------

const backStack = []
const backBar = document.createElement('button')
backBar.className = 'back-bar'
backBar.hidden = true
backBar.title = T('回到跳转前的位置（Alt+←）')
$('main').append(backBar)
let backShownAt = 0, backMoves = 0, backTimer
const posLabel = () => {
  const p = S.pos
  if (!p) return ''
  return [p.tocLabel ?? (isPdf ? tocTitleAt(p.section) : ''), comic ? where(p.section) : isPdf ? T('第{n}页', { n: p.section }) : `${Math.round((p.fraction ?? 0) * 100)}%`].filter(Boolean).join(' · ')
}
const samePlace = (a, b) => !!a && !!b && a.section === b.section &&
  (isPdf || comic ? Math.abs((a.offset ?? 0) - (b.offset ?? 0)) < 0.1 : a.cfi === b.cfi)
async function jump(fn) {
  const from = viewer.getPosition?.()
  const label = posLabel()
  const r = await fn()
  // 等位置稳定下来再比：真的挪了地方才记
  setTimeout(() => {
    if (!from || samePlace(from, viewer.getPosition?.())) return
    if (!samePlace(backStack.at(-1)?.pos, from)) backStack.push({ pos: from, label })
    if (backStack.length > 50) backStack.shift()
    showBack()
  }, 400)
  return r
}
function showBack() {
  const top = backStack.at(-1)
  if (!top) return
  backBar.innerHTML = icon('arrow-left', { size: 14 }) + ' ' + esc(T('回到 {label}', { label: top.label }))
  backBar.hidden = false
  backBar.classList.remove('fade')
  backShownAt = Date.now()
  backMoves = 0
  clearTimeout(backTimer)
  backTimer = setTimeout(hideBack, 20000)
}
// 淡出只是不显示了，栈还在，Alt+← 照样能回去
function hideBack(now = false) {
  if (backBar.hidden) return
  clearTimeout(backTimer)
  if (now) { backBar.hidden = true; return }
  backBar.classList.add('fade')
  backTimer = setTimeout(() => { backBar.hidden = true }, 400)
}
// 跳转之后又正常翻了几页，就不再提示
function noteMoveForBack() {
  if (!backBar.hidden && Date.now() - backShownAt > 800 && ++backMoves >= 3) hideBack()
}
function goBack() {
  const top = backStack.pop()
  if (!top) return
  hideBack(true)
  viewer.restore(top.pos)
}
backBar.onclick = goBack
// ---------- 快捷键 ----------
// EPUB 书页 iframe 里的按键不冒泡到外层，epub-view 的 onHotkey 会把它们转到这里，所以这里处理的键在书页里也管用。
// 单键（T / B / [ / F / ?）：焦点在输入框里、按着 Ctrl / Alt / ⌘ 时都不算
const CTRLF_KEY = 'moread.ctrlF' // book＝Ctrl+F 打开书内查找（默认）；native＝留给浏览器自带的查找
let ctrlF = 'book'
try { if (localStorage.getItem(CTRLF_KEY) === 'native') ctrlF = 'native' } catch {}
// Esc 先关浮层再关查找条：外层文档的 Esc 处理先于这里执行，所以在捕获阶段先记下按键那一刻有没有浮层
let escSnap = null
document.addEventListener('keydown', e => { if (e.key === 'Escape') escSnap = { e, open: overlaysOpen() } }, true)
const overlaysOpen = () => [pop, selbar, $('#displayMenu'), $('#dictcard'), helpBox].some(el => el && !el.hidden)
function hotkey(e) {
  if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return false
  const k = e.key
  const mod = e.ctrlKey || e.metaKey || e.altKey
  const field = inField(e.target)
  const done = fn => { e.preventDefault(); fn(); return true }
  // Alt+←：返回原处
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && k === 'ArrowLeft') {
    if (field || !backStack.length) return false
    return done(goBack)
  }
  // Ctrl+F：书内查找。已经在查找框里再按一次，交给浏览器自己的查找
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === 'f' || k === 'F')) {
    if (ctrlF !== 'book' || document.activeElement?.id === 'searchInput') return false
    return done(showSearch)
  }
  // 查找条开着：Enter / Shift+Enter（F3 / Shift+F3）逐处跳，Esc 关掉（先关别的浮层）
  if (find.active && !mod && !field) {
    if ((k === 'Enter' && !e.target.closest?.('button, a, summary')) || k === 'F3') return done(() => findStep(e.shiftKey ? -1 : 1))
    if (k === 'Escape' && !(escSnap?.e === e ? escSnap.open : overlaysOpen())) return done(closeFind)
  }
  if (k === 'Escape' && !helpBox.hidden) return done(() => { helpBox.hidden = true })
  if (mod || field || e.repeat) return false
  if (k === '?') return done(toggleHelp)
  if (e.shiftKey) return false
  const key = k.length === 1 ? k.toLowerCase() : k
  if (key === 't') return done(() => {
    if (!side.hidden && S.tab === 'toc' && S.tocView === 'toc') { side.hidden = true; return }
    side.hidden = false
    S.tocView = 'toc'
    setTab('toc')
  })
  if (comic && key==='h' && viewer && !overlaysOpen()) return done(()=>viewer.togglePins())
  if (comic && key==='n' && viewer && !overlaysOpen()) return done(()=>viewer.setDisplay('pins','add'))
  if (key === 'b') return done(() => $('#bookmark').click())
  if (key === '[' || key === '【') return done(toggleSide)
  if (key === 'f') return done(() => setChrome(!chromeOff))
  if (key === 'r') return done(() => tts ? tts.toggle() : null)
  return false
}
document.addEventListener('keydown', hotkey)

// 快捷键表（按 ?）。列的是阅读器里所有的快捷键，包括各自视图里的翻页键
const helpBox = document.createElement('div')
helpBox.className = 'help-box'
helpBox.hidden = true
document.body.append(helpBox)
const KEYS = () => [
  [T('翻页'), comic ? [
    ['← / →', T('按翻页方向切换书页')],
    [T('↓ / PageDown / 空格'), T('往下一屏，页底继续翻页')],
    [T('↑ / PageUp / Shift+空格'), T('往上一屏')],
    ['N', T('写批注')],
    ['H', T('隐藏批注')+' / '+T('显示批注')],
    [T('双击画面'), T('放大或还原，放大后可拖动'), true],
    [T('Ctrl + 滚轮'), T('以指针为中心缩放'), true],
    ['Alt+←', T('返回跳转前的位置')],
  ] : [
    [isPdf ? T('↓ / PageDown / 空格') : '→ / PageDown', isPdf ? T('往下一屏，这页看完了才到下一页（「Aa」里可改成按页）') : T('下一页')],
    [isPdf ? T('↑ / PageUp / Shift+空格') : '← / PageUp', isPdf ? T('往上一屏') : T('上一页')],
    ...(isPdf ? [['← / →', T('上一屏 / 下一屏；适合整页、双页时整页翻')]] : [[T('↓ / ↑ / 空格 / 滚轮'), T('翻页模式下也是翻页')]]),
    ['Alt+←', T('返回跳转前的位置')],
  ]],
  [T('查找'), [
    ['Ctrl+F', ctrlF === 'book' ? T('书内查找（在查找框里再按一次是浏览器查找）') : T('浏览器自带的查找')],
    ['Enter / Shift+Enter', T('查找后：下一处 / 上一处（F3 也行）')],
    ['Esc', T('关掉查找条、弹窗')],
  ]],
  [T('侧栏与界面'), [
    ['T', T('目录（再按一次收起）')],
    ['B', T('在这一页加书签 / 去掉书签')],
    ['[', T('打开 / 收起侧栏')],
    ['F', T('专注：收起 / 展开顶栏和侧栏')],
    ['R', T('朗读：开始 / 暂停 / 继续（先选中文字则从选中处读起）')],
    ['?', T('这张快捷键表')],
  ]],
  [T('写字的时候'), [
    ['Ctrl+Enter', T('发送消息、提问，保存批注')],
    [T('双击单词'), T('外文书里查词'), true],
  ]],
]
function renderHelp() {
  helpBox.innerHTML = `<div class="help-card" role="dialog" aria-label="${esc(T('快捷键'))}"><div class="help-head"><b>${T('快捷键')}</b><span style="flex:1"></span><button class="icon-btn" data-help="close" title="${esc(T('关闭（Esc）'))}">${icon('x', { size: 14 })}</button></div>` +
    KEYS().map(([title, rows]) => `<div class="help-title">${title}</div>` + rows.map(([k, d, plain]) => `<div class="help-row"><span class="keys">${plain ? esc(k) : k.split(' / ').map(x => `<kbd>${esc(x)}</kbd>`).join(' ')}</span><span>${esc(d)}</span></div>`).join('')).join('') +
    `<div class="help-title">${T('Ctrl+F 用来')}</div><div class="seg">${[['book', T('书内查找')], ['native', T('浏览器查找')]].map(([v, l]) => `<button class="${ctrlF === v ? 'on' : ''}" data-ctrlf="${v}">${l}</button>`).join('')}</div>` +
    `<div class="help-note">${T('单键快捷键在输入框里打字时不起作用。')}</div></div>`
}
function toggleHelp() {
  if (!helpBox.hidden) { helpBox.hidden = true; return }
  renderHelp()
  helpBox.hidden = false
}
helpBox.onclick = e => {
  const v = e.target.closest('[data-ctrlf]')?.dataset.ctrlf
  if (v) { ctrlF = v; try { localStorage.setItem(CTRLF_KEY, v) } catch {} return renderHelp() }
  if (e.target === helpBox || e.target.closest('[data-help=close]')) helpBox.hidden = true
}

// ---------- 跳页：点顶栏的位置文字，PDF 填页码，EPUB 填百分比 ----------

const whereEl = $('#where')
whereEl.title = isPdf || comic ? T('点击输入页码跳转') : T('点击输入百分比跳转')
whereEl.onclick = () => {
  if (!viewer || whereEl.hidden) return
  const box = document.createElement('span')
  box.className = 'jump-box'
  const total = viewer.total
  box.innerHTML = isPdf || comic
    ? T('第 {input} / {total} 页', { input: `<input type="number" min="1" max="${total}" value="${comic ? (S.pos?.section ?? 0) + 1 : S.pos?.section ?? 1}">`, total })
    : T('跳到 {input} %', { input: `<input type="number" min="0" max="100" step="any" value="${Math.round((S.pos?.fraction ?? 0) * 100)}">` })
  whereEl.hidden = true
  whereEl.after(box)
  const input = box.querySelector('input')
  input.focus()
  input.select()
  let closed = false
  const close = () => { if (closed) return; closed = true; box.remove(); whereEl.hidden = false }
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); close() }
    else if (e.key === 'Enter') {
      const v = Number(input.value)
      const empty = input.value.trim() === ''
      close()
      if (empty || !Number.isFinite(v)) return
      if (isPdf || comic) viewer?.goTo(Math.max(1, Math.min(total, Math.round(v))) - Number(comic))
      else viewer?.goToFraction(Math.max(0, Math.min(100, v)) / 100)
    }
  })
  input.addEventListener('blur', close)
}

// 阅读器放在最后创建：初始化时就会触发 relocate / 选区回调，用到上面声明的所有状态
// ---------- 阅读器 ----------

const stage = $('#stage')
const menu = $('#displayMenu')
stage.innerHTML = ''
lang = await initLang({ api, base, id, isPdf, S, toast, place, esc, md, getViewer: () => viewer, renderPanel: () => renderPanel() })
// 排版设置按书的语言分两套：学习语言为空（中文书）一套，外文书一套
const typesetKind = (await api(`${base}/lang`).catch(() => null))?.effective ? 'foreign' : 'zh'
const common = {
  stage,
  url: `${base}/file`,
  initial: book.progress,
  getAnnotations: () => S.annotations,
  isNewAnnotation: a => isNew(a),
  isBatchFirst,
  getOcrPage: n => S.ocrLayer[n],
  onRelocate: relocate,
  onSelect: showSelbar,
  onWordDblClick: s => { hideSelbar(); lang.onDblClick(s) },
  onGlossClick: (w, rect, context) => { hideSelbar(); lang.onGlossClick(w, rect, context) },
  getGlosses: () => lang.glossData(),
  onAnnotationClick: showPopover,
  onOffset,
  onHotkey: hotkey,
  // 查词卡片、批注弹窗、显示菜单开着时，空格和 ↑↓ 不翻页
  typeset: typesetKind,
  keysBlocked: () => [pop, $('#dictcard'), menu].some(el => el && !el.hidden),
  saveCfi: (annId, cfi) => api(`${base}/annotations/${annId}`, { method: 'PATCH', body: { cfi } }).catch(() => {}),
}
try {
  viewer = comic ? await (await import('./m/comic.js')).createComicViewer({ ...common, id, toast, initialOcr:book.comicOcr, action:toastAction,
    onPageNotes: () => { setChrome(false); side.hidden=false; annList.reset(); S.annFilter='page'; setTab('ann'); panel.scrollTop=0 },
    onZoom: z => { $('#zoomFit').textContent = Math.round(z*100)+'%' },
    onLanguage: () => lang.refreshLanguage(),
    onCreate: async sel => {
      try {
        const item = await api(`${base}/annotations`, { method:'POST', body:{ section:sel.section, quote:sel.text, pin:sel.pin, color:'blue',style:'highlight' } })
        if (!S.annotations.some(a=>a.id===item.id)) S.annotations.push(item)
        viewer.refreshAnnotations()
        showPopover(item.id,sel.rect,{compose:true})
      } catch { toast(T('连接失败，请重试')) }
    },
  }) : isPdf
    ? await (await import('./pdf-view.js')).createPdfViewer(common)
    : await (await import('./epub-view.js')).createEpubViewer(common)
} catch (e) {
  // 服务端给了原因（正在转换、转换失败等）就显示原因
  const why = await fetch(common.url).then(r => r.ok ? (r.body?.cancel(), null) : r.json().then(j => j.error)).catch(() => null)
  stage.innerHTML = `<div class="loading">${why ? esc(why) : T('打开失败：{msg}', { msg: esc(e.message) })}</div>`
  throw e
}

// 所有程序性跳转都先记下当前位置，好「返回原处」
rawLocate = viewer.locate
viewer.goToAnn ??= a => viewer.goTo(a.section)   // PDF：批注所在的页
for (const k of ['goTo', 'locate', 'goToFraction', ...(isPdf ? [] : ['goToAnn', 'goToToc'])]) {
  const f = viewer[k]
  if (f) viewer[k] = (...args) => jump(() => f(...args))
}

lang.applyGlosses()
if (comic) {
  $('#zoomOut').innerHTML = icon('minus',{size:18})
  $('#zoomIn').innerHTML = icon('plus',{size:18})
  $('#zoomFit').textContent = '100%'
  $('#zoomFit').title = T('重置缩放')
  $('#display').innerHTML = icon('book-open',{size:18})
  $('#display').title = T('漫画排版')
  const focus = document.createElement('button')
  focus.className = 'icon-btn'
  focus.id = 'comicFocus'
  focus.title = T('专注：收起 / 展开顶栏和侧栏') + ' (F)'
  focus.innerHTML = icon(chromeOff ? 'minimize' : 'maximize', {size:16})
  focus.onclick = () => { focus.blur(); setChrome(!chromeOff) }
  $('#display').after(focus)
  const pin = document.createElement('button')
  pin.className='btn'
  pin.id='comicAdd'
  pin.innerHTML=icon('pencil',{size:16})+'<span>'+T('写批注')+'</span>'
  pin.title=T('写批注')+' (N)'
  pin.onclick=()=>viewer.setDisplay('pins','add')
  $('#zoomOut').before(pin)
  panel.addEventListener('pointerover',e=>{ const card=e.target.closest('[data-ann]'); if (card) viewer.highlight(card.dataset.ann) })
  panel.addEventListener('pointerout',e=>{ if (e.target.closest('[data-ann]') && !e.relatedTarget?.closest?.('[data-ann]')) viewer.highlight(null) })
  const ask = document.createElement('button')
  ask.className = 'btn'
  ask.id = 'comicAsk'
  ask.textContent = T('问这一页')
  $('#zoomOut').before(ask)
  ask.onclick = async () => {
    const { choosePanel } = await import('./comic-ask.js')
    choosePanel(viewer.visible(), S.pos.section, toast, (blob, page, pin) => {
      if (draft.get().cite) return toast(T('请先发送或移除已有引文'))
      if (chatAtt.count()) return toast(T('请先发送或移除已有附图'))
      setChrome(false); side.hidden = false; setTab('chat')
      chatAtt.add([blob],{section:page,pin})
      $('#chatInput').focus()
    })
  }
}
if (!isPdf) {
  for (const [cls, fn] of [['left', () => viewer.prev()], ['right', () => viewer.next()]]) {
    const b = document.createElement('button')
    b.className = `nav-zone ${cls}`
    b.innerHTML = icon(cls === 'left' ? 'chevron-left' : 'chevron-right', { size: 22 })
    b.onclick = fn
    $('main').append(b)
  }
}
// 「Aa」显示面板：字号、版式（pdf-view / epub-view 各自提供）、书的类型、主题。inline 的选项排成一行
const sizeGroup = () => ({ key: 'fontSize', title: isPdf || comic ? T('缩放') : T('字号'), inline: true, value: null, options: [['dec', icon(comic ? 'minus' : 'a-arrow-down', { size: 18 })], ['reset', isPdf || comic ? T('适应') : T('默认')], ['inc', icon(comic ? 'plus' : 'a-arrow-up', { size: 18 })]] })
const focusGroup = () => ({ key: 'focus', title: T('专注模式（按 F 随时收起 / 展开）'), inline: true, value: focusPref, options: [['off', T('关')], ['on', T('进书时收起顶栏和侧栏')]] })
const themeGroup = () => ({ key: 'theme', title: T('主题'), inline: true, theme: true, value: moreadTheme.get(), options: THEMES.map(t => [t[0], t[2]]) })
function renderDisplayMenu() {
  const groups = [sizeGroup(), ...viewer.displayGroups(), kindGroup(book.kind, comic), themeGroup(), focusGroup()].filter(g => !g.hidden)
  const note = viewer.typesetNote ? `<div class="menu-note">${T('排版设置按书的语言分开记：当前是{note}那一套', { note: esc(viewer.typesetNote) })}</div>` : ''
  menu.innerHTML = groups.map(g => {
    const title = g.title ? `<div class="menu-title">${esc(g.title)}</div>` : ''
    if (g.inline) return `${title}<div class="seg">${g.options.map(([v, label]) => `<button class="${g.value === v ? 'on' : ''}${g.theme ? ' sw-' + v : ''}" data-key="${g.key}" data-value="${v}">${label}</button>`).join('')}</div>`
    return title + g.options.map(([v, label]) => `<button class="${g.value === v ? 'on' : ''}" data-key="${g.key}" data-value="${v}">${label}</button>`).join('')
  }).join('<hr>') + note + `<hr><button data-key="look">${T('字体与布局')}</button>`
}
$('#display').onclick = e => {
  e.stopPropagation()
  if (!menu.hidden) { menu.hidden = true; return }
  renderDisplayMenu()
  const r = $('#display').getBoundingClientRect()
  menu.style.top = `${r.bottom + 4}px`
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 282))}px`
  menu.hidden = false
}
menu.onclick = e => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.key === 'look') { menu.hidden = true; return openDeviceStyle() }
  if (b.dataset.key === 'bookKind') return b.dataset.value !== book.kind && setKind(api, base, b.dataset.value)
  if (b.dataset.key === 'theme') { moreadTheme.set(b.dataset.value); renderTheme(); return renderDisplayMenu() }
  if (b.dataset.key === 'focus') {
    focusPref = b.dataset.value === 'on' ? 'on' : 'off'
    try { localStorage.setItem(FOCUS_KEY, focusPref) } catch {}
    setChrome(focusPref === 'on')
    if (chromeOff) { peek(true); peek(false) } // 面板关掉、鼠标离开顶栏后再收起
    return renderDisplayMenu()
  }
  if (b.dataset.key === 'fontSize') { viewer.zoom({ dec: -1, inc: 1, reset: 0 }[b.dataset.value]); return }
  viewer.setDisplay(b.dataset.key, b.dataset.value)
  if (b.dataset.key === 'pins' && b.dataset.value === 'add') { menu.hidden=true; return }
  renderDisplayMenu()
}
// 点面板里的按钮会重画面板，被点的按钮已经不在 DOM 里：不算点在外面
document.addEventListener('click', e => { if (!menu.hidden && e.target.isConnected && !menu.contains(e.target)) menu.hidden = true })
document.addEventListener('keydown', e => { if (e.key === 'Escape') menu.hidden = true })
// 改排版会让书页重新排版、焦点短暂离开窗口：刚在面板里点过的那一会儿不因此收起面板
let menuKeep = 0
menu.addEventListener('click', () => { menuKeep = Date.now() + 2000 })
addEventListener('blur', () => { if (Date.now() > menuKeep) menu.hidden = true })
// 朗读：只用浏览器自带语音；「读完本章」定时需要知道本章最后一节 / 页
tts = await initTts({
  api, base, book, getViewer: () => viewer, toast,
  // 开始 / 暂停 / 停止朗读之前，先按旧状态把这段时间记下：听了 29 秒再暂停，这 29 秒仍是「开着没读」；
  // 读了一会儿再开朗读，读的那段照常算认真读
  onPlayChange: accrue,
  chapterEnd: section => {
    const next = book.toc.filter(t => t.section != null && t.section > section).reduce((m, t) => Math.min(m, t.section), Infinity)
    return next === Infinity ? Infinity : next - 1
  },
})
window.moreadTts = tts // 调试 / 自动化测试用
window.moreadViewer = () => viewer // 自动化测试用（scripts/test-tts.mjs 给句子来源加延时）
$('#zoomIn').onclick = () => viewer.zoom(1)
$('#zoomOut').onclick = () => viewer.zoom(-1)
$('#zoomFit').onclick = () => viewer.zoom(0)

if (S.status.duo?.enabled || moreadAi.duo()) moreadAi.apply(S.status)   // 双伴读开关在别处变过：第一次画之前就要知道
renderStatus()
renderFinished()
renderOcr()
renderTheme()
renderBookmarkButton()
if (['chat', 'fav'].includes(params.get('tab'))) { side.hidden = false; S.tab = params.get('tab') }
setTab(S.tab)
suggestKind({ book, api, base, toastAction })

// 从回顾页 / 统计页跳过来：?section=12&quote=...
// 从收藏页跳过来：?ann=批注id（定位到批注并打开）、?tab=chat（打开侧栏的伴读页）
const annParam = S.annotations.find(a => a.id === params.get('ann'))
if (annParam) {
  setTimeout(async () => {
    await viewer.locate(annParam.section, annParam.quote)
    setTimeout(() => showPopover(annParam.id, { left: innerWidth / 2 - 160, right: innerWidth / 2 + 160, top: 120, bottom: 140, width: 320, height: 20 }), 400)
  }, 600)
} else if (params.has('section')) setTimeout(() => viewer.locate(Number(params.get('section')), params.get('quote') ?? ''), 600)

// 刚开启第 n 遍（从书库、纪念页或读完的提示进来）：说一声，留一个撤销口
if (params.has('reread')) {
  history.replaceState(null, '', `/reader.html?id=${encodeURIComponent(id)}`)
  if (book.reading?.canUndo) setTimeout(() => toastActions(T('第 {n} 遍开始了，从头读起。以前的批注都还在', { n: readingNo() }), [[T('撤销'), undoReread]], 15000), 800)
}
