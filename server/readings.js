// 正式的「第 n 遍」：用户手动开启（书库「⋯」菜单、纪念页、读完时的提示）。只是读完后重翻不算。
// 开启时把这一遍归档进 state.pastReadings，读完记录清掉、回到「在读」，这一遍的进度从正文开头重新算；
// 批注、阅读时长都不动。刚开启、还没怎么读时可以撤销，原样放回。字段说明见 store.js「第几遍」。
import { getBook } from './library.js'
import * as store from './store.js'

const { canUndo } = store

export function startReading(id) {
  const book = getBook(id)
  if (!book?.meta) return { error: '这本书还没解析好' }
  const st = store.getState(id)
  const n = store.readingNo(st)
  const at = store.now()
  const past = (st.pastReadings = store.pastReadings(st))
  past.push({
    n, startedAt: store.readingStartedAt(st), endedAt: at,
    finishedAt: st.finished ? st.finished.at : null, finishedBy: st.finished ? st.finished.by : undefined,
    furthest: st.furthest ?? null,
    // 撤销时原样放回
    saved: { finished: st.finished ?? null, shelved: st.shelved ?? null, progress: st.progress ?? null, furthest: st.furthest ?? null, chapterActive: st.chapterActive ?? null, reading: st.reading ?? null },
  })
  const base = book.meta.sectionBase ?? 0
  st.reading = { n: n + 1, startedAt: at, active: 0 }
  st.finished = false            // false 而不是删掉：免得「0.5.0 之前读完的书」补记逻辑又把它标成读完
  st.shelved = null
  st.chapterActive = {}
  st.furthest = base
  st.progress = { section: base, fraction: 0, offset: 0, updatedAt: at }
  store.save(id, 'state', st)
  store.logExchange({ role: 'system', kind: 'reread_start', bookId: id, title: book.meta.title, n: n + 1 })
  store.events.emit('change', { type: 'reading', bookId: id, n: n + 1 })
  return { ok: true, n: n + 1, section: base }
}

export function undoReading(id) {
  const st = store.getState(id)
  if (store.readingNo(st) < 2) return { error: '没有可以撤回的重读' }
  if (!canUndo(st)) return { error: '这一遍已经读了一阵子，不能撤回了' }
  const n = st.reading.n
  const prev = st.pastReadings.pop()
  const s = prev.saved ?? {}
  st.finished = s.finished ?? false
  st.shelved = s.shelved ?? null
  st.progress = s.progress ?? st.progress
  st.furthest = s.furthest ?? st.furthest
  if (s.chapterActive) st.chapterActive = s.chapterActive
  else delete st.chapterActive
  if (s.reading) st.reading = s.reading
  else delete st.reading
  if (!st.pastReadings.length) delete st.pastReadings
  store.save(id, 'state', st)
  const ex = store.listExchanges()
  const i = ex.findLastIndex(e => e.kind === 'reread_start' && e.bookId === id && e.n === n)
  if (i >= 0) { ex.splice(i, 1); store.save(null, 'exchanges', ex) }
  store.events.emit('change', { type: 'reading', bookId: id, n: prev.n, undone: true })
  return { ok: true, n: prev.n, removed: n }
}
