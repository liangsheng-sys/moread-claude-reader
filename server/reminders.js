// 读书提醒：服务在跑时，每天在一个时刻弹一条 Windows 通知（server/notify.js），点开直接进书。
// 参考多邻国的做法：
//   - 时刻：随机（每天在设定的时段里重新抽一个，有「偷袭」感）或固定；今天已经读过就不提醒；
//     电脑睡眠 / 服务晚启动错过了时刻：随机模式在时段结束前、固定模式在之后 3 小时内补一次，过了就不补。
//   - 文案：按情境分组（在读的书 / 读完了有下一本 / 没在读的书 / 连读天数 / 好几天没读 / 不再打扰），每组多条，
//     同一组不连着用同一条；全部由程序挑，不调用模型。
//   - 被忽略时退让：提醒发出后当天没读算一次忽略。连续忽略 3 次后改为隔天，7 次后每周一次，再忽略两次（约两周）
//     发一条「我先不吵你了」然后停发；用户一读书计数清零、自动恢复。
//   - 久未读消息（设置，默认关）：超过 N 天没读时，这次提醒改为无头调用用户的 Claude Code（一次性 `claude -p --safe-mode`，
//     和 ocr-order.js 一样不连伴读会话），根据最后在读的书、学习摘要、记忆写一两句；同时存进那本书的伴读对话。失败退回固定文案。
// 状态存 data/reminders.json。核心逻辑在 createEngine 里，时钟、设置、阅读情况、发送都可以注入（自检 scripts/test-reminders.mjs）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listBooks } from './library.js'
import { listsWithBook } from './shelf.js'
import { getBookSummary, listMemories } from './memory.js'
import { getSettings } from './settings.js'
import { loadConfig } from './config.js'
import { recordError } from './errors.js'
import { runShell } from './ocr-order.js'
import { showToast, notifySupported } from './notify.js'
import { T, replyLangLine } from './i18n.js'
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
export const deadlineOf = (day, s) => s.mode === 'fixed' ? Math.min(atTime(day, s.at) + FIXED_GRACE, atTime(day, '23:59')) : atTime(day, s.to)

// ---------- 退让 ----------
// log：发过的提醒 [{ at, day, group, id }]；lastReadAt 之后发的才算被忽略
export const STOP_AFTER = 9
export function backoff(log, lastReadAt, today) {
  const since = (log ?? []).filter(e => e.at > (lastReadAt ?? 0))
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
/**
 * deps：now() 毫秒；settings() 提醒设置；load() / save(st) 状态；context(now) 阅读情况；
 * deliver(msg) 弹通知；generate(ctx) 久未读时请 Claude 写一句（返回文字，失败抛错）；onClaude(msg, ctx) 存进伴读对话；rand()。
 */
export function createEngine({ now = () => Date.now(), settings, load, save, context, deliver, generate, onClaude, onError = () => {}, rand = Math.random }) {
  let busy = false
  const fresh = () => ({ log: [], recent: [] })

  // 排今天的时刻：换了一天，或者设置改了（模式 / 时段 / 时刻）就重新排
  function plan(st, s, t) {
    const today = dayOf(t)
    const key = s.mode === 'fixed' ? `fixed ${s.at}` : `random ${s.from}-${s.to}`
    if (st.day === today && st.planKey === key) return false
    if (st.day !== today) st.handledDay = null
    Object.assign(st, { day: today, planKey: key, target: planDay(today, s, t, rand), deadline: deadlineOf(today, s) })
    return true
  }

  /** 设置改了之后马上按新设置排好今天的时刻（设置页显示用），不发通知 */
  function replan() {
    const s = settings()
    if (!s?.enabled) return
    const st = { ...fresh(), ...load() }
    if (plan(st, s, now())) save(st)
  }

  async function tick() {
    const s = settings()
    if (!s?.enabled) return { action: 'off' }
    if (busy) return { action: 'busy' }
    const t = now(), today = dayOf(t)
    const st = { ...fresh(), ...load() }
    const ctx = context(t)
    // 今天读过：之前发的提醒都不算被忽略（今天的提醒只会在今天读之前发，所以记成现在没问题）
    if (ctx.readToday) st.lastReadAt = Math.max(st.lastReadAt ?? 0, t)
    plan(st, s, t)
    const finish = (action, extra = {}) => { if (action !== 'wait') { st.handledDay = today; st.handled = action }; save(st); return { action, ...extra } }
    if (st.handledDay === today) { save(st); return { action: 'done', why: st.handled } }
    if (ctx.readToday) return finish('read')
    if (t < st.target) { save(st); return { action: 'wait', target: st.target } }
    if (t > st.deadline) return finish('missed')
    const b = backoff(st.log, st.lastReadAt, today)
    if (b.stop) return finish('stopped')
    if (b.wait) return finish('backoff', { gap: b.gap })

    busy = true
    st.handledDay = today
    try {
      let msg = null
      if (b.farewell) msg = compose('farewell', ctx, st.recent, rand)
      else if (s.claudeAway && generate && ctx.lastBook && ctx.daysSinceRead != null && ctx.daysSinceRead >= s.awayDays) {
        try {
          const text = await generate(ctx)
          msg = { group: 'claude', id: 'claude', title: T('《{title}》', { title: ctx.lastBook.title }), body: text, url: ctx.lastBook.url, bookId: ctx.lastBook.id }
        } catch (e) { onError(e, 'claude') }
      }
      msg ??= compose(pickGroup(ctx, rand), ctx, st.recent, rand)
      try { await deliver(msg) } catch (e) { onError(e, 'deliver'); return finish('error', { error: e.message }) }
      if (msg.group === 'claude' && onClaude) { try { onClaude(msg, ctx) } catch (e) { onError(e, 'store') } }
      st.log = [...st.log, { at: t, day: today, group: msg.group, id: msg.id }].slice(-60)
      st.recent = [...st.recent, msg.id].slice(-30)
      return finish('sent', { msg, ignored: b.ignored })
    } finally { busy = false }
  }

  /** 「现在试一条」：照当前情况挑一条马上弹，不计入退让 */
  async function test() {
    const st = { ...fresh(), ...load() }
    const ctx = context(now())
    const msg = compose(pickGroup(ctx, rand), ctx, st.recent, rand)
    await deliver(msg)
    st.recent = [...st.recent, msg.id].slice(-30)
    save(st)
    return msg
  }

  /** 设置页显示：今天的情况 */
  function status() {
    const st = { ...fresh(), ...load() }
    const b = backoff(st.log, st.lastReadAt, dayOf(now()))
    return { day: st.day, target: st.target ?? null, handled: st.handledDay === dayOf(now()) ? st.handled : null, ignored: b.ignored, paused: !!b.stop, last: st.log.at(-1) ?? null }
  }

  return { tick, test, status, replan }
}

// ---------- 接到真实数据上 ----------
let base = 'http://127.0.0.1:8848'
const bookUrl = id => `${base}/reader.html?id=${encodeURIComponent(id)}`

/** 阅读情况：今天读没读、几天没读、连读天数、在读的书、刚读完的书和书单下一本 */
export function readingContext(t) {
  const today = dayOf(t)
  const books = listBooks()
  const byDay = {}
  let lastDay = null
  for (const b of books) {
    for (const [d, secs] of Object.entries(store.getState(b.id).readingLog ?? {})) {
      if (!(secs > 0)) continue
      byDay[d] = (byDay[d] ?? 0) + secs
      if (d <= today && (!lastDay || d > lastDay)) lastDay = d
    }
  }
  let streak = 0
  for (let d = addDays(today, -1); byDay[d] >= 60; d = addDays(d, -1)) streak++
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
    today, readToday: (byDay[today] ?? 0) > 0, daysSinceRead: lastDay ? daysBetween(lastDay, today) : null, streak,
    lastBook: view(lastBook), lastBookRaw: lastBook, current: view(current), next,
    homeUrl: `${base}/`, listsUrl: `${base}/lists.html`,
  }
}

// 久未读消息：一次性 claude -p，材料是最后在读的书、学习摘要、相关记忆、书单下一本
const claudeConf = () => ({ command: 'claude', model: 'sonnet', timeoutSec: 120, ...(loadConfig().reminders ?? {}), ...(process.env.MOREAD_TEST_CLAUDE && { command: process.env.MOREAD_TEST_CLAUDE }) })

export function awayPrompt(ctx) {
  const b = ctx.lastBookRaw
  const summary = getBookSummary(b.id)?.content
  const mems = listMemories()
  const pick = [...mems.filter(m => m.bookId === b.id).slice(-5), ...mems.filter(m => !m.bookId).slice(-3)]
  const next = listsWithBook(b.id).find(l => l.next)?.next
  const pct = Math.round((b.progress?.fraction ?? 0) * 100)
  return [
    `用户已经 ${ctx.daysSinceRead} 天没有读书了。你是陪用户读书的朋友，请写一条很短的消息（一两句话，60 字以内），像朋友随手发来的一样，让用户想回来接着读。`,
    '要求：具体提到这本书、读到的地方或之前聊过的话头；不剧透用户还没读到的内容；不说教、不施压、不用感叹号连篇；不用 Markdown，不加引号，不署名。只输出这条消息本身。',
    '',
    `[最后在读的书] 《${b.title}》${b.author ? `（${b.author}）` : ''}，${b.readStatus === 'finished' ? '已读完' : `读到 ${b.progress?.tocLabel || b.progress?.label || '?'}，约 ${pct}%`}`,
    ...(summary ? ['[这本书的学习摘要]', String(summary).slice(0, 1500)] : []),
    ...(pick.length ? ['[记得的事]', ...pick.map(m => `- ${String(m.content).slice(0, 200)}`)] : []),
    ...(next ? [`[书单里的下一本] 《${next.title}》`] : []),
    '',
    replyLangLine() || '用简体中文写。',
  ].join('\n')
}

export async function generateAway(ctx) {
  const { command, model, timeoutSec } = claudeConf()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-remind-'))
  try {
    const args = ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--tools', '""', '--permission-mode', 'dontAsk', '--output-format', 'json', ...(model ? ['--model', model] : [])]
    const r = await runShell(command, args, { input: awayPrompt(ctx), timeoutMs: timeoutSec * 1000, cwd: dir }).done
    if (r.timedOut) throw new Error(`claude 超过 ${timeoutSec} 秒没回`)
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

let engine = null
const remSettings = () => getSettings().reminders
export const reminderEngine = () => engine

export function deliverToast(msg) {
  return showToast({ title: msg.title, body: msg.body, url: msg.url, appName: T('CC伴读'), iconPng: store.dataFile('notify-icon.png') })
}

/** index.js 启动时调用 */
export function startReminders({ port }) {
  base = `http://127.0.0.1:${port}`
  engine = createEngine({
    settings: remSettings,
    load: () => store.load(null, 'reminders', {}),
    save: st => store.save(null, 'reminders', st),
    context: readingContext,
    deliver: deliverToast,
    generate: generateAway,
    onClaude: (msg, ctx) => {
      store.addMessage(msg.bookId, 'claude', msg.body, { section: ctx.lastBookRaw?.progress?.section, reminder: true })
    },
    onError: (e, where) => { console.error(`[提醒] ${where}：${e.message}`); recordError('reminders', e, { where }) },
  })
  if (!notifySupported()) return engine
  const run = () => engine.tick().then(r => { if (r.action === 'sent') console.log(`[提醒] 已提醒：${r.msg.group}`) }).catch(e => recordError('reminders', e, { where: 'tick' }))
  setTimeout(run, 20000).unref()
  setInterval(run, 60000).unref()
  return engine
}
