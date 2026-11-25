// 读外文书的 MCP 工具：写词条 / 词下注释 / 译文，读写生词本，查本地词典。在 mcp.js 里注册。
import { z } from 'zod'
import { saveAiEntry, saveGlosses, saveTranslation, getAiEntry } from './lang-ai.js'
import { listVocab, addVocab, updateVocab, findVocab } from './vocab.js'
import { lookup, htmlToText } from './dictionary.js'
import { bookLanguage, LANGUAGES } from './lang-settings.js'
import { getBook } from './library.js'

export function registerLangTools(server, { text, fail, resolve }) {
  const bookArg = { book_id: z.string().optional().describe('书籍 ID，省略则为用户当前正在读的书') }
  const langArg = z.string().optional().describe(`语言代码：${Object.entries(LANGUAGES).map(([k, v]) => `${k}=${v}`).join(' ')}；省略则用这本书的学习语言`)

  server.registerTool('save_dict_entry', {
    description: '写回一条词条（本地词典查不到、用户请你写词条时）。阅读器会立刻显示并缓存，下次直接用。definition 用 Markdown，用户的译文目标语言写，简短贴合语境；gloss 是极短释义（16 字以内，不含词性标点）。',
    inputSchema: {
      request_id: z.string().optional().describe('收件箱消息里的 request_id'),
      word: z.string().optional().describe('用户查的词（有 request_id 时可省略）'),
      language: langArg,
      definition: z.string().describe('词条正文（Markdown）：音标、词性、常用义项、一个很短的例句'),
      gloss: z.string().optional(), phonetic: z.string().optional(),
    },
  }, async ({ request_id, word, language, definition, gloss, phonetic }) => {
    try {
      const e = saveAiEntry({ requestId: request_id, word, language, definition, gloss, phonetic })
      return text(`已写入词条：${e.word}（${e.language}）`)
    } catch (err) { return fail(err.message) }
  })

  server.registerTool('save_glosses', {
    description: '为某一页 / 节写词下注释：挑出对这位读者偏难的词，每个词一句极短释义，阅读器会显示在词的下方。会整体替换这一页 / 节原有的注释。',
    inputSchema: {
      ...bookArg,
      section: z.number().int().describe('页码（PDF）或节号（EPUB）'),
      request_id: z.string().optional(),
      items: z.array(z.object({ word: z.string().describe('照原文里出现的样子（含变形）'), gloss: z.string().describe('用译文目标语言写，贴合语境，12 字以内') })),
    },
  }, async ({ book_id, section, items, request_id }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const saved = saveGlosses({ bookId: r.id, section, items, requestId: request_id })
    return text(`已保存第 ${section} ${r.meta.format === 'pdf' ? '页' : '节'}的 ${saved.items.length} 条注释。`)
  })

  server.registerTool('save_translation', {
    description: '写回一段译文（用户在阅读器里选中一段请你翻译时）。只传译文本身，不要加解释。',
    inputSchema: {
      request_id: z.string().optional().describe('收件箱消息里的 request_id；没有的话要同时给 book_id 和 text'),
      ...bookArg, text: z.string().optional().describe('原文（没有 request_id 时用来对应）'),
      translation: z.string(),
    },
  }, async ({ request_id, book_id, text: source, translation }) => {
    try {
      const rr = request_id ? {} : resolve(book_id)
      if (rr.error) return fail(rr.error)
      const bookId = rr.id
      saveTranslation({ requestId: request_id, bookId, text: source, translation })
      return text('已写入译文。')
    } catch (err) { return fail(err.message) }
  })

  server.registerTool('list_vocabulary', {
    description: '查看用户的生词本（按语言分开）：词、释义、出处原句、书和位置、加入时间、是否已掌握。陪读时用来复习：出几个没掌握的词考一考，或把词放回原句讲。',
    inputSchema: {
      language: langArg, book_id: z.string().optional().describe('只看某本书里收的词'),
      mastered: z.boolean().optional().describe('false = 只看没掌握的（复习用）；true = 只看已掌握的'),
      query: z.string().optional(), order: z.enum(['recent', 'oldest']).optional().describe('recent 最近加的在前（默认）；oldest 最早加的在前，复习时更合适'),
      limit: z.number().int().optional().describe('最多返回几个，默认 30'),
    },
  }, async ({ language, book_id, mastered, query, order, limit = 30 }) => {
    const lang = language
    let items = listVocab({ language: lang, bookId: book_id, mastered, q: query })
    if (order === 'oldest') items = items.reverse()
    if (!items.length) return text('生词本里没有符合条件的词。')
    const total = items.length
    return text(`共 ${total} 个${total > limit ? `，列出前 ${limit} 个` : ''}：\n` + items.slice(0, limit).map(v => JSON.stringify({
      id: v.id, word: v.word, language: v.language, gloss: v.gloss || undefined, phonetic: v.phonetic || undefined, definition: v.definition ? v.definition.slice(0, 300) : undefined,
      context: v.context || undefined, book: v.bookTitle || undefined, book_id: v.bookId || undefined, section: v.section ?? undefined,
      added: v.createdAt.slice(0, 10), times_looked_up: v.count, mastered: v.mastered,
    })).join('\n'))
  })

  server.registerTool('save_vocabulary', {
    description: '往生词本里加词，或更新已有的词（释义、是否已掌握）。用户明确说「把这个词记下来 / 这个我会了」时用；复习时用户答对了、你确认他掌握了，也可以标 mastered: true。不要主动往里塞词。',
    inputSchema: {
      word: z.string(), language: langArg, ...bookArg,
      gloss: z.string().optional(), definition: z.string().optional(), phonetic: z.string().optional(),
      context: z.string().optional().describe('出处原句（逐字取自原文）'), section: z.number().int().optional(),
      mastered: z.boolean().optional(),
    },
  }, async ({ word, language, book_id, gloss, definition, phonetic, context, section, mastered }) => {
    const r = book_id || !language ? resolve(book_id) : { id: undefined }
    const lang = language ?? (r.error ? undefined : bookLanguage(r.id).effective)
    if (!lang) return fail('不知道这个词属于哪种语言：请传 language。')
    const existing = findVocab(lang, word)
    let item
    if (existing && mastered != null && !gloss && !definition) item = updateVocab(existing.id, { mastered })
    else {
      item = addVocab({ word, language: lang, gloss, definition, phonetic, context, bookId: r.error ? undefined : r.id, bookTitle: r.error ? undefined : getBook(r.id)?.meta?.title, section, source: 'claude' })
      if (mastered != null) item = updateVocab(item.id, { mastered })
    }
    return text(`生词本：${item.word}（${mastered ? '已掌握' : item.mastered ? '已掌握' : '待复习'}）`)
  })

  server.registerTool('lookup_word', {
    description: '在用户装的本地词典里查一个词（会自动还原词形），返回词条的纯文本，也会附上之前写过的 AI 词条。写词条、讲解词义前可以先查，别和词典矛盾。',
    inputSchema: { word: z.string(), language: langArg, ...bookArg },
  }, async ({ word, language, book_id }) => {
    const r = resolve(book_id)
    const lang = language ?? (r.error ? 'en' : bookLanguage(r.id).effective || 'en')
    const hits = lookup(word, { language: lang, raw: true })
    const parts = hits.map(h => `【${h.title}】${h.lemma ? `（按「${h.matched}」查到）` : ''}\n${htmlToText(h.html).slice(0, 2500)}`)
    const ai = getAiEntry(lang, word)
    if (ai) parts.push(`【之前写过的词条】${ai.gloss ? ` ${ai.gloss}` : ''}\n${ai.definition}`)
    return text(parts.length ? parts.join('\n\n') : '本地词典里没有这个词（也许还没装词典：设置页可以看词典目录）。')
  })
}
