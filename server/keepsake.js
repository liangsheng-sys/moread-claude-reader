// 每本书的纪念页数据，和合上书时的本地小结。全部来自本地记录，不调用 Claude。
// 口径同 stats.js：读书日＝当天这本书读满 60 秒；一轮交流用 buildRounds。
import { getBook, listBooks, summary as bookSummary } from './library.js'
import { getBookSummary } from './memory.js'
import { buildRounds, DAYPARTS, daypartLabel } from './stats.js'
import { isFiction, partsDoneSince } from './shelf.js'
import { listCharacters } from './fiction.js'
import { listVocab } from './vocab.js'
import * as store from './store.js'
import { duoOn, speakerOf } from './speakers.js'

const MIN_DAY = 60
const dayOf = t => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d) }
const diffDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86400000)

const roundsOf = id => buildRounds(store.listExchanges().filter(e => e.bookId === id))

// ---------- 每一遍的时间窗口 ----------
// 第 k 遍从它的 startedAt（第 1 遍没有）读到下一遍开始；这一遍读完了就算到读完那一刻（读完后的重翻不并进「花了多久读完」）。
// 阅读时长只按小时记（readingHours），所以有多遍时窗口两头按小时切：开始那一小时算新的一遍；
// 读完和开启下一遍在同一小时，那一小时算读完的那一遍。
// 只有一遍（没开启过重读）时完全照 0.13 的口径：按天裁剪到读完那天，开读日取第一个读满 60 秒的日子。
function readingWindows(st) {
  const past = store.pastReadings(st)
  const list = past.map(r => ({ n: r.n, startedAt: r.startedAt, endedAt: r.endedAt, finishedAt: r.finishedAt, current: false }))
  list.push({ n: store.readingNo(st), startedAt: store.readingStartedAt(st), endedAt: null, finishedAt: st.finished ? st.finished.at : null, current: true })
  if (list.length === 1) {
    const all = Object.entries(st.readingLog ?? {}).filter(([, s]) => s > 0).sort((a, b) => a[0].localeCompare(b[0]))
    const firstDay = (all.find(([, s]) => s >= MIN_DAY) ?? all[0])?.[0] ?? null
    const fin = list[0].finishedAt ? dayOf(list[0].finishedAt) : null
    // 读完了就算到读完那天（读完后的重翻不并进「花了多久读完」）；手动标记的读完日早于开读日时不裁剪
    list[0].dayMode = true
    list[0].dayClip = firstDay && fin && fin >= firstDay ? fin : null
    return list
  }
  // 第 1 遍手动标记的读完日早于开读日：不裁剪（0.12 的口径）
  const firstLogged = Object.keys(st.readingLog ?? {}).sort()[0]
  const w1 = list[0]
  if (w1.finishedAt && firstLogged && dayOf(w1.finishedAt) < firstLogged) w1.noClip = true
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1]
    if (prev.finishedAt && !prev.noClip && cmp(hourKey(prev.finishedAt), hourKey(list[i].startedAt)) === 0) { prev.endInclusive = true; list[i].startExclusive = true }
  }
  return list
}
const hourKey = iso => { const d = new Date(iso); return [dayOf(d), d.getHours()] }
const cmp = ([d1, h1], [d2, h2]) => d1 < d2 ? -1 : d1 > d2 ? 1 : h1 - h2
/** 第 d 天第 h 点这一小时算不算进窗口 w。 */
function hourIn(w, d, h) {
  if (w.dayMode) return !w.dayClip || d <= w.dayClip
  const k = [d, h]
  if (w.startedAt && cmp(k, hourKey(w.startedAt)) < (w.startExclusive ? 1 : 0)) return false
  if (w.finishedAt && !w.noClip && cmp(k, hourKey(w.finishedAt)) > 0) return false
  if (w.endedAt && cmp(k, hourKey(w.endedAt)) >= (w.endInclusive ? 1 : 0)) return false
  return true
}
function daysIn(st, w) {
  const out = []
  for (const [d, total] of Object.entries(st.readingLog ?? {}).sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!(total > 0)) continue
    const hs = st.readingHours?.[d]
    let secs
    // 整天都在这一遍里（或只有一遍）就用按天的总数：早期的记录按小时的细分不全
    if (w.dayMode || (hourIn(w, d, 0) && hourIn(w, d, 23))) secs = hourIn(w, d, 12) ? total : 0
    else if (hs) { secs = 0; for (const [h, s] of Object.entries(hs)) if (hourIn(w, d, Number(h))) secs += s }
    else secs = hourIn(w, d, 12) ? total : 0
    if (secs > 0) out.push([d, secs])
  }
  return out
}
function timeOf(days, w, today) {
  const readDays = days.filter(([, s]) => s >= MIN_DAY)
  if (!days.length && !(w.current && w.startedAt)) return null
  const firstDay = (readDays[0] ?? days[0])?.[0] ?? dayOf(w.startedAt)
  const fin = w.dayMode ? w.dayClip : w.finishedAt && !w.noClip ? dayOf(w.finishedAt) : null
  const endDay = fin && fin >= firstDay ? fin : w.endedAt ? dayOf(w.endedAt) : today
  const total = days.reduce((n, [, s]) => n + s, 0)
  const longest = readDays.reduce((m, [d, s]) => s > (m?.seconds ?? 0) ? { day: d, seconds: Math.round(s) } : m, null)
  return {
    firstDay, endDay, finished: !!(fin && fin >= firstDay),
    spanDays: Math.max(1, diffDays(firstDay, endDay) + 1),
    readDays: readDays.length,
    seconds: Math.round(total),
    avgSeconds: readDays.length ? Math.round(readDays.reduce((n, [, s]) => n + s, 0) / readDays.length) : 0,
    longest,
  }
}

// ---------- 每一段阅读（0.14 起有 state.runs；以前只有按小时的时长） ----------
const ROUGH_MIN = 120   // 没有分段记录的时长不到 2 分钟就不列
/** 跨过午夜的一段按天拆开：读了多久、开着没读多久按两边各小时的阅读秒数分（没有按小时的记录就按钟点长短分）。 */
function splitByDay(st, r) {
  const pieces = []
  for (let a = r.start; a <= r.lastBeat;) {
    const d = new Date(a); d.setHours(24, 0, 0, 0)
    const b = Math.min(r.lastBeat, d.getTime() - 1)
    pieces.push({ start: a, end: b })
    a = d.getTime()
  }
  if (pieces.length === 1) return [{ ...pieces[0], active: r.active, idle: r.idle ?? 0, last: true }]
  const weight = pc => {
    const day = dayOf(pc.start), h0 = new Date(pc.start).getHours(), h1 = new Date(pc.end).getHours()
    let s = 0
    for (const [h, v] of Object.entries(st.readingHours?.[day] ?? {})) if (h >= h0 && h <= h1) s += v
    return s
  }
  let ws = pieces.map(weight)
  if (!ws.some(w => w > 0)) ws = pieces.map(pc => pc.end - pc.start + 1)
  const sum = ws.reduce((x, y) => x + y, 0)
  return pieces.map((pc, i) => ({ ...pc, active: r.active * ws[i] / sum, idle: (r.idle ?? 0) * ws[i] / sum, last: i === pieces.length - 1, fromPrevDay: i > 0, toNextDay: i < pieces.length - 1 }))
}
/** 按天分组（新的在前）：每段的起止、读了多久、开着没读多久、页码、划线、聊了几轮；同一天两段之间「离开」多久。 */
function runList(id, st) {
  const runs = store.runsOf(st).slice().sort((a, b) => a.start - b.start)
  const mine = store.listAnnotations(id).filter(a => a.author === 'me')
  const rounds = roundsOf(id)
  const inWin = (r, iso) => { const t = Date.parse(iso); return t >= r.start - 1000 && t <= r.lastBeat + 120000 }
  const byDay = new Map()
  const dayEntry = d => byDay.get(d) ?? byDay.set(d, { day: d, items: [], runSeconds: 0 }).get(d)
  for (const r of runs) for (const pc of splitByDay(st, r)) {
    const e = dayEntry(dayOf(pc.start))
    e.items.push({
      type: 'run', start: new Date(pc.start).toISOString(), end: new Date(pc.end).toISOString(),
      active: Math.round(pc.active), idle: Math.round(pc.idle), from: r.from, to: r.to,
      highlights: mine.filter(a => inWin({ start: pc.start, lastBeat: pc.last ? r.lastBeat : pc.end - 120000 }, a.createdAt)).length,
      rounds: rounds.filter(x => inWin({ start: pc.start, lastBeat: pc.last ? r.lastBeat : pc.end - 120000 }, x.at)).length,
      reading: store.readingAt(st, r.start),
      live: pc.last && st.lastRun?.start === r.start && Date.now() - r.lastBeat <= store.RUN_GAP_MS,
      ...(pc.fromPrevDay && { fromPrevDay: true }), ...(pc.toNextDay && { toNextDay: true }),
    })
    e.runSeconds += pc.active
  }
  // 没有分段记录的日子（0.14 之前）：只给按小时的粗略一行，不编起止时间。
  // 有分段记录以后的日子不列（段的时长按小时比例拆到两天，会有零头，不能当成「没记下的时长」）
  const segDay = st.runsSince ? dayOf(st.runsSince) : null
  for (const [d, total] of Object.entries(st.readingLog ?? {})) {
    if (segDay && d > segDay) continue
    const e = byDay.get(d)
    const rest = total - (e?.runSeconds ?? 0)
    if (rest < ROUGH_MIN) continue
    const hours = []
    if (!e) for (const [h, s] of Object.entries(st.readingHours?.[d] ?? {}).map(([h, s]) => [Number(h), s]).sort((a, b) => a[0] - b[0])) {
      if (s < 60) continue
      const last = hours.at(-1)
      if (last && last[1] === h - 1) { last[1] = h; last[2] += s } else hours.push([h, h, s])
    }
    dayEntry(d).items.push({ type: 'rough', seconds: Math.round(rest), hours: hours.map(([a, b, s]) => ({ from: a, to: b, seconds: Math.round(s) })), partial: !!e, reading: store.readingAt(st, `${d}T12:00:00`) })
  }
  const days = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day))
  for (const d of days) {
    const runsOfDay = d.items.filter(x => x.type === 'run')
    const rough = d.items.filter(x => x.type === 'rough')
    const items = []
    runsOfDay.forEach((r, i) => {
      if (i) items.push({ type: 'gap', seconds: Math.round((Date.parse(r.start) - Date.parse(runsOfDay[i - 1].end)) / 1000) })
      items.push(r)
    })
    // 有分段的那天另有一截没分段的（0.14 装上的那天）：放在最后，只说时长
    d.items = rough.length && rough[0].partial ? [...items, ...rough] : [...rough, ...items]
    d.reading = d.items.find(x => x.reading)?.reading ?? 1
    d.seconds = Math.round(st.readingLog?.[d.day] ?? 0)
    d.idle = Math.round(st.idleLog?.[d.day] ?? 0)
    delete d.runSeconds
  }
  return days
}


export function keepsake(id) {
  const book = getBook(id)
  if (!book) return null
  const info = bookSummary(book)
  const st = store.getState(id)
  const today = store.today()
  const readings = readingWindows(st)
  const perReading = readings.map(w => ({ w, days: daysIn(st, w) }))
  const cur = perReading.at(-1)
  const time = timeOf(cur.days, cur.w, today)
  const readingsOut = readings.length > 1 ? perReading.map(({ w, days }) => ({ n: w.n, startedAt: w.startedAt, finishedAt: w.finishedAt, current: w.current, time: timeOf(days, w, today) })) : null

  // 柱图：跨度 ≤ 60 天按日，更长按 7 天合并。多遍时把每一遍的日子都画上（读完之后、下一遍之前的重翻不算）
  let chart = null
  const allDays = new Map()
  for (const { days } of perReading) for (const [d, s] of days) allDays.set(d, (allDays.get(d) ?? 0) + s)
  const firstAll = perReading.map(x => timeOf(x.days, x.w, today)?.firstDay).find(Boolean)
  if (firstAll && time) {
    const spanDays = diffDays(firstAll, time.endDay) + 1
    const weekly = spanDays > 60
    const bars = []
    for (let i = 0; i < spanDays; i += weekly ? 7 : 1) {
      let secs = 0, n = 0
      const from = addDays(firstAll, i), to = weekly ? addDays(firstAll, Math.min(i + 6, spanDays - 1)) : from
      for (let j = 0; j < (weekly ? 7 : 1) && i + j < spanDays; j++) { const s = allDays.get(addDays(firstAll, i + j)) ?? 0; secs += s; if (s >= MIN_DAY) n++ }
      bars.push({ from, to, seconds: Math.round(secs), days: n })
    }
    chart = { unit: weekly ? 'week' : 'day', bars }
  }

  // 常在什么时段读
  const parts = DAYPARTS.map(([a, b, name]) => ({ name: daypartLabel(name), range: [a, b], seconds: 0 }))
  for (const { w } of perReading) for (const [d, hs] of Object.entries(st.readingHours ?? {})) {
    for (const [h, s] of Object.entries(hs)) if (hourIn(w, d, Number(h))) parts[DAYPARTS.findIndex(([a, b]) => h >= a && h <= b)].seconds += s
  }
  const partTotal = parts.reduce((n, p) => n + p.seconds, 0)
  const dayparts = partTotal >= 600 ? parts.map(p => ({ ...p, seconds: Math.round(p.seconds) })) : null

  const anns = store.listAnnotations(id)
  const mine = anns.filter(a => a.author === 'me')
  const msgs = store.listMessages(id)
  // by 是「我 / AI」；双伴读开着时另给 speaker：是哪位 AI
  const whose = x => { const w = duoOn() ? speakerOf(x) : 'me'; return w === 'me' ? {} : { speaker: w } }
  const fav = [
    ...anns.filter(a => a.favoritedAt).map(a => ({ type: 'annotation', id: a.id, by: a.author, ...whose(a), quote: a.quote ?? '', text: a.note ?? '', section: a.section, quoteForJump: a.quote ?? '', favoritedAt: a.favoritedAt, images: a.replies.flatMap(r => r.images ?? []).slice(0, 4) })),
    ...msgs.filter(m => m.favoritedAt).map(m => ({ type: 'message', id: m.id, by: m.role === 'claude' ? 'claude' : 'me', ...whose(m), quote: m.quote ?? '', text: m.text ?? '', section: m.section ?? null, quoteForJump: m.quote ?? '', favoritedAt: m.favoritedAt, images: m.images ?? [] })),
  ].sort((a, b) => b.favoritedAt.localeCompare(a.favoritedAt))

  const lang = (() => { try { return listVocab({ bookId: id }).length } catch { return 0 } })()
  const people = (() => { try { return isFiction(id) ? listCharacters(id).length : 0 } catch { return 0 } })()
  const summ = getBookSummary(id)

  return {
    book: { id, title: info.title, author: info.author, format: info.format, status: info.readStatus, percent: Math.round((info.progress?.fraction ?? 0) * 100), finished: info.finished, kind: info.kind, sectionUnit: book.meta?.format === 'pdf' ? '页' : '节', ready: !!book.meta },
    today, time, chart, dayparts,
    reading: store.readingInfo(st), readings: readingsOut,
    runs: runList(id, st),
    mine: { highlights: mine.length, annotationsWithNote: mine.filter(a => (a.note ?? '').trim()).length, notes: store.listNotes(id).filter(n => n.author !== 'claude').length },
    claude: { annotations: anns.filter(a => a.author === 'claude').length, notes: store.listNotes(id).filter(n => n.author === 'claude').length, rounds: roundsOf(id).length },
    vocab: lang, characters: people,
    favorites: fav,
    summary: summ ? { content: summ.content, updatedAt: summ.updatedAt, upto: summ.upto } : null,
  }
}

// ---------- 合上书时的小结 ----------
// 「这一段」＝ state.lastRun（store.js 的 touchRun）：同一本书里相邻动作间隔不超过 10 分钟的一次连续阅读；
// 记着开始 / 最后一次心跳 / 读了多久 / 页码范围。划线和交流按这一段的时间窗口数，今天的总量和连续天数按全部书算。

function dayTotals() {
  const by = {}
  for (const b of listBooks()) for (const [d, s] of Object.entries(store.getState(b.id).readingLog ?? {})) by[d] = (by[d] ?? 0) + s
  return by
}

export function sessionSummary(id) {
  const book = getBook(id)
  const st = book && store.getState(id)
  if (!st) return null
  const today = store.today()
  // 今天读完了这本书（自动或手动标记）：这一段读得不到一分钟、甚至没有读秒，也要出小结（问下一本）
  const finAt0 = st.finished?.at ? Date.parse(st.finished.at) : null
  const finishedToday = finAt0 != null && dayOf(finAt0) === today
  // 今天读完了书单上的一个分册（合集里的一篇）：分册自己已经要求认真读够时间了，不再要求这一段满一分钟
  const partAt = finishedToday ? null : partDoneToday(id)
  const finAt = finishedToday ? finAt0 : partAt
  let run = st.lastRun
  let minutes
  if (finishedToday || partAt != null) {
    // 「今天读完」的小结：只看读完时间是不是今天，不看阅读段落在哪天；读了多久按今天这本书实际的阅读秒数（0 就不写时长）
    const s = st.progress?.section ?? st.furthest ?? 0
    const todayRun = run && dayOf(run.lastBeat) === today ? run : null
    run = { start: Math.min(todayRun?.start ?? finAt, finAt), lastBeat: Math.max(todayRun?.lastBeat ?? finAt, finAt), from: todayRun?.from ?? s, to: todayRun?.to ?? s }
    minutes = Math.round((st.readingLog?.[today] ?? 0) / 60)
  } else {
    if (!(run?.active >= MIN_DAY)) return null
    minutes = Math.max(1, Math.round(run.active / 60))
  }
  const info = bookSummary(book)
  const from = run.start, to = Math.max(run.lastBeat + store.RUN_GAP_MS, finAt ?? 0)
  const inWin = iso => { const t = Date.parse(iso); return t >= from - 1000 && t <= to }
  const by = dayTotals()
  let streak = 0
  for (let d = by[today] >= MIN_DAY ? today : addDays(today, -1); by[d] >= MIN_DAY; d = addDays(d, -1)) streak++
  const unit = book.meta?.format === 'pdf' ? '页' : '节'
  return {
    key: finishedToday ? `${id}:fin:${finAt}` : partAt != null && !(st.lastRun?.active >= MIN_DAY) ? `${id}:part:${partAt}` : `${id}:${run.start}`,
    bookId: id, title: info.title, unit,
    start: new Date(run.start).toISOString(), end: new Date(run.lastBeat).toISOString(),
    day: dayOf(run.lastBeat), isToday: dayOf(run.lastBeat) === today,
    minutes,   // 0：只有读完、今天没怎么读
    from: run.from, to: run.to,
    highlights: store.listAnnotations(id).filter(a => a.author === 'me' && inWin(a.createdAt)).length,
    rounds: roundsOf(id).filter(r => inWin(r.at)).length,
    finishedNow: finishedToday,
    todayMinutes: Math.round((by[today] ?? 0) / 60),
    streak: streak >= 2 ? streak : 0,   // 只有连续 2 天以上才提；断了不提
  }
}

/**
 * 最近一段阅读里读完书单上这本书某个分册的时间（毫秒），没有则 null。只认今天、并且落在最近一段阅读（state.lastRun）
 * 里的：读完分册甲之后又在同书别处读了一段，那一段的小结就是普通小结，不再祝贺读完甲。
 */
function partDoneToday(id) {
  const run = store.getState(id).lastRun
  const inRun = x => !run || x >= run.start - 1000   // 读完之后另起了一段（隔了 10 分钟以上）就不算
  const t = partsDoneSince(id, new Date(Date.now() - 36 * 3600000).toISOString()).map(p => Date.parse(p.at)).find(x => dayOf(x) === store.today() && inRun(x))
  return t ?? null
}

/** 最近一段阅读（所有书里 lastBeat 最新的那本）。 */
export function latestSessionSummary() {
  let best = null
  for (const b of listBooks()) {
    const st = store.getState(b.id)
    const run = st.lastRun
    const finAt = st.finished?.at ? Date.parse(st.finished.at) : null
    const partAt = partDoneToday(b.id)
    const beat = Math.max(run && run.active >= MIN_DAY ? run.lastBeat : -Infinity, finAt != null && dayOf(finAt) === store.today() ? finAt : -Infinity, partAt ?? -Infinity)
    if (beat > -Infinity && (!best || beat > best.beat)) best = { id: b.id, beat }
  }
  return best ? sessionSummary(best.id) : null
}
