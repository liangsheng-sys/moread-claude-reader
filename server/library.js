// 书库：扫描目录、后台解析 / 建索引、按需加载。
import { EPS, reachOf } from './read-pos.js'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { childJobs } from './child-job.js'
import { needsConvert, CONVERT_FORMATS, convertToEpub } from './convert.js'
import { chunkSections, BookIndex } from './search.js'
import { embeddingEnabled, embedPassages } from './embed.js'
import { bookDir, dataFile, events, flushAll, getState, load, readingInfo, save } from './store.js'
import { isComic } from './comic-map.js'
import { bookKind, bookTags, kindChosen, looksLikeFiction, spoilerOk } from './shelf.js'
import { recordError } from './errors.js'
import { bookEta } from './eta.js'
import { loadOcr, loadOrders, manualFor, ocrPageText, ocrStatus, OCR_ENGINE } from './ocr.js'
import { OCR_LAYOUT, remapQuote } from './ocr-layout.js'
import { oldGb, extractBook } from './extract.js'
import { comicImages } from './comic.js'
import { T } from './i18n.js'

const EXTRACT_VERSION = 2
// EPUB 单独升到 3（1.3.1）：修好只有 toc.ncx 的书读不出目录。只重新解析 EPUB，PDF 不动（重新解析 PDF 很慢，扫描版还要并 OCR）
const EPUB_VERSION = 3
const versionFor = format => format === 'epub' ? EPUB_VERSION : EXTRACT_VERSION
// 书名 / 作者：PDF 自带的信息常常是制作软件的名字（超星的「ssreader」、Word 的文件名……），
// 这种就改用文件名。z-library 式文件名「书名 (作者) (z-library.sk, …)」拆成书名和作者。
const JUNK = /^(ssreader|pdg\S*|untitled|unknown|anonymous|admin(istrator)?|user|无标题|未命名|microsoft word\b.*|.*\.(docx?|pdf|indd|tiff?|jpe?g|txt)|[\d\s_-]+)$/i
const junk = s => !s?.trim() || JUNK.test(s.trim())
export function parseFileName(file) {
  let name = path.basename(file, path.extname(file)).replace(/\s*\((z-library|z-lib|1lib)[^()]*\)\s*$/i, '').trim()
  let author = ''
  // 末尾的一对括号（可能嵌套）是作者
  if (/[)）]$/.test(name)) {
    let depth = 0
    for (let i = name.length - 1; i >= 0; i--) {
      const c = name[i]
      if (c === ')' || c === '）') depth++
      else if ((c === '(' || c === '（') && --depth === 0) {
        if (i > 0) { author = name.slice(i + 1, -1).trim(); name = name.slice(0, i).trim() }
        break
      }
    }
  }
  return { title: name.replace(/_/g, ' ').replace(/\s{2,}/g, ' '), author }
}
function fixTitle(meta, file) {
  const fromFile = parseFileName(file)
  const before = `${meta.title}|${meta.author}`
  if (junk(meta.title) || /z-library|z-lib\.|1lib\./i.test(meta.title)) meta.title = fromFile.title
  if (junk(meta.author)) meta.author = fromFile.author
  return before !== `${meta.title}|${meta.author}`
}

// 重建的目录（Claude 根据书里印的目录页生成，或以后用户手动改）存在 toc.json，原目录留在 meta.tocOriginal。
// 只要 meta 被重新加载或重新解析，就再套一次，保证所有地方（阅读器、章节划分、Claude 的工具）用的是同一份目录。
const tocPath = id => path.join(bookDir(id), 'toc.json')
export const loadTocOverride = id => { try { return JSON.parse(fs.readFileSync(tocPath(id), 'utf8')) } catch { return null } }
function applyToc(id, meta) {
  if (!meta) return meta
  if (!meta.tocOriginal) meta.tocOriginal = meta.toc
  const o = loadTocOverride(id)
  meta.toc = o?.entries?.length ? o.entries : meta.tocOriginal
  meta.tocSource = o?.entries?.length ? o.source : 'book'
  return meta
}
/** 保存重建的目录；entries 为空则恢复书自带的目录。 */
export function setTocOverride(id, entries, source = 'claude') {
  const book = books.get(id)
  if (!book?.meta) return null
  if (entries?.length) fs.writeFileSync(tocPath(id), JSON.stringify({ source, entries, createdAt: new Date().toISOString() }))
  else fs.rmSync(tocPath(id), { force: true })
  applyToc(id, book.meta)
  events.emit('change', { type: 'toc', bookId: id })
  return book.meta.toc
}

// 有可检索的文字：本来就有文字层，或者已经本机识别过
const hasText = meta => !meta.scanned || !!meta.ocr
let libraryDir = ''
const books = new Map()      // id -> { id, file, rel, size, mtime, meta, status }
const loaded = new Map()     // id -> { sections, index }
const queue = []
let working = false

export function initLibrary(dir) {
  libraryDir = dir
  fs.mkdirSync(libraryDir, { recursive: true })
}

export const getLibraryDir = () => libraryDir

/** 书库认的文件扩展名（扫描、加书共用）。 */
export const BOOK_EXT = /\.(pdf|epub|txt|md|markdown|mobi|azw3|azw|fb2|fbz|cbz|cbr|zip)$/i

/**
 * 只读地载入已知的书（data/paths.json 里、文件还在书库里的），不解析、不排队、不写文件。
 * 读书提醒的计划任务脚本（scripts/remind-tick.mjs）在阅读器没开时用它拿书名、进度、书单。
 */
export function loadKnownBooks() {
  const paths = load(null, 'paths', {})
  for (const [rel, p] of Object.entries(paths)) {
    if (!p?.id || books.has(p.id)) continue
    const file = path.join(libraryDir, ...rel.split('/'))
    let stat
    try { stat = fs.statSync(file) } catch { continue }
    let meta = null
    try { meta = JSON.parse(fs.readFileSync(path.join(bookDir(p.id), 'meta.json'), 'utf8')) } catch {}
    books.set(p.id, { id: p.id, file, rel, size: stat.size, mtime: stat.mtimeMs, born: Date.parse(p.addedAt) || stat.mtimeMs, meta, status: meta?.status ?? { stage: 'queued' } })
  }
  return books.size
}

// ---------- 书的 id ----------
// 书的 id 是阅读记录（data/books/<id>/）的钥匙，首要原则：已有的书升级后 id 一个都不能变。规则：
// - data/paths.json 记着每个路径对应的 id（存的路径保持原样）。扫描时路径比较在 Windows 上不分大小写：
//   只改了文件名大小写还是同一本书。
// - 新出现的路径如果和一个已经不在的旧路径同名同大小（movedFrom），认作挪了位置，沿用原 id。
// - 真正的新书：id 由路径算出（兼容老数据），但绝不和「用过的 id」重复——data/book-ids.json 里记着的、paths.json 里的、
//   data/books/ 下已有目录的都算用过，重复了就加盐再算。被删掉的书的 id 也不会再发给别的书。
// - 已经记着的路径（known）：服务运行中同一路径的文件大小变了、而那本书已经不在这个路径上（删掉 / 移走过），是另一本新书。
//   服务停着时同一路径的文件被换成了别的书，启动后的第一次扫描分不出来，仍沿用旧 id——这是 1.0 起就有的行为，保持不变。
// - 老数据（paths.json 出现之前）没有记录的书：只在启动后的第一次扫描里，路径算出的 id 有现成的数据目录、又没被任何记录占用时沿用。
// - 移动书文件（moveBookFile）先写 data/move-journal.json，挪完文件、映射落盘后再删；启动时按日志补完或回滚（recoverMove）。
const caseless = process.platform === 'win32'
const relKey = rel => caseless ? rel.toLowerCase() : rel
const pathId = (rel, n = 0) => createHash('sha1').update(n ? `${rel}#${n}` : rel).digest('hex').slice(0, 12)
let scannedOnce = false   // 服务启动后的第一次扫描之前为 false
const dataDirs = () => { try { return new Set(fs.readdirSync(path.dirname(bookDir('_')))) } catch { return new Set() } }
/** 在 paths 里找这个路径的记录：先找原样的，再（Windows）不分大小写地找。返回存着的那个键或 undefined。 */
function storedRel(paths, rel, keys) {
  if (paths[rel]) return rel
  const k = keys?.get(relKey(rel))
  return k && paths[k] ? k : undefined
}

export function scan(retryVectors = false) {
  const found = []
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (BOOK_EXT.test(e.name)) found.push(full)
    }
  }
  walk(libraryDir)
  const seen = new Set()
  const paths = load(null, 'paths', {})
  let pathsChanged = false
  const cold = !scannedOnce
  const journal = cold ? recoverMove(paths) : null
  if (journal?.changed) pathsChanged = true
  const relKeys = new Set(found.map(f => relKey(relOf(f))))
  const keys = new Map(Object.keys(paths).map(r => [relKey(r), r]))
  // Mac 书库可能位于区分大小写的外置卷。只在旧拼写仍解析到同一文件时沿用记录。
  const aliases = new Map()
  if (process.platform === 'darwin') {
    for (const r of Object.keys(paths)) if (!relKeys.has(r)) aliases.set(r.normalize().toLowerCase(), r)
  }
  // 用过的 id：记下来的、paths.json 里的；data/books/ 下的目录也不能发给新书（老数据例外，见上）
  // book-ids.json 是 1.2 新加的：读不出、结构不对都当不存在，从 paths 和 data/books 重建，绝不挡住启动
  const ids0 = load(null, 'book-ids', [])
  const recorded = new Set(Array.isArray(ids0) ? ids0.filter(x => typeof x === 'string' && x) : [])
  const before = Array.isArray(ids0) && recorded.size === ids0.length ? recorded.size : -1
  for (const v of Object.values(paths)) if (v?.id) recorded.add(v.id)
  const dirs = dataDirs()
  const used = new Set([...recorded, ...dirs])
  for (const file of found) {
    let rel = relOf(file)
    const stat = fs.statSync(file)
    // 只改了大小写（Windows）：把记录的键改成现在的写法，id 不变
    let sk = storedRel(paths, rel, keys)
    if (!sk && aliases.size) {
      const old = aliases.get(rel.normalize().toLowerCase())
      if (old && paths[old]) {
        const other = fs.statSync(path.join(libraryDir, old), { throwIfNoEntry: false })
        if (other?.ino === stat.ino && other.dev === stat.dev) sk = old
      }
    }
    if (sk && sk !== rel) { paths[rel] = { ...paths[sk], name: path.basename(rel) }; delete paths[sk]; keys.set(relKey(rel), rel); pathsChanged = true }
    let known = paths[rel]
    // 这个路径的记录还在、书却已经不在了（删除 / 移走过），现在同路径出现大小不同的文件：是另一本书，不沿用旧 id。
    // 服务停着时换掉的分不出来（cold），沿用旧 id（1.0 起的行为）
    let replaced = false
    if (known && !cold && known.size !== stat.size) { const p = books.get(known.id); if (!p || relKey(p.rel) !== relKey(rel)) { known = null; replaced = true } }
    const moved = known ? null : movedFrom(paths, relKeys, rel, stat.size)
    let id = known?.id ?? moved?.id
    if (!id) {
      const legacy = pathId(rel)
      id = cold && !replaced && dirs.has(legacy) && !recorded.has(legacy) ? legacy : newId(rel, used)
    }
    used.add(id); recorded.add(id)
    // 加入书库的时间：第一次见到这个路径时记下；旧记录没有的，用文件创建时间补一次；挪动位置的沿用原记录
    const addedAt = known?.addedAt ?? moved?.addedAt ?? ((known || moved) ? new Date(stat.birthtimeMs || stat.mtimeMs).toISOString() : new Date().toISOString())
    if (!known || known.size !== stat.size || known.addedAt !== addedAt) { paths[rel] = { id, size: stat.size, name: path.basename(rel), addedAt }; keys.set(relKey(rel), rel); pathsChanged = true }
    seen.add(id)
    const prev = books.get(id)
    // 文件挪了位置（比如放进分类文件夹）：沿用原来的 id，阅读记录、批注都跟着走
    if (prev && prev.rel !== rel) { prev.rel = rel; prev.file = file; events.emit('change', { type: 'book', bookId: id }) }
    if (prev && prev.size === stat.size && prev.mtime === stat.mtimeMs) {
      if (retryVectors && prev.meta && embeddingEnabled() && !prev.meta.status.vectors && hasText(prev.meta)) enqueue(id)
      continue
    }
    let meta = null
    try { meta = JSON.parse(fs.readFileSync(path.join(bookDir(id), 'meta.json'), 'utf8')) } catch {}
    const fresh = meta && meta.size === stat.size && meta.mtime === stat.mtimeMs && meta.version === versionFor(meta.format) && (!needsConvert(file) || fs.existsSync(convertedPath(id)))
    if (fresh && fixTitle(meta, file)) fs.writeFileSync(path.join(bookDir(id), 'meta.json'), JSON.stringify(meta))
    if (fresh) applyToc(id, meta)
    const book = { id, file, rel, size: stat.size, mtime: stat.mtimeMs, born: Date.parse(addedAt) || stat.mtimeMs, meta: fresh ? meta : null, status: fresh ? meta.status : { stage: 'queued' } }
    books.set(id, book)
    loaded.delete(id)
    if (fresh && meta.ocr && (meta.ocr.layout ?? 1) !== OCR_LAYOUT) upgradeOcrLayout(book)
    if (!fresh) enqueue(id)
    else if (embeddingEnabled() && !meta.status.vectors && hasText(meta)) enqueue(id)
  }
  for (const id of books.keys()) if (!seen.has(id)) { books.delete(id); loaded.delete(id) }
  scannedOnce = true
  if (pathsChanged) save(null, 'paths', paths)
  if (recorded.size !== before) save(null, 'book-ids', [...recorded])
  if (pathsChanged || recorded.size !== before) flushAll()   // id 的记录立刻落盘，崩溃也不会把发过的 id 再发一次
  journal?.done()   // 移动日志在映射落盘之后才删：恢复途中再崩溃，下次启动还能照日志再做一遍
  return listBooks()
}

// 新书的 id：由路径算出（兼容老数据），和用过的 id 重了就加盐再算
function newId(rel, used) {
  for (let n = 0; ; n++) { const id = pathId(rel, n); if (!used.has(id)) return id }
}
const relOf = file => path.relative(libraryDir, file).split(path.sep).join('/')
// 书的 id 原本由相对路径算出，挪进文件夹就会变成「另一本书」，阅读记录全丢。
// 现在记下每个路径对应的 id（data/paths.json）；新出现的路径如果和一个已经不在的旧路径同名同大小，就认作同一本书。
function movedFrom(paths, relKeys, rel, size) {
  const name = relKey(path.basename(rel))
  const gone = Object.entries(paths).filter(([r, v]) => !relKeys.has(relKey(r)) && relKey(v.name ?? '') === name && v.size === size)
  if (gone.length !== 1) return null
  const [oldRel, v] = gone[0]
  delete paths[oldRel]
  console.log(`[书库] ${oldRel} → ${rel}，沿用原来的阅读记录`)
  return v
}

// 移动书文件的日志：{ id, from, to, size, at }。先写日志，再挪文件，再改 paths.json 并落盘，最后删日志。
const journalFile = () => dataFile('move-journal.json')
const insideLibrary = rel => {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.split('/').some(x => !x || x === '.' || x === '..')) return null
  const abs = path.resolve(libraryDir, ...rel.split('/'))
  return abs.startsWith(path.resolve(libraryDir) + path.sep) ? abs : null
}
/** 日志不可信（损坏、结构不对、和现状对不上）：改名隔离，不动映射，交给正常扫描（movedFrom）去认。 */
function quarantineJournal(why) {
  const bad = dataFile(`move-journal.bad-${Date.now()}.json`)
  try { fs.renameSync(journalFile(), bad); console.warn(`[书库] 上次移动的日志不可信（${why}），已隔离到 ${path.basename(bad)}，映射不动`) } catch {}
}
/**
 * 启动后第一次扫描前：上次移动做到一半就停了（崩溃、断电）。日志先校验（id 在 paths 里、源和目标都在书库内、
 * 目标文件大小和日志一致），对得上且文件已经在新位置就补上映射；文件还在原处就当没挪（回滚，映射本来就没改）；
 * 其余情况都不信日志。返回 { changed, done }，done() 在映射落盘之后删日志。
 */
function recoverMove(paths) {
  if (!fs.existsSync(journalFile())) return null
  const done = () => fs.rmSync(journalFile(), { force: true })
  let j
  try { j = JSON.parse(fs.readFileSync(journalFile(), 'utf8')) } catch { quarantineJournal('读不出来'); return null }
  if (!j || typeof j !== 'object' || typeof j.id !== 'string' || !Number.isFinite(j.size)) { quarantineJournal('结构不对'); return null }
  const from = insideLibrary(j.from), to = insideLibrary(j.to)
  if (!from || !to) { quarantineJournal('路径不在书库里'); return null }
  const entries = Object.entries(paths).filter(([, v]) => v?.id === j.id)
  if (!entries.length) { quarantineJournal('id 不在 paths.json 里'); return null }
  const fromThere = fs.existsSync(from), toThere = fs.existsSync(to)
  if (fromThere && !toThere) return { changed: false, done }   // 还没挪：映射本来就没改，删掉日志即可
  if (fromThere || !toThere) { quarantineJournal('源和目标的文件状态对不上'); return null }
  if (fs.statSync(to).size !== j.size) { quarantineJournal('目标文件大小和日志不一致'); return null }
  const keys = new Map(Object.keys(paths).map(r => [relKey(r), r]))
  const fk = storedRel(paths, j.from, keys), tk = storedRel(paths, j.to, keys)
  // 映射已经落盘（日志还没删时崩溃）：记录已在新位置，什么都不用做
  if (tk && paths[tk]?.id === j.id && !(fk && paths[fk]?.id === j.id)) return { changed: false, done }
  // 原处的记录必须就是这本书：对不上说明日志和映射不是同一次移动，不信日志
  if (!fk || paths[fk]?.id !== j.id) { quarantineJournal('原路径的记录不是这本书'); return null }
  const entry = paths[fk]
  if (tk && paths[tk]?.id !== j.id) delete paths[tk]   // 目标处的历史记录是别的书留下的
  for (const [r] of entries) delete paths[r]
  if (tk) delete paths[tk]
  paths[j.to] = { ...entry, id: j.id, size: j.size, name: path.basename(j.to), addedAt: entry.addedAt ?? new Date().toISOString() }
  console.log(`[书库] 补完上次没做完的移动：${j.from} → ${j.to}`)
  return { changed: true, done }
}
/**
 * 把书文件挪进另一个分类文件夹（dirAbs 是已校验过的目标目录），沿用原 id：先把 paths.json 里的路径改过去，再重新扫描。
 * 返回 { ok } 或 { error }。
 */
export function bookFileCheck(book) {
  try {
    const real = fs.realpathSync(book.file), base = fs.realpathSync(libraryDir)
    const norm = x => process.platform === 'win32' ? x.toLowerCase() : x
    if (norm(real) !== norm(base) && !norm(real).startsWith(norm(base) + path.sep)) return { error: T('这个文件不在书库里，已跳过') }
    const st = fs.statSync(real)
    if (st.size !== book.size || Math.abs(st.mtimeMs - book.mtime) > 1) return { error: T('文件已被改动，请先重新扫描') }
    return { ok: true }
  } catch (e) { return { error: T('找不到这个文件，请先重新扫描') } }
}

export function moveBookFile(id, dirAbs) {
  const book = books.get(id)
  if (!book) return { error: T('书籍不存在') }
  const chk = bookFileCheck(book)
  if (chk.error) return chk
  // 后台还在用原路径读这个文件（解析排队 / 解析中、OCR 排队 / 识别中）：不挪，免得任务找不到文件或结果不完整
  if (book.status?.stage === 'queued' || book.status?.stage === 'extracting') return { error: T('这本书还在解析，等解析完再挪') }
  const ocr = ocrStatus(id)?.stage
  if (ocr === 'queued' || ocr === 'running') return { error: T('这本书正在识别文字（OCR），等识别完或暂停后再挪') }
  const dest = path.join(dirAbs, path.basename(book.file))
  if (path.resolve(dest) === path.resolve(book.file)) return { ok: true, same: true }
  if (fs.existsSync(dest)) return { error: T('目标分类里已有同名文件') }
  const oldRel = book.rel, newRel = relOf(dest)
  // 目标路径上的历史记录（以前在那儿的别的书）先清掉并落盘：日志万一丢了，挪过去的书也不会顶着那条旧记录的 id
  const paths0 = load(null, 'paths', {})
  const tk0 = storedRel(paths0, newRel, new Map(Object.keys(paths0).map(r => [relKey(r), r])))
  const stale = tk0 && paths0[tk0]?.id !== id ? [tk0, paths0[tk0]] : null
  if (stale) { delete paths0[tk0]; save(null, 'paths', paths0); flushAll() }
  // 先写日志再动文件：中途崩溃时，下次启动按日志补完映射或回滚（recoverMove）
  fs.writeFileSync(journalFile(), JSON.stringify({ id, from: oldRel, to: newRel, size: book.size, at: new Date().toISOString() }))
  try { fs.renameSync(book.file, dest) } catch (e) {
    fs.rmSync(journalFile(), { force: true })
    // 没挪成：把先清掉的那条历史记录放回去
    if (stale) { const p = load(null, 'paths', {}); if (!p[stale[0]]) { p[stale[0]] = stale[1]; save(null, 'paths', p); flushAll() } }
    return { error: T('移动失败：{reason}', { reason: e.code === 'EBUSY' || e.code === 'EPERM' ? T('文件正被占用') : e.message }) }
  }
  if (process.env.MOREAD_TEST_MOVE_CRASH) process.exit(3)   // 自检用：模拟挪完文件、映射落盘前崩溃
  const paths = load(null, 'paths', {})
  const keys = new Map(Object.keys(paths).map(r => [relKey(r), r]))
  const ok = storedRel(paths, oldRel, keys), tk = storedRel(paths, newRel, keys)
  const entry = ok && paths[ok].id === id ? paths[ok] : { id, size: book.size, name: path.basename(newRel), addedAt: new Date(book.born || Date.now()).toISOString() }
  if (ok) delete paths[ok]
  if (tk && tk !== newRel) delete paths[tk]
  paths[newRel] = { ...entry, name: path.basename(newRel) }
  save(null, 'paths', paths)
  flushAll()
  fs.rmSync(journalFile(), { force: true })
  return { ok: true }
}

/** 所在文件夹就是默认分类（书库根目录下的书没有分类）。 */
export const categoryOf = rel => rel.includes('/') ? rel.split('/').slice(0, -1).join(' / ') : ''

// ---------- 阅读状态：未读 / 在读 / 读完 / 搁置 ----------
// 参考 MoRead 的 BookReadState：手动标记的「搁置」优先，其余按进度推出。搁置后再翻页就自动回到「在读」。
export const READ_STATUS = { unread: '未读', reading: '在读', finished: '读完', shelved: '搁置' }
export function readStatus(state) {
  if (state.shelved) return 'shelved'
  if (state.finished) return 'finished'
  return state.progress ? 'reading' : 'unread'
}
export function setShelved(id, on) {
  const state = getState(id)
  state.shelved = on ? { at: new Date().toISOString() } : null
  save(id, 'state', state)
  events.emit('change', { type: 'book', bookId: id })
  return state.shelved
}

export function listBooks() {
  return [...books.values()].map(summary).sort((a, b) => (b.lastOpened ?? '').localeCompare(a.lastOpened ?? '') || a.title.localeCompare(b.title))
}

// ---------- 读完 ----------
// 读到正文结尾就算读完：书末的参考文献、索引、致谢之类不要求翻完。重翻时进度照常记录，但「已读完」不会消失；
// 用户手动开启「第 n 遍」（readings.js）后，读完记录归档进上一遍，这一遍读到结尾再标读完。
const BACK_MATTER = /^\s*(参考文献|参考书目|索引|致谢|鸣谢|注释|译名对照|术语表|出版后记|版权|bibliography|references|index|acknowledg|notes|glossary|about the author|作者简介)/i
export function endOfBody(meta) {
  if (!meta) return null
  const last = meta.sectionBase + meta.sectionCount - 1
  const tail = meta.toc.filter(t => t.section != null && t.depth === 0 && t.section > meta.sectionBase + meta.sectionCount * 0.7)
  const back = tail.find(t => BACK_MATTER.test(t.title))
  return back ? Math.max(meta.sectionBase, back.section - 1) : last
}
/** 进度变化时检查：最远位置第一次到正文结尾（EPUB 要看到最后一节的末尾，不是刚打开它），就标记读完（之后手动取消也不会被自动改回来）。 */
export function checkFinished(id, prevReach) {
  const book = books.get(id)
  const state = getState(id)
  const end = endOfBody(book?.meta)
  if (end == null || state.finished || state.furthest == null || reachOf(state) < end + 1 - EPS) return false
  if (prevReach != null && prevReach >= end + 1 - EPS) return false
  state.finished = { at: new Date().toISOString(), by: 'auto' }
  save(id, 'state', state)
  return true
}
export function setFinished(id, on) {
  const state = getState(id)
  state.finished = on ? { at: new Date().toISOString(), by: 'me' } : false
  save(id, 'state', state)
  events.emit('change', { type: 'book', bookId: id })
  return state.finished
}

export function summary(book) {
  const state = getState(book.id)
  const m = book.meta
  // 0.5.0 之前读完的书：补记一次（finished 为 false 表示用户手动取消过）
  if (state.finished === undefined && m && state.furthest != null && reachOf(state) >= endOfBody(m) + 1 - EPS) {
    state.finished = { at: state.lastActiveAt ?? state.lastOpened ?? new Date().toISOString(), by: 'auto' }
    save(book.id, 'state', state)
  }
  return {
    id: book.id,
    title: m?.title ?? path.basename(book.rel),
    author: m?.author ?? '',
    format: m?.sourceFormat ?? m?.format ?? (CONVERT_FORMATS[path.extname(book.rel).toLowerCase()] ?? path.extname(book.rel).slice(1).toLowerCase()),
    path: book.file,
    size: fileSize(book),
    coverV: book.mtime,
    sectionCount: m?.sectionCount ?? null,
    sectionBase: m?.sectionBase ?? null,
    sectionUnit: m?.sectionUnit ?? '',
    scanned: m?.scanned ?? false,
    ocr: m?.format === 'pdf' && m?.scanned ? { engine: m.ocr?.engine ?? null, ...(ocrStatus(book.id) ?? { stage: 'none' }) } : null,
    status: book.status,
    progress: state.progress,
    furthest: state.furthest,             // 这一遍读到的最远处
    reading: readingInfo(state),          // 第几遍、以前每一遍（0.14 起）
    finished: state.finished || null,
    shelved: state.shelved || null,
    readStatus: readStatus(state),
    category: categoryOf(book.rel),
    tags: bookTags(book.id),
    // 书的类型（学习 / 小说）；没设过、又像小说时给出建议（kindHint），不自动改
    kind: bookKind(book.id),
    kindHint: !isComic(m) && !kindChosen(book.id) && looksLikeFiction(m, { category: categoryOf(book.rel), tags: bookTags(book.id) }) ? 'fiction' : undefined,
    spoilerOk: spoilerOk(book.id) || undefined,
    lastOpened: state.lastOpened,
    addedAt: book.born ? new Date(book.born).toISOString() : null,
    readSeconds: Object.values(state.readingLog ?? {}).reduce((a, b) => a + b, 0),
    // 剩余阅读时间（分钟）：本章 / 全书；书库卡片用
    eta: (() => { try { const e = bookEta(book.id, m, state, m?.format); return e ? { chapterMin: Math.round(e.chapterMin * 10) / 10, bookMin: Math.round(e.bookMin), real: e.real } : null } catch { return null } })(),
  }
}

export const getBook = id => books.get(id) ?? null

/** 阅读器和 get_image 实际要读的文件：PDF / EPUB 是原文件，其他格式是导入时转出来的 converted.epub。 */
export const convertedPath = id => path.join(bookDir(id), 'converted.epub')
/** 阅读器要下载的那个文件有多大（TXT / MOBI 等是转换后的）；还没转换好就没有 */
function fileSize(book) {
  if (!needsConvert(book.file)) return book.size
  try { return fs.statSync(convertedPath(book.id)).size } catch { return undefined }
}
export function readableFile(book) {
  return needsConvert(book.file) ? convertedPath(book.id) : book.file
}
/** 阅读器要打开这本书时能不能读：{ ok: true } 或 { status, error }。转换文件丢了就重新排队转换。 */
export function readiness(book) {
  if (!needsConvert(book.file) || fs.existsSync(convertedPath(book.id))) return { ok: true }
  if (book.status?.stage === 'error') return { status: 422, error: T('这本书没能转换：{reason}', { reason: book.status.error }) }
  if (book.status?.stage === 'ready' || book.status?.stage === 'embedding') { book.meta = null; book.status = { stage: 'queued' }; enqueue(book.id) }
  return { status: 409, error: T('这本书正在转换，稍等一会儿再打开') }
}

export function currentBookId() {
  const g = load(null, 'global', {})
  return g.currentBook && books.has(g.currentBook) ? g.currentBook : null
}

function enqueue(id) {
  if (!queue.includes(id)) queue.push(id)
  if (!working && !holds.size) runQueue()
}

// 暂停解析 / 建索引（1.8）：加书时复制、上传还没完，先别开始解析新书，免得和复制抢 CPU、磁盘；
// 全部加完再统一排队。正在算向量的书在两批之间停下，正在解析的那本（在子进程里）做完这一本再停。
const holds = new Set()
let resumeWaiters = []
/** 挂起后台解析，key 用来对应 releaseProcessing。 */
export function holdProcessing(key) { holds.add(key) }
export function releaseProcessing(key) {
  if (!holds.delete(key) || holds.size) return
  for (const f of resumeWaiters.splice(0)) f()
  if (queue.length && !working) runQueue()
}
export const processingHeld = () => holds.size > 0
/** 被挂起时等到放开；没挂起时立刻返回。 */
const whenFree = () => holds.size ? new Promise(r => resumeWaiters.push(r)) : null

// 解析、转换在子进程里做（book-worker.js），闲一分钟就退出
const runBookJob = childJobs('book-worker.js', { idleMs: 60_000 })
// 坏文件可能让解析一直不返回：给个很宽的上限（正常最慢的一两分钟），免得堵住后面所有的书
const bookJob = job => runBookJob(job, { timeoutMs: 20 * 60_000 })
const comicArchive = file => /\.(?:cb[rz]|zip)$/i.test(file)
const spawnBlocked = e => e?.code === 'EPERM' || /spawn EPERM/i.test(e?.message ?? '')
async function comicJob(job, allowComicFallback = comicArchive(job.file)) {
  try { return await bookJob(job) }
  catch (e) {
    if (comicArchive(job.file)) console.error(`[漫画] 后台子进程失败，尝试本机处理：${e.code ?? ''} ${e.message}`)
    if (!allowComicFallback || !spawnBlocked(e)) throw e
    if (job.op === 'checkComic') return (await comicImages(job.file)).length
    if (job.op === 'extract') return extractBook(job.file)
    if (job.op === 'convert') {
      const { epub, format } = await convertToEpub(job.file)
      fs.writeFileSync(job.out, epub)
      return { format }
    }
    throw e
  }
}
export const checkComic = (file, originalName = file) => comicJob({ op: 'checkComic', file, dataDir: dataFile('') }, comicArchive(originalName))

async function runQueue() {
  working = true
  while (queue.length) {
    await whenFree()
    if (!queue.length) break
    const id = queue.shift()
    const book = books.get(id)
    if (!book) continue
    try { await processBook(book) }
    catch (e) {
      book.status = { stage: 'error', error: e.message }
      console.error(`[书库] 处理失败 ${book.rel}:`, e)
      recordError('library', e, { where: 'parse', bookId: id })
      events.emit('change', { type: 'book', bookId: id })
    }
  }
  working = false
}

function setStatus(book, status) {
  book.status = status
  events.emit('change', { type: 'book', bookId: book.id, status })
}

async function processBook(book) {
  const dir = bookDir(book.id)
  fs.mkdirSync(dir, { recursive: true })
  let meta = book.meta
  if (!meta) {
    let prev = null
    try { prev = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) } catch {}
    setStatus(book, { stage: 'extracting' })
    const t0 = Date.now()
    let source = book.file
    if (needsConvert(book.file)) {
      const tmp = `${convertedPath(book.id)}.tmp`
      await comicJob({ op: 'convert', file: book.file, out: tmp, dataDir: dataFile('') })
      fs.renameSync(tmp, convertedPath(book.id))
      source = convertedPath(book.id)
    }
    const data = await comicJob({ op: 'extract', file: source, dataDir: dataFile('') }, comicArchive(book.file))
    if (needsConvert(book.file)) data.sourceFormat = CONVERT_FORMATS[path.extname(book.file).toLowerCase()]
    // 重新解析时把之前本机识别的文字并回去
    const ocr = loadOcr(book.id)
    if (ocr) mergeOcr(data.sections, ocr, loadOrders(book.id))
    if (ocr) migrateOcrAnnotations(book.id, ocr, prev?.ocr?.layout ?? 1)
    const chunks = chunkSections(data.sections)
    fs.writeFileSync(path.join(dir, 'sections.json'), JSON.stringify(data.sections))
    // 分块和上次一模一样（比如 1.3.1 只修了目录）：向量照用，不重算（大书要算好几分钟）
    const chunksJson = JSON.stringify(chunks)
    let sameChunks = false
    try { sameChunks = prev?.status?.vectors === true && Number.isInteger(prev.status.dim) && prev.status.dim > 0 && fs.statSync(path.join(dir, 'vectors.bin')).size === chunks.length * prev.status.dim * 4 && fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8') === chunksJson } catch {}
    // 先作废旧向量再写新分块：中途断电也不会留下「新分块 + 旧向量」
    if (!sameChunks) fs.rmSync(path.join(dir, 'vectors.bin'), { force: true })
    fs.writeFileSync(path.join(dir, 'chunks.json'), chunksJson)
    const { sections, ...rest } = data
    if (ocr) rest.ocr = ocrMeta(ocr)
    fixTitle(rest, book.file)
    meta = { ...rest, version: versionFor(rest.format), size: book.size, mtime: book.mtime, chunkCount: chunks.length, status: sameChunks ? { stage: 'ready', vectors: true, dim: prev.status.dim } : { stage: 'ready', vectors: false } }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
    book.meta = applyToc(book.id, meta)
    loaded.delete(book.id)
    console.log(`[书库] 已解析《${meta.title}》${meta.sectionCount}${meta.sectionUnit}，${chunks.length} 块，${Date.now() - t0}ms`)
    setStatus(book, meta.status)
  }
  if (embeddingEnabled() && !meta.status.vectors && hasText(meta) && meta.chunkCount > 0) {
    const chunks = JSON.parse(fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8'))
    setStatus(book, { stage: 'embedding', done: 0, total: chunks.length, vectors: false })
    let last = 0
    let vectors
    try {
      vectors = await embedPassages(chunks.map(c => c.text), (done, total) => {
        if (Date.now() - last > 1000) { last = Date.now(); setStatus(book, { stage: 'embedding', done, total, vectors: false }) }
      }, { between: whenFree })
    } catch (e) {
      // 向量是锦上添花：失败时书照常可读，检索退回纯词法；下次启动或重新扫描时再试
      console.error(`[书库] 向量索引失败《${meta.title}》：${e.message}（可运行 npm run fetch-model 手动下载模型）`)
      recordError('embed', e, { where: 'index', bookId: book.id })
      setStatus(book, { ...meta.status, vectorError: e.message })
      return
    }
    // 算向量期间正文被改过（比如调整了某页的阅读顺序）：这批向量配不上新分块，重来一遍
    const nowChunks = JSON.parse(fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8'))
    if (nowChunks.length !== chunks.length || nowChunks.some((c, i) => c.text !== chunks[i].text)) { enqueue(book.id); return }
    const dim = vectors[0].length
    const buf = new Float32Array(vectors.length * dim)
    vectors.forEach((v, i) => buf.set(v, i * dim))
    fs.writeFileSync(path.join(dir, 'vectors.bin'), Buffer.from(buf.buffer))
    meta.status = { stage: 'ready', vectors: true, dim }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
    loaded.delete(book.id)
    console.log(`[书库] 向量索引完成《${meta.title}》`)
    setStatus(book, meta.status)
  }
}

// orders：这本书的手动阅读顺序（ocr-order.json），有的页按手动顺序出正文
function mergeOcr(sections, ocr, orders) {
  for (const s of sections) {
    const lines = ocr.pages[s.index]
    if (lines && (s.ocr || (s.text ?? '').trim().length < 20)) { s.text = ocrPageText(lines, manualFor(orders, s.index, lines)); s.ocr = true }
  }
}
const ocrMeta = ocr => ({ engine: OCR_ENGINE, local: true, layout: OCR_LAYOUT, pages: Object.keys(ocr.pages).length, complete: !!ocr.complete, updatedAt: new Date().toISOString() })

// 扫描页文字的排序规则改过（meta.ocr.layout，见 ocr-layout.js）：老书不用重新识别，按 ocr.json 重排正文、重建索引；
// 正文没变的书只记一下版本，不重建向量。旧文字层上划的线换成新顺序下的原文，原引文留在 ocrQuote。
function upgradeOcrLayout(book) {
  const ocr = loadOcr(book.id)
  if (ocr) {
    let sections
    try { sections = JSON.parse(fs.readFileSync(path.join(bookDir(book.id), 'sections.json'), 'utf8')) } catch (e) {
      // 正文文件缺了或坏了：这本书先不升级（下次重新解析时会补上），别让整个服务起不来
      console.error(`[识别] 《${book.meta.title}》读不了正文，暂不按新顺序重排：${e.message}`)
      return
    }
    migrateOcrAnnotations(book.id, ocr, book.meta.ocr.layout ?? 1)
    const before = sections.map(s => s.text)
    mergeOcr(sections, ocr, loadOrders(book.id))
    if (sections.some((s, i) => s.text !== before[i])) {
      console.log(`[识别] 《${book.meta.title}》按新的阅读顺序重排识别文字`)
      return applyOcrText(book.id, ocr, { complete: !!ocr.complete })
    }
  }
  book.meta.ocr.layout = OCR_LAYOUT
  fs.writeFileSync(path.join(bookDir(book.id), 'meta.json'), JSON.stringify(book.meta))
}

function migrateOcrAnnotations(id, ocr, from) {
  if (from === OCR_LAYOUT) return
  const list = load(id, 'annotations', [])
  const orders = loadOrders(id)
  let n = 0
  for (const a of list) {
    const lines = ocr.pages[a.section]
    // 手动排过顺序的页不受排序规则升级影响
    if (!lines || !a.quote || manualFor(orders, a.section, lines)) continue
    const quote = remapQuote(lines, a.quote, from)
    if (quote == null) continue
    a.ocrQuote ??= a.quote
    a.quote = quote
    n++
  }
  if (n) {
    // 改的是用户真实的划线：先留一份原样备份，再立刻落盘（之后才会写 layout 标记，中途被关掉也不会标记了却没迁移）
    const backup = path.join(bookDir(id), 'annotations.pre-layout2.json')
    if (!fs.existsSync(backup)) fs.copyFileSync(path.join(bookDir(id), 'annotations.json'), backup)   // 磁盘上的原文件（load 返回的是已改过的缓存）
    save(id, 'annotations', list)
    flushAll()
    console.log(`[识别] ${id}：${n} 条批注的引文换成了新阅读顺序下的原文`)
  }
}

/** 把识别结果并入正文、重建词法索引；识别全部完成后再排队建向量（中途建了也会被下一批作废）。 */
export function applyOcrText(id, ocr, { complete }) {
  const book = books.get(id)
  if (!book?.meta) return
  const dir = bookDir(id)
  const sections = JSON.parse(fs.readFileSync(path.join(dir, 'sections.json'), 'utf8'))
  mergeOcr(sections, ocr, loadOrders(id))
  const chunks = chunkSections(sections)
  const meta = book.meta
  // 先作废旧向量、记下「向量没建」，再写正文和分块：中途被关掉，下次启动也不会拿旧向量配新分块
  fs.rmSync(path.join(dir, 'vectors.bin'), { force: true })
  meta.status = { stage: 'ready', vectors: false }
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
  fs.writeFileSync(path.join(dir, 'sections.json'), JSON.stringify(sections))
  fs.writeFileSync(path.join(dir, 'chunks.json'), JSON.stringify(chunks))
  meta.ocr = ocrMeta(ocr)
  meta.chunkCount = chunks.length
  meta.status = { stage: 'ready', vectors: false }
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
  loaded.delete(id)
  setStatus(book, meta.status)
  if (complete) enqueue(id)
}

/**
 * 改了某几页的手动阅读顺序之后：重排正文、分块，向量只给变了的块重算（其余沿用，不必整本重建）。
 * 正文和分块立刻写好；新向量算好前检索暂时只走词法。算向量失败就排队整本重建。
 */
export function refreshOcrText(id) {
  const book = books.get(id)
  const ocr = loadOcr(id)
  if (!book?.meta || !ocr) return
  const dir = bookDir(id)
  const meta = book.meta
  const vfile = path.join(dir, 'vectors.bin')
  // 旧向量按「页 + 块文字」记下，新分块里文字没变的直接拿来用
  let old = null
  if (embeddingEnabled() && meta.status?.vectors && meta.status.dim && fs.existsSync(vfile)) {
    try {
      const oldChunks = JSON.parse(fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8'))
      const raw = fs.readFileSync(vfile)
      const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
      const dim = meta.status.dim
      if (all.length === oldChunks.length * dim) {
        old = { dim, map: new Map() }
        oldChunks.forEach((c, i) => {
          const k = `${c.section}\u0000${c.text}`
          if (!old.map.has(k)) old.map.set(k, [])
          old.map.get(k).push(all.subarray(i * dim, (i + 1) * dim))
        })
      }
    } catch { old = null }
  }
  if (!old) return applyOcrText(id, ocr, { complete: !!ocr.complete })

  const sections = JSON.parse(fs.readFileSync(path.join(dir, 'sections.json'), 'utf8'))
  mergeOcr(sections, ocr, loadOrders(id))
  const chunks = chunkSections(sections)
  fs.rmSync(vfile, { force: true })
  meta.status = { stage: 'ready', vectors: false }
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
  fs.writeFileSync(path.join(dir, 'sections.json'), JSON.stringify(sections))
  const chunksJson = JSON.stringify(chunks)
  fs.writeFileSync(path.join(dir, 'chunks.json'), chunksJson)
  meta.chunkCount = chunks.length
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
  loaded.delete(id)
  setStatus(book, meta.status)

  const vecs = chunks.map(c => old.map.get(`${c.section}\u0000${c.text}`)?.shift() ?? null)
  const missing = vecs.map((v, i) => v ? -1 : i).filter(i => i >= 0)
  ;(async () => {
    const fresh = missing.length ? await embedPassages(missing.map(i => chunks[i].text)) : []
    missing.forEach((i, k) => { vecs[i] = fresh[k] })
    // 这期间正文又被改过（又调了一页、识别又并进来了）：这一批作废，以最新的那次为准
    if (fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8') !== chunksJson) return
    if (vecs.some(v => v?.length !== old.dim)) throw new Error('向量维度不一致')
    const buf = new Float32Array(vecs.length * old.dim)
    vecs.forEach((v, i) => buf.set(v, i * old.dim))
    fs.writeFileSync(vfile, Buffer.from(buf.buffer))
    meta.status = { stage: 'ready', vectors: true, dim: old.dim }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
    loaded.delete(id)
    setStatus(book, meta.status)
    console.log(`[识别] 《${meta.title}》调整了阅读顺序，重算 ${missing.length} 块向量`)
  })().catch(e => {
    console.error(`[识别] 《${meta.title}》局部重算向量失败，排队整本重建：${e.message}`)
    recordError('embed', e, { where: 'ocr-order', bookId: id })
    enqueue(id)
  })
}

/** 加载正文与检索索引（解析完成后才可用）。 */
export function loadBook(id) {
  const book = books.get(id)
  if (!book?.meta) return null
  let entry = loaded.get(id)
  if (!entry) {
    const dir = bookDir(id)
    // 1.9.1 以前解析的书，正文里还留着老编码的字（见 extract.js 的 OLD_GB）：读进来时换掉，不用重新解析
    const read = f => JSON.parse(oldGb(fs.readFileSync(path.join(dir, f), 'utf8')))
    const sections = read('sections.json')
    const chunks = read('chunks.json')
    let vectors = null
    const vfile = path.join(dir, 'vectors.bin')
    if (book.meta.status.vectors && fs.existsSync(vfile)) {
      const raw = fs.readFileSync(vfile)
      const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
      const dim = book.meta.status.dim
      vectors = chunks.map((_, i) => all.subarray(i * dim, (i + 1) * dim))
    }
    entry = { book, sections, index: new BookIndex(chunks, vectors) }
    loaded.set(id, entry)
  }
  return entry
}
