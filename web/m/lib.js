// 手机版共用：接口、提示、从底部滑出的面板
import { icon } from '/icons.js'
import { app, onApp } from './app.js'
export const $ = s => document.querySelector(s)
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
/** offline：最近一次取数据时没连上电脑（用的是手机里存的） */
export const net = { offline: false }
onApp(e => { if (e.type === 'online') net.offline = false })
export const api = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) })
  net.offline = !!res.headers.get('x-cc-offline') || [502, 503, 504].includes(res.status)
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error || `${res.status}`), { status: res.status })
  return res.json()
}
export const fmtTime = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? moreadLang.time(d) : moreadLang.dateTime(d) }
export const mb = n => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
for (const i of document.querySelectorAll('[data-ic]')) i.innerHTML = icon(i.dataset.ic, { size: 22 })

let toastEl
export function toast(text, action, fn, ms = action ? 6000 : 2600) {
  toastEl?.remove()
  const el = toastEl = document.createElement('div')
  el.className = 'm-toast'
  el.setAttribute('role', 'status')
  el.textContent = text
  if (action) {
    const b = document.createElement('button')
    b.textContent = action
    b.onclick = () => { el.remove(); fn() }
    el.append(b)
  }
  document.body.append(el)
  setTimeout(() => el.remove(), ms)
}

// ---------- 面板：同一时间只有一个。手机的返回键、点外面、往下拉都能关 ----------
const wrap = document.createElement('div')
wrap.id = 'sheetWrap'
wrap.hidden = true
wrap.innerHTML = '<div class="shade"></div><section class="sheet" role="dialog" aria-modal="true"><header><i class="grip"></i><div class="sheet-title"></div></header><div class="sheet-body"></div><footer></footer></section>'
document.body.append(wrap)
const sheet = wrap.querySelector('.sheet'), bodyEl = wrap.querySelector('.sheet-body')
let open = null, pushed = false
let backing = false   // 正在退掉上一个面板的历史记录：这时又开了新面板，等退完再记，不然会把新的退掉
export const sheetName = () => open?.name ?? null
export const sheetBody = bodyEl
export function openSheet({ name, title = '', body = '', foot = '', tall = false, onClose }) {
  const was = open
  open = { name, onClose }
  was?.onClose?.()
  sheet.className = `sheet${tall ? ' tall' : ''}`
  sheet.style.transform = ''
  wrap.classList.remove('above')
  sheet.dataset.name = name
  wrap.querySelector('.sheet-title').innerHTML = title
  bodyEl.innerHTML = body
  bodyEl.scrollTop = 0
  wrap.querySelector('footer').innerHTML = foot
  wrap.hidden = false
  if (!pushed && !backing) { history.pushState({ sheet: true }, ''); pushed = true }
  return sheet
}
/** 点的那一行在屏幕下半边、会被面板盖住：面板改从顶上出来，停在这一行上面 */
export function aboveLine(rect) {
  if (!rect || rect.bottom <= sheet.offsetTop) return
  const room = rect.top - 12
  if (room < innerHeight * 0.45) return
  sheet.style.setProperty('--room', `${Math.round(room)}px`)
  wrap.classList.add('above')
}
function hide() {
  const was = open
  open = null
  wrap.hidden = true
  was?.onClose?.()
}
export function closeSheet() {
  if (!open) return
  hide()
  if (pushed) { pushed = false; backing = true; history.back() }
}
addEventListener('popstate', () => {
  if (backing) { backing = false; if (open) { history.pushState({ sheet: true }, ''); pushed = true } return }
  if (open && pushed) { pushed = false; hide() }
})
wrap.querySelector('.shade').addEventListener('click', closeSheet)
{
  const head = sheet.querySelector('header')
  let y0 = null, dy = 0
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; y0 = e.clientY; dy = 0; head.setPointerCapture(e.pointerId) })
  head.addEventListener('pointermove', e => { if (y0 == null) return; dy = e.clientY - y0; dy = wrap.classList.contains('above') ? Math.min(0, dy) : Math.max(0, dy); sheet.style.transform = `translateY(${dy}px)` })
  const end = () => { if (y0 == null) return; y0 = null; sheet.style.transform = ''; if (Math.abs(dy) > 80) closeSheet() }
  head.addEventListener('pointerup', end)
  head.addEventListener('pointercancel', end)
}
// 键盘弹出时把面板顶到键盘上面（正文不跟着重排）
const vv = window.visualViewport
const kb = () => app ? null : document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))}px`)
vv?.addEventListener('resize', kb)
vv?.addEventListener('scroll', kb)
