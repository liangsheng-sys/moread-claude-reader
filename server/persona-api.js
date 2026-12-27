// 伴读角色 / 阅读风格 / 世界书的接口，以及把命中的世界书条目附到消息上下文里。
import express from 'express'
import fs from 'node:fs'
import { getSettings, updateSettings } from './settings.js'
import { channelOnline } from './proactive.js'
import { root } from './config.js'
import { listStyles, allStyles, createUserStyle, updateUserStyle, deleteUserStyle, NO_STYLE, LIMITS } from './companion-style.js'
import { matchWorldInfo, formatWorldInfo } from './worldinfo.js'
import * as persona from './persona.js'
import { T } from './i18n.js'
import { duoOn } from './speakers.js'

// ---------- 世界书注入 ----------

// 双伴读开着时可能只有 Gemini 在（两位用的是同一套角色设置，看哪位的都一样）
const anySession = () => persona.readCompanionSession() ?? (duoOn() ? persona.readCompanionSession('agy') : null)

/** 这次要参与匹配的条目：启用的单独世界书 +（伴读会话里）伴读角色卡内嵌的世界书。 */
function activeEntries({ companion }) {
  const out = []
  if (companion) {
    const s = anySession()
    const p = s?.personaId ? persona.getPersona(s.personaId) : null
    if (p?.card.book) out.push(...p.card.book.entries.map(e => ({ ...e, book: p.card.name })))
  }
  for (const b of persona.listWorldBooks()) if (b.enabled) out.push(...b.entries.map(e => ({ ...e, book: b.name })))
  return out
}

/**
 * 按扫描文本匹配世界书，返回要附在消息后面的几行（没命中返回空串）。
 * @param {string[]} messages 最新的在前：用户这句话、选中的文字、最近几条对话
 * @param {{ companion?: boolean }} opts companion：是否伴读会话（决定是否带上角色卡内嵌的世界书）
 */
export function worldInfoFor(messages, { companion = false } = {}) {
  const w = getSettings().worldInfo ?? {}
  if (w.enabled === false) return ''
  const entries = activeEntries({ companion })
  if (!entries.length) return ''
  const hits = matchWorldInfo(entries, messages, { scanDepth: w.scanDepth, budgetChars: w.budgetChars, caseSensitive: !!w.caseSensitive, wholeWords: !!w.matchWholeWords })
  return formatWorldInfo(hits)
}

/** 终端里说话的是不是伴读会话（hook 带上 session_id，和启动脚本记下的对比）。 */
export const isCompanionSession = sessionId => !!sessionId && persona.readCompanionSession()?.sessionId === sessionId

/** 伴读会话在线时，say 的消息署上伴读角色的名字（阅读器据此显示头像）。 */
export function personaTag(who) {
  const s = persona.readCompanionSession(who)
  if (!s?.personaId || !channelOnline()) return {}
  const p = persona.getPersona(s.personaId)
  return p ? { persona: { id: p.id, name: p.card.nickname || p.card.name } } : {}
}

// ---------- 接口 ----------

const brief = p => {
  const sub = t => persona.substituteMacros(t, p.card, getSettings().persona?.userName || '用户')
  return {
  id: p.id, name: p.card.name, nickname: p.card.nickname, creator: p.card.creator, tags: p.card.tags, spec: p.card.spec,
  description: sub(p.card.description.slice(0, 400)), personality: sub(p.card.personality.slice(0, 200)),
  firstMes: sub(p.card.firstMes.slice(0, 400)), creatorNotes: sub(p.card.creatorNotes.slice(0, 300)),
  bookEntries: p.card.book?.entries.length ?? 0, hasAvatar: p.hasAvatar, importedAt: p.importedAt, source: p.source,
  }
}
const bookBrief = b => ({ id: b.id, name: b.name, enabled: b.enabled, entries: b.entries.length, constant: b.entries.filter(e => e.constant).length, importedAt: b.importedAt, source: b.source })

export function mountPersonaRoutes(app) {
  const raw = express.raw({ type: () => true, limit: '30mb' })
  const fail = (res, e, code = 400) => res.status(code).json({ error: e.message ?? String(e) })

  // 自带风格的名字、说明按界面语言显示（原文在 .claude/output-styles/*.md 的 frontmatter，i18n-check 会把它们收进词典）；用户自己写的原样
  app.get('/api/styles', (req, res) => res.json({ none: NO_STYLE, limits: LIMITS, styles: allStyles(root).map(({ body, ...s }) => s.custom ? s : { ...s, label: T(s.label), description: s.description && T(s.description) }) }))
  // 带正文（查看全文 / 编辑 / 复制一份）
  app.get('/api/styles/:id', (req, res) => {
    const s = allStyles(root).find(s => s.id === req.params.id)
    s ? res.json(s) : res.status(404).json({ error: '没有这个语气' })
  })
  // 新建 / 编辑 / 删除只针对用户自己的语气，自带的改不了
  app.post('/api/styles', (req, res) => { try { res.json(createUserStyle(root, req.body ?? {})) } catch (e) { fail(res, e) } })
  app.put('/api/styles/:id', (req, res) => {
    try { const s = updateUserStyle(root, req.params.id, req.body ?? {}); s ? res.json(s) : res.status(404).json({ error: '没有这个语气（自带的语气不能直接改，请先复制一份）' }) }
    catch (e) { fail(res, e) }
  })
  app.delete('/api/styles/:id', (req, res) => {
    const ok = deleteUserStyle(root, req.params.id)
    if (ok && getSettings().companionStyle === req.params.id) updateSettings({ companionStyle: NO_STYLE })
    res.json({ ok })
  })

  app.get('/api/personas', (req, res) => {
    const s = getSettings()
    res.json({ current: s.persona?.current ?? null, session: anySession(), online: channelOnline(), personas: persona.listPersonas().map(brief) })
  })
  // 上传原始文件（PNG / JSON），?name=文件名
  app.post('/api/personas/import', raw, (req, res) => {
    try {
      const p = persona.importPersonaCard(Buffer.isBuffer(req.body) ? req.body : Buffer.from(''), { source: String(req.query.name ?? '') })
      res.json({ ...brief(p), replaced: p.replaced })
    } catch (e) { fail(res, e) }
  })
  app.get('/api/personas/:id', (req, res) => {
    const p = persona.getPersona(req.params.id)
    p ? res.json(p) : res.status(404).json({ error: '没有这个角色' })
  })
  app.get('/api/personas/:id/avatar', (req, res) => {
    const p = persona.getPersona(req.params.id)
    if (!p?.hasAvatar || !fs.existsSync(persona.avatarFile(p.id))) return res.status(404).end()
    res.set('Cache-Control', 'no-cache').type('png').sendFile(persona.avatarFile(p.id))
  })
  app.delete('/api/personas/:id', (req, res) => {
    const ok = persona.deletePersona(req.params.id)
    if (ok && getSettings().persona?.current === req.params.id) updateSettings({ persona: { current: null } })
    res.json({ ok })
  })
  app.post('/api/personas/current', (req, res) => {
    const id = req.body?.id ?? null
    if (id && !persona.getPersona(id)) return res.status(404).json({ error: '没有这个角色' })
    res.json({ settings: updateSettings({ persona: { current: id } }) })
  })

  app.get('/api/worldbooks', (req, res) => res.json(persona.listWorldBooks().map(bookBrief)))
  app.post('/api/worldbooks/import', raw, (req, res) => {
    try { res.json(bookBrief(persona.importWorldBook(Buffer.isBuffer(req.body) ? req.body : Buffer.from(''), { source: String(req.query.name ?? '') }))) }
    catch (e) { fail(res, e) }
  })
  app.get('/api/worldbooks/:id', (req, res) => {
    const b = persona.getWorldBook(req.params.id)
    b ? res.json(b) : res.status(404).json({ error: '没有这本世界书' })
  })
  app.patch('/api/worldbooks/:id', (req, res) => {
    const b = persona.updateWorldBook(req.params.id, req.body ?? {})
    b ? res.json(bookBrief(b)) : res.status(404).json({ error: '没有这本世界书' })
  })
  app.delete('/api/worldbooks/:id', (req, res) => res.json({ ok: persona.deleteWorldBook(req.params.id) }))

  // 试一试：输入一句话，看会附上哪些条目（含当前选中角色的内嵌世界书）
  app.post('/api/worldinfo/test', (req, res) => {
    const w = getSettings().worldInfo ?? {}
    const cur = getSettings().persona?.current
    const p = cur ? persona.getPersona(cur) : null
    const entries = [
      ...(p?.card.book?.entries ?? []).map(e => ({ ...e, book: p.card.name })),
      ...persona.listWorldBooks().filter(b => b.enabled).flatMap(b => b.entries.map(e => ({ ...e, book: b.name }))),
    ]
    const hits = matchWorldInfo(entries, [String(req.body?.text ?? '')], { scanDepth: w.scanDepth, budgetChars: w.budgetChars, caseSensitive: !!w.caseSensitive, wholeWords: !!w.matchWholeWords, random: () => 0 })
    res.json({ total: entries.length, hits: hits.map(h => ({ name: h.entry.comment || h.entry.keys[0] || T('常驻'), book: h.entry.book, reason: h.reason === '常驻' ? T('常驻') : h.reason, content: h.entry.content })), text: formatWorldInfo(hits) })
  })
}
