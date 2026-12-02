// 外语阅读的 HTTP 接口：词典、查词、AI 词条、词下注释、段落翻译、生词本、每本书的学习语言。
import { spawn } from 'node:child_process'
import express from 'express'
import { getBook } from './library.js'
import { getLang, updateLang, LANGUAGES, TARGETS, bookLanguage, setBookLanguage } from './lang-settings.js'
import * as dict from './dictionary.js'
import * as ai from './lang-ai.js'
import * as vocab from './vocab.js'
import { channelOnline } from './proactive.js'
import { recordError } from './errors.js'
import { T } from './i18n.js'

export function createLangRouter() {
  const r = express.Router()
  const bookOr404 = (req, res) => {
    const b = getBook(req.params.id)
    if (!b) res.status(404).json({ error: T('书籍不存在') })
    return b
  }
  const wrap = fn => (req, res) => {
    try { fn(req, res) } catch (e) { recordError('lang', e, { where: `${req.method} ${req.path}` }); res.status(400).json({ error: e.message }) }
  }

  // ---------- 设置与词典 ----------

  const settingsPayload = () => ({
    settings: getLang(), languages: LANGUAGES, targets: TARGETS, online: channelOnline(),
    dictionaryDir: dict.dictionaryDir(), defaultDictionaryDir: dict.defaultDictionaryDir(), dictionaries: dict.scanDictionaries().map(dict.publicDict),
  })
  r.get('/lang/settings', wrap((req, res) => res.json(settingsPayload())))
  r.post('/lang/settings', wrap((req, res) => {
    updateLang(req.body ?? {})
    res.json(settingsPayload())
  }))
  r.post('/lang/dicts/rescan', wrap((req, res) => { dict.scanDictionaries(true); res.json(settingsPayload()) }))
  // 在资源管理器里打开词典目录（只在本机用；路径来自设置，不接受请求里的路径）
  r.post('/lang/dicts/open', wrap((req, res) => {
    const dir = dict.dictionaryDir()
    dict.scanDictionaries(true) // 顺便保证目录存在
    const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [dir]] : process.platform === 'darwin' ? ['open', [dir]] : ['xdg-open', [dir]]
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
    res.json({ ok: true, dir })
  }))

  // 词条里引用的资源（css / 图片 / 音频 / 字体）。路径是词典里的键，不是磁盘路径。
  r.get('/dict/:id/res/*', (req, res) => {
    let p
    try { p = decodeURIComponent(req.params[0]) } catch { return res.status(400).end() }
    const hit = dict.resource(req.params.id, p)
    if (!hit) return res.status(404).end()
    res.set({ 'Content-Type': hit.type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }).send(hit.data)
  })

  // ---------- 查词 ----------

  r.get('/lang/lookup', wrap((req, res) => {
    const word = String(req.query.word ?? '').trim().slice(0, 80)
    if (!word) return res.status(400).json({ error: T('没有要查的词') })
    const book = req.query.book ? getBook(String(req.query.book)) : null
    const language = String(req.query.lang ?? '') || (book ? bookLanguage(book.id).effective : '') || 'en'
    const results = dict.lookup(word, { language, dictId: req.query.dict ? String(req.query.dict) : null })
    res.json({
      word, language, results,
      dictionaries: dict.scanDictionaries().filter(d => d.enabled).length,
      suggestions: results.length ? [] : dict.suggestions(word),
      ai: ai.getAiEntry(language, word),
      vocab: vocab.findVocab(language, word) ?? (results[0]?.lemma ? vocab.findVocab(language, results[0].matched) : null),
      online: channelOnline(), aiFallback: getLang().aiFallback, autoVocab: getLang().autoVocab,
    })
  }))
  r.post('/lang/ai-entry', wrap((req, res) => {
    const { bookId, word, language, context, section, force } = req.body ?? {}
    if (!word || !language) return res.status(400).json({ error: T('缺少单词或语言') })
    res.json(ai.requestAiEntry({ bookId, word: String(word).slice(0, 80), language, context: String(context ?? '').slice(0, 600), section, force: !!force }))
  }))

  // ---------- 每本书：学习语言、词下注释、段落翻译 ----------

  r.get('/books/:id/lang', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (!b) return
    res.json({ ...bookLanguage(b.id), languages: LANGUAGES, target: getLang().targetLang, targets: TARGETS, settings: getLang(), online: channelOnline() })
  }))
  r.put('/books/:id/lang', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (b) res.json(setBookLanguage(b.id, String(req.body?.language ?? 'auto')))
  }))
  r.get('/books/:id/glosses', wrap((req, res) => { const b = bookOr404(req, res); if (b) res.json(ai.bookGlosses(b.id)) }))
  r.post('/books/:id/glosses/request', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (b) res.json(ai.requestGlosses({ bookId: b.id, section: Number(req.body?.section), force: !!req.body?.force }))
  }))
  r.delete('/books/:id/glosses/:section', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (b) { ai.clearGlosses(b.id, Number(req.params.section)); res.json({ ok: true }) }
  }))
  r.get('/books/:id/translations', wrap((req, res) => { const b = bookOr404(req, res); if (b) res.json(ai.bookTranslations(b.id)) }))
  r.post('/books/:id/translate', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (b) res.json(ai.requestTranslation({ bookId: b.id, section: Number(req.body?.section), text: req.body?.text, force: !!req.body?.force }))
  }))
  r.patch('/books/:id/translations/:tid', wrap((req, res) => {
    const b = bookOr404(req, res)
    if (!b) return
    const t = ai.updateTranslation(b.id, req.params.tid, req.body ?? {})
    t ? res.json(t) : res.status(404).end()
  }))
  r.delete('/books/:id/translations/:tid', wrap((req, res) => { const b = bookOr404(req, res); if (b) res.json({ ok: ai.deleteTranslation(b.id, req.params.tid) }) }))

  // ---------- 生词本 ----------

  r.get('/vocab', wrap((req, res) => {
    const q = req.query
    const items = vocab.listVocab({ language: q.language || undefined, bookId: q.book || undefined, mastered: q.mastered == null || q.mastered === '' ? undefined : q.mastered === '1', q: q.q || undefined, source: q.source || undefined })
    const all = vocab.listVocab({})
    const counts = {}
    for (const v of all) counts[v.language] = (counts[v.language] ?? 0) + 1
    res.json({ languages: LANGUAGES, counts, items: items.map(v => ({ ...v, bookTitle: getBook(v.bookId)?.meta?.title ?? v.bookTitle, format: getBook(v.bookId)?.meta?.format })) })
  }))
  r.post('/vocab', wrap((req, res) => {
    const b = req.body ?? {}
    const book = b.bookId ? getBook(b.bookId) : null
    res.json(vocab.addVocab({ ...b, bookTitle: book?.meta?.title ?? b.bookTitle, word: String(b.word ?? '').slice(0, 80), context: String(b.context ?? '').slice(0, 600), source: b.source ?? 'reader' }))
  }))
  r.patch('/vocab/:id', wrap((req, res) => { const v = vocab.updateVocab(req.params.id, req.body ?? {}); v ? res.json(v) : res.status(404).end() }))
  r.delete('/vocab/:id', wrap((req, res) => res.json({ ok: vocab.deleteVocab(req.params.id) })))
  r.get('/books/:id/vocab-words', wrap((req, res) => { const b = bookOr404(req, res); if (b) res.json(vocab.bookWords(b.id)) }))

  return r
}
