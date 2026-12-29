// 轻量 JSON 持久化：每本书一个目录，内存缓存 + 延迟写盘。
import { reachOf } from './read-pos.js'
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'

export const events = new EventEmitter()
events.setMaxListeners(50)

const cache = new Map()
const timers = new Map()
let dataDir = './data'

export function initStore(dir) {
  dataDir = dir
  fs.mkdirSync(path.join(dataDir, 'books'), { recursive: true })
}

/** 数据目录下的一个文件（不经缓存，给自己管读写的模块用） */
export const dataFile = name => path.join(dataDir, name)
export const bookDir = id => path.join(dataDir, 'books', id)
const fileFor = (scope, name) => scope ? path.join(bookDir(scope), `${name}.json`) : path.join(dataDir, `${name}.json`)

export function load(scope, name, fallback) {
  const file = fileFor(scope, name)
  if (cache.has(file)) return cache.get(file)
  let value = fallback
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* 首次使用 */ }
  cache.set(file, value)
  return value
}

// 只读模式（读书提醒的计划任务脚本在服务没开时用）：别的模块顺手补的字段只留在内存，一律不落盘，
// 免得几百毫秒后写回、盖掉刚启动的服务里的编辑
let readOnly = false
export const setReadOnly = on => { readOnly = !!on }

export function save(scope, name, value) {
  const file = fileFor(scope, name)
  cache.set(file, value)
  if (readOnly) return
  clearTimeout(timers.get(file))
  timers.set(file, setTimeout(() => flushFile(file), 300))
}

/** 马上写盘：双伴读的发言权（server/duo.js）用，服务被直接结束也不能忘了谁已经答过 */
export function saveNow(scope, name, value) {
  save(scope, name, value)
  const file = fileFor(scope, name)
  if (readOnly || !timers.has(file)) return
  clearTimeout(timers.get(file))
  flushFile(file)
}

function flushFile(file) {
  timers.delete(file)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(cache.get(file), null, 1))
  fs.renameSync(tmp, file)
}

export function flushAll() {
  for (const [file, timer] of timers) { clearTimeout(timer); flushFile(file) }
}

export const newId = () => randomUUID().slice(0, 8)
export const now = () => new Date().toISOString()
const dayOf = d => {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const today = () => dayOf(new Date())

// ---------- 阅读状态 ----------

export const getState = id => load(id, 'state', { progress: null, furthest: null, readingLog: {}, lastOpened: null })

// 「一段阅读」：相邻两次动作间隔不超过 RUN_GAP_MS 就算同一段，记在 state.lastRun（开始 / 最后一次心跳 / 读了多久 / 页码范围 / 开着没读多久）。
// 新的一段开始时，旧的 lastRun 追加进 state.runs（0.14 起；纪念页「每一段阅读」用），lastRun 仍是最近一段（合上书的小结用）。
// idle：这一段里「开着没读」的秒数。没读的秒数先记在 idlePending，等这一段里又读了才并进 idle，段尾的空等算「离开」不算进这一段。
// 翻页先到、心跳后到，所以只翻页没有读秒时先记在 runDraft，有了读秒再升成 lastRun，免得看一眼就把上一段小结盖掉。老数据没有这两个字段，读取处都要容错。
export const RUN_GAP_MS = 10 * 60000
function touchRun(state, section, seconds) {
  const t = Date.now()
  const live = r => r && t - r.lastBeat <= RUN_GAP_MS
  if (seconds == null) {
    if (live(state.lastRun) && section != null) {
      state.lastRun.from = Math.min(state.lastRun.from, section)
      state.lastRun.to = Math.max(state.lastRun.to, section)
      state.lastRun.lastBeat = t
    } else if (section != null) {
      const d = state.runDraft
      state.runDraft = live(d) ? { ...d, from: Math.min(d.from, section), to: Math.max(d.to, section), lastBeat: t } : { start: t, lastBeat: t, from: section, to: section }
    }
    return
  }
  // 从哪天起有分段记录（0.14 起）：纪念页「每一段阅读」只给这之前的日子列按小时的粗略时长
  state.runsSince ??= t
  if (!live(state.lastRun)) {
    archiveRun(state)
    const d = live(state.runDraft) ? state.runDraft : null
    const s = state.progress?.section ?? 0
    state.lastRun = { start: d?.start ?? t, lastBeat: t, active: 0, from: d?.from ?? s, to: d?.to ?? s }
    delete state.runDraft
  }
  state.lastRun.active += seconds
  state.lastRun.lastBeat = t
  if (state.lastRun.idlePending) { state.lastRun.idle = (state.lastRun.idle ?? 0) + state.lastRun.idlePending; delete state.lastRun.idlePending }
  if (section != null) {
    state.lastRun.from = Math.min(state.lastRun.from, section)
    state.lastRun.to = Math.max(state.lastRun.to, section)
  }
}

const MAX_RUNS = 3000
function archiveRun(state) {
  const r = state.lastRun
  if (!r || !(r.active > 0)) return
  const { idlePending, ...run } = r
  const runs = (state.runs ??= [])
  if (runs.some(x => x.start === run.start)) return
  runs.push(run)
  if (runs.length > MAX_RUNS) runs.splice(0, runs.length - MAX_RUNS)
}
/** 全部有记录的阅读段（0.14 起），最后一段可能还在进行。 */
export const runsOf = state => [...(state.runs ?? []), ...(state.lastRun && state.lastRun.active > 0 && !(state.runs ?? []).some(x => x.start === state.lastRun.start) ? [state.lastRun] : [])]

// ---------- 第几遍（0.14 起） ----------
// state.reading = { n, startedAt, active }：当前是第几遍、什么时候开始、这一遍认真读了多少秒（撤销判断用）；没有＝第 1 遍。
// state.pastReadings = [{ n, startedAt, endedAt, finishedAt, furthest, … }]：以前的每一遍，endedAt 是下一遍开始的时间。
// 两种「读到哪」：furthest 是这一遍读到的最远处（目录 ✓、段评、读完判断、剩余时间）；
// knownFurthest 是用户读到过的最远处（历次取最大，防剧透范围用）。
export const readingNo = state => state?.reading?.n ?? 1
export const pastReadings = state => Array.isArray(state?.pastReadings) ? state.pastReadings : []
export const readingStartedAt = state => state?.reading?.startedAt ?? null
/** 用户读到过的最远位置（历次取最大，不含；节号 + 节内比例，见 read-pos.js）。 */
export function knownReach(state) {
  const all = [state, ...pastReadings(state)].map(reachOf).filter(x => x != null)
  return all.length ? Math.max(...all) : null
}
export function knownFurthest(state) {
  const all = [state?.furthest, ...pastReadings(state).map(r => r.furthest)].filter(x => x != null)
  return all.length ? Math.max(...all) : null
}
/** 某个时刻属于第几遍（按每一遍的开始时间推算）。 */
export function readingAt(state, at) {
  const t = typeof at === 'number' ? at : Date.parse(at)
  let n = 1
  for (const r of pastReadings(state)) if (r.endedAt && t >= Date.parse(r.endedAt)) n = Math.max(n, r.n + 1)
  return n
}
/** 这个时刻在不在当前这一遍里。 */
export const inCurrentReading = (state, at) => { const s = readingStartedAt(state); return !s || Date.parse(at) >= Date.parse(s) }

export const UNDO_MS = 30 * 60000     // 开启后半小时内
export const UNDO_ACTIVE = 10 * 60    // 且这一遍认真读了不到 10 分钟，才能撤销

/** 能不能撤回刚开启的这一遍。 */
export function canUndo(state) {
  const r = state?.reading
  if (!r || r.n < 2 || !pastReadings(state).at(-1)?.saved) return false
  return Date.now() - Date.parse(r.startedAt) < UNDO_MS && (r.active ?? 0) < UNDO_ACTIVE
}

/** 过了撤销窗口，上一遍里存着的撤销用快照就没用了，顺手清掉。 */
function pruneSaved(state) {
  const last = pastReadings(state).at(-1)
  if (last?.saved && !canUndo(state)) delete last.saved
}

/** 给阅读器 / 书库 / 纪念页的摘要。 */
export function readingInfo(state) {
  return {
    n: readingNo(state),
    startedAt: readingStartedAt(state),
    past: pastReadings(state).map(({ n, startedAt, endedAt, finishedAt, furthest }) => ({ n, startedAt, endedAt, finishedAt, furthest })),
    knownFurthest: knownFurthest(state),
    canUndo: canUndo(state),
  }
}

export function updateProgress(id, p, visibleEnd = p.section) {
  const state = getState(id)
  state.progress = { ...p, updatedAt: now() }
  touchRun(state, p.section, null)
  pruneSaved(state)
  // furthestIn：最远那一节里看到了多少（0~1，EPUB 才有；没有 = 按整节读过算，见 read-pos.js）。
  // 1.8.0 及以前的记录没有它：没读完的书在最远那一节再次翻动时开始记，已读完的书不动（整本都算读过）
  const seen = typeof p.inTo === 'number' ? Math.max(0, Math.min(1, p.inTo)) : null
  if (state.furthest == null || visibleEnd > state.furthest) {
    state.furthest = visibleEnd
    if (seen != null) state.furthestIn = seen; else delete state.furthestIn
  } else if (visibleEnd === state.furthest && seen != null && (state.furthestIn != null || !state.finished)) state.furthestIn = Math.max(state.furthestIn ?? 0, seen)
  state.lastOpened = now()
  save(id, 'state', state)
  const g = load(null, 'global', {})
  g.currentBook = id
  save(null, 'global', g)
}

export function addReadingTime(id, seconds) {
  const state = getState(id)
  const key = today()
  const secs = Math.max(0, Math.min(seconds, 120))
  state.readingLog[key] = (state.readingLog[key] ?? 0) + secs
  // 按小时细分，供阅读统计的时段分布
  const hours = (state.readingHours ??= {})[key] ??= {}
  const h = new Date().getHours()
  hours[h] = (hours[h] ?? 0) + secs
  touchRun(state, state.progress?.section ?? null, secs)
  if (state.reading) state.reading.active = (state.reading.active ?? 0) + secs
  pruneSaved(state)
  save(id, 'state', state)
}

/** 手机断网时读的，事后补记：只记到当时的日子和小时，不动「最近一段阅读」（那一段是按现在的时间连着算的） */
export function addPastReadingTime(id, seconds, when, { current = true } = {}) {
  const state = getState(id)
  const key = dayOf(when)
  state.readingLog[key] = (state.readingLog[key] ?? 0) + seconds
  const hours = (state.readingHours ??= {})[key] ??= {}
  hours[when.getHours()] = (hours[when.getHours()] ?? 0) + seconds
  if (current && state.reading) state.reading.active = (state.reading.active ?? 0) + seconds
  save(id, 'state', state)
}

export function addIdleTime(id, seconds) {
  const state = getState(id)
  const key = today()
  state.idleLog ??= {}
  const secs = Math.max(0, Math.min(seconds, 120))
  state.idleLog[key] = (state.idleLog[key] ?? 0) + secs
  if (state.lastRun && Date.now() - state.lastRun.lastBeat <= RUN_GAP_MS) state.lastRun.idlePending = (state.lastRun.idlePending ?? 0) + secs
  save(id, 'state', state)
}

// ---------- 陪伴足迹：交流流水 ----------
// role: user | claude；source: reader | terminal；kind: chat（对话）| annotation | note | memory
export const listExchanges = () => load(null, 'exchanges', [])

export function logExchange(entry) {
  const list = listExchanges()
  list.push({ at: now(), ...entry })
  save(null, 'exchanges', list)
}

// ---------- 批注 / 笔记 / 消息 ----------

export const listAnnotations = id => load(id, 'annotations', [])

export function addAnnotation(id, a) {
  const list = listAnnotations(id)
  const item = { id: newId(), style: 'highlight', color: 'yellow', note: '', replies: [], createdAt: now(), ...a }
  list.push(item)
  save(id, 'annotations', list)
  events.emit('change', { type: 'annotation', bookId: id, item })
  return item
}

// quiet：只改了阅读器自己的状态（看过「新」批注），阅读器收到后不弹「Claude 回复了你」之类的提示
export function updateAnnotation(id, annId, patch, { quiet = false } = {}) {
  const list = listAnnotations(id)
  const item = list.find(a => a.id === annId)
  if (!item) return null
  Object.assign(item, patch)
  save(id, 'annotations', list)
  events.emit('change', { type: 'annotation', bookId: id, item, ...(quiet && { quiet: true }) })
  return item
}

export function replyAnnotation(id, annId, author, text, { images, model, by, to, participant, at = now() } = {}) {
  const list = listAnnotations(id)
  const item = list.find(a => a.id === annId)
  if (!item) return null
  item.replies.push({ author, text, at, ...(participant && { participant }), ...(images?.length && { images }), ...(model && { model }), ...(by && { by }), ...(to && { to }) })
  save(id, 'annotations', list)
  events.emit('change', { type: 'annotation', bookId: id, item })
  return item
}

// 删掉的批注先在内存里留一会儿，阅读器的「撤销」可以原样放回（同一个 id、批注内容、颜色、讨论回复都在）
const trash = new Map() // `${书}/${批注}` -> { item, index, at }
const TRASH_MS = 10 * 60000

export function deleteAnnotation(id, annId) {
  const list = listAnnotations(id)
  const i = list.findIndex(a => a.id === annId)
  if (i < 0) return false
  const [item] = list.splice(i, 1)
  save(id, 'annotations', list)
  const t = Date.now()
  for (const [k, v] of trash) if (t - v.at > TRASH_MS) trash.delete(k)
  trash.set(`${id}/${annId}`, { item, index: i, at: t })
  events.emit('change', { type: 'annotation-deleted', bookId: id, id: annId })
  return true
}

/** 撤销删除：放回原来的位置。超时或已经放回过返回 null。 */
export function restoreAnnotation(id, annId) {
  const key = `${id}/${annId}`
  const t = trash.get(key)
  trash.delete(key)
  if (!t || Date.now() - t.at > TRASH_MS) return null
  const list = listAnnotations(id)
  if (list.some(a => a.id === annId)) return null
  list.splice(Math.min(t.index, list.length), 0, t.item)
  save(id, 'annotations', list)
  events.emit('change', { type: 'annotation', bookId: id, item: t.item })
  return t.item
}

export const listNotes = id => load(id, 'notes', [])

// model（1.7）：伴读写的笔记记下最后一次是哪个模型写的
export function writeNote(id, { noteId, title, content, author, model, by }) {
  const list = listNotes(id)
  let item = noteId ? list.find(n => n.id === noteId) : null
  if (item) Object.assign(item, { title: title ?? item.title, content, updatedAt: now() }, model && { model }, by && { by })
  else {
    item = { id: newId(), title: title ?? '', content, author, createdAt: now(), updatedAt: now(), ...(model && { model }), ...(by && { by }) }
    list.push(item)
  }
  save(id, 'notes', list)
  events.emit('change', { type: 'note', bookId: id, item })
  return item
}

export const listMessages = id => load(id, 'messages', [])

export function addMessage(id, role, text, extra = {}) {
  const list = listMessages(id)
  const item = { id: newId(), role, text, at: now(), ...extra }
  list.push(item)
  save(id, 'messages', list)
  events.emit('change', { type: 'message', bookId: id, item })
  return item
}

// ---------- 给 Claude 的收件箱（阅读器里的「问 Claude」、回复、留言） ----------

export const listInbox = () => load(null, 'inbox', [])

export function pushInbox(entry) {
  const list = listInbox()
  const item = { id: newId(), at: now(), seen: false, ...entry }
  list.push(item)
  if (list.length > 200) list.splice(0, list.length - 200)
  save(null, 'inbox', list)
  events.emit('change', { type: 'inbox', bookId: entry.bookId, item })
  return item
}

/** 待投递的条目。主动陪读事件（kind=event）过期即作废；questionsOnly 时只要用户发来的消息。 */
export function pendingInbox({ questionsOnly = false } = {}) {
  const t = Date.now()
  return listInbox().filter(i => !i.seen && (i.kind === 'event'
    ? !questionsOnly && (!i.expiresAt || Date.parse(i.expiresAt) > t)
    : true))
}

export function takeInbox() {
  const pending = pendingInbox({ questionsOnly: true })
  for (const i of pending) i.seen = true
  if (pending.length) save(null, 'inbox', listInbox())
  return pending
}
