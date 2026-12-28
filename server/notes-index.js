// 跨书记忆（1.5）：把所有书里「人写下的东西」汇成一个索引——批注串、侧栏对话、笔记、学习摘要、术语、长期记忆。
// A. 跨书检索：MCP 工具 search_notes 和复习页「搜我所有的笔记」都走 searchNotes()。
//    检索复用 search.js 的 BookIndex（BM25 词法 + 向量，RRF 融合）。向量按「条目 id + 内容哈希」增量缓存在
//    数据目录的 notes-vectors.json；首次建向量要好一阵，所以只在后台补，检索不等它（模型还没加载好时纯词法）。
//    store 的 change 事件把那本书标脏，下次检索时只重建脏的书。
// B. 跨书联想：crossLinks() 拿别的书里的术语（term + aliases）和记忆的 triggers 当词表，扫一段文字（终端发言、
//    阅读器消息、新章节正文），命中的词在别的书里有用户的批注串 / 记忆 / 术语定义时附一行 [跨书联想]。不调用模型。
// 思路借鉴 nocturne_memory 的 glossary（关键词 → 条目的自动互链，词表按指纹懒重建）和 search（词法 + 向量），代码自写。
// 防剧透：书 Y 的条目只给 section <= knownFurthest(Y) 的；这本书设了「我不怕剧透」或关了全局防剧透时不限；没有 section 的照给。
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { BookIndex, tokenize } from './search.js'
import { embeddingEnabled, embeddingModel, embeddingReady, embedPassages, embedQuery, warmEmbedding } from './embed.js'
import * as store from './store.js'
import { getBook, listBooks } from './library.js'
import { listTerms } from './knowledge.js'
import { getBookSummary, listMemories, MEMORY_KINDS } from './memory.js'
import { recordTrigger, recordUse } from './memory-usage.js'
import { spoilerOk } from './shelf.js'
import { getSettings } from './settings.js'
import { T } from './i18n.js'
import { LABELS } from './backends.js'
import { duoOn, NAMES, speakerOf } from './speakers.js'

export const SOURCES = { annotation: '批注', chat: '对话', note: '笔记', summary: '学习摘要', term: '术语', memory: '记忆' }

const EMBED_CHARS = 300        // 算向量时每条只取前面这么多字（越长越慢；批注串的要点多在开头）
const BATCH = 16               // 后台补向量每轮取几条；一条一条算（成批算时 onnx 会把事件循环占住近 1 秒），条与条之间让一让
const QUERY_WAIT_MS = 800      // 查询向量最多等这么久（后台正在补向量时模型被占着），等不到这次就只走词法
const RETRY_MS = 10 * 60000    // 补向量出错后多久再试
const VEC_FILE = 'notes-vectors.json'

const who = a => a === 'claude' ? 'Claude' : '用户'
// 双伴读开着时分得清是 Claude 还是 Gemini 写的（开关变了，重建索引时跟着变）
const aiName = x => x.participant?.name || (duoOn() || x.by ? LABELS[speakerOf(x)] : 'Claude')
const whoWrote = x => (x.author ?? x.role) === 'claude' ? aiName(x) : '用户'
const normAuthor = a => a === 'claude' ? 'claude' : 'user'
const hash = s => createHash('sha1').update(s).digest('hex').slice(0, 16)
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim()
const clip = (s, n) => { s = oneLine(s); return [...s].length > n ? [...s].slice(0, n).join('') + '…' : s }

// ---------- 条目 ----------
// entry = { id, source, bookId, section, author, authors: Set, at, text, hash, ref }
// ref 给前端跳转用：批注 { ann, quote }、对话 { msg, quote }、术语 { term, quote }

function entry(e) {
  e.hash = hash(e.text.slice(0, EMBED_CHARS))
  return e
}

function bookEntries(bookId) {
  const out = [], threads = []
  for (const a of store.listAnnotations(bookId)) {
    const replies = a.replies ?? []
    const lines = [`「${a.quote ?? ''}」`]
    if (a.note) lines.push(`${whoWrote(a)}批注：${a.note}`)
    for (const r of replies) if (r.text) lines.push(`${whoWrote(r)}：${r.text}`)
    const authors = new Set([normAuthor(a.author), ...replies.filter(r => r.text).map(r => normAuthor(r.author))])
    const at = [a.createdAt, ...replies.map(r => r.at)].filter(Boolean).sort().at(-1) ?? a.createdAt
    out.push(entry({ id: `ann:${bookId}:${a.id}`, source: 'annotation', bookId, section: a.section ?? null, author: normAuthor(a.author), by: a.author === 'claude' ? aiName(a) : undefined, authors, at, text: lines.join('\n'), ref: { ann: a.id, quote: a.quote ?? '' } }))
    // 跨书联想的证据：用户参与过的批注串（用户自己划的线 / 写的批注 / 在讨论里说过话）
    const mine = a.author === 'me'
    const userReplies = replies.filter(r => r.author !== 'claude' && r.text).map(r => r.text)
    if (mine || userReplies.length) threads.push({ id: a.id, section: a.section ?? null, at, quote: mine ? a.quote ?? '' : '', note: mine ? a.note ?? '' : '', replies: userReplies })
  }
  // 侧栏对话：用户一句 + 紧随的 Claude 回复算一条；前面没有用户发言的 Claude 消息（主动说的话）单独一条
  let cur = null
  const flush = () => { if (cur) out.push(entry(cur)); cur = null }
  for (const m of store.listMessages(bookId)) {
    if (!m.text) continue
    if (m.role === 'user') {
      flush()
      cur = { id: `chat:${bookId}:${m.id}`, source: 'chat', bookId, section: m.section ?? null, author: 'user', authors: new Set(['user']), at: m.at, text: `用户：${m.quote ? `（选中「${m.quote}」）` : ''}${m.text}`, ref: { msg: m.id, quote: m.quote ?? '' } }
    } else if (m.role === 'claude') {
      if (!cur) cur = { id: `chat:${bookId}:${m.id}`, source: 'chat', bookId, section: m.section ?? null, author: 'claude', authors: new Set(), at: m.at, text: '', ref: { msg: m.id, quote: '' } }
      cur.text += `${cur.text ? '\n' : ''}${aiName(m)}：${m.text}`
      cur.authors.add('claude')
      if (cur.section == null) cur.section = m.section ?? null
    }
  }
  flush()
  for (const n of store.listNotes(bookId)) {
    if (!n.content && !n.title) continue
    out.push(entry({ id: `note:${bookId}:${n.id}`, source: 'note', bookId, section: null, author: normAuthor(n.author), by: n.author === 'claude' ? aiName(n) : undefined, authors: new Set([normAuthor(n.author)]), at: n.updatedAt ?? n.createdAt, text: `${n.title ? `${n.title}\n` : ''}${n.content ?? ''}`, ref: {} }))
  }
  const sum = getBookSummary(bookId)
  if (sum?.content) out.push(entry({ id: `sum:${bookId}`, source: 'summary', bookId, section: sum.upto ?? null, author: 'claude', authors: new Set(['claude']), at: sum.updatedAt, text: sum.content, ref: {} }))
  const terms = listTerms(bookId)
  for (const t of terms) {
    out.push(entry({ id: `term:${bookId}:${t.id}`, source: 'term', bookId, section: t.section ?? null, author: 'claude', authors: new Set(['claude']), at: t.updatedAt ?? t.createdAt, text: `${t.term}${t.aliases?.length ? `（${t.aliases.join('、')}）` : ''}：${t.definition ?? ''}${t.quote ? `\n原文：「${t.quote}」` : ''}`, ref: { term: t.id, quote: t.quote ?? '' } }))
  }
  return { entries: out, threads, terms }
}

/** 还在用的记忆（W2 加了软删除 deletedAt，有就跳过；没有这个字段的老条目照常用）。 */
const liveMemories = () => listMemories().filter(m => m && !m.deletedAt && m.content)
const memFingerprint = list => hash(JSON.stringify(list.map(m => [m.id, m.content, m.kind, m.section, m.bookId, m.triggers ?? null])))

function memoryEntries(list) {
  return list.map(m => entry({
    id: `mem:${m.id}`, source: 'memory', bookId: m.bookId ?? null, section: m.bookId ? m.section ?? null : null, author: 'claude', authors: new Set(['claude']),
    at: m.updatedAt ?? m.createdAt, text: `[${MEMORY_KINDS[m.kind] ?? m.kind}] ${m.content}`, ref: {}, mem: m,
  }))
}

// ---------- 索引状态 ----------

const books = new Map()   // bookId -> { entries, threads, terms }
const dirty = new Set()
let bookIds = null        // 上次看到的书 id（逗号连起来比较）
let bookList = [], bookIdsAt = 0
let mem = { fp: null, entries: [], list: [] }
let index = null, indexEntries = [], indexStale = true, vectorsStale = true
let vocabCache = null
let stats = { builds: 0, lastBuildMs: 0 }

const WATCH = new Set(['annotation', 'annotation-deleted', 'message', 'note', 'term', 'summary'])
store.events.on('change', e => {
  if (e?.bookId && WATCH.has(e.type)) { dirty.add(e.bookId); if (e.type === 'term') vocabCache = null }
  if (e?.type === 'memory') mem.fp = null
})

let duoBuilt = false
function ensure() {
  const t0 = Date.now()
  let changed = false
  // 书库里有哪些书：listBooks 要给每本书算摘要，几十毫秒，所以最多 5 秒看一次（书库本身也是 30 秒扫一次）
  if (!bookIds || Date.now() - bookIdsAt > 5000) { bookList = listBooks().map(b => b.id); bookIdsAt = Date.now() }
  const ids = bookList
  const key = ids.join(',')
  if (key !== bookIds) {
    for (const id of books.keys()) if (!ids.includes(id)) books.delete(id)
    for (const id of ids) if (!books.has(id)) dirty.add(id)
    bookIds = key
    vocabCache = null
    changed = true
  }
  if (duoOn() !== duoBuilt) { duoBuilt = duoOn(); for (const id of ids) dirty.add(id) }   // 署名变了，全部重建
  for (const id of dirty) {
    if (ids.includes(id)) books.set(id, bookEntries(id))
    changed = true
  }
  if (dirty.size) vocabCache = null
  dirty.clear()
  const list = liveMemories()
  const fp = memFingerprint(list)
  if (fp !== mem.fp) { mem = { fp, entries: memoryEntries(list), list }; changed = true; vocabCache = null }
  if (changed || indexStale) {
    indexEntries = [...[...books.values()].flatMap(b => b.entries), ...mem.entries]
    index = new BookIndex(indexEntries.map(e => ({ section: e.section, text: e.text, entry: e })))
    indexStale = false
    vectorsStale = true
    stats = { builds: stats.builds + 1, lastBuildMs: Date.now() - t0, entries: indexEntries.length }
  }
  if (vectorsStale) {
    const vecs = loadVectors()
    if (embeddingEnabled() && vecs.size) {
      index.vectors = indexEntries.map(e => { const v = vecs.get(e.id); return v && v.h === e.hash ? v.v : null })
      if (!index.vectors.some(Boolean)) index.vectors = null
    } else index.vectors = null
    vectorsStale = false
  }
}

// ---------- 向量缓存（数据目录下单独一个文件，不改已有文件） ----------

let vectors = null           // Map id -> { h, v: Float32Array }
let saveTimer = null
let backfilling = null, backfillError = null, backfillFailedAt = 0

function loadVectors() {
  if (vectors) return vectors
  vectors = new Map()
  try {
    const raw = JSON.parse(fs.readFileSync(store.dataFile(VEC_FILE), 'utf8'))
    if (raw.model === embeddingModel()) {
      for (const [id, [h, b64]] of Object.entries(raw.items ?? {})) {
        const buf = Buffer.from(b64, 'base64')
        vectors.set(id, { h, v: new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)) })
      }
    }
  } catch { /* 第一次用 */ }
  return vectors
}

// 补向量期间最多 30 秒存一次（整个文件重写，几 MB），补完再存一次
function saveVectorsSoon() {
  if (saveTimer) return
  saveTimer = setTimeout(saveVectors, 30000)
  saveTimer.unref?.()
}

export function saveVectors() {
  clearTimeout(saveTimer)
  saveTimer = null
  if (!vectors) return
  // 已不在索引里的条目（删掉的批注、改过的内容的旧版）顺手清掉；没扫到的书（书库暂时找不到）的留着，
  // 除非这本书的数据目录也没了（书和记录都删了，留着只会让缓存越来越大）
  const live = new Set(indexEntries.map(e => e.id))
  const known = new Set(books.keys())
  const gone = new Map()
  const isGone = bookId => { if (!gone.has(bookId)) gone.set(bookId, !fs.existsSync(store.bookDir(bookId))); return gone.get(bookId) }
  const items = {}
  for (const [id, { h, v }] of vectors) {
    const bookId = id.startsWith('mem:') ? null : id.split(':')[1]
    if (!live.has(id) && (bookId == null || known.has(bookId) || isGone(bookId))) continue
    items[id] = [h, Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')]
  }
  const file = store.dataFile(VEC_FILE)
  fs.writeFileSync(file + '.tmp', JSON.stringify({ model: embeddingModel(), items }))
  fs.renameSync(file + '.tmp', file)
}
process.on('exit', () => { if (saveTimer) try { saveVectors() } catch { /* 退出时写不了就下次再补 */ } })
// 服务按 Ctrl+C / 被停掉时 index.js 直接 process.exit，也会走到上面的 exit

const missingVectors = () => { const vecs = loadVectors(); return indexEntries.filter(e => vecs.get(e.id)?.h !== e.hash) }

/** 后台补向量：每批 BATCH 条，补完一批就能用上；检索不等它。 */
export function backfillVectors() {
  if (!embeddingEnabled() || backfilling) return backfilling
  if (backfillError && Date.now() - backfillFailedAt < RETRY_MS) return null
  backfilling = (async () => {
    try {
      for (;;) {
        ensure()
        const todo = missingVectors().slice(0, BATCH)
        if (!todo.length) break
        for (const e of todo) {
          const [v] = await embedPassages([e.text.slice(0, EMBED_CHARS)])
          vectors.set(e.id, { h: e.hash, v })
          await new Promise(r => setTimeout(r, 15))
        }
        vectorsStale = true
        saveVectorsSoon()
      }
      backfillError = null
      saveVectors()
    } catch (e) {
      backfillError = e.message
      backfillFailedAt = Date.now()
      console.error(`[跨书检索] 补向量失败：${e.message}`)
    } finally { backfilling = null }
  })()
  return backfilling
}

// ---------- 防剧透 ----------

function limiter() {
  const guard = getSettings().spoilerGuard !== false
  const cache = new Map()
  return bookId => {
    if (!bookId || !guard) return Infinity
    if (!cache.has(bookId)) cache.set(bookId, spoilerOk(bookId) ? Infinity : store.knownFurthest(store.getState(bookId)) ?? Infinity)
    return cache.get(bookId)
  }
}
const visibleWith = limit => e => e.section == null || e.section <= limit(e.bookId)

// ---------- A. 检索 ----------

/**
 * 跨书检索。
 * @returns {{ results: entry[], usedVector: boolean, pendingVectors: number, total: number }}
 */
export async function searchNotes(query, { bookId, excludeBook, sources, author, topK = 8 } = {}) {
  const t0 = Date.now()
  ensure()
  const t1 = Date.now()
  const visible = visibleWith(limiter())
  const src = sources?.length ? new Set(sources) : null
  const allow = c => {
    const e = c.entry
    return (!bookId || e.bookId === bookId) && (!excludeBook || e.bookId !== excludeBook) && (!src || src.has(e.source)) && (!author || e.authors.has(author)) && visible(e)
  }
  let mode = 'lexical', queryVector = null
  if (embeddingEnabled()) {
    if (missingVectors().length) backfillVectors()
    if (!embeddingReady()) warmEmbedding()
    else if (index.vectors) {
      let timer
      queryVector = await Promise.race([
        embedQuery(query).catch(() => null),
        new Promise(r => { timer = setTimeout(() => r(null), QUERY_WAIT_MS) }),
      ])
      clearTimeout(timer)
      if (queryVector) mode = 'hybrid'
    }
  }
  const t2 = Date.now()
  const { results } = await index.search(query, { allow, topK: Math.max(topK * 2, 20), mode, queryVector })
  // 中文按单字、两字也会命中（「格式塔」里的「格式」），向量又总能给出「意思相近」的候选。所以分三档，档内按融合分数：
  // 整个查询词（多个词时每个词）都出现的 > 至少沾上一个查询词（中文取两字词）的 > 一个都不沾的
  const words = oneLine(query).toLowerCase().split(' ').filter(Boolean)
  const toks = new Set(tokenize(query).filter(t => t.length > 1 || !/\p{Script=Han}/u.test(t)))
  const tier = e => {
    const low = e.text.toLowerCase()
    if (words.every(w => low.includes(w))) return 2
    for (const t of toks) if (low.includes(t)) return 1
    return toks.size ? 0 : 1
  }
  const ranked = results.map((r, i) => ({ e: r.entry, via: r.via, i, tier: tier(r.entry) }))
    .sort((a, b) => (b.tier - a.tier) || a.i - b.i).slice(0, topK)
  recordUse(ranked.filter(r => r.e.source === 'memory' && r.e.mem?.id).map(r => r.e.mem.id), 'search')   // 记忆被检索到 = 用到（MCP search_notes、复习页搜索共用这里）
  return {
    results: ranked.map(r => ({ ...r.e, via: r.via })), usedVector: mode === 'hybrid', pendingVectors: embeddingEnabled() ? missingVectors().length : 0, total: indexEntries.length,
    ms: { index: t1 - t0, queryVector: t2 - t1, search: Date.now() - t2 },
  }
}

/** 一条的完整内容（防剧透照样管）。 */
export function getNote(id) {
  ensure()
  const e = indexEntries.find(x => x.id === id)
  if (!e || !visibleWith(limiter())(e)) return null
  return e
}

export const indexStats = () => ({ ...stats, vectors: vectors?.size ?? 0, backfilling: !!backfilling, backfillError })

// ---------- 显示 ----------

const bookTitle = id => getBook(id)?.meta?.title ?? null
const isPdf = id => getBook(id)?.meta?.format === 'pdf'
export const whereOf = (bookId, section) => section == null ? '' : isPdf(bookId) ? `第${section}页` : `第${section}节`

/** 片段：查询词第一次出现的地方前后取一段，约 maxLen 字。 */
export function snippet(text, query, maxLen = 130) {
  const flat = oneLine(text)
  const low = flat.toLowerCase()
  const q = oneLine(query).toLowerCase()
  let pos = q ? low.indexOf(q) : -1
  if (pos < 0) {
    const toks = [...new Set([...q.split(/\s+/), ...tokenize(q)])].filter(Boolean).sort((a, b) => b.length - a.length)
    for (const t of toks) { const p = low.indexOf(t); if (p >= 0) { pos = p; break } }
  }
  if (flat.length <= maxLen) return flat
  const start = pos < 0 ? 0 : Math.max(0, Math.min(pos - 30, flat.length - maxLen))
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + maxLen)}${start + maxLen < flat.length ? '…' : ''}`
}

const authorLabel = e => duoOn() ? duoLabel(e) : e.source === 'chat' ? (e.authors.has('user') ? '用户和Claude' : 'Claude') : who(e.author === 'claude' ? 'claude' : 'me')

// 学习摘要、术语、记忆不分是哪位写的
const duoLabel = e => e.source === 'chat' ? [e.authors.has('user') && '用户', ...Object.values(NAMES).filter(n => new RegExp(`(^|\\n)${n}：`).test(e.text))].filter(Boolean).join('和')
  : e.author !== 'claude' ? '用户' : e.by ?? '伴读'

/** 给 Claude 看的一条的标题行：书名 + 位置 + 来源 + 作者 + 日期 + id。 */
export function headLine(e) {
  const where = e.bookId ? `《${bookTitle(e.bookId) ?? '已移除的书'}》${whereOf(e.bookId, e.section)}` : '全局'
  return `${where} · ${SOURCES[e.source]}（${authorLabel(e)}）· ${String(e.at ?? '').slice(0, 10)} · id=${e.id}`
}

/** 给 MCP 的检索结果文字，总字符预算约 budget。 */
export function formatResults(results, query, { budget = 3000 } = {}) {
  const out = []
  let used = 0
  for (const e of results) {
    const block = `[${out.length + 1}] ${headLine(e)}\n    ${snippet(e.text, query)}`
    if (used + block.length > budget && out.length) break
    out.push(block)
    used += block.length + 2
  }
  return { text: out.join('\n\n'), shown: out.length }
}

/** 给阅读器（复习页）的一条。 */
// 索引正文里给 Claude 看的「用户批注：」「Claude：」这类标签，显示给用户时换成界面语言（中文界面不变）
const displayLabels = t => T('我') === '我' ? t : t.replace(duoOn() ? /(^|\n|…)(用户|Claude|Gemini)(批注)?：/g : /(^|\n|…)(用户|Claude)(批注)?：/g, (_, pre, who, ann) => `${pre}${who === '用户' ? T('我') : who}${ann ? ` · ${T('批注')}` : ''}${T('：')}`)

export function toClient(e, query) {
  return {
    id: e.id, source: e.source, bookId: e.bookId, bookTitle: e.bookId ? bookTitle(e.bookId) : null, format: e.bookId ? getBook(e.bookId)?.meta?.format ?? null : null,
    section: e.section, author: e.source === 'chat' ? 'both' : e.author, at: e.at, snippet: displayLabels(snippet(e.text, query, 150)), ref: e.ref, kind: e.mem?.kind ?? undefined,
  }
}

// ---------- B. 跨书联想 ----------

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 中日韩词 ≥2 字（按子串）；拉丁词 ≥3 个字母（按词边界、不分大小写；边界只看拉丁字母和数字，「的Glassy Effect和」也算）。 */
function makeWord(raw) {
  const word = oneLine(raw)
  if (!word) return null
  if (CJK.test(word)) return [...word].length >= 2 ? { word, key: word.toLowerCase(), cjk: true } : null
  if ((word.match(/\p{L}/gu) ?? []).length < 3) return null
  return { word, key: word.toLowerCase(), cjk: false, re: new RegExp(`(?<![\\p{Script=Latin}\\p{N}_])${escRe(word)}(?![\\p{Script=Latin}\\p{N}_])`, 'iu') }
}
const hits = (w, text, low) => w.cjk ? low.includes(w.key) : w.re.test(text)

/** 词表：所有书的术语（term + aliases）+ 记忆的 triggers。 */
function vocab() {
  ensure()
  if (vocabCache) return vocabCache
  const map = new Map()   // key -> { w, terms: [{ bookId, term }], memories: [m] }
  const add = (raw, fn) => {
    const w = makeWord(raw)
    if (!w) return
    let slot = map.get(w.key)
    if (!slot) map.set(w.key, slot = { w, terms: [], memories: [] })
    fn(slot)
  }
  for (const [bookId, b] of books) for (const t of b.terms) for (const raw of [t.term, ...(t.aliases ?? [])]) add(raw, s => { if (!s.terms.some(x => x.term === t)) s.terms.push({ bookId, term: t }) })
  for (const m of mem.list) for (const raw of Array.isArray(m.triggers) ? m.triggers : []) add(raw, s => s.memories.push(m))
  return vocabCache = [...map.values()].sort((a, b) => b.w.key.length - a.w.key.length)
}

const COOLDOWN_MS = 3 * 3600e3
const MAX_LINES = 2
const MAX_CHARS = 300
const cooldown = new Map()   // `词|目标` -> 上次附上的时间
const memo = new Map()       // 同一条收件箱消息会被轮询好几次：算一次，之后原样给

/** 在 s 里找 w，取它前后一小段。 */
function around(s, w, n = 50) {
  const flat = oneLine(s)
  const p = flat.toLowerCase().indexOf(w.key)
  if (p < 0 || flat.length <= n) return clip(flat, n)
  const start = Math.max(0, Math.min(p - 15, flat.length - n))
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + n)}${start + n < flat.length ? '…' : ''}`
}

function candidates(slot, curBook, limit) {
  const { w } = slot
  const out = []
  for (const [bookId, b] of books) {
    if (bookId === curBook) continue
    const max = limit(bookId)
    // 用户自己写过的话（批注 / 讨论里说过）最优先；其次这本书的术语定义；只划了线、没写字的最后（划线原文里碰巧出现这个词，常常不是在讲这个概念）
    let best = null
    for (const t of b.threads) {
      if (t.section != null && t.section > max) continue
      let score = 0, kind, text
      const r = t.replies.find(x => hits(w, x, x.toLowerCase()))
      if (t.note && hits(w, t.note, t.note.toLowerCase())) { score = 3; kind = 'note'; text = t.note }
      else if (r) { score = 3; kind = 'reply'; text = r }
      else if (t.quote && hits(w, t.quote, t.quote.toLowerCase())) { score = 1.5; kind = 'quote'; text = t.quote }
      if (!score) continue
      if (!best || score > best.score || (score === best.score && t.at > best.at)) best = { score, at: t.at, kind, text, bookId, section: t.section, id: `ann:${bookId}:${t.id}` }
    }
    if (best) out.push({ ...best, target: bookId })
    // 其次是这本书术语表里的定义
    const term = slot.terms.find(x => x.bookId === bookId && (x.term.section == null || x.term.section <= max))
    if (term) out.push({ score: 2, at: term.term.updatedAt ?? '', kind: 'term', text: term.term.definition ?? '', bookId, section: term.term.section ?? null, id: `term:${bookId}:${term.term.id}`, target: bookId })
  }
  for (const m of slot.memories) {
    if (m.bookId && m.bookId === curBook) continue
    if (m.bookId && m.section != null && m.section > limit(m.bookId)) continue
    out.push({ score: 2.5, at: m.updatedAt ?? m.createdAt ?? '', kind: 'memory', text: m.content, bookId: m.bookId ?? null, section: null, id: `mem:${m.id}`, target: `mem:${m.id}` })
  }
  return out.sort((a, b) => b.score - a.score || String(b.at).localeCompare(String(a.at)))
}

function linkLine(w, c) {
  const book = c.bookId ? `《${bookTitle(c.bookId) ?? '已移除的书'}》` : ''
  const where = c.bookId && c.section != null ? (isPdf(c.bookId) ? `第 ${c.section} 页` : `第 ${c.section} 节`) : ''
  const head = `[跨书联想] 「${w.word}」——`
  const tail = `〔${c.id}〕`
  if (c.kind === 'memory') return `${head}你以前的记忆${book ? `（${book}）` : ''}：${clip(c.text, 70)}${tail}`
  if (c.kind === 'term') return `${head}${book}的术语${where ? `（${where}）` : ''}：${clip(c.text, 60)}${tail}`
  const verb = c.kind === 'note' ? '你批注过' : c.kind === 'reply' ? '你在批注讨论里说过' : '你划过线'
  return `${head}${book}${where}，${verb}：「${around(c.text, w)}」${tail}`
}

/**
 * 跨书联想：扫一段文字（可以是几段，按顺序拼起来），返回要附上的几行（没有就是空串）。
 * @param {string[]|string} texts
 * @param {{ bookId?: string|null, key?: string, now?: number }} opts  bookId 当前这本书（它自己的词不算跨书）；key 同一条消息重复取时给同样的结果
 */
export function crossLinks(texts, { bookId = null, key, now = Date.now() } = {}) {
  if (getSettings().memory?.crossLinks === false) return ''
  // 同一条消息重复取时给同样的结果；当前书或记忆变了就重算
  if (key) { ensure(); key = `${key}|${bookId ?? ''}|${mem.fp}` }
  if (key && memo.has(key)) return memo.get(key)
  const text = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).map(String).join('\n')
  let lines = []
  if (text.trim()) {
    const low = text.toLowerCase()
    const limit = limiter()
    const found = vocab().filter(s => hits(s.w, text, low))
    // 短词被更长的命中词包住（「格式塔」在「格式塔原理」里）就不单算
    const kept = found.filter(s => !found.some(o => o !== s && o.w.key.length > s.w.key.length && o.w.key.includes(s.w.key)))
    for (const s of kept) if (s.memories.length) recordTrigger(s.memories.map(m => m.id), s.w.word)   // 触发词命中（不管最后有没有附上这一行）
    let used = 0
    const targets = new Set(), usedIds = new Set()
    for (const slot of kept) {
      if (lines.length >= MAX_LINES) break
      // 同一条证据不重复用；证据一样好时，两行尽量指向不同的书
      const cands = candidates(slot, bookId, limit).filter(c => !usedIds.has(c.id))
        .sort((a, b) => b.score - a.score || targets.has(a.target) - targets.has(b.target))
      for (const c of cands) {
        const ck = `${slot.w.key}|${c.target}`
        if (now - (cooldown.get(ck) ?? -Infinity) < COOLDOWN_MS) continue
        const line = linkLine(slot.w, c)
        if (used + line.length > MAX_CHARS) continue
        lines.push(line)
        used += line.length
        targets.add(c.target)
        usedIds.add(c.id)
        if (c.kind === 'memory') recordUse(c.id.slice(4), 'link')
        cooldown.set(ck, now)
        if (cooldown.size > 2000) for (const [k, t] of cooldown) if (now - t >= COOLDOWN_MS) cooldown.delete(k)
        break
      }
    }
  }
  const out = lines.join('\n')
  if (key) {
    memo.set(key, out)
    if (memo.size > 300) memo.delete(memo.keys().next().value)
  }
  return out
}

/** 测试用：清掉冷却和缓存的结果。 */
export function resetCrossLinks() { cooldown.clear(); memo.clear() }
