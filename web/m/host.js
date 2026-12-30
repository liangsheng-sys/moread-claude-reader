// 「电脑」面板：从手机上开关电脑上的阅读器和伴读。
// 阅读器关着时，回答 /api/host 的是电脑上的看门程序（scripts/phone-door.mjs），它只会做一件事：把阅读器打开。
import { esc, openSheet, sheetBody, sheetName, toast } from './lib.js'

/** 电脑现在什么样：{ reader, online… }；null = 连不上电脑 */
export const hostState = () => fetch('/api/host', { cache: 'no-store', signal: AbortSignal.timeout?.(6000) }).then(async r => {
  const s = r.ok ? await r.json() : null
  return typeof s?.reader === 'boolean' ? s : null
}).catch(() => null)

const sleep = ms => new Promise(r => setTimeout(r, ms))
let now, doing = null   // now：最近一次问到的状态（undefined = 还没问到）；doing：{ what, on } 正在开 / 关哪一样
let drawn = ''
let changed = () => {}
let pick = null   // 这一次让谁来陪读：'claude' | 'agy' | 'both'（双伴读开着时）；null = 跟电脑上的默认项（双伴读时是两位一起）
const aiNameOf = k => k === 'both' ? T('两位一起') : moreadAi.nameOf(k)
const duo = () => now?.duo?.enabled ?? moreadAi.duo()
const choices = () => (duo() ? ['claude', 'agy', 'both'] : now?.backends ?? ['claude', 'agy'])
  .filter(k => now?.agy !== false || (k !== 'agy' && k !== 'both'))
const picked = () => {
  const list = choices()
  const def = duo() ? 'both' : now?.defaultBackend ?? moreadAi.defKey()
  return list.includes(pick) ? pick : list.includes(def) ? def : list[0]
}
/** 开关真的变了时调用 fn(状态)：书库、阅读页各自刷新 */
export const onHostChange = fn => { changed = fn }

async function call(path, body) {
  const r = await fetch(path, { method: 'POST', ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout?.(45000) }).catch(e => { throw e.name === 'TimeoutError' ? Object.assign(new Error(T('电脑一直没有回话，看看开关现在的状态')), { told: true }) : e })
  const j = await r.json().catch(() => null)
  if (!r.ok || j?.ok === false) throw Object.assign(new Error(j?.error || `HTTP ${r.status}`), { told: !!j?.error })
}
/** 一直问到状态符合 ok，或者到时间 */
async function waitFor(ok, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1500)) {
    const s = await hostState()
    if (s) { now = s; draw(); if (s.failed) return false; if (ok(s)) return true }
  }
  return false
}
async function openReader() {
  await call('/api/host/start')
  // 看门程序要先把连接交给阅读器，手机这边会断几秒，再重新接上
  if (!await waitFor(s => s.reader, 120)) throw Object.assign(new Error(T('阅读器没能打开，到电脑上看看')), { told: true })
}
async function flip(what, on) {
  if (doing) return
  if (!on && what === 'reader' && !confirm(now?.online ? T('关掉电脑上的阅读器？伴读会一起关掉。以后还能从这里打开。') : T('关掉电脑上的阅读器？以后还能从这里打开。'))) return draw()
  doing = { what, on }; draw()
  try {
    if (what === 'reader') {
      if (on) await openReader()
      else { await call('/api/host/stop'); if (!await waitFor(s => !s.reader, 40)) throw Object.assign(new Error(T('阅读器又被电脑上的别的程序打开了，或者还没关好')), { told: true }) }
    } else if (on) {
      const backend = now?.reader || pick ? picked() : undefined   // 先记下：打开阅读器的几十秒里面板会重画
      if (!now?.reader) { await openReader(); changed(now) }
      await call('/api/companion/launch', backend ? { backend } : undefined)
      // Gemini 启动慢一些（要先拿到工具说明、连上 Google）
      if (!await waitFor(s => s.online, backend !== 'claude' ? 150 : 90)) throw Object.assign(new Error(T('伴读还没连上。可能电脑上有窗口在等你确认，也可以再试一次')), { told: true })
    } else {
      await call('/api/companion/stop')
      if (!await waitFor(s => !s.online, 10)) throw Object.assign(new Error(T('伴读没有关掉，可能正在整理上下文，过一会儿再试')), { told: true })
    }
  } catch (e) { toast(e.told ? e.message : T('没有发出去，连上电脑后再试'), null, null, 6000) }
  doing = null
  now = await hostState()
  draw()
  changed(now)
}

function draw() {
  if (sheetName() !== 'host') return
  const s = now, lost = s === null
  const line = (what, name, on, text, off) => `<button class="host-row" role="switch" aria-checked="${on}" data-host="${what}"${off || doing ? ' disabled' : ''}><span><b>${name}</b><small>${text}</small></span><i class="tog${doing?.what === what ? ' busy' : ''}"></i></button>`
  const busy = (what, on, off) => doing?.what === what ? (doing.on ? T('正在打开…') : T('正在关掉…')) : null
  const readerOn = doing?.what === 'reader' ? doing.on : !!s?.reader, compOn = doing?.what === 'companion' ? doing.on : !!s?.online
  // 开着 / 正在开时叫在陪读的那个的名字，关着时叫选中的那个
  const who = doing?.what === 'companion' && doing.on ? picked() : s?.online || s?.launching ? s.ai ?? moreadAi.key() : picked()
  const compName = duo() && (who === 'both' || s?.online || s?.launching) ? T('两位伴读') : who ? T('{name} 伴读', { name: aiNameOf(who) }) : T('伴读')
  const choose = s && (s.reader || s.backends) && !s.online && !s.launching && !doing && choices().length > 1 && (s.reader ? s.canLaunch : true)
  const html = s === undefined ? `<div class="empty-m">${T('正在问电脑…')}</div>`
    : lost && !doing ? `<div class="empty-m">${T('连不上电脑。请确认电脑和阅读器已打开，手机上的 Tailscale 已连接。')}</div>`
    : line('reader', T('阅读器'), readerOn, busy('reader') ?? (s?.reader ? (s.wake || s.wakeSupported === false ? T('开着') : T('开着。想从手机开关它，先在电脑的「设置 → 手机阅读」里打开「阅读器关着时，也能从手机打开」')) : T('关着。存在手机里的书照常能读')), s?.reader && !s.wake)
      + line('companion', compName, compOn, busy('companion') ?? (s?.online ? T('在线') : s?.launching ? T('正在打开…') : s?.reader ? T('没开') : T('没开。打开它会先打开阅读器')), !s?.online && (!choices().length || s?.reader && (s.launching || !s.canLaunch)))
      + (choose ? `<div class="host-pick${choices().length > 2 ? ' duo' : ''}"><small>${T('这一次让谁陪读')}</small><div class="seg">${choices().map(k => `<button data-pick="${k}" class="${k === picked() ? 'on' : ''}" aria-pressed="${k === picked()}">${aiNameOf(k)}</button>`).join('')}</div></div>` : '')
  if (html !== drawn || !sheetBody.querySelector('.host-row, .empty-m')) sheetBody.innerHTML = drawn = html   // 没变就不重画：手指正按着的时候换掉元素，那一下会丢
  sheetBody.onclick = e => { const k = e.target.closest('[data-pick]')?.dataset.pick; if (k) { pick = k; return draw() } const b = e.target.closest('[data-host]'); if (b && !b.disabled) flip(b.dataset.host, b.getAttribute('aria-checked') !== 'true') }
}
let shown = 0
export async function showHost() {
  const turn = ++shown   // 关了又开：上一次的轮询停下，晚到的回答也不算
  if (!doing) { now = undefined; pick = null }
  drawn = ''
  openSheet({ name: 'host', title: `<span>${esc(T('电脑'))}</span>` })
  draw()
  while (sheetName() === 'host' && turn === shown) {
    if (!doing) {
      const s = await hostState()
      if (s?.reader) await moreadAi.sync()   // 双伴读开没开（/api/host 里没有这一项）
      if (!doing && turn === shown) { now = s; draw() }
    }
    await sleep(3000)
  }
}
