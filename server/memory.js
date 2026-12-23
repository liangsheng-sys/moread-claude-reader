// 长期记忆：Claude 主动记下的、值得跨会话记住的事（用户的困惑、兴趣、掌握程度、学习习惯……）。
// 对应 MoRead ai/memory 的记忆固化，但由 Claude 自己判断何时记。检索用与书内相同的混合检索。
// 1.5：核心记忆、触发词、版本历史、软删除（版本 / 恢复的思路参考 nocturne_memory 的 snapshot / update_memory，自己实现）。
import fs from 'node:fs'
import { BookIndex } from './search.js'
import { embeddingEnabled, embedPassages } from './embed.js'
import * as store from './store.js'
import { T } from './i18n.js'
import { clearUsage } from './memory-usage.js'

export const MEMORY_KINDS = { insight: '理解', struggle: '困惑', interest: '兴趣', habit: '习惯', milestone: '进展' }   // i18n-ignore 存盘 / 给 Claude 的原名；显示给界面用 memoryKindLabel
export const memoryKindLabel = k => ({ insight: () => T('理解'), struggle: () => T('困惑'), interest: () => T('兴趣'), habit: () => T('习惯'), milestone: () => T('进展') })[k]?.() ?? k
export const memoryKindLabels = () => Object.fromEntries(Object.keys(MEMORY_KINDS).map(k => [k, memoryKindLabel(k)]))

// ---------- 数据结构（1.5） ----------
// 条目：{ id, bookId, kind, content, section, createdAt, vector?,
//   core?        核心记忆：伴读开始时自动载入（全局上限 CORE_MAX 条）
//   triggers?    触发词（字符串数组）：跨书联想用
//   updatedAt?   最近一次改动
//   history?     每次改动前存的旧版 [{ content, kind, triggers, core, at, by: 'claude'|'user' }]，最多 HISTORY_MAX 版；at 是那一版开始生效的时间
//   deletedAt? / deleteReason? / deletedBy?  软删除（「最近删除」里可恢复，彻底删除才真的从文件里去掉） }
// 旧条目没有这些字段照常可用，不批量改写。
export const CORE_MAX = 8            // 核心记忆总条数上限
export const CORE_CHARS = 1200       // 启动时载入的总字数
export const HISTORY_MAX = 20

const allMemories = () => store.load(null, 'memories', [])
/** 没被删除的记忆（几乎所有读记忆的地方都该用这个） */
export const listMemories = () => allMemories().filter(m => !m.deletedAt)
/** 最近删除的（新删的在前） */
export const listDeletedMemories = () => allMemories().filter(m => m.deletedAt).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
export const getMemory = id => allMemories().find(m => m.id === id) ?? null

// 第一次以新格式写 memories.json 之前，留一份 memories.pre-1.5.json（已存在不覆盖）
function persist(list) {
  const file = store.dataFile('memories.json'), bak = store.dataFile('memories.pre-1.5.json')
  try { if (fs.existsSync(file) && !fs.existsSync(bak)) fs.copyFileSync(file, bak) } catch { /* 备份失败不挡着记忆 */ }
  store.save(null, 'memories', list)
}

export function normTriggers(v) {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,，、\n]/) : []
  return [...new Set(arr.map(x => String(x).trim().slice(0, 40)).filter(Boolean))].slice(0, 12)
}
export const coreCount = exceptId => listMemories().filter(m => m.core && m.id !== exceptId).length
const coreFull = exceptId => coreCount(exceptId) >= CORE_MAX
export const CORE_FULL_MSG = `核心记忆已经有 ${CORE_MAX} 条了，不能再加。请告诉用户：到「设置 → Claude 记住的事」里取消其中一条的「核心」，再来设置；或者这条先不要设成核心。`

const embedOne = async content => {
  if (!embeddingEnabled()) return undefined
  try { return Array.from((await embedPassages([content]))[0]) } catch { return undefined }   // 没有向量也能词法检索
}

/** 成功返回条目；失败返回 { error } */
// 写记忆都是「先算好向量，再一口气读 → 检查 → 写盘」，中间不 await：
// 否则等向量的那一会儿里别的写入（另一条 save、用户删除 / 恢复）会被这里手上的旧列表覆盖，核心上限也会被并发挤破
export async function saveMemory({ bookId, kind, content, section, triggers, core }) {
  if (core && coreFull()) return { error: CORE_FULL_MSG }   // 先挡一下，省得白算向量
  const v = await embedOne(content)
  if (core && coreFull()) return { error: CORE_FULL_MSG }
  const item = { id: store.newId(), bookId: bookId ?? null, kind, content, section: section ?? null, createdAt: store.now() }
  const tr = normTriggers(triggers)
  if (tr.length) item.triggers = tr
  if (core) item.core = true
  if (v) item.vector = v
  const list = allMemories()
  list.push(item)
  persist(list)
  store.events.emit('change', { type: 'memory', bookId: item.bookId })
  return item
}

/** 改一条：patch 里可有 content / kind / triggers / core。没有实际变化就不留版本。返回条目或 { error } */
export async function updateMemory(id, patch, by = 'claude') {
  const c0 = patch.content != null ? String(patch.content).trim() : ''
  const cur = allMemories().find(x => x.id === id)
  const vec = c0 && cur && !cur.deletedAt && c0 !== cur.content ? await embedOne(c0) : undefined
  const list = allMemories()   // 等向量期间可能有别的写入，重新读
  const m = list.find(x => x.id === id)
  if (!m) return { error: '没有这条记忆。' }
  if (m.deletedAt) return { error: '这条记忆已经被删除了（可以请用户在设置里恢复）。' }
  const next = {}
  if (patch.content != null) {
    const c = String(patch.content).trim()
    if (!c) return { error: '内容不能是空的。' }
    if (c !== m.content) next.content = c
  }
  if (patch.kind != null && patch.kind !== m.kind) {
    if (!MEMORY_KINDS[patch.kind]) return { error: `kind 只能是：${Object.keys(MEMORY_KINDS).join('、')}。` }
    next.kind = patch.kind
  }
  if (patch.triggers != null) { const t = normTriggers(patch.triggers); if (JSON.stringify(t) !== JSON.stringify(m.triggers ?? [])) next.triggers = t }
  if (patch.core != null && !!patch.core !== !!m.core) {
    if (patch.core && coreFull(id)) return { error: CORE_FULL_MSG }
    next.core = !!patch.core
  }
  if (!Object.keys(next).length) return m
  const hist = m.history ?? []
  hist.push({ content: m.content, kind: m.kind, triggers: m.triggers ?? [], core: !!m.core, at: m.updatedAt ?? m.createdAt, by })
  m.history = hist.slice(-HISTORY_MAX)
  if ('content' in next) {
    m.content = next.content
    const v = next.content === c0 ? vec : undefined
    if (v) m.vector = v; else delete m.vector   // 旧向量对不上新内容，宁可没有
  }
  if ('kind' in next) m.kind = next.kind
  if ('triggers' in next) { if (next.triggers.length) m.triggers = next.triggers; else delete m.triggers }
  if ('core' in next) { if (next.core) m.core = true; else delete m.core }
  m.updatedAt = store.now()
  persist(list)
  store.events.emit('change', { type: 'memory', bookId: m.bookId })
  return m
}

/** 恢复到第 index 版（history 的下标）。恢复本身也留一版 */
export async function restoreMemoryVersion(id, index, by = 'user') {
  const m = getMemory(id)
  const v = m?.history?.[index]
  if (!v) return { error: '没有这个版本。' }
  return updateMemory(id, { content: v.content, kind: v.kind, triggers: v.triggers ?? [], core: !!v.core }, by)
}

/** 软删除（写原因）。「最近删除」里可恢复 */
export function deleteMemory(id, reason = '', by = 'user') {
  const list = allMemories()
  const m = list.find(x => x.id === id)
  if (!m || m.deletedAt) return false
  m.deletedAt = store.now()
  if (reason) m.deleteReason = String(reason).slice(0, 300)
  m.deletedBy = by
  delete m.core   // 删掉的不占核心名额；恢复时不自动回到核心
  persist(list)
  store.events.emit('change', { type: 'memory', bookId: m.bookId })
  return true
}

export function restoreDeletedMemory(id) {
  const list = allMemories()
  const m = list.find(x => x.id === id)
  if (!m?.deletedAt) return false
  delete m.deletedAt; delete m.deleteReason; delete m.deletedBy
  persist(list)
  store.events.emit('change', { type: 'memory', bookId: m.bookId })
  return true
}

/** 彻底删除：只能删「最近删除」里的 */
export function purgeMemory(id) {
  const list = allMemories()
  const i = list.findIndex(m => m.id === id && m.deletedAt)
  if (i < 0) return false
  const [m] = list.splice(i, 1)
  persist(list)
  clearUsage(id)   // 使用记录（memory-usage.json）一起清掉
  store.events.emit('change', { type: 'memory', bookId: m.bookId })
  return true
}

/** 启动时载入的核心记忆：全局的 + 这本书的，最多 CORE_MAX 条 / 约 CORE_CHARS 字 */
export function coreMemories(bookId) {
  const core = listMemories().filter(m => m.core && (!m.bookId || m.bookId === bookId))
  core.sort((a, b) => (!a.bookId === !b.bookId ? 0 : a.bookId ? 1 : -1))   // 全局的在前
  const out = []
  let used = 0
  for (const m of core.slice(0, CORE_MAX)) {
    const left = CORE_CHARS - used
    if (left < 40) break
    const text = m.content.length > left ? m.content.slice(0, left - 1) + '…' : m.content
    out.push({ id: m.id, kind: m.kind, content: text, scope: m.bookId ? 'book' : 'global' })
    used += text.length
  }
  return out
}

export async function recallMemories(query, { bookId, topK = 8 } = {}) {
  const list = listMemories().filter(m => !bookId || m.bookId === bookId)
  if (!list.length) return []
  const vectors = list.every(m => m.vector) ? list.map(m => Float32Array.from(m.vector)) : null
  const index = new BookIndex(list.map((m, i) => ({ section: i, text: m.content })), vectors)
  const { results } = await index.search(query, { topK })
  return results.map(r => list[r.section])
}

// ---------- 每本书的学习进度摘要（滚动更新，只保留最新一份；对应 MoRead 的 save_plot_summary） ----------

export const getBookSummary = bookId => store.load(bookId, 'summary', null)

export function saveBookSummary(bookId, content, upto, by) {
  const item = { content, upto, updatedAt: store.now() }
  if (by) item.by = by
  const history = store.load(bookId, 'summary-history', [])
  const prev = getBookSummary(bookId)
  if (prev) history.push(prev)
  store.save(bookId, 'summary-history', history.slice(-50))
  store.save(bookId, 'summary', item)
  store.events.emit('change', { type: 'summary', bookId })
  return item
}

/** 学习摘要的历史版本（旧的在前，新的在后；每条带下标 i，恢复时用）。不含当前版 */
export function listSummaryHistory(bookId) {
  return store.load(bookId, 'summary-history', []).map((v, i) => ({ ...v, i }))
}

/** 恢复历史第 index 版：这一版存成新的当前版（标 by=user），原来的当前版进历史；不删任何版本。返回新的当前版或 { error } */
export function restoreSummaryVersion(bookId, index, by = 'user') {
  const v = store.load(bookId, 'summary-history', [])[index]
  if (!v?.content) return { error: '没有这个版本。' }
  return saveBookSummary(bookId, v.content, v.upto, by)
}
