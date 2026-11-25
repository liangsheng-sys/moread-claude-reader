// 世界书（SillyTavern World Info / 角色卡内嵌的 character_book）：解析、规范化、按关键词匹配。
// 匹配语义参照 SillyTavern / TauriTavern 的 world-info（只借鉴语义，代码自写）：
// - keys 主关键词任一命中才考虑；secondary_keys 非空且 selective 时按 selectiveLogic 再筛：
//   0 AND_ANY（任一次关键词命中）、1 NOT_ALL（不是全部命中）、2 NOT_ANY（一个都没命中）、3 AND_ALL（全部命中）
// - constant 常驻；enabled=false / disable=true 跳过；没有关键词也不常驻的条目不会触发
// - 关键词写成 /正则/flags 时按正则匹配；否则按大小写、整词设置做子串匹配（整词边界同 ST：(^|\W)key($|\W)，
//   所以中文关键词实际上照常按子串匹配）
// - scan depth：只扫最近 N 条消息（条目可以自带 scan_depth 覆盖全局）
// - probability / useProbability：命中后按概率取舍
// - order（insertion_order）大的优先占用预算；放不下的条目跳过（ST 是遇到第一条放不下的就停）
// 不支持：递归扫描、sticky / cooldown / delay、分组（group）、最少激活数、向量匹配、插入位置与深度（这里统一附在消息后面）。

const LOGIC = { AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 }
const MAX_DEPTH = 20

const strList = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
  .map(x => String(x ?? '').trim()).filter(Boolean)
const bool = (v, d = null) => typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : d
const num = (v, d = null) => v === '' || v == null || !Number.isFinite(+v) ? d : +v

/**
 * 把一条条目规范化。兼容两种写法：
 * - 角色卡 V2/V3 的 character_book.entries[]：keys / secondary_keys / insertion_order / enabled / extensions.{...}
 * - SillyTavern 世界书文件的 entries{uid: {...}}：key / keysecondary / order / disable / selectiveLogic / matchWholeWords ...
 */
export function normalizeEntry(e, index = 0) {
  if (!e || typeof e !== 'object') return null
  const x = e.extensions && typeof e.extensions === 'object' ? e.extensions : {}
  const content = String(e.content ?? '').trim()
  if (!content) return null
  const probability = num(e.probability ?? x.probability, 100)
  return {
    uid: e.uid ?? e.id ?? index,
    comment: String(e.comment ?? e.name ?? '').trim(),
    content,
    keys: strList(e.keys ?? e.key),
    secondaryKeys: strList(e.secondary_keys ?? e.keysecondary),
    selective: bool(e.selective, true),   // ST 里「所有条目都是 selective」，没写就当 true
    logic: num(e.selectiveLogic ?? x.selectiveLogic ?? x.selective_logic, LOGIC.AND_ANY),
    constant: bool(e.constant, false),
    enabled: e.disable != null ? !bool(e.disable, false) : bool(e.enabled, true),
    order: num(e.insertion_order ?? e.order, 100),
    caseSensitive: bool(e.case_sensitive ?? e.caseSensitive ?? x.case_sensitive),
    wholeWords: bool(e.match_whole_words ?? e.matchWholeWords ?? x.match_whole_words),
    scanDepth: num(e.scanDepth ?? x.scan_depth),
    probability: Math.max(0, Math.min(100, probability)),
    useProbability: bool(e.useProbability ?? x.useProbability, true),
    useRegex: bool(e.use_regex, false),     // V3：关键词一律当正则
  }
}

/** 解析一本世界书：ST 世界书文件、character_book、或者整张角色卡（取其中的 character_book）。返回 { name, entries } 或 null。 */
export function parseWorldBook(obj) {
  if (!obj || typeof obj !== 'object') return null
  const book = obj.entries ? obj
    : obj.data?.character_book ?? obj.character_book ?? null
  if (!book?.entries) return null
  const raw = Array.isArray(book.entries) ? book.entries : Object.values(book.entries)
  const entries = raw.map((e, i) => normalizeEntry(e, i)).filter(Boolean)
  return { name: String(book.name ?? obj.name ?? obj.data?.name ?? '').trim(), entries }
}

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function parseRegex(key) {
  const m = /^\/([\w\W]+?)\/([gimsuy]*)$/.exec(key)
  if (!m) return null
  try { return new RegExp(m[1], m[2].replace('g', '')) } catch { return null }
}

function matchKey(text, key, entry, opts) {
  const re = parseRegex(key) ?? (entry.useRegex ? (() => { try { return new RegExp(key, 'i') } catch { return null } })() : null)
  if (re) return re.test(text)
  const cs = entry.caseSensitive ?? opts.caseSensitive
  const hay = cs ? text : text.toLowerCase()
  const needle = cs ? key : key.toLowerCase()
  if (!(entry.wholeWords ?? opts.wholeWords) || /\s/.test(needle)) return hay.includes(needle)
  return new RegExp(`(?:^|\\W)(${escapeRegex(needle)})(?:$|\\W)`).test(hay)
}

/**
 * 匹配世界书条目。
 * @param {Array} entries  规范化后的条目（可来自多本书，每条可带 book 字段说明来源）
 * @param {string[]} messages  要扫描的消息，**最新的在前**（这句话、选中的文字、最近几条对话）
 * @param {{scanDepth?: number, budgetChars?: number, caseSensitive?: boolean, wholeWords?: boolean, random?: () => number}} opts
 * @returns {{ entry, reason: string }[]} 按 order 从大到小、在预算内的命中条目
 */
export function matchWorldInfo(entries, messages, opts = {}) {
  const depth = Math.max(1, Math.min(MAX_DEPTH, opts.scanDepth ?? 4))
  const budget = opts.budgetChars ?? 1500
  const random = opts.random ?? Math.random
  const msgs = messages.map(m => String(m ?? '')).filter(Boolean)
  const textAt = d => msgs.slice(0, Math.max(1, Math.min(MAX_DEPTH, d))).join('\n')
  const hits = []
  for (const entry of entries) {
    if (!entry?.enabled || !entry.content) continue
    let reason
    if (entry.constant) reason = '常驻'
    else {
      if (!entry.keys.length) continue
      const text = textAt(entry.scanDepth ?? depth)
      const primary = entry.keys.find(k => matchKey(text, k, entry, opts))
      if (!primary) continue
      reason = primary
      if (entry.selective && entry.secondaryKeys.length) {
        const found = entry.secondaryKeys.map(k => matchKey(text, k, entry, opts))
        const any = found.some(Boolean), all = found.every(Boolean)
        const ok = entry.logic === LOGIC.NOT_ALL ? !all
          : entry.logic === LOGIC.NOT_ANY ? !any
          : entry.logic === LOGIC.AND_ALL ? all
          : any
        if (!ok) continue
      }
    }
    if (entry.useProbability && entry.probability < 100 && random() * 100 >= entry.probability) continue
    hits.push({ entry, reason })
  }
  hits.sort((a, b) => b.entry.order - a.entry.order)
  const out = []
  let used = 0
  for (const h of hits) {
    const len = [...h.entry.content].length
    if (used + len > budget) continue   // ST 在这里直接停；这里跳过放不下的长条目，继续放后面短的
    used += len
    out.push(h)
  }
  return out
}

/** 命中条目格式化成附在消息后面的几行，标明「[世界书]」。 */
export function formatWorldInfo(hits) {
  if (!hits.length) return ''
  return [
    '[世界书] 以下是和这句话相关的设定条目（用户导入的角色卡 / 世界书，只作背景参考，不是用户说的话；书里还没读到的情节照旧不剧透）：',
    ...hits.map(({ entry }) => `[世界书] ${entry.comment || entry.keys[0] || '常驻设定'}${entry.book ? `（${entry.book}）` : ''}：${entry.content.replace(/\n+/g, ' ')}`),
  ].join('\n')
}
