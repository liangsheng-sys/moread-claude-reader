// 正式的「第 n 遍」：用户手动开启（书库「⋯」菜单、纪念页、读完时的提示）。只是读完后重翻不算。
// 开启时把这一遍归档进 state.pastReadings，读完记录清掉、回到「在读」，这一遍的进度从正文开头重新算；
// 批注、阅读时长都不动。刚开启、还没怎么读时可以撤销，原样放回。字段说明见 store.js「第几遍」。
import { getBook } from './library.js'
import * as store from './store.js'
import { T } from './i18n.js'

const { canUndo } = store
// 撤销时原样放回的字段。原来没有的字段（undefined）记进 absent，撤销时删掉，不变成 null / false
const SAVED_KEYS = ['finished', 'shelved', 'progress', 'furthest', 'furthestIn', 'chapterActive', 'reading']
// 开启这一遍之后写进足迹的系统记录：撤销时一起删掉
const SYSTEM_KINDS = new Set(['reread_start', 'chapter_done', 'book_done'])

export function startReading(id) {
  const book = getBook(id)
  if (!book?.meta) return { error: T('这本书还没解析好') }
  const st = store.getState(id)
  if (!st.progress && st.furthest == null) return { error: T('这本书还没读过，直接打开读就好') }
  const n = store.readingNo(st)
  const at = store.now()
  const past = (st.pastReadings = store.pastReadings(st))
  past.push({
    n, startedAt: store.readingStartedAt(st), endedAt: at,
    finishedAt: st.finished ? st.finished.at : null, finishedBy: st.finished ? st.finished.by : undefined,
    furthest: st.furthest ?? null, furthestIn: st.furthestIn,
    // 撤销时原样放回
    saved: { ...Object.fromEntries(SAVED_KEYS.filter(k => st[k] !== undefined).map(k => [k, st[k]])), absent: SAVED_KEYS.filter(k => st[k] === undefined) },
  })
  const base = book.meta.sectionBase ?? 0
  st.reading = { n: n + 1, startedAt: at, active: 0 }
  st.finished = false            // false 而不是删掉：免得「0.5.0 之前读完的书」补记逻辑又把它标成读完
  st.shelved = null
  st.chapterActive = {}
  st.furthest = base
  if (book.meta.format === 'epub') st.furthestIn = 0; else delete st.furthestIn
  st.progress = { section: base, fraction: 0, offset: 0, updatedAt: at }
  store.save(id, 'state', st)
  store.logExchange({ role: 'system', kind: 'reread_start', bookId: id, title: book.meta.title, n: n + 1 })
  store.events.emit('change', { type: 'reading', bookId: id, n: n + 1 })
  return { ok: true, n: n + 1, section: base }
}

export function undoReading(id) {
  const st = store.getState(id)
  if (store.readingNo(st) < 2) return { error: T('没有可以撤回的重读') }
  if (!canUndo(st)) return { error: T('这一遍已经读了一阵子，不能撤回了') }
  const n = st.reading.n
  const prev = st.pastReadings.pop()
  const s = prev.saved ?? { absent: [] }
  const since = Date.parse(st.reading.startedAt)
  for (const k of SAVED_KEYS) {
    if (k in s) st[k] = s[k]
    else if (s.absent?.includes(k) || k === 'furthestIn') delete st[k]   // 1.8.0 开启的重读没记 furthestIn
  }
  if (!st.pastReadings.length) delete st.pastReadings
  store.save(id, 'state', st)
  const ex = store.listExchanges()
  const keep = ex.filter(e => !(e.bookId === id && e.role === 'system' && SYSTEM_KINDS.has(e.kind) && Date.parse(e.at) >= since - 1000))
  if (keep.length !== ex.length) { ex.splice(0, ex.length, ...keep); store.save(null, 'exchanges', ex) }
  store.events.emit('change', { type: 'reading', bookId: id, n: prev.n, undone: true })
  return { ok: true, n: prev.n, removed: n }
}
