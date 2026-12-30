// 伴读角色卡：导入 SillyTavern 角色卡（PNG / JSON，V1 / V2 / V3），存在 data/personas/<id>/；
// 单独导入的世界书存在 data/worldbooks/<id>.json。
// 解析参照 MoRead 的 SillyTavernCardParser（PNG 块里 ccv3 优先于 chara、不校验 CRC、V2/V3 字段在 data 下、V1 平铺），
// 字段语义对照 SillyTavern / TauriTavern 的 char-data.js。另外补上了 iTXt / zTXt 块（MoRead 只读 tEXt）。
// 直接读写文件、不走 store.js 的缓存：伴读启动脚本（scripts/companion.mjs）在服务没开时也要读。
import fs from 'node:fs'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { parseWorldBook } from './worldinfo.js'
import { T } from './i18n.js'

let dataDir = './data'
export const initPersonas = dir => { dataDir = dir }
const personasDir = () => path.join(dataDir, 'personas')
const worldbooksDir = () => path.join(dataDir, 'worldbooks')
const newId = () => randomUUID().slice(0, 8)
const safeId = id => /^[\w-]{1,40}$/.test(String(id ?? '')) ? String(id) : null

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.' + newId() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1))
    // Windows 上另一个进程正读会话文件时，替换可能暂时失败。保留原文件，短暂等待后重试。
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); break } catch (e) {
        if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= 4) throw e
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * 2 ** i)
      }
    }
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw e
  }
}

// ---------- PNG 文本块 ----------

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const isPng = buf => Buffer.isBuffer(buf) && buf.length > 8 && buf.subarray(0, 8).equals(PNG_SIG)

/** 读出 PNG 里所有 tEXt / zTXt / iTXt 文本块：{ 关键字（小写）: 文本 }。不校验 CRC。 */
export function readPngText(buf) {
  const out = {}
  let off = 8
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('latin1', off + 4, off + 8)
    const start = off + 8
    if (len > buf.length - start) break
    const data = buf.subarray(start, start + len)
    try {
      const z = data.indexOf(0)
      if (z > 0) {
        const key = data.toString('latin1', 0, z).toLowerCase()
        if (type === 'tEXt') out[key] = data.toString('latin1', z + 1)
        else if (type === 'zTXt') out[key] = inflateSync(data.subarray(z + 2)).toString('latin1')
        else if (type === 'iTXt') {
          const compressed = data[z + 1] === 1
          const langEnd = data.indexOf(0, z + 3)
          const kwEnd = data.indexOf(0, langEnd + 1)
          const body = data.subarray(kwEnd + 1)
          out[key] = (compressed ? inflateSync(body) : body).toString('utf8')
        }
      }
    } catch { /* 坏块跳过 */ }
    if (type === 'IEND') break
    off = start + len + 4
  }
  return out
}

function decodeCardText(text) {
  const t = String(text ?? '').trim()
  if (!t) return null
  if (t.startsWith('{')) return JSON.parse(t)
  return JSON.parse(Buffer.from(t.replace(/\s+/g, ''), 'base64').toString('utf8'))
}

/** 从 PNG 取角色卡 JSON：V3 的 ccv3 优先，解析失败再退回 V1/V2 的 chara。 */
export function cardFromPng(buf) {
  const texts = readPngText(buf)
  for (const key of ['ccv3', 'chara']) {
    try { const card = decodeCardText(texts[key]); if (card && typeof card === 'object') return card } catch { /* 换下一个 */ }
  }
  return null
}

// ---------- 角色卡规范化 ----------

const MAX_FIELD = 8000
const str = v => typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, MAX_FIELD) : ''

/** 任意版本的卡片 JSON → 统一字段。V2/V3 字段在 data 下，V1 在根级；data 里缺的字段退回根级找。 */
export function normalizeCard(root) {
  if (!root || typeof root !== 'object') throw new Error(T('不是角色卡：内容不是 JSON 对象'))
  const d = root.data && typeof root.data === 'object' ? root.data : root
  const get = k => str(d[k]) || str(root[k])
  const name = get('name')
  if (!name) throw new Error('不是角色卡：没有角色名（name）')
  const book = parseWorldBook({ entries: (d.character_book ?? root.character_book)?.entries, name: (d.character_book ?? root.character_book)?.name })
  const list = v => Array.isArray(v) ? v.map(x => String(x ?? '').trim()).filter(Boolean) : []
  return {
    spec: root.spec ?? 'chara_card_v1',
    name,
    nickname: get('nickname'),                     // V3：{{char}} 优先用昵称
    description: get('description'),
    personality: get('personality'),
    scenario: get('scenario'),
    firstMes: get('first_mes'),
    alternateGreetings: list(d.alternate_greetings).map(str),
    mesExample: get('mes_example'),
    systemPrompt: get('system_prompt'),
    postHistoryInstructions: get('post_history_instructions'),
    creatorNotes: get('creator_notes') || get('creatorcomment'),
    creator: get('creator'),
    tags: list(d.tags ?? root.tags).slice(0, 20),
    version: get('character_version'),
    book: book?.entries.length ? { name: book.name || `${name} 的世界书`, entries: book.entries } : null,
  }
}

/** 替换 SillyTavern 宏：{{char}} / <BOT> → 角色名，{{user}} / <USER> → 用户称呼；{{original}} 去掉。 */
export function substituteMacros(text, card, userName = '用户') {
  const char = card.nickname || card.name
  return String(text ?? '')
    .replace(/\{\{char\}\}|<BOT>/gi, char)
    .replace(/\{\{user\}\}|<USER>/gi, userName || '用户')
    .replace(/\{\{original\}\}/gi, '')
    .trim()
}

// ---------- 存取 ----------

const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase()
const sameCard = (a, b) => norm(a.name) && norm(a.name) === norm(b.name) && norm(a.description) === norm(b.description) && norm(a.firstMes) === norm(b.firstMes)

export const personaDir = id => path.join(personasDir(), safeId(id) ?? '_')
export const avatarFile = id => path.join(personaDir(id), 'avatar.png')

/**
 * 导入一张角色卡。
 * @param {Buffer|string|object} input  PNG 字节、JSON 文本 / 字节，或已经解析好的卡片 JSON 对象（V1 平铺 / V2 / V3 都行）
 * @param {{ avatar?: Buffer, source?: string }} [opts]  avatar：另给的 PNG 头像（PNG 卡默认用卡片本身）；source：来源说明（文件名等）
 * @returns 存好的角色（同名、同描述、同开场白的卡视为同一张，覆盖原来的，id 不变）
 */
export function importPersonaCard(input, opts = {}) {
  let raw, avatar = opts.avatar ?? null
  if (Buffer.isBuffer(input) && isPng(input)) {
    raw = cardFromPng(input)
    if (!raw) throw new Error('这张 PNG 里没有角色卡数据（没有 chara / ccv3 文本块）')
    avatar ??= input
  } else if (Buffer.isBuffer(input) || typeof input === 'string') {
    try { raw = JSON.parse(String(input).replace(/^\uFEFF/, '')) } catch { throw new Error(T('读不懂这个文件：既不是 PNG 角色卡，也不是 JSON')) }
  } else raw = input
  const card = normalizeCard(raw)
  const existing = listPersonas().find(p => sameCard(p.card, card))
  const id = existing?.id ?? newId()
  const record = { id, importedAt: existing?.importedAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), source: String(opts.source ?? '').slice(0, 200), hasAvatar: false, card }
  const dir = personaDir(id)
  fs.mkdirSync(dir, { recursive: true })
  if (avatar && isPng(avatar)) { fs.writeFileSync(avatarFile(id), avatar); record.hasAvatar = true }
  else if (existing?.hasAvatar) record.hasAvatar = true
  writeJson(path.join(dir, 'raw.json'), raw)   // 原始卡片，留着以后导出 / 重新解析
  writeJson(path.join(dir, 'persona.json'), record)
  return { ...record, replaced: !!existing }
}

export function getPersona(id) {
  if (!safeId(id)) return null
  return readJson(path.join(personaDir(id), 'persona.json'))
}

export function listPersonas() {
  let ids = []
  try { ids = fs.readdirSync(personasDir()) } catch { return [] }
  return ids.map(getPersona).filter(Boolean).sort((a, b) => a.importedAt.localeCompare(b.importedAt))
}

export function deletePersona(id) {
  if (!getPersona(id)) return false
  fs.rmSync(personaDir(id), { recursive: true, force: true })
  return true
}

// ---------- 单独导入的世界书 ----------

export function importWorldBook(input, opts = {}) {
  let obj = input
  if (Buffer.isBuffer(input) && isPng(input)) obj = cardFromPng(input)
  else if (Buffer.isBuffer(input) || typeof input === 'string') {
    try { obj = JSON.parse(String(input).replace(/^\uFEFF/, '')) } catch { throw new Error(T('读不懂这个文件：不是 JSON')) }
  }
  const book = parseWorldBook(obj)
  if (!book) throw new Error('这不是世界书：没有 entries')
  if (!book.entries.length) throw new Error('这本世界书是空的（没有带内容的条目）')
  const id = newId()
  const record = { id, name: book.name || String(opts.source ?? '').replace(/\.json$/i, '') || '未命名世界书', enabled: true, importedAt: new Date().toISOString(), source: String(opts.source ?? '').slice(0, 200), entries: book.entries }
  writeJson(path.join(worldbooksDir(), `${id}.json`), record)
  return record
}

export const getWorldBook = id => safeId(id) ? readJson(path.join(worldbooksDir(), `${id}.json`)) : null

export function listWorldBooks() {
  let files = []
  try { files = fs.readdirSync(worldbooksDir()).filter(f => f.endsWith('.json')) } catch { return [] }
  return files.map(f => readJson(path.join(worldbooksDir(), f))).filter(Boolean).sort((a, b) => a.importedAt.localeCompare(b.importedAt))
}

export function updateWorldBook(id, patch) {
  const b = getWorldBook(id)
  if (!b) return null
  if (typeof patch.enabled === 'boolean') b.enabled = patch.enabled
  if (typeof patch.name === 'string' && patch.name.trim()) b.name = patch.name.trim().slice(0, 60)
  writeJson(path.join(worldbooksDir(), `${id}.json`), b)
  return b
}

export function deleteWorldBook(id) {
  if (!getWorldBook(id)) return false
  fs.rmSync(path.join(worldbooksDir(), `${id}.json`), { force: true })
  return true
}

// ---------- 伴读会话 ----------
// scripts/companion.mjs 启动伴读时写 data/companion.json：{ sessionId, personaId, personaName, style, startedAt }。
// 服务端据此判断终端里说话的是不是伴读会话（hook 带 session_id），以及 say 的消息该署哪个角色的名。

// 双伴读（1.11）开着时两位各写各的：Claude 沿用 companion.json，Gemini 用 companion-agy.json（who = 'agy'）。

const sessionFile = who => path.join(dataDir, who === 'agy' ? 'companion-agy.json' : 'companion.json')
/** Gemini 在打开双伴读之前就起来了的话，它的会话还记在 companion.json 里，几秒后自己挪过去 */
export function readCompanionSession(who) {
  const s = readJson(sessionFile(who))
  if (who === 'agy') return s ?? (o => o?.backend === 'agy' ? o : null)(readJson(sessionFile()))
  return who === 'claude' && s?.backend === 'agy' ? null : s
}
export const writeCompanionSession = (s, who) => writeJson(sessionFile(who), s)
export function clearCompanionSession(sessionId, who) {
  const s = readJson(sessionFile(who))
  if (s && (!sessionId || s.sessionId === sessionId)) fs.rmSync(sessionFile(who), { force: true })
}
