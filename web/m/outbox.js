// 断网时的写操作：先记在手机里（localStorage），页面照常显示，连上后按顺序补发。
// 每个操作带一个编号，电脑那边同一个编号只做一次（server/remote.js），所以「发到了但没收到回信」时重发不会重复。
//  - 进度：每本书只留最新的位置；能不能盖掉电脑上的，由电脑判断（server/index.js 的 behindOf）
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
onApp(e => { if (e.type === 'online') reconnect() })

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
    if (!res.ok) throw Object.assign(new Error(data?.error || String(res.status)), { status: res.status, code: data?.code })
    return data
  } catch (e) {
    if (e.status) throw e
    failedAt = Date.now()
    throw new Offline()
  } finally { clearTimeout(t) }
}

/** 这台手机的编号：电脑据此分清「最后的进度是不是这台手机自己写的」 */
export const me = (() => { let v = null; try { v = localStorage.getItem('m.device'); if (!v) localStorage.setItem('m.device', v = uid()) } catch {} return v ?? uid() })()

// 每本书最后发成的位置（时间是电脑给的）：手机里存的那份书籍资料可能更旧，断网重开时不能倒回去
const LAST = 'm.lastpos'
export const lastSent = bookId => read(LAST, {})[bookId] ?? null
const isNew = o => o.kind === 'ann+' || o.kind === 'ask' || o.kind === 'bm+'   // 带临时编号的新建
const results = new Map()   // 刚发完的操作 → 电脑的回答 / 拒绝的原因，给正在等的 write 用
/** 先存进手机再发：发送途中退出、断网都不会丢。发成了返回电脑的回答，没发成返回 undefined（留着补发） */
async function submit(op) {
  const queued = lately()
  save([...pending(), queued ? { ...op, queued } : op])
  if (queued) return
  results.set(op.id, null)
  try {
    await flush()
    const r = results.get(op.id)
    if (r?.error) throw r.error
    return r?.data
  } finally { results.delete(op.id) }
}

/**
 * 写一个操作。连得上就返回电脑的回答；连不上就留着，返回 local（页面先拿它显示）。
 * kind 给 overlay 用：ann+ ann~ ann- ann!（撤销删除） reply ask bm+ bm~ bm-
 */
export async function write(kind, method, url, body, local) {
  const list = pending()
  const tmp = /(tmp-[\w-]+)/.exec(mapUrl(url))?.[1]
  const add = tmp && list.find(o => isNew(o) && o.local?.id === tmp)
  if (add && !add.tried) {
    // 从没发出去过的新批注或书签：直接改那条「新建」。发过的（可能已经到了，只是没收到回信）不能这样，要照常排在后面
    if (kind === 'ann~' || kind === 'bm~') { Object.assign(add.body, body); Object.assign(add.local, body); save(list); return add.local }
    if (kind === 'ann-' || kind === 'bm-') { save(list.filter(o => o !== add && !o.url.includes(tmp))); return { ok: true } }
  }
  return await submit({ id: uid(), kind, method, url: mapUrl(url), body, local, at: new Date().toISOString() }) ?? local ?? { ok: true }
}
/** 撤销从没发出去过的删除，成功返回原来那条。发过的可能已经删了，得用 ann! 请电脑放回来 */
export function undoDelete(url) {
  const op = pending().find(o => o.kind === 'ann-' && mapUrl(o.url) === mapUrl(url))
  if (!op || op.tried) return null
  drop(op.id)
  return op.local
}

function rememberPosition(op, at) {
  const bookId = bookOf(op.url)
  const last = read(LAST, {})
  if (last[bookId]?.updatedAt > at) return
  delete last[bookId]
  last[bookId] = { ...op.body, updatedAt: at }
  put(LAST, Object.fromEntries(Object.entries(last).slice(-300)))
}

/** 位置。body 里带 basedOn（这一页知道的、电脑上最后一次进度的时间）和 moved（翻过页没有），能不能盖掉由电脑判断 */
export async function writePosition(bookId, body) {
  const old = pending().filter(o => o.kind === 'pos' && bookOf(o.url) === bookId)
  if (old.some(o => o.body.moved && o.body.basedOn === body.basedOn)) body = { ...body, moved: true }   // 上次断网时翻过页，这次只是重新打开
  save(pending().filter(o => !old.some(x => x.id === o.id)))   // 只留最新的位置
  const op = { id: uid(), kind: 'pos', method: 'POST', url: `/api/books/${bookId}/progress`, body: { ...body, by: me }, at: new Date().toISOString() }
  // WebKit 切走时不能等 flush 的微任务再发。和时长一样，先落本机，保留同一编号补发。
  if (globalThis.document?.hidden && !lately()) {
    save([...pending(), { ...op, tried: true }])
    void fetch(op.url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Op-Id': op.id }, body: JSON.stringify(op.body) })
      .then(r => r.ok ? r.json() : null).then(r => {
        if (!r?.at) return
        rememberPosition(op, r.at)
        drop(op.id)
      }).catch(() => {})
    return { ok: true, offline: true }
  }
  return await submit(op) ?? { ok: true, offline: true }
}

export async function writeTime(bookId, body, keepalive = false) {
  const url = `/api/books/${bookId}/progress`, list = pending(), at = new Date().toISOString()
  // 发过一次的单独留着、编号不变（电脑可能已经收到了）；从没发过的才互相合并
  const same = list.find(o => o.kind === 'time' && !o.tried && o.url === url && o.at.slice(0, 13) === at.slice(0, 13) && o.body.activeSection === body.activeSection && o.body.reading === body.reading && o.body.activeSeconds + body.activeSeconds <= 3600)
  if (same) { same.body.activeSeconds += body.activeSeconds; save(list) }
  else if (keepalive && !lately()) {
    // 离开页面：等不到回信也没关系，下次打开会用同一个编号再发，电脑只记一次
    const id = uid()
    save([...list, { id, kind: 'time', method: 'POST', url, body, at, tried: true }])
    return void fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Op-Id': id }, body: JSON.stringify(body) }).then(r => { if (r.ok) drop(id) }, () => {})
  } else save([...list, { id: uid(), kind: 'time', method: 'POST', url, body, at }])
  if (!lately()) await flush()
}

// 电脑明确说「没有这个 / 不行」才算处理完；它自己出错（500 之类）时留着，下一轮再试
const REFUSED = new Set([400, 404, 405, 409, 410, 413, 415, 422])
const HOLD_MS = 90 * 86400000   // 书不在书库里（移走了、盘没挂上）：等这么久
let flushing = null
/** 按顺序补发。返回补发成功的条数；还是连不上就留着 */
export function flush() {
  return flushing ??= (async () => {
    await null   // 让 flushing 先赋上值：下面万一一步都不用等，finally 会先跑，锁就再也解不开
    let sent = 0
    const skip = new Set(), noBook = new Set()   // 这一轮出过错的、书不在的，先做别的
    try {
      for (let op; (op = pending().find(o => !skip.has(o.id) && !noBook.has(bookOf(o.url))));) {
        const wait = /tmp-[\w-]+/.exec(mapUrl(op.url))?.[0]
        if (wait) {
          // 它要改的那条新批注还没发成就一起等；那条已经没了，它也没用了
          if (pending().some(o => isNew(o) && o.local?.id === wait)) skip.add(op.id); else drop(op.id)
          continue
        }
        try {
          save(pending().map(o => o.id === op.id ? { ...o, tried: true } : o))
          // 隔了一阵才发的时长：记到当时，不当作现在正在读
          const late = op.kind === 'time' && Date.now() - Date.parse(op.at) > 60000
          const r = await send(late ? { ...op, body: { ...op.body, offlineAt: op.at } } : op)
          if (isNew(op) && op.local?.id && r?.id) put(IDS, Object.fromEntries([...Object.entries(read(IDS, {})), [op.local.id, r.id]].slice(-300)))
          if (results.has(op.id)) results.set(op.id, { data: r })
          else if (op.kind !== 'time' && (op.tried || op.queued)) sent++   // 平时在线的心跳不算「补上了」
          if (op.kind === 'pos' && r?.at) rememberPosition(op, r.at)
          drop(op.id)
          if (r?.behind) dispatchEvent(new CustomEvent('outbox-behind', { detail: { bookId: bookOf(op.url), progress: r.behind } }))
        } catch (e) {
          if (e instanceof Offline) break
          if (e.code === 'book' && Date.now() - Date.parse(op.at) < HOLD_MS) {
            noBook.add(bookOf(op.url))
            if (!op.held) save(pending().map(o => o.id === op.id ? { ...o, held: true } : o))
            continue
          }
          if (!REFUSED.has(e.status)) { skip.add(op.id); continue }
          if (op.kind === 'ann!' && e.status === 410 && op.local?.author === 'me' && !op.local.replies?.length) {
            // 删除太久，电脑放不回来了：照原样重新加一条（带讨论的、Claude 写的没法照原样加，就算了）
            const { section, quote, cfi, pin, style, color, note } = op.local
            save(pending().map(o => o.id === op.id ? { ...o, id: uid(), kind: 'ann+', url: `/api/books/${bookOf(op.url)}/annotations`, body: { section, quote, cfi, pin, style, color, note }, local: { ...op.local, id: tmpId() }, tried: false } : o))
            continue
          }
          console.warn('outbox drop', op.kind, op.url, e.message)   // 电脑明确拒绝（比如那条批注在电脑上已经删了）
          if (results.has(op.id)) results.set(op.id, { error: e })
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
// 恢复联网时上次请求可能还没收到断网错误。等它结束后再试，避免错过这次重连。
async function reconnect() {
  if (flushing) await flushing
  failedAt = 0
  kick()
}
addEventListener('online', reconnect)
document.addEventListener('visibilitychange', () => { if (!document.hidden) reconnect() })

/** 把还没补发的操作叠到取回来的数据上（断网时取到的是上次存的） */
export function overlay(bookId, { annotations, messages, bookmarks }) {
  for (const o of pending()) {
    if (bookOf(o.url) !== bookId) continue
    const url = mapUrl(o.url), annId = /annotations\/([\w-]+)/.exec(url)?.[1]
    const i = annotations && annId ? annotations.findIndex(a => a.id === annId) : -1
    if (o.kind === 'ann+' && !annotations?.some(a => a.id === o.local.id)) annotations?.push({ ...o.local })
    else if (o.kind === 'ann~' && i >= 0) annotations[i] = { ...annotations[i], ...o.body }
    else if (o.kind === 'ann-' && i >= 0) annotations.splice(i, 1)
    else if (o.kind === 'ann!' && !annotations?.some(a => a.id === annId)) annotations?.push({ ...o.local, id: annId })
    else if (o.kind === 'reply' && i >= 0) annotations[i] = { ...annotations[i], replies: [...annotations[i].replies, { author: 'me', text: o.body.text, at: o.at }] }
    else if (o.kind === 'ask' && !messages?.some(m => m.id === o.local.id)) messages?.push(o.local)
    else if (o.kind === 'bm+' && !bookmarks?.some(b => b.id === o.local.id)) bookmarks?.push(o.local)
    else if ((o.kind === 'bm~' || o.kind === 'bm-') && bookmarks) {
      const j = bookmarks.findIndex(b => url.endsWith('/' + (b.id.startsWith('tmp-') ? realId(b.id) : b.id)))
      if (j < 0) continue
      if (o.kind === 'bm-') bookmarks.splice(j, 1)
      else bookmarks[j] = { ...bookmarks[j], name: o.body.name }
    }
  }
}
/** 还没补发的位置：电脑上没有别的进度、也没换一遍重读，才拿它显示 */
export function localPosition(bookId, progress, reading) {
  const last = lastSent(bookId)
  if (last && !(progress?.updatedAt >= last.updatedAt) && (progress || !last.basedOn) && (!reading || ((reading.n ?? 1) === last.reading && (reading.startedAt ?? null) === last.readingSince))) progress = last
  const o = pending().filter(o => o.kind === 'pos' && bookOf(o.url) === bookId).at(-1)
  if (!o || (progress && progress.by !== me && progress.updatedAt !== o.body.basedOn)) return progress
  if (reading && ((reading.n ?? 1) !== o.body.reading || (reading.startedAt ?? null) !== o.body.readingSince)) return progress
  if (!progress && o.body.basedOn) return progress   // 电脑上清掉了（比如开始新的一遍）
  return { ...o.body, updatedAt: progress?.updatedAt ?? o.at }
}
export const tmpId = () => `tmp-${uid()}`
kick()
