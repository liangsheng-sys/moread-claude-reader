// 小说相关的阅读器接口：书的类型、「我不怕剧透」、人物 / 伏笔 / 剧情摘要、导出角色卡。
import express from 'express'
import { getBook } from './library.js'
import * as store from './store.js'
import * as shelf from './shelf.js'
import * as fiction from './fiction.js'
import { getSettings } from './settings.js'
import { importPersonaCard } from './persona.js'
import { T } from './i18n.js'

/** 读者能看到的范围：读过的最远位置（重读时按历次读到过的最远处）；这本书「不怕剧透」或关掉了全局防剧透时不限。 */
export function visibleUpto(bookId) {
  if (shelf.spoilerOk(bookId) || !getSettings().spoilerGuard) return Infinity
  return store.knownFurthest(store.getState(bookId)) ?? -1
}

/** 「第 N 页 / 节」在目录里对应哪一章，导出角色卡时写明资料截至哪里。 */
export function uptoLabel(meta, upto) {
  if (!meta || !Number.isFinite(upto)) return ''
  const t = meta.toc.filter(x => x.section != null && x.section <= upto).pop()?.title
  return `${meta.format === 'pdf' ? `第${upto}页` : `第${upto}节`}${t ? `（${t}）` : ''}`
}

/**
 * 导出某个人物的 SillyTavern V2 角色卡对象（只含读者读过的部分）。找不到返回 null。
 * 合并时可以直接拿来做「设为伴读角色」。
 * @returns {{ card: object, name: string } | null}
 */
export function exportCharacterCard(bookId, characterId, { upto = visibleUpto(bookId) } = {}) {
  const meta = getBook(bookId)?.meta
  const view = fiction.getCharacter(bookId, characterId, upto)
  if (!meta || !view) return null
  return { name: view.name, card: fiction.toCharacterCardV2(view, { bookTitle: meta.title, author: meta.author, uptoLabel: uptoLabel(meta, upto) }) }
}

export const fictionRouter = express.Router()
const bookOr404 = (req, res) => {
  const book = getBook(req.params.id)
  if (!book) res.status(404).json({ error: T('书籍不存在') })
  return book
}

fictionRouter.put('/api/books/:id/kind', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  if (!(req.body?.kind in shelf.BOOK_KINDS)) return res.status(400).json({ error: T('类型只能是 study 或 fiction') })
  res.json({ kind: shelf.setBookKind(book.id, req.body.kind) })
})
fictionRouter.put('/api/books/:id/spoiler', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ spoilerOk: shelf.setSpoilerOk(book.id, !!req.body?.on) })
})
fictionRouter.get('/api/books/:id/fiction', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const upto = visibleUpto(book.id)
  res.json({ ...fiction.fictionView(book.id, upto), upto: Number.isFinite(upto) ? upto : null, spoilerOk: shelf.spoilerOk(book.id), kind: shelf.bookKind(book.id) })
})
fictionRouter.get('/api/books/:id/characters/:cid/card.json', (req, res) => {
  const book = bookOr404(req, res)
  if (!book) return
  const out = exportCharacterCard(book.id, req.params.cid)
  if (!out) return res.status(404).json({ error: T('找不到这个人物（或还没读到）') })
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${out.name}.json`)}`)
  res.type('application/json').send(JSON.stringify(out.card, null, 2))
})
// 把书中人物（只含读到的部分）加进伴读角色，之后在角色页设为当前
fictionRouter.post('/api/books/:id/characters/:cid/persona', (req, res) => {
  if (!bookOr404(req, res)) return
  const out = exportCharacterCard(req.params.id, req.params.cid)
  if (!out) return res.status(404).json({ error: T('找不到这个人物') })
  const p = importPersonaCard(out.card, { source: `《${getBook(req.params.id).meta?.title ?? ''}》人物档案` })
  res.json({ id: p.id, name: out.name, replaced: p.replaced })
})

fictionRouter.delete('/api/books/:id/characters/:cid', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: fiction.deleteCharacter(book.id, req.params.cid) })
})
fictionRouter.delete('/api/books/:id/foreshadows/:fid', (req, res) => {
  const book = bookOr404(req, res)
  if (book) res.json({ ok: fiction.deleteForeshadow(book.id, req.params.fid) })
})
