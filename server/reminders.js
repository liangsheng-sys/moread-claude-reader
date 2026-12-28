// 读书提醒：每天在一个时刻弹一条 Windows 通知（server/notify.js），点开直接进书。
// 1.2 起不依赖阅读器运行：计划任务每 15 分钟跑一次 scripts/remind-tick.mjs（server/scheduler.js）；服务开着时由服务来发，
// 没开时脚本直接读数据目录自己发。同一时刻只有一个在发：跨进程锁 withLock + 状态文件里的「发送中 / 已发」。
// 参考多邻国的做法：
//   - 时刻：随机（每天在设定的时段里重新抽一个，有「偷袭」感）或固定；今天已经读过就不提醒；
//     电脑睡眠 / 服务晚启动错过了时刻：随机模式在时段结束前、固定模式在之后 3 小时内补一次，过了就不补。
//   - 文案：按情境分组（在读的书 / 读完了有下一本 / 没在读的书 / 连读天数 / 好几天没读 / 不再打扰），每组多条，
//     同一组不连着用同一条；全部由程序挑，不调用模型。
//   - 被忽略时退让：提醒发出后当天没读算一次忽略。连续忽略 3 次后改为隔天，7 次后每周一次，再忽略两次（约两周）
//     发一条「我先不吵你了」然后停发；用户一读书计数清零、自动恢复。
//   - 久未读消息（设置，默认关）：超过 N 天没读时，这次提醒改为无头调用用户的 Claude Code（一次性 `claude -p --safe-mode`，
//     设置里伴读选了 Gemini 时是 agy；server/oneshot.js，和 ocr-order.js 一样不连伴读会话），根据最后在读的书、学习摘要、记忆写一两句；同时存进那本书的伴读对话。失败退回固定文案。
// 状态存 data/reminders.json。核心逻辑在 createEngine 里，时钟、设置、阅读情况、发送都可以注入（自检 scripts/test-reminders.mjs）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listBooks } from './library.js'
import { listsWithBook, nextLabel } from './shelf.js'
import { getBookSummary, listMemories } from './memory.js'
import { getSettings } from './settings.js'
import { loadConfig } from './config.js'
import { recordError } from './errors.js'
import { BACKENDS, isBridge, LABELS } from './backends.js'
import { runOneShot, agyDetail, agyTimeoutSec } from './oneshot.js'
import { showToast, notifySupported } from './notify.js'
import { T, replyLangLine } from './i18n.js'
import { openUrl } from './scheduler.js'
import * as store from './store.js'

// ---------- 时间 ----------
const pad = n => String(n).padStart(2, '0')
export const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5)
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d.getTime()) }
const atTime = (day, hhmm) => new Date(`${day}T${hhmm}:00`).getTime()
export const validTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? ''))
const MIN = 60000
const FIXED_GRACE = 3 * 60 * MIN   // 固定时刻错过后，3 小时内补发

/** 这一天的提醒时刻。随机模式：在时段里抽一分钟；今天的时段已经开始了，就从现在往后抽（不在刚开机时立刻弹）。 */
export function planDay(day, s, nowMs, rand = Math.random) {
  if (s.mode === 'fixed') return atTime(day, s.at)
  const from = Math.max(atTime(day, s.from), dayOf(nowMs) === day ? nowMs + MIN : 0)
  const to = atTime(day, s.to)
  if (from >= to) return to   // 今天的时段已经过了：时刻落在结束点，不会再补
  return from + Math.floor(rand() * (to - from) / MIN) * MIN
}
/** 错过时刻后最晚补到什么时候 */
// 截止到当天结束（次日零点前）：固定 23:59 的提醒不会因为截止等于时刻而几乎发不出去
const endOfDay = day => atTime(day, '23:59') + MIN - 1
export const deadlineOf = (day, s) => s.mode === 'fixed' ? Math.min(atTime(day, s.at) + FIXED_GRACE, endOfDay(day)) : Math.min(atTime(day, s.to), endOfDay(day))

// ---------- 退让 ----------
// log：发过的提醒 [{ at, day, group, id, failed? }]；lastReadAt 之后发的才算被忽略，没弹出来的（failed）不算
export const STOP_AFTER = 9
export function backoff(log, lastReadAt, today) {
  const since = (log ?? []).filter(e => e.at > (lastReadAt ?? 0) && !e.failed)
  if (since.some(e => e.group === 'farewell')) return { stop: true, ignored: since.length - 1 }
  const n = since.length
  if (!n) return { ok: true, ignored: 0, gap: 1 }
  const gap = n < 3 ? 1 : n < 7 ? 2 : 7
  if (daysBetween(since.at(-1).day, today) < gap) return { wait: true, ignored: n, gap }
  return { ok: true, ignored: n, gap, farewell: n >= STOP_AFTER }
}

// ---------- 文案 ----------
// 每条是 v => T('…', v)：服务端 T() 按界面语言取译文。{title} 书名、{chapter} 读到的章节、{min} 剩余分钟、
// {next} 书单下一本、{n} 连读天数、{days} 几天没读。要的变量缺了，这条就不选。
export const POOLS = {
  reading: [
    v => T('《{title}》还在等你，读两页就好。', v),
    v => T('上次停在「{chapter}」，接着往下看看？', v),
    v => T('《{title}》还剩大约 {min} 分钟，今天推进一点？', v),
    v => T('书签还夹在《{title}》里，它有点想你。', v),
    v => T('今天的阅读还空着。翻开《{title}》，十分钟也算数。', v),
    v => T('《{title}》的下一页写了什么？只有一个办法知道。', v),
    v => T('「{chapter}」读到一半的人，是不是你？', v),
    v => T('给《{title}》十分钟，它会还你一点新东西。', v),
  ],
  next: [
    v => T('《{title}》读完了，书单上的下一本是《{next}》，翻开第一页看看？', v),
    v => T('刚读完一本，趁热打铁：下一本是《{next}》。', v),
    v => T('《{next}》在书单里排了好一阵，今天轮到它了。', v),
    v => T('读完《{title}》的你，正适合开始《{next}》。', v),
    v => T('《{next}》先读个开头，不合胃口再说。', v),
    v => T('一本书的结尾，是下一本的开头。《{next}》在等你。', v),
  ],
  idle: [
    v => T('手上没有在读的书？去书库挑下一本吧。', v),
    v => T('今天还没翻开书。随便挑一本，读一页也好。', v),
    v => T('书库里有几本书在排队，等你翻牌子。', v),
    v => T('书单读完了？厉害。是时候给自己找本新书了。', v),
    v => T('读书的习惯像盆栽，今天也浇一点水吧。', v),
    v => T('今天的阅读时间还是零，十分钟就能改写它。', v),
  ],
  streak: [
    v => T('已经连续读了 {n} 天，今天别断了。', v),
    v => T('连读 {n} 天了，今天这一天也算上吧？', v),
    v => T('你的连读记录是 {n} 天，它现在有点紧张。', v),
    v => T('别让 {n} 天的连读断在今天，读一页就能续上。', v),
    v => T('{n} 天了！今天读几页，把记录续下去。', v),
    v => T('坚持 {n} 天的人，不差今天这十分钟。', v),
  ],
  away: [
    v => T('已经 {days} 天没翻书了。书不会催你，只有我会。', v),
    v => T('{days} 天没见了。《{title}》还停在你离开的那一页。', v),
    v => T('好久不见！读一页就当打个招呼。', v),
    v => T('书架安静了 {days} 天，有点不习惯。', v),
    v => T('《{title}》说它不生气，只是有点想你。', v),
    v => T('隔了 {days} 天也没关系，从一页开始。', v),
  ],
  farewell: [
    v => T('这些提醒好像没起作用，我先不吵你了。想读的时候，书都在这里。', v),
    v => T('看来最近很忙。提醒先停下，等你回来读书时再说。', v),
    v => T('我先安静一阵子。哪天你翻开书，我就回来。', v),
    v => T('不打扰了。书签替你夹着，随时回来。', v),
    v => T('提醒先暂停。你一翻开书，我就知道你回来了。', v),
    v => T('好吧，我不说话了。书还在原地等你。', v),
  ],
}
const varsNeeded = fn => [...fn({}).matchAll(/\{(\w+)\}/g)].map(m => m[1])

/** 挑一条：要的变量都有、不是这一组最近用过的。返回 { id, text }。 */
export function pickLine(group, vars, recent = [], rand = Math.random) {
  const pool = POOLS[group].map((fn, i) => ({ fn, id: `${group}:${i}` })).filter(x => varsNeeded(x.fn).every(k => vars[k] != null && vars[k] !== ''))
  const used = recent.filter(id => id.startsWith(group + ':'))
  const avoid = new Set(used.slice(-Math.min(3, pool.length - 1)))
  const fresh = pool.filter(x => !avoid.has(x.id))
  const list = fresh.length ? fresh : pool
  const x = list[Math.floor(rand() * list.length)]
  return { id: x.id, text: x.fn(vars) }
}

/** 按阅读情况选情境 */
export function pickGroup(ctx, rand = Math.random) {
  if (ctx.daysSinceRead != null && ctx.daysSinceRead >= 3 && ctx.lastBook) return 'away'
  if (ctx.streak >= 3 && !(ctx.current && rand() < 0.3)) return 'streak'
  if (ctx.next) return 'next'
  if (ctx.current) return 'reading'
  return 'idle'
}

/** 拼出一条通知：{ group, id, title, body, url, bookId } */
export function compose(group, ctx, recent, rand = Math.random) {
  const cur = ctx.current, last = ctx.lastBook
  const vars = {
    reading: { title: cur?.title, chapter: cur?.chapter, min: cur?.min },
    next: { title: ctx.next?.title, next: ctx.next?.next },
    idle: {},
    streak: { n: ctx.streak, title: cur?.title },
    away: { days: ctx.daysSinceRead, title: last?.title },
    farewell: {},
  }[group]
  const { id, text } = pickLine(group, vars, recent, rand)
  const book = group === 'next' ? ctx.next?.nextBook : group === 'away' ? last : group === 'idle' || group === 'farewell' ? null : cur
  const title = group === 'streak' ? T('连续读了 {n} 天', { n: ctx.streak })
    : group === 'next' ? T('《{title}》', { title: ctx.next.next })
    : book ? T('《{title}》', { title: book.title })
    : group === 'farewell' ? T('读书提醒先停一停') : T('该读书啦')
  return { group, id, title, body: text, url: book?.url ?? (group === 'next' ? ctx.listsUrl : ctx.homeUrl), bookId: book?.id ?? null }
}

// ---------- 引擎 ----------
/** 状态文件结构对不对（损坏的文件先隔离，不能带着坏数据去投递） */
export function validState(st) {
  if (!st || typeof st !== 'object' || Array.isArray(st)) return false
  if (st.log !== undefined && !(Array.isArray(st.log) && st.log.every(e => e && typeof e === 'object' && Number.isFinite(e.at) && typeof e.day === 'string' && typeof e.group === 'string'))) return false
  if (st.recent !== undefined && !(Array.isArray(st.recent) && st.recent.every(x => typeof x === 'string'))) return false
  for (const k of ['target', 'deadline', 'lastReadAt', 'sendingAt']) if (st[k] != null && !Number.isFinite(st[k])) return false
  for (const k of ['day', 'planKey', 'handledDay', 'handled']) if (st[k] != null && typeof st[k] !== 'string') return false
  return true
}

/**
 * deps：now() 毫秒；settings() 提醒设置；load() 读状态（文件不存在返回 null，解析不了抛错）/ save(st)；quarantine() 把坏文件改名隔离；
 * context(now) 阅读情况；deliver(msg) 弹通知；generate(ctx) 久未读时请 Claude 写一句（返回文字，失败抛错）；
 * companionOnline() 伴读在线时不另调 Claude；onClaude(msg, ctx) 存进伴读对话；rand()。
 * 状态的读改写都是同步的一口气做完（mutate），等 Claude / 弹通知的 await 前后各读一次最新状态，不拿旧快照覆盖。
 */
export function createEngine({ now = () => Date.now(), settings, load, save, quarantine = () => {}, context, deliver, generate, companionOnline = () => false, onClaude, onError = () => {}, rand = Math.random, sendingTtl = 5 * 60000, earlyWindow = 0 }) {
  // 还没到时刻？earlyWindow：多久才轮询一次（计划任务 15 分钟）。下一次轮询会落在截止之后（固定 23:59、随机时段末尾），
  // 而时刻在这一轮之后 earlyWindow 以内，就这一轮提前发，不然天天漏发
  const notYet = (st, t) => t < st.target && !(earlyWindow > 0 && t >= st.target - earlyWindow && t + earlyWindow > st.deadline)
  let busy = false
  let sentDay = null   // 这个进程今天已经弹出过（万一记录没写进文件，也不会在占用过期后再弹一次）
  const fresh = () => ({ log: [], recent: [] })

  function read() {
    let raw
    try { raw = load() } catch (e) {
      if (e.transient) throw e   // 文件被占用之类的暂时读不了：这一轮跳过，不投递、不重建
      raw = { broken: e }
    }
    if (raw == null) return fresh()
    if (raw.broken || !validState(raw)) {
      onError(new Error(`reminders.json 结构不对，已改名隔离：${raw.broken?.message ?? JSON.stringify(raw).slice(0, 120)}`), 'state')
      try { quarantine() } catch (e) { onError(e, 'quarantine') }
      const st = fresh()
      save(st)
      return st
    }
    return { ...fresh(), ...raw, log: raw.log ?? [], recent: raw.recent ?? [] }
  }
  const mutate = fn => { const st = read(); const r = fn(st); save(st); return r }

  // 排今天的时刻：换了一天，或者设置改了（模式 / 时段 / 时刻）就重新排。
  // 设置改了时，今天因为「错过」「出错」而结束的可以按新时刻再来；已经发过、今天读过的照旧
  function plan(st, s, t) {
    const today = dayOf(t)
    const key = s.mode === 'fixed' ? `fixed ${s.at}` : `random ${s.from}-${s.to}`
    if (st.day === today && st.planKey === key) return false
    if (st.day !== today || ['missed', 'error'].includes(st.handled)) { st.handledDay = null; st.handled = null }
    Object.assign(st, { day: today, planKey: key, target: planDay(today, s, t, rand), deadline: deadlineOf(today, s) })
    return true
  }
  const noteRead = (st, ctx, t) => {
    // 从阅读记录推出的最近一次有效阅读（重启后也能恢复）；今天读够了就记成现在（今天的提醒只会在读之前发）
    if (Number.isFinite(ctx.lastReadAt)) st.lastReadAt = Math.max(st.lastReadAt ?? 0, ctx.lastReadAt)
    if (ctx.readToday) st.lastReadAt = Math.max(st.lastReadAt ?? 0, t)
  }

  /** 设置改了之后马上按新设置排好今天的时刻（设置页显示用），不发通知 */
  function replan() {
    const s = settings()
    if (!s?.enabled) return
    mutate(st => plan(st, s, now()))
  }

  async function tick() {
    const s = settings()
    if (!s?.enabled) return { action: 'off' }
    if (busy) return { action: 'busy' }
    const t = now(), today = dayOf(t)
    const ctx = context(t)
    const pre = mutate(st => {
      noteRead(st, ctx, t)
      plan(st, s, t)
      const end = action => { st.handledDay = today; st.handled = action; return { action } }
      // 「发送中」的占用超过时限（服务在等 Claude 时重启了）就作废，可以重来
      if (st.handledDay === today && st.handled === 'sending' && !(t - (st.sendingAt ?? 0) <= sendingTtl)) { st.handledDay = null; st.handled = null }
      if (sentDay === today) return { action: 'done', why: 'sent' }
      if (st.handledDay === today) return { action: 'done', why: st.handled }
      if (ctx.readToday) return end('read')
      if (notYet(st, t)) return { action: 'wait', target: st.target }
      if (t > st.deadline) return end('missed')
      const b = backoff(st.log, st.lastReadAt, today)
      if (b.stop) return end('stopped')
      if (b.wait) return { ...end('backoff'), gap: b.gap }
      st.handledDay = today; st.handled = 'sending'; st.sendingAt = t   // 先占住今天，等 Claude / 弹通知期间不会再来一次
      return { action: 'go', b, recent: st.recent }
    })
    if (pre.action !== 'go') return pre
    const { b } = pre

    busy = true
    try {
      let msg = null
      if (b.farewell) msg = compose('farewell', ctx, pre.recent, rand)
      else if (s.claudeAway && generate && ctx.lastBook && ctx.daysSinceRead != null && ctx.daysSinceRead >= s.awayDays && !companionOnline()) {
        // 伴读在线时不另开一个 Claude（用户正开着伴读），用普通提醒
        try {
          const text = await generate(ctx)
          msg = { group: 'claude', id: 'claude', title: T('《{title}》', { title: ctx.lastBook.title }), body: text, url: ctx.lastBook.url, bookId: ctx.lastBook.id }
        } catch (e) { onError(e, 'claude') }
        // 等 Claude 的这一会儿里可能关了提醒、开始读书、过了截止时间甚至跨了日：投递前重新看一遍
        const t2 = now(), s2 = settings(), ctx2 = context(t2)
        const stop = mutate(st => {
          const release = action => { if (st.handledDay === today && st.handled === 'sending') { st.handledDay = action ? today : null; st.handled = action } }
          if (!s2?.enabled) { release(null); return { action: 'off' } }
          if (dayOf(t2) !== today) { release(null); return { action: 'expired' } }
          noteRead(st, ctx2, t2)
          if (ctx2.readToday) { release('read'); return { action: 'read' } }
          plan(st, s2, t2)   // 等的时候可能改了提醒时间：按新时刻，没到就先放开
          if (notYet(st, t2)) { release(null); return { action: 'wait', target: st.target } }
          if (t2 > st.deadline) { release('missed'); return { action: 'missed' } }
          return null
        })
        if (stop) return stop
      }
      // 挑文案和记下「用过」一口气做完，按最新的 recent：同时在试发的那条不会被选成同一条
      msg = mutate(st => { const m = msg ?? compose(pickGroup(ctx, rand), ctx, st.recent, rand); st.recent = [...st.recent, m.id].slice(-30); return m })
      // 至多一次：先把「今天已投递」写进文件（写不进去重试几次，仍不行就这一轮不投递），写成功后才弹。
      // 弹失败只记 errors，不回滚成可重发——宁可漏一条，不可重复
      let saved = false
      for (let i = 0; i < 3 && !saved; i++) {
        try {
          mutate(st => {
            st.handledDay = today; st.handled = 'sent'
            st.log = [...st.log, { at: t, day: today, group: msg.group, id: msg.id }].slice(-60)
          })
          saved = true
        } catch (e) { onError(e, 'record'); if (i < 2) await new Promise(res => setTimeout(res, 200)) }
      }
      if (!saved) return { action: 'error', error: 'state not saved' }
      sentDay = today
      try { await deliver(msg) } catch (e) {
        onError(e, 'deliver')
        // 当天仍算处理过（不重弹），但这条没弹出来，不计入退让
        try { mutate(st => { const last = st.log.at(-1); if (last?.at === t && last.id === msg.id) last.failed = true }) } catch (e2) { onError(e2, 'record') }
        return { action: 'error', error: e.message }
      }
      if (msg.group === 'claude' && onClaude) { try { await onClaude(msg, ctx) } catch (e) { onError(e, 'store') } }
      return { action: 'sent', msg, ignored: b.ignored }
    } finally { busy = false }
  }

  /** 「现在试一条」：照当前情况挑一条马上弹，不计入退让；只往最新状态里并进用过的文案 */
  async function test() {
    const ctx = context(now())
    const msg = mutate(st => { const m = compose(pickGroup(ctx, rand), ctx, st.recent, rand); st.recent = [...st.recent, m.id].slice(-30); return m })
    await deliver(msg)
    return msg
  }

  /** 设置页显示：今天的情况 */
  function status() {
    const t = now()
    const st = mutate(st => { noteRead(st, context(t), t); return st })
    const b = backoff(st.log, st.lastReadAt, dayOf(t))
    return { day: st.day, target: st.target ?? null, handled: st.handledDay === dayOf(t) ? st.handled : null, ignored: b.ignored, paused: !!b.stop, last: st.log.at(-1) ?? null }
  }

  return { tick, test, status, replan }
}

// ---------- 接到真实数据上 ----------
export const READ_DAY_SECS = 60
// 点通知打开哪里：注册了 ccreader:// 协议就用它（阅读器没开也能点开：scripts/open-book.mjs 先拉起服务），否则用 http 地址
let base = 'http://127.0.0.1:8848'
let useProtocol = false
export function setLinks({ port, protocol } = {}) {
  if (port) base = `http://127.0.0.1:${port}`
  if (protocol != null) useProtocol = !!protocol
}
const bookUrl = id => useProtocol && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? openUrl({ book: id }) : `${base}/reader.html?id=${encodeURIComponent(id)}`

/**
 * 从各书的阅读状态算：今天读没读、最近一个阅读日、最近一次有效阅读的时刻、连读天数（截至昨天）。
 * 和统计页一样，一天里跨书累计满 60 秒才算读过（翻一眼、离开页面时补报的几秒不算；重读的书同样按这个算）。
 * lastReadAt：最近阅读日里各书最后的心跳（lastActiveAt / 阅读段），没有就记那天结束。
 * 停发后用户读了书、服务没等到下次轮询就退出，重启后靠它恢复。
 */
export function readingSummary(states, today) {
  const byDay = {}
  for (const st of states) for (const [d, secs] of Object.entries(st?.readingLog ?? {})) if (secs > 0) byDay[d] = (byDay[d] ?? 0) + secs
  const lastDay = Object.keys(byDay).filter(d => d <= today && byDay[d] >= READ_DAY_SECS).sort().at(-1) ?? null
  let lastReadAt = null
  if (lastDay) {
    for (const st of states) {
      for (const v of [Date.parse(st?.lastActiveAt ?? ''), ...store.runsOf(st ?? {}).map(x => x.lastBeat)]) {
        if (Number.isFinite(v) && dayOf(v) === lastDay && (lastReadAt == null || v > lastReadAt)) lastReadAt = v
      }
    }
    lastReadAt ??= new Date(`${lastDay}T23:59:59.999`).getTime()
  }
  let streak = 0
  for (let d = addDays(today, -1); byDay[d] >= READ_DAY_SECS; d = addDays(d, -1)) streak++
  return { readToday: (byDay[today] ?? 0) >= READ_DAY_SECS, lastDay, lastReadAt, streak }
}

/** 阅读情况：今天读没读、几天没读、连读天数、在读的书、刚读完的书和书单下一本 */
export function readingContext(t) {
  const today = dayOf(t)
  const books = listBooks()
  const { readToday, lastDay, lastReadAt, streak } = readingSummary(books.map(b => store.getState(b.id)), today)
  const view = b => {
    if (!b) return null
    const min = b.eta?.bookMin
    return { id: b.id, title: b.title, url: bookUrl(b.id), chapter: b.progress?.tocLabel || null, min: min > 0 && min < 6000 ? Math.max(1, Math.round(min)) : null }
  }
  const read = books.filter(b => b.readSeconds > 0 || b.progress)   // 按最近打开排好了
  const lastBook = read[0] ?? null
  const current = books.find(b => b.readStatus === 'reading') ?? null
  let next = null
  if (lastBook?.readStatus === 'finished') {
    for (const l of listsWithBook(lastBook.id)) {
      if (!l.next) continue
      const nb = l.next.bookId ? books.find(b => b.id === l.next.bookId) : null
      next = { title: lastBook.title, next: l.next.title, nextBook: nb ? view(nb) : null }
      break
    }
  }
  return {
    today, readToday, lastReadAt, daysSinceRead: lastDay ? daysBetween(lastDay, today) : null, streak,
    lastBook: view(lastBook), lastBookRaw: lastBook, current: view(current), next,
    homeUrl: useProtocol ? openUrl() : `${base}/`, listsUrl: useProtocol ? openUrl({ page: 'lists' }) : `${base}/lists.html`,
  }
}

// 久未读消息：一次性 claude -p，材料是最后在读的书、学习摘要、相关记忆、书单下一本
const claudeConf = () => ({ command: 'claude', model: 'sonnet', timeoutSec: 120, ...(loadConfig().reminders ?? {}), ...(process.env.MOREAD_TEST_CLAUDE && { command: process.env.MOREAD_TEST_CLAUDE }) })

export function awayPrompt(ctx) {
  const b = ctx.lastBookRaw
  const summary = getBookSummary(b.id)?.content
  const mems = listMemories()
  const pick = [...mems.filter(m => m.bookId === b.id).slice(-5), ...mems.filter(m => !m.bookId).slice(-3)]
  const inLists = listsWithBook(b.id)
  const next = inLists.find(l => l.next)?.next
  const pct = Math.round((b.progress?.fraction ?? 0) * 100)
  return [
    `用户已经 ${ctx.daysSinceRead} 天没有读书了。你是陪用户读书的朋友，请写一条很短的消息（一两句话，60 字以内），像朋友随手发来的一样，让用户想回来接着读。`,
    '要求：具体提到这本书、读到的地方或之前聊过的话头；不剧透用户还没读到的内容；不说教、不施压、不用感叹号连篇；不用 Markdown，不加引号，不署名。只输出这条消息本身。',
    '',
    `[最后在读的书] 《${b.title}》${b.author ? `（${b.author}）` : ''}，${b.readStatus === 'finished' ? '已读完' : `读到 ${b.progress?.tocLabel || b.progress?.label || '?'}，约 ${pct}%`}`,
    ...(summary ? ['[这本书的学习摘要]', String(summary).slice(0, 1500)] : []),
    ...(pick.length ? ['[记得的事]', ...pick.map(m => `- ${String(m.content).slice(0, 200)}`)] : []),
    ...(next ? [`[书单里的下一本] 《${next.title}》`] : b.readStatus === 'finished' ? inLists.map(l => `[书单「${l.name}」] ${nextLabel(l)}`) : []),
    '',
    replyLangLine() || '用简体中文写。',
  ].join('\n')
}

/** Gemini（agy）的回复 → 一句话；失败抛错（记进足迹页的报错，退回固定文案）。 */
function agyText(r, timeoutSec) {
  if (r.timedOut) throw new Error(`agy 超过 ${timeoutSec} 秒没回`)
  if (r.hint) throw new Error(r.hint)
  if (!r.res) throw new Error(`agy 没有正常返回（退出码 ${r.code}）：${agyDetail(r)}`)
  if (r.res.is_error) throw new Error(`agy 出错：${String(r.res.result ?? '').slice(0, 200)}`)
  const text = String(r.res.result ?? '').trim().replace(/^["「“]|["」”]$/g, '').trim()
  if (!text) throw new Error('agy 回了空消息')
  return text.slice(0, 300)
}

export async function generateAway(ctx) {
  const { command, model, agyModel, timeoutSec } = claudeConf()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-remind-'))
  try {
    const r = await runOneShot({ prompt: awayPrompt(ctx), timeoutMs: timeoutSec * 1000, cwd: dir, claude: { command, model }, agy: { model: agyModel } }).done
    if (isBridge(r.backend)) {
      if (r.res?.is_error || !r.res?.result) throw Error(LABELS[r.backend] + ': ' + (r.err || 'No result'))
      ctx.generatedBy = r.backend
      return r.res.result.trim().slice(0, 300)
    }
    if (r.backend === 'agy') return agyText(r, agyTimeoutSec(timeoutSec))
    if (r.timedOut) throw new Error(`claude 超过 ${timeoutSec} 秒没回`)
    // 退出码不是 0：输出里哪怕有 JSON 也是报错（没登录、额度用完），不能当消息发出去
    if (r.code !== 0) throw new Error(`claude 退出码 ${r.code}：${(r.err || r.out).trim().split('\n').pop()?.slice(0, 200) ?? ''}`)
    let res = null
    for (const line of r.out.split(/\r?\n/).reverse()) {
      if (!line.trim().startsWith('{')) continue
      try { res = JSON.parse(line); break } catch {}
    }
    if (!res) throw new Error(`claude 没有正常返回（退出码 ${r.code}）：${(r.err || r.out).trim().split('\n').pop()?.slice(0, 200) ?? ''}`)
    if (res.is_error) throw new Error(`claude 出错：${String(res.result ?? res.subtype ?? '').slice(0, 200)}`)
    const text = String(res.result ?? '').trim().replace(/^["「“]|["」”]$/g, '').trim()
    if (!text) throw new Error('claude 回了空消息')
    return text.slice(0, 300)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** 状态文件：自己读写（不走 store 的缓存），解析不了时抛错让引擎隔离；写入先写临时文件再改名 */
export function stateFile(file) {
  return {
    load: () => {
      let text
      try { text = fs.readFileSync(file, 'utf8') } catch (e) {
        if (e.code === 'ENOENT') return null   // 还没有：当空状态
        throw Object.assign(e, { transient: true })   // EBUSY / EPERM 之类：这一轮跳过
      }
      return JSON.parse(text)
    },
    save: st => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`   // 多个进程不共用同一个临时文件
      fs.writeFileSync(tmp, JSON.stringify(st, null, 1))
      try { fs.renameSync(tmp, file) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
    },
    quarantine: () => { if (fs.existsSync(file)) fs.renameSync(file, `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`) },
  }
}

let engine = null
const remSettings = () => getSettings().reminders
export const reminderEngine = () => engine

export function deliverToast(msg) {
  return showToast({ title: msg.title, body: msg.body, url: msg.url, appName: T('CC伴读'), iconPng: store.dataFile('notify-icon.png') })
}

/**
 * 跨进程锁（data/reminders.lock）：服务和计划任务脚本（scripts/remind-tick.mjs）同一时刻只有一个在走提醒流程。
 * 引擎本身是「读文件 → 改 → 写回」，两个进程同时走会都读到「今天还没发」；有了锁就是一个接一个，
 * 后来的那个读到的已是「发送中 / 已发」，不会再发。拿不到锁就跳过这一轮（下一轮再来）。
 * 锁的主人进程没了、或超过 staleMs（等 Claude 的最长时间 + 余量），当作残留删掉。
 */
const pidAlive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
export async function withLock(file, fn, { staleMs = 10 * 60000, pidCheck = pidAlive } = {}) {
  const token = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`
  const take = () => {
    try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now(), token }), { flag: 'wx' }); return true } catch (e) {
      if (e.code === 'EEXIST') return false
      throw Object.assign(e, { transient: true })
    }
  }
  if (!take()) {
    let info = null, age = 0
    try { age = Date.now() - fs.statSync(file).mtimeMs; info = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
    // 刚建好还没写完内容的（读出来是空的）不算残留
    const stale = info ? (Date.now() - info.at > staleMs || !pidCheck(info.pid)) : age > 5000
    if (!stale || !(fs.rmSync(file, { force: true }), take())) return { action: 'locked' }
  }
  try { return await fn() } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }) } catch {}
  }
}

/** 接上真实数据的引擎，服务和计划任务脚本共用。tick 带跨进程锁。 */
export function createRealEngine({ companionOnline = () => false, onClaude, earlyWindow = 0 }) {
  const ttl = (agyTimeoutSec(claudeConf().timeoutSec) + 120) * 1000   // 等 Claude 的最长时间 + 余量
  const e = createEngine({
    settings: remSettings,
    ...stateFile(store.dataFile('reminders.json')),
    sendingTtl: ttl,
    earlyWindow,
    context: readingContext,
    companionOnline,
    deliver: deliverToast,
    generate: generateAway,
    onClaude: onClaude ?? ((msg, ctx) => {
      store.addMessage(msg.bookId, 'claude', msg.body, { section: ctx.lastBookRaw?.progress?.section, reminder: true, ...(ctx.generatedBy && { by: ctx.generatedBy }) })
    }),
    onError: (e, where) => { console.error(`[提醒] ${where}：${e.message}`); recordError('reminders', e, { where }) },
  })
  const lock = store.dataFile('reminders.lock')
  return { ...e, tick: () => withLock(lock, () => e.tick(), { staleMs: ttl + 60000 }) }
}

/** index.js 启动时调用。服务开着时自己每分钟看一次（比计划任务的 15 分钟准）；计划任务那边见服务开着就请服务来做（POST /api/reminders/tick） */
/**
 * 把计划任务脚本写的久未读消息存进对话。id 由脚本生成（rem-日期-随机），对话里已有同 id 的就跳过：
 * POST 成功但回应丢了、脚本又放进待合并文件，或追加和认领交错，都只会留一条。返回 true = 新写入。
 */
export const AWAY_ID = /^rem-[A-Za-z0-9-]{1,48}$/
export function addAwayMessage({ id, bookId, text, at, section, by }) {
  if (typeof id !== 'string' || !AWAY_ID.test(id) || typeof bookId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(bookId) || typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('bad away message'), { status: 400 })
  if (store.listMessages(bookId).some(m => m.id === id)) return false
  store.addMessage(bookId, 'claude', text.slice(0, 300), { id, ...(BACKENDS.includes(by) && { by }), ...(typeof at === 'string' && { at }), ...(Number.isFinite(section) && { section }), reminder: true })
  return true
}

/**
 * 计划任务脚本拿不准服务在不在跑时，把久未读消息放进 data/pending-messages.json（见 scripts/remind-tick.mjs）。
 * 服务把它们并进各书的对话（保留原来的时间）后删掉。先改名「认领」再读，脚本同时追加的会落进新文件、下次再并。
 */
export function mergePendingMessages() {
  const file = store.dataFile('pending-messages.json')
  const dir = path.dirname(file), base = path.basename(file)
  // 上次认领后没并完（服务中途退出）留下的，也一起并
  const claimed = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.startsWith(`${base}.merging-`)).map(f => path.join(dir, f)) : []
  if (fs.existsSync(file)) {
    const mine = `${file}.merging-${process.pid}-${Date.now()}`
    try { fs.renameSync(file, mine); claimed.push(mine) } catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  let n = 0
  for (const f of claimed) {
    let list
    try { list = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { fs.renameSync(f, `${file}.broken-${Date.now()}`); recordError('reminders', e, { where: 'pending' }); continue }
    for (const m of Array.isArray(list) ? list : []) {
      try { if (addAwayMessage(m)) n++ } catch {}   // 不合格的条目丢掉
    }
    store.flushAll()   // 写进对话后再删认领的文件：中途崩了下次再并，按 id 去重，不丢也不重复
    fs.rmSync(f, { force: true })
  }
  return n
}

export function startReminders({ port, companionOnline = () => false }) {
  setLinks({ port })
  engine = createRealEngine({ companionOnline })
  const merge = () => { try { mergePendingMessages() } catch (e) { recordError('reminders', e, { where: 'pending' }) } }
  merge()
  setInterval(merge, 60000).unref()
  if (!notifySupported()) return engine
  const run = () => engine.tick().then(r => { if (r.action === 'sent') console.log(`[提醒] 已提醒：${r.msg.group}`) }).catch(e => recordError('reminders', e, { where: 'tick' }))
  setTimeout(run, 20000).unref()
  setInterval(run, 60000).unref()
  return engine
}
