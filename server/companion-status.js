// 伴读会话的实时状态：用的什么模型、是不是正忙（写段评 / 回答问题）。
// 数据来源：scripts/watch.mjs 把收件箱消息交给 Claude（ack）时进入忙碌；伴读会话的 hooks 上报模型和「这一轮结束」。
// 只存在内存里，服务重启或伴读断开就清空。
// 双伴读（1.11）开着时每位各一份，函数最后一个参数 who（'claude' | 'agy'）说的是哪一位；关着时不管传什么都是同一份。
import { events } from './store.js'
import { BACKENDS } from './backends.js'
import { T } from './i18n.js'
import { duoOn, NAMES } from './speakers.js'

const BUSY_TIMEOUT = 10 * 60000
const newSlot = () => ({
  model: null,
  backend: null,     // 'claude' | 'agy'：在线的伴读用哪个 CLI（1.7）。Claude 的 watch.mjs 不带参数 = claude；Gemini 驱动连上时带 backend=agy
  busy: [],          // [{ kind, label, user, at }]，已交给 Claude 但这一轮还没结束的
  timer: null,
  changedAt: 0,      // 最近一次忙闲变化（换书时整理上下文要等安静一会儿，见 companion-context.js）
})
const slots = { one: newSlot(), claude: newSlot(), agy: newSlot() }
const slot = who => slots[duoOn() ? who ?? 'claude' : 'one']

const EVENT_LABEL = {
  chapter_complete: () => T('正在写段评'), chapter_entry: () => T('正在写段评'), stuck: () => T('正在看你卡在哪'),
  welcome_back: () => T('正在回顾上次读到哪'), session_end: () => T('正在整理这段阅读的笔记'), break: () => T('正在想提醒你休息的话'),
}
const KIND_LABEL = {
  ask: () => T('正在回答你的问题'), message: () => T('正在回答你的问题'), reply: () => T('正在回复你的批注'), list: () => T('正在整理书单'),
  dict: () => T('正在查词'), gloss: () => T('正在标注生词'), translate: () => T('正在翻译'),
  talk: i => T('正在回应 {name}', { name: NAMES[i.from] ?? '' }),   // 双伴读：接另一位的话
}
const push = s => { s.changedAt = Date.now(); events.emit('change', { type: 'status' }) }

function arm(s) {
  clearTimeout(s.timer)
  s.timer = s.busy.length ? setTimeout(() => { s.busy = []; push(s) }, BUSY_TIMEOUT) : null
  s.timer?.unref?.()
}

/** 收件箱消息已交给 Claude。 */
export function markBusy(items, who) {
  const s = slot(who)
  const add = items.map(i => {
    const label = (i.kind === 'event' ? EVENT_LABEL[i.event] : KIND_LABEL[i.kind])?.(i) ?? T('正在忙')
    return { kind: i.kind, label, user: ['ask', 'message', 'reply', 'talk'].includes(i.kind), at: Date.now() }
  })
  if (!add.length) return
  s.busy.push(...add)
  arm(s); push(s)
}

/** 这一轮结束（Stop hook）、伴读断开、或重新上线：回到空闲。 */
export function clearBusy(who) {
  const s = slot(who)
  if (!s.busy.length) return
  s.busy = []; arm(s); push(s)
}

export const isBusy = who => slot(who).busy.length > 0
export const lastChange = who => slot(who).changedAt

export function setModel(m, who) {
  const s = slot(who)
  m = typeof m === 'string' ? m.trim().slice(0, 80) : ''
  if (!m || m === s.model) return
  s.model = m; push(s)
}

/** 伴读后端：监听连上时（/api/events?client=channel&backend=...）、hooks / 驱动上报时设置。 */
export function setBackend(b, who) {
  const s = slot(who)
  b = BACKENDS.includes(b) ? b : null
  if (!b || b === s.backend) return
  // 换了后端：上一个后端报的模型不能留着显示
  if (s.backend) s.model = null
  s.backend = b; push(s)
}
export const currentBackend = who => slot(who).backend

/** 伴读当前上报的模型（原始 id），写进伴读写下的批注 / 回复 / 消息 / 笔记的 model 字段。online 由调用方判断。 */
export const currentModel = who => slot(who).model

/** 显示用的状态；用户在设置里关掉后不带模型。 */
export function snapshot({ showModel = true, online = true, who } = {}) {
  const { model, backend, busy } = slot(who)
  // 优先显示用户在等的那条（提问 / 回复），否则显示最近交给 Claude 的
  const cur = busy.find(b => b.user) ?? busy.at(-1)
  return {
    model: online && showModel ? model : null,
    backend: online ? backend ?? 'claude' : null,
    busy: online && cur ? { label: cur.label, kind: cur.kind, count: busy.length, since: cur.at } : null,
  }
}

// ---------- 双伴读：每位的监听连着没有 ----------

const conns = Object.fromEntries(BACKENDS.map(k => [k, 0]))   // 关着时也数着，打开开关的那一刻就知道谁在
export const connect = (who, delta) => { conns[who] = Math.max(0, conns[who] + delta) }
export const connected = who => conns[who] > 0

/** 开关「双伴读」的那一刻：正在线的伴读（who）接着用原来的状态 */
export function switchDuo(on, who) {
  const from = on ? slots.one : slots[who], to = on ? slots[who] : slots.one
  Object.assign(to, { model: from.model, backend: from.backend, busy: from.busy, changedAt: Date.now() })
  clearTimeout(from.timer)
  Object.assign(from, newSlot())
  arm(to)
}
