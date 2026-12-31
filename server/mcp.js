// 给 Claude Code 的 MCP 工具。命名与 MoRead 的 ReaderToolset 对齐。
import { isBridge } from './backends.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { currentBookId, getBook, listBooks, loadBook, readableFile, setTocOverride, summary } from './library.js'
import { grep } from './search.js'
import { readEpubImage, normalizeChars } from './extract.js'
import * as store from './store.js'
import { getSettings } from './settings.js'
import { chapterAt, chaptersOf, channelOnline, isComic, quotaStatus, useAnnotationQuota } from './proactive.js'
import { EPS, offsetAt, quoteFrac, readPermit } from './read-pos.js'
import { currentBackend, currentModel } from './companion-status.js'
import * as duo from './duo.js'
import { callFor, duoGuide, duoOn, NAMES, speakerOf } from './speakers.js'
import { recordUse } from './memory-usage.js'
import { CORE_MAX, coreMemories, deleteMemory, getBookSummary, getMemory, MEMORY_KINDS, recallMemories, saveBookSummary, saveMemory, updateMemory } from './memory.js'
import { listOutlines, listTerms, saveOutline, saveTerm } from './knowledge.js'
import { drawComicMap, comicTarget, validPin } from './comic-map.js'
import { comicContext, comicLines } from './comic-ocr.js'
import { renderPdfPage } from './render.js'
import { formatInboxItem } from './inbox.js'
import fs from 'node:fs'
import { attachmentFile } from './attachments.js'
import * as shelf from './shelf.js'

import { READ_STATUS } from './library.js'
import { startImport, getJob } from './web-import.js'
import { recordError } from './errors.js'
import { fictionProgress, registerFictionTools, unreadGate } from './mcp-fiction.js'
import { registerLangTools } from './lang-mcp.js'
import { personaTag } from './persona-api.js'

// 1.7：伴读写下的东西记一个 model（原始模型 id，伴读当前上报的那个；没在线 / 没上报就不写）。只加字段，不动旧数据
// 双伴读（1.11）开着时另记 by：是哪一位写的
const modelTag = as => {
  // 刚被请走的那位（开关关掉时他还在说）：共用的模型已经是留下那位的了，只记是谁
  if (duo.isDismissed(as)) return { by: as }
  const on = duoOn(), m = (on ? duo.online(as) : channelOnline()) ? currentModel(as) : null
  return { ...(m && { model: m }), ...((on || isBridge(currentBackend()) && channelOnline()) && { by: on ? as : currentBackend() }) }
}
import { formatResults as formatNoteResults, getNote, headLine as noteHeadLine, searchNotes, SOURCES as NOTE_SOURCES } from './notes-index.js'

// 防剧透上限：全局关掉防剧透或这本书「我不怕剧透」时不限（null），否则是用户读到过的最远处
const guardUpto = id => getSettings().spoilerGuard === false || shelf.spoilerOk(id) ? null : store.knownFurthest(store.getState(id))

// 学习摘要也防剧透：覆盖到的位置（upto）超过用户读到过的最远处就先不给（旧摘要没有 upto 照给）
function visibleSummary(id) {
  const sum = getBookSummary(id)
  const upto = guardUpto(id)
  if (!sum || sum.upto == null) return sum
  return upto == null || sum.upto <= upto ? sum : null
}

const MAX_READ_CHARS = 8000

const text = s => ({ content: [{ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s, null, 1) }] })
const fail = s => ({ content: [{ type: 'text', text: s }], isError: true })

function resolve(bookId) {
  const id = bookId || currentBookId()
  if (!id) return { error: '还没有正在读的书。先用 list_books 看看书库，或请用户在阅读器里打开一本。' }
  const book = getBook(id)
  if (!book) return { error: `找不到书籍 ${id}` }
  if (!book.meta) return { error: `《${summary(book).title}》还在解析中（${book.status.stage}），稍后再试。` }
  return { id, book, meta: book.meta }
}

const comicPosition = {
  cell: z.string().max(8).optional().describe('漫画格号如 D4.F2 或 OCR 行号 L1；与 pin 二选一'),
  pin: z.object({ x:z.number().min(0).max(1), y:z.number().min(0).max(1) }).optional()
    .describe('直接定位。原图左上角为 (0,0)，右下角为 (1,1)，例如横向36%纵向42%填 x=0.36,y=0.42。先用 locate_comic 核对。'),
}
function resolveTarget(id,section,cell,pin) {
  if (cell != null && pin) return null
  return pin ? { ...pin, direct:true, span:0 } : comicTarget(cell,comicLines(id,section))
}

const sectionName = (meta, s) => isComic(meta) ? `第${s + 1}页` : meta.format === 'pdf' ? `第${s}页` : `第${s}节`

function tocItemFor(meta, section) {
  let hit = null
  for (const t of meta.toc) if (t.section != null && t.section <= section && (!hit || t.section >= hit.section)) hit = t
  return hit?.title ?? null
}

/** 阅读范围：默认只到读过的最远位置（防剧透 / 跟上用户节奏）。「进入章节时批注」会临时放开到本章末尾。
 * 重读第 n 遍时按历次读到过的最远处算（用户已经知道的内容不算剧透）。 */
function scopeOf(id, meta, includeUnread, consent) {
  const furthest = store.knownFurthest(store.getState(id))
  if (!getSettings().spoilerGuard || furthest == null) return { max: Infinity, furthest }
  // 小说读未读部分要先问过用户（mcp-fiction.js unreadGate）；学习类照旧
  if (includeUnread) { const error = unreadGate(id, consent); return error ? { error, max: furthest, furthest } : { max: Infinity, furthest } }
  // reach：读到的位置（不含）。EPUB 一节可能很长，最远那一节只到用户看过的地方（1.8.1）
  const reach = Math.max(store.knownReach(store.getState(id)), readPermit(id) ?? -1)
  return { max: Math.max(furthest, Math.ceil(reach) - 1), reach, furthest }
}
/** 这一节里用户读到的部分的长度（字）；整节都读过返回全长。 */
const readableChars = (s, scope) => scope.reach == null || s.index + 1 <= scope.reach + EPS ? s.text.length : offsetAt(s.text, scope.reach - s.index)
/** 只留用户读到的部分（书的内容本身不动）。 */
const readableSection = (s, scope) => { const n = readableChars(s, scope); return n < s.text.length ? { ...s, text: s.text.slice(0, n) } : s }

const chars = s => [...(s ?? '')].length

/** EPUB：屏幕上显示的是这一节的第几到第几字（read_book_section 的 start_char / end_char）。 */
function onScreen(id, p) {
  const s = p.inTo != null && loadBook(id).sections.find(x => x.index === p.section)
  return s ? { on_screen: { start_char: offsetAt(s.text, p.inFrom ?? 0), end_char: offsetAt(s.text, p.inTo), section_chars: s.text.length } } : {}
}

/** get_reading_progress 里「第几遍」「读完」的说法（和 proactive.js 的 session_end 任务一致）。 */
export function readingLines(meta, state) {
  const n = store.readingNo(state)
  const past = store.pastReadings(state)
  const day = iso => iso ? iso.slice(0, 10) : null
  const known = store.knownFurthest(state)
  const out = {}
  if (n > 1) {
    const prev = past.at(-1)
    out.reading = `第 ${n} 遍（${day(state.reading.startedAt)} 开始）；上一遍${prev?.finishedAt ? `读完于 ${day(prev.finishedAt)}` : `没读完，读到 ${prev?.furthest != null ? sectionName(meta, prev.furthest) : '开头'}`}。旧批注都还在，可以对照上一遍的想法聊`
    if (known != null && known > (state.furthest ?? -1)) out.known_upto = `以前读到过 ${sectionName(meta, known)}，这之前的内容用户都知道（防剧透按这里算）`
  }
  if (state.finished) out.finished = n > 1 ? `第 ${n} 遍已读完（${day(state.finished.at)}）` : `已读完（${day(state.finished.at)}）。之后的翻看只是重翻，不是正式的第 2 遍`
  return out
}

// as：连上来的是哪一位（/mcp = claude，/mcp?as=agy = Gemini）；双伴读关着时不影响任何输出
export function createMcpServer(as = 'claude') {
  const two = duoOn(), called = callFor(as), partner = NAMES[as === 'agy' ? 'claude' : 'agy']
  const server = new McpServer({ name: 'moread-desk', version: '0.2.0' }, {
    instructions: 'CC伴读：读取用户在本地阅读器里的进度、正文、划线，并能在书页上留下批注、在侧栏说话。默认只读取用户已读范围。' + (two ? `\n\n${duoGuide(as)}` : ''),
  })
  const toArg = two ? { to: z.enum(['user', 'claude', 'gemini']).optional().describe(`这句话对谁说，默认 user；想让 ${partner} 接话就写 ${partner === 'Gemini' ? 'gemini' : 'claude'}（用户也看得到）`) } : {}
  // 工具执行出错（不是参数不对那种预料中的失败）记进报错记录，再照常交给 SDK 返回给 Claude
  const register = server.registerTool.bind(server)
  server.registerTool = (name, config, handler) => register(name, config, async (...args) => {
    try { return await handler(...args) } catch (e) { recordError('mcp', e, { tool: name, bookId: args[0]?.book_id }); throw e }
  })

  const bookArg = { book_id: z.string().optional().describe('书籍 ID，省略则为用户当前正在读的书') }
  const unreadArg = {
    include_unread: z.boolean().optional().describe('是否包含用户还没读到的部分。仅在用户明确同意时才设为 true'),
    user_consent: z.string().optional().describe('小说：用户同意被剧透的原话（照抄）。小说读未读部分必须先问用户，没有这一项会被拒绝'),
  }

  server.registerTool('list_books', {
    description: '列出书库里的书：阅读进度、阅读状态（未读 / 在读 / 读完 / 搁置）、类型（学习 / 小说）、分类（所在文件夹）和标签。可按状态或标签筛选。',
    inputSchema: {
      status: z.enum(['unread', 'reading', 'finished', 'shelved']).optional().describe('只看某种阅读状态'),
      tag: z.string().optional().describe('只看带这个标签或在这个分类（文件夹）里的书'),
    },
  }, async ({ status, tag }) => {
    const books = listBooks().filter(b => (!status || b.readStatus === status) && (!tag || b.tags.includes(tag) || b.category === tag))
    if (!books.length) return text('没有符合条件的书。')
    return text(books.map(b => ({
      id: b.id, title: b.title, author: b.author, format: b.format, path: b.path,
      pages: b.sectionCount, progress: b.progress ? `${b.progress.label ?? ''} (${Math.round((b.progress.fraction ?? 0) * 100)}%)` : '未开始',
      read_status: READ_STATUS[b.readStatus],
      type: b.kind === 'fiction' ? (['cbz','cbr'].includes(b.format) ? '漫画' : '小说') : b.kindHint ? '学习（看起来像小说，没设过）' : '学习',
      category: b.category || undefined, tags: b.tags.length ? b.tags : undefined,
      status: b.status.stage, vectors: !!b.status.vectors, scanned: b.scanned,
    })))
  })

  server.registerTool('import_web_pages', {
    description: '把网页存进书库，变成可以阅读、检索、批注的 EPUB（存在书库的「网页」文件夹）。用户说「把这几篇文章存下来读」时用。一次最多 20 个网址；已经导入过的会跳过（force 可强制重新导入）。需要登录、靠 JavaScript 显示内容的页面会失败，结果里有原因。',
    inputSchema: {
      urls: z.array(z.string()).min(1).max(20).describe('网页地址（http / https）'),
      force: z.boolean().optional().describe('已导入过的也重新导入'),
    },
  }, async ({ urls, force }) => {
    const { jobId, total, promise } = startImport(urls, { force })
    if (!total) return fail('没有找到有效的网址（只支持 http / https）')
    // 最多等 90 秒：带图的网页很慢，等全部完成可能超过 MCP 客户端的超时。到点就返回已完成的，剩下的在后台继续
    let timer
    const finished = await Promise.race([promise.then(() => true), new Promise(r => { timer = setTimeout(() => r(false), 90000) })])
    clearTimeout(timer)
    const job = getJob(jobId)
    const items = job.items.map(({ url, status, title, file, reason }) => ({ url, status: status === 'pending' ? 'importing' : status, title, file, reason }))
    if (finished) return text(items)
    return text({ jobId, note: `还有 ${job.total - job.done} 个网址没导完，会继续在后台导入，书库里会陆续出现，不用重新导入。`, items })
  })

  server.registerTool('set_book_tags', {
    description: '给书加 / 去标签（一本书可以有多个标签；所在文件夹另算分类，不用打成标签）。只在用户要求整理书库、或请你给书分类时用。先 list_books 看现有标签，尽量沿用已有的叫法，别造近义的新标签。',
    inputSchema: {
      book_id: z.string(),
      add: z.array(z.string()).optional().describe('要加的标签，简短，如「设计」「交互」「入门」'),
      remove: z.array(z.string()).optional().describe('要去掉的标签'),
    },
  }, async ({ book_id, add = [], remove = [] }) => {
    const book = getBook(book_id)
    if (!book) return fail(`找不到书籍 ${book_id}`)
    const tags = shelf.editBookTags(book_id, { add, remove })
    return text(`《${summary(book).title}》现在的标签：${tags.join('、') || '（无）'}`)
  })

  const backupSchema = z.object({
    title: z.string().describe('备选书的书名（不带书名号）'),
    author: z.string().optional(),
    note: z.string().optional().describe('什么情况下换读它，如「若读起来太像教材，改读这本作主通史」'),
    book_id: z.string().optional().describe('书库里已有的书传它的 id'),
  })
  const listLine = (it, n, nextId) => `${n + 1}. ${it.role !== 'main' ? `［${shelf.ROLES[it.role]}，不计入进度］` : ''}${it.part ? `《${it.part.bookTitle}》里的「${it.title}」（分册：${it.part.fromTitle === it.part.toTitle ? it.part.fromTitle : `${it.part.fromTitle} 至 ${it.part.toTitle}`}，只按这一部分算进度）` : `《${it.title}》`}${it.author ? ` ${it.author}` : ''} · ${it.inLibrary ? `${READ_STATUS[it.status]}${it.status === 'reading' ? ` ${Math.round(it.fraction * 100)}%` : ''} · book_id=${it.openId}` : '不在书库'}${it.id === nextId ? ' ← 下一本' : ''}${it.addedBy === 'claude' ? (two ? '（伴读推荐的）' : '（你推荐的）') : ''}  [item_id=${it.id}]`
    + (it.alts?.length ? `\n   替换版本：${it.alts.map(a => `《${a.title}》${a.inLibrary ? `（${READ_STATUS[a.status]}${a.status === 'reading' ? ` ${Math.round(a.fraction * 100)}%` : ''}，book_id=${a.bookId}）` : '（不在书库）'}`).join('、')}${it.openId && it.openId !== it.bookId ? `；用户在读的是 book_id=${it.openId}` : ''}` : '')
    + (it.note ? `\n   ${it.note}` : '')
    + (it.backups?.length ? it.backups.map(b => `\n   备选：《${b.title}》${b.author ? ` ${b.author}` : ''}${b.inLibrary ? `（${READ_STATUS[b.status]}，book_id=${b.bookId ?? b.openId}）` : '（不在书库）'}${b.note ? ` — ${b.note}` : ''}  [backup_id=${b.id}]`).join('') : '')
    + (it.swap ? `\n   （由《${it.swap.prev.title}》改用而来，原来那本${shelf.SWAP_OLD[it.swap.old]}；可用 edit_items.undo_swap 换回）` : '')

  server.registerTool('list_reading_lists', {
    description: '查看用户的书单（有顺序的读书计划，可以包含书库里还没有的书）：每本书的阅读状态、下一本该读哪本。用户问「接下来读什么」「我的书单」时先看这个。'
      + '条目可能带「替换版本」（同一本书的其他译本 / 版本，读哪本都算，状态取进度最好的那本），也可能是「分册」（只读某本合集里的一部分，进度、读完只按那一部分算）。'
      + '条目有身份：主读（默认）/ 可选（需要时再补读）/ 只查阅，后两种不计入书单进度，「下一本」也跳过它们。条目还可能挂着「备选」（另一本书，备注写了什么情况下换读它）。',
    inputSchema: { list_id: z.string().optional().describe('书单 id 或名字；省略则列出全部书单') },
  }, async ({ list_id }) => {
    const lists = list_id ? [shelf.getList(shelf.findList(list_id)?.id)].filter(Boolean) : shelf.listLists()
    if (!lists.length) return text(list_id ? `找不到书单 ${list_id}` : '还没有书单。可以用 save_reading_list 新建。')
    return text(lists.map(l => [
      `## ${l.name}（list_id=${l.id}，读完 ${l.done}/${l.count}${l.count !== l.items.length ? `，另有 ${l.items.length - l.count} 本可选 / 只查阅` : ''}）`,
      l.description || null,
      ...l.items.map((it, n) => listLine(it, n, l.nextItemId)),
    ].filter(Boolean).join('\n')).join('\n\n'))
  })

  server.registerTool('save_reading_list', {
    description: '新建书单，或往已有书单里加书、改名、改说明、调整顺序。用户请你推荐一个领域的入门书单、或说「把这本加进书单」时用；推荐的书直接加进去（不必在书库里），用户可以自己删。'
      + '书单是有顺序的学习路径：按「先读什么、再读什么」排，note 写一句为什么读它、读到哪一步读它。书单里已经有的书会自动跳过。'
      + '替换版本：用户书库里同一本书有几个译本 / 版本 / 文件时，主书放 book_id（或 title），其余放 alts，读哪本都算这一条。'
      + '分册：只该读合集 / 全集 / 多卷本里的一篇或一册时，给 part（book_id 是那本合集，chapter_from / chapter_to 照 list_chapters 里的目录标题写），title 写这一部分的名字；同一本合集可以按不同分册出现多次。'
      + '已有条目用 edit_items 改：add_alts / remove_alts / make_main 管替换版本，part 设成分册、part: null 改回整本。'
      + '身份 role：main 主读（默认，计入进度和「下一本」）/ optional 可选（需要时再补读）/ reference 只查阅，后两种不计入书单进度。'
      + '备选 backups：设计书单时给某一条预先挂上的**另一本书**（不是同一本书的版本，那是 alts），note 写换读的条件，如「若读起来太像教材，改读这本作主通史」；可以不在书库里。'
      + '改用 use_backup：只在用户明确说要换成备选时用（不要自作主张），备选成为这一条的主读，原来那本按 old 去处理（默认留作备选，可以换回）；undo_swap 撤销最近一次改用。',
    inputSchema: {
      list_id: z.string().optional().describe('已有书单的 id 或名字；省略则新建（这时 name 必填）'),
      name: z.string().optional().describe('书单名，如「UI/UX 入门」'),
      description: z.string().optional().describe('书单说明：这条路径为什么这么排、适合谁'),
      items: z.array(z.object({
        title: z.string().describe('书名（不带书名号）'),
        author: z.string().optional(),
        note: z.string().optional().describe('为什么读、读到哪一步读它，一两句'),
        book_id: z.string().optional().describe('书库里已有的书传它的 id'),
        alts: z.array(z.string()).optional().describe('替换版本：书库里同一本书的其他版本，传 book_id 或书名'),
        role: z.enum(['main', 'optional', 'reference']).optional().describe('身份：main 主读（默认）/ optional 可选 / reference 只查阅'),
        backups: z.array(backupSchema).optional().describe('备选书：另一本书，note 写换读它的条件'),
        part: z.object({
          book_id: z.string().describe('合集那本书的 book_id'),
          chapter_from: z.string().describe('从哪个目录项开始（list_chapters 里的标题）'),
          chapter_to: z.string().optional().describe('到哪个目录项为止（含）；省略则只有 chapter_from 这一项'),
        }).optional().describe('分册：这一条只读这本书里的一部分；title 写这一部分的名字（省略就用目录项标题）'),
      })).optional(),
      edit_items: z.array(z.object({
        item_id: z.string(),
        add_alts: z.array(z.string()).optional().describe('加替换版本：book_id 或书名（必须在书库里）'),
        remove_alts: z.array(z.string()).optional().describe('移除替换版本的 book_id'),
        make_main: z.string().optional().describe('把这个替换版本（book_id）换成主书'),
        part: z.object({ book_id: z.string().optional(), chapter_from: z.string(), chapter_to: z.string().optional(), title: z.string().optional() }).nullable().optional().describe('设成分册（book_id 省略则用条目现在的书）；null 改回整本书'),
        note: z.string().optional(),
        role: z.enum(['main', 'optional', 'reference']).optional().describe('改身份：main 主读 / optional 可选 / reference 只查阅'),
        add_backups: z.array(backupSchema).optional().describe('挂上备选书'),
        remove_backups: z.array(z.string()).optional().describe('去掉备选（backup_id 见 list_reading_lists）'),
        edit_backups: z.array(z.object({ backup_id: z.string(), note: z.string().optional(), title: z.string().optional(), author: z.string().optional() })).optional().describe('改备选的备注 / 书名 / 作者'),
        use_backup: z.object({
          backup_id: z.string().describe('要改用的备选：backup_id（或它的书名）'),
          old: z.enum(['backup', 'reference', 'optional', 'remove']).optional().describe('原来那本去哪：backup 留作备选（默认，可换回）/ reference 改为只查阅 / optional 改为可选 / remove 移出书单'),
        }).optional().describe('改用备选：只在用户明确要换时用'),
        undo_swap: z.boolean().optional().describe('撤销这一条最近一次改用，换回原来那本'),
      })).optional().describe('改已有条目（item_id 见 list_reading_lists）'),
      position: z.number().int().min(1).optional().describe('items 插到第几位（从 1 开始），省略则加在末尾'),
      move: z.array(z.object({ item_id: z.string(), position: z.number().int().min(1) })).optional().describe('调整条目的位置（在删除、加书之后执行，position 按那时的顺序算）'),
      remove_item_ids: z.array(z.string()).optional().describe('从书单里删掉的条目（item_id 见 list_reading_lists）'),
      message: z.string().optional().describe('给用户的一段话，显示在书单顶部（用户在书单页请你推荐时用它回答，不要用 say）'),
    },
  }, async ({ list_id, name, description, items = [], position, move = [], remove_item_ids = [], edit_items = [], message }) => {
    let l = list_id ? shelf.findList(list_id) : null
    if (list_id && !l) return fail(`找不到书单 ${list_id}。用 list_reading_lists 看看有哪些，或省略 list_id 新建。`)
    if (!l) {
      if (!name) return fail('新建书单需要 name。')
      l = shelf.createList({ name, description, by: 'claude' })
    } else if (name != null || description != null) shelf.updateList(l.id, { name, description })
    if (remove_item_ids.length) shelf.removeItems(l.id, remove_item_ids)
    const partSpec = p => p && { bookId: p.book_id, fromTitle: p.chapter_from, toTitle: p.chapter_to ?? p.chapter_from }
    const bkSpec = b => ({ title: b.title, author: b.author, note: b.note, bookId: b.book_id })
    const r = items.length ? shelf.addItems(l.id, items.map(i => ({ ...i, bookId: i.book_id ?? i.part?.book_id, part: partSpec(i.part), backups: i.backups?.map(bkSpec) })), { position: position != null ? position - 1 : undefined, by: 'claude' }) : { added: [], skipped: [] }
    const errors = [...(r.errors ?? [])]
    for (const e of edit_items) {
      const steps = [
        ...(e.add_alts ?? []).map(a => ({ addAlt: a })), ...(e.remove_alts ?? []).map(a => ({ removeAlt: a })),
        ...(e.make_main ? [{ makeMain: e.make_main }] : []),
        ...(e.part !== undefined ? [{ part: e.part && partSpec(e.part), ...(e.part?.title && { title: e.part.title }) }] : []),
        ...(e.note != null ? [{ note: e.note }] : []),
        ...(e.role ? [{ role: e.role }] : []),
        ...(e.add_backups ?? []).map(b => ({ addBackup: bkSpec(b), by: 'claude' })),
        ...(e.edit_backups ?? []).map(b => ({ editBackup: { id: b.backup_id, note: b.note, title: b.title, author: b.author } })),
        ...(e.remove_backups ?? []).map(id => ({ removeBackup: id })),
        ...(e.use_backup ? [{ useBackup: { id: e.use_backup.backup_id, old: e.use_backup.old ?? 'backup' } }] : []),
        ...(e.undo_swap ? [{ undoSwap: true }] : []),
      ]
      for (const p of steps) {
        const x = shelf.updateItem(l.id, e.item_id, p)
        if (!x) { errors.push(`找不到条目 ${e.item_id}`); break }
        if (x.error) errors.push(`${e.item_id}：${x.error}`)
      }
    }
    for (const m of move) shelf.updateItem(l.id, m.item_id, { position: m.position - 1 })
    if (message != null) shelf.updateList(l.id, { reply: message, ...(duoOn() && { by: as }) })
    const v = shelf.getList(l.id)
    return text([
      `书单「${v.name}」（list_id=${v.id}）已保存${r.added.length ? `，新加 ${r.added.length} 本` : ''}${r.skipped.length ? `，${r.skipped.map(t => `《${t}》`).join('')}已经在书单里，跳过` : ''}。${errors.length ? `\n没做成的：${errors.join('；')}\n` : ''}现在的顺序：`,
      ...v.items.map((it, n) => listLine(it, n, v.nextItemId)),
    ].join('\n'))
  })

  server.registerTool('get_reading_progress', {
    description: '查看用户当前读到哪里：书名、位置、所在章节、读过的最远位置、当前选中的文字、今日阅读时长、未处理的提问数。陪读时应先调用它。',
    inputSchema: { ...bookArg },
  }, async ({ book_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const { id, meta } = r
    const state = store.getState(id)
    const p = state.progress
    const g = store.load(null, 'global', {})
    const selection = g.selection?.bookId === id ? g.selection : null
    const days = Object.keys(state.readingLog).sort()
    return text({
      book_id: id, title: meta.title, author: meta.author, format: meta.sourceFormat ?? meta.format,
      file: getBook(id).file,
      total: `${meta.sectionCount}${meta.sectionUnit}`,
      current: p ? { section: p.section, where: sectionName(meta, p.section), ...onScreen(id, p), label: p.label, chapter: p.tocLabel ?? tocItemFor(meta, p.section), percent: Math.round((p.fraction ?? 0) * 100), updated_at: p.updatedAt } : null,
      chapter_range: p && chapterAt(meta, p.section) ? (({ title, start, end }) => ({ title, start, end }))(chapterAt(meta, p.section)) : undefined,
      learning_summary: visibleSummary(id) ?? undefined,
      reading_lists: (l => l.length ? l.map(x => `「${x.name}」${shelf.placeLabel(x)}${x.item?.part ? `（书单里是其中的「${x.item.title}」）` : ''}${x.next ? `，下一本${shelf.itemLabel(x.next)}` : x.allDone ? '，书单的主读都读完了' : ''}`) : undefined)(shelf.listsWithBook(id)),
      reading_list_backup: (b => b.length ? b.map(x => `这本书是书单「${x.listName}」里《${x.itemTitle}》的备选（还没改用）${x.note ? `，备注：${x.note}` : ''}。用户明确说要换成它时，用 save_reading_list 的 edit_items.use_backup（item_id=${x.itemId}，backup_id=${x.backupId}）。`) : undefined)(shelf.backupsWithBook(id)),
      furthest_read: state.furthest != null ? sectionName(meta, state.furthest) : null,
      ...readingLines(meta, state),
      selection: selection ? { section: selection.section, text: selection.text, at: selection.at } : null,
      reading_minutes_today: Math.round((state.readingLog[store.today()] ?? 0) / 60),
      reading_days: days.length,
      pending_questions: two ? duo.waitingFor(as) : store.pendingInbox({ questionsOnly: true }).length,
      proactive_quota_today: (({ annotations, annotationMax }) => `主动批注 ${annotations}/${annotationMax}`)(quotaStatus()),
      scanned_pdf: meta.scanned || undefined,
      ...fictionProgress(id, meta, scopeOf(id, meta, false).max),
      tip: meta.format === 'pdf' ? '需要看页面上的图/公式/代码截图时，用 view_page 看整页，小图用 region 放大。' : undefined,
    })
  })

  // 接上前情：伴读刚开始（尤其是换书后自动开的新会话）时一次拿到这本书的学习摘要、最近的批注和最近几条伴读对话，
  // 不用把整本书的批注全列出来
  server.registerTool('get_recent_context', {
    description: `接上前情：核心记忆（对用户长期有用的事）、这本书的学习摘要、最近的划线和批注（用户的和${two ? '你们俩的' : '你的'}，含讨论）、伴读面板里最近几条对话。伴读开始时、换书后重新开始时先调用它，心里有数就好，不必向用户复述。`,
    inputSchema: { ...bookArg, annotations: z.number().int().min(0).max(30).optional().describe('最近几条批注，默认 8'), messages: z.number().int().min(0).max(30).optional().describe('最近几条对话，默认 10') },
  }, async ({ book_id, annotations = 8, messages = 10 }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const { id, meta } = r
    const state = store.getState(id)
    const upto = guardUpto(id)
    const clip = (t, n) => { t = String(t ?? ''); return t.length > n ? t.slice(0, n) + '…' : t }
    // 只给读到过的地方的批注（「进入章节时」可能提前留在后面），防剧透
    const anns = store.listAnnotations(id).filter(a => upto == null || a.section <= upto)
      .map(a => ({ a, at: Math.max(Date.parse(a.createdAt) || 0, ...a.replies.map(x => Date.parse(x.at ?? x.createdAt) || 0)) }))
      .sort((x, y) => y.at - x.at).slice(0, annotations).map(({ a }) => ({
        id: a.id, where: sectionName(meta, a.section), by: called(a), quote: clip(a.quote, 120), note: a.note ? clip(a.note, 300) : undefined,
        replies: a.replies.length ? a.replies.slice(-4).map(x => `${called(x)}：${clip(x.text, 300)}`) : undefined,
      }))
    // 对话也只给读到过的地方的（和批注一样防剧透）
    const msgs = store.listMessages(id).filter(m => upto == null || m.section == null || m.section <= upto).slice(-messages).map(m => ({
      by: m.role === 'claude' || m.role === 'user' ? called(m) : m.role, ...(two && m.to && { to: m.to === as ? '你' : NAMES[m.to] }), at: m.at, where: m.section != null ? sectionName(meta, m.section) : undefined, text: clip(m.text, 600),
    }))
    const cores = coreMemories(id)
    recordUse(cores.map(c => c.id), 'boot')
    return text({
      book_id: id, title: meta.title, book_type: shelf.isFiction(id) ? 'fiction' : 'study',
      current: state.progress ? sectionName(meta, state.progress.section) : null,
      learning_summary: visibleSummary(id) ?? '（还没有）',
      recent_annotations: anns.length ? anns : '（还没有）',
      recent_messages: msgs.length ? msgs : '（还没有）',
      core_memories: cores.length ? cores : '（还没有）',
    })
  })

  server.registerTool('list_chapters', {
    description: '列出目录，并标出用户已读 / 未读。',
    inputSchema: { ...bookArg },
  }, async ({ book_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const st = store.getState(r.id)
    const furthest = st.furthest ?? -1
    const known = store.knownFurthest(st) ?? -1
    const again = store.readingNo(st) > 1 ? `（这是第 ${store.readingNo(st)} 遍：✓ 是这一遍读过的，「以前读过」是前几遍读到过的）
` : ''
    const bad = chaptersOf(r.meta).fallback
      ? `\n\n（这本书的目录不可用${r.meta.toc.length ? '（多半是每页一个书签）' : ''}，阅读器只能按每 10 页一段陪读。如果书里印着目录页，可以用 save_toc 重建。）` : ''
    const note = r.meta.tocSource === 'claude' ? '（这是根据书中目录页重建的目录）\n' : ''
    if (!r.meta.toc.length) return text(`这本书没有目录。共 ${r.meta.sectionCount}${r.meta.sectionUnit}。${bad}`)
    return text(again + note + r.meta.toc.map(t =>
      `${'  '.repeat(t.depth)}${t.title}${t.section != null ? ` → ${sectionName(r.meta, t.section)}${t.section <= furthest ? ' ✓' : t.section <= known ? ' 以前读过' : ''}` : ''}`).join('\n') + bad)
  })

  server.registerTool('save_toc', {
    description: '重建这本书的目录（替换书自带的坏目录，原目录会保留，用户可以在阅读器里恢复）。适用于 PDF 自带书签是每页一个页码、缺章节、或根本没有目录的情况。'
      + '做法：先用 read_book_section 读书前面印着的「目录」页（扫描版看识别文字，读不通就 view_page 看图）；书上印的页码和 PDF 页码通常差一个固定偏移，'
      + '找一个能确认的章首页（如第一章开头）算出偏移，再把所有条目换算成 PDF 页码 / EPUB 节号。条目按书中顺序给出；章用 depth 0，节用 depth 1。'
      + '前言、致谢、参考文献、索引等也列上（depth 0），阅读器靠它们判断正文在哪结束。不需要为此读用户还没读到的正文。',
    inputSchema: {
      ...bookArg,
      entries: z.array(z.object({
        title: z.string().describe('标题，照书上印的写，如「第三章 头脑中的知识与外界知识」'),
        section: z.number().int().describe('PDF 页码（从 1 开始，已换算偏移）/ EPUB 节号'),
        depth: z.number().int().min(0).max(3).optional().describe('层级：0 章，1 节，默认 0'),
      })).min(1),
    },
  }, async ({ book_id, entries }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const first = r.meta.sectionBase, last = r.meta.sectionBase + r.meta.sectionCount - 1
    const out = entries.map(e => ({ title: e.title.trim(), section: e.section, depth: e.depth ?? 0 }))
    const bad = out.filter(e => !e.title || e.section < first || e.section > last)
    if (bad.length) return fail(`有 ${bad.length} 条页码超出范围（${first}–${last}）：${bad.slice(0, 3).map(e => `「${e.title}」${e.section}`).join('、')}`)
    for (let i = 1; i < out.length; i++) {
      if (out[i].section < out[i - 1].section) return fail(`页码不是递增的：「${out[i - 1].title}」${out[i - 1].section} 之后是「${out[i].title}」${out[i].section}。检查偏移是否算对。`)
    }
    setTocOverride(r.id, out, 'claude')
    const chapters = chaptersOf(r.meta)
    return text(`目录已重建，共 ${out.length} 条。阅读器据此划分出 ${chapters.fallback ? '0 章（仍然不可用，请检查章标题和层级）' : `${chapters.length} 章`}：\n`
      + chapters.slice(0, 40).map(c => `${c.title}：${sectionName(r.meta, c.start)}–${c.end}`).join('\n'))
  })

  server.registerTool('read_book_section', {
    description: `读取正文。PDF 按页码（从 1 开始），EPUB 按节号（从 0 开始，见 list_chapters）。单次最多 ${MAX_READ_CHARS} 字，超出时用 offset 续读。`,
    inputSchema: {
      ...bookArg, ...unreadArg,
      from: z.number().int().describe('起始页 / 节'),
      to: z.number().int().optional().describe('结束页 / 节（含），默认同 from'),
      offset: z.number().int().optional().describe('跳过前多少字，用于续读'),
      start_char: z.number().int().min(0).optional().describe('EPUB 一节很长时只读其中一段：从 from 这一节的第几字开始（陪读任务、get_reading_progress 的 on_screen 会给出）。只读一节时用'),
      end_char: z.number().int().min(1).optional().describe('读到 from 这一节的第几字为止（不含）'),
    },
  }, async ({ book_id, from, to, offset = 0, start_char, end_char, include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const { sections } = loadBook(r.id)
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    const slice = start_char != null || end_char != null
    const end = slice ? from : Math.min(to ?? from, from + 30)
    if (from > scope.max) return fail(`${sectionName(r.meta, from)} 用户还没读到（最远读到 ${sectionName(r.meta, scope.furthest)}）。如用户同意剧透，可传 include_unread: true。`)
    const picked = sections.filter(s => s.index >= from && s.index <= Math.min(end, scope.max))
    const cut = picked.find(s => readableChars(s, scope) < s.text.length)
    let body = picked.map(s => {
      const n = readableChars(s, scope)
      const shown = slice ? s.text.slice(start_char ?? 0, Math.min(n, end_char ?? n)) : s.text.slice(0, n)
      const head = `【${sectionName(r.meta, s.index)}${s.label && r.meta.format === 'epub' ? ' · ' + s.label : ''}${s.images ? ` · 含 ${s.images} 张图` : ''}${s.ocr ? ' · 本机 OCR 识别，可能有错字' : ''}】`
      return `${head}${slice ? `（第 ${start_char ?? 0}–${Math.min(n, end_char ?? n)} 字，全节 ${s.text.length} 字）` : ''}\n${shown || (s.text ? '（这一段用户还没读到）' : '') || '（本页没有文字层，也还没识别：用 view_page 看图）'}`
    }).join('\n\n')
    body = body.slice(offset)
    let more = ''
    if (body.length > MAX_READ_CHARS) {
      more = `\n\n……（已截断，传 offset: ${offset + MAX_READ_CHARS} 继续）`
      body = body.slice(0, MAX_READ_CHARS)
    }
    if (cut && (!slice || (end_char ?? cut.text.length) > readableChars(cut, scope))) more += `\n（${sectionName(r.meta, cut.index)}用户读到第 ${readableChars(cut, scope)} 字，后面的已省略；全节 ${cut.text.length} 字。如用户同意剧透，可传 include_unread: true）`
    if (end > scope.max) more += `\n（${sectionName(r.meta, scope.max + 1)} 之后用户还没读到，已省略）`
    const imgs = picked.filter(s => s.images)
    if (imgs.length) more += r.meta.format === 'pdf'
      ? `\n\n要看图：view_page 工具，page 取 ${imgs.map(s => s.index).join(' / ')}`
      : `\n\n要看图：get_image 工具，section 取 ${imgs.map(s => s.index).join(' / ')}`
    return text(body + more)
  })

  server.registerTool('search_book', {
    description: '在书中按意思检索（向量语义 + BM25 词法混合）。适合「书里哪里讲过 X」「作者怎么定义 Y」。返回片段和所在页 / 节。',
    inputSchema: {
      ...bookArg, ...unreadArg,
      query: z.string().describe('检索内容，自然语言即可'),
      top_k: z.number().int().min(1).max(20).optional(),
      mode: z.enum(['hybrid', 'lexical', 'vector']).optional(),
      from: z.number().int().optional(), to: z.number().int().optional(),
    },
  }, async ({ book_id, query, top_k = 6, mode = 'hybrid', from, to, include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const { index } = loadBook(r.id)
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    // 读到一半的那一节：只搜读过的片段。片段在这一节里的起点越过读到的位置就不给，跨在分界上的裁掉后半
    const { sections } = loadBook(r.id)
    const half = scope.reach == null ? null : sections.find(s => s.index === scope.max && readableChars(s, scope) < s.text.length)
    const readable = c => { if (!half || c.section !== half.index) return c.text; const at = half.text.indexOf(c.text); if (at >= 0) return c.text.slice(0, Math.max(0, readableChars(half, scope) - at)); return (quoteFrac(half, c.text) ?? 1) + half.index < scope.reach ? c.text : '' }
    const allow = c => c.section <= scope.max && !!readable(c) && (from == null || c.section >= from) && (to == null || c.section <= to)
    const { results, usedVector, semanticError } = await index.search(query, { allow, topK: top_k, mode })
    const note = []
    if (!usedVector) note.push(r.book.status.stage === 'embedding' ? '向量索引还在构建，本次只用了词法检索。' : semanticError ? `向量检索失败（${semanticError}），只用了词法检索。` : '')
    if (scope.max !== Infinity) note.push(`范围：已读部分（至 ${sectionName(r.meta, scope.max)}）。`)
    if (!results.length) return text(`没有找到相关内容。${note.join(' ')}`)
    return text(results.map((h, i) => `[${i + 1}] ${sectionName(r.meta, h.section)}${tocItemFor(r.meta, h.section) ? ' · ' + tocItemFor(r.meta, h.section) : ''}（${h.via.join('+')}）\n${readable(h)}`).join('\n\n') + (note.join(' ') ? `\n\n${note.join(' ')}` : ''))
  })

  server.registerTool('grep_book', {
    description: '字面 / 正则精确查找，返回所有命中位置和上下文。适合找术语、函数名、编号。',
    inputSchema: {
      ...bookArg, ...unreadArg,
      pattern: z.string(), regex: z.boolean().optional(),
      max: z.number().int().min(1).max(100).optional(),
    },
  }, async ({ book_id, pattern, regex = false, max = 30, include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const { sections } = loadBook(r.id)
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    let res
    try { res = grep(sections.filter(s => s.index <= scope.max).map(s => readableSection(s, scope)), pattern, { regex, allow: s => s.index <= scope.max, max }) }
    catch (e) { return fail(`正则无效：${e.message}`) }
    if (!res.total) return text('没有命中。')
    return text(`共 ${res.total} 处${res.total > res.hits.length ? `，显示前 ${res.hits.length} 处` : ''}：\n` +
      res.hits.map(h => `- ${sectionName(r.meta, h.section)}：…${h.context}…`).join('\n'))
  })

  server.registerTool('locate_comic', {
    description: '看漫画单页并为批注定位。先省略 cell 看全图，按 A–H 列、1–8 行选格，再传 D4 放大核对，红圈为当前落点。需要更精细时在局部网格继续选 D4.F2，最多三级。也可传本页 OCR 行号 L1。也可直接传 pin 核对落点。最终把 cell 或 pin 原样传给 add_annotation。',
    inputSchema: { ...bookArg, section:z.number().int().min(0).describe('漫画页码减一'), ...comicPosition },
  }, async ({book_id,section,cell,pin}) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    if (!isComic(r.meta)) return fail('只适用于漫画。')
    if (section > scopeOf(r.id,r.meta,false).max || store.knownFurthest(store.getState(r.id)) == null) return fail('这页还没读到。')
    const p = loadBook(r.id).sections[section]?.imagePaths?.[0]
    if (!p) return fail('没有这一页。')
    const target = cell == null && !pin ? null : resolveTarget(r.id,section,cell,pin)
    if ((cell != null || pin) && !target) return fail('格号或行号无效，或与 pin 重复。先省略定位参数查看整页。')
    try {
      const img = await readEpubImage(readableFile(r.book),p)
      const map = await drawComicMap(Buffer.from(img.data,'base64'),cell,target)
      const label = pin ? '红圈为指定坐标。核对后将 pin 原样传给 add_annotation。' : cell ? '红圈为 '+cell+' 的落点。'+(target.line || cell.split('.').length === 3 ? '确认后使用该编号。' : '细化时追加英文点和新的格号。') : '选字母列和数字行，例如 D4。'
      return { content:[map,{ type:'text',text:sectionName(r.meta,section)+'，section='+section+'。'+label+'\n'+comicContext(r.id,section,section,true) }] }
    } catch { return fail('定位图不可用，请改用 get_image 并留整页批注。') }
  })

  server.registerTool('get_image', {
    description: 'EPUB：返回某一节里的第 n 张图片，供你直接看图。（PDF 请用 view_page。）',
    inputSchema: { ...bookArg, section: z.number().int(), n: z.number().int().min(1).optional().describe('第几张，默认 1') },
  }, async ({ book_id, section, n = 1 }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    if (r.meta.format !== 'epub') return fail(`PDF 请用 view_page，page: ${section}。`)
    if (isComic(r.meta) && section > scopeOf(r.id, r.meta, false).max) return fail('这页漫画还没读到。')
    const s = loadBook(r.id).sections[section]
    const p = s?.imagePaths?.[n - 1]
    if (!p) return fail(`第 ${section} 节没有第 ${n} 张图（共 ${s?.imagePaths?.length ?? 0} 张）。`)
    const img = await readEpubImage(readableFile(getBook(r.id)), p)
    if (!img) return fail('图片读取失败。')
    if (img.mime === 'image/svg+xml') return text(Buffer.from(img.data, 'base64').toString('utf8').slice(0, 6000))
    return { content: [{ type: 'image', data: img.data, mimeType: img.mime }, { type: 'text', text: `${sectionName(r.meta, section)} 第 ${n}/${s.imagePaths.length} 张：${p}` }] }
  })

  server.registerTool('get_attachment', {
    description: '用户在阅读器里附的图（伴读消息、批注讨论里写着「附了 N 张图」时用）：按 book_id + attachment_id 返回图片，供你直接看图。',
    inputSchema: { ...bookArg, attachment_id: z.string() },
  }, async ({ book_id, attachment_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const f = attachmentFile(r.id, attachment_id)
    if (!f) return fail('找不到这张图（检查 attachment_id 和 book_id）。')
    return { content: [{ type: 'image', data: fs.readFileSync(f.file).toString('base64'), mimeType: f.mime }, { type: 'text', text: `用户附的图 ${attachment_id}：${f.file}` }] }
  })

  server.registerTool('view_page', {
    description: 'PDF：把一页渲染成图片给你看（示意图、公式、代码截图、版式）。先看整页；图太小看不清时，用 region 只渲染其中一块，等于放大。',
    inputSchema: {
      ...bookArg, ...unreadArg,
      page: z.number().int().min(1).describe('页码（从 1 开始）'),
      region: z.object({
        x: z.number().min(0).max(1), y: z.number().min(0).max(1),
        w: z.number().min(0.02).max(1), h: z.number().min(0.02).max(1),
      }).optional().describe('只看页面的一部分：左上角 (x, y) 和宽高 (w, h)，都是相对整页的比例，如右下四分之一为 {x:0.5,y:0.5,w:0.5,h:0.5}'),
      detail: z.enum(['normal', 'high']).optional().describe('high 输出更大的图（更占上下文），默认 normal'),
    },
  }, async ({ book_id, page, region, detail = 'normal', include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    if (r.meta.format !== 'pdf') return fail('EPUB 请用 get_image（read_book_section 会标出哪一节有图）。')
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    if (page > scope.max) return fail(`${sectionName(r.meta, page)} 用户还没读到（最远读到 ${sectionName(r.meta, scope.furthest)}）。如用户同意剧透，可传 include_unread: true。`)
    try {
      const img = await renderPdfPage(getBook(r.id).file, page, { region, maxSide: detail === 'high' ? 2000 : 1400 })
      const part = region ? `（区域 x=${region.x} y=${region.y} w=${region.w} h=${region.h}）` : ''
      return { content: [{ type: 'image', data: img.data, mimeType: img.mimeType }, { type: 'text', text: `${sectionName(r.meta, page)}${part} · ${img.width}×${img.height}` }] }
    } catch (e) {
      recordError('mcp', e, { tool: 'view_page', bookId: r.id, where: `page ${page}` })
      return fail(`渲染失败：${e.message}`)
    }
  })

  server.registerTool('list_annotations', {
    description: `列出书中的划线和批注（用户的和${two ? '你们俩的' : '你的'}），含讨论回复。带 favorite 的是用户收藏的，说明他特别珍视。用户自己的批注里常写着他的想法和练习答案：对答案、复习、用户提到「我之前写过」时先查这里。`,
    inputSchema: {
      ...bookArg, from: z.number().int().optional(), to: z.number().int().optional(),
      author: two ? z.enum(['me', 'claude', 'gemini']).optional().describe(`me=用户, claude=Claude, gemini=Gemini（你是 ${NAMES[as]}）`) : z.enum(['me', 'claude']).optional().describe('me=用户, claude=你'),
      query: z.string().optional().describe('只看原文、批注或讨论里含这个词的'),
    },
  }, async ({ book_id, from, to, author, query }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const q = query?.trim().toLowerCase()
    const list = store.listAnnotations(r.id)
      .filter(a => (from == null || a.section >= from) && (to == null || a.section <= to) && (!author || (two ? speakerOf(a) === (author === 'gemini' ? 'agy' : author) : a.author === author)))
      .filter(a => !q || [a.quote, a.note, ...a.replies.map(x => x.text)].some(s => s?.toLowerCase().includes(q)))
      .sort((a, b) => a.section - b.section)
    // 以前提前留下的批注可能在用户还没读到的地方：标出来，免得聊天时说漏
    const { reach } = scopeOf(r.id, r.meta, false)
    const ahead = a => reach != null && (a.section >= reach || (a.section + 1 > reach + EPS && a.section + (quoteFrac(loadBook(r.id).sections.find(x => x.index === a.section), a.quote) ?? 0) >= reach))
    if (!list.length) return text(q ? `没有含「${query}」的划线或批注。` : '还没有划线或批注。')
    return text(list.map(a => ({
      id: a.id, where: sectionName(r.meta, a.section), by: called(a),
      unread: ahead(a) ? '用户还没读到这里，不要跟他提这条的内容' : undefined,
      quote: a.quote, pin: a.pin, note: a.note || undefined, style: a.style, favorite: a.favoritedAt ? true : undefined,
      replies: a.replies.length ? a.replies.map(x => `${called(x)}：${x.text}${x.images?.length ? `（附了 ${x.images.length} 张图，用 get_attachment 看，attachment_id：${x.images.map(im => im.id).join(' / ')}）` : ''}`) : undefined,
    })))
  })

  server.registerTool('add_annotation', {
    description: '在书页上留下你的批注：给一段原文划线并写下评论，用户翻到这里就能看到。漫画按整页批注，section 从 0 开始，quote 填对应的第N页。其他书的 quote 必须是该页 / 节里逐字存在的原文（10~80 字为宜）。',
    inputSchema: {
      ...bookArg,
      section: z.number().int().describe('页码（PDF）或节号（EPUB）'),
      quote: z.string().min(2).describe('逐字原文，漫画填第N页'),
      ...comicPosition,
      note: z.string().describe('你的批注'),
      style: z.enum(['highlight', 'underline', 'wavy']).optional(),
      color: z.enum(['yellow', 'green', 'blue', 'pink', 'purple']).optional(),
      task_id: z.string().optional().describe('主动陪读任务带来的 task_id（有就必须带上，用于额度控制）'),
    },
  }, async ({ book_id, section, quote, note, cell, pin:point, style = 'wavy', color = 'purple', task_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const s = loadBook(r.id).sections.find(x => x.index === section)
    if (!s) return fail(`没有${sectionName(r.meta, section)}。`)
    if (section > scopeOf(r.id, r.meta, false).max) return fail(`${sectionName(r.meta, section)}用户还没读到，不能在那里留批注。`)
    const pos = quoteFrac(s, quote, { end: true }), reach = scopeOf(r.id, r.meta, false).reach
    if (pos != null && reach != null && section + pos > reach + EPS) return fail(`这句原文（或它的后半句）在${sectionName(r.meta, section)}里用户还没读到的地方，不能在那里留批注。`)
    const squash = t => normalizeChars(t).replace(/\s+/g, '')
    const comic = isComic(r.meta)
    if (comic && squash(quote) !== sectionName(r.meta, section)) return fail(`漫画批注请用 quote="${sectionName(r.meta, section)}"。`)
    const target = comic && (cell != null || point) && resolveTarget(r.id,section,cell,point)
    if ((cell != null || point) && !validPin(target)) return fail('请仅在漫画使用 cell 或 pin，一次只选一种。')
    const pin = target ? { x:target.x, y:target.y } : null
    if (comic) quote = sectionName(r.meta, section)
    if (!comic && !squash(s.text).includes(squash(quote))) return fail(`${sectionName(r.meta, section)}里找不到这段原文，请用 read_book_section 核对后逐字引用。`)
    const dup = store.listAnnotations(r.id).find(a => a.author === 'claude' && a.section === section && squash(a.quote) === squash(quote) && (!comic || (task_id ? a.taskId === task_id : a.note === note)))
    if (dup) return fail(called(dup) === '你' ? '你已经在这段原文上留过批注了。' : `${called(dup)} 已经在这段原文上留过批注了。换一处；想接着那条说，就用 reply_annotation 回在它下面（annotation_id: ${dup.id}）。`)
    // taskId / taskAt（任务派出的时间）：阅读器据此判断「同一批」主动批注，下一批来了之前的「新」标记就消失
    let batch = {}
    if (task_id) {
      const q = useAnnotationQuota(task_id, r.id, section, quote)
      if (!q.ok) return fail(q.reason)
      batch = { taskId: task_id, taskAt: q.taskAt, ...(q.taskType && { taskType: q.taskType }) }
    }
    const item = store.addAnnotation(r.id, { section, quote, note, style, color, ...(pin && { pin }), author: 'claude', proactive: !!task_id, ...batch, ...modelTag(as) })
    if (two) duo.annotated(as, { bookId: r.id, section, annotationId: item.id })
    store.logExchange({ role: 'claude', kind: 'annotation', bookId: r.id, section, chars: chars(note), proactive: !!task_id })
    return text(`已在${sectionName(r.meta, section)}留下批注（id: ${item.id}）。`)
  })

  server.registerTool('reply_annotation', {
    description: '回复某条批注下的讨论（用户在阅读器里回复了你的批注、或在自己的划线下问你时用）。',
    inputSchema: { ...bookArg, annotation_id: z.string(), text: z.string(), ...toArg },
  }, async ({ book_id, annotation_id, text: body, to }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const at = store.now(), toWhom = two ? duo.toWho(to, as) : null
    const item = store.replyAnnotation(r.id, annotation_id, 'claude', body, { ...modelTag(as), at, ...(toWhom && { to: toWhom }) })
    if (!item) return fail('找不到这条批注。')
    if (two) duo.said(as, { kind: 'reply', to: toWhom, bookId: r.id, section: item.section, annotationId: item.id, replyAt: at })
    store.logExchange({ role: 'claude', kind: 'chat', source: 'reader', bookId: r.id, chars: chars(body) })
    return text('已回复。')
  })

  server.registerTool('list_notes', {
    description: two ? '列出这本书的读书笔记（用户和你们俩写的）。' : '列出这本书的读书笔记（用户和你写的）。',
    inputSchema: { ...bookArg },
  }, async ({ book_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const list = store.listNotes(r.id)
    return text(list.length ? (two ? list.map(n => ({ ...n, by: undefined, author: called(n) })) : list) : '还没有笔记。')
  })

  server.registerTool('write_note', {
    description: '写或更新一篇读书笔记（章节总结、知识点梳理、练习题、用户卡住的地方等），显示在阅读器的「笔记」页。传 note_id 则覆盖更新。支持 Markdown。',
    inputSchema: { ...bookArg, title: z.string(), content: z.string(), note_id: z.string().optional() },
  }, async ({ book_id, title, content, note_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const item = store.writeNote(r.id, { noteId: note_id, title, content, author: 'claude', ...modelTag(as) })
    if (!note_id) store.logExchange({ role: 'claude', kind: 'note', bookId: r.id, chars: chars(content) })
    return text(`笔记已保存（id: ${item.id}）。`)
  })

  server.registerTool('say', {
    description: '在阅读器侧栏的「伴读」面板里对用户说话（用户正在看书、不看终端时用；简短为宜）。',
    inputSchema: { ...bookArg, message: z.string(), ...toArg },
  }, async ({ book_id, message, to }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const p = store.getState(r.id).progress
    const toWhom = two ? duo.toWho(to, as) : null
    const said = store.addMessage(r.id, 'claude', message, { section: p?.section, ...personaTag(two ? as : undefined), ...modelTag(as), ...(toWhom && { to: toWhom }) })
    if (two) duo.said(as, { kind: 'message', to: toWhom, bookId: r.id, section: p?.section, messageId: said.id })
    store.logExchange({ role: 'claude', kind: 'chat', source: 'reader', bookId: r.id, chars: chars(message) })
    return text('已发送到阅读器。')
  })

  server.registerTool('get_questions', {
    description: '取出用户在阅读器里发给你的内容（选中文字后的「问 Claude」、伴读面板留言、对批注的回复），取出后标记为已读。',
    inputSchema: {},
  }, async () => {
    // 双伴读：和监听走同一个发言权，没轮到就没有
    if (two) {
      const its = duo.take(as)
      if (!its.length) return text('没有新的提问（两位伴读轮流说，还没轮到你的话，轮到时会送来）。')
      return text(its.map(i => `[${Object.entries(i.meta).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${v}`).join(' ')}]\n${i.content}`).join('\n\n'))
    }
    const items = store.takeInbox()
    if (!items.length) return text('没有新的提问。')
    return text(items.map(i => [
      `[${{ ask: '选段提问', message: '面板留言', reply: '回复批注', list: '书单留言' }[i.kind] ?? i.kind} ${i.listId ? `list_id=${i.listId}` : `book_id=${i.bookId}`}${i.annotationId ? ` annotation_id=${i.annotationId}` : ''}]`,
      formatInboxItem(i),
    ].join('\n')).join('\n\n'))
  })

  if (two) server.registerTool('pass_turn', {
    description: `轮到你说、但 ${partner} 已经说清楚了，你没有要补充的：调它把话头交出去（界面上不显示）。还没有人回答过用户时不能用。`,
    inputSchema: {},
  }, async () => {
    const r = duo.pass(as)
    return r === 'ok' ? text('好，这次不说。不要再 say，终端里一句话收尾就行。')
      : fail(r === 'unanswered' ? '还没有人回答过用户，这次得由你来答。' : '现在没有轮到你说的消息，不用跳过。')
  })

  // ---------- 记忆（对应 MoRead 的滚动剧情摘要 + 长期记忆） ----------

  server.registerTool('save_book_summary', {
    description: '更新这本书的「学习进度摘要」，下次陪读（或用户隔天回来）时会先看到它。新版会替换旧版，所以要在旧版（get_reading_progress 的 learning_summary）基础上增补，而不是只写最近一段：'
      + '保留仍然成立的旧内容，尤其是用户的兴趣、困惑和没聊完的话头；新读到、新聊到的并进去；解决了的疑问挪到「已掌握」。'
      + '建议分四块：【进度】【已掌握 / 讨论过】【疑问与兴趣】【下次可以接着聊】。300~900 字，越读越长是正常的。'
      + '小说不写知识点，分块按任务正文（读者对人物 / 剧情的看法、在追的悬念），剧情本身写进 save_plot_summary。',
    inputSchema: { ...bookArg, content: z.string() },
  }, async ({ book_id, content }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const prev = getBookSummary(r.id)
    saveBookSummary(r.id, content, store.getState(r.id).progress?.section ?? store.getState(r.id).furthest)
    // 防止「覆盖更新」把早先的内容丢掉：比上一版短很多时提醒核对（旧版在 summary-history 里还留着）
    if (prev && content.length < prev.content.length * 0.6) {
      return text(`学习摘要已更新。不过新版（${content.length} 字）比上一版（${prev.content.length} 字）短了不少。上一版是：\n\n${prev.content}\n\n如果有仍然成立、却没写进新版的内容（兴趣、困惑、没聊完的话头），请合并后再调用一次 save_book_summary。`)
    }
    return text('学习进度摘要已更新。')
  })

  server.registerTool('save_memory', {
    description: `记下一条值得长期记住的事，跨书、跨会话可用 recall_memory 想起来。适合：用户对某概念的困惑或理解程度、兴趣点、学习习惯、阶段性进展。不要记书的内容本身（那用笔记）。同一件事有新进展就先 recall_memory 找到它、用 update_memory 改，不要再 save 一条重复的。triggers：可选，几个触发词（概念名、人名、术语），以后用户或书里再提到它们时能联想到这条。core：可选，设为核心记忆会在每次伴读开始时自动载入——只给真正长期有用、每次都该知道的事（如用户的学习习惯、稳定的偏好），全部加起来最多 ${CORE_MAX} 条。kind：${Object.entries(MEMORY_KINDS).map(([k, v]) => `${k}=${v}`).join('，')}。`,
    inputSchema: {
      ...bookArg,
      kind: z.enum(Object.keys(MEMORY_KINDS)),
      content: z.string().describe('一两句话，写清楚主语和具体内容，脱离上下文也能看懂'),
      global: z.boolean().optional().describe('与具体某本书无关（如学习习惯）时设为 true'),
      triggers: z.array(z.string()).max(12).optional().describe('触发词：以后出现这些词时联想到这条'),
      core: z.boolean().optional().describe('设为核心记忆（伴读开始时自动载入，总数有上限）'),
    },
  }, async ({ book_id, kind, content, global, triggers, core }) => {
    let bookId = null, section = null
    if (!global) {
      const r = resolve(book_id)
      if (r.error) return fail(r.error)
      bookId = r.id
      section = store.getState(r.id).progress?.section ?? null
    }
    const item = await saveMemory({ bookId, kind, content, section, triggers, core })
    if (item.error) return fail(item.error)
    store.logExchange({ role: 'claude', kind: 'memory', bookId, chars: chars(content) })
    return text(`已记住（id: ${item.id}）。`)
  })

  server.registerTool('update_memory', {
    description: '修改一条已有的记忆（id 来自 recall_memory / get_recent_context）。同一件事有新进展、理解变了、之前记得不准，就用它改，不要再 save_memory 一条。只传要改的字段；改动前的旧版会自动留存，用户可以在设置里看到并恢复。',
    inputSchema: {
      id: z.string(),
      content: z.string().optional().describe('新的完整内容（不是追加的片段）'),
      kind: z.enum(Object.keys(MEMORY_KINDS)).optional(),
      triggers: z.array(z.string()).max(12).optional().describe('新的触发词（整体替换）'),
      core: z.boolean().optional().describe('设为 / 取消核心记忆'),
    },
  }, async ({ id, content, kind, triggers, core }) => {
    const m = await updateMemory(id, { content, kind, triggers, core }, 'claude')
    if (m.error) return fail(m.error)
    store.logExchange({ role: 'claude', kind: 'memory', bookId: m.bookId, chars: chars(content ?? '') })
    return text(`已更新（id: ${m.id}，现有 ${m.history?.length ?? 0} 个旧版本）。`)
  })

  server.registerTool('forget_memory', {
    description: '忘掉一条记忆（比如记错了、过时了、用户要求忘掉）。只是移到设置里的「最近删除」，用户可以恢复；要写明原因。',
    inputSchema: { id: z.string(), reason: z.string().describe('为什么要忘掉，一句话') },
  }, async ({ id, reason }) => {
    const m = getMemory(id)
    if (!m || m.deletedAt) return fail('没有这条记忆（或已经删除了）。')
    deleteMemory(id, reason, 'claude')
    return text('已忘掉（用户可在设置的「最近删除」里恢复）。')
  })

  server.registerTool('recall_memory', {
    description: '按意思检索以前记下的长期记忆（用户的困惑、兴趣、进展等）。结果带 id（供 update_memory / forget_memory 用），核心记忆会标出。',
    inputSchema: { query: z.string(), book_id: z.string().optional().describe('只查这本书的记忆；省略则查全部'), top_k: z.number().int().min(1).max(20).optional() },
  }, async ({ query, book_id, top_k = 8 }) => {
    const list = await recallMemories(query, { bookId: book_id, topK: top_k })
    if (!list.length) return text('没有相关记忆。')
    recordUse(list.map(m => m.id), 'recall')
    return text(list.map(m => `- [${m.id}${m.core ? ' 核心' : ''}] [${MEMORY_KINDS[m.kind] ?? m.kind}] ${m.content}（${m.createdAt.slice(0, 10)}${m.bookId ? ` · ${getBook(m.bookId)?.meta?.title ?? ''}` : ''}）`).join('\n'))
  })

  // ---------- 跨书检索（1.5，server/notes-index.js） ----------

  server.registerTool('search_notes', {
    description: '跨书检索用户所有书里写下和聊过的东西：批注串（原文 + 批注 + 讨论）、伴读面板里的对话、笔记、每本书的学习摘要、术语表、长期记忆。'
      + '用户说「我以前在别的书里写过 / 聊过……」「这和哪本书讲的有关」「我记得在哪看过类似的说法」时，或者你想把眼前的概念和用户读过的别的书联系起来时，先用它找，再回答。'
      + '只搜这一本书里的批注用 list_annotations（query）更直接；搜书的正文用 search_book。'
      + '每条给一小段片段和 id；想看某一条的全部内容，传 expand=<id>。防剧透：每本书只给用户读到过的地方。',
    inputSchema: {
      query: z.string().optional().describe('要找的意思或关键词（按意思 + 关键词混合检索）'),
      book_id: z.string().optional().describe('只搜这本书'),
      exclude_book: z.string().optional().describe('不搜这本书（比如只想看别的书里的）'),
      sources: z.array(z.enum(Object.keys(NOTE_SOURCES))).optional().describe(`只搜这几类：${Object.entries(NOTE_SOURCES).map(([k, v]) => `${k}=${v}`).join('，')}`),
      author: z.enum(['user', 'claude']).optional().describe(two ? 'user=用户写的 / 参与的，claude=伴读写的（不分是哪位，看结果里的署名）' : 'user=用户写的 / 参与的，claude=你写的'),
      top_k: z.number().int().min(1).max(30).optional().describe('最多几条，默认 8'),
      expand: z.string().optional().describe('传一条结果的 id，返回这一条的完整内容（这时不用 query）'),
    },
  }, async ({ query, book_id, exclude_book, sources, author, top_k = 8, expand }) => {
    if (expand) {
      const e = getNote(expand.trim())
      if (!e) return fail(`找不到 ${expand}（可能已删除，或在用户还没读到的地方）。`)
      return text(`${noteHeadLine(e)}\n\n${e.text}`)
    }
    if (!query?.trim()) return fail('要传 query（要找什么），或者 expand（看某一条的全文）。')
    const { results, usedVector, pendingVectors } = await searchNotes(query.trim(), { bookId: book_id, excludeBook: exclude_book, sources, author, topK: top_k })
    if (!results.length) return text(`没找到和「${query}」相关的笔记、批注或对话。`)
    const { text: body, shown } = formatNoteResults(results, query)
    const notes = []
    if (shown < results.length) notes.push(`篇幅所限只列了前 ${shown} 条。`)
    if (!usedVector) notes.push(pendingVectors ? `这次只按关键词检索（按意思检索的索引还在后台建，还差 ${pendingVectors} 条）。` : '这次只按关键词检索。')
    notes.push('看某一条的全部内容：expand=<id>。')
    return text(`${body}\n\n（${notes.join('')}）`)
  })

  // ---------- 章节大纲与术语表 ----------

  server.registerTool('save_chapter_outline', {
    description: '保存一章的大纲（显示在阅读器「目录 → 大纲」里，用户可展开看依据并跳回原文）。每个要点附一句逐字原文作为依据。同一章再次保存会覆盖。',
    inputSchema: {
      ...bookArg,
      section: z.number().int().describe('这一章内的任意页码 / 节号'),
      points: z.array(z.object({
        text: z.string().describe('要点，一句话'),
        quote: z.string().optional().describe('逐字原文依据'),
        section: z.number().int().optional().describe('依据所在页 / 节'),
      })).min(1).max(12),
    },
  }, async ({ book_id, section, points }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const ch = chapterAt(r.meta, section)
    if (!ch) return fail('这一页不在任何章节里。')
    if (ch.start > scopeOf(r.id, r.meta, false).max) return fail('这一章用户还没读到。')
    saveOutline(r.id, { start: ch.start, end: ch.end, title: ch.title, points })
    return text(`已保存「${ch.title}」的大纲（${points.length} 个要点）。`)
  })

  server.registerTool('list_terms', {
    description: '列出这本书已整理的术语表。',
    inputSchema: { ...bookArg },
  }, async ({ book_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const list = listTerms(r.id)
    return text(list.length ? list.map(t => `- ${t.term}${t.aliases.length ? `（${t.aliases.join('、')}）` : ''}：${t.definition}${t.section != null ? `［${sectionName(r.meta, t.section)}］` : ''}`).join('\n') : '术语表是空的。')
  })

  server.registerTool('save_term', {
    description: '把一个术语 / 概念记进术语表（阅读器「目录 → 术语」里可搜索、可跳回出处）。同名术语会覆盖更新。definition 用自己的话写，简洁准确；quote 是书中定义或首次出现处的逐字原文。',
    inputSchema: {
      ...bookArg,
      term: z.string(), definition: z.string(),
      section: z.number().int().optional(), quote: z.string().optional(),
      aliases: z.array(z.string()).optional().describe('别名、英文名、缩写'),
    },
  }, async ({ book_id, term, definition, section, quote, aliases }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    if (section != null && section > scopeOf(r.id, r.meta, false).max) return fail('出处在用户还没读到的地方。')
    saveTerm(r.id, { term, definition, section, quote, aliases })
    return text(`已记入术语表：${term}`)
  })

  server.registerTool('list_outlines', {
    description: '查看已保存的章节大纲。',
    inputSchema: { ...bookArg },
  }, async ({ book_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const all = Object.values(listOutlines(r.id))
    return text(all.length ? all.map(o => `## ${o.title}\n${o.points.map(p => `- ${p.text}`).join('\n')}`).join('\n\n') : '还没有章节大纲。')
  })

  registerFictionTools(server, { resolve, scopeOf, sectionName, text, fail, bookArg, unreadArg })
  registerLangTools(server, { text, fail, resolve })

  return server
}
