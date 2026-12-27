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
import { duoOn } from './speakers.js'
import { WHO } from './room.js'

export const SWITCH_SECONDS = 120
const QUIET_MS = 15000
const TURN_TIMEOUT = 10 * 60000       // 终端这一轮迟迟没有 Stop 上报，就当它结束了
const HOLD_MS = 8 * 60000             // begin 之后最长暂停投递多久（守护进程中途崩了也会自己恢复）
const GRACE_AFTER_END = 3 * 60000     // 新会话的监听一般几十秒内连上；超时就按真实连接状态算
export const MODES = ['none', 'compact', 'new']

// 双伴读（1.11）开着时每位各一份，互不暂停对方；函数的最后一个参数 who（'claude' | 'agy'）说的是哪一位。关着时不管传什么都是同一份。
const newCtx = (sessionId = null) => ({ sessionId, book: null, touched: false, candidate: null, pending: null })
const newSlot = () => ({
  ctx: newCtx(),
  turnAt: 0,           // 终端里用户说话、这一轮还没结束
  lastActivity: 0,     // 最近一次忙 / 闲变化
  restart: null,       // { since, mode, to, holdUntil }
  graceUntil: 0,
  guard: null,         // 最近一次来问的守护脚本 { id, at }
})
const slots = { one: newSlot(), claude: newSlot(), agy: newSlot() }
const slot = who => slots[duoOn() ? who ?? 'claude' : 'one']
const active = () => duoOn() ? WHO : [undefined]

const push = () => store.events.emit('change', { type: 'status' })
const title = id => getBook(id)?.meta?.title ?? getBook(id)?.title ?? null
export const modeOf = () => { const m = getSettings().companion?.onBookSwitch; return MODES.includes(m) ? m : 'none' }

/** 和 data/companion.json 对齐：换了一个伴读会话（重新启动伴读）就从头认书。没有伴读会话返回 null。 */
function current(who) {
  const sid = readCompanionSession(who)?.sessionId
  if (!sid) return null
  const s = slot(who)
  if (s.ctx.sessionId !== sid) s.ctx = newCtx(sid)
  return s.ctx
}

/** 阅读心跳（index.js 的进度接口，和 proactive.onHeartbeat 同一处）。 */
export function onHeartbeat(bookId, seconds) { for (const who of active()) beat(bookId, seconds, who) }
function beat(bookId, seconds, who) {
  const c = current(who)
  if (!c || slot(who).restart) return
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
export function noteWork({ terminal = false } = {}, who) {
  const c = current(who), s = slot(who)
  if (c) c.touched = true
  if (terminal) s.turnAt = Date.now()
  s.lastActivity = Date.now()
}
/** Stop hook：这一轮结束。 */
export function noteIdle(who) {
  const s = slot(who)
  s.turnAt = 0
  s.lastActivity = Date.now()
}

/** 手上有活：交给它的消息还没做完，或用户在它的终端里说了话还没答完 */
export const working = who => companionStatus.isBusy(who) || !!(slot(who).turnAt && Date.now() - slot(who).turnAt < TURN_TIMEOUT)
function ready(who) {
  if (working(who)) return false
  return Date.now() - Math.max(slot(who).lastActivity, companionStatus.lastChange(who)) >= QUIET_MS
}

/** 守护进程轮询：这个会话有没有要处理的换书。 */
export function status(sessionId, who) {
  const c = current(who)
  const restarting = !!slot(who).restart
  if (!c || c.sessionId !== sessionId) return { pending: null, restarting }
  const mode = modeOf()
  if (!c.pending || mode === 'none') {
    if (c.pending) { c.book = c.pending.to; c.pending = null; c.candidate = null; c.touched = false }
    return { pending: null, restarting }
  }
  const { from, to } = c.pending
  return { pending: { mode, from, to, fromTitle: title(from), toTitle: title(to) }, ready: ready(who), restarting }
}

/** 守护进程准备动手：再确认一次空闲，然后暂停投递。 */
export function begin(sessionId, who) {
  const st = status(sessionId, who), s = slot(who)
  if (!st.pending) return { ok: false, reason: 'none' }
  if (st.restarting) return { ok: false, reason: 'restarting' }
  if (!st.ready) return { ok: false, reason: 'busy' }
  s.restart = { since: Date.now(), mode: st.pending.mode, to: st.pending.to, holdUntil: Date.now() + HOLD_MS }
  s.graceUntil = Date.now() + HOLD_MS
  push()
  return { ok: true, ...st.pending }
}

/** 做完了（或放弃了）：恢复投递。sessionId 是之后的会话（开新会话时是新的 id）。 */
// connected（1.7）：Gemini 驱动换会话时监听一直连着，不需要「等新监听连上」的宽限，不然它退出后还会显示在线几分钟
export function end({ sessionId, book, ok = true, connected = false } = {}, who) {
  const s = slot(who)
  const was = s.restart
  s.restart = null
  if (ok && sessionId) {
    s.ctx = { ...newCtx(sessionId), book: book ?? was?.to ?? s.ctx.book }
    companionStatus.clearBusy(who)
    s.turnAt = 0
    s.graceUntil = connected ? 0 : Date.now() + GRACE_AFTER_END
  } else s.graceUntil = 0   // 放弃了：旧会话还连着，不需要宽限
  s.lastActivity = Date.now()
  push()
  store.events.emit('change', { type: 'inbox' })   // 已经连上的监听立刻来取
  return { ok: true }
}

/** 暂停投递中（/api/inbox/pending 返回空）。 */
export function holding(who) {
  const s = slot(who)
  if (s.restart && Date.now() > s.restart.holdUntil) { s.restart = null; push() }
  return !!s.restart
}
/** 重启期间（以及新会话的监听连上之前）仍算在线。双伴读开着、不说是哪位时：任一位。 */
export const inGrace = who => !who && duoOn() ? WHO.some(w => inGrace(w)) : holding(who) || Date.now() < slot(who).graceUntil
/** 有新的监听连上：不再需要宽限。 */
export function channelConnected(who) { slot(who).graceUntil = 0 }

/** 阅读器顶栏用：正在整理上下文时显示的忙碌状态。 */
export function busySnapshot(who) {
  if (!holding(who)) return null
  return { label: '正在为新书整理上下文', kind: 'context', count: 1, since: slot(who).restart.since }
}

// 守护脚本（scripts/companion.mjs / companion-agy.mjs）每几秒来问一次：伴读还没连上、等人登录时监听不在线，但它在
const GUARD_MS = 12000
export function noteGuard(id, who) { slot(who).guard = { id, at: Date.now() } }
export const guardLive = who => { const g = slot(who).guard; return !!g && Date.now() - g.at < GUARD_MS }
export function clearGuard(who) { slot(who).guard = null }

/** 开关「双伴读」的那一刻：正在线的伴读接着用原来那份 */
export function switchDuo(on, who) {
  const from = on ? 'one' : who, to = on ? who : 'one'
  slots[to] = slots[from]
  slots[from] = newSlot()
}

/** 测试用。 */
export function _reset() { for (const k of Object.keys(slots)) slots[k] = newSlot() }
export const _state = who => slot(who)
