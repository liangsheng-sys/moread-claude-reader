// 断网时的写操作：先记在手机里（localStorage），页面照常显示，连上后按顺序补发。
// 每个操作带一个编号，电脑那边同一个编号只做一次（server/remote.js），所以「发到了但没收到回信」时重发不会重复。
//  - 进度：每本书只留最新的位置；补发前先看电脑上的进度，电脑上更新就以电脑为准
//  - 阅读时长：按「书 + 章节 + 小时」合并，带着当时的时间
//  - 批注 / 书签 / 留言：带着「多久以前写的」（X-Op-Age），电脑按当时的时间记；断网时新建的先用临时编号（tmp-…），补发后换成真的
import { onApp } from './app.js'
const KEY = 'm.outbox', IDS = 'm.outbox.ids'
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const put = (k, v) => localStorage.setItem(k, JSON.stringify(v))
let last = Date.now()
const uid = () => { last = Math.max(last + 1, Date.now()); return `${last.toString(36)}-${Array.from(crypto.getRandomValues(new Uint32Array(2)), x => x.toString(36)).join('')}` }
export const pending = () => read(KEY, [])
const save = list => put(KEY, list)
const drop = id => save(pending().filter(o => o.id !== id))
/** 临时编号 → 补发后的真编号 */
export const realId = id => read(IDS, {})[id] ?? id
const mapUrl = url => url.replace(/tmp-[\w-]+/g, realId)
const bookOf = url => /^\/api\/books\/([\w-]+)/.exec(url)?.[1]

// 手机应用的外壳在后台重新连上了：马上补发，不等下一轮
onApp(e => { if (e.type === 'online') { failedAt = 0; kick() } })

class Offline extends Error {}
let failedAt = 0
export const lately = () => Date.now() - failedAt < 15000   // 刚失败过：别让每个操作都等一遍超时
async function send(op, timeout = 10000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout)
  let res
  try {
    res = await fetch(mapUrl(op.url), { method: op.method, signal: ac.signal, headers: { 'Content-Type': 'application/json', 'X-Op-Id': op.id, ...(op.at && { 'X-Op-Age': String(Math.max(0, Date.now() - Date.parse(op.at))) }) }, body: op.body && JSON.stringify(op.body) })
    // 502 / 504：手机连到了电脑，但阅读器没开
    if ([502, 503, 504].includes(res.status)) throw new Offline()
    const data = await res.json().catch(e => { if (res.ok && e.name === 'AbortError') throw new Offline(); return null })
    failedAt = 0
    if (!res.ok) throw Object.assign(new Error(data?.error || String(res.status)), { status: res.status })
    return data
  } catch (e) {
    if (e.status) throw e
    failedAt = Date.now()
    throw new Offline()
  } finally { clearTimeout(t) }
}

/**
 * 写一个操作。连得上就直接发、返回电脑的回答；连不上就记下来，返回 local（页面先拿它显示）。
 * kind 给 overlay 用：ann+ ann~ ann- reply ask bm+ bm-
 */
export async function write(kind, method, url, body, local) {
  if (flushing) await flushing   // 正在补发：等它把临时编号换成真的
  const list = pending()
  const tmp = /(tmp-[\w-]+)/.exec(mapUrl(url))?.[1]
  const add = tmp && list.find(o => o.local?.id === tmp)
  if (add) {
    // 还没补发的新批注：直接改那条「新建」
    if (kind === 'ann~') { Object.assign(add.body, body); Object.assign(add.local, body); save(list); return add.local }
    if (kind === 'ann-' || kind === 'bm-') { save(list.filter(o => o !== add && !o.url.includes(tmp))); return { ok: true } }
  }
  const op = { id: uid(), kind, method, url: mapUrl(url), body, local, at: new Date().toISOString() }
  if (!lately() && list.length) await flush()
  if (lately() || pending().length) { save([...pending(), op]); return local ?? { ok: true } }
  try { return await send(op) } catch (e) {
    if (!(e instanceof Offline)) throw e
    save([...pending(), op])
    return local ?? { ok: true }
  }
}
/** 撤销还没补发的删除，成功返回原来那条 */
export function undoDelete(url) {
  const list = pending(), op = list.find(o => o.kind === 'ann-' && o.url === mapUrl(url))
  if (!op || flushing) return null
  drop(op.id)
  return op.local
}

export async function writePosition(bookId, body) {
  const op = { id: uid(), kind: 'pos', method: 'POST', url: `/api/books/${bookId}/progress`, body, at: new Date().toISOString() }
  const old = pending().filter(o => o.kind === 'pos' && bookOf(o.url) === bookId)
  if (!lately()) try {
    const r = await send(op)
    for (const o of old) drop(o.id)   // 更新的位置已经到了，之前攒的不用再发
    return r
  } catch (e) { if (!(e instanceof Offline)) throw e }
  save([...pending().filter(o => !(o.kind === 'pos' && bookOf(o.url) === bookId && o.at <= op.at)), op])
  return { ok: true, offline: true }
}

export async function writeTime(bookId, body, keepalive = false) {
  const url = `/api/books/${bookId}/progress`, id = uid()
  if (!lately()) {
    // 离开页面时发的等不到回信：发出去就算，不记（最多少记半分钟）
    if (keepalive) return void fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Op-Id': id }, body: JSON.stringify(body) }).catch(() => queueTime(id, url, body, true))
    try { return await send({ id, method: 'POST', url, body }) } catch (e) { return e instanceof Offline ? queueTime(id, url, body, true) : undefined }
  }
  queueTime(id, url, body, false)
}
function queueTime(id, url, body, tried) {
  const list = pending(), at = new Date().toISOString()
  // 发过一次的单独留着、编号不变（电脑可能已经收到了）；从没发过的才互相合并
  const same = !tried && list.find(o => o.kind === 'time' && !o.tried && o.url === url && o.at.slice(0, 13) === at.slice(0, 13) && o.body.activeSection === body.activeSection && o.body.reading === body.reading && o.body.activeSeconds + body.activeSeconds <= 3600)
  if (same) same.body.activeSeconds += body.activeSeconds
  else list.push({ id, kind: 'time', method: 'POST', url, body: { ...body, offlineAt: at }, at, tried })
  save(list)
}

let flushing = null
/** 补发。返回补发成功的条数；还是连不上就留着 */
export function flush() {
  return flushing ??= (async () => {
    let sent = 0
    try {
      for (let op; (op = pending()[0]);) {
        try {
          if (op.kind === 'pos') {
            const res = await fetch(`/api/books/${bookOf(op.url)}`, { signal: AbortSignal.timeout?.(10000) }).catch(() => null)
            if (!res || res.status >= 500 || res.headers.get('x-cc-offline')) { failedAt = Date.now(); break }
            const there = res.ok ? (await res.json()).progress?.updatedAt : null
            if (!res.ok || there > op.at) { drop(op.id); continue }
          }
          save(pending().map(o => o.id === op.id ? { ...o, tried: true } : o))
          const r = await send(op)
          if (op.local?.id?.startsWith?.('tmp-') && r?.id) put(IDS, Object.fromEntries([...Object.entries(read(IDS, {})), [op.local.id, r.id]].slice(-300)))
          drop(op.id); sent++
        } catch (e) {
          if (e instanceof Offline) break
          console.warn('outbox drop', op.kind, op.url, e.message)   // 电脑明确拒绝（比如那条批注在电脑上已经删了）
          drop(op.id)
        }
      }
    } finally { flushing = null }
    if (sent) dispatchEvent(new CustomEvent('outbox-sent', { detail: sent }))
    return sent
  })()
}
const kick = () => { if (!document.hidden && pending().length) flush() }
setInterval(kick, 20000)
addEventListener('online', () => { failedAt = 0; kick() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) { failedAt = 0; kick() } })

/** 把还没补发的操作叠到取回来的数据上（断网时取到的是上次存的） */
export function overlay(bookId, { annotations, messages, bookmarks }) {
  for (const o of pending()) {
    if (bookOf(o.url) !== bookId) continue
    const url = mapUrl(o.url), annId = /annotations\/([\w-]+)/.exec(url)?.[1]
    const i = annotations && annId ? annotations.findIndex(a => a.id === annId) : -1
    if (o.kind === 'ann+' && !annotations?.some(a => a.id === o.local.id)) annotations?.push({ ...o.local })
    else if (o.kind === 'ann~' && i >= 0) annotations[i] = { ...annotations[i], ...o.body }
    else if (o.kind === 'ann-' && i >= 0) annotations.splice(i, 1)
    else if (o.kind === 'reply' && i >= 0) annotations[i] = { ...annotations[i], replies: [...annotations[i].replies, { author: 'me', text: o.body.text, at: o.at }] }
    else if (o.kind === 'ask' && !messages?.some(m => m.id === o.local.id)) messages?.push(o.local)
    else if (o.kind === 'bm+' && !bookmarks?.some(b => b.id === o.local.id)) bookmarks?.push(o.local)
    else if (o.kind === 'bm-' && bookmarks) { const j = bookmarks.findIndex(b => url.endsWith(`/${b.id}`)); if (j >= 0) bookmarks.splice(j, 1) }
  }
}
/** 还没补发的位置（比取回来的新才用） */
export function localPosition(bookId, progress) {
  const o = pending().filter(o => o.kind === 'pos' && bookOf(o.url) === bookId).at(-1)
  return o && !(progress?.updatedAt > o.at) ? { ...o.body, updatedAt: o.at } : progress
}
export const tmpId = () => `tmp-${uid()}`
kick()
