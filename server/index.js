// CC伴读：本地阅读器 + 给 Claude Code 的 MCP 伴读接口。只监听 127.0.0.1。
import { startReading, undoReading } from './readings.js'
import fs from 'node:fs'
import path from 'node:path'
import { launchTerminal, canLaunch } from './companion-terminal.js'
import express from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMcpServer } from './mcp.js'
import { mountGroup, sendDiscussion, groupStatus, refreshGroup } from './group.js'
import { mountGuests } from './guests.js'
import { initStore, flushAll, events } from './store.js'
import * as store from './store.js'
import { initLibrary, scan, listBooks, getBook, summary, currentBookId, getLibraryDir, loadBook, checkFinished, setFinished, setTocOverride, setShelved, readableFile, readiness } from './library.js'
import * as shelf from './shelf.js'
import { initEmbedding } from './embed.js'
import { getSettings, initSettings, updateSettings } from './settings.js'
import * as proactive from './proactive.js'
import { computeStats } from './stats.js'
import { keepsake, sessionSummary, latestSessionSummary } from './keepsake.js'
import { recordUse } from './memory-usage.js'
import { allUsage, usageOf, usageSince } from './memory-usage.js'
import { CORE_MAX, coreMemories, deleteMemory, getBookSummary, listDeletedMemories, listMemories, listSummaryHistory, restoreSummaryVersion, memoryKindLabels, purgeMemory, restoreDeletedMemory, restoreMemoryVersion, updateMemory } from './memory.js'
import * as knowledge from './knowledge.js'
import { grep } from './search.js'
import { exportBookMarkdown } from './export.js'
import { fenceText, formatInboxItem } from './inbox.js'
import { attachmentFile, cleanImages, saveAttachment, MAX_ATTACH_BYTES } from './attachments.js'
import * as companionStatus from './companion-status.js'
import { reachOf, round4 } from './read-pos.js'
import * as companionContext from './companion-context.js'
import * as duo from './duo.js'
import { rpcCommand } from './reader-rpc.js'
import { BACKENDS, shown, preferred, isBridge } from './backends.js'
import { asWho, duoOn, NAMES, withBy } from './speakers.js'
import { buildId } from './build.js'
import { coverFor, MIME as COVER_MIME } from './cover.js'
import { requestComicOcr, comicStatus, comicLines } from './comic-ocr.js'
import { validPin } from './comic-map.js'
import { cancelOcr, initOcr, ocrLayer, startOcr } from './ocr.js'
import { loadConfig, root } from './config.js'
import { startImport, getJob, parseBookmarks, extractUrls } from './web-import.js'
import { createLangRouter } from './lang-routes.js'
import { errorReport, initErrors, listErrors, makeRedactor, recordError } from './errors.js'
import { libraryOpsRouter } from './library-ops.js'
import { addActive, addBooksRouter, cleanStaleParts } from './add-books.js'
import { initTagSuggest, pokeTagSuggest, stopTagSuggest, tagSuggestRouter } from './tag-suggest.js'
import { fictionRouter } from './fiction-routes.js'
import { ocrOrderRouter } from './ocr-order.js'
import { ocrSetupRouter } from './ocr-setup.js'
import { favoritesRouter } from './favorites.js'
import { crossLinks, searchNotes, toClient as noteToClient } from './notes-index.js'
import { initPersonas, readCompanionSession } from './persona.js'
import { mountPersonaRoutes, worldInfoFor, isCompanionSession } from './persona-api.js'
import { sectionInfo } from './eta.js'
import { readingContext } from './reading-context.js'
import { hasAgy, listAgyModels } from './agy.js'
import * as updater from './updater.js'
import { i18nRouter, replyLangLine, T, uiLang } from './i18n.js'
import { createShortcuts, shortcutStatus, setStartup, setDoorStartup, startupStatus } from '../scripts/shortcuts.mjs'
import { startReminders, reminderEngine, setLinks, addAwayMessage } from './reminders.js'
import { syncScheduler, schedulerState } from './scheduler.js'
import { notifySupported } from './notify.js'
import { marked } from 'marked'
import { spawnDoor, wantsDoor } from './door.js'
import { syncRemote, retryRemote, pkgDir, remoteStatus, phonePrefs, hasPhoneConnector } from './remote.js'

const config = loadConfig()
// 调试：MOREAD_DATA_DIR 指向一份数据副本、MOREAD_PORT 换个端口，不碰真实的阅读记录。
// 必须两个一起用：伴读监听（scripts/watch.mjs）发现默认端口上的服务停了会立刻用真实数据重新拉起。
const dataDir = path.resolve(root, process.env.MOREAD_DATA_DIR || config.dataDir)
if (process.env.MOREAD_PORT) config.port = Number(process.env.MOREAD_PORT)
initStore(dataDir)
initErrors(dataDir)
initPersonas(dataDir)
// 没接住的错误：记下来再照旧退出（启动器 / 伴读监听会重新拉起服务）
process.on('uncaughtException', e => { recordError('process', e, { where: 'uncaughtException' }); console.error(e); flushAll(); process.exit(1) })
process.on('unhandledRejection', e => { recordError('process', e, { where: 'unhandledRejection' }); console.error(e); flushAll(); process.exit(1) })
initSettings({ spoilerGuard: config.spoilerGuard })
initEmbedding(config.embedding)
initLibrary(path.resolve(root, config.libraryDir))

const BUILD = buildId(root)
const app = express()
const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`])

// 防止其他网页借浏览器访问本地接口（DNS rebinding / 跨站请求）
app.use((req, res, next) => {
  if (!allowedHosts.has(req.headers.host)) return res.status(403).end()
  const origin = req.headers.origin
  if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) return res.status(403).end()
  next()
})
app.use(express.json({ limit: '2mb' }))

const chars = s => [...(s ?? '')].length
const unitOf = b => b?.meta?.format === 'pdf' ? '页' : '节'

// ---------- MCP（无状态 Streamable HTTP） ----------

// ?as=agy：Gemini 伴读（scripts/companion-agy.mjs 写在 agent 文件里）；不带 = Claude。双伴读关着时不分
app.post('/mcp', async (req, res) => {
  if (req.query.as != null && !Object.hasOwn(NAMES, String(req.query.as))) return res.status(400).json({ jsonrpc: '2.0', error: { code: -32600, message: 'unknown "as"' }, id: null })
  const as = asWho(req.query.as)
  if (duoOn() && [req.body].flat().some(m => m?.method === 'tools/call')) duo.activity(as)
  const server = createMcpServer(as)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { transport.close(); server.close() })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (e) {
    console.error('[MCP]', e)
    recordError('mcp', e, { where: req.body?.params?.name ?? req.body?.method })
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: e.message }, id: null })
  }
})
app.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST').end())

// ---------- 读外文书：词典、查词、生词本、词下注释、段落翻译 ----------
app.use('/api', createLangRouter())

// ---------- 书库与阅读 ----------

const bookOr404 = (req, res) => {
  const book = getBook(req.params.id)
  if (!book) res.status(404).json({ error: T('书籍不存在'), code: 'book' })   // code：手机据此把没补发的留着
  return book
}

app.get('/api/books', (req, res) => res.json({ libraryDir: getLibraryDir(), books: listBooks() }))
app.use(libraryOpsRouter())   // 分类、批量操作（server/library-ops.js）
app.use(addBooksRouter())     // 加书：选文件后本机复制 / 上传，任务进度（server/add-books.js）
app.use(tagSuggestRouter())   // 请 Claude 整理标签（server/tag-suggest.js）
app.post('/api/rescan', (req, res) => res.json({ books: scan(true) }))

app.get('/api/books/:id', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const chapters = book.meta ? proactive.chaptersOf(book.meta) : []
  const si = book.meta?.format === 'pdf' ? null : sectionInfo(book.id)
  res.json({ ...summary(book), ...(proactive.isComic(book.meta) && { comicOcr:comicStatus(book.id) }), sectionChars: si?.sectionChars, cjk: si?.cjk, toc: book.meta?.toc ?? [], tocSource: book.meta?.tocSource ?? 'book', tocUsable: !chapters.fallback, chapters, state: readerState(store.getState(book.id)) })
})

/** 给阅读器的 state：每一段阅读的记录和撤销用的快照阅读器用不到，不发。 */
function readerState(st) {
  const { runs, ...rest } = st
  return st.pastReadings ? { ...rest, pastReadings: st.pastReadings.map(({ saved, ...r }) => r) } : rest
}

// 漫画只返回可见页的文字。预读相邻页的结果保留在本机。
app.post('/api/books/:id/comic-ocr', (req,res) => {
  const book = bookOr404(req,res)
  if (!book) return
  const { pages, mode } = req.body
  if (!proactive.isComic(book.meta) || !Array.isArray(pages) || !pages.length || pages.length > 2 ||
      !pages.every(n => Number.isInteger(n) && n >= 0 && n < book.meta.sectionCount) ||
      (pages.length === 2 && pages[1] !== pages[0]+1) ||
      (mode !== undefined && !['off','demand','all'].includes(mode))) return res.sendStatus(400)
  requestComicOcr(book,pages,mode)
  res.json({ ...comicStatus(book.id), lines:Object.fromEntries(pages.map(n=>[n,comicLines(book.id,n)])) })
})
// 扫描版 PDF：本机文字识别（排队、暂停、取透明文字层）
app.post('/api/books/:id/ocr', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  try { res.json(startOcr(book.id)) } catch (e) { res.status(400).json({ error: e.message }) }
})
app.delete('/api/books/:id/ocr', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: cancelOcr(book.id) })
})
app.get('/api/books/:id/ocr', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(ocrLayer(book.id))
})

app.get('/api/books/:id/file', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const r = readiness(book)
  if (!r.ok) return res.status(r.status).json({ error: r.error })
  res.sendFile(readableFile(book))
})

// 封面：PDF 第 1 页 / EPUB 的封面图（生成与缓存见 cover.js）；没有封面 404，前端退回生成的色块封面
app.get('/api/books/:id/cover', async (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  let c = null
  try { c = await coverFor(book) } catch (e) { recordError('cover', e, { bookId: book.id }) }
  if (!c) return res.status(404).end()
  res.set({ 'Content-Type': COVER_MIME[c.ext], 'Cache-Control': 'public, max-age=86400', ETag: `"${c.mtime}"` })
  res.sendFile(c.file)
})

app.post('/api/books/:id/progress', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const { section, fraction, label, tocLabel, cfi, offset, activeSeconds, idleSeconds, secEnd } = req.body
  // EPUB：屏幕上显示的是这一节的哪一段（0~1，按字数）。一个文件可能有上万字，只有节号分不清读到哪
  const ratio = x => typeof x === 'number' && x >= 0 && x <= 1 ? round4(x) : undefined
  // 漫画一节就是一整页。重读首节时要把 EPUB 初始的 furthestIn=0 推进到页末。
  const inFrom = ratio(req.body.inFrom), inTo = proactive.isComic(book.meta) ? 1 : ratio(req.body.inTo)
  let finished = false, partsDone = []
  // 开启 / 撤回第 n 遍之后，还开着的旧阅读页会把旧位置写回来（立刻又判读完）：位置不是这一遍的就丢掉，时长照记
  const stale = Number.isInteger(section) && staleReading(store.getState(book.id), req.body)
  const behind = Number.isInteger(section) && !stale ? behindOf(store.getState(book.id).progress, req.body, req.writtenAt) : null
  if (Number.isInteger(section) && !stale && !behind) {
    const before = store.getState(book.id)
    const prev = before.progress?.section ?? null
    const prevPos = prev == null ? null : prev + (before.progress.inFrom ?? 0)
    const prevReach = reachOf(before)
    // offset：PDF 页内滚到的位置（0~1，页顶为 0），重开时回到页内同一处；老数据没有就停在页顶
    const off = typeof offset === 'number' && offset >= 0 && offset <= 1 ? Math.round(offset * 1000) / 1000 : undefined
    // 双页阅读保留用户选中的页作书签，已读范围覆盖并排显示的两页。
    const a = req.body.spreadStart
    const spread = proactive.isComic(book.meta) && Number.isInteger(a) && a >= 0 && a + 1 < book.meta.sectionCount && (section === a || section === a + 1)
    const pages = spread ? [a, a + 1] : [section]
    store.updateProgress(book.id, { section, fraction, label, tocLabel, cfi, offset: off, inFrom, inTo, ...(typeof req.body.by === 'string' && { by: req.body.by.slice(0, 40) }) }, pages.at(-1))
    // 搁置的书又翻页了，就回到「在读」
    if (before.shelved && prev != null && section !== prev) setShelved(book.id, false)
    // 主动陪读出错不能连累进度保存
    try { proactive.onProgress(book.id, prevPos, section + (inFrom ?? 0), req.body.leaving ? [] : pages) } catch (e) { recordError('proactive', e, { where: 'onProgress', bookId: book.id }) }
    // 书单里指向这本书某一部分的条目（合集分册）：读到那一段的结尾就算这一条读完，问一句下一本
    try { partsDone = shelf.notePartProgress(book.id, prev, section, secEnd).map(p => ({ ...p, next: shelf.nextBookInLists(book.id, p.itemId) })) } catch (e) { recordError('shelf', e, { where: 'notePartProgress', bookId: book.id }) }
    if (checkFinished(book.id, prevReach)) {
      finished = true
      store.logExchange({ role: 'system', kind: 'book_done', bookId: book.id, title: book.meta?.title })
      try { proactive.onFinished(book.id) } catch (e) { recordError('proactive', e, { where: 'onFinished', bookId: book.id }) }
    }
  }
  // 手机断网时攒下的阅读时长，连上后补发：记到当时那一天、那个小时，不当作「现在正在读」
  const away = activeSeconds && req.body.offlineAt ? offlineTime(req.body.offlineAt) : null
  if (away) {
    const secs = Math.max(0, Math.min(3600, Number(activeSeconds) || 0))
    store.addPastReadingTime(book.id, secs, away, { current: !staleReading(store.getState(book.id), req.body) })
    // 分册那边一次最多记 120 秒，拆开给
    for (let left = secs; left > 0; left -= 120) try { partsDone.push(...shelf.notePartActive(book.id, req.body.activeSection, Math.min(120, left), req.body).map(p => ({ ...p, next: shelf.nextBookInLists(book.id, p.itemId) }))) } catch (e) { recordError('shelf', e, { where: 'notePartActive', bookId: book.id }) }
  } else if (activeSeconds) {
    store.addReadingTime(book.id, activeSeconds)
    // 分册要在那一段里认真读够时间才算读完：心跳带着「这段时间在哪一节」和第几遍，只记到那一节所在的分册上（没带的老页面不记）
    try { partsDone.push(...shelf.notePartActive(book.id, req.body.activeSection, activeSeconds, req.body).map(p => ({ ...p, next: shelf.nextBookInLists(book.id, p.itemId) }))) } catch (e) { recordError('shelf', e, { where: 'notePartActive', bookId: book.id }) }
    try { proactive.onHeartbeat(book.id, Math.min(activeSeconds, 120)) } catch (e) { recordError('proactive', e, { where: 'onHeartbeat', bookId: book.id }) }
    try { companionContext.onHeartbeat(book.id, Math.min(activeSeconds, 120)) } catch (e) { recordError('companion', e, { where: 'context.onHeartbeat', bookId: book.id }) }
  }
  // 书开着但没在读（切到别的窗口、标签页在后台、长时间没操作）：单独记，不算阅读时长
  if (idleSeconds) store.addIdleTime(book.id, idleSeconds)
  res.json({ ok: true, finished, ...(Number.isInteger(section) && !stale && !behind && { at: store.getState(book.id).progress.updatedAt }), ...(partsDone.length && { partsDone }), ...(stale && { stale: true }), ...(behind && { behind }) })
})

/**
 * 手机报来的位置会不会盖掉别处读到的（只管带了 by 的，电脑版照旧）。返回要保住的那份进度，或 null（可以写）。
 * 手机可能是拿着旧进度打开的：它看过最新的那份，或者上次就是它自己写的、而且翻过页，才直接收；
 * 否则要同时满足「翻过页、比电脑上晚、读得更靠后」。
 */
function behindOf(there, body, writtenAt) {
  if (typeof body.by !== 'string' || !there || there.updatedAt === (body.basedOn ?? null)) return null
  if (there.by === body.by) return body.moved ? null : there   // 同一台手机：没翻过页，多半是拿旧资料打开的
  const later = (writtenAt ?? store.now()) > there.updatedAt
  return body.moved && later && (body.fraction ?? 0) > (there.fraction ?? 0) ? null : there
}

/** 补发的时长是什么时候读的：30 天以内、不在将来才认，不然按现在记 */
function offlineTime(at) {
  const t = Date.parse(at)
  return Date.now() - t < 30 * 86400000 && t <= Date.now() + 60000 ? new Date(t) : null
}

/** 这次进度上报是不是来自别的一遍（旧标签页）。带了 reading / readingSince 就对照；没带（老页面）时只在第 2 遍及以后拒收，第 1 遍照旧。 */
function staleReading(st, body) {
  const n = store.readingNo(st), since = store.readingStartedAt(st)
  if (body.reading == null) return n >= 2
  return Number(body.reading) !== n || (body.readingSince ?? null) !== since
}

// 陪读记录：每一段的随读段评状态；没派出去的可以补发，或者不用补了
app.get('/api/books/:id/companion', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(proactive.companionStatus(book.id) ?? { units: [], online: proactive.channelOnline() })
})
app.post('/api/books/:id/companion/resend', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  try { res.json(proactive.resendUnit(book.id, Number(req.body.start))) }
  catch (e) { recordError('proactive', e, { where: 'resend', bookId: book.id }); res.status(500).json({ ok: false, error: e.message }) }
})
app.post('/api/books/:id/companion/dismiss', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(proactive.dismissUnit(book.id, Number(req.body.start)))
})

// 手动标记读完 / 取消
app.post('/api/books/:id/finished', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ finished: setFinished(book.id, !!req.body.on) })
})

// 正式的「第 n 遍」：开启 / 刚开启时撤销（server/readings.js）
app.post('/api/books/:id/reread', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const r = startReading(book.id)
  if (r.error) return res.status(400).json(r)
  try { proactive.onReadingChange(book.id) } catch (e) { recordError('proactive', e, { where: 'onReadingChange', bookId: book.id }) }
  res.json(r)
})
app.delete('/api/books/:id/reread', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const r = undoReading(book.id)
  if (r.error) return res.status(400).json(r)
  try { proactive.onReadingChange(book.id, { removed: r.removed }) } catch (e) { recordError('proactive', e, { where: 'onReadingChange', bookId: book.id }) }
  res.json(r)
})

// 搁置 / 取消搁置
app.post('/api/books/:id/shelved', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ shelved: setShelved(book.id, !!req.body.on) })
})
// 标签（整组替换）
app.put('/api/books/:id/tags', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ tags: shelf.setBookTags(book.id, Array.isArray(req.body.tags) ? req.body.tags : []) })
})

// 小说：书的类型、「我不怕剧透」、人物 / 伏笔 / 剧情摘要、导出角色卡（server/fiction-routes.js）
app.use(fictionRouter)
app.use(i18nRouter)   // 界面语言：/locales/<语言>.js、/api/ui-lang（server/i18n.js）
app.use(ocrSetupRouter)   // 识别组件检测 / 一键安装（server/ocr-setup.js）
app.use(ocrOrderRouter)   // 扫描页阅读顺序：手动调整 / 请 Claude 整理（server/ocr-order.js）
// 收藏批注 / 伴读消息（server/favorites.js）
app.use(favoritesRouter())

// 恢复书自带的目录（丢掉重建的目录）
app.delete('/api/books/:id/toc', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ toc: setTocOverride(book.id, null) })
})

app.post('/api/books/:id/selection', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const g = store.load(null, 'global', {})
  g.selection = req.body.text ? { bookId: book.id, section: req.body.section, text: String(req.body.text).slice(0, 2000), at: store.now() } : null
  store.save(null, 'global', g)
  res.json({ ok: true })
})

// 用户自己的书内搜索：不受防剧透限制（书是用户的）
app.get('/api/books/:id/search', async (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const entry = loadBook(book.id)
  const q = String(req.query.q ?? '').trim()
  if (!entry) return res.status(409).json({ error: T('还在解析中') })
  if (!q) return res.json({ exact: [], total: 0, related: [] })
  // 阅读区底部的「‹ 3/17 ›」逐处跳要用到全部命中，所以多给一些（侧栏仍只列前 100 处）
  const max = Math.max(1, Math.min(1000, Number(req.query.max) || 100))
  const { hits, total } = grep(entry.sections, q, { max, context: 30 })
  let related = []
  try {
    const exactSections = new Set(hits.map(h => h.section))
    related = (await entry.index.search(q, { topK: 8 })).results
      .filter(r => !exactSections.has(r.section)).slice(0, 5)
      .map(r => ({ section: r.section, text: r.text.slice(0, 160) }))
  } catch { /* 语义检索失败不影响精确结果 */ }
  res.json({ exact: hits, total, related })
})

// ---------- 批注 / 笔记 / 对话 ----------

mountGuests(app, bookOr404)
mountGroup(app, stopOne)
app.get('/api/books/:id/annotations', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(store.listAnnotations(book.id).map(withBy))
})
// 手机断网时写的，补发时按写下的时间记（req.writtenAt 只由 server/remote.js 设）
const writtenAt = (req, key) => req.writtenAt ? { [key]: req.writtenAt } : {}
app.post('/api/books/:id/annotations', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const { section, quote, note, style, color, cfi } = req.body
  const pin = proactive.isComic(book.meta) && validPin(req.body.pin) ? { x:req.body.pin.x, y:req.body.pin.y } : null
  const item = store.addAnnotation(book.id, { section, quote, ...(pin && { pin }), note: note ?? '', style, color, cfi, author: 'me', ...writtenAt(req, 'createdAt') })
  if (item.note && duoOn()) duo.annotated('me', { bookId: book.id, section, annotationId: item.id })
  res.json(item)
})
app.patch('/api/books/:id/annotations/:ann', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const patch = {}
  if ('pin' in req.body) {
    const { pin } = req.body
    if (!proactive.isComic(book.meta) || !validPin(pin)) return res.sendStatus(400)
    patch.pin = { x:pin.x, y:pin.y }
  }
  for (const k of ['note', 'style', 'color', 'cfi']) if (k in req.body) patch[k] = req.body[k]
  const noted = duoOn() && patch.note && store.listAnnotations(book.id).find(a => a.id === req.params.ann && a.author === 'me')?.note
  const item = store.updateAnnotation(book.id, req.params.ann, patch, { quiet: !!patch.pin && Object.keys(patch).length === 1 })
  if (item?.author === 'me' && patch.note && duoOn() && noted !== patch.note) duo.annotated('me', { bookId: book.id, section: item.section, annotationId: item.id })
  item ? res.json(withBy(item)) : res.status(404).end()
})
// 看过了：Claude 新留的批注 / 新写的回复不再显示「新」
app.post('/api/books/:id/annotations/:ann/seen', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const item = store.updateAnnotation(book.id, req.params.ann, { seenAt: store.now() }, { quiet: true })
  item ? res.json(withBy(item)) : res.status(404).end()
})
app.delete('/api/books/:id/annotations/:ann', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: store.deleteAnnotation(book.id, req.params.ann) })
})
app.post('/api/books/:id/annotations/:ann/restore', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const item = store.restoreAnnotation(book.id, req.params.ann)
  item ? res.json(withBy(item)) : res.status(410).json({ error: T('删除太久了，没法撤销') })
})
app.post('/api/books/:id/annotations/:ann/replies', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const text = req.body.text ?? ''
  const images = cleanImages(book.id, req.body.images)
  if (!text.trim() && !images.length) return res.status(400).json({ error: T('没有内容') })
  const item = store.replyAnnotation(book.id, req.params.ann, 'me', text, { images, ...writtenAt(req, 'at') })
  if (!item) return res.status(404).end()
  sendDiscussion({ bookId: book.id, kind: 'reply', section: item.section, quote: item.quote, text, annotationId: item.id,
    ...(validPin(item.pin) && { pin: { x:item.pin.x, y:item.pin.y } }), ...(images.length && { images }), replyAt: item.replies.at(-1).at }, req.body.audience, item.replies.at(-1))
  store.logExchange({ role: 'user', kind: 'chat', source: 'reader', bookId: book.id, chars: chars(text), ...(images.length && { images: images.length }) })
  res.json(withBy(item))
})

app.get('/api/books/:id/notes', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(store.listNotes(book.id))
})
app.post('/api/books/:id/notes', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(store.writeNote(book.id, { noteId: req.body.id, title: req.body.title, content: req.body.content, author: 'me' }))
})

app.get('/api/books/:id/messages', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json(store.listMessages(book.id).map(withBy))
})
// 阅读器里发给 Claude：选段提问（带 quote）或面板留言
app.post('/api/books/:id/ask', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const { section, quote, text } = req.body
  const images = cleanImages(book.id, req.body.images)
  const pin = proactive.isComic(book.meta) && validPin(req.body.pin) ? {x:req.body.pin.x, y:req.body.pin.y} : null
  const cfi = quote && typeof req.body.cfi === 'string' && req.body.cfi.startsWith('epubcfi(') && req.body.cfi.length <= 4096 ? req.body.cfi : null
  const msg = store.addMessage(book.id, 'user', text || (images.length ? '' : '（请看这段）'), { section, quote, ...(cfi && { cfi }), ...(pin && { pin }), ...(images.length && { images }), ...writtenAt(req, 'at') })
  sendDiscussion({ bookId: book.id, ...(pin && { pin }), kind: quote ? 'ask' : 'message', section, quote, text, ...(images.length && { images }), ...(duoOn() && { messageId: msg.id }) }, req.body.audience, msg)
  store.logExchange({ role: 'user', kind: 'chat', source: 'reader', bookId: book.id, chars: chars(text || quote), ...(images.length && { images: images.length }) })
  res.json(msg)
})
// 输入框里粘贴 / 拖入的图：先上传（请求体就是图片原始字节），拿到 id 再随 /ask 一起发
app.post('/api/books/:id/attachments', express.raw({ type: 'image/*', limit: MAX_ATTACH_BYTES }), (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: T('没有收到图片') })
  try { res.json(saveAttachment(book.id, req.body, req.headers['content-type'])) } catch (e) { res.status(400).json({ error: e.message }) }
})
app.get('/api/books/:id/attachments/:att', (req, res) => {
  const f = getBook(req.params.id) && attachmentFile(req.params.id, req.params.att)
  if (!f) return res.status(404).end()
  res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=31536000, immutable' }).sendFile(path.resolve(f.file))
})

// ---------- 书的知识：学习摘要 / 大纲 / 术语 / 书签 ----------

// 学习摘要的历史版本：列出（新的在前）/ 恢复某一版（存成新的当前版，当前版进历史，不删任何版本）
app.get('/api/books/:id/summary/history', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  res.json({ versions: listSummaryHistory(book.id).reverse() })
})
app.post('/api/books/:id/summary/restore', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const r = restoreSummaryVersion(book.id, Number(req.body?.index), 'user')
  r.error ? res.status(400).json({ error: T(r.error) }) : res.json({ ok: true, summary: r })
})

app.get('/api/books/:id/knowledge', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  res.json({
    summary: getBookSummary(book.id),
    summaryHistoryCount: listSummaryHistory(book.id).length,
    outlines: knowledge.listOutlines(book.id),
    terms: knowledge.listTerms(book.id),
    bookmarks: knowledge.listBookmarks(book.id),
    memories: listMemories().filter(m => m.bookId === book.id).map(({ vector, ...m }) => m),
  })
})
app.post('/api/books/:id/bookmarks', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const section = req.body?.section
  const first = book.meta?.sectionBase ?? 0
  if (!Number.isInteger(section) || section < first || section >= first + (book.meta?.sectionCount ?? Infinity))
    return res.status(400).json({ error: T('书签位置无效') })
  res.json(knowledge.addBookmark(book.id, req.body, req.writtenAt))
})
app.patch('/api/books/:id/bookmarks/:bm', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const name = req.body?.name
  if (typeof name !== 'string' || name.length > 120) return res.status(400).json({ error: T('书签名称无效') })
  const item = knowledge.renameBookmark(book.id, req.params.bm, name)
  if (!item) return res.status(404).json({ error: T('书签不存在') })
  res.json(item)
})
app.delete('/api/books/:id/bookmarks/:bm', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: knowledge.deleteBookmark(book.id, req.params.bm) })
})
app.delete('/api/books/:id/terms/:term', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: knowledge.deleteTerm(book.id, req.params.term) })
})

app.get('/api/books/:id/export.md', (req, res) => {
  const book = bookOr404(req, res)
  if (!book?.meta) return
  const name = T('{title}·读书笔记.md', { title: book.meta.title })
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
  res.type('text/markdown').send(exportBookMarkdown(book))
})

// ---------- 整理书库：标签 / 书单 ----------

app.get('/api/tags', (req, res) => res.json(shelf.allTags()))
app.post('/api/tags/rename', (req, res) => res.json({ books: shelf.renameTag(String(req.body.from ?? ''), req.body.to ?? '') }))

const listOr404 = (req, res) => {
  const l = shelf.findList(req.params.list)
  if (!l) res.status(404).json({ error: T('书单不存在') })
  return l
}
app.get('/api/lists', (req, res) => res.json(shelf.listLists()))
app.post('/api/lists', (req, res) => res.json(shelf.createList({ name: req.body.name, description: req.body.description })))
app.patch('/api/lists/:list', (req, res) => {
  const l = listOr404(req, res)
  if (l) res.json(shelf.updateList(l.id, req.body))
})
app.delete('/api/lists/:list', (req, res) => {
  const l = listOr404(req, res)
  if (l) res.json({ ok: shelf.deleteList(l.id) })
})
app.post('/api/lists/:list/items', (req, res) => {
  const l = listOr404(req, res)
  if (!l) return
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body]
  res.json(shelf.addItems(l.id, items, { position: req.body.position }))
})
app.patch('/api/lists/:list/items/:item', (req, res) => {
  const l = listOr404(req, res)
  if (!l) return
  const it = shelf.updateItem(l.id, req.params.item, req.body)
  !it ? res.status(404).end() : it.error ? res.status(400).json(it) : res.json(it)
})
app.delete('/api/lists/:list/items/:item', (req, res) => {
  const l = listOr404(req, res)
  if (l) res.json({ removed: shelf.removeItems(l.id, [req.params.item]) })
})
// 书单页「请 Claude 推荐」：发给 Claude，Claude 直接把书加进书单
app.post('/api/lists/:list/ask', (req, res) => {
  const l = listOr404(req, res)
  if (!l) return
  const text = String(req.body.text ?? '').trim()
  store.pushInbox({ bookId: null, kind: 'list', listId: l.id, text })
  store.logExchange({ role: 'user', kind: 'chat', source: 'reader', bookId: null, chars: chars(text) })
  shelf.updateList(l.id, { reply: null })
  res.json({ ok: true })
})

// ---------- 跨书：回顾 / 统计 / 记忆 / 设置 ----------

app.get('/api/review', (req, res) => {
  const books = listBooks().filter(b => b.status.stage !== 'queued')
  const annotations = [], notes = []
  for (const b of books) {
    for (const a of store.listAnnotations(b.id)) annotations.push({ ...withBy(a), bookId: b.id })
    for (const n of store.listNotes(b.id)) notes.push({ ...n, bookId: b.id })
  }
  res.json({ books: books.map(b => ({ id: b.id, title: b.title, author: b.author, format: b.format })), annotations, notes })
})
// 复习页「搜我所有的笔记」：跨书检索（server/notes-index.js），和 MCP 的 search_notes 同一套，同样防剧透
app.get('/api/notes/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  if (!q) return res.json({ results: [] })
  const sources = String(req.query.sources ?? '').split(',').filter(Boolean)
  const { results, usedVector, pendingVectors, total, ms } = await searchNotes(q, { bookId: req.query.book || undefined, sources, topK: Math.min(50, Number(req.query.limit) || 20) })
  res.json({ results: results.map(e => noteToClient(e, q)), usedVector, pendingVectors, total, ms })
})
// 回顾页：把选中的划线交给 Claude（点评、串联、写总结）
app.post('/api/review/ask', (req, res) => {
  const { text, items = [] } = req.body
  const picked = items.map(({ bookId, id }) => {
    const a = store.listAnnotations(bookId).find(x => x.id === id)
    return a && `- 《${getBook(bookId)?.meta?.title}》第${a.section}${unitOf(getBook(bookId))}：「${a.quote}」${a.note ? `（批注：${a.note}）` : ''}`
  }).filter(Boolean)
  const bookId = items[0]?.bookId ?? null
  store.pushInbox({ bookId, kind: 'message', text: `${text || '请看看我挑的这些划线'}\n\n${picked.join('\n')}` })
  if (bookId) store.addMessage(bookId, 'user', `${text || '请看看我挑的这些划线'}（附 ${picked.length} 条划线）`)
  store.logExchange({ role: 'user', kind: 'chat', source: 'reader', bookId, chars: chars(text) })
  res.json({ ok: true, count: picked.length })
})

// 纪念页、合上书时的本地小结（server/keepsake.js）
app.get('/api/books/:id/keepsake', (req, res) => {
  const k = keepsake(req.params.id)
  if (!k) return res.status(404).json({ error: T('书籍不存在') })
  res.json(k)
})
app.get('/api/books/:id/session-summary', (req, res) => res.json({ summary: sessionSummary(req.params.id) }))
app.get('/api/session-summary', (req, res) => {
  const summary = latestSessionSummary()
  // 没有下一本时，看看是不是把整个书单（主读）读完了；「后面没有下一本」不等于读完书单
  if (summary?.finishedNow) { const next = shelf.nextBookInLists(summary.bookId); return res.json({ summary: { ...summary, next, ...(!next && { listsDone: shelf.listsDoneWith(summary.bookId) }) } }) }
  // 这一段里读完了书单上的某个分册（只是合集里的一篇）：小结里也问一句下一本
  const p = summary?.bookId && summary.start ? shelf.partsDoneSince(summary.bookId, new Date(Date.parse(summary.start) - 60000).toISOString())[0] : null
  res.json({ summary: p ? { ...summary, partDone: { title: p.title, bookTitle: p.bookTitle, listId: p.listId }, next: shelf.nextBookInLists(summary.bookId, p.itemId) } : summary })
})

app.get('/api/stats', (req, res) => {
  const p = req.query.period === 'all' || !req.query.period ? null : Number(req.query.period)
  res.json(computeStats(p))
})

// 记忆（server/memory.js）：列表带历史版本；「最近删除」里的可恢复 / 彻底删除
const memView = ({ vector, ...m }) => ({ ...m, bookTitle: m.bookId ? getBook(m.bookId)?.meta?.title : null, usage: usageOf(m.id) })
const memErr = (res, r) => res.status(400).json({ error: T(r.error) })
app.get('/api/memories', (req, res) => res.json({ kinds: memoryKindLabels(), coreMax: CORE_MAX, usageSince: usageSince(), memories: listMemories().map(memView), deleted: listDeletedMemories().map(memView) }))
// 伴读会话启动时的核心记忆（SessionStart hook 用）：当前在读的书的 + 全局的
app.get('/api/memories/core', (req, res) => { const memories = coreMemories(currentBookId()); recordUse(memories.map(m => m.id), 'boot'); res.json({ memories }) })
app.patch('/api/memories/:id', async (req, res) => {
  const { content, kind, triggers, core } = req.body ?? {}
  const r = await updateMemory(req.params.id, { content, kind, triggers, core }, 'user')
  r.error ? memErr(res, r) : res.json({ ok: true, memory: memView(r) })
})
app.post('/api/memories/:id/restore-version', async (req, res) => {
  const r = await restoreMemoryVersion(req.params.id, Number(req.body?.index), 'user')
  r.error ? memErr(res, r) : res.json({ ok: true, memory: memView(r) })
})
app.delete('/api/memories/:id', (req, res) => res.json({ ok: deleteMemory(req.params.id, '', 'user') }))
app.post('/api/memories/:id/restore', (req, res) => res.json({ ok: restoreDeletedMemory(req.params.id) }))
app.delete('/api/memories/:id/purge', (req, res) => res.json({ ok: purgeMemory(req.params.id) }))

// ---------- 网页导入 ----------

app.post('/api/import/urls', (req, res) => {
  const urls = extractUrls(req.body?.urls)
  if (!urls.length) return res.status(400).json({ error: T('没有找到网址（只支持 http / https）') })
  const { jobId, total } = startImport(urls, { force: !!req.body?.force })
  res.json({ jobId, total })
})
// 收藏夹文件可能有几 MB：前端用 text/html 直接发原文（JSON { html } 也行，但受 2mb 限制）
app.post('/api/import/bookmarks', express.text({ type: ['text/html', 'text/plain'], limit: '30mb' }), (req, res) => {
  const html = typeof req.body === 'string' ? req.body : req.body?.html
  if (typeof html !== 'string' || !html.trim()) return res.status(400).json({ error: T('没有收到收藏夹内容') })
  res.json(parseBookmarks(html))
})
app.get('/api/import/jobs/:id', (req, res) => {
  const job = getJob(req.params.id)
  if (!job) return res.status(404).json({ error: T('找不到这个导入任务') })
  res.json({ total: job.total, done: job.done, items: job.items })
})

// 「新」批注标记从哪一刻算起：功能上线（第一次启动这一版）之前的批注和回复都当作看过了
const newMarkSince = (() => {
  const g = store.load(null, 'global', {})
  if (!g.newMarkSince) { g.newMarkSince = store.now(); store.save(null, 'global', g) }
  return g.newMarkSince
})()
app.get('/api/settings', (req, res) => res.json({ settings: getSettings(), quota: proactive.quotaStatus(), platform: process.platform, phoneConnector: hasPhoneConnector(), newMarkSince, agyInstalled: hasAgy() }))
app.post('/api/settings', async (req, res) => {
  const wasOn = !!getSettings().reminders?.enabled, hadDoor = wantsDoor(getSettings())
  if (req.body?.companion?.duo?.enabled && (isBridge(companionStatus.currentBackend()) && proactive.channelOnline() || isBridge(lastLaunchBackend) && Date.now() - lastLaunch < LAUNCH_LOCK_MS)) {
    return res.status(409).json({ error: T('请先关闭当前伴读，再开启双伴读') })
  }
  const wasDuo = duo.beforeToggle()
  let settings = updateSettings(req.body)
  refreshGroup()
  duo.toggled(wasDuo)   // 双伴读的开关
  // 「阅读器关着时，也能从手机打开」：登录 Windows 时也要有看门程序。建不成就把开关退回去
  if (wantsDoor(settings) !== hadDoor) {
    try { await setDoorStartup({ enabled: !hadDoor, lang: uiLang() }) }
    catch (e) { recordError('remote', e, { where: 'doorStartup' }); if (!hadDoor) settings = updateSettings({ remote: { wake: false } }) }
  }
  if (req.body?.reminders && !!settings.reminders?.enabled !== wasOn) syncRemindTask()   // 开关提醒：注册 / 删掉计划任务和 ccreader:// 协议
  if (req.body?.companion) events.emit('change', { type: 'status' })
  if (req.body?.remote) syncRemote()   // 手机阅读开关（server/remote.js）
  if (req.body?.tags && 'autoSuggest' in req.body.tags) pokeTagSuggest()
  if (req.body?.reminders) { try { reminderEngine()?.replan() } catch (e) { recordError('reminders', e, { where: 'replan' }) } }   // 显示 / 隐藏模型，打开着的阅读器跟着变
  res.json({ settings, quota: proactive.quotaStatus() })
})
app.get('/api/remote', (req, res) => res.json(remoteStatus()))
app.post('/api/remote/retry', (req, res) => { retryRemote(); res.json(remoteStatus()) })
app.get('/api/m/prefs', (req, res) => res.json(phonePrefs(newMarkSince)))
mountPersonaRoutes(app)   // 伴读角色 / 阅读风格 / 世界书（server/persona-api.js）
const statusNow = () => {
  if (duoOn()) return duoStatus()
  const q = proactive.quotaStatus()
  const snap = companionStatus.snapshot({ showModel: getSettings().companion?.showModel !== false, online: q.online })
  // 换书后正在为伴读整理上下文（压缩 / 开新会话）：顶栏显示成「忙」
  const ctx = q.online && companionContext.busySnapshot()
  // 界面里「伴读」叫什么：在线时跟在线的那个后端走（用户可能临时换了一个启动），离线时跟设置里的默认后端走
  const defaultBackend = preferred(getSettings().companion)
  const ai = q.online && snap.backend ? snap.backend : defaultBackend
  return { ...q, ...snap, ai, defaultBackend, backends: shown(getSettings().companion), ...(ctx && { busy: ctx }), build: BUILD, root, canLaunch, launching: Date.now() - lastLaunch < LAUNCH_LOCK_MS, launchingBackend: Date.now() - lastLaunch < LAUNCH_LOCK_MS ? lastLaunchBackend : null }
}
/** 双伴读开着时：原有字段照给（online = 任一位在线；模型、忙闲取正在说的那位，没有就取在线的），另加 duo */
function duoStatus() {
  const q = proactive.quotaStatus(), d = duo.status({ showModel: getSettings().companion?.showModel !== false })
  const cur = d.companions.find(c => c.backend === d.speaking && c.online) ?? d.companions.find(c => c.online && c.busy) ?? d.companions.find(c => c.online)
  const defaultBackend = getSettings().companion?.backend === 'agy' ? 'agy' : 'claude'
  const busy = launchBusy()
  return {
    ...q, model: cur?.model ?? null, backend: cur?.backend ?? null, busy: cur?.busy ?? null, ai: cur?.backend ?? defaultBackend, defaultBackend, duo: d,
    build: BUILD, root, canLaunch, launching: busy.length > 0, launchingBackend: busy.length > 1 ? 'both' : busy[0] ?? null,
  }
}
app.get('/api/status', (req, res) => res.json({ ...statusNow(), group: groupStatus() }))
// 双伴读的公共记录：谁在哪说了什么（正文展开）。?book=<id> 只看这本，?limit 最多几条（最新的）
app.get('/api/room', (req, res) => res.json({ entries: !duoOn() ? [] : duo.view({ book: req.query.book ? String(req.query.book) : null, limit: Math.max(1, Math.min(500, Number(req.query.limit) || 100)) }), ...(duoOn() && (({ speaking, next }) => ({ speaking, next }))(duo.status())) }))
// 新开伴读终端。已在线或刚点过的后端不重复启动。
const LAUNCH_LOCK_MS = Number(process.env.MOREAD_TEST_LAUNCH_LOCK_MS) || 20000   // 测试可缩短
let lastLaunch = 0
let lastLaunchBackend = null
app.post('/api/companion/launch', (req, res) => {
  if (!canLaunch) return res.status(400).json({ ok: false, error: 'Terminal launch unavailable' })
  const asked = req.body?.backend
  if (duoOn()) return launchDuo(asked, res)
  if (asked != null && !BACKENDS.includes(asked)) return res.status(400).json({ ok: false, error: 'bad backend' })
  const want = asked ?? preferred(getSettings().companion)
  if (!shown(getSettings().companion).includes(want)) return res.status(400).json({ ok: false, error: T('请在设置中启用伴读后端') })
  if (proactive.quotaStatus().online) {
    const cur = companionStatus.currentBackend() ?? 'claude'
    if (asked && asked !== cur) return res.json({ ok: false, reason: 'online', backend: cur })
    return res.json({ ok: true, already: true, backend: cur })
  }
  if (Date.now() - lastLaunch < LAUNCH_LOCK_MS) {
    if (asked && lastLaunchBackend && asked !== lastLaunchBackend) return res.json({ ok: false, reason: 'launching', backend: lastLaunchBackend })
    return res.json({ ok: true, launching: true, backend: lastLaunchBackend ?? want })
  }
  if (isBridge(want)) {
    try { rpcCommand(want) } catch (err) { return res.status(400).json({ ok: false, error: err.message }) }
  }
  const error = openCompanion(want, asked)
  if (error) return res.status(error.status).json({ ok: false, error: error.message })
  lastLaunch = Date.now()
  lastLaunchBackend = want
  events.emit('change', { type: 'status' })
  res.json({ ok: true, launching: true, backend: want })
})
/** 开一个伴读窗口。asked：指定了后端才传 --backend。出错返回 { status, message } */
function openCompanion(want, asked, onFail = () => { lastLaunch = 0 }) {
  try {
    launchTerminal(want, asked, e => {
      onFail()
      recordError('companion', e, { where: 'terminal' })
      events.emit('change', { type: 'status' })
    })
  } catch (e) {
    if (e.code === 'ENOENT' && process.platform === 'win32') return { status: 404, message: T('找不到「和Claude一起读.bat」') }
    return { status: 500, message: e.message }
  }
  return null
}
// 双伴读：两位各开各的窗口。backend 'both' 或不带 = 两位都要；已经在线、刚点过的不重开
const launchedAt = { claude: 0, agy: 0 }
const launchBusy = () => Object.keys(NAMES).filter(w => !duo.online(w) && Date.now() - launchedAt[w] < LAUNCH_LOCK_MS)
function launchDuo(asked, res) {
  if (asked != null && asked !== 'both' && (typeof asked !== 'string' || !Object.hasOwn(NAMES, asked))) return res.status(400).json({ ok: false, error: 'bad backend' })
  const want = asked && asked !== 'both' ? [asked] : ['claude', 'agy']
  const already = want.filter(w => duo.online(w)), opening = launchBusy(), started = []
  // 没装 agy：只开 Claude，告诉界面缺哪个
  const missing = want.includes('agy') && !already.includes('agy') && !hasAgy() ? ['agy'] : []
  for (const w of want) {
    if (already.includes(w) || opening.includes(w) || missing.includes(w)) continue
    const error = openCompanion(w, w, () => { launchedAt[w] = 0 })
    if (error) return res.status(error.status).json({ ok: false, error: error.message, started })
    launchedAt[w] = Date.now()
    started.push(w)
  }
  if (started.length) events.emit('change', { type: 'status' })
  const backend = want.length > 1 ? 'both' : want[0]
  const launching = started.length > 0 || want.some(w => opening.includes(w))
  if (missing.length === want.length) return res.status(409).json({ ok: false, reason: 'missing', missing, error: T('这台电脑没装 agy（Antigravity CLI），开不了 Gemini') })
  res.json({ ok: true, backend, ...(launching ? { launching } : { already: true }), started, online: already, ...(missing.length && { missing }) })
}
// 关掉伴读：守着它的 scripts/companion.mjs / companion-agy.mjs 每几秒来问一次（/api/companion/context），告诉它收尾退出
const quitting = {}   // 哪位 → { sent }（双伴读关着时只有 'one'）
const { guardLive } = companionContext
const duoWho = as => duoOn() ? asWho(as) : undefined   // 双伴读关着时，状态都只有一份
/** 告诉守护脚本退出了没有：正忙着就先不说，免得话说到一半被掐断（已经交给它的问题不会再投递一次） */
function quitNow(who) {
  const q = quitting[who ?? 'one']
  if (!q || (!q.sent && companionContext.working(who))) return false
  return q.sent = true
}
const companionOnline = who => who ? duo.online(who) : proactive.channelOnline()
/** 现在能不能关：返回原因，能关返回 null；没开着返回 'off' */
function cantStop(who) {
  if (quitting[who ?? 'one']) return T('正在关掉…')
  if (!companionOnline(who) && !guardLive(who)) return Date.now() - (who ? launchedAt[who] : lastLaunch) < LAUNCH_LOCK_MS ? T('伴读正在打开，等它连上再关') : 'off'
  if (companionContext.holding(who)) return T('伴读正在整理上下文，过一会儿再关')
  if (companionContext.working(who)) return T('伴读正忙着，等它忙完再关')
  return null
}
async function stopCompanion() {
  if (!duoOn()) return stopOne()
  // 两位都关：有一位正忙就都先不关
  const all = Object.keys(NAMES), why = all.map(cantStop)
  const no = why.find(x => x && x !== 'off')
  if (no) return no
  return (await Promise.all(all.filter((w, i) => why[i] !== 'off').map(stopOne))).find(Boolean) ?? null
}
async function stopOne(who) {
  const wait = async (ok, ms) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await new Promise(r => setTimeout(r, 300)); return ok() }
  const no = cantStop(who)
  if (no) return no === 'off' ? null : no
  // 阅读器刚重启时，守护脚本要过几秒才来问第一次
  if (readCompanionSession(who)) await wait(() => guardLive(who), 7000)
  // 用户自己在终端里开的 claude 没有守护脚本，这里关不了
  if (!guardLive(who)) return companionOnline(who) ? T('这个伴读是在电脑的终端里直接开的，要到电脑上关') : null
  quitting[who ?? 'one'] = { sent: false }
  try {
    // 它收尾的最后一步是删掉会话记录。不能比会话 id：刚换过书开了新会话时，id 本来就变了
    if (!await wait(() => !readCompanionSession(who) || !guardLive(who), 20000)) return companionContext.working(who) ? T('伴读正忙着，等它忙完再关') : T('伴读没有关掉，可能正在整理上下文，过一会儿再试')
    companionContext.clearGuard(who)
    companionContext.channelConnected(who)   // 刚换过书的「仍算在线」宽限不用再等
    if (!await wait(() => !companionOnline(who), 3000)) return T('这个伴读是在电脑的终端里直接开的，要到电脑上关')
  } finally { delete quitting[who ?? 'one'] }
  if (who) launchedAt[who] = 0; else lastLaunch = 0   // 刚关掉就想再开：不用等
  return null
}
app.post('/api/companion/stop', async (req, res) => {
  const error = await stopCompanion()
  error ? res.status(409).json({ ok: false, error }) : res.json({ ok: true })
})
// 手机上的「电脑」面板。阅读器关着时，同样的地址由看门程序（scripts/phone-door.mjs）回答 reader: false
app.get('/api/host', (req, res) => { const s = statusNow(); res.json({ reader: true, wakeSupported: process.platform === 'win32', wake: wantsDoor(getSettings()), online: s.online, launching: s.launching, canLaunch: s.canLaunch, ai: s.launchingBackend && !s.online ? s.launchingBackend : s.ai, defaultBackend: s.defaultBackend, backends: s.backends, agy: hasAgy(), ...(s.duo && { duo: s.duo }) }) })
app.post('/api/host/start', (req, res) => res.json({ ok: true }))
app.post('/api/host/stop', async (req, res) => {
  if (!wantsDoor(getSettings())) return res.status(409).json({ ok: false, error: T('关掉以后手机就打不开它了。先在电脑的「设置 → 手机阅读」里打开「阅读器关着时，也能从手机打开」') })
  if (addActive()) return res.status(409).json({ ok: false, error: T('正在加书，等加完（或取消）再关') })
  // 伴读开着时会把阅读器重新拉起来，所以先关它
  const error = await stopCompanion()
  if (error) return res.status(409).json({ ok: false, error })
  res.json({ ok: true })
  setTimeout(() => { flushAll(); process.exit(0) }, 500)
})
app.get('/api/books/:id/next-in-list', (req, res) => { const next = shelf.nextBookInLists(req.params.id); res.json({ next, ...(!next && { listsDone: shelf.listsDoneWith(req.params.id) }) }) })
// 伴读会话的 hooks 上报：{ model } 当前模型；{ idle: true } 这一轮结束。只有伴读会话（MOREAD_COMPANION=1）才会调用。
app.post('/api/companion/status', (req, res) => {
  const as = asWho(req.body?.backend), who = duoWho(as)
  // 双伴读刚关掉、他还没退出：别动留下那位的忙闲和模型
  if (duo.isDismissed(as)) {
    if (req.body?.idle) duo.dismissedIdle(as)
    return res.json({ ok: true, ignored: true })
  }
  // 双伴读：Claude 伴读终端里用户问了一句、答完了，答的话进公共记录（只有伴读会话的钩子会带 reply）
  if (who === 'claude' && req.body?.reply && isCompanionSession(req.body.session_id)) duo.terminal('claude', req.body.reply, currentBookId())
  // 这一轮结束：离线时也清掉忙（Gemini 驱动在 agy 退出后会先断开监听再报 idle，不清的话重连后一直显示忙、换书也等不到空闲）
  if (req.body?.idle) { companionContext.noteIdle(who); companionStatus.clearBusy(who); who ? duo.idle(who) : duo.dismissedIdle(as) }
  // Gemini 驱动：一条消息没处理成（超时 / agy 意外退出，重试后仍不行），记进足迹页「陪读问题与报错」。
  // 这时 agy 多半已经不在、阅读器显示离线，所以放在在线检查之前
  if (req.body?.failed) recordError('companion', new Error(String(req.body.failed.reason ?? 'failed').slice(0, 300)), { where: BACKENDS.includes(req.body.backend) ? req.body.backend : 'agy', kind: String(req.body.failed.kind ?? ''), bookId: req.body.failed.bookId ? String(req.body.failed.bookId) : undefined })
  if (!companionOnline(who)) return res.json({ ok: true, ignored: true })
  if (req.body?.backend) companionStatus.setBackend(String(req.body.backend), who)
  if (req.body?.model) companionStatus.setModel(String(req.body.model), who)
  res.json({ ok: true })
})
// Gemini 伴读可选的模型（`agy models`，缓存几分钟）。没装 agy：{ installed: false }
app.get('/api/agy/models', async (req, res) => res.json(req.query.check === '1' ? { installed: hasAgy() } : await listAgyModels({ fresh: req.query.fresh === '1' })))
// 换书时整理伴读上下文（server/companion-context.js）：scripts/companion.mjs 的守护循环轮询、动手前 begin、做完 end
// 双伴读开着时回答里带 duo: true（Gemini 驱动据此换会话文件、重写 agent 文件）；as 说的是哪一位
app.get('/api/companion/context', (req, res) => {
  const id = String(req.query.session ?? ''), as = asWho(req.query.as), who = duoWho(as)
  duo.dismissedPoll(as, id)
  if (duo.isDismissed(as)) return res.json({ pending: null, restarting: false, ...(duo.dismissNow(as) && { quit: true }) })
  if (id) companionContext.noteGuard(id, who)
  res.json({ ...companionContext.status(id, who), ...(quitNow(who) && { quit: true }), ...(who && { duo: true }) })
})
app.post('/api/companion/context/begin', (req, res) => { const who = duoWho(req.body?.as); res.json(quitting[who ?? 'one'] ? { ok: false, reason: 'quitting' } : companionContext.begin(String(req.body?.sessionId ?? ''), who)) })
app.post('/api/companion/context/end', (req, res) => res.json(companionContext.end({ sessionId: req.body?.sessionId ? String(req.body.sessionId) : null, book: req.body?.book ? String(req.body.book) : null, ok: req.body?.ok !== false, connected: req.body?.connected === true }, duoWho(req.body?.as))))

// ---------- 陪读问题与报错（足迹页） ----------

const VERSION = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
app.get('/api/issues', (req, res) => {
  const books = listBooks()
  const titles = Object.fromEntries(books.map(b => [b.id, b.title]))
  const formats = Object.fromEntries(books.map(b => [b.id, b.format]))
  res.json({ ...proactive.companionIssues(books.map(b => b.id)), titles, formats, errors: listErrors(20), version: VERSION })
})
// 复制给开发者：版本、系统、最近的报错；书名换成编号，路径和用户名隐去
app.get('/api/issues/report', (req, res) => {
  const books = listBooks().map(b => ({ id: b.id, title: b.title, rel: b.path, file: getBook(b.id)?.file }))
  const redact = makeRedactor({ books, dirs: [[getLibraryDir(), '<书库>'], [dataDir, '<data>'], [root, '<app>']] })
  res.type('text/plain').send(errorReport({ version: VERSION, build: BUILD, redact, extra: [`浏览器：${String(req.headers['user-agent'] ?? '').replace(/^Mozilla\/5\.0 /, '').slice(0, 160)}`] }))
})
// 阅读器页面里的脚本错误（每分钟最多记 20 条）
let webErrors = { minute: 0, n: 0 }
app.post('/api/errors', (req, res) => {
  const m = Math.floor(Date.now() / 60000)
  if (webErrors.minute !== m) webErrors = { minute: m, n: 0 }
  if (++webErrors.n <= 20) {
    const { message, where, stack, page } = req.body ?? {}
    recordError('web', { message: String(message ?? '').slice(0, 500) }, { where: [page, where].filter(Boolean).join(' ').slice(0, 200), stack: String(stack ?? '').split('\n').slice(0, 6).join('\n') })
  }
  res.json({ ok: true })
})
// 启动器发现代码更新过时请旧服务退出（先把没写盘的数据写完）
// ---------- 一键更新（server/updater.js；git clone 的安装才能用） ----------

// updater.js 只用 Node 内置模块、不能引 i18n，它的 reason / error 带着 reasonCode / errorCode，在这里翻成界面语言
const updateText = (code, vars, zh) => {
  switch (code) {
    case 'download': return T('这份 CC伴读 不是用 git clone 装的，没法一键更新。到 GitHub 下载新版本，解压后覆盖到这个文件夹即可（书、批注、设置都在 data、书库 文件夹和 config.local.json 里，不会被覆盖）。')
    case 'nogit': return T('没找到 git 命令。装好 Git（https://git-scm.com）后重开阅读器再试。')
    case 'detached': return T('当前没有停在任何分支上（detached HEAD），不自动更新。')
    case 'noUpstream': return T('分支 {branch} 没有对应的远程分支，不知道去哪儿取新版本。', vars)
    case 'ahead': return T('你在本地做过 {n} 个提交，和 GitHub 上的新版本分叉了，一键更新只做快进，不帮你合并。请自己用 git pull 合并。', vars)
    case 'dirty': return T('你改过这些文件，更新可能冲掉你的改动：{files}。先把改动挪走（git stash）或撤销后再更新。', { files: vars.files + (vars.more ? T(' 等 {n} 个', { n: vars.more }) : '') })
    case 'upToDate': return T('已经是最新版本')
    case 'stopFail': return T('阅读器服务停不下来（或者这个端口上跑的是另一个目录里的 CC伴读）')
    case 'startFail': return T('新版本的阅读器服务启动不了（详情见 data/server.log）')
    case 'npmFail': return T('npm install 失败（退出码 {code}）', vars)
    default: return zh
  }
}
const translateResult = r => !r?.error ? r : { ...r, error: updateText(r.errorCode, r.errorVars, r.error) + (r.rollbackError ? T('；退回也失败了：{msg}', { msg: r.rollbackError }) : '') }
const updatePayload = async info => ({
  ...info,
  ...(info.reason && { reason: updateText(info.reasonCode, info.reasonVars, info.reason) }),
  ...updater.lastCheck(), ...(info.checkedAt && { checkedAt: info.checkedAt, fetchError: info.fetchError === '连接 GitHub 超时' ? T('连接 GitHub 超时') : info.fetchError }),
  notes: (info.notes ?? []).map(n => ({ ...n, html: marked.parse(n.body) })),
  lastResult: translateResult(updater.lastResult()),
  companionOnline: proactive.channelOnline(),
})
// 各页面顶栏「设置」旁的小圆点：只看缓存，不联网
app.get('/api/update/badge', async (req, res) => {
  const info = await updater.cachedInspect()
  res.json({ available: !!info.available, version: info.remoteVersion ?? null })
})
// 打开书库页时领取更新提醒（24 小时一次，服务端记）；设置里关了自动检查或提醒就不弹
app.post('/api/update/popup/claim', async (req, res) => {
  const u = getSettings().update ?? {}
  if (u.autoCheck === false || u.popup === false) return res.json({ show: false })
  const p = await updater.claimPopup().catch(() => null)
  if (!p) return res.json({ show: false })
  res.json({ show: true, ...p, notes: p.notes.map(n => ({ version: n.version, title: n.title, body: n.body })) })
})
app.post('/api/update/popup/dismiss', (req, res) => res.json({ ok: updater.dismissPopup(req.body?.version) }))
app.get('/api/update', async (req, res) => { updater.forget(); res.json(await updatePayload(await updater.cachedInspect())) })
app.post('/api/update/check', async (req, res) => { const info = await updater.check(); updater.forget(); res.json(await updatePayload(info)) })
app.post('/api/update/apply', async (req, res) => {
  const info = await updater.inspect()
  if (!info.canUpdate) return res.status(409).json({ error: info.reason ? updateText(info.reasonCode, info.reasonVars, info.reason) : T('已经是最新版本') })
  // 更新会重启服务，没加完的书会丢：等加完（或取消）再更新
  if (addActive()) return res.status(409).json({ error: T('正在加书，等加完（或取消）再更新') })
  updater.launchApply()   // 另一个进程会把本服务停掉，换好代码再拉起
  res.json({ ok: true, from: info.version, to: info.remoteVersion })
})

// 桌面 / 开始菜单快捷方式（scripts/shortcuts.mjs），设置页「版本与更新」里的按钮
app.get('/api/shortcuts', async (req, res) => { try { res.json(await shortcutStatus(uiLang())) } catch (e) { res.json({ error: e.message }) } })
app.post('/api/shortcuts', async (req, res) => {
  try { res.json({ made: await createShortcuts({ desktop: req.body?.desktop !== false, startmenu: req.body?.startmenu !== false, lang: uiLang() }), ...await shortcutStatus(uiLang()) }) } catch (e) { res.status(500).json({ error: e.message }) }
})

// 开机启动（「启动」文件夹里的快捷方式），设置页「读书提醒」一节
app.get('/api/autostart', async (req, res) => { try { res.json({ ...await startupStatus(), open: !!getSettings().autostart?.open }) } catch (e) { res.json({ error: e.message }) } })
app.post('/api/autostart', async (req, res) => {
  try {
    const open = req.body?.open != null ? !!req.body.open : !!getSettings().autostart?.open
    if (req.body?.open != null) updateSettings({ autostart: { open } })
    const enabled = req.body?.enabled != null ? !!req.body.enabled : (await startupStatus()).enabled
    res.json({ ...await setStartup({ enabled, open, lang: uiLang() }), open })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// 读书提醒（server/reminders.js）
app.get('/api/reminders', (req, res) => res.json({ supported: notifySupported(), scheduler: schedulerState(), ...(reminderEngine()?.status() ?? {}) }))
// 计划任务脚本（scripts/remind-tick.mjs）见服务开着，就请服务来走这一轮（服务的数据有内存缓存，脚本不能绕过它写）
app.post('/api/reminders/tick', async (req, res) => {
  try { const r = await reminderEngine()?.tick(); res.json({ action: r?.action ?? 'off' }) }
  catch (e) { recordError('reminders', e, { where: 'tick' }); res.status(500).json({ error: e.message }) }
})
// 计划任务脚本离线时请 Claude 写了久未读消息，写进对话前发现服务起来了：交给服务存（服务的缓存里才是最新的对话）
app.post('/api/reminders/message', (req, res) => {
  const { id, bookId, text, at, section, by } = req.body ?? {}
  if (!getBook(bookId)) return res.status(400).json({ error: 'bad request' })
  try { res.json({ ok: true, added: addAwayMessage({ id, bookId, text, at, section, by }) }) }
  catch (e) { res.status(e.status ?? 500).json({ error: e.message }) }
})
app.post('/api/reminders/test', async (req, res) => {
  try { const m = await reminderEngine().test(); res.json({ ok: true, title: m.title, body: m.body }) }
  catch (e) { recordError('reminders', e, { where: 'test' }); res.status(500).json({ error: T('通知没能弹出：{error}', { error: e.message }) }) }
})

app.post('/api/shutdown', (req, res) => {
  res.json({ ok: true })
  setTimeout(() => { flushAll(); process.exit(0) }, 100)
})

// ---------- 终端侧（hooks） ----------

// UserPromptSubmit：返回当前阅读状态，同时把这句终端发言记入陪伴足迹（仅当用户最近在读书）
let lastTerminalPrompt = 0
app.all('/api/context', (req, res) => {
  // 上下文那几行由 server/reading-context.js 生成（Gemini 驱动也用它：?for=agy 返回 JSON，不带「调用 get_questions」，回复语言单列）
  const forAgy = req.query.for === 'agy'
  const post = req.method === 'POST'
  const { lines, reading, bookId: id } = readingContext({
    prompt: post && req.body?.prompt ? String(req.body.prompt) : null,
    recent: post && Array.isArray(req.body?.recent) ? req.body.recent.map(String) : [],
    sessionId: post ? req.body?.session_id : null,
    inboxHint: !forAgy, langLine: !forAgy, fence: forAgy,
  })
  // Gemini 驱动：只要这几行和回复语言（写进 agent 正文），不记足迹
  if (forAgy) return res.json({ lines, bookId: id, replyLangLine: replyLangLine() })
  const promptChars = Number(req.body?.promptChars ?? 0)
  // 伴读会话的终端里说了话：这一轮结束（Stop）之前不去重启它，也说明会话里已经有这本书的内容了
  if (req.method === 'POST' && promptChars > 0 && isCompanionSession(req.body?.session_id)) companionContext.noteWork({ terminal: true }, duoWho('claude'))
  // 双伴读：伴读会话（钩子带 companion，会话 id 也对得上）终端里的话进公共记录，Gemini 才接得上。斜杠命令、监听送来的通知不算
  if (duoOn() && post && req.body?.companion === true && isCompanionSession(req.body?.session_id) && /^(?!\s*(\/|<|\[墨知))\s*\S/.test(req.body.prompt ?? '')) duo.terminal('me', req.body.prompt, id)
  if (req.method === 'POST' && promptChars > 0 && reading) {
    lastTerminalPrompt = Date.now()
    store.logExchange({ role: 'user', kind: 'chat', source: 'terminal', bookId: id, chars: promptChars })
  }
  res.type('text/plain').send(lines.join('\n'))
})

// Stop：Claude 在终端答完一轮，记下回复字数（只配对读书期间的终端发言）
app.post('/api/footprint/reply', (req, res) => {
  const n = Number(req.body?.chars ?? 0)
  if (n > 0 && Date.now() - lastTerminalPrompt < 30 * 60000) {
    store.logExchange({ role: 'claude', kind: 'chat', source: 'terminal', bookId: currentBookId(), chars: n })
  }
  res.json({ ok: true })
})

// ---------- channel 桥接 ----------

// 待投递的消息（已格式化）。主动陪读事件原样投递，用户消息加上来源说明。
// 双伴读开着时：?as=claude|agy，只给轮到这一位的那条（server/duo.js），id 是这一轮的编号；不带 as = claude
app.get('/api/inbox/pending', (req, res) => {
  const as = asWho(req.query.as)
  if (duo.isDismissed(as)) return res.json([])
  // 换书后正在重启伴读：先不投递，留在收件箱里等新会话的监听连上来取
  if (companionContext.holding(duoWho(as))) return res.json([])
  // ?for=agy（Gemini 驱动）：用户的话、引文、世界书包进资料区块（server/inbox.js 的 fenceText）
  const fence = req.query.for === 'agy'
  const items = duoOn() ? duo.pending(as) : store.pendingInbox().map(i => ({ id: i.id, ...itemView(i, { fence }) }))
  // 进程中断后按投递前的记录检查是否已回。游标单独给驱动，不放进模型读到的 meta。
  if (fence && as === 'agy') for (const item of items) {
    const { kind, book_id: book, annotation_id: ann } = item.meta
    if (!book) continue
    if (kind === 'message' || kind === 'ask') item.messageCursor = store.listMessages(book).at(-1)?.id ?? null
    if (kind === 'reply' && ann) item.replyCount = store.listAnnotations(book).find(a => a.id === ann)?.replies?.length ?? 0
  }
  res.json(items)
})
function itemView(i, { fence, viewer }) {
  const meta = { kind: i.kind, book_id: i.bookId ?? '' }
  if (i.section != null) meta.section = String(i.section)
  if (i.kind === 'event') {
    meta.event = i.event
    if (i.taskId) meta.task_id = i.taskId
    return { content: i.text, meta }
  }
  if (i.annotationId) meta.annotation_id = i.annotationId
  if (i.listId) meta.list_id = i.listId
  if (i.requestId) meta.request_id = i.requestId
  // 世界书：扫描这条消息、选中的原文和这本书最近几条对话
  const recent = i.bookId ? store.listMessages(i.bookId).slice(-7).filter(m => m.text !== i.text).slice(-6).reverse().map(m => m.text) : []
  const wi = ['list', 'dict', 'gloss', 'translate'].includes(i.kind) ? '' : worldInfoFor([i.text, i.quote, ...recent], { companion: true })
  // 跨书联想：同一条消息会被轮询好几次，按消息 id 记住结果（冷却只算一次）
  const cl = ['list', 'dict', 'gloss', 'translate'].includes(i.kind) ? '' : crossLinks([i.text, i.quote], { bookId: i.bookId ?? null, key: i.id })
  const extra = fence ? [wi && fenceText('世界书', wi), cl && fenceText('跨书联想', cl)].filter(Boolean).join('\n') : [wi, cl].filter(Boolean).join('\n')
  return { content: formatInboxItem(i, { fence, viewer }) + (extra ? '\n\n' + extra : ''), meta }
}
duo.setItemView(itemView)
app.post('/api/inbox/ack', (req, res) => {
  if (duoOn()) { duo.ack(asWho(req.body?.as), [req.body?.ids ?? []].flat().map(String)); return res.json({ ok: true }) }
  const ids = new Set(req.body.ids ?? [])
  const list = store.listInbox()
  const taken = list.filter(i => ids.has(i.id) && !i.seen)
  for (const i of list) if (ids.has(i.id)) i.seen = true
  store.save(null, 'inbox', list)
  companionStatus.markBusy(taken)
  if (taken.length) companionContext.noteWork()
  res.json({ ok: true })
})
// 双伴读：Gemini 驱动交出去之后中断了、确认没写回，把发言权还回来。again = 轮到时会再给它一次
app.post('/api/inbox/release', (req, res) => res.json({ ok: true, again: duoOn() && duo.release(asWho(req.body?.as), String(req.body?.id ?? '')) }))

// 实时推送（Claude 留批注 / 说话时阅读器立即刷新）。channel 桥接连接时带 ?client=channel，用来判断 Claude 是否在线。
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  if (req.query.client === 'channel' && isBridge(req.query.backend) && (duoOn() || proactive.channelOnline())) return res.sendStatus(409)
  res.flushHeaders()
  const isChannel = req.query.client === 'channel', as = BACKENDS.includes(req.query.backend) ? req.query.backend : 'claude'
  const send = e => res.write(`data: ${JSON.stringify(e.item && (e.type === 'annotation' || e.type === 'message') ? { ...e, item: withBy(e.item) } : e)}\n\n`)
  const ping = setInterval(() => res.write(': ping\n\n'), 25000)
  events.on('change', send)
  if (isChannel) {
    // 哪个后端在伴读：Gemini 驱动连上时带 backend=agy，Claude 的 watch.mjs 不带
    companionStatus.connect(as, 1)
    companionStatus.setBackend(as, duoWho(as))
    proactive.setChannelClient(1, duoWho(as))
  }
  req.on('close', () => {
    clearInterval(ping)
    events.off('change', send)
    if (isChannel) {
      companionStatus.connect(as, -1)
      proactive.setChannelClient(-1)
      if (!companionStatus.connected(as)) duo.dismissedGone(as)
      if (duoOn() ? !duo.online(as) : !proactive.channelOnline()) companionStatus.clearBusy(duoWho(as))
    }
  })
})

// ---------- 静态资源 ----------

app.use('/vendor/foliate', express.static(path.join(root, 'vendor/foliate-js')))
app.use('/vendor/uqr', express.static(path.join(root, 'vendor/uqr')))
app.use('/vendor/pdfjs', express.static(pkgDir('pdfjs-dist')))
app.use('/vendor/marked', express.static(path.join(pkgDir('marked'), 'lib')))
app.use(express.static(path.join(root, 'web')))

// 接口里没接住的错误：记下来，返回 500
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed' || err?.status === 413 || err?.status < 500) return res.status(err.status ?? 400).json({ error: err.message })
  recordError('http', err, { where: `${req.method} ${req.path}` })
  console.error(err)
  if (!res.headersSent) res.status(500).json({ error: err.message })
})

try { cleanStaleParts() } catch (e) { console.error(e) }
scan()
initTagSuggest()
proactive.setSectionsLoader(id => loadBook(id)?.sections)
proactive.restoreSessions(listBooks().map(b => b.id))
duo.start()
initOcr(config.ocr)
setInterval(() => { try { scan() } catch (e) { console.error(e); recordError('library', e, { where: 'scan' }) } }, 30000)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopTagSuggest(); flushAll(); process.exit(0) })
let listening = false
process.on('exit', () => { stopTagSuggest(); flushAll(); if (listening && wantsDoor(getSettings())) spawnDoor() })   // 阅读器关了，手机还要能把它打开

startReminders({ port: config.port, companionOnline: () => proactive.channelOnline() })
// 读书提醒的计划任务和 ccreader:// 协议跟着开关走；从 1.1 升级上来、提醒开着的，在这里补注册
function syncRemindTask() {
  return syncScheduler(!!getSettings().reminders?.enabled)
    .catch(e => { console.error(`[提醒] 计划任务：${e.message}`); recordError('reminders', e, { where: 'scheduler' }) })
    .finally(() => setLinks({ protocol: schedulerState().protocol }))
}
syncRemindTask()
updater.startAutoCheck(() => getSettings().update?.autoCheck !== false)

app.listen(config.port, '127.0.0.1', () => {
  listening = true
  console.log(`CC伴读已启动：http://127.0.0.1:${config.port}`)
  console.log(`书库目录：${getLibraryDir()}（放入 PDF / EPUB / TXT / MOBI 等即可，30 秒自动扫描）`)
  syncRemote({ app, root, mainPort: config.port })
  console.log(`MCP 接口：http://127.0.0.1:${config.port}/mcp`)
})
