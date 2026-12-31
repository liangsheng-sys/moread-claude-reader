// 整理书库：标签、书单。存在 data/shelf.json。
// 参考 MoRead 的 ShelfEntities（标签多对多、书单），做了简化：
// - 标签就是字符串，不单独建表；所在文件夹另作「分类」（library.categoryOf），不用手动打。
// - 书单有顺序，条目可以是书库里还没有的书（只记书名作者），书放进书库后按书名自动对上。
// - Claude 可以直接往书单里加书（MoRead 要用户在界面确认；这里书单只是清单，不动书和正文，加错了删掉即可）。
import { events, getState, load, newId, now, pastReadings, readingNo, readingStartedAt, save } from './store.js'
import { getBook, listBooks } from './library.js'
import { T } from './i18n.js'
import { getSettings } from './settings.js'
import { isComic } from './comic-map.js'
import { sectionInfo } from './eta.js'

const data = () => {
  const d = load(null, 'shelf', null) ?? {}
  d.tags ??= {}
  d.lists ??= []
  d.kinds ??= {}
  d.spoilerOk ??= {}
  return d
}
const commit = (d, e = {}) => { save(null, 'shelf', d); events.emit('change', { type: 'shelf', ...e }) }

// ---------- 标签 ----------

export const cleanTag = t => String(t ?? '').replace(/[,，、#\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20)
export const bookTags = id => data().tags[id] ?? []

export function setBookTags(id, tags) {
  const d = data()
  const clean = [...new Set(tags.map(cleanTag).filter(Boolean))].slice(0, 12)
  if (clean.length) d.tags[id] = clean
  else delete d.tags[id]
  commit(d, { bookId: id })
  events.emit('change', { type: 'book', bookId: id })
  return clean
}

export function editBookTags(id, { add = [], remove = [] }) {
  const drop = new Set(remove.map(cleanTag))
  return setBookTags(id, [...bookTags(id).filter(t => !drop.has(t)), ...add])
}

/** 所有标签及使用次数（按次数降序）。 */
export function allTags() {
  const count = new Map()
  for (const list of Object.values(data().tags)) for (const t of list) count.set(t, (count.get(t) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')).map(([name, count]) => ({ name, count }))
}

/** 全局改名 / 删除标签（to 为空即删除）。 */
export function renameTag(from, to) {
  const d = data()
  to = cleanTag(to)
  let n = 0
  for (const [id, list] of Object.entries(d.tags)) {
    if (!list.includes(from)) continue
    n++
    const next = [...new Set(list.map(t => t === from ? to : t).filter(Boolean))]
    if (next.length) d.tags[id] = next
    else delete d.tags[id]
  }
  commit(d)
  return n
}

// ---------- 书的类型：学习类（默认）/ 小说 ----------
// 类型决定伴读 Claude 的任务：学习类整理术语、大纲、自测题；小说整理人物、伏笔、剧情摘要，防剧透更严。
// 漫画默认用故事伴读，其余默认学习类。只在读取时推断，保留手动选择。

export const BOOK_KINDS = { study: '学习', fiction: '小说' }
export function bookKind(id) {
  const choice = data().kinds[id]
  if (choice === 'study' || choice === 'fiction') return choice
  return isComic(getBook(id)?.meta) ? 'fiction' : 'study'
}
export const isFiction = id => bookKind(id) === 'fiction'
/** 用户（或 Claude 应用户要求）设过类型没有。没设过才会给「看起来像小说」的建议。 */
export const kindChosen = id => id in data().kinds

export function setBookKind(id, kind) {
  if (!(kind in BOOK_KINDS)) throw new Error(T('未知的类型：{kind}', { kind }))
  const d = data()
  d.kinds[id] = kind
  commit(d, { bookId: id })
  events.emit('change', { type: 'book', bookId: id, kind })
  return kind
}

// 每本书的「我不怕剧透」：小说里 Claude 读未读部分不用再问、人物面板显示全部资料
export const spoilerOk = id => !!data().spoilerOk[id]
export function setSpoilerOk(id, on) {
  const d = data()
  if (on) d.spoilerOk[id] = true
  else delete d.spoilerOk[id]
  commit(d, { bookId: id })
  events.emit('change', { type: 'book', bookId: id, spoilerOk: !!on })
  return !!on
}

const FICTION_WORDS = /小说|网文|网络文学|轻小说|武侠|言情|玄幻|仙侠|科幻小说|推理小说|悬疑|fiction|novel/i
/**
 * 看起来像小说吗（只用来给建议，不会自动改类型）：
 * TXT / FB2 导入的书多半是小说；目录里有 ≥3 个「第N回」；分类文件夹或标签里带「小说」「武侠」之类的字眼。
 */
export function looksLikeFiction(meta, { category = '', tags = [] } = {}) {
  if (FICTION_WORDS.test([category, ...tags].join(' '))) return true
  if (!meta) return false
  if (['txt', 'fb2'].includes(meta.sourceFormat)) return true
  return (meta.toc ?? []).filter(t => /^\s*第\s*[0-9０-９一二三四五六七八九十百零〇两]+\s*回/.test(t.title)).length >= 3
}

// ---------- 书单 ----------
// 条目：{ id, bookId, title, author, note, addedBy, addedAt }，1.2 起还可以有（旧书单没有这两个字段，照常读）：
// - alts: [{ bookId, title, author }]：替换版本，书库里同一本书的其他译本 / 版本 / 文件。任一本在书库就算「在书库」；
//   状态取进度最好的那本（任一本读完即读完）；打开时用在读的那本，没有就用主书。书名自动匹配（matchBook）只管主书。
// - part: { from, end, fromTitle, toTitle, bookTitle, runs? }：只读 bookId 这本（合集式）书里的一部分，
//   从目录项 fromTitle 到 toTitle，from / end 是起止节号（含）；条目的 title 是这一部分自己的名字。
//   runs：每一遍各记一份，键是「第几遍@这一遍的开始时间」（readKey）。{ section, f, active, atEnd, done?, undone? }：
//   这一遍在这一段里读到的最远一节（f：那一节看到了多少，EPUB 才有）、认真读了多少秒、到没到过结尾、读完（{ at, by }）、
//   用户手动取消过读完（之后不再自动判读完）。按开始时间分开，撤回第 n 遍时上一遍的记录原样还在，再开一遍是新的键、从头算。
//   分册读完不影响整本书的读完状态，整本书读完也不会把各分册标成读完；同一本书的几个分册各算各的。
// 1.4 起还有（缺省 = 主读、没有备选，旧书单不用迁移）：
// - role: 'optional'（可选：需要时再补读）/ 'reference'（只查阅）；没有这个字段就是主读。
//   只有主读条目计入书单进度（done / count）、「书单读完」和「下一本」；可选、只查阅的书读完了照样是这本书读完，只是不算书单的账。
// - backups: [{ id, bookId, title, author, note, addedBy, addedAt, alts?, part? }]：备选书。和替换版本不同，备选是**另一本书**，
//   设计书单时预先挂上，note 写换的条件（「若读起来太像教材，改读这本作主通史」）；可以不在书库里。备选不计进度，也不算「在读这一条」。
// - swap: { at, backup, prev, old, movedId?, prevBackupId? }：最近一次「改用备选」，换回 / 撤销用（undoSwap）。
//   改用：备选的书名、作者、备注、bookId（及 alts / part）搬到这一条上（条目 id、身份、位置不变），原来那本按 old 去处：
//   'backup' 留作备选（prevBackupId）/ 'reference' 或 'optional' 变成紧跟在后面的一条（movedId）/ 'remove' 移出书单。
//   阅读进度是记在书上的，改用不动它；原来那本若是分册，它的 runs 跟着它走。

// 书名比较：去掉书名号、标点、空格，「设计心理学1：日常的设计」和「设计心理学1 日常的设计」算同一本
const norm = s => String(s ?? '').toLowerCase().replace(/[《》〈〉「」『』“”"'‘’()（）[\]【】:：·・,，.。!！?？\-—_\s]/g, '')

/** 在书库里找书单条目对应的书：书名一致，或（标题够长时）一方包含另一方且只有一本符合。 */
function matchBook(item, books) {
  const t = norm(item.title)
  if (!t) return null
  const exact = books.filter(b => norm(b.title) === t)
  if (exact.length === 1) return exact[0]
  if (t.length < 4) return null
  const loose = books.filter(b => { const bt = norm(b.title); return bt.length >= 4 && (bt.includes(t) || t.includes(bt)) })
  return loose.length === 1 ? loose[0] : null
}

/** 补上书单条目和书库的对应关系（书后来放进了书库）。分册按所在那本书的书名对。返回是否有变化。 */
function link(d) {
  const books = listBooks()
  let changed = false
  for (const l of d.lists) for (const it of l.items.flatMap(x => [x, ...(x.backups ?? [])])) {
    if (it.bookId && getBook(it.bookId)) continue
    const b = matchBook(it.part ? { title: it.part.bookTitle } : it, books)
    if ((b?.id ?? null) !== (it.bookId ?? null)) { it.bookId = b?.id ?? null; changed = true }
  }
  return changed
}

// ---------- 分册：目录项 → 起止节号 ----------

/** 目录第 fromIdx..toIdx 项（含）对应的起止节号。结尾是 toIdx 之后第一个同级或更高级目录项的前一节，后面没有就到全书最后一节。 */
export function partRange(meta, fromIdx, toIdx = fromIdx) {
  const toc = meta?.toc ?? []
  if (fromIdx > toIdx) [fromIdx, toIdx] = [toIdx, fromIdx]
  const a = toc[fromIdx], b = toc[toIdx]
  if (a?.section == null || b?.section == null) return null
  const last = meta.sectionBase + meta.sectionCount - 1
  const after = toc.slice(toIdx + 1).find(t => t.section != null && t.depth <= b.depth)
  // 下一项和这一项在同一节里（一个文件里放了好几篇）时，只能精确到节：这一段到那一节为止
  const end = after ? (after.section > b.section ? after.section - 1 : b.section) : last
  return { from: a.section, end: Math.max(a.section, b.section, end), fromTitle: a.title, toTitle: b.title }
}

/** 按目录项标题找它在目录里的位置（Claude 给的是 list_chapters 里看到的标题）：完全一致优先，其次去标点后一致，再次唯一包含。 */
export function findTocIndex(meta, title) {
  const toc = meta?.toc ?? []
  const t = String(title ?? '').trim()
  if (!t) return -1
  let i = toc.findIndex(x => x.title.trim() === t)
  if (i >= 0) return i
  i = toc.findIndex(x => norm(x.title) === norm(t))
  if (i >= 0) return i
  const loose = toc.map((x, k) => [x, k]).filter(([x]) => norm(t) && norm(x.title).includes(norm(t)))
  return loose.length === 1 ? loose[0][1] : -1
}

const partName = r => r.fromTitle === r.toTitle ? r.fromTitle : `${r.fromTitle}～${r.toTitle}`

/**
 * 把请求里的分册说明换成存盘的 part：{ bookId, from, to }（目录项下标）或 { bookId, fromTitle, toTitle }（目录项标题）。
 * 返回 { bookId, title, part } 或 { error }。
 */
function resolvePart(spec) {
  const book = spec?.bookId ? getBook(spec.bookId) : null
  if (!book) return { error: T('找不到这本书') }
  const meta = book.meta
  if (!meta?.toc?.length) return { error: T('这本书没有目录，没法选其中一部分') }
  const fi = Number.isInteger(spec.from) ? spec.from : findTocIndex(meta, spec.fromTitle)
  const ti = Number.isInteger(spec.to) ? spec.to : spec.toTitle ? findTocIndex(meta, spec.toTitle) : fi
  if (fi < 0 || ti < 0 || fi >= meta.toc.length || ti >= meta.toc.length) return { error: T('目录里找不到这一章') }
  const r = partRange(meta, fi, ti)
  if (!r) return { error: T('这一章在书里的位置不明，换一章试试') }
  return { bookId: book.id, title: String(spec.title ?? '').trim().slice(0, 120) || partName(r), part: { ...r, bookTitle: meta.title ?? '' } }
}

// ---------- 条目的状态 ----------

const RANK = { finished: 3, reading: 2, shelved: 1, unread: 0 }

/** 分册条目的状态：只看这一段、这一遍。openSection：打开时跳到哪一节（null = 照常打开，回到上次读到的地方）。 */
function partView(it, b) {
  const p = it.part
  const run = p.runs?.[readKey(b.reading?.n ?? 1, b.reading?.startedAt)] ?? null
  const done = !!run?.done
  const reach = run && run.section != null ? run : null
  const span = p.end - p.from + 1
  const fraction = done ? 1 : reach ? Math.min(0.99, Math.max(0, (reach.section - p.from + (reach.f ?? 1)) / span)) : 0
  const status = done ? 'finished' : reach ? 'reading' : b.shelved ? 'shelved' : 'unread'
  const at = b.progress?.section
  const openSection = at != null && at >= p.from && at <= p.end && !done ? null : (reach && !done ? reach.section : p.from)
  return { status, fraction, openSection, openId: b.id, bookTitle: b.title, format: b.format }
}

export const ROLES = { main: '主读', optional: '可选', reference: '只查阅' }   // i18n-ignore 存盘的值和给 Claude 看的说明
export const roleOf = it => it?.role in ROLES ? it.role : 'main'
export const isMain = it => roleOf(it) === 'main'

const view = (l, books) => {
  const byId = new Map(books.map(b => [b.id, b]))
  const entry = it => {
    if (it.part) {
      const b = it.bookId ? byId.get(it.bookId) : null
      if (!b) return { ...it, bookId: null, inLibrary: false, status: 'missing', openId: null }
      return { ...it, inLibrary: true, ...partView(it, b) }
    }
    const main = it.bookId ? byId.get(it.bookId) ?? null : null
    const alts = (it.alts ?? []).map(a => {
      const b = byId.get(a.bookId)
      return b ? { bookId: b.id, title: b.title, author: b.author, format: b.format, inLibrary: true, status: b.readStatus, fraction: b.progress?.fraction ?? 0 }
        : { bookId: a.bookId, title: a.title, author: a.author ?? '', inLibrary: false, status: 'missing', fraction: 0 }
    })
    const cands = [main, ...alts.filter(a => a.inLibrary).map(a => byId.get(a.bookId))].filter(Boolean)
    const base = { ...it, ...(it.alts && { alts }) }
    if (!cands.length) return { ...base, bookId: null, inLibrary: false, status: 'missing', openId: null }
    const score = b => RANK[b.readStatus] * 10 + (b.progress?.fraction ?? 0)
    const best = cands.reduce((x, y) => score(y) > score(x) ? y : x)
    // 打开哪本：在读的（最近打开的那本），没有就用主书，主书不在书库就用状态最好的那本
    const reading = cands.filter(b => b.readStatus === 'reading').sort((x, y) => (y.lastOpened ?? '').localeCompare(x.lastOpened ?? ''))[0]
    const open = reading ?? main ?? best
    return { ...base, bookId: main?.id ?? null, inLibrary: true, status: best.readStatus, fraction: best.progress?.fraction ?? 0, openId: open.id, bestId: best.id, bookTitle: open.title, format: open.format }
  }
  const items = l.items.map(it => ({ ...entry(it), role: roleOf(it), ...(it.backups?.length && { backups: it.backups.map(entry) }) }))
  // 进度、读完、下一本只算主读条目
  const main = items.filter(isMain)
  const next = main.find(i => i.status !== 'finished')
  return { ...l, items, done: main.filter(i => i.status === 'finished').length, count: main.length, nextItemId: next?.id ?? null }
}

export function listLists() {
  const d = data()
  if (link(d)) save(null, 'shelf', d)
  const books = listBooks()
  return d.lists.map(l => view(l, books))
}

export const getList = id => listLists().find(l => l.id === id) ?? null

/** 按 id 或名字找书单（Claude 常常只记得名字）。 */
export function findList(idOrName) {
  const all = data().lists
  return all.find(l => l.id === idOrName) ?? all.find(l => norm(l.name) === norm(idOrName)) ?? null
}

export function createList({ name, description = '', by = 'me' }) {
  const d = data()
  const l = { id: newId(), name: String(name).trim().slice(0, 40) || '新书单', description: String(description).slice(0, 2000), createdBy: by, createdAt: now(), updatedAt: now(), items: [] }
  d.lists.push(l)
  commit(d, { listId: l.id })
  return l
}

export function updateList(id, patch) {
  const d = data()
  const l = d.lists.find(x => x.id === id)
  if (!l) return null
  if (patch.name != null) l.name = String(patch.name).trim().slice(0, 40) || l.name
  if (patch.description != null) l.description = String(patch.description).slice(0, 2000)
  if (patch.reply !== undefined) l.reply = patch.reply ? { text: String(patch.reply).slice(0, 2000), at: now(), ...(patch.by && { by: patch.by }) } : null
  l.updatedAt = now()
  commit(d, { listId: id })
  return l
}

export function deleteList(id) {
  const d = data()
  const i = d.lists.findIndex(x => x.id === id)
  if (i < 0) return false
  d.lists.splice(i, 1)
  commit(d, { listId: id })
  return true
}

/** 替换版本：书库里的书（id 或书名），返回 { bookId, title, author } 或 null。 */
function altOf(ref, books) {
  const s = String(ref ?? '').trim()
  if (!s) return null
  const b = books.find(x => x.id === s) ?? matchBook({ title: s }, books)
  return b ? { bookId: b.id, title: b.title, author: b.author ?? '' } : null
}

/** 两个条目是不是同一项：分册比书和范围，整本比书和书名。 */
function sameItem(a, b) {
  if (!!a.part !== !!b.part) return false
  if (a.part) return a.bookId === b.bookId && a.part.from === b.part.from && a.part.end === b.part.end
  return (a.bookId && (a.bookId === b.bookId || (b.alts ?? []).some(x => x.bookId === a.bookId))) || norm(a.title) === norm(b.title)
}

/**
 * 往书单里加书。item：{ bookId?, title?, author?, note?, alts?, part? }；position 从 0 开始，省略则加在末尾。
 * alts：替换版本，书库里的书 id 或书名；part：{ bookId, from, to }（目录项下标）或 { bookId, fromTitle, toTitle }，见上面。
 * 书单里已经有的书（同一本或同名；分册是同一本书的同一段）不重复加，返回 { added, skipped, errors }。
 */
/**
 * 请求里的一本书 → 存盘的条目（书单条目和备选书共用）：{ bookId?, title?, author?, note?, alts?, part? }。
 * 返回条目、null（没有书名）或 { error }。
 */
function makeEntry(raw, books, by) {
  let part = null
  if (raw.part) {
    const r = resolvePart({ ...raw.part, bookId: raw.part.bookId ?? raw.bookId, title: raw.title })
    if (r.error) return { error: `${raw.title ?? ''}：${r.error}` }
    part = r
  }
  const b = part ? books.find(x => x.id === part.bookId) : raw.bookId ? books.find(x => x.id === raw.bookId) : null
  const item = {
    id: newId(),
    bookId: b?.id ?? null,
    title: String(part?.title ?? b?.title ?? raw.title ?? '').trim().slice(0, 120),
    // 作者栏留空时（前端会传空串）用书库里这本书的作者
    author: String((String(raw.author ?? '').trim() || b?.author) ?? '').trim().slice(0, 80),
    note: String(raw.note ?? '').trim().slice(0, 1000),
    addedBy: by,
    addedAt: now(),
  }
  if (!item.title) return null
  if (part) item.part = part.part
  if (!item.bookId && !part) item.bookId = matchBook(item, books)?.id ?? null
  if (!item.author && item.bookId) item.author = String(books.find(x => x.id === item.bookId)?.author ?? '').trim().slice(0, 80)
  if (!part && Array.isArray(raw.alts)) {
    const alts = raw.alts.map(a => altOf(typeof a === 'object' ? a.bookId ?? a.title : a, books)).filter(a => a && a.bookId !== item.bookId)
    if (alts.length) item.alts = alts.filter((a, i) => alts.findIndex(x => x.bookId === a.bookId) === i)
  }
  return item
}

const same2 = (a, b) => sameItem(a, b) || sameItem(b, a)
const pos = (l, x) => l.items.indexOf(x) + 1

/**
 * 备选 bk 和书单里别的条目撞了没有：书单里另一条的书（主书、替换版本、同一段分册）就是它时，改用后会出现两条一样的。
 * it 是它挂在的那一条（不和它自己比）；extra 是还没放进书单的条目（加书时同一批的）。撞了返回能给用户看的提示，没撞返回 null。
 */
function listClash(l, it, bk, extra = []) {
  for (const x of [...(l?.items ?? []), ...extra]) {
    if (x === it || !same2(bk, x)) continue
    const n = pos(l, x)
    return n ? T('《{title}》已经是书单里的第 {n} 条了，不能再作备选（改用后会重复）。先把那一条移出书单，或换一本备选。', { title: bk.title, n })
      : T('《{title}》已经在这一批要加的书里了，不能再作备选。', { title: bk.title })
  }
  return null
}

/** 备选 bk 能不能挂在条目 it 上：不和这一条的书、这一条别的备选重复，也不和书单里别的条目重复。返回 null 或 { skipped } / { error }。 */
function backupProblem(l, it, bk, extra) {
  if ([it, ...(it.backups ?? []).filter(x => x.id !== bk.id)].some(x => same2(bk, x))) return { skipped: bk.title }
  const clash = listClash(l, it, bk, extra)
  return clash ? { error: clash } : null
}

/** 给条目挂一本备选；和主书或已有备选重复时不加，返回 { backup } / { skipped: 书名 } / { error }。 */
function attachBackup(l, it, raw, books, by, extra) {
  const bk = makeEntry(raw, books, by)
  if (!bk) return { error: T('备选书要有书名') }
  if (bk.error) return bk
  const bad = backupProblem(l, it, bk, extra)
  if (bad) return bad
  ;(it.backups ??= []).push(bk)
  return { backup: bk }
}

export function addItems(listId, items, { position, by = 'me' } = {}) {
  const d = data()
  const l = d.lists.find(x => x.id === listId)
  if (!l) return null
  const added = [], skipped = [], errors = []
  const books = listBooks()
  for (const raw of items) {
    const item = makeEntry(raw, books, by)
    if (!item) continue
    if (item.error) { errors.push(item.error); continue }
    if (raw.role && roleOf(raw) !== 'main') item.role = raw.role
    const dup = [...l.items, ...added].find(x => sameItem(item, x) || sameItem(x, item))
    if (dup) { skipped.push(dup.title); continue }
    for (const b of Array.isArray(raw.backups) ? raw.backups : []) {
      const r = attachBackup(l, item, b, books, by, added)
      if (r.error) errors.push(r.error)
    }
    added.push(item)
  }
  const at = position == null ? l.items.length : Math.max(0, Math.min(position, l.items.length))
  l.items.splice(at, 0, ...added)
  l.updatedAt = now()
  commit(d, { listId })
  return { added, skipped, ...(errors.length && { errors }) }
}

/**
 * 改条目：title / author / note / position；替换版本 addAlt / removeAlt（书 id 或书名）、makeMain（把一个替换版本换成主书）；
 * part：设成分册（同 addItems）或 null（改回整本书）；partDone：手动标记这一段读完 / 取消。出错时返回 { error }。
 */
export function updateItem(listId, itemId, patch) {
  const d = data()
  const l = d.lists.find(x => x.id === listId)
  const i = l?.items.findIndex(x => x.id === itemId) ?? -1
  if (i < 0) return null
  const it = l.items[i]
  const books = listBooks()
  if (patch.part !== undefined) {
    if (patch.part) {
      const r = resolvePart({ ...patch.part, bookId: patch.part.bookId ?? it.bookId, title: patch.title })
      if (r.error) return { error: r.error }
      Object.assign(it, { bookId: r.bookId, title: r.title, part: r.part })
      delete it.alts
      if (patch.author == null) it.author = String(books.find(x => x.id === r.bookId)?.author ?? it.author ?? '').trim().slice(0, 80)
    } else if (it.part) {
      it.title = it.part.bookTitle || it.title
      delete it.part
    }
  }
  const renamed = patch.title != null && !patch.part && norm(patch.title) !== norm(it.title)
  for (const k of ['title', 'author', 'note']) if (patch[k] != null && !(k === 'title' && patch.part)) it[k] = String(patch[k]).trim()
  if (renamed && !it.part) it.bookId = null   // 真改了书名才重新对一次（只改备注、作者时不动；分册的书名只是这一段的名字，不用对）
  if (patch.addAlt != null && !it.part) {
    const a = altOf(patch.addAlt, books)
    if (!a) return { error: T('书库里找不到这本书') }
    if (a.bookId !== it.bookId && !(it.alts ?? []).some(x => x.bookId === a.bookId)) (it.alts ??= []).push(a)
  }
  if (patch.removeAlt != null && it.alts) {
    it.alts = it.alts.filter(x => x.bookId !== patch.removeAlt)
    if (!it.alts.length) delete it.alts
  }
  if (patch.makeMain != null && !it.part) {
    const k = (it.alts ?? []).findIndex(x => x.bookId === patch.makeMain)
    const nb = books.find(x => x.id === patch.makeMain)
    if (k >= 0 && nb) {
      const old = it.bookId ? books.find(x => x.id === it.bookId) : null
      it.alts.splice(k, 1)
      // 原来的主书变成替换版本；书名、作者跟着新的主书走（自动匹配只认主书名）
      if (old) it.alts.unshift({ bookId: old.id, title: old.title, author: old.author ?? '' })
      it.bookId = nb.id
      it.title = nb.title
      if (nb.author) it.author = nb.author
      if (!it.alts.length) delete it.alts
    }
  }
  if (patch.partDone != null && it.part && it.bookId) {
    const run = ensureRun(it.part, curKey(it.bookId), it.bookId)
    if (patch.partDone) { run.done = { at: now(), by: 'me' }; delete run.undone }
    else { delete run.done; run.undone = true }   // 这一遍里不再自动判读完，免得翻到别处又被标上
  }
  if (patch.role !== undefined) {
    if (patch.role && !(patch.role in ROLES)) return { error: T('未知的身份：{role}', { role: patch.role }) }
    if (patch.role && patch.role !== 'main') it.role = patch.role
    else delete it.role
  }
  if (patch.addBackup != null) {
    const r = attachBackup(l, it, patch.addBackup, books, patch.by ?? 'me')
    if (r.error) return { error: r.error }
    if (r.skipped) return { error: T('《{title}》已经在这一条里了', { title: r.skipped }) }
  }
  if (patch.editBackup != null) {
    const bk = (it.backups ?? []).find(x => x.id === patch.editBackup.id)
    if (!bk) return { error: T('找不到这本备选书') }
    // 先在副本上改：改了书名要重新对书库，再做和挂备选时一样的检查，通过了才写回
    const cand = { ...bk }
    for (const k of ['title', 'author', 'note']) if (patch.editBackup[k] != null) cand[k] = String(patch.editBackup[k]).trim().slice(0, k === 'note' ? 1000 : k === 'title' ? 120 : 80)
    if (patch.editBackup.title != null && norm(cand.title) !== norm(bk.title) && !cand.part) {
      if (!cand.title) return { error: T('备选书要有书名') }
      cand.bookId = matchBook(cand, books)?.id ?? null
      delete cand.alts   // 换成了另一本书，原来那本的替换版本不再适用
      const bad = backupProblem(l, it, cand)
      if (bad) return { error: bad.error ?? T('《{title}》已经在这一条里了', { title: bad.skipped }) }
    }
    Object.assign(bk, cand)
  }
  if (patch.removeBackup != null && it.backups) {
    it.backups = it.backups.filter(x => x.id !== patch.removeBackup)
    if (!it.backups.length) delete it.backups
  }
  if (patch.useBackup != null) {
    const r = useBackup(l, i, patch.useBackup)
    if (r?.error) return r
  }
  if (patch.undoSwap) {
    const r = undoSwap(l, i)
    if (r?.error) return r
  }
  if (patch.position != null) {
    l.items.splice(i, 1)
    l.items.splice(Math.max(0, Math.min(patch.position, l.items.length)), 0, it)
  }
  l.updatedAt = now()
  link(d)
  // 换了一本书、作者栏留空：用书库里那本书的作者
  if (patch.title != null && !it.author && it.bookId) it.author = String(books.find(x => x.id === it.bookId)?.author ?? '').trim().slice(0, 80)
  commit(d, { listId })
  return it
}

// ---------- 改用备选 ----------

// 一本书在条目里的那些字段：改用时在条目和备选之间搬来搬去（条目 id、身份、备选列表留在原处）
const BOOK_KEYS = ['bookId', 'title', 'author', 'note', 'alts', 'part', 'addedBy', 'addedAt']
const pickBook = x => Object.fromEntries(BOOK_KEYS.filter(k => x[k] !== undefined).map(k => [k, x[k]]))
function putBook(it, src) {
  for (const k of BOOK_KEYS) delete it[k]
  Object.assign(it, pickBook(src))
  it.bookId ??= null
}
export const SWAP_OLD = { backup: '留作备选', reference: '改为只查阅', optional: '改为可选', remove: '移出书单' }   // i18n-ignore 给 Claude 看的说明

/**
 * 把条目 l.items[i] 改用它的一本备选：spec = { id（备选 id，或书名）, old }，old 是原来那本的去处（见文件头 swap）。
 * 找不到备选返回 { error }。
 */
function useBackup(l, i, spec) {
  const it = l.items[i]
  const key = typeof spec === 'string' ? spec : spec.id
  const old = (typeof spec === 'object' && spec.old) || 'backup'
  if (!(old in SWAP_OLD)) return { error: T('原来那本的去处只能是：{list}', { list: Object.keys(SWAP_OLD).join(' / ') }) }
  const k = (it.backups ?? []).findIndex(x => x.id === key || x.bookId === key || norm(x.title) === norm(key))
  if (k < 0) return { error: T('找不到这本备选书') }
  const clash = listClash(l, it, it.backups[k])
  if (clash) return { error: clash }
  const [bk] = it.backups.splice(k, 1)
  const prev = pickBook(it)
  const swap = { at: now(), backup: bk, prev, old }
  putBook(it, bk)
  if (old === 'backup') {
    const back = { id: newId(), ...prev }
    it.backups.unshift(back)
    swap.prevBackupId = back.id
  } else if (old !== 'remove') {
    const moved = { id: newId(), ...prev, role: old }
    l.items.splice(i + 1, 0, moved)
    swap.movedId = moved.id
  }
  if (!it.backups.length) delete it.backups
  it.swap = swap
}

/**
 * 撤销最近一次改用：现在这本（只取它此刻的字段，不掺旧快照）回到备选、用原来那个备选 id；原来那本回到这一条。
 * 原来那本按它的稳定身份找：留作备选的按 prevBackupId，单独成条的按 movedId，并核对那里放的还是它；
 * 那一条后来自己又改用过别的书（或已经不是原来那本），就不动，请用户先在那一条上换回。找不到（被删了）才用改用时的快照。
 */
function undoSwap(l, i) {
  const it = l.items[i]
  const s = it.swap
  if (!s) return { error: T('这一条没有可以换回的') }
  let prev = s.prev, take = null
  if (s.prevBackupId) {
    const k = (it.backups ?? []).findIndex(x => x.id === s.prevBackupId)
    if (k >= 0) take = () => it.backups.splice(k, 1)[0]
  } else if (s.movedId) {
    const k = l.items.findIndex(x => x.id === s.movedId)
    const m = l.items[k]
    if (m && (m.swap || !same2(m, s.prev))) {
      return { error: T('原来的《{title}》在第 {n} 条，后来又改用了《{now}》。先在那一条上点「换回」，再撤销这一次。', { title: s.prev.title, n: k + 1, now: m.title }) }
    }
    if (m) take = () => l.items.splice(k, 1)[0]
  }
  if (take) prev = take()
  const cur = pickBook(it)
  ;(it.backups ??= []).unshift({ id: s.backup.id, ...cur })
  putBook(it, prev)
  // 原来那本在被改成单独一条期间挂上的备选，跟着回来
  for (const b of prev.backups ?? []) if (!it.backups.some(x => x.id === b.id)) it.backups.push(b)
  delete it.swap
}

export function removeItems(listId, itemIds) {
  const d = data()
  const l = d.lists.find(x => x.id === listId)
  if (!l) return null
  const drop = new Set(itemIds)
  const before = l.items.length
  l.items = l.items.filter(x => !drop.has(x.id))
  l.updatedAt = now()
  commit(d, { listId })
  return before - l.items.length
}

// ---------- 分册的进度：每次翻页都过一遍 ----------

/** 一段分册至少要认真读多少秒才算读完：和随读段评的「读完一章」一样按篇幅（默认每 10 页 1 分钟，EPUB 每 6000 字算 10 页），至少 20 秒。 */
export const PART_MIN_SECONDS = 20
export function partNeedSeconds(bookId, p) {
  const per10 = getSettings().proactive?.minMinutesPer10Pages ?? 1
  const book = getBook(bookId)
  let tens
  if (book?.meta?.format === 'pdf') tens = (p.end - p.from + 1) / 10
  else {
    const chars = sectionInfo(bookId)?.sectionChars
    tens = chars ? chars.slice(p.from, p.end + 1).reduce((x, y) => x + y, 0) / 6000 : (p.end - p.from + 1) / 10
  }
  return Math.max(PART_MIN_SECONDS, Math.round(tens * per10 * 60))
}

// 每一遍的键：第几遍 + 这一遍的开始时间（第 1 遍没有开始时间）。撤回第 n 遍会回到上一遍的键，重新开启是新键
const readKey = (n, since) => `${n}@${since ?? ''}`
const curKey = bookId => { const st = getState(bookId); return readKey(readingNo(st), readingStartedAt(st)) }
function ensureRun(p, key, bookId) {
  p.runs ??= {}
  if (!p.runs[key]) {
    p.runs[key] = { section: null, active: 0 }
    // 清掉被撤回的那几遍（不是当前这一遍、也不在 pastReadings 里）；还算数的每一遍都留着，不按数量淘汰
    const st = getState(bookId)
    const live = new Set([key, readKey(readingNo(st), readingStartedAt(st)), ...pastReadings(st).map(r => readKey(r.n, r.startedAt))])
    for (const k of Object.keys(p.runs)) if (!live.has(k)) delete p.runs[k]
  }
  return p.runs[key]
}

/** 读到结尾、且认真读够了时间：标记这一段这一遍读完。用户这一遍手动取消过就不再自动标。返回是否刚标上。 */
function settlePart(bookId, p, run) {
  if (!run?.atEnd || run.done || run.undone) return false
  if ((run.active ?? 0) < partNeedSeconds(bookId, p)) return false
  run.done = { at: now(), by: 'auto' }
  return true
}

/**
 * 阅读器上报进度时调用（index.js）：更新这本书各分册条目在这一遍里读到哪。
 * prev：上一次的节号；secEnd：这一节看到了多少（0~1，EPUB 才有；没有就按整节算，PDF 一页就是一节）。
 * 读到结尾 = 落在这一段最后一节、且这一节看到了 95% 以上；或者这一遍读到过最后一节、从那里接着翻到了下一节（最后一屏没停够 1.5 秒）。
 * 从别处直接跳过来、跳到更后面、重读刚开始时的位置都不算。
 * 读到结尾还不够：这一遍在这一段里认真读的时间（notePartActive 累计）也要够 partNeedSeconds，免得一屏的短篇一打开就算读完；
 * 时间不够时先记下「到过结尾」，之后接着停留或翻回来读，攒够了再算。
 * 返回这次新读完的分册 [{ listId, itemId, title, bookTitle }]。
 */
export function notePartProgress(bookId, prev, section, secEnd) {
  if (!Number.isInteger(section)) return []
  return eachPart(bookId, (p, key, r) => {
    let hit = null, hf = null
    if (section >= p.from && section <= p.end) { hit = section; hf = f(secEnd) }
    // 这一遍已经读到这一段最后一节、又从那里翻到了下一节：最后一屏没停够就翻走了，也算读到结尾
    else if (section === p.end + 1 && prev === p.end && r?.section === p.end) { hit = p.end; hf = 1 }
    if (hit == null) return false
    const run = r ?? ensureRun(p, key, bookId)
    let changed = !r
    if (run.section == null || hit > run.section || (hit === run.section && hf != null && run.f != null && hf > run.f)) {
      run.section = hit
      if (hf != null) run.f = hf; else delete run.f
      changed = true
    }
    if (hit >= p.end && (hf == null || hf >= 0.95) && !run.atEnd) { run.atEnd = true; changed = true }
    return changed
  })
}
const f = x => typeof x === 'number' && x >= 0 ? Math.min(1, Math.round(x * 1000) / 1000) : null

/**
 * 阅读心跳：在 section 认真读了 seconds 秒，记到那一节所在分册这一遍的读书时间上。返回新读完的分册，同上。
 * section 是阅读器报上来的「这段时间在哪一节」（换节时阅读器会先把上一节的时间结算掉），不是服务端此刻记的位置；
 * stamp（{ reading, readingSince }）对不上当前这一遍（旧标签页）就不记。
 */
export function notePartActive(bookId, section, seconds, stamp = {}) {
  if (!Number.isInteger(section) || !(seconds > 0)) return []
  if (stamp.reading != null) {
    const st = getState(bookId)
    if (Number(stamp.reading) !== readingNo(st) || (stamp.readingSince ?? null) !== readingStartedAt(st)) return []
  }
  return eachPart(bookId, (p, key, r) => {
    if (section < p.from || section > p.end) return false
    const run = r ?? ensureRun(p, key, bookId)
    run.active = (run.active ?? 0) + Math.min(seconds, 120)
    return true
  })
}

/** 这本书的每个分册条目（这一遍还没读完的）跑一遍 fn(part, 这一遍的键, 这一遍的记录)，有改动就存盘；最后统一判断读完。 */
function eachPart(bookId, fn) {
  const d = data()
  let key = null, changed = false
  const done = []
  // 备选里的分册（原来是主读、改用后退成备选的）也照常计时、判读完，换回时接着用；只是它不在书单的进度里，读完不报
  for (const l of d.lists) for (const it of l.items) for (const e of [it, ...(it.backups ?? [])]) {
    const p = e.part
    if (!p || e.bookId !== bookId) continue
    key ??= curKey(bookId)
    if (p.runs?.[key]?.done) continue
    if (fn(p, key, p.runs?.[key] ?? null)) changed = true
    if (settlePart(bookId, p, p.runs?.[key])) {
      changed = true
      if (e === it) done.push({ listId: l.id, itemId: it.id, title: it.title, bookTitle: p.bookTitle })
    }
  }
  if (changed) commit(d, { bookId })
  return done
}

/** 这一遍里 since 之后读完的分册（最近的在前），合上书时的小结用。 */
export function partsDoneSince(bookId, since) {
  const key = curKey(bookId), t = Date.parse(since)
  const out = []
  for (const l of data().lists) for (const it of l.items) {
    const at = it.part && it.bookId === bookId ? it.part.runs?.[key]?.done?.at : null
    if (at && Date.parse(at) >= t) out.push({ listId: l.id, itemId: it.id, title: it.title, bookTitle: it.part.bookTitle, at })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

// ---------- 下一本 ----------

const holds = (it, id) => it.bookId === id || it.openId === id || (it.alts ?? []).some(a => a.bookId === id && a.inLibrary !== false)
/** 下一本的出口：bookId 是打开时用的那本（替换版本里在读的那本），section 是分册要跳到的节。 */
const nextOut = it => ({ ...it, bookId: it.inLibrary ? it.openId : null, ...(it.part && it.openSection != null && { section: it.openSection }) })

/** 给 Claude / 通知看的条目名：整本是《书名》，分册是《合集》里的「这一部分」。 */
export const itemLabel = it => it.part ? `《${it.bookTitle ?? it.part.bookTitle}》里的「${it.title}」` : `《${it.title}》`   // i18n-ignore 给 Claude 看的

/**
 * 这本书所在的书单，以及每个书单里的下一本（读完一本时提示接着读什么）。
 * 整本书优先认整本的条目（主书或替换版本）；书单里只有它的分册时，按当前位置认分册（见 whereInList）；都不是时认它是哪一条的备选。
 * 给了 itemId 就认那一条。下一本只找主读条目：
 * - 这本是主读：照旧往后找第一本没读完的主读（前面没读完的不回头推荐）；
 * - 这本是可选、只查阅或备选：书单里第一本没读完的主读，不分前后（备选所在的那一条除外：读的就是它的替补）。
 * 「后面没有下一本」和「主读全都读完」分开：allDone 只在书单至少有一本主读、且都读完时为真。
 * position / total 只数主读条目（可选、只查阅、备选的 position 为 null）；asBackup 为真时 item 是它挂在的那一条。
 */
export function listsWithBook(bookId, { itemId } = {}) {
  const st = getState(bookId), key = readKey(readingNo(st), readingStartedAt(st)), at = st.progress?.section
  return listLists().map(l => {
    let i = itemId ? l.items.findIndex(x => x.id === itemId) : whereInList(l, bookId, key, at)
    let asBackup = false
    if (i < 0 && !itemId) {
      i = l.items.findIndex(x => (x.backups ?? []).some(b => holds(b, bookId)))
      asBackup = i >= 0
    }
    if (i < 0) return null
    const it = l.items[i]
    const main = l.items.filter(isMain)
    const open = x => isMain(x) && x.status !== 'finished'
    const onTrack = isMain(it) && !asBackup
    const next = (onTrack ? l.items.slice(i + 1).find(open) : l.items.find(x => open(x) && !(asBackup && x === it))) ?? null
    return {
      id: l.id, name: l.name, position: onTrack ? main.indexOf(it) + 1 : null, total: main.length, item: it, asBackup,
      next: next && nextOut(next), allDone: main.length > 0 && main.every(x => x.status === 'finished'),
    }
  }).filter(Boolean)
}

/** 「第 3/6 本」「里的只查阅书（不计入书单进度）」「里《X》的备选」：给 Claude 看的这本书在书单里的位置。 */
export const placeLabel = x => x.asBackup ? `里《${x.item.title}》的备选（还没改用，不计入书单进度）` : x.position ? `第 ${x.position}/${x.total} 本` : `里的${ROLES[x.item.role]}书（不计入书单进度）`   // i18n-ignore 给 Claude 看的

/** 读完一本之后书单的去向（给 Claude 看）：下一本 / 书单读完了 / 后面没有了但前面还有没读完的 / 书单里没有主读。 */
export const nextLabel = x => x.next ? `下一本是${itemLabel(x.next)}${x.next.inLibrary ? '' : '（还不在书库里）'}`   // i18n-ignore 给 Claude 看的
  : x.allDone ? '书单里的主读已经全部读完了'   // i18n-ignore
  : !x.total ? '书单里没有主读的书（都是可选或只查阅）'   // i18n-ignore
  : '它后面没有要读的主读了，但书单还没读完：前面还有没读完的主读'   // i18n-ignore

/** 这本书（或它的替换版本）在哪些书单条目里是备选（还没改用）：[{ listId, listName, itemId, itemTitle, backupId, note }]。 */
export function backupsWithBook(bookId) {
  const out = []
  for (const l of listLists()) for (const it of l.items) for (const b of it.backups ?? []) {
    if (holds(b, bookId)) out.push({ listId: l.id, listName: l.name, itemId: it.id, itemTitle: it.title, backupId: b.id, note: b.note })
  }
  return out
}

/** 读完这本书时全部读完了的书单（它是主读的那些）：[{ id, name }]，读完小结里祝贺用。 */
export const listsDoneWith = bookId => listsWithBook(bookId).filter(x => x.allDone && x.position).map(x => ({ id: x.id, name: x.name }))

/**
 * 这本书在书单里算哪一条：整本的条目（主书或替换版本）优先；只有分册时，先认当前位置所在的那一段，
 * 再认这一遍最近读完的那一段，都没有就认第一段（不能认最后一段：读甲的时候会直接跳过乙推荐丙）。
 */
function whereInList(l, bookId, key, at) {
  const whole = l.items.findIndex(x => !x.part && holds(x, bookId))
  if (whole >= 0) return whole
  const parts = l.items.map((x, i) => [x, i]).filter(([x]) => x.part && x.bookId === bookId)
  if (!parts.length) return -1
  const inside = parts.find(([x]) => at != null && at >= x.part.from && at <= x.part.end)
  if (inside) return inside[1]
  const done = parts.filter(([x]) => x.part.runs?.[key]?.done).sort(([a], [b]) => b.part.runs[key].done.at.localeCompare(a.part.runs[key].done.at))[0]
  return (done ?? parts[0])[1]
}

/**
 * 读完时问下一本：这本书（或它的某个分册 itemId）所在的书单里，第一个有下一本的
 * { listId, listName, title, bookId, inLibrary, section?, bookTitle?, part? }；没有则 null。
 * 下一本是分册时 part 为真、bookTitle 是合集的书名、section 是打开时要跳到的节。
 */
export function nextBookInLists(bookId, itemId) {
  const l = listsWithBook(bookId, { itemId }).find(x => x.next)
  if (!l) return null
  const n = l.next
  return {
    listId: l.id, listName: l.name, title: n.title, bookId: n.inLibrary ? n.bookId : null, inLibrary: !!n.inLibrary,
    ...(n.part && { part: true, bookTitle: n.bookTitle ?? n.part.bookTitle }), ...(n.section != null && { section: n.section }),
  }
}

// 书从书库里移走时不删它的标签：可能只是暂时挪开，放回来（同名同大小）会沿用原来的 id。
export const READ_STATUS_LABEL = { unread: '未读', reading: '在读', finished: '读完', shelved: '搁置', missing: '不在书库' }
