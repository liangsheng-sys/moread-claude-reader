// 手机版书库：继续阅读 + 封面墙。加书、整理、设置在电脑上做
import { $, api, esc, mb, net, openSheet, sheetBody, sheetName, toast } from './lib.js'
import { app, appVersion, canUpdate, hideBars, keepForOffline, onApp, saveBook, savedBooks, unsaveBook, updateApp } from './app.js'
import { localPosition, pending } from './outbox.js'

let books = [], tab = 'all'
try { tab = sessionStorage.getItem('m.tab') || 'all' } catch {}
const TABS = [['all', T('全部')], ['reading', T('在读')], ['unread', T('未读')], ['finished', T('读完')], ['shelved', T('搁置')]]
const link = b => `/m/reader.html?id=${encodeURIComponent(b.id)}`
const pct = b => b.progress ? Math.round((b.progress.fraction ?? 0) * 100) : 0
// 前几本一进来就看得见：不延后加载，免得先闪一下没封面的样子
const cover = (b, i = 0) => `<div class="cv">${esc(b.title)}<img ${i < 12 ? 'decoding="sync"' : 'loading="lazy"'} alt="" src="/api/books/${b.id}/cover?v=${Math.round(b.coverV ?? 0)}" onerror="this.remove()">${savedBooks[b.id] ? `<i class="kept" aria-label="${T('已存到手机')}"></i>` : ''}</div>`

function render() {
  const q = $('#q').value.trim().toLowerCase()
  const last = books.filter(b => b.readStatus === 'reading' && b.lastOpened).sort((a, b) => a.lastOpened < b.lastOpened ? 1 : -1)[0]
  $('#cont').innerHTML = last && !q ? `<a class="cont" href="${link(last)}">${cover(last)}<div><div class="t">${esc(last.title)}</div><div class="s">${esc([last.progress?.tocLabel, `${pct(last)}%`].filter(Boolean).join(' · '))}</div><div class="go">${T('继续阅读')}</div></div></a>` : ''
  $('#tabs').innerHTML = TABS.map(([k, l]) => [k, l, k === 'all' ? books.length : books.filter(b => b.readStatus === k).length]).filter(([k, , n]) => n || k === 'all')
    .map(([k, l, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l} ${n}</button>`).join('')
  const list = books.filter(b => (tab === 'all' || b.readStatus === tab) && (!q || `${b.title} ${b.author}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.lastOpened ?? b.addedAt ?? '') < (a.lastOpened ?? a.addedAt ?? '') ? -1 : 1)
  $('#grid').innerHTML = list.map((b, i) => `<a class="bk" href="${link(b)}">${cover(b, i)}<div class="t">${esc(b.title)}</div><div class="s">${b.finished ? T('已读完') : b.progress ? `${pct(b)}%` : ''}</div></a>`).join('')
    || `<div class="empty-m" style="grid-column:1/-1">${q ? T('没有找到') : T('这里还没有书')}</div>`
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

async function load() {
  try {
    books = (await api('/api/books')).books
    for (const b of books) {
      b.progress = localPosition(b.id, b.progress, b.reading)
      // 电脑上的文件换过了：手机里存的是旧的，去掉（下次打开或再存时取新的）
      if (app && !net.offline && savedBooks[b.id] && b.size && savedBooks[b.id] !== b.size) unsaveBook(b.id)
    }
    render()
    const all = pending(), n = all.filter(o => !o.held).length, held = all.length - n
    $('#net').hidden = !net.offline && !all.length
    $('#net').textContent = net.offline ? T('没连上电脑：带绿点的书已存在手机，可以照常读') : n ? T('正在把没联网时的进度和批注补到电脑上…') : T('有 {n} 条进度或批注先留在手机里：那本书现在不在电脑的书库里，放回来就会补上', { n: held })
  } catch {
    if (books.length) return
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
