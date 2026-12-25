// 手机版书库：继续阅读 + 封面墙。加书、整理、设置在电脑上做
import { $, api, esc } from './lib.js'

let books = [], tab = 'all'
try { tab = sessionStorage.getItem('m.tab') || 'all' } catch {}
const TABS = [['all', T('全部')], ['reading', T('在读')], ['unread', T('未读')], ['finished', T('读完')], ['shelved', T('搁置')]]
const link = b => `/m/reader.html?id=${encodeURIComponent(b.id)}`
const pct = b => b.progress ? Math.round((b.progress.fraction ?? 0) * 100) : 0
const cover = b => `<div class="cv">${esc(b.title)}<img loading="lazy" alt="" src="/api/books/${b.id}/cover?v=${Math.round(b.coverV ?? 0)}" onerror="this.remove()"></div>`

function render() {
  const q = $('#q').value.trim().toLowerCase()
  const last = books.filter(b => b.readStatus === 'reading' && b.lastOpened).sort((a, b) => a.lastOpened < b.lastOpened ? 1 : -1)[0]
  $('#cont').innerHTML = last && !q ? `<a class="cont" href="${link(last)}">${cover(last)}<div><div class="t">${esc(last.title)}</div><div class="s">${esc([last.progress?.tocLabel, `${pct(last)}%`].filter(Boolean).join(' · '))}</div><div class="go">${T('继续阅读')}</div></div></a>` : ''
  $('#tabs').innerHTML = TABS.map(([k, l]) => [k, l, k === 'all' ? books.length : books.filter(b => b.readStatus === k).length]).filter(([k, , n]) => n || k === 'all')
    .map(([k, l, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l} ${n}</button>`).join('')
  const list = books.filter(b => (tab === 'all' || b.readStatus === tab) && (!q || `${b.title} ${b.author}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.lastOpened ?? b.addedAt ?? '') < (a.lastOpened ?? a.addedAt ?? '') ? -1 : 1)
  $('#grid').innerHTML = list.map(b => `<a class="bk" href="${link(b)}">${cover(b)}<div class="t">${esc(b.title)}</div><div class="s">${b.finished ? T('已读完') : b.progress ? `${pct(b)}%` : ''}</div></a>`).join('')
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
  try { books = (await api('/api/books')).books; render() } catch {
    if (books.length) return
    $('#grid').innerHTML = `<div class="empty-m" style="grid-column:1/-1">${T('连不上电脑。看看电脑是不是开着、手机上的 Tailscale 有没有连上。')}<br><button class="ghost-m" id="again">${T('重试')}</button></div>`
    $('#again').onclick = load
  }
}
await load()
// 从阅读页返回、从后台切回来：进度重新取
addEventListener('pageshow', e => { if (e.persisted) load() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) load() })
