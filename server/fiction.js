// 小说：人物档案、伏笔、滚动剧情摘要。每本书一份 data/books/<id>/fiction.json。
// 参考 MoRead ai/knowledge（CharacterDossier / CharacterRoster / BookCharacters / ExtractedCharacterCard），改了两处：
// - MoRead 的档案是「整理一次、整份替换」，记的是提取范围；这里每一条信息（别名、身份、性格、经历、关系、台词，
//   连主次都算）各自记下出自哪一节，展示时只给到读者读过的位置。身份揭晓、别名揭晓、配角变主角都不会提前露出来。
// - MoRead 由本地程序扫候选人名、再请模型整理；这里由伴读 Claude 读完一章时用 MCP 工具一条条增补，同一人物的
//   不同称呼靠别名合并（同一称呼不会同时归给两个人，和 MoRead 的 Accumulator 一样）；两份档案后来揭晓是同一人时，
//   合并也记着揭晓位置，读到那里之前仍分开显示。
import * as store from './store.js'

export const FACT_KINDS = {
  // 单值：取读者读到的位置为止最新的一条（身份、外貌、主次会随情节变）
  role: '主次', tagline: '一句话', identity: '身份', gender: '性别', age: '年龄', appearance: '外貌', bio: '小传', arc: '变化',
  // 多条
  trait: '性格', event: '经历', relation: '关系', quote: '台词', note: '其他',
}
export const ROLES = { protagonist: '主角', major: '主要人物', supporting: '配角' }
const LIMIT = { tagline: 40, identity: 60, gender: 20, age: 20, appearance: 300, bio: 600, arc: 240, trait: 12, event: 200, relation: 16, quote: 150, note: 300, role: 20 }

const norm = s => String(s ?? '').trim().toLowerCase().replace(/[\s·・.。,，「」“”"']/g, '')
const clip = (s, n) => String(s ?? '').trim().slice(0, n)

const data = bookId => {
  const d = store.load(bookId, 'fiction', null) ?? {}
  d.characters ??= []
  d.foreshadows ??= []
  d.summaries ??= []
  return d
}
const commit = (bookId, d, what) => {
  store.save(bookId, 'fiction', d)
  store.events.emit('change', { type: 'fiction', bookId, what })
}

// ---------- 人物 ----------
// 合并（「黑衣人」后来揭晓就是「沈砚」）不删人物，只记 mergedInto: { id, section }：读者读到揭晓处之前，
// 两人照旧分开显示；读到之后才合成一份，被并进去的名字成为别名。这样合并本身不会剧透。

const byId = (d, id) => d.characters.find(c => c.id === id)
const ownNames = c => [c.name, ...c.aliases.map(a => a.name)]
/** upto 位置读者眼里 c 属于哪一份档案：沿着 mergedInto 往上走，只走揭晓位置已读到的那几步。 */
function rootAt(d, c, upto = Infinity) {
  let x = c
  for (let i = 0; i < 20 && x.mergedInto && x.mergedInto.section <= upto; i++) x = byId(d, x.mergedInto.id) ?? x
  return x
}
/** 从 c 一路并到 root，最晚的那次揭晓在哪。 */
function revealAt(d, c, root) {
  let s = -Infinity, x = c
  for (let i = 0; i < 20 && x !== root && x.mergedInto; i++) { s = Math.max(s, x.mergedInto.section); x = byId(d, x.mergedInto.id) ?? root }
  return s
}
/** upto 时属于 root 这份档案的全部人物（root 自己 + 已揭晓并进来的），各带上揭晓位置。 */
const membersAt = (d, root, upto = Infinity) =>
  d.characters.filter(c => rootAt(d, c, upto) === root).map(c => ({ c, from: c === root ? -Infinity : revealAt(d, c, root) }))
const firstOwn = c => Math.min(c.since ?? Infinity, ...c.facts.map(f => f.section), ...c.aliases.map(a => a.section))

/** 按名字、别名或 id 找人物（upto 省略时：被合并的名字归到合并后的人物）。同一称呼归了两个人时返回 ambiguous。 */
export function findCharacter(bookId, nameOrId, d = data(bookId), upto = Infinity) {
  const hit = byId(d, nameOrId)
  if (hit) return { character: rootAt(d, hit, upto) }
  const k = norm(nameOrId)
  if (!k) return {}
  const roots = new Map()
  for (const c of d.characters) {
    if (!ownNames(c).some(n => norm(n) === k)) continue
    const r = rootAt(d, c, upto)
    roots.set(r.id, { r, exact: c === r && norm(c.name) === k })
  }
  const list = [...roots.values()]
  const exact = list.filter(x => x.exact)
  if (exact.length === 1) return { character: exact[0].r }
  if (list.length === 1) return { character: list[0].r, viaAlias: true }
  if (list.length > 1) return { ambiguous: list.map(x => x.r) }
  return {}
}

/**
 * 新建或增补一位人物。
 * facts: [{ kind, text, detail?, target?, section, quote? }]，aliases: [{ name, section }]。
 * 节号是否越过已读范围、台词是否逐字存在，由调用方（MCP 工具）先核对。
 * 返回 { character, created, added, skipped, warnings }。
 */
export function saveCharacter(bookId, { name, characterId, section, aliases = [], role, facts = [], removeFactIds = [] }) {
  const d = data(bookId)
  const warnings = []
  let c, created = false
  const found = findCharacter(bookId, characterId ?? name, d)
  if (found.ambiguous) return { error: `「${name}」同时是 ${found.ambiguous.map(x => `${x.name}（id=${x.id}）`).join('、')} 的称呼，请用 character_id 指明是谁。` }
  if (found.character) {
    c = found.character
    if (found.viaAlias && name && norm(name) !== norm(c.name)) warnings.push(`「${name}」是「${c.name}」的别名，已记在「${c.name}」名下。`)
  } else {
    if (!clip(name, 20)) return { error: '新人物需要 name。' }
    c = { id: store.newId(), name: clip(name, 20), since: section, aliases: [], facts: [], createdAt: store.now(), updatedAt: store.now() }
    d.characters.push(c)
    created = true
  }
  // 别名：同一称呼不会同时归给两个人（「师父」「王爷」这种称谓留给 Claude 判断，冲突时提示合并而不是自动合并）
  const mine = new Set(membersAt(d, c).map(m => m.c))
  for (const a of aliases) {
    const n = clip(a.name, 20)
    if (!n || [...mine].some(m => ownNames(m).some(x => norm(x) === norm(n)))) continue
    const other = d.characters.find(x => !mine.has(x) && ownNames(x).some(y => norm(y) === norm(n)))
    if (other) {
      const o = rootAt(d, other)
      warnings.push(`「${n}」已经是另一位人物「${o.name}」（id=${o.id}）的称呼，没有加。如果是同一个人，用 merge_characters 合并（写明读者在哪一节知道的）。`)
      continue
    }
    c.aliases.push({ name: n, section: a.section ?? section })
  }
  if (removeFactIds.length) {
    const drop = new Set(removeFactIds)
    for (const m of mine) m.facts = m.facts.filter(f => !drop.has(f.id))
  }
  const all = [...facts]
  if (role) all.push({ kind: 'role', text: role, section })
  let added = 0, skipped = 0
  for (const f of all) {
    if (!(f.kind in FACT_KINDS)) { skipped++; continue }
    const text = clip(f.text, LIMIT[f.kind] ?? 200)
    if (!text) { skipped++; continue }
    const item = { id: store.newId(), kind: f.kind, text, section: f.section ?? section, at: store.now() }
    if (f.detail) item.detail = clip(f.detail, 120)
    if (f.kind === 'relation') item.target = clip(f.target, 20)
    if (f.quote) item.quote = clip(f.quote, 200)
    if (f.kind === 'relation' && !item.target) { skipped++; continue }
    // 同一条（同类、同内容、同对象）不重复记；单值的新说法照记，展示时按位置取最新
    const dup = c.facts.find(x => x.kind === item.kind && norm(x.text) === norm(item.text) && norm(x.target) === norm(item.target))
    if (dup) {
      if (item.section < dup.section) dup.section = item.section
      if (item.detail && !dup.detail) dup.detail = item.detail
      skipped++
      continue
    }
    c.facts.push(item)
    added++
  }
  if (c.facts.length > 400) c.facts = c.facts.slice(-400)
  if (section != null && (c.since == null || section < c.since)) c.since = section
  c.updatedAt = store.now()
  commit(bookId, d, 'character')
  return { character: c, created, added, skipped, warnings }
}

/**
 * 把 from 的人物并进 into。section 是读者在哪一节能知道他们是同一个人：读到那里之前仍分开显示。
 * 只是建重了（一开始就明显是同一个人）就填较早出现的位置。
 */
export function mergeCharacters(bookId, into, from, section) {
  const d = data(bookId)
  const target = findCharacter(bookId, into, d)
  if (!target.character) return { error: target.ambiguous ? `「${into}」不止一个人物用，请写 id。` : `找不到人物「${into}」。` }
  const t = target.character
  const merged = []
  for (const name of from) {
    const f = findCharacter(bookId, name, d)
    if (!f.character || f.character === t) continue
    f.character.mergedInto = { id: t.id, section }
    f.character.updatedAt = store.now()
    merged.push(f.character.name)
  }
  t.updatedAt = store.now()
  commit(bookId, d, 'character')
  return { character: t, merged, aliases: viewOf(d, t, Infinity)?.aliases ?? [] }
}

/** 删除人物（连同并进它的人物）。 */
export function deleteCharacter(bookId, id) {
  const d = data(bookId)
  const c = byId(d, id)
  if (!c) return false
  const drop = new Set(membersAt(d, c).map(m => m.c))
  d.characters = d.characters.filter(x => !drop.has(x))
  commit(bookId, d, 'character')
  return true
}

/**
 * 读者能看到的人物档案：只含 upto（含）之前出处的信息；第一次出场在 upto 之后的人物整个不出现。
 * 单值字段取 upto 之前最新的说法。已揭晓并进来的人物：名字成为别名（从揭晓处起），资料一起显示。
 */
function viewOf(d, root, upto) {
  const members = membersAt(d, root, upto)
  const first = Math.min(...members.map(m => firstOwn(m.c)))
  if (!(first <= upto)) return null
  const facts = members.flatMap(m => m.c.facts).filter(f => f.section <= upto).sort((a, b) => a.section - b.section || a.at.localeCompare(b.at))
  const aliasList = members.flatMap(m => [
    ...(m.c === root ? [] : [{ name: m.c.name, section: Math.max(firstOwn(m.c), m.from) }]),
    ...m.c.aliases.map(a => ({ name: a.name, section: Math.max(a.section, m.from) })),
  ]).filter(a => a.section <= upto && norm(a.name) !== norm(root.name)).sort((a, b) => a.section - b.section)
  const latest = kind => facts.filter(f => f.kind === kind).at(-1)
  const list = kind => facts.filter(f => f.kind === kind).map(({ id, text, detail, target, section, quote }) => ({ id, text, detail, target, section, quote }))
  const one = kind => { const f = latest(kind); return f ? { text: f.text, section: f.section, quote: f.quote } : null }
  return {
    id: root.id, name: root.name, firstSection: first,
    aliases: [...new Set(aliasList.map(a => a.name))],
    role: latest('role')?.text ?? null,
    tagline: one('tagline'), identity: one('identity'), gender: one('gender'), age: one('age'),
    appearance: one('appearance'), bio: one('bio'), arc: one('arc'),
    traits: list('trait'), events: list('event'), relations: list('relation'), quotes: list('quote'), notes: list('note'),
  }
}

const ROLE_ORDER = { protagonist: 0, major: 1, supporting: 2 }
export function listCharacters(bookId, upto = Infinity) {
  const d = data(bookId)
  return d.characters.filter(c => rootAt(d, c, upto) === c).map(c => viewOf(d, c, upto)).filter(Boolean)
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 3) - (ROLE_ORDER[b.role] ?? 3) || a.firstSection - b.firstSection)
}
/** 按名字 / 别名 / id 取读者在 upto 时看到的那份档案（还没揭晓的合并不算）。找不到或还没出场返回 null。 */
export function getCharacter(bookId, nameOrId, upto = Infinity) {
  const d = data(bookId)
  const f = findCharacter(bookId, nameOrId, d, upto)
  return f.character ? viewOf(d, f.character, upto) : null
}

// ---------- 伏笔 / 悬念 ----------

/**
 * 新记一条伏笔，或更新 / 回收已有的（foreshadowId）。回收时 resolution 写怎么回收的，resolvedSection 是回收的位置；
 * 读者还没读到回收处时，这条照旧显示为「未回收」。
 */
export function saveForeshadow(bookId, { foreshadowId, text, section, quote, resolution, resolvedSection, resolvedQuote, reopen = false }) {
  const d = data(bookId)
  let f = foreshadowId ? d.foreshadows.find(x => x.id === foreshadowId) : null
  if (foreshadowId && !f) return { error: `找不到伏笔 ${foreshadowId}。先 list_foreshadows 看看。` }
  let created = false
  if (!f) {
    if (!clip(text, 300) || section == null) return { error: '新伏笔需要 text 和 section。' }
    f = d.foreshadows.find(x => norm(x.text) === norm(text))
    if (!f) {
      f = { id: store.newId(), text: clip(text, 300), section, quote: quote ? clip(quote, 200) : undefined, resolution: null, createdAt: store.now() }
      d.foreshadows.push(f)
      created = true
    }
  } else {
    if (text) f.text = clip(text, 300)
    if (quote) f.quote = clip(quote, 200)
  }
  if (resolution) f.resolution = { text: clip(resolution, 300), section: resolvedSection, quote: resolvedQuote ? clip(resolvedQuote, 200) : undefined, at: store.now() }
  if (reopen) f.resolution = null
  f.updatedAt = store.now()
  commit(bookId, d, 'foreshadow')
  return { foreshadow: f, created }
}

export function deleteForeshadow(bookId, id) {
  const d = data(bookId)
  const i = d.foreshadows.findIndex(f => f.id === id)
  if (i < 0) return false
  d.foreshadows.splice(i, 1)
  commit(bookId, d, 'foreshadow')
  return true
}

export function listForeshadows(bookId, upto = Infinity) {
  return data(bookId).foreshadows.filter(f => f.section <= upto).sort((a, b) => a.section - b.section).map(f => {
    const r = f.resolution && f.resolution.section <= upto ? f.resolution : null
    return { id: f.id, text: f.text, section: f.section, quote: f.quote, status: r ? 'resolved' : 'open', resolution: r ? { text: r.text, section: r.section, quote: r.quote } : null }
  })
}

// ---------- 滚动剧情摘要：「到第 N 节为止」，新版在旧版基础上增补，旧版都留着 ----------

export function savePlotSummary(bookId, { upto, content }) {
  const d = data(bookId)
  const prev = latestSummary(d.summaries, Infinity)
  const i = d.summaries.findIndex(s => s.upto === upto)
  const item = { upto, content: String(content).trim(), at: store.now() }
  if (i >= 0) d.summaries[i] = item
  else d.summaries.push(item)
  d.summaries.sort((a, b) => a.upto - b.upto)
  if (d.summaries.length > 120) d.summaries.splice(0, d.summaries.length - 120)
  commit(bookId, d, 'summary')
  return { summary: item, prev }
}
const latestSummary = (list, upto) => list.filter(s => s.upto <= upto).sort((a, b) => a.upto - b.upto || a.at.localeCompare(b.at)).at(-1) ?? null
export const getPlotSummary = (bookId, upto = Infinity) => latestSummary(data(bookId).summaries, upto)

// ---------- 读者能看到的全部 ----------

export function fictionView(bookId, upto) {
  return { upto, characters: listCharacters(bookId, upto), foreshadows: listForeshadows(bookId, upto), summary: getPlotSummary(bookId, upto) }
}

// ---------- 导出 SillyTavern 角色卡（Character Card V2） ----------

/**
 * 把一份人物档案（characterView 的结果，已截到读者读过的位置）转成 SillyTavern Character Card V2 对象。
 * 字段映射参照 MoRead ExtractedCharacterCard.from：description ← 一句话、身份/性别/年龄、别名、外貌、小传、关系、经历、变化；
 * personality ← 性格词（附说明）；另外把台词写进 mes_example，scenario 写明出处。
 * @param {object} view characterView(...) 的返回值
 * @param {{ bookTitle: string, author?: string, uptoLabel?: string }} opts
 * @returns {{ spec: 'chara_card_v2', spec_version: '2.0', data: object }}
 */
export function toCharacterCardV2(view, { bookTitle, author = '', uptoLabel = '' } = {}) {
  const basics = [['身份', view.identity?.text], ['性别', view.gender?.text], ['年龄', view.age?.text]].filter(x => x[1]).map(([k, v]) => `${k}：${v}`).join('；')
  const description = [
    view.tagline?.text,
    basics,
    view.aliases.length ? `别名：${view.aliases.join('、')}` : '',
    view.appearance ? `外貌：${view.appearance.text}` : '',
    view.bio?.text,
    view.relations.length ? `人物关系：${view.relations.map(r => `${r.target}（${r.text}）${r.detail ? `：${r.detail}` : ''}`).join('；')}` : '',
    view.events.length ? `经历：\n${view.events.map(e => `- ${e.text}`).join('\n')}` : '',
    view.arc ? `变化：${view.arc.text}` : '',
    view.notes.length ? view.notes.map(n => n.text).join('\n') : '',
  ].filter(Boolean).join('\n\n')
  const personality = view.traits.map(t => t.text + (t.detail ? `（${t.detail}）` : '')).join('、')
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: view.name,
      description,
      personality,
      scenario: `出自${author ? `${author}的` : ''}小说《${bookTitle}》。`,
      first_mes: '',
      mes_example: view.quotes.map(q => `<START>\n{{char}}: ${q.text}`).join('\n'),
      creator_notes: `由 CC伴读 根据《${bookTitle}》的人物档案生成${uptoLabel ? `，资料截至${uptoLabel}` : ''}，只含读者读过的部分。`,
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: [],
      tags: ['书中人物', bookTitle],
      creator: 'CC伴读',
      character_version: '1.0',
      extensions: { moread: { source: 'fiction-dossier', bookTitle, characterId: view.id, upto: uptoLabel || null } },
    },
  }
}
