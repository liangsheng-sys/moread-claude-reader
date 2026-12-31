// 主动陪读：观察阅读行为，在合适的时机给 Claude 派任务（经 channel 推送）。
// 对应 MoRead 的 ProactiveAnnotationService（随读段评）与陪伴提醒，但触发在本地判断，
// Claude 只在真正需要它的时候被叫醒。所有触发都受设置开关、每日上限和「Claude 是否在线」约束。
import { isFiction, listsWithBook, nextLabel, placeLabel } from './shelf.js'
import { fictionChapterLines, fictionSessionLines, fictionStuckLine, fictionWelcomeLines, NO_SPOILER } from './fiction-tasks.js'
import { isComic } from './comic-map.js'
import { comicContext } from './comic-ocr.js'
import { getBook } from './library.js'
import { sectionInfo } from './eta.js'
import { getSettings } from './settings.js'
import { crossLinks } from './notes-index.js'
import * as store from './store.js'
import { CHARS_PER_PAGE, cutsOf, endOf, EPS, grantRead, isPartial, offsetAt, quoteFrac, reachOf, round4 } from './read-pos.js'
import { inGrace, channelConnected } from './companion-context.js'
import { duoOn, NAMES, speakerOf } from './speakers.js'
import { targets } from './duo.js'

const EVENT_TTL_MS = 20 * 60000   // 事件 20 分钟内没送达就作废，过时的「你卡住了吗」没有意义
const SUMMARY_TTL_MS = 12 * 3600000 // 整理学习摘要不怕晚：半天内送达都有用
const IDLE_MS = 10 * 60000        // 10 分钟没有心跳视为一段阅读结束
const WELCOME_WAIT_MS = 20 * 60000 // 隔了一阵回来时伴读还没开：等它多久
const MIN = 60

// ---------- Claude 在线状态（channel 桥接连着即在线） ----------

let channelClients = 0
export function setChannelClient(delta, who) {
  const was = channelClients > 0
  channelClients = Math.max(0, channelClients + delta)
  if (delta > 0) channelConnected(who)
  store.events.emit('change', { type: 'status', channel: channelClients > 0 })
  // Claude 重新上线：补做离线期间攒下的学习摘要
  if (!was && channelClients > 0) setTimeout(() => { flushPendingSummaries(); flushResends() }, 3000)
}
// 换书后伴读正在重启（companion-context.js）的那一小会儿也算在线：任务照常进收件箱，新会话连上后补发
export const channelOnline = () => channelClients > 0 || inGrace()

// ---------- 章节划分 ----------

export { isComic }

function comicUnits(meta, step) {
  const out = []
  if (!Number.isInteger(step) || step < 1) return out
  for (let start = 0; start < meta.sectionCount; start += step) {
    const end = Math.min(start + step, meta.sectionCount) - 1
    const title = start === end ? `第${start + 1}页` : `第${start + 1}–${end + 1}页`
    out.push({ index: out.length, start, end, title })
  }
  return out
}

// 章下面的小节：「第一节」「一、」「（一）」
const SECTION_RE = /^\s*(第\s*[0-9０-９一二三四五六七八九十百零〇两]+\s*节|[一二三四五六七八九十百]+\s*[、．.]|[（(][一二三四五六七八九十百]+[)）])/
const CHAPTER_RE = /^\s*(第\s*[0-9０-９一二三四五六七八九十百零〇两]+\s*[章讲課课回]|chapter\s+[0-9ivxlc]+\b|lesson\s+\d+\b)/i

/**
 * 找出「章」：
 * 1. 目录里有 ≥3 条形如「第N章 / Chapter N」的标题时，取它们最常见的那一层，该层从第一章起的条目都算章
 *    （含其后的附录、后记）；章的结尾是下一个同层或更上层条目（如「第二部分」）。
 *    这样不管书把章挂在目录的第几层（有的 PDF 把全书都挂在「目录」书签下面）都能找对。
 * 2. 否则从最浅层往下找，直到最长的一「章」不超过全书的 35%。
 * 3. 没有可用的目录：PDF 每「每段页数」（设置，默认 10）页、EPUB 每节算一章。
 *    随读段评、大纲、阅读器的章节都用这同一个划分，改了每段页数也一起变。
 */
export function chaptersOf(meta, fallbackStep = getSettings().proactive.segmentPages) {
  const last = meta.sectionBase + meta.sectionCount - 1
  let entries = meta.toc.filter(t => t.section != null && t.section <= last).sort((a, b) => a.section - b.section)
  // 有的扫描版 PDF 每页一个书签，标题就是页码，不是真目录
  const pageMarks = entries.filter(t => /^\s*\d+\s*$/.test(t.title))
  if (pageMarks.length > entries.length / 2) entries = entries.filter(t => !pageMarks.includes(t))
  const build = (chapters, bounds) => {
    const seen = new Set()
    const starts = chapters.filter(t => !seen.has(t.section) && seen.add(t.section))
    const cuts = [...new Set(bounds.map(t => t.section))].sort((a, b) => a - b)
    return starts.map((t, i) => ({ index: i, title: t.title.trim(), start: t.section, end: (cuts.find(c => c > t.section) ?? last + 1) - 1 }))
  }
  const named = entries.filter(t => CHAPTER_RE.test(t.title))
  if (named.length >= 3) {
    const count = {}
    for (const t of named) count[t.depth] = (count[t.depth] ?? 0) + 1
    const depth = Number(Object.entries(count).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0])
    const first = Math.min(...named.filter(t => t.depth === depth).map(t => t.section))
    // 有的书目录是平铺的：「第一章」「第一节」「第二节」或「一、」「二、」排在同一级（1.3.1 发现的《宋朝简史》《生于大宋》），小节不算章
    // 启发式：至少两个「第X章」后面紧跟着小节样式的条目，才当作章节平铺的目录（只在一章后面出现的「一、」可能是后半本换了编号的真章）。
    // 不核对编号是否真从「一」重新开始。
    const level = entries.filter(t => t.depth === depth)
    const owners = new Set()
    let owner = null
    for (const t of level) { if (CHAPTER_RE.test(t.title)) owner = t; else if (owner && SECTION_RE.test(t.title)) owners.add(owner) }
    const flat = owners.size >= 2
    const sub = t => flat && t.depth === depth && SECTION_RE.test(t.title)
    return build(entries.filter(t => t.depth === depth && t.section >= first && !sub(t)), entries.filter(t => t.depth <= depth && !sub(t)))
  }
  if (entries.length) {
    const maxDepth = Math.max(...entries.map(t => t.depth))
    for (let d = 0; d <= maxDepth; d++) {
      const level = entries.filter(t => t.depth <= d)
      if (level.length < 3) continue
      const chapters = build(level, level)
      if (Math.max(...chapters.map(c => c.end - c.start + 1)) <= meta.sectionCount * 0.35) return chapters
    }
  }
  const step = meta.format === 'pdf' ? fallbackStep : 1
  const out = []
  for (let s = meta.sectionBase; s <= last; s += step) {
    out.push({ index: out.length, title: meta.format === 'pdf' ? `第${s}–${Math.min(s + step - 1, last)}页` : `第${s}节`, start: s, end: Math.min(s + step - 1, last) })
  }
  out.fallback = true   // 没有可用目录：阅读器会提示可以请 Claude 重建目录
  return out
}
export const chapterAt = (meta, section) => chaptersOf(meta).filter(c => c.start <= section).pop() ?? null

/**
 * 随读段评的触发单位：
 * - chapter（按章节）：一章一次，条数按这一章的篇幅算；
 * - pages（按页数分段）：长章每 N 页左右一段，每段一次，条数固定（0.5 之前目录坏掉时的实际效果）。
 * EPUB 没有页：每节（一个文件）至少一段，长的节再按 600 字一页切开（1.8.1；以前一个上万字的文件只算一段，
 * 刚打开就当成读到了结尾）。切出来的单元 start 带小数（7.5 = 第 7 节的一半处），endPos 是结尾（不含），end 仍是整数节号。
 * 每节的第一段 start 总是整数，所以 1.8.0 及以前按节记下的陪读记录照样对得上。
 */
export function unitsOf(bookId, meta) {
  const s = getSettings().proactive
  if (isComic(meta)) return comicUnits(meta, s.comicPages)
  const chapters = chaptersOf(meta)
  // 没有可用目录时一律按页数分段：chaptersOf 已经按「每段页数」切好了（0.7 起；以前固定每 10 页一段、条数按密度算）
  if (!chapters.fallback && s.annotationMode !== 'pages') return chapters
  if (chapters.fallback && meta.format === 'pdf') return chapters
  const info = meta.format === 'pdf' ? null : sectionInfo(bookId)
  const out = []
  for (const c of chapters) {
    const pieces = []
    if (meta.format === 'pdf') {
      const len = c.end - c.start + 1
      const parts = Math.max(1, Math.round(len / s.segmentPages))
      for (let i = 0; i < parts; i++) pieces.push({ start: c.start + Math.round(i * len / parts), end: c.start + Math.round((i + 1) * len / parts) - 1 })
    } else {
      for (let sec = c.start; sec <= c.end; sec++) {
        const i = sec - meta.sectionBase
        const cuts = cutsOf(Math.round((info?.sectionChars[i] ?? 0) / (s.segmentPages * CHARS_PER_PAGE)), info?.breaks.get(i))
        const at = [0, ...cuts, 1]
        for (let k = 0; k + 1 < at.length; k++) pieces.push({ start: round4(sec + at[k]), end: sec, endPos: round4(sec + at[k + 1]) })
      }
    }
    pieces.forEach((x, i) => out.push({ index: out.length, title: pieces.length > 1 ? `${c.title}（${i + 1}/${pieces.length}）` : c.title, ...x, chapter: pieces.length > 1 ? c.title : undefined }))
  }
  return out
}
/** pos：节号 + 节内比例（PDF 就是页码）。 */
const unitAt = (bookId, meta, pos) => unitsOf(bookId, meta).filter(c => c.start <= pos + EPS).pop() ?? null

/** 这一段属于哪一章（双伴读按章轮流：同一章的几段归同一位） */
const chapterKey = (bookId, meta, u) => `${bookId}:${isComic(meta) ? u.start : chapterAt(meta, Math.floor(u.start))?.start ?? u.start}`

const sectionOf = (bookId, index) => sectionsOf(bookId)?.find(x => x.index === index) ?? null
/** 批注在不在这个单元里：整节的单元看节号，切开的再看原文在这一节的哪个位置（找不到就算在节首）。 */
function inUnit(bookId, u, a) {
  if (a.section < Math.floor(u.start) || a.section > u.end) return false
  if (!isPartial(u)) return true
  const pos = a.section + (quoteFrac(sectionOf(bookId, a.section), a.quote) ?? 0)
  return pos >= u.start - EPS && pos < endOf(u) - EPS
}
/** EPUB 单元的字数（切开的只算那一部分）；取不到返回 null。 */
function unitChars(bookId, u) {
  const sections = sectionsOf(bookId)
  if (!sections) return null
  return sections.filter(x => x.index >= Math.floor(u.start) && x.index <= u.end)
    .reduce((n, x) => n + (x.text?.length ?? 0) * (Math.min(endOf(u), x.index + 1) - Math.max(u.start, x.index)), 0)
}
/** 切开的单元：给 Claude 看的字数范围（read_book_section 的 start_char / end_char）。 */
function charRange(bookId, u) {
  const sec = Math.floor(u.start)
  const text = sectionOf(bookId, sec)?.text
  return text && isPartial(u) ? { from: sec, start: offsetAt(text, u.start - sec), end: offsetAt(text, endOf(u) - sec) } : null
}

/** 这一段该留几条：按章节模式按篇幅算（每 10 页 density 条；EPUB 每 6000 字算 10 页），按页数分段模式用固定条数。 */
function annotationRange(bookId, meta, ch) {
  const s = getSettings().proactive
  if (isComic(meta)) {
    const max = Math.min(s.comicMax, ch.end - ch.start + 1)
    return { min: Math.min(s.comicMin, max), max }
  }
  if (s.annotationMode === 'pages' || chaptersOf(meta).fallback) return { min: s.minPerChapter, max: s.maxPerChapter, basis: '' }
  let tens
  if (meta.format === 'pdf') tens = (ch.end - ch.start + 1) / 10
  else {
    tens = (unitChars(bookId, ch) ?? 6000) / 6000
  }
  const max = Math.min(s.maxPerUnit, Math.max(1, Math.round(tens * s.density)))
  const min = Math.min(max, Math.max(s.minPerChapter, Math.floor(max / 2)))
  const size = meta.format === 'pdf' ? `${ch.end - ch.start + 1} 页` : `约 ${Math.max(1, Math.round(tens * 6))} 千字`
  return { min, max, basis: `这一章 ${size}，按每 10 页约 ${s.density} 条算` }
}
// 由 index.js 注入（避免 proactive ↔ library 循环依赖之外再多一层）
let sectionsOf = () => null
export const setSectionsLoader = fn => { sectionsOf = id => { try { return fn(id) } catch { return null } } }

// ---------- 计数与任务（持久化） ----------

function ledger() {
  const p = store.load(null, 'proactive', { date: '', events: 0, annotations: 0, tasks: {}, done: {}, missed: {} })
  if (p.date !== store.today()) {
    Object.assign(p, { date: store.today(), events: 0, annotations: 0 })
    const cutoff = Date.now() - 2 * 86400000
    for (const [id, t] of Object.entries(p.tasks)) if (Date.parse(t.createdAt) < cutoff) delete p.tasks[id]
  }
  return p
}
const commit = p => store.save(null, 'proactive', p)

export function quotaStatus() {
  const p = ledger()
  const s = getSettings().proactive
  return { events: p.events, eventMax: s.dailyEventMax, annotations: p.annotations, annotationMax: s.dailyMax, online: channelOnline() }
}

/** add_annotation 带 task_id 时调用：检查并占用这一章 / 今天的主动批注额度。 */
export function useAnnotationQuota(taskId, bookId, section, quote) {
  const p = ledger()
  const task = p.tasks[taskId]
  if (!task || task.bookId !== bookId) return { ok: false, reason: '没有这个陪读任务（task_id 无效或已过期）' }
  if (task.comic) {
    if (section < task.start || section > task.end) return { ok: false, reason: `这次漫画批注只针对${task.label}` }
    const state = store.getState(bookId)
    if (task.reading !== store.readingStartedAt(state)) return { ok: false, reason: '阅读遍次已改变，旧任务已失效。' }
    // 双伴读和手动补发有各自的 task_id，同一遍内一页仍只收一条主动批注。
    if (store.listAnnotations(bookId).some(a => a.proactive && a.section === section && store.inCurrentReading(state, a.createdAt)))
      return { ok: false, reason: '本遍已在这一页留过主动批注，请换一页。' }
  }
  if (section < Math.floor(task.start) || section > task.end) return { ok: false, reason: `这个任务只针对第 ${Math.floor(task.start)}–${task.end} ${task.unit}` }
  if (!inUnit(bookId, task, { section, quote })) return { ok: false, reason: `这个任务只针对${task.label ?? '这一节里的一段'}，这句原文不在里面` }
  const s = getSettings().proactive
  if (task.used >= task.max) return { ok: false, reason: `本章主动批注已达上限（${task.max} 条）` }
  if (p.annotations >= s.dailyMax) return { ok: false, reason: `今日主动批注已达上限（${s.dailyMax} 条）` }
  task.used++
  p.annotations++
  commit(p)
  return { ok: true, taskAt: task.createdAt, taskType: task.type }
}

// ---------- 运行时状态 ----------

const rt = new Map()
const runtime = id => {
  let r = rt.get(id)
  if (!r) rt.set(id, r = { pos: null, sectionActive: 0, lastBeat: 0, session: null, endDwell: 0 })
  return r
}

// ---------- 事件派发 ----------

/**
 * spec：{ section, content, task, ttl }；章节任务是函数 part → spec（双伴读「两位都写」时各写一份，part = { i, name }：第几位、另一位叫什么）。
 * key：双伴读按章轮流时，这是哪一章
 */
function emit(type, bookId, spec, key) {
  const make = typeof spec === 'function' ? spec : () => spec
  const single = duoOn() ? null : make()
  const s = getSettings().proactive
  const p = ledger()
  if (!channelOnline()) return false
  if (p.events >= s.dailyEventMax) return false
  p.events++
  commit(p)
  const send = ({ section, content, task, ttl = EVENT_TTL_MS }, extra) => {
    let taskId
    if (task) {
      taskId = store.newId()
      p.tasks[taskId] = { ...task, bookId, type, used: 0, createdAt: store.now() }
      commit(p)
    }
    const item = store.pushInbox({
      kind: 'event', event: type, bookId, section, taskId,
      text: content + (taskId ? `\n\n（task_id: ${taskId}，调用 add_annotation 时带上）` : ''),
      expiresAt: new Date(Date.now() + ttl).toISOString(), ...extra,
    })
    console.log(`[陪读] ${type} 《${getBook(bookId)?.meta?.title}》第${section}`)
    return item
  }
  if (single) { send(single); return true }
  // 双伴读：派给一位；「两位都写」时一前一后，额度各一半，后一位没有额度就只派前一位
  const who = targets(type, key)
  if (who.length < 2) { send(make(), { pref: who[0] }); return true }
  const specs = who.map((w, i) => make({ i, name: NAMES[who[1 - i]] }))
  const first = send(specs[0], { pref: who[0] })
  if (specs[1].task) send(specs[1], { pref: who[1], after: first.id })
  return true
}

// 第 n 遍（n ≥ 2）重读时，陪读记录（done / missed / resend / dismissed）的键用「书~n」，和以前几遍分开：
// 每章照常派段评，第 1 遍的键不变，老数据照旧。
const rk = bookId => { const n = store.readingNo(store.getState(bookId)); return n > 1 ? `${bookId}~${n}` : bookId }
/** 这一遍开始之后的批注（第 1 遍＝全部）。 */
const thisReading = (bookId, list) => { const st = store.getState(bookId); return list.filter(a => store.inCurrentReading(st, a.createdAt)) }

/** 开启 / 撤销第 n 遍后：排队的补发作废；撤销时把那一遍留下的陪读记录也清掉。 */
export function onReadingChange(bookId, { removed } = {}) {
  const p = ledger()
  const mine = k => k.startsWith(`${bookId}:`) || k.startsWith(`${bookId}~`)
  for (const k of Object.keys(p.resend ?? {})) if (mine(k)) delete p.resend[k]
  if (removed && p.comicSeen) delete p.comicSeen[`${bookId}~${removed}`]
  if (removed) for (const m of ['done', 'missed', 'dismissed']) for (const k of Object.keys(p[m] ?? {})) if (k.startsWith(`${bookId}~${removed}:`)) delete p[m][k]
  commit(p)
  const r = rt.get(bookId)
  if (r) { r.pos = null; r.sectionActive = 0; r.endDwell = 0 }
  store.events.emit('change', { type: 'companion', bookId })
}

const once = (key, fn) => {
  const p = ledger()
  if (p.done[key]) return
  if (fn() !== false) { p.done[key] = store.now(); commit(p) }
}

/** 这本书实际用的段评时机：小说默认不用「进入章节时」（要先读本章未读部分，容易剧透），设置里可以放开。 */
export function timingOf(bookId) {
  if (isComic(getBook(bookId)?.meta)) return 'after'
  const all = getSettings()
  return all.proactive.timing === 'entry' && (!isFiction(bookId) || all.fiction?.allowEntry) ? 'entry' : 'after'
}

const STYLE_GUIDE = 'style 按语义选：highlight＝金句 / 核心结论；underline＝知识点、术语、需要记住的事实；wavy＝与前文呼应、值得追问或容易误解的地方。不要整批用同一种。'
const VOICE = '批注用你自己的口吻写，像朋友在书边随手写的话：可以点破、追问、类比、提醒易错点，一两句话；不要复述或概括原文。'
const QUIET = '这是阅读器自动派来的陪读任务，用户在看书、不在看终端：做完后在终端只回一句话说明做了什么，不要长篇输出。'

/** 这一段里用户自己划的线：列给 Claude，想对哪条说话就回在那条下面（设置里可改回在伴读面板里说）。 */
function highlightLines(bookId, ch, unit) {
  if (getSettings().proactive.remarkOnHighlights === 'chat') return []
  const mine = thisReading(bookId, store.listAnnotations(bookId)).filter(a => a.author === 'me' && inUnit(bookId, ch, a))
  if (!mine.length) return []
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s)
  return [
    `用户在这${ch.chapter ? '一段' : '一章'}自己划了 ${mine.length} 处线${mine.length > 8 ? '（下面是最近的 8 处）' : ''}：`,
    ...mine.slice(-8).map(a => `- id ${a.id}，第 ${a.section} ${unit}：「${cut(a.quote, 40)}」${a.note ? `，用户写了：${cut(a.note, 60)}` : ''}`),
    '想就其中某一处跟用户说话时，用 reply_annotation 回在那条划线下面（一两句话；不必每条都回，没话说就不回），不要用 say 笼统地说「你刚选中的那段」。say 只留给不针对某一处划线的话。',
  ]
}

/** 第 n 遍重读：告诉 Claude 上一遍（以前几遍）在这一章留过什么，请写新的体会。 */
function rereadLines(bookId, ch, unit) {
  const st = store.getState(bookId)
  const n = store.readingNo(st)
  if (n < 2) return []
  const cut = (s, k) => (s.length > k ? `${s.slice(0, k)}…` : s)
  const old = store.listAnnotations(bookId).filter(a => inUnit(bookId, ch, a) && !store.inCurrentReading(st, a.createdAt))
  const theirs = old.filter(a => a.author === 'claude'), mine = old.filter(a => a.author === 'me')
  const lines = [`这是用户第 ${n} 遍读这本书。以前几遍的批注都还显示在书上。`]
  const two = duoOn()   // 双伴读：可能是另一位写的，一律写名字
  if (theirs.length) lines.push(`以前${two ? [...new Set(theirs.map(a => NAMES[speakerOf(a)]))].join('、') : '你'}在这里留过 ${theirs.length} 条批注${theirs.length > 6 ? '（下面是其中 6 条）' : ''}：`, ...theirs.slice(0, 6).map(a => `- 第 ${a.section} ${unit}（第 ${store.readingAt(st, a.createdAt)} 遍${two ? `，${NAMES[speakerOf(a)]} 写的` : ''}）：「${cut(a.quote ?? '', 30)}」${a.note ? `：${cut(a.note, 50)}` : ''}`))
  if (mine.length) lines.push(`用户以前在这里划过 ${mine.length} 处线${mine.some(a => a.note) ? '，写过的想法比如：' + mine.filter(a => a.note).slice(0, 3).map(a => `「${cut(a.note, 40)}」`).join('、') : ''}。`)
  lines.push('请写新的体会：换个角度、联系后面读到的内容（用户以前读到过的范围都可以联系）、或者对照用户上一遍的想法说说现在怎么看；不要重复上面已经写过的话，也不要在同一句原文上再留一条。没有新的可说就少写。')
  return lines
}

/** part：双伴读「两位都写」时是第几位（见 emit）；其余情况不传 */
function chapterTask(type, bookId, meta, ch, extra = '', part2 = null) {
  const s = getSettings().proactive
  const p = ledger()
  const unit = meta.format === 'pdf' || isComic(meta) ? '页' : '节'
  const left = Math.max(0, s.dailyMax - p.annotations)
  const want = annotationRange(bookId, meta, ch)
  if (part2) {   // 额度各一半，单数时前一位多一条
    const half = part2.i ? Math.floor : Math.ceil
    want.max = half(Math.min(want.max, left) / 2)
    want.min = Math.min(want.max, half(want.min / 2))
  }
  const n = Math.min(want.max, left)
  if (isComic(meta)) {
    const range = want.min >= n ? String(n) : `${want.min}–${n}`
    const lines = [
      `[主动陪读·漫画] 用户已读完《${meta.title}》${ch.title}。只看这一组，不读后文，不剧透。`,
      `用 locate_comic（book_id="${bookId}"，section 在 ${ch.start} 到 ${ch.end} 之间，含两端）选看最多 ${n} 页。看不到图片就跳过，不猜测。`,
      '标注画面细节时选格号（如 D4），再用 locate_comic 传 cell 放大核对，细化为 D4.F2。能判断相对坐标时也可传 pin={x:0.36,y:0.42} 核对。对白可选 OCR 行号 L1。把最终 cell 或 pin 交给 add_annotation；没把握就省略 cell 留整页批注。工具不可用时用 get_image。',
      '像坐在旁边一起看漫画一样，挑值得停一下的细节，先说看见了什么，再说你的理解。优先给细节标出落点，避开人脸和对白文字。整页节奏才用整页批注。不复述剧情，不逐页重复提问。看不清的字不补写，不暗示后文。',
      comicContext(bookId,ch.start,ch.end),
      `只在实际看过的页用 add_annotation，本组建议 ${range} 条，每页最多一条。section 从 0 开始，quote 填对应页码，例如 section=${ch.start} 时 quote="第${ch.start + 1}页"。note 指出具体哪一格，再聊构图、动作或对白。不必凑数。`,
      QUIET,
    ]
    if (part2?.i) lines.push('先用 list_annotations 查看已有批注，避开同一页。')
    else if (isFiction(bookId) && getSettings().fiction?.chapterNotes !== false) {
      lines.push('如果看过的画面里有明确的新人物信息或悬念，可用 save_character、save_foreshadow 记录，section 填实际看到的页码减一。不要猜测身份，不把构图细节硬说成伏笔。只有看全本组且前情连贯时才用 save_plot_summary 续写剧情。')
    }
    return { section: ch.end, content: lines.join('\n'), task: n ? { start: ch.start, end: ch.end, max: n, unit: '页', comic: true, reading: store.readingStartedAt(store.getState(bookId)), label: ch.title } : null }
  }
  const part = charRange(bookId, ch)
  const range = part ? `第 ${part.from} ${unit}第 ${part.start}–${part.end} 字` : `第 ${ch.start}–${ch.end} ${unit}`
  const what = ch.chapter ? '一段' : '一章'
  const lines = [type === 'chapter_complete'
    ? `[主动陪读·读完${what}] 用户刚读完《${meta.title}》「${ch.title}」（${range}${extra}）。`
    : `[主动陪读·进入新章] 用户刚开始读《${meta.title}》「${ch.title}」（${range}）。这${what}已临时对你开放，可以先读完。`]
  if (part) lines.push(`这一节很长，这次只看其中一段：用 read_book_section（from: ${part.from}, start_char: ${part.start}, end_char: ${part.end}）读。批注、${isFiction(bookId) ? '人物、伏笔、剧情摘要' : '术语、大纲'}和 say 都只写到这一段为止，后面的内容用户还没读到。`)
  if (part2) lines.push(part2.i
    ? `这次两位伴读都写，${part2.name} 已经先写过了：先用 list_annotations 看看他在这${what}批了哪几处，避开同一处（可以就同一个问题在别处给出不同看法）。${isFiction(bookId) ? '人物、伏笔、剧情摘要' : '术语、大纲'}他已经整理过，你不用做，也不用 say。`
    : `这次两位伴读都写，你先写，${part2.name} 随后会看着你的批注再补几处。`)
  // 小说：批注聊人物和情节，读完一章整理人物 / 伏笔 / 剧情摘要，不整理术语、不写大纲（fiction-tasks.js）
  if (isFiction(bookId)) lines.push(...fictionChapterLines({ type, bookId, meta, ch, n, want, what, annotateOnly: part2?.i === 1 }))
  else {
  if (n > 0) {
    lines.push(`请先 read_book_section 读这${what}（有图就看图），挑 ${Math.min(want.min, n)}–${n} 处真正值得的地方用 add_annotation 留批注${want.basis ? `（${want.basis}；值得写的多就往上限写，少就少写）` : ''}；不要凑数。${STYLE_GUIDE}${VOICE}`)
  }
  if (s.termsOnChapter && part2?.i !== 1) lines.push('如果这一章引入了新的重要术语 / 概念，用 save_term 记进术语表（先 list_terms 避免重复）。')
  if (s.outlineOnChapter && part2?.i !== 1 && type === 'chapter_complete') lines.push('用 save_chapter_outline 写这一章的大纲（3~6 个要点，每点附一句逐字原文作为依据）。')
  if (type === 'chapter_complete' && part2?.i !== 1) lines.push('最后可以用 say 说一句简短的话（可选，比如一个值得想想的问题）。')
  }
  lines.push(...rereadLines(bookId, ch, unit))
  lines.push(...highlightLines(bookId, ch, unit))
  lines.push(...crossLinkLines(bookId, ch))
  lines.push(QUIET)
  return { section: Math.floor(ch.start), content: lines.join('\n'), task: n > 0 ? { start: ch.start, end: ch.end, ...(part && { endPos: ch.endPos, label: range }), max: n, unit } : null }
}

/** 跨书联想（1.5）：这一章正文里出现了用户在别的书里批注过 / 记过的概念，最多两行（server/notes-index.js）。 */
const CROSS_SCAN_CHARS = 60000
function crossLinkLines(bookId, ch) {
  try {
    const sections = sectionsOf(bookId)
    if (!sections) return []
    let text = ''
    for (const x of sections) {
      if (x.index < Math.floor(ch.start) || x.index > ch.end || !x.text) continue
      text += x.text.slice(offsetAt(x.text, ch.start - x.index), offsetAt(x.text, endOf(ch) - x.index)) + '\n'
      if (text.length > CROSS_SCAN_CHARS) break
    }
    const found = crossLinks(text, { bookId })
    return found ? ['这一章里出现了用户在别的书里读过、写过的概念（可以在批注里顺带联系，不必勉强；想看全文用 search_notes expand=〔〕里的 id）：', found] : []
  } catch (e) {
    console.error(`[跨书联想] ${e.message}`)
    return []
  }
}

// ---------- 触发 ----------

/** 进度变化（停留 1.5 秒后才上报）。位置 = 节号 + 屏幕顶端在这一节的比例（PDF 就是页码）。 */
export function onProgress(bookId, prevPos, pos, pages = [Math.floor(pos)]) {
  const book = getBook(bookId)
  const meta = book?.meta
  if (!meta) return
  const s = getSettings().proactive
  const r = runtime(bookId)
  const section = Math.floor(pos)
  // 换了一屏就重新计「停留多久」：EPUB 一节有很多屏，按节计会把正常往下读当成卡住
  if (r.pos !== pos) { r.pos = pos; r.sectionActive = 0; r.endDwell = 0 }
  if (r.session) {
    r.session.from = Math.min(r.session.from, section)
    r.session.to = Math.max(r.session.to, section)
  }
  if (isComic(meta)) {
    if (!s.chapterAnnotations || !s.comicPages || !pages.length) return
    // 跳页不能替用户读完中间的页。按阅读遍次记录停留过的页，重开后可以接着读。
    const p = ledger()
    const seen = (p.comicSeen ??= {})[rk(bookId)] ??= {}
    for (const i of pages) if (i >= 0 && i < meta.sectionCount) seen[i] = true
    commit(p)
    for (const ch of unitsOf(bookId, meta)) {
      if (pages.some(i => i >= ch.start && i <= ch.end)) maybeComplete(bookId, meta, ch)
    }
    return
  }
  if (prevPos == null || prevPos === pos) return
  const oldCh = unitAt(bookId, meta, prevPos)
  const newCh = unitAt(bookId, meta, pos)
  if (oldCh && newCh && newCh.start > oldCh.start) maybeComplete(bookId, meta, oldCh)
  if (s.chapterAnnotations && timingOf(bookId) === 'entry' && newCh && newCh.start !== oldCh?.start && pos > prevPos && !store.getState(bookId).finished && !isTinyUnit(bookId, meta, newCh)) {
    once(`${rk(bookId)}:entry:${newCh.start}`, () => {
      const ok = emit('chapter_entry', bookId, part => chapterTask('chapter_entry', bookId, meta, newCh, '', part), chapterKey(bookId, meta, newCh))
      if (ok) grantRead(bookId, endOf(newCh))
      return ok
    })
  }
}

// 封面、书名页、版权页这种几乎没字的「章」：读几秒就算读完，会接连派好几次段评（1.3.1）。
// 不派段评、不记「读完一章」；章节划分不动（改了划分，正在读的书已记下的章会对不上）。
// 字数用 eta.js 缓存的每节字数（不为这个加载整本书的检索索引），前缀和按书缓存。
const TINY_CHARS = 150, TINY_BOOK_CHARS = 3000
const prefixCache = new WeakMap()
export function isTinyUnit(bookId, meta, ch) {
  if (isComic(meta) || isPartial(ch)) return false
  const pages = ch.end - ch.start + 1
  // PDF 只看单页：扫描页没识别时没有文字，两页以上的章可能是正文
  if (meta.format === 'pdf' && pages !== 1) return false
  const info = sectionInfo(bookId)
  if (!info) return false
  let pre = prefixCache.get(info)
  if (!pre) { pre = [0]; for (const n of info.sectionChars) pre.push(pre.at(-1) + n); prefixCache.set(info, pre) }
  // 整本书几乎没字（漫画、纯图片 EPUB）：看不出哪章短，一律照常。PDF 不看这条，下面只认单页（目录里单独一页的「章」几乎都是封面、书名页、版权页）
  if (meta.format !== 'pdf' && pre.at(-1) < TINY_BOOK_CHARS) return false
  const lo = Math.max(0, ch.start - meta.sectionBase), hi = Math.min(info.sectionChars.length, ch.end - meta.sectionBase + 1)
  if (hi <= lo) return false
  return pre[hi] - pre[lo] < TINY_CHARS
}

/** 一段至少要认真读多少秒才算「读完」：按篇幅（默认每 10 页 1 分钟）或固定时长（0.6.5 及以前）。 */
function minActiveSeconds(bookId, meta, ch) {
  if (isComic(meta)) return 0
  const s = getSettings().proactive
  if (s.minReadBasis === 'fixed') return s.chapterMinMinutes * MIN
  let tens
  if (meta.format === 'pdf') tens = (ch.end - ch.start + 1) / 10
  else {
    tens = (unitChars(bookId, ch) ?? 6000) / 6000
  }
  return Math.round(tens * s.minMinutesPer10Pages * MIN)
}

/**
 * 没派出去的段落记进 ledger.missed（「读得快跳过了」「当时 Claude 不在线」「今天的次数用完了」），
 * 以前这些都是静默的，用户只能碰巧发现。之后补上了就删掉。
 */
function noteMissed(bookId, ch, reason, extra = {}) {
  const p = ledger()
  p.missed ??= {}
  const key = `${rk(bookId)}:${ch.start}`
  const was = p.missed[key]?.reason
  p.missed[key] = { bookId, start: ch.start, end: ch.end, title: ch.title, reason, ...extra, at: store.now() }
  commit(p)
  // 原因变了才通知（读得快的判断在心跳里会反复做）：阅读器弹一个轻提示，目录里那一段标出来
  if (was !== reason) store.events.emit('change', { type: 'companion', bookId, missed: p.missed[key] })
  if (was !== reason) console.log(`[陪读] 未派段评（${{ quick: '读得快', offline: 'Claude 不在线', quota: '今日次数用完' }[reason] ?? reason}）《${getBook(bookId)?.meta?.title}》第${ch.start}–${ch.endPos ?? ch.end}`)
}
function clearMissed(bookId, ch) {
  const p = ledger()
  const key = `${rk(bookId)}:${ch.start}`
  if (!p.missed?.[key]) return
  delete p.missed[key]
  commit(p)
  store.events.emit('change', { type: 'companion', bookId })
}

function comicGroupRead(bookId, ch) {
  const seen = ledger().comicSeen?.[rk(bookId)]
  for (let i = ch.start; i <= ch.end; i++) if (!seen?.[i]) return false
  return true
}

/**
 * 这一段读完了吗、该不该派段评。
 * fromDwell：在一段的最后一页停了 90 秒触发（人可能还在读这一页），这时时间不够只是还没读完，不记「读得快」。
 */
function maybeComplete(bookId, meta, ch, { fromDwell = false } = {}) {
  if (isComic(meta) && !comicGroupRead(bookId, ch)) return
  const s = getSettings().proactive
  const reach = reachOf(store.getState(bookId)) ?? -1
  const active = store.getState(bookId).chapterActive?.[ch.start] ?? 0
  if (reach < endOf(ch) - EPS) return
  if (isTinyUnit(bookId, meta, ch)) return
  const need = minActiveSeconds(bookId, meta, ch)
  if (active < need) {
    if (!fromDwell && s.chapterAnnotations && timingOf(bookId) === 'after' && !ledger().done[`${rk(bookId)}:complete:${ch.start}`] && !store.getState(bookId).finished)
      noteMissed(bookId, ch, 'quick', { active, need })
    return
  }
  // 读完一章本身就是足迹，不管 Claude 在不在线都记下
  once(`${rk(bookId)}:chapterdone:${ch.start}`, () => store.logExchange({ role: 'system', kind: 'chapter_done', bookId, title: ch.title, section: Math.floor(ch.start) }))
  if (!s.chapterAnnotations || timingOf(bookId) !== 'after') return
  // 读完整本书之后的重翻不再派段评（重建目录后章节起点变了，也不会对旧章重复留言）
  const fin = store.getState(bookId).finished
  if (!isComic(meta) && fin && Date.now() - Date.parse(fin.at) > 60000) return
  once(`${rk(bookId)}:complete:${ch.start}`, () => {
    // 改过分段方式（每段页数、按章节 / 按页数）后，新的段起点可能落在已经评过的页里：Claude 在这一段已有随读批注就不再派
    // （重读时只看这一遍开始之后的批注）
    if (thisReading(bookId, store.listAnnotations(bookId)).some(a => a.author === 'claude' && a.proactive && inUnit(bookId, ch, a))) { clearMissed(bookId, ch); return true }
    const offline = !channelOnline()
    if (isComic(meta) && ledger().annotations >= s.dailyMax) {
      noteMissed(bookId, ch, 'quota')
      return false
    }
    const capped = ledger().events >= s.dailyEventMax
    const ok = emit('chapter_complete', bookId, part => chapterTask('chapter_complete', bookId, meta, ch, `，认真读了约 ${Math.max(1, Math.round(active / MIN))} 分钟`, part), chapterKey(bookId, meta, ch))
    if (ok) clearMissed(bookId, ch)
    else noteMissed(bookId, ch, offline ? 'offline' : capped ? 'quota' : 'unknown')
    return ok
  })
}

/** 隔了一阵回来：请 Claude 打个招呼。没派出去（伴读没开、今天次数用完）返回 false */
function welcomeBack(bookId, meta, section, unit, hours) {
  const summary = store.load(bookId, 'summary', null)
  return emit('welcome_back', bookId, {
    section,
    content: [`[主动陪读·回来了] 用户隔了约 ${hours >= 48 ? Math.round(hours / 24) + ' 天' : hours + ' 小时'}，回来继续读《${meta.title}》，现在在第 ${isComic(meta) ? section + 1 : section} ${unit}。`,
      ...(isFiction(bookId) ? [summary ? `上次的陪读摘要：${summary.content}` : null, ...fictionWelcomeLines(bookId, meta, section)].filter(Boolean) : [
        summary ? `上次的学习摘要：${summary.content}` : '可以用 recall_memory / list_notes 回忆一下上次读到哪、聊过什么。',
        '用 say 简短打个招呼，一两句话帮用户接上上次的思路（比如上次停在哪个概念、留下的问题）。不要长。']), QUIET].join('\n'),
  })
}

/** 阅读心跳：页面可见且最近有操作时每 30 秒一次。 */
export function onHeartbeat(bookId, seconds) {
  const meta = getBook(bookId)?.meta
  if (!meta) return
  const s = getSettings().proactive
  const r = runtime(bookId)
  const now = Date.now()
  const state = store.getState(bookId)
  const section = state.progress?.section
  const unit = meta.format === 'pdf' || isComic(meta) ? '页' : '节'

  // 新的一段阅读
  if (!r.session || now - r.lastBeat > IDLE_MS) {
    if (r.session) endSession(bookId, r)
    else if (state.session) endSession(bookId, { session: state.session })   // 服务重启前没结束的那段
    const lastActive = state.lastActiveAt ? Date.parse(state.lastActiveAt) : null
    r.session = { start: now, active: 0, from: section ?? 0, to: section ?? 0, breakDone: false }
    if (s.welcomeBack && lastActive && now - lastActive >= s.welcomeGapHours * 3600000) r.session.welcome = Math.round((now - lastActive) / 3600000)
  }
  // 常常是先翻开书、过一会儿才启动伴读（在手机上几乎总是这样）：先记着，开始读的 20 分钟内伴读一上线就补上
  if (r.session.welcome && section != null) {
    if (now - r.session.start > WELCOME_WAIT_MS || welcomeBack(bookId, meta, section, unit, r.session.welcome)) delete r.session.welcome
  }
  r.lastBeat = now
  state.lastActiveAt = new Date(now).toISOString()
  r.session.active += seconds
  // 进行中的这段也存进 state：服务重启、关掉伴读窗口都不会让它凭空消失
  state.session = { ...r.session, lastBeat: now }
  store.save(bookId, 'state', state)
  if (section == null) return
  r.sectionActive += seconds
  const { inFrom, inTo } = state.progress
  const ch = unitAt(bookId, meta, section + (inFrom ?? 0))
  // 每章读了多久存进 state，服务重启也不丢
  if (ch) {
    state.chapterActive ??= {}
    state.chapterActive[ch.start] = (state.chapterActive[ch.start] ?? 0) + seconds
    store.save(bookId, 'state', state)
  }

  // 读到一章最后一页（EPUB：这一段的结尾在屏幕上了）并停留了 90 秒：不必等翻到下一章
  if (ch && section + (inTo ?? 1) >= endOf(ch) - EPS) {
    r.endDwell += seconds
    if (r.endDwell >= 90) maybeComplete(bookId, meta, ch, { fromDwell: true })
  }

  if (s.stuck && r.sectionActive >= s.stuckMinutes * MIN) {
    once(`${rk(bookId)}:stuck:${round4(section + (inFrom ?? 0))}`, () => emit('stuck', bookId, {
      section,
      content: isComic(meta) ? `[主动陪读·停留较久] 用户在《${meta.title}》第 ${section+1} 页可能只是在欣赏画面。用 locate_comic 查看 section=${section}，有值得聊的细节才用 say 轻轻搭一句，不剧透。看不到图就跳过。${QUIET}`
        : [`[主动陪读·停留较久] 用户在《${meta.title}》第 ${section} ${unit}${screenChars(bookId, state.progress)}已经停留了约 ${Math.round(r.sectionActive / MIN)} 分钟（期间一直在操作）。可能卡住了，也可能在认真做练习。`,
        isFiction(bookId) ? fictionStuckLine : '先 read_book_section 看这一页（有图就看图），然后用 say 轻轻问一句要不要帮忙，可以点出这页最可能卡人的地方。不要直接长篇讲解。', QUIET].join('\n'),
    }))
  }

  if (s.breakReminder && !r.session.breakDone && r.session.active >= s.breakMinutes * MIN) {
    r.session.breakDone = true
    emit('break', bookId, {
      section,
      content: `[主动陪读·休息提醒] 用户已经连续读了约 ${Math.round(r.session.active / MIN)} 分钟。用 say 提醒休息一下，可以顺带${isFiction(bookId) ? `聊一句刚读到的情节。${NO_SPOILER}` : '一句这段读到的要点。'}${QUIET}`,
    })
  }
}

/** EPUB：屏幕上是这一节的第几到第几字（「的第 a–b 字（…）」），没有就空着。 */
function screenChars(bookId, p) {
  const text = p?.inTo != null && sectionOf(bookId, p.section)?.text
  if (!text) return ''
  const a = offsetAt(text, p.inFrom ?? 0), b = offsetAt(text, p.inTo)
  return `的第 ${a}–${b} 字（read_book_section 传 from: ${p.section}, start_char: ${a}, end_char: ${b} 只读这一屏）`
}

function endSession(bookId, r, { summarize = true } = {}) {
  const sess = r.session
  r.session = null
  const state = store.getState(bookId)
  if (state.session) { delete state.session; store.save(bookId, 'state', state) }
  const s = getSettings().proactive
  // 只要书还在就先攒进队列：升级后重新解析期间 meta 是空的，这时丢掉就再也不会整理这段（1.3.1）
  if (!sess || !s.sessionMemory || !getBook(bookId)) return
  // 先攒进待整理队列：太短的几段攒够了再整理；Claude 不在线时等它上线再补
  const p = ledger()
  const q = (p.pendingSummary ??= {})[bookId] ??= { active: 0, from: sess.from, to: sess.to, pieces: 0, since: new Date(sess.start ?? Date.now()).toISOString() }
  q.active += sess.active
  q.from = Math.min(q.from, sess.from)
  q.to = Math.max(q.to, sess.to)
  q.pieces++
  q.endedAt = new Date(sess.lastBeat ?? r.lastBeat ?? Date.now()).toISOString()
  commit(p)
  if (summarize) maybeSummarize(bookId)
}

/** session_end 里「第几遍」的说法（和 mcp.js 的 get_reading_progress 一致）。 */
function readingNote(bookId) {
  const st = store.getState(bookId)
  const n = store.readingNo(st)
  if (n > 1) { const prev = store.pastReadings(st).at(-1); return `这是用户第 ${n} 遍读这本书（上一遍${prev?.finishedAt ? `读完于 ${prev.finishedAt.slice(0, 10)}` : '没读完'}），摘要里可以写写这一遍和上一遍的不同。` }
  return st.finished ? '这本书用户之前已经读完了，这段只是重翻（不是正式的第 2 遍）。' : ''
}

/** 读完时：这本书在哪些书单里、下一本是什么 */
function nextInLists(bookId) {
  const lists = listsWithBook(bookId)
  if (!lists.length) return ''
  return `这本书在用户的书单里：${lists.map(l => `「${l.name}」${placeLabel(l)}${l.item?.part ? `（书单里只列了其中的「${l.item.title}」）` : ''}，${nextLabel(l)}`).join('；')}。祝贺时顺带提一句接下来读什么（有下一本就把这本书和下一本联系起来说一句；书单读完了就祝贺读完书单；没有下一本但书单没读完，不要说书单读完了）。`
}

/** 攒够时长（或攒了两天以上、至少 5 分钟）且 Claude 在线时，派一次「整理学习摘要」。 */
function maybeSummarize(bookId, { force = false, justFinished = false } = {}) {
  const p = ledger()
  const q = p.pendingSummary?.[bookId]
  const meta = getBook(bookId)?.meta
  if (!q || !meta) return false
  const s = getSettings().proactive
  const old = Date.now() - Date.parse(q.since) > 48 * 3600000
  if (!force && q.active < s.sessionMinMinutes * MIN && !(old && q.active >= 5 * MIN)) return false
  const unit = meta.format === 'pdf' || isComic(meta) ? '页' : '节'
  const summary = store.load(bookId, 'summary', null)
  const late = Date.now() - Date.parse(q.endedAt) > 30 * 60000
  const fic = isFiction(bookId)
  const number = n => isComic(meta) && Number.isInteger(n) ? n + 1 : n
  const ok = emit('session_end', bookId, {
    section: q.to,
    ttl: SUMMARY_TTL_MS,
    content: [
      `[主动陪读·一段阅读结束] 用户${q.pieces > 1 ? `最近 ${q.pieces} 次` : '刚才'}一共读了约 ${Math.max(1, Math.round(q.active / MIN))} 分钟，《${meta.title}》第 ${number(q.from)}–${number(q.to)} ${unit}${late ? `（读完于 ${new Date(q.endedAt).toLocaleString('zh-CN')}，当时你不在线，现在补做）` : ''}${justFinished ? '。用户刚刚读完了整本书！' : `，已经离开。${readingNote(bookId)}`}`,
      summary ? `上一版${fic ? '陪读' : '学习'}摘要（读到第 ${number(summary.upto) ?? '?'} ${unit}时写的）：\n${summary.content}` : `这本书还没有${fic ? '陪读' : '学习'}摘要。`,
      ...(fic ? fictionSessionLines({ justFinished }) : [
      '请静默整理：用 save_book_summary 在上一版的基础上更新，不要只写这一段：保留仍然成立的旧内容（尤其是用户的兴趣、困惑和还没聊完的话头），把这段读到的、聊到的并进去，已经解决的疑问挪到「已掌握」。可以先 list_annotations（author: me）和伴读对话看看这段用户写了什么、问了什么。',
      '如果这段时间里有值得长期记住的事（用户的困惑、兴趣、学习习惯、对某个概念的理解程度），用 save_memory 记一条。']),
      justFinished ? `${fic ? '读完了，可以聊全书了。' : '这一版写成「读完时」的样子：全书学到了什么、还留着哪些疑问、接下来可以读什么。'}然后可以用 say 简短地祝贺一句，提一个回味全书的问题。${nextInLists(bookId)}终端里只回一句话。`
        : '不要用 say（用户已经离开），终端里也只回一句话。'].join('\n'),
  })
  if (ok) {
    const p2 = ledger()
    delete p2.pendingSummary[bookId]
    commit(p2)
  }
  return ok
}

function flushPendingSummaries() {
  for (const bookId of Object.keys(ledger().pendingSummary ?? {})) maybeSummarize(bookId)
}

/** 服务启动时：把上次没结束的阅读段落接回来（已经停了很久的直接结束，进待整理队列）。 */
export function restoreSessions(ids) {
  const now = Date.now()
  for (const id of ids) {
    const st = store.getState(id)
    if (!st.session) continue
    if (now - st.session.lastBeat > IDLE_MS) endSession(id, { session: st.session })
    else { const r = runtime(id); r.session = { ...st.session }; r.lastBeat = st.session.lastBeat }
  }
}

/** 第一次读到正文结尾：补上最后一章的「读完」，并请 Claude 写一版读完时的学习摘要。 */
export function onFinished(bookId) {
  const meta = getBook(bookId)?.meta
  if (!meta) return
  const r = runtime(bookId)
  const state = store.getState(bookId)
  const ch = unitAt(bookId, meta, Math.max(state.furthest, reachOf(state) - 0.01))
  if (ch) maybeComplete(bookId, meta, ch)
  if (!getSettings().proactive.sessionMemory) return
  if (r.session) { r.session.to = Math.max(r.session.to, state.furthest); endSession(bookId, r, { summarize: false }) }
  const p = ledger()
  p.pendingSummary ??= {}
  p.pendingSummary[bookId] ??= { active: 0, from: state.furthest, to: state.furthest, pieces: 0, since: store.now(), endedAt: store.now() }
  commit(p)
  maybeSummarize(bookId, { force: true, justFinished: true })
}

// 定时检查：一段阅读结束（10 分钟没有心跳）；每半小时补做一次攒下的摘要
setInterval(() => {
  const now = Date.now()
  for (const [bookId, r] of rt) if (r.session && now - r.lastBeat > IDLE_MS) endSession(bookId, r)
}, 60000).unref()
setInterval(() => { if (channelOnline()) flushPendingSummaries() }, 30 * 60000).unref()

// ---------- 陪读记录：每一段的状态、补发、跨书汇总 ----------

const doneStarts = (p, bookId, kind) => {
  const out = new Map()
  const prefix = `${bookId}:${kind}:`
  for (const [k, at] of Object.entries(p.done)) if (k.startsWith(prefix)) out.set(Number(k.slice(prefix.length)), at)
  return out
}

/**
 * 这本书每个单元（按当前的章节 / 分段划分）的陪读状态：
 * done 已评（count 条）· unread 还没读完 · read 读过、没什么可说的 · missed 没派出去（reason）· queued 等 Claude 上线补发。
 * 除了 0.6.6 起实时记下的 ledger.missed，还从旧记录推断（inferred）：
 * - 有 chapterdone 无 complete：读完了但段评没送到（读完整本书之后的重翻不算）；
 * - 读过了但没有 chapterdone、认真读的时间很少：读得快被跳过。
 * 划分会随设置和重建目录变化，推断只在拿得准时做：旧记录的起点大半对不上当前划分就整本不推断；
 * 只看第一段有记录的单元之后（跳过版权页、前言）；读完的书只看到最后一段有记录的单元为止；
 * Claude 已经在这一段留过随读批注的不算（多半是换划分前按整章评过）。
 */
export function companionStatus(bookId) {
  const book = getBook(bookId)
  const meta = book?.meta
  if (!meta) return null
  const s = getSettings().proactive
  const p = ledger()
  const state = store.getState(bookId)
  const furthest = state.furthest ?? -1
  const reach = reachOf(state) ?? -1
  const units = unitsOf(bookId, meta)
  const anns = thisReading(bookId, store.listAnnotations(bookId)).filter(a => a.author === 'claude' && a.proactive)
  const key0 = rk(bookId)
  const complete = doneStarts(p, key0, 'complete')
  const entry = doneStarts(p, key0, 'entry')
  const chapterdone = doneStarts(p, key0, 'chapterdone')
  const unitStarts = new Set(units.map(u => u.start))
  const keyed = [...new Set([...complete.keys(), ...chapterdone.keys()])]
  const matching = keyed.filter(k => unitStarts.has(k)).sort((a, b) => a - b)
  const infer = !isComic(meta) && s.chapterAnnotations && timingOf(bookId) === 'after' && matching.length >= 2 && matching.length >= keyed.length * 0.6
  const fin = state.finished ? Date.parse(state.finished.at) : null
  const lo = matching[0], hi = fin ? matching.at(-1) : furthest
  // 「读得快」还要看当时的划分是不是现在这样：认真阅读秒数按单元起点记，范围内大半单元都有记录才算对得上
  const span = units.filter(u => u.start >= lo && u.end <= hi)
  const ca = state.chapterActive ?? {}
  const sameSplit = span.length > 0 && span.filter(u => ca[u.start] != null).length >= span.length * 0.8
  const out = units.map(u => {
    const key = `${key0}:${u.start}`
    const count = anns.filter(a => inUnit(bookId, u, a)).length
    const base = { start: u.start, end: u.end, title: u.title, count }
    if (complete.has(u.start) || entry.has(u.start)) return { ...base, state: 'done' }
    if (p.resend?.[key]) return { ...base, state: 'queued' }
    if (reach < endOf(u) - EPS || (isComic(meta) && !comicGroupRead(bookId, u))) return { ...base, state: count ? 'done' : 'unread' }
    if (isTinyUnit(bookId, meta, u)) return { ...base, state: count ? 'done' : 'read' }
    if (p.dismissed?.[key]) return { ...base, state: 'read' }
    const m = p.missed?.[key]
    if (m) return { ...base, state: 'missed', reason: m.reason, at: m.at, active: m.active, need: m.need }
    if (infer && !isPartial(u)) {   // 旧记录是按整节记的，切开的段推断不了
      const cd = chapterdone.get(u.start)
      if (cd && !count && !(fin && Date.parse(cd) > fin + 60000)) return { ...base, state: 'missed', reason: 'unsent', at: cd, inferred: true }
      const active = state.chapterActive?.[u.start] ?? 0
      // 门槛取「按篇幅」和「固定时长」里较大的一个：0.6.5 以前是固定 3 分钟
      const need = Math.max(minActiveSeconds(bookId, meta, u), s.chapterMinMinutes * MIN)
      if (!cd && !count && sameSplit && u.start > lo && u.end <= hi && active < need) return { ...base, state: 'missed', reason: 'quick', active, need, inferred: true }
    }
    return { ...base, state: count ? 'done' : 'read' }
  })
  return { units: out, online: channelOnline(), enabled: s.chapterAnnotations && timingOf(bookId) === 'after' && (!isComic(meta) || s.comicPages > 0) }
}

/** 补发：现在派这一段的 chapter_complete。不管读得快不快，但仍受每日次数约束；Claude 不在线就记下，上线后自动补。 */
export function resendUnit(bookId, start) {
  const meta = getBook(bookId)?.meta
  if (!meta) return { ok: false, error: '书不存在' }
  const ch = unitsOf(bookId, meta).find(u => u.start === start)
  if (!ch) return { ok: false, error: '这一段已经不在目录里了（目录或分段方式变过）' }
  if (isComic(meta) && (!getSettings().proactive.chapterAnnotations || !comicGroupRead(bookId, ch))) return { ok: false, error: '请开启随读段评并读完这组漫画' }
  if ((reachOf(store.getState(bookId)) ?? -1) < endOf(ch) - EPS) return { ok: false, error: '这一段还没读完' }
  if (isTinyUnit(bookId, meta, ch)) return { ok: false, error: '这一段几乎没字，不派段评' }
  const s = getSettings().proactive
  const p = ledger()
  const key = `${rk(bookId)}:${start}`
  if (!channelOnline()) {
    ;(p.resend ??= {})[key] = { bookId, start, at: store.now() }
    commit(p)
    store.events.emit('change', { type: 'companion', bookId })
    return { ok: false, queued: true, reason: 'offline' }
  }
  if (p.events >= s.dailyEventMax || p.annotations >= s.dailyMax) {
    if (p.resend) delete p.resend[key]
    noteMissed(bookId, ch, 'quota')
    return { ok: false, reason: 'quota' }
  }
  if (!emit('chapter_complete', bookId, part => chapterTask('chapter_complete', bookId, meta, ch, '，这一段之前没派出去，用户刚点了补发', part), chapterKey(bookId, meta, ch))) return { ok: false, reason: channelOnline() ? 'quota' : 'offline' }
  const p2 = ledger()
  p2.done[`${rk(bookId)}:complete:${start}`] = store.now()
  if (p2.resend) delete p2.resend[key]
  if (p2.dismissed) delete p2.dismissed[key]
  if (p2.missed) delete p2.missed[key]
  commit(p2)
  store.events.emit('change', { type: 'companion', bookId })
  return { ok: true }
}

/** 不用补了：从问题列表里拿掉（也取消排队的补发）。 */
export function dismissUnit(bookId, start) {
  const p = ledger()
  const key = `${rk(bookId)}:${start}`
  ;(p.dismissed ??= {})[key] = store.now()
  if (p.resend) delete p.resend[key]
  if (p.missed) delete p.missed[key]
  commit(p)
  store.events.emit('change', { type: 'companion', bookId })
  return { ok: true }
}

function flushResends() {
  for (const r of Object.values(ledger().resend ?? {})) {
    if (!channelOnline()) return
    // 书还在解析（比如升级后重新读目录）：先留着，下次再补
    if (getBook(r.bookId) && !getBook(r.bookId).meta) continue
    const res = resendUnit(r.bookId, r.start)
    // 补不了（目录变了）就不再排队
    if (!res.ok && !res.queued) {
      const p = ledger()
      delete p.resend?.[`${rk(r.bookId)}:${r.start}`]
      commit(p)
    }
  }
}

/** 足迹页：所有书里没派出去的段评、排队补发的、攒着的学习摘要。 */
export function companionIssues(bookIds) {
  const p = ledger()
  const s = getSettings().proactive
  const missed = [], queued = []
  for (const id of bookIds) {
    // 只看有过陪读记录的书，免得为了推断把每本书都过一遍
    const has = k => k.startsWith(`${rk(id)}:`)
    if (!Object.keys(p.done).some(has) && !Object.keys(p.missed ?? {}).some(has) && !Object.keys(p.resend ?? {}).some(has)) continue
    const st = companionStatus(id)
    if (!st) continue
    for (const u of st.units) {
      if (u.state === 'missed') missed.push({ bookId: id, ...u })
      else if (u.state === 'queued') queued.push({ bookId: id, ...u })
    }
  }
  const summaries = Object.entries(p.pendingSummary ?? {}).filter(([id]) => getBook(id)?.meta).map(([bookId, q]) => {
    const old = Date.now() - Date.parse(q.since) > 48 * 3600000
    const due = q.active >= s.sessionMinMinutes * MIN || (old && q.active >= 5 * MIN)
    return {
      bookId, from: q.from, to: q.to, minutes: Math.round(q.active / MIN), pieces: q.pieces, endedAt: q.endedAt, needMinutes: s.sessionMinMinutes,
      // 该整理了却还没派出去：Claude 不在线 / 今天次数用完；否则是在攒时长，够了才整理
      waiting: !due ? 'gathering' : !channelOnline() ? 'offline' : p.events >= s.dailyEventMax ? 'quota' : 'soon',
    }
  })
  missed.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
  return { missed, queued, summaries, online: channelOnline() }
}
