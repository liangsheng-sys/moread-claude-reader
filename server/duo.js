// 双伴读（1.11）：Claude 和 Gemini 同时陪读。这里把发言权状态机（server/room.js）接到收件箱、在线状态和存盘上。
// - data/room.json：公共记录（谁在哪说了什么）和发言权；轮到谁，先把他没看过的记录附在消息前，再让他说
// - 每一次变动都走 run()：收进新消息 → 做事 → 收掉说完的 / 超时的 → 存盘 → 有人可以来取了就通知监听
// 只在设置 companion.duo.enabled 开着时起作用；关着时这个文件里的东西都不会跑。
import * as store from './store.js'
import * as R from './room.js'
import { getSettings } from './settings.js'
import { getBook } from './library.js'
import { cleanLine, fenceText } from './fence.js'
import * as companionStatus from './companion-status.js'
import * as companionContext from './companion-context.js'
import { readCompanionSession } from './persona.js'
import { duoOn, NAMES, speakerOf } from './speakers.js'

const { WHO, other } = R
// here / hereGuard：监听断开后多久之内还算在桌上（Claude 的监听每半小时要重连；守护脚本还在的话多等一会儿）
// MOREAD_TEST_DUO_MS 仅测试用：JSON，缩短这些时间
const TIMES = { ...R.TIMES, here: 20000, hereGuard: 60000, beat: 1000, ...(process.env.MOREAD_TEST_DUO_MS && JSON.parse(process.env.MOREAD_TEST_DUO_MS)) }
const RECORD_CHARS = 4000
const USER_KINDS = new Set(['ask', 'message', 'reply'])

const conf = () => getSettings().companion?.duo ?? {}
const defaultWho = () => getSettings().companion?.backend === 'agy' ? 'agy' : 'claude'
const lastOn = { claude: 0, agy: 0 }
let s = null

function env(fetching) {
  const now = Date.now(), e = { now, on: {}, here: {}, gone: {}, guarded: {}, exactIdle: { claude: false, agy: true }, first: defaultWho(), crossTalk: conf().crossTalk ?? 2, times: TIMES }
  for (const w of WHO) {
    const conn = companionStatus.connected(w), guard = companionContext.guardLive(w), hold = companionContext.inGrace(w)
    if (conn) lastOn[w] = now
    const away = now - lastOn[w]
    e.on[w] = (conn || fetching === w) && !companionContext.holding(w)
    e.here[w] = e.on[w] || hold || away < (guard ? TIMES.hereGuard : TIMES.here)
    e.gone[w] = !conn && !guard && !hold && away >= TIMES.here
    e.guarded[w] = !!readCompanionSession(w)
  }
  return e
}

function room() {
  if (s) return s
  s = { ...R.newRoom(), ...store.load(null, 'room', null) }
  // 服务刚起来：关掉之前在桌上的那几位给一点时间重新连上
  for (const w of s.present ?? []) lastOn[w] = Date.now()
  R.recover(s, env())
  return s
}

// ---------- 收件箱 → 发言权 ----------

/** 被回复的批注：讨论里最近发言的 AI，没有就是写批注的 AI */
function threadAi(i) {
  const a = i.annotationId && store.listAnnotations(i.bookId).find(x => x.id === i.annotationId)
  if (!a) return null
  return [a, ...a.replies].map(speakerOf).filter(x => R.WHO.includes(x)).at(-1) ?? null
}

function ingest(e) {
  const known = new Set([...s.items.map(i => i.id), ...s.closed])
  for (const i of store.pendingInbox()) {
    if (known.has(i.id)) continue
    if (USER_KINDS.has(i.kind)) {
      R.addUser(s, { id: i.id, mention: R.mentions(i.text), author: i.kind === 'reply' ? threadAi(i) : null }, e)
      R.addEntry(s, {
        at: i.at, by: 'me', kind: i.kind === 'reply' ? 'reply' : 'message', bookId: i.bookId ?? null, section: i.section ?? null, item: i.id,
        ...(i.annotationId && { annotationId: i.annotationId, replyAt: i.replyAt }), ...(i.messageId ? { messageId: i.messageId } : !i.replyAt && { text: i.text ?? '' }),
      })
    } else if (i.kind === 'event') R.addTask(s, { id: i.id, pref: i.pref, after: i.after, expiresAt: i.expiresAt }, e)
    // 查词、注释、翻译给 Gemini；书单给上一回合先答的那位
    else R.addTask(s, { id: i.id, lane: 'quick', pref: i.kind === 'list' ? s.lastFirst ?? e.first : 'agy' }, e)
  }
}

function syncInbox() {
  const items = new Map(s.items.map(i => [i.id, i])), closed = new Set(s.closed)
  const list = store.listInbox()
  let changed = false
  for (const i of list) {
    const it = items.get(i.id)
    const seen = it ? R.delivered(it) : closed.has(i.id) ? true : i.seen
    if (seen !== i.seen) { i.seen = seen; changed = true }
    if (it) for (const w of WHO) if (it.debt[w] === 'given' && !i.given?.[w]) { (i.given ??= {})[w] = store.now(); changed = true }
  }
  // 收件箱只留最近 200 条，挤掉的就不再排
  const ids = new Set(list.map(i => i.id))
  for (const it of [...s.items]) if (!ids.has(it.id)) s.items.splice(s.items.indexOf(it), 1)
  if (changed) store.saveNow(null, 'inbox', list)
}

let core = '', log = '', offers = '', floorNow = '', told = 0
function commit(e) {
  s.present = WHO.filter(w => e.here[w])
  const c = JSON.stringify([s.items, s.turns, s.talk, s.lastFirst, s.lastLast, s.chapter, s.closed.length, s.sessions, s.seen, s.present]), l = `${s.seq}`
  // 先把刚写的话、批注落盘再记「谁答过了」：反过来的话，服务被直接结束时会记着答过、答的话却没了
  if (c !== core) { store.flushAll(); store.saveNow(null, 'room', s) }
  else if (l !== log) store.save(null, 'room', s)
  core = c; log = l
  const o = WHO.filter(w => R.peek(s, w, e)).join()
  if (o && (o !== offers || e.now - told > 10000)) { told = e.now; store.events.emit('change', { type: 'inbox' }) }
  offers = o
  const f = JSON.stringify(R.floor(s, e))
  if (f !== floorNow) { floorNow = f; store.events.emit('change', { type: 'status' }) }
}

/** fetching：这位正在来取消息（没连监听、直接调 get_questions 的也算在） */
function run(fn, fetching) {
  room()
  if (fetching) lastOn[fetching] = Date.now()
  const e = env(fetching)
  for (const w of WHO) { const c = readCompanionSession(w); R.newSession(s, w, c?.sessionId, e, !!c?.personaId && !e.exactIdle[w] && e.now - Date.parse(c.startedAt ?? 0) < TIMES.fresh) }
  ingest(e)
  R.tick(s, e)
  const r = fn?.(s, e)
  R.tick(s, e)
  syncInbox()
  commit(e)
  return r
}

let timer = null
/** 服务启动时调一次。 */
export function start() {
  store.events.on('change', e => { if (e.type === 'inbox' && e.item && duoOn()) run() })
  if (duoOn()) run()
  else leftovers()
  timer = setInterval(() => { if (duoOn()) try { run() } catch (e) { console.error('[双伴读]', e) } }, TIMES.beat)
  timer.unref()
}

// ---------- 打开 / 关掉 ----------

let dismissed = null   // 关掉双伴读时两位都在：不是默认的那位请他退出 { who, busy, at }

/** 关着时收件箱回到「一条消息只交一次」：已经交给过任何一位的都算交过了 */
function leftovers() {
  const old = store.load(null, 'room', null)
  if (!old?.items?.length && !old?.turns?.claude && !old?.turns?.agy) return
  s = { ...R.newRoom(), ...old }
  const given = new Set(s.items.filter(i => i.answered || Object.values(i.debt).some(d => d !== 'wait')).map(i => i.id))
  const list = store.listInbox()
  for (const i of list) if (given.has(i.id)) i.seen = true
  store.saveNow(null, 'inbox', list)
  Object.assign(s, { items: [], turns: { claude: null, agy: null }, talk: null, released: [], closed: [...s.closed, ...given].slice(-300) })
  store.saveNow(null, 'room', s)
}

/** 改设置之前调：记下谁在、忙不忙，给 toggled 用 */
export const beforeToggle = () => ({ on: duoOn(), backend: companionStatus.currentBackend(), busy: Object.fromEntries(WHO.map(w => [w, companionStatus.isBusy(w)])) })
/** 改完设置之后调：开关变了就把正在线的伴读接过去（或接回来） */
export function toggled(before) {
  const on = duoOn()
  if (on === before.on) return
  if (on) {
    dismissed = null
    const w = before.backend ?? defaultWho()
    companionStatus.switchDuo(true, w)
    companionContext.switchDuo(true, w)
    run()
    return
  }
  const live = WHO.filter(w => companionStatus.connected(w))
  const keep = live.length === 1 ? live[0] : defaultWho()
  if (live.length === 2) dismissed = { who: other(keep), busy: before.busy[other(keep)], at: Date.now(), seen: Date.now(), session: readCompanionSession(other(keep))?.sessionId ?? null }
  companionStatus.switchDuo(false, keep)
  companionContext.switchDuo(false, keep)
  leftovers()
}
/** 断线一下不算走了（他还会连回来）：守护循环也 15 秒没来问过，才算真退出 */
export function isDismissed(who) {
  if (dismissed && !companionStatus.connected(dismissed.who) && Date.now() - dismissed.seen > 15000) dismissed = null
  return dismissed?.who === who
}
/** 他的守护循环来问了。换了会话 = 用户后来又单独打开的，不是要请走的那个 */
export function dismissedPoll(who, sessionId) {
  if (dismissed?.who !== who) return
  if (sessionId && dismissed.session && sessionId !== dismissed.session) dismissed = null
  else dismissed.seen = Date.now()
}
export function dismissedIdle(who) { if (isDismissed(who)) dismissed.busy = false }
export const dismissNow = who => isDismissed(who) && (!dismissed.busy || Date.now() - dismissed.at > 5 * 60000)
export function dismissedGone(who) { if (dismissed?.who === who) dismissed.seen = Date.now() }

// ---------- 交给他 ----------

let itemView = i => ({ content: i.text ?? '', meta: { kind: i.kind } })
/** 一条收件箱消息 → { content, meta }，由 index.js 给（世界书、跨书联想都在那边附上） */
export const setItemView = fn => { itemView = fn }

const titleOf = id => getBook(id)?.meta?.title ?? null
const unitOf = id => getBook(id)?.meta?.format === 'pdf' ? '页' : '节'
const clip = (t, n) => { t = String(t ?? '').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }

/** 记录里只存了引用的，去批注 / 消息里取正文；已经删掉的返回 null */
function resolveEntry(e) {
  if (e.messageId) {
    const m = store.listMessages(e.bookId).find(x => x.id === e.messageId)
    return m ? { text: m.text, quote: m.quote, images: m.images?.length } : null
  }
  if (e.annotationId) {
    const a = store.listAnnotations(e.bookId).find(x => x.id === e.annotationId)
    if (!a) return null
    if (e.kind === 'annotation') return { text: a.note, quote: a.quote }
    const r = a.replies.find(x => x.at === e.replyAt)
    return r ? { text: r.text, quote: a.quote, images: r.images?.length } : e.text != null ? { text: e.text, quote: a.quote } : null
  }
  return { text: e.text ?? '' }
}

function entryLine(e, who, bookId) {
  const r = resolveEntry(e)
  if (!r || (!r.text && !r.images)) return null
  const name = w => w === 'me' ? '用户' : w === who ? '你' : NAMES[w]
  const title = e.bookId && e.bookId !== bookId ? `《${cleanLine(titleOf(e.bookId) ?? '另一本书')}》` : ''
  const at = e.section != null && e.bookId ? `${title}第${e.section}${unitOf(e.bookId)}` : title
  const q = r.quote ? `「${clip(r.quote.replace(/\s+/g, ' '), 60)}」` : ''
  const how = e.kind === 'terminal' ? (e.by === 'me' ? '在 Claude 的终端里说' : '在终端里答')
    : e.kind === 'annotation' ? `在${at || '书上'}的${q}留了批注（annotation_id=${e.annotationId}）`
      : e.kind === 'reply' ? `在${at || '书上'}的批注${q}下说（annotation_id=${e.annotationId}）`
        : `在面板里${at ? `（${at}）` : ''}${q && e.by === 'me' ? `选中${q}` : ''}说`
  return `- ${name(e.by)}${e.to ? `对${name(e.to)}` : ''}${how}：${clip(r.text, 1500).replace(/\n/g, '\n  ')}${r.images ? `（附了 ${r.images} 张图）` : ''}`
}

function recordBlock(who, upto, bookId) {
  const lines = []
  let used = 0, dropped = 0
  for (const e of R.unread(s, who, upto).reverse()) {
    const l = entryLine(e, who, bookId)
    if (!l) continue
    if (dropped || (lines.length && used + l.length > RECORD_CHARS)) { dropped++; continue }
    lines.unshift(l); used += l.length
  }
  if (!lines.length) return ''
  const body = lines.join('\n')
  return `[公共记录] 你上次之后，桌上又说了这些（按先后${dropped ? `，更早的 ${dropped} 条省略了` : ''}）：\n${who === 'agy' ? fenceText('公共记录', body) : body}`
}

function guide(t, who, e) {
  const o = other(who), name = NAMES[o], to = o === 'agy' ? 'gemini' : 'claude'
  if (t.extra) return `[两位伴读] 用户的问题你们都答过了，上面最后一句是 ${name} 对你说的。回一两句（带 to: "${to}" 就是接着跟 ${name} 说，用户也看得到），有新东西才说；没有就调 pass_turn，不要 say。`
  const its = t.items.map(id => s.items.find(i => i.id === id)).filter(i => i?.lane === 'user')
  if (!its.length) return ''
  const answered = its.filter(i => i.answered && i.answered !== who).length
  if (answered === its.length) return `[两位伴读] ${name} 已经答过了（见上面的公共记录）。你来补充、反对或换个角度，不要复述；没有要补充的就调 pass_turn，不要 say。`
  if (answered) return `[两位伴读] ${name} 只答过前面的（见上面的公共记录），后面新来的还没人答：一起答了，${name} 说过的不要复述。`
  if (its.some(i => ['wait', 'given'].includes(i.debt[o])) && R.seated(s, o, e)) return `[两位伴读] 这次你先答，${name} 随后会看到你的回答再说，不用替他说。`
  return R.seated(s, o, e) ? `[两位伴读] 用户这次只要你答。想请 ${name} 也说说，就在 say / reply_annotation 里带 to: "${to}"。` : ''
}

const RETRY = '[墨知] 上一次处理到一半中断了：先检查你是否已经回复 / 写过（get_recent_context、list_annotations 看看这条消息之后有没有你写的），做过的不要重复，没做完的接着做完。'

function render(t, who, e) {
  const inbox = new Map(store.listInbox().map(i => [i.id, i]))
  const views = t.items.map(id => inbox.get(id)).filter(Boolean).map(i => itemView(i, { fence: who === 'agy', viewer: who }))
  const ref = t.ref ?? {}
  const meta = views.at(-1)?.meta ?? { kind: ref.annotationId ? 'reply' : 'message', book_id: ref.bookId ?? '', ...(ref.section != null && { section: String(ref.section) }), ...(ref.annotationId && { annotation_id: ref.annotationId }) }
  const attrs = m => Object.entries(m).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${v}`).join(' ')
  const body = views.length > 1
    ? `用户前后发了 ${views.length} 条，这次一起答（各回到该回的地方）：\n\n${views.map((v, n) => `（${n + 1}）[${attrs(v.meta)}]\n${v.content}`).join('\n\n')}`
    : views[0]?.content ?? ''
  const retried = t.items.some(id => s.items.find(i => i.id === id)?.tries[who])
  const parts = [t.upto != null && recordBlock(who, t.upto, meta.book_id), retried && RETRY, body, t.lane === 'user' && guide(t, who, e)]
  return { id: t.id, content: parts.filter(Boolean).join('\n\n'), meta }
}

/** /api/inbox/pending：轮到这位的那条（0 或 1 条） */
export function pending(who) {
  return run((s, e) => { const t = R.offer(s, who, e); return t ? [render(t, who, e)] : [] }, who)
}

function handed(t, who, items) {
  if (!items.length && !t?.extra) return
  const ids = new Set(items)
  companionStatus.markBusy(t?.extra ? [{ kind: 'talk', from: t.from }] : store.listInbox().filter(i => ids.has(i.id)), who)
  companionContext.noteWork({}, who)
}

/** /api/inbox/ack：交到了 */
export function ack(who, ids) {
  for (const id of ids) run((s, e) => { const t = s.turns[who]?.id === id && !s.turns[who].ackedAt ? s.turns[who] : null; handed(t, who, R.ack(s, who, id, e)) })
}

/** get_questions：和监听走同一个发言权，轮到他才有；自动任务不从这里给 */
export function take(who) {
  return run((s, e) => {
    const t = R.offer(s, who, e, { tasks: false })
    if (!t) return []
    const it = render(t, who, e)
    handed(t, who, R.ack(s, who, t.id, e))
    return [it]
  }, who)
}
/** 有没有轮到他的消息（提示「调用 get_questions」用） */
export const waitingFor = who => run((s, e) => {
  const p = R.peek(s, who, { ...e, on: { ...e.on, [who]: true } })
  return p ? (p.lane === 'task' ? 0 : Math.max(1, p.items.length)) : s.items.filter(i => i.lane === 'user' && !i.order).length
})

/** Gemini 驱动：交出去之后中断了、确认没写回。返回会不会再给他一次 */
export const release = (who, id) => { const again = run((s, e) => R.giveBack(s, who, id, e)); companionStatus.clearBusy(who); return again }

// ---------- 他做了什么 ----------

export const activity = who => { lastOn[who] = Date.now(); run((s, e) => R.activity(s, who, e)) }
export const idle = who => run((s, e) => R.idle(s, who, e))
export const pass = who => run((s, e) => R.pass(s, who, e))

const TO = { gemini: 'agy', claude: 'claude' }
/** 工具参数 to → 存盘用的 id；对用户说、对自己说都不记 */
export const toWho = (to, who) => TO[to] && TO[to] !== who ? TO[to] : null

/** 说了一句（say / reply_annotation）：进公共记录，算写回 */
export function said(who, { kind, to = null, bookId, section = null, messageId, annotationId, replyAt }) {
  run((s, e) => {
    R.addEntry(s, { at: store.now(), by: who, kind, bookId, section, ...(messageId && { messageId }), ...(annotationId && { annotationId, replyAt }), ...(to && { to }) })
    R.wrote(s, who, { to, ref: { bookId, section, ...(annotationId && { annotationId }) } }, e)
  })
}
/** 留了批注（'me' 也用它：用户写了想法的批注） */
export function annotated(by, { bookId, section, annotationId }) {
  run(s => {
    s.log = s.log.filter(e => !(e.kind === 'annotation' && e.annotationId === annotationId))   // 改了又改的只留最后一次
    R.addEntry(s, { at: store.now(), by, kind: 'annotation', bookId, section, annotationId })
  })
}
/** Claude 伴读终端里的对话（只由伴读会话的钩子报上来） */
export function terminal(by, text, bookId) {
  text = String(text ?? '').trim()
  if (text) run(s => R.addEntry(s, { at: store.now(), by, kind: 'terminal', bookId: bookId ?? null, section: null, text: text.slice(0, 3000) }))
}

// ---------- 自动任务 ----------

/** 这次派给谁：一位或两位（按先后）。key：章节任务是哪一章 */
export function targets(type, key) {
  return run((s, e) => {
    if (type !== 'chapter_complete' && type !== 'chapter_entry') return [type === 'session_end' ? 'agy' : s.lastFirst ?? e.first]
    const who = R.chapterTurn(s, key, e)
    return conf().tasks === 'both' && e.here[other(who)] ? [who, other(who)] : [who]
  })
}

// ---------- 给界面 ----------

export const finished = id => !room().items.some(i => i.id === id) && !room().talk && !Object.values(room().turns).some(t => t?.extra)
export const online = who => companionStatus.connected(who) || companionContext.inGrace(who)

export function status({ showModel = true } = {}) {
  room()
  const f = R.floor(s, env())
  return {
    enabled: true, ...f,
    companions: WHO.map(w => {
      const on = online(w), snap = companionStatus.snapshot({ showModel, online: on, who: w })
      return { backend: w, name: NAMES[w], online: on, model: snap.model, busy: (on && companionContext.busySnapshot(w)) || snap.busy }
    }),
  }
}

/** 公共记录，展开正文。book 省略 = 全部 */
export function view({ book, limit = 100 } = {}) {
  room()
  const out = []
  for (let n = s.log.length - 1; n >= 0 && out.length < limit; n--) {
    const { item, replyAt, ...e } = s.log[n]
    if (book && e.bookId !== book) continue
    const r = resolveEntry(s.log[n])
    if (r) out.unshift({ ...e, text: r.text ?? '', ...(r.quote && { quote: r.quote }), ...(r.images && { images: r.images }) })
  }
  return out
}
