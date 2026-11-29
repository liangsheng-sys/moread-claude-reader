// 每本书的纪念页数据，和合上书时的本地小结。全部来自本地记录，不调用 Claude。
// 口径同 stats.js：读书日＝当天这本书读满 60 秒；一轮交流用 buildRounds。
import { getBook, listBooks, summary as bookSummary } from './library.js'
import { getBookSummary } from './memory.js'
import { buildRounds, DAYPARTS } from './stats.js'
import { isFiction } from './shelf.js'
import { listCharacters } from './fiction.js'
import { listVocab } from './vocab.js'
import * as store from './store.js'

const MIN_DAY = 60
const dayOf = t => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d) }
const diffDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86400000)

const roundsOf = id => buildRounds(store.listExchanges().filter(e => e.bookId === id))

export function keepsake(id) {
  const book = getBook(id)
  if (!book) return null
  const info = bookSummary(book)
  const st = store.getState(id)
  const today = store.today()
  const finDay = st.finished ? dayOf(st.finished.at) : null

  const allDays = Object.entries(st.readingLog ?? {}).filter(([, s]) => s > 0).sort((a, b) => a[0].localeCompare(b[0]))
  const firstDay = (allDays.find(([, s]) => s >= MIN_DAY) ?? allDays[0])?.[0] ?? null
  // 读完了就算到读完那天（读完后的重翻不并进「花了多久读完」）；手动标记的读完日早于开读日时不裁剪
  const clip = firstDay && finDay && finDay >= firstDay ? finDay : null
  const days = allDays.filter(([d]) => !clip || d <= clip)
  const readDays = days.filter(([, s]) => s >= MIN_DAY)
  const endDay = clip ?? today
  const total = days.reduce((n, [, s]) => n + s, 0)
  const longest = readDays.reduce((m, [d, s]) => s > (m?.seconds ?? 0) ? { day: d, seconds: Math.round(s) } : m, null)
  const time = firstDay ? {
    firstDay, endDay, finished: !!clip,
    spanDays: diffDays(firstDay, endDay) + 1,
    readDays: readDays.length,
    seconds: Math.round(total),
    avgSeconds: readDays.length ? Math.round(readDays.reduce((n, [, s]) => n + s, 0) / readDays.length) : 0,
    longest,
  } : null

  // 柱图：跨度 ≤ 60 天按日，更长按 7 天合并
  let chart = null
  if (time) {
    const map = new Map(days)
    const weekly = time.spanDays > 60
    const bars = []
    for (let i = 0; i < time.spanDays; i += weekly ? 7 : 1) {
      let secs = 0, n = 0
      const from = addDays(firstDay, i), to = weekly ? addDays(firstDay, Math.min(i + 6, time.spanDays - 1)) : from
      for (let j = 0; j < (weekly ? 7 : 1) && i + j < time.spanDays; j++) { const s = map.get(addDays(firstDay, i + j)) ?? 0; secs += s; if (s >= MIN_DAY) n++ }
      bars.push({ from, to, seconds: Math.round(secs), days: n })
    }
    chart = { unit: weekly ? 'week' : 'day', bars }
  }

  // 常在什么时段读
  const parts = DAYPARTS.map(([a, b, name]) => ({ name, range: [a, b], seconds: 0 }))
  for (const [d, hs] of Object.entries(st.readingHours ?? {})) {
    if (clip && d > clip) continue
    for (const [h, s] of Object.entries(hs)) parts[DAYPARTS.findIndex(([a, b]) => h >= a && h <= b)].seconds += s
  }
  const partTotal = parts.reduce((n, p) => n + p.seconds, 0)
  const dayparts = partTotal >= 600 ? parts.map(p => ({ ...p, seconds: Math.round(p.seconds) })) : null

  const anns = store.listAnnotations(id)
  const mine = anns.filter(a => a.author === 'me')
  const msgs = store.listMessages(id)
  const fav = [
    ...anns.filter(a => a.favoritedAt).map(a => ({ type: 'annotation', id: a.id, by: a.author, quote: a.quote ?? '', text: a.note ?? '', section: a.section, quoteForJump: a.quote ?? '', favoritedAt: a.favoritedAt })),
    ...msgs.filter(m => m.favoritedAt).map(m => ({ type: 'message', id: m.id, by: m.role === 'claude' ? 'claude' : 'me', quote: m.quote ?? '', text: m.text ?? '', section: m.section ?? null, quoteForJump: m.quote ?? '', favoritedAt: m.favoritedAt, images: m.images ?? [] })),
  ].sort((a, b) => b.favoritedAt.localeCompare(a.favoritedAt))

  const lang = (() => { try { return listVocab({ bookId: id }).length } catch { return 0 } })()
  const people = (() => { try { return isFiction(id) ? listCharacters(id).length : 0 } catch { return 0 } })()
  const summ = getBookSummary(id)

  return {
    book: { id, title: info.title, author: info.author, format: info.format, status: info.readStatus, percent: Math.round((info.progress?.fraction ?? 0) * 100), finished: info.finished, kind: info.kind, sectionUnit: book.meta?.format === 'pdf' ? '页' : '节' },
    today, time, chart, dayparts,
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
  const run = st?.lastRun
  if (!run || !(run.active >= MIN_DAY)) return null
  const info = bookSummary(book)
  const from = run.start, to = run.lastBeat + store.RUN_GAP_MS
  const inWin = iso => { const t = Date.parse(iso); return t >= from - 1000 && t <= to }
  const today = store.today()
  const by = dayTotals()
  let streak = 0
  for (let d = by[today] >= MIN_DAY ? today : addDays(today, -1); by[d] >= MIN_DAY; d = addDays(d, -1)) streak++
  const unit = book.meta?.format === 'pdf' ? '页' : '节'
  return {
    key: `${id}:${run.start}`,
    bookId: id, title: info.title, unit,
    start: new Date(run.start).toISOString(), end: new Date(run.lastBeat).toISOString(),
    day: dayOf(run.lastBeat), isToday: dayOf(run.lastBeat) === today,
    minutes: Math.max(1, Math.round(run.active / 60)),
    from: run.from, to: run.to,
    highlights: store.listAnnotations(id).filter(a => a.author === 'me' && inWin(a.createdAt)).length,
    rounds: roundsOf(id).filter(r => inWin(r.at)).length,
    finishedNow: !!st.finished && Date.parse(st.finished.at) >= from - 120000 && Date.parse(st.finished.at) <= to,
    todayMinutes: Math.round((by[today] ?? 0) / 60),
    streak: streak >= 2 ? streak : 0,   // 只有连续 2 天以上才提；断了不提
  }
}

/** 最近一段阅读（所有书里 lastBeat 最新的那本）。 */
export function latestSessionSummary() {
  let best = null
  for (const b of listBooks()) {
    const run = store.getState(b.id).lastRun
    if (run && run.active >= MIN_DAY && (!best || run.lastBeat > best.beat)) best = { id: b.id, beat: run.lastBeat }
  }
  return best ? sessionSummary(best.id) : null
}
