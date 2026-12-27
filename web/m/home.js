// 手机版书库：继续阅读 + 封面墙。加书、整理、设置在电脑上做
import { $, api, closeSheet, esc, mb, net, openSheet, sheetBody, sheetName, toast } from './lib.js'
import { app, appVersion, canUpdate, hideBars, keepForOffline, onApp, saveBook, savedBooks, unsaveBook, updateApp } from './app.js'
import { localPosition, pending } from './outbox.js'
import { hostState, onHostChange, showHost } from './host.js'
import { icon } from '/icons.js'
import { marksDots, marksSpine, setTagPrefs, tagCls } from '/tag-color.js'

let books = [], lists = [], tab = 'all'
let pick = { list: null, tag: null }   // 正在看的书单 id；标签「tag:名字」或文件夹「cat:名字」。两样可以叠加
try { tab = sessionStorage.getItem('m.tab') || 'all'; pick = { ...pick, ...JSON.parse(sessionStorage.getItem('m.pick') || '{}') } } catch {}
const TABS = [['all', T('全部')], ['reading', T('在读')], ['unread', T('未读')], ['finished', T('读完')], ['shelved', T('搁置')]]
const link = b => `/m/reader.html?id=${encodeURIComponent(b.id)}`
const pct = b => b.progress ? Math.round((b.progress.fraction ?? 0) * 100) : 0
// 前几本一进来就看得见：不延后加载，免得先闪一下没封面的样子
const cover = (b, i = 0) => `<div class="cv cover">${esc(b.title)}<img ${i < 12 ? 'decoding="sync"' : 'loading="lazy"'} alt="" src="/api/books/${b.id}/cover?v=${Math.round(b.coverV ?? 0)}" onerror="this.remove()">${marksSpine(b)}${savedBooks[b.id] ? `<i class="kept" aria-label="${T('已存到手机')}"></i>` : ''}</div>`

const tagKey = t => (t.cat ? 'cat:' : 'tag:') + t.name
const hasTag = (b, k) => k.startsWith('cat:') ? b.category === k.slice(4) : b.tags.includes(k.slice(4))
const folder = icon('folder', { size: 13 })
const tagLine = b => b.category || b.tags.length ? `<div class="tl">${[b.category && `${folder} ${esc(b.category)}`, ...b.tags.map(t => `<span class="${tagCls(t).trim()}">#${esc(t)}</span>`)].filter(Boolean).join(' ')}</div>` : ''
/** 分类（文件夹）在前，标签按本数从多到少，和电脑版一样 */
function allTags() {
  const count = names => [...names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map())].map(([name, n]) => ({ name, n }))
  return [...count(books.map(b => b.category).filter(Boolean)).map(t => ({ ...t, cat: true })), ...count(books.flatMap(b => b.tags)).sort((a, b) => b.n - a.n)]
}

function render() {
  const q = $('#q').value.trim().toLowerCase()
  const L = lists.find(l => l.id === pick.list) ?? null
  const tag = pick.tag && books.some(b => hasTag(b, pick.tag)) ? pick.tag : null
  const last = books.filter(b => b.readStatus === 'reading' && b.lastOpened).sort((a, b) => a.lastOpened < b.lastOpened ? 1 : -1)[0]
  $('#cont').innerHTML = last && !q && !L && !tag ? `<a class="cont" href="${link(last)}">${cover(last)}<div><div class="t">${esc(last.title)}</div><div class="s">${esc([last.progress?.tocLabel, `${pct(last)}%`].filter(Boolean).join(' · '))}</div><div class="go">${T('继续阅读')}</div></div></a>` : ''
  // 每一格：书单里按条目走（状态是条目自己的，不在书库的也占一格），平时按书走
  const byId = new Map(books.map(b => [b.id, b]))
  const cells = (L ? L.items.map((it, i) => ({ it, no: i + 1, b: byId.get(it.openId) ?? null, status: it.status })) : books.map(b => ({ b, status: b.readStatus })))
    .filter(({ it, b }) => (!tag || (b && hasTag(b, tag))) && (!q || `${it?.title ?? ''} ${b?.title ?? ''} ${b?.author ?? it?.author ?? ''}`.toLowerCase().includes(q)))
  const tabs = TABS.map(([k, l]) => [k, l, k === 'all' ? cells.length : cells.filter(c => c.status === k).length]).filter(([k, , n]) => n || k === 'all' || k === tab)
  $('#tabs').innerHTML = tabs.map(([k, l, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l} ${n}</button>`).join('')
  $('#facets').innerHTML = [
    lists.length && `<button data-open="lists" class="${L ? 'on' : ''}"><span>${L ? esc(L.name) : T('书单')}</span>${icon('chevron-down', { size: 14 })}</button>`,
    (tag || books.some(b => b.category || b.tags.length)) && `<button data-open="tags" class="${tag ? 'on' : ''}"><span>${tag ? (tag.startsWith('cat:') ? '' : '#') + esc(tag.slice(4)) : T('分类 / 标签')}</span>${icon('chevron-down', { size: 14 })}</button>`,
    (L || tag) && `<button data-open="clear" aria-label="${T('清除筛选')}">${icon('x', { size: 16 })}</button>`,
  ].filter(Boolean).join('')
  const shown = cells.filter(c => tab === 'all' || c.status === tab)
  if (!L) shown.sort(({ b: a }, { b }) => (b.lastOpened ?? b.addedAt ?? '') < (a.lastOpened ?? a.addedAt ?? '') ? -1 : 1)
  $('#grid').innerHTML = shown.map(({ it, no, b, status }, i) => {
    const num = no ? `<span class="no">${no}</span>` : '', next = it && it.id === L.nextItemId
    if (!b) return `<div class="bk gone"><div class="cv">${num}${esc(it.title)}</div><div class="t">${esc(it.title)}</div><div class="s">${T('不在书库')}</div></div>`
    const s = [next && T('接着读这本'), status === 'finished' ? T('已读完') : b.progress ? `${pct(b)}%` : ''].filter(Boolean).join(' · ')
    return `<a class="bk${next ? ' next' : ''}" href="${link(b)}"><div style="position:relative">${cover(b, i)}${num}</div><div class="t">${marksDots(b)}${esc(it?.part ? it.title : b.title)}</div><div class="s">${s}</div>${tagLine(b)}</a>`
  }).join('') || `<div class="empty-m" style="grid-column:1/-1">${q ? T('没有找到') : T('这里还没有书')}</div>`
}
function setPick(p) {
  Object.assign(pick, p)
  tab = 'all'
  try { sessionStorage.setItem('m.pick', JSON.stringify(pick)); sessionStorage.setItem('m.tab', tab) } catch {}
  render()
}
$('#facets').onclick = e => {
  const what = e.target.closest('[data-open]')?.dataset.open
  if (what === 'clear') return setPick({ list: null, tag: null })
  if (what === 'lists') {
    openSheet({ name: 'lists', title: `<span>${T('书单')}</span>`, body: `<button class="li${pick.list ? '' : ' on'}" data-list="">${T('全部书')}<span class="n">${books.length}</span></button>`
      + lists.map(l => `<button class="li${l.id === pick.list ? ' on' : ''}" data-list="${l.id}"><span class="n">${l.done} / ${l.count}</span>${esc(l.name)}${l.items.length ? `<small>${esc(l.items.slice(0, 3).map(i => i.title).join('、'))}${l.items.length > 3 ? '…' : ''}</small>` : ''}</button>`).join('') })
  } else if (what === 'tags') {
    const all = allTags(), chip = t => `<button class="chip${tagKey(t) === pick.tag ? ' on' : ''}${t.cat ? '' : tagCls(t.name)}" data-tag="${esc(tagKey(t))}">${t.cat ? folder : '#'}${esc(t.name)}<i>${t.n}</i></button>`
    const group = (name, list) => list.length ? `<div class="sub-m">${name}</div><div class="tagset-m">${list.map(chip).join('')}</div>` : ''
    openSheet({ name: 'tags', title: `<span>${T('分类 / 标签')}</span>`, body: group(T('分类'), all.filter(t => t.cat)) + group(T('标签'), all.filter(t => !t.cat)) })
  } else return
  sheetBody.onclick = e => {
    const l = e.target.closest('[data-list]'), t = e.target.closest('[data-tag]')
    if (!l && !t) return
    closeSheet()
    // 再点一次选中的标签就是取消
    setPick(l ? { list: l.dataset.list || null } : { tag: t.dataset.tag === pick.tag ? null : t.dataset.tag })
  }
}
$('#tabs').onclick = e => {
  const t = e.target.closest('[data-t]')?.dataset.t
  if (!t) return
  tab = t
  try { sessionStorage.setItem('m.tab', t) } catch {}
  render()
}
$('#find').onclick = () => { const q = $('#q'); q.hidden = !q.hidden; if (q.hidden) { q.value = ''; render() } else q.focus() }
$('#q').oninput = render

// 书单和标签颜色取不到不影响看书；没联网时用上次的
const kept = (key, url) => api(url).then(v => { try { localStorage.setItem(key, JSON.stringify(v)) } catch {}; return v }, () => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } })
// 连不上时看看是不是只有阅读器关着：那样能从这里打开
/** 电脑开着、只是阅读器没开：显示「点这里打开」，返回 true */
async function checkHost(off) { const s = off ? await hostState() : null, closed = s?.reader === false; $('#hostOff').hidden = !closed; return closed }
$('#host').onclick = $('#hostOff').onclick = showHost
onHostChange(() => load())
async function load() {
  try {
    const extra = Promise.all([kept('m.lists', '/api/lists'), kept('m.prefs', '/api/m/prefs')])
    const got = (await api('/api/books')).books
    const off = net.offline, [ls, prefs] = await extra
    net.offline = off
    books = got; lists = ls ?? []
    setTagPrefs(prefs?.tags)
    for (const b of books) {
      b.progress = localPosition(b.id, b.progress, b.reading)
      // 电脑上的文件换过了：手机里存的是旧的，去掉（下次打开或再存时取新的）
      if (app && !net.offline && savedBooks[b.id] && b.size && savedBooks[b.id] !== b.size) unsaveBook(b.id)
    }
    render()
    const all = pending(), n = all.filter(o => !o.held).length, held = all.length - n
    $('#net').hidden = !net.offline && !all.length
    $('#net').textContent = net.offline ? T('没连上电脑：带绿点的书已存在手机，可以照常读') : n ? T('正在把没联网时的进度和批注补到电脑上…') : T('有 {n} 条进度或批注先留在手机里：那本书现在不在电脑的书库里，放回来就会补上', { n: held })
    checkHost(net.offline)
  } catch {
    const closed = await checkHost(true)
    if (books.length) return
    if (closed) { $('#grid').innerHTML = ''; return }
    $('#grid').innerHTML = `<div class="empty-m" style="grid-column:1/-1">${T('连不上电脑。看看电脑是不是开着、手机上的 Tailscale 有没有连上。')}<br><button class="ghost-m" id="again">${T('重试')}</button></div>`
    $('#again').onclick = load
  }
}
// ---------- 存到手机（只有手机应用有） ----------
const busy = new Map()   // id → 正在存的进度文字
const rowText = b => busy.get(b.id) ?? (savedBooks[b.id] ? T('已存 · 点一下删掉') : b.size ? mb(b.size) : T('点一下存下来'))
function drawKeep() {
  if (sheetName() !== 'keep') return
  const total = Object.values(savedBooks).reduce((a, b) => a + b, 0)
  document.querySelector('.sheet-title').innerHTML = `<span>${T('存到手机')}</span><small>${total ? T('已用 {size}', { size: mb(total) }) : T('存下来的书没联网也能读')}</small>`
  sheetBody.innerHTML = [...books].sort((a, b) => !!savedBooks[b.id] - !!savedBooks[a.id] || ((b.lastOpened ?? '') < (a.lastOpened ?? '') ? -1 : 1))
    .map(b => `<button class="li${savedBooks[b.id] ? ' on' : ''}" data-id="${b.id}">${esc(b.title)}<small>${b.format.toUpperCase()} · ${rowText(b)}</small></button>`).join('')
}
const paint = (id, text) => { busy.set(id, text); const el = sheetBody.querySelector(`[data-id="${id}"] small`); if (el && sheetName() === 'keep') el.textContent = text }
async function keep(b) {
  if (busy.has(b.id)) return
  if (savedBooks[b.id]) return void unsaveBook(b.id)
  if (net.offline) return void toast(T('没连上电脑，现在存不了'))
  if (b.size > 5e6 && app.metered() && !confirm(T('现在用的是流量，这本书有 {size}，确定要下载吗？', { size: mb(b.size) }))) return
  paint(b.id, T('等待下载…'))
  try {
    await saveBook(b.id, (n, size) => paint(b.id, T('正在存 {n} / {size}', { n: mb(n), size: mb(size) })))
    await keepForOffline(b)
  } catch (e) { if (e.message !== 'removed') toast(T('没存成：{msg}', { msg: e.message })) }
  busy.delete(b.id); drawKeep(); render()
}
if (app) {
  hideBars(false)
  $('#keep').hidden = false
  $('#keep').onclick = () => {
    openSheet({ name: 'keep', tall: true })
    drawKeep()
    sheetBody.onclick = e => { const b = books.find(b => b.id === e.target.closest('[data-id]')?.dataset.id); if (b) keep(b) }
  }
  onApp(e => { if (e.type === 'save' && e.state === 'removed') { drawKeep(); render() } })
}
// ---------- 应用有新版（安装包随电脑上的阅读器更新） ----------
let updating = false
async function checkApp() {
  if (!app || updating || net.offline) return
  const { app: latest = 0 } = await api('/api/m/prefs').catch(() => ({}))
  const el = $('#upd')
  el.hidden = net.offline || latest <= appVersion
  el.textContent = canUpdate ? T('应用有新版，点这里更新') : T('应用有新版：在电脑的「设置 → 手机阅读」里扫码安装')
}
$('#upd').onclick = () => {
  if (!canUpdate || updating) return
  updating = true
  $('#upd').textContent = T('正在下载新版…')
  updateApp()
}
onApp(e => {
  if (e.type !== 'update') return
  if (e.state === 'progress') $('#upd').textContent = T('正在下载新版… {n}%', { n: e.n })
  else { updating = false; $('#upd').textContent = e.state === 'confirm' ? T('在弹出的窗口里点「更新」') : T('没更新成，点这里再试一次') }
})
addEventListener('outbox-sent', () => load())
onApp(e => { if (e.type === 'online') load() })

await load()
checkApp()
// 从阅读页返回、从后台切回来：进度重新取
addEventListener('pageshow', e => { if (e.persisted) load() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) load().then(checkApp) })
