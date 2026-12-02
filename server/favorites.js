// 收藏：批注和伴读消息上各有一个 favoritedAt（ISO 时间），取消收藏就删掉这个字段。
// 不另建收藏文件；删除批注自然没了，撤销删除原样带回。
import express from 'express'
import * as store from './store.js'
import { getBook, listBooks } from './library.js'
import { T } from './i18n.js'

/** 给批注 / 消息打上或取消收藏。找不到返回 null。 */
export function setFavorite(bookId, kind, itemId, on) {
  const isAnn = kind === 'annotation'
  const list = isAnn ? store.listAnnotations(bookId) : store.listMessages(bookId)
  const item = list.find(x => x.id === itemId)
  if (!item) return null
  if (on) { if (!item.favoritedAt) item.favoritedAt = store.now() } else delete item.favoritedAt
  store.save(bookId, isAnn ? 'annotations' : 'messages', list)
  store.events.emit('change', { type: isAnn ? 'annotation' : 'message-updated', bookId, item, quiet: true })
  return item
}

/** 所有书里的收藏（批注 + 消息），最近收藏的在前。 */
export function listFavorites() {
  const out = []
  for (const b of listBooks()) {
    const base = { bookId: b.id, bookTitle: b.title, format: b.format }
    for (const a of store.listAnnotations(b.id)) if (a.favoritedAt) out.push({ ...base, kind: 'annotation', ...a })
    for (const m of store.listMessages(b.id)) if (m.favoritedAt) out.push({ ...base, kind: 'message', ...m })
  }
  return out.sort((a, b) => b.favoritedAt.localeCompare(a.favoritedAt))
}

export function favoritesRouter() {
  const r = express.Router()
  const toggle = kind => (req, res) => {
    if (!getBook(req.params.id)) return res.status(404).json({ error: T('书籍不存在') })
    const item = setFavorite(req.params.id, kind, req.params[kind === 'annotation' ? 'ann' : 'msg'], !!req.body?.on)
    item ? res.json(item) : res.status(404).json({ error: T('找不到这一条') })
  }
  r.post('/api/books/:id/annotations/:ann/favorite', toggle('annotation'))
  r.post('/api/books/:id/messages/:msg/favorite', toggle('message'))
  r.get('/api/favorites', (req, res) => res.json({ favorites: listFavorites() }))
  return r
}
