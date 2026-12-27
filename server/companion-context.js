// 伴读会话的上下文跟着书走（设置「换书时」：不处理 / 压缩 / 开新会话）。
// 服务端只负责判断「伴读换到了另一本书」并置一个待处理标记；真正动手（结束 claude、压缩或换新会话、重启）的是
// scripts/companion.mjs 里的守护循环：它轮询 GET /api/companion/context，等伴读空闲了先 begin、做完再 end。
//
// 怎么算「换书了」：
// - 每个伴读会话（data/companion.json 的 sessionId）记一本「上下文里的书」：会话开始后第一本有阅读心跳的书。
// - 在另一本书上累计认真读了 SWITCH_SECONDS（阅读心跳的有效时长，页面可见且有操作才算；误点开一下、翻两页就走不会到），
//   中途没回到原来那本，才算换书。回到原来那本就清零。
// - 这个会话还没为原来那本书干过活（没收到过阅读器消息、终端里也没说过话），换书只是悄悄改记一下，不重启。
// 等待时机：伴读不忙（companion-status 的忙闲，由 watch.mjs 的 ack 和 Stop hook 上报）、终端里没有正在回答的一轮，
// 并且已经安静了 QUIET_MS，才回报 ready。
//
// 重启期间：
// - 收件箱暂不投递（/api/inbox/pending 返回空），新会话的监听连上后再补发，消息不丢；
// - 「Claude 在线」保持为真（GRACE），主动陪读任务照常进收件箱排队，不会因为短暂离线记成「没派出去」。
// 只存在内存里：服务重启后从下一次心跳重新认书，最多少触发一次。
import * as store from './store.js'
import { getSettings } from './settings.js'
import { getBook } from './library.js'
import { readCompanionSession } from './persona.js'
import * as companionStatus from './companion-status.js'

export const SWITCH_SECONDS = 120
const QUIET_MS = 15000
const TURN_TIMEOUT = 10 * 60000       // 终端这一轮迟迟没有 Stop 上报，就当它结束了
const HOLD_MS = 8 * 60000             // begin 之后最长暂停投递多久（守护进程中途崩了也会自己恢复）
const GRACE_AFTER_END = 3 * 60000     // 新会话的监听一般几十秒内连上；超时就按真实连接状态算
export const MODES = ['none', 'compact', 'new']

let ctx = { sessionId: null, book: null, touched: false, candidate: null, pending: null }
let turnAt = 0           // 终端里用户说话、这一轮还没结束
let lastActivity = 0     // 最近一次忙 / 闲变化
let restart = null       // { since, mode, to, holdUntil }
let graceUntil = 0

const push = () => store.events.emit('change', { type: 'status' })
const title = id => getBook(id)?.meta?.title ?? getBook(id)?.title ?? null
export const modeOf = () => { const m = getSettings().companion?.onBookSwitch; return MODES.includes(m) ? m : 'none' }

/** 和 data/companion.json 对齐：换了一个伴读会话（重新启动伴读）就从头认书。没有伴读会话返回 null。 */
function current() {
  const sid = readCompanionSession()?.sessionId
  if (!sid) return null
  if (ctx.sessionId !== sid) ctx = { sessionId: sid, book: null, touched: false, candidate: null, pending: null }
  return ctx
}

/** 阅读心跳（index.js 的进度接口，和 proactive.onHeartbeat 同一处）。 */
export function onHeartbeat(bookId, seconds) {
  const c = current()
  if (!c || restart) return
  if (!c.book) { c.book = bookId; return }
  if (bookId === c.book) { c.candidate = null; c.pending = null; return }
  if (c.candidate?.book !== bookId) c.candidate = { book: bookId, seconds: 0 }
  c.candidate.seconds += seconds
  if (c.candidate.seconds < SWITCH_SECONDS) return
  // 换书成立
  if (!c.touched || modeOf() === 'none') { c.book = bookId; c.candidate = null; c.pending = null; c.touched = false; return }
  c.pending = { from: c.book, to: bookId, at: Date.now() }
}

/** 伴读会话为当前这本书干了活：收件箱消息交给了 Claude（ack），或用户在伴读终端里说了话。 */
export function noteWork({ terminal = false } = {}) {
  const c = current()
  if (c) c.touched = true
  if (terminal) turnAt = Date.now()
  lastActivity = Date.now()
}
/** Stop hook：这一轮结束。 */
export function noteIdle() {
  turnAt = 0
  lastActivity = Date.now()
}

/** 手上有活：交给它的消息还没做完，或用户在它的终端里说了话还没答完 */
export const working = () => companionStatus.isBusy() || !!(turnAt && Date.now() - turnAt < TURN_TIMEOUT)
function ready() {
  if (working()) return false
  return Date.now() - Math.max(lastActivity, companionStatus.lastChange()) >= QUIET_MS
}

/** 守护进程轮询：这个会话有没有要处理的换书。 */
export function status(sessionId) {
  const c = current()
  if (!c || c.sessionId !== sessionId) return { pending: null, restarting: !!restart }
  const mode = modeOf()
  if (!c.pending || mode === 'none') {
    if (c.pending) { c.book = c.pending.to; c.pending = null; c.candidate = null; c.touched = false }
    return { pending: null, restarting: !!restart }
  }
  const { from, to } = c.pending
  return { pending: { mode, from, to, fromTitle: title(from), toTitle: title(to) }, ready: ready(), restarting: !!restart }
}

/** 守护进程准备动手：再确认一次空闲，然后暂停投递。 */
export function begin(sessionId) {
  const s = status(sessionId)
  if (!s.pending) return { ok: false, reason: 'none' }
  if (s.restarting) return { ok: false, reason: 'restarting' }
  if (!s.ready) return { ok: false, reason: 'busy' }
  restart = { since: Date.now(), mode: s.pending.mode, to: s.pending.to, holdUntil: Date.now() + HOLD_MS }
  graceUntil = Date.now() + HOLD_MS
  push()
  return { ok: true, ...s.pending }
}

/** 做完了（或放弃了）：恢复投递。sessionId 是之后的会话（开新会话时是新的 id）。 */
// connected（1.7）：Gemini 驱动换会话时监听一直连着，不需要「等新监听连上」的宽限，不然它退出后还会显示在线几分钟
export function end({ sessionId, book, ok = true, connected = false } = {}) {
  const was = restart
  restart = null
  if (ok && sessionId) {
    ctx = { sessionId, book: book ?? was?.to ?? ctx.book, touched: false, candidate: null, pending: null }
    companionStatus.clearBusy()
    turnAt = 0
    graceUntil = connected ? 0 : Date.now() + GRACE_AFTER_END
  } else graceUntil = 0   // 放弃了：旧会话还连着，不需要宽限
  lastActivity = Date.now()
  push()
  store.events.emit('change', { type: 'inbox' })   // 已经连上的监听立刻来取
  return { ok: true }
}

/** 暂停投递中（/api/inbox/pending 返回空）。 */
export function holding() {
  if (restart && Date.now() > restart.holdUntil) { restart = null; push() }
  return !!restart
}
/** 重启期间（以及新会话的监听连上之前）仍算在线。 */
export const inGrace = () => holding() || Date.now() < graceUntil
/** 有新的监听连上：不再需要宽限。 */
export function channelConnected() { graceUntil = 0 }

/** 阅读器顶栏用：正在整理上下文时显示的忙碌状态。 */
export function busySnapshot() {
  if (!holding()) return null
  return { label: '正在为新书整理上下文', kind: 'context', count: 1, since: restart.since }
}

/** 测试用。 */
export function _reset() { ctx = { sessionId: null, book: null, touched: false, candidate: null, pending: null }; turnAt = 0; lastActivity = 0; restart = null; graceUntil = 0 }
export const _state = () => ({ ctx, turnAt, lastActivity, restart, graceUntil })
