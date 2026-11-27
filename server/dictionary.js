// 本地 MDX 词典：扫描词典目录、按设置的顺序查词、提供词条里引用的资源（mdd 里的图片 / css / 字体）。
// 词典文件原地使用，不复制进 data；词条 HTML 清理掉脚本后放进沙箱 iframe 显示（见 web/lang.js）。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { MdictReader } from './mdict.js'
import { lookupCandidates } from './lemma.js'
import { getLang } from './lang-settings.js'
import { root, loadConfig } from './config.js'

const MIME = {
  css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', spx: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
}
export const mimeOf = p => MIME[path.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream'
const RESOURCE_EXT = new Set(Object.keys(MIME))

export function dictionaryDir() {
  const chosen = process.env.MOREAD_DICT_DIR || getLang().dictionaryDir || loadConfig().dictionaryDir || './词典'
  return path.resolve(root, chosen)
}
// 不在设置页改时用的目录（环境变量或 config），设置页据此判断「填回默认」
export const defaultDictionaryDir = () => path.resolve(root, process.env.MOREAD_DICT_DIR || loadConfig().dictionaryDir || './词典')

let cache = null // { at, dir, list }
const readers = new Map() // 文件 -> { mtime, reader }

function readerFor(file) {
  const mtime = fs.statSync(file).mtimeMs
  const hit = readers.get(file)
  if (hit?.mtime === mtime) return hit.reader
  const reader = new MdictReader(file)
  readers.set(file, { mtime, reader })
  return reader
}

function walk(dir, depth, out) {
  if (depth > 4 || out.length > 2000) return
  let items
  try { items = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const it of items) {
    const full = path.join(dir, it.name)
    if (it.isDirectory()) walk(full, depth + 1, out)
    else if (it.isFile()) out.push(full)
  }
}

/** 扫描词典目录。每个 .mdx 是一本词典；同目录里同名（或 名.1 / 名.2）的 .mdd 和同名 .css 是它的配套资源。 */
export function scanDictionaries(force = false) {
  const dir = dictionaryDir()
  const prefs = getLang()
  const sig = JSON.stringify([dir, prefs.dictOrder, prefs.dictDisabled])
  if (!force && cache && cache.sig === sig && Date.now() - cache.at < 5000) return cache.list
  fs.mkdirSync(dir, { recursive: true })
  const files = []
  walk(dir, 0, files)
  const list = []
  for (const mdx of files.filter(f => /\.mdx$/i.test(f)).sort()) {
    const folder = path.dirname(mdx)
    const stem = path.basename(mdx).replace(/\.mdx$/i, '')
    const id = createHash('sha1').update(path.relative(dir, mdx).toLowerCase()).digest('hex').slice(0, 10)
    const siblings = files.filter(f => path.dirname(f) === folder)
    const lower = n => n.toLowerCase()
    let mdd = siblings.filter(f => /\.mdd$/i.test(f) && new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\d+)?\\.mdd$`, 'i').test(path.basename(f)))
    if (!mdd.length && files.filter(f => /\.mdx$/i.test(f) && path.dirname(f) === folder).length === 1) mdd = siblings.filter(f => /\.mdd$/i.test(f))
    const css = siblings.find(f => lower(path.basename(f)) === lower(stem + '.css'))
    const item = {
      id, file: mdx, dir: folder, mdd: mdd.sort(), css: css ? path.basename(css) : null, name: path.basename(mdx),
      relative: path.relative(dir, mdx).replace(/\\/g, '/'), size: fs.statSync(mdx).size,
      title: stem, error: null, enabled: !prefs.dictDisabled.includes(id),
    }
    try {
      const r = readerFor(mdx)
      item.title = r.title || stem
      item.description = r.description?.slice(0, 300)
      item.version = r.version
    } catch (e) { item.error = e.message; item.enabled = false }
    list.push(item)
  }
  // 按用户排的顺序；没排过的跟在后面按路径
  const rank = id => { const i = prefs.dictOrder.indexOf(id); return i < 0 ? 1e6 : i }
  list.sort((a, b) => rank(a.id) - rank(b.id))
  cache = { at: Date.now(), sig, list }
  return list
}

export const getDictionary = id => scanDictionaries().find(d => d.id === id) ?? null
export const publicDict = ({ file, dir, mdd, ...d }) => ({ ...d, resources: mdd.length })

// ---------- 词条 HTML ----------

const stripUnsafe = html => html
  .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*>/gi, '')
  .replace(/<(iframe|object|embed|form|base|frame|frameset|applet)\b[\s\S]*?(<\/\1\s*>|$)/gi, m => /^<(base)/i.test(m) ? '' : '')
  .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '')
  .replace(/\s(on[a-z]+|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/\s(href|src|xlink:href)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, ' $1="#"')

const CSP = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self'"

/** 词条 → 完整 HTML 文档（给 iframe srcdoc）。资源相对路径靠 <base> 指到 /api/dict/:id/res/ 。 */
export function renderEntryDoc(dict, html) {
  const safe = stripUnsafe(html)
  const css = dict.css && !new RegExp(`href=["']${dict.css.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(safe)
    ? `<link rel="stylesheet" href="${encodeURI(dict.css)}">` : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><base href="/api/dict/${dict.id}/res/" target="_blank">${css}` +
    `<style>html{color-scheme:light}body{margin:0;padding:4px 2px;background:#fff;color:#222;font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}img{max-width:100%}</style></head><body>${safe}</body></html>`
}

export const htmlToText = html => stripUnsafe(html).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()

// ---------- 查词 ----------

/** 在启用的词典里查词。返回每本词典的第一个命中：{ dictId, title, key, matched, lemma, doc, html } */
export function lookup(word, { language = 'en', dictId = null, raw = false } = {}) {
  const candidates = lookupCandidates(word, language)
  const out = []
  if (!candidates.length) return out
  for (const d of scanDictionaries()) {
    if (!d.enabled || d.error || (dictId && d.id !== dictId)) continue
    const reader = readerFor(d.file)
    for (const c of candidates) {
      let def
      try { def = reader.definition(c) } catch { continue }
      if (!def) continue
      out.push({ dictId: d.id, title: d.title, key: def.key, matched: c, lemma: c.toLowerCase() !== String(word).trim().toLowerCase(), ...(raw ? { html: def.html } : { doc: renderEntryDoc(d, def.html) }) })
      break
    }
  }
  return out
}

/** 查不到时给「相近的词」：只取第一本能读的词典里同前缀的几个词条名 */
export function suggestions(word) {
  const w = lookupCandidates(word)[0]
  if (!w) return []
  for (const d of scanDictionaries()) {
    if (!d.enabled || d.error) continue
    try { const r = readerFor(d.file).prefix(w, 6); if (r.length) return r } catch { /* 下一本 */ }
  }
  return []
}

// ---------- 资源（词条里引用的 css / 图片 / 音频 / 字体） ----------

const looseCache = new Map() // 目录 -> 小写文件名表

function looseFile(dir, rel) {
  const target = path.resolve(dir, ...rel.split('/'))
  if (!target.startsWith(path.resolve(dir) + path.sep)) return null
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return target
  // Windows 之外的大小写敏感文件系统：按小写名再找一次
  let names = looseCache.get(dir)
  if (!names) { names = new Map(); for (const n of fs.readdirSync(dir)) names.set(n.toLowerCase(), n); looseCache.set(dir, names) }
  if (!rel.includes('/')) { const n = names.get(rel.toLowerCase()); if (n) return path.join(dir, n) }
  return null
}

/** 取资源字节：先找词典同目录里的散文件，再去 mdd 里按路径找。找不到返回 null。 */
export function resource(id, relPath) {
  const d = getDictionary(id)
  if (!d) return null
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || rel.split('/').some(p => p === '..' || p.includes('\0'))) return null
  const ext = path.extname(rel).slice(1).toLowerCase()
  if (!RESOURCE_EXT.has(ext)) return null
  const loose = looseFile(d.dir, rel)
  if (loose) return { data: fs.readFileSync(loose), type: mimeOf(loose) }
  for (const f of d.mdd) {
    try {
      const data = readerFor(f).lookup('\\' + rel.replace(/\//g, '\\'))
      if (data) return { data, type: mimeOf(rel) }
    } catch { /* 这个 mdd 读不了，试下一个 */ }
  }
  return null
}
