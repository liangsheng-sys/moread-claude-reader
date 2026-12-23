// 记忆「用到没有」的记录（1.6）：单独存 memory-usage.json，不写进 memories.json，也不产生记忆版本。
// 结构：{ memories: { <记忆 id>: { n, last, by: { recall|search|link|boot: { n, last } }, trig: { <触发词小写>: { n, last } } } } }
// n / last 只统计「真用到」的（recall / search / link），boot（核心记忆每次伴读开始都载入）只记在 by.boot 里，不算用到。
// since：开始记录的时间。写盘节流：最多每 30 秒一次，退出时 flush。只是给用户看的参考，不触发任何自动删除。
import * as store from './store.js'

export const VIA = ['recall', 'search', 'link', 'boot']
const THROTTLE_MS = 30000
const FILE = 'memory-usage'

let cur = null
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
// 取一条记忆的记录，字段类型不对的就地重置
const entryFor = (s, id) => {
  if (!isObj(s.memories[id])) s.memories[id] = {}
  const e = s.memories[id]
  if (!isObj(e.by)) e.by = {}
  if (!isObj(e.trig)) delete e.trig
  return e
}
const state = () => {
  if (!cur) {
    cur = store.load(null, FILE, null)
    // 结构不对（被手改坏、合法 JSON 但字段类型错）就当没有记录，下次写盘覆盖；since 若还像样就留着
    if (!isObj(cur)) cur = { memories: {} }
    else if (!isObj(cur.memories)) cur = { since: cur.since, memories: {} }
    if (typeof cur.since !== 'string' || Number.isNaN(Date.parse(cur.since))) delete cur.since   // 不是有效日期就重新从现在开始记
  }
  return cur
}

let dirty = false, timer = null, lastWrite = 0
function writeNow() {
  clearTimeout(timer); timer = null
  if (!dirty) return
  dirty = false; lastWrite = Date.now()
  store.save(null, FILE, state())
}
function schedule() {
  dirty = true
  if (timer) return
  const wait = Math.max(0, lastWrite + THROTTLE_MS - Date.now())
  timer = setTimeout(() => { writeNow(); store.flushAll() }, wait)
  timer.unref?.()
}
/** 立刻落盘（退出前 / 测试用） */
export function flushUsage() { writeNow(); store.flushAll() }
process.on('exit', () => { try { flushUsage() } catch { /* 退出时写不了就算了 */ } })

export const trigKey = t => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const bump = (o, at) => { o.n = (o.n ?? 0) + 1; o.last = at }

/** 记一次：via = recall | search | link | boot；trigger 可选（触发词命中时另记） */
export function recordUse(ids, via) {
  if (!VIA.includes(via)) return
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
  if (!list.length) return
  const at = store.now(), s = state()
  for (const id of new Set(list)) {
    const e = entryFor(s, id)
    bump(isObj(e.by[via]) ? e.by[via] : (e.by[via] = {}), at)
    if (via !== 'boot') bump(e, at)
  }
  schedule()
}
/** 触发词命中：memories 是 [{ id }]，word 是命中的词 */
export function recordTrigger(ids, word) {
  const k = trigKey(word)
  if (!k) return
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
  if (!list.length) return
  const at = store.now(), s = state()
  for (const id of new Set(list)) {
    const e = entryFor(s, id)
    e.trig ??= {}
    bump(isObj(e.trig[k]) ? e.trig[k] : (e.trig[k] = {}), at)
  }
  schedule()
}
/** 彻底删除的记忆，使用记录一起清掉 */
export function clearUsage(id) {
  const s = state()
  if (!s.memories[id]) return
  delete s.memories[id]
  schedule()
}
/** 从哪天开始记录（文件第一次创建时写入，之后不变）。升级前的旧记忆没有使用记录，界面据此不把它们误判成「很久没用」 */
export function usageSince() {
  const s = state()
  if (!s.since) { s.since = store.now(); schedule() }
  return s.since
}
export const usageOf = id => isObj(state().memories[id]) ? state().memories[id] : null
export const allUsage = () => state().memories
