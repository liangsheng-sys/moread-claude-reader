// 伴读会话的实时状态：用的什么模型、是不是正忙（写段评 / 回答问题）。
// 数据来源：scripts/watch.mjs 把收件箱消息交给 Claude（ack）时进入忙碌；伴读会话的 hooks 上报模型和「这一轮结束」。
// 只存在内存里，服务重启或伴读断开就清空。
import { events } from './store.js'
import { T } from './i18n.js'

const BUSY_TIMEOUT = 10 * 60000
let model = null
let backend = null     // 'claude' | 'agy'：在线的伴读用哪个 CLI（1.7）。Claude 的 watch.mjs 不带参数 = claude；Gemini 驱动连上时带 backend=agy
let busy = []          // [{ kind, label, user, at }]，已交给 Claude 但这一轮还没结束的
let timer = null
let changedAt = 0     // 最近一次忙闲变化（换书时整理上下文要等安静一会儿，见 companion-context.js）

const EVENT_LABEL = {
  chapter_complete: () => T('正在写段评'), chapter_entry: () => T('正在写段评'), stuck: () => T('正在看你卡在哪'),
  welcome_back: () => T('正在回顾上次读到哪'), session_end: () => T('正在整理这段阅读的笔记'), break: () => T('正在想提醒你休息的话'),
}
const KIND_LABEL = {
  ask: () => T('正在回答你的问题'), message: () => T('正在回答你的问题'), reply: () => T('正在回复你的批注'), list: () => T('正在整理书单'),
  dict: () => T('正在查词'), gloss: () => T('正在标注生词'), translate: () => T('正在翻译'),
}
const push = () => { changedAt = Date.now(); events.emit('change', { type: 'status' }) }

function arm() {
  clearTimeout(timer)
  timer = busy.length ? setTimeout(() => { busy = []; push() }, BUSY_TIMEOUT) : null
  timer?.unref?.()
}

/** 收件箱消息已交给 Claude。 */
export function markBusy(items) {
  const add = items.map(i => {
    const label = (i.kind === 'event' ? EVENT_LABEL[i.event] : KIND_LABEL[i.kind])?.() ?? T('正在忙')
    return { kind: i.kind, label, user: ['ask', 'message', 'reply'].includes(i.kind), at: Date.now() }
  })
  if (!add.length) return
  busy.push(...add)
  arm(); push()
}

/** 这一轮结束（Stop hook）、伴读断开、或重新上线：回到空闲。 */
export function clearBusy() {
  if (!busy.length) return
  busy = []; arm(); push()
}

export const isBusy = () => busy.length > 0
export const lastChange = () => changedAt

export function setModel(m) {
  m = typeof m === 'string' ? m.trim().slice(0, 80) : ''
  if (!m || m === model) return
  model = m; push()
}

/** 伴读后端：监听连上时（/api/events?client=channel&backend=...）、hooks / 驱动上报时设置。 */
export function setBackend(b) {
  b = b === 'agy' ? 'agy' : b === 'claude' ? 'claude' : null
  if (!b || b === backend) return
  // 换了后端：上一个后端报的模型不能留着显示
  if (backend) model = null
  backend = b; push()
}
export const currentBackend = () => backend

/** 伴读当前上报的模型（原始 id），写进伴读写下的批注 / 回复 / 消息 / 笔记的 model 字段。online 由调用方判断。 */
export const currentModel = () => model

/** 显示用的状态；用户在设置里关掉后不带模型。 */
export function snapshot({ showModel = true, online = true } = {}) {
  // 优先显示用户在等的那条（提问 / 回复），否则显示最近交给 Claude 的
  const cur = busy.find(b => b.user) ?? busy.at(-1)
  return {
    model: online && showModel ? model : null,
    backend: online ? backend ?? 'claude' : null,
    busy: online && cur ? { label: cur.label, kind: cur.kind, count: busy.length, since: cur.at } : null,
  }
}
