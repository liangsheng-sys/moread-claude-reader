// 小说相关的 MCP 工具：书的类型、人物档案、伏笔、滚动剧情摘要；以及小说读未读部分前的「先问用户」。
import { z } from 'zod'
import { getBook, loadBook, summary } from './library.js'
import { isComic } from './comic-map.js'
import { normalizeChars } from './extract.js'
import * as store from './store.js'
import * as shelf from './shelf.js'
import * as fiction from './fiction.js'

const squash = t => normalizeChars(t ?? '').replace(/\s+/g, '')

/**
 * 小说里读用户还没读到的部分：除非这本书设了「我不怕剧透」，否则要先问过用户，并把用户同意的原话写进 user_consent。
 * 返回 null 表示放行；否则是给 Claude 的说明。同意会记进阅读状态（spoilerConsents），用户事后能查到。
 */
export function unreadGate(id, consent) {
  if (!shelf.isFiction(id) || shelf.spoilerOk(id)) return null
  const words = String(consent ?? '').trim()
  const title = getBook(id)?.meta?.title ?? ''
  if (words.length < 2) {
    return `《${title}》是小说，读用户还没读到的部分会剧透。先问用户是否愿意被剧透（说清楚你要看后面的什么、为什么），`
      + '用户明确同意后，再带上 include_unread: true 和 user_consent（照抄用户同意的那句话）重新调用。用户没同意就只用已读部分回答。'
      + '（用户也可以在阅读器「人物」面板里打开这本书的「我不怕剧透」。）'
  }
  const state = store.getState(id)
  const list = (state.spoilerConsents ??= [])
  if (list.at(-1)?.words !== words) {
    list.push({ at: store.now(), words: words.slice(0, 200) })
    if (list.length > 50) list.splice(0, list.length - 50)
    store.save(id, 'state', state)
  }
  return null
}

const roleLabel = r => fiction.ROLES[r] ?? r ?? ''

export function registerFictionTools(server, { resolve, scopeOf, sectionName, text, fail, bookArg, unreadArg }) {
  const kindArg = z.enum(['study', 'fiction'])

  server.registerTool('set_book_type', {
    description: '设置书的类型：study（学习类，默认）或 fiction（小说）。类型决定你的陪读任务：小说读完一章时整理人物、伏笔、剧情摘要而不是术语大纲，防剧透也更严。'
      + '只在用户要求、或你问过用户（比如书看起来像小说）并得到同意时设置，不要自己悄悄改。',
    inputSchema: { book_id: z.string(), type: kindArg },
  }, async ({ book_id, type }) => {
    const book = getBook(book_id)
    if (!book) return fail(`找不到书籍 ${book_id}`)
    shelf.setBookKind(book_id, type)
    return text(`《${summary(book).title}》已设为${shelf.BOOK_KINDS[type]}${type === 'fiction' ? '类。之后读完一章时会派「整理人物 / 伏笔 / 剧情摘要」的任务，阅读器里会出现「人物」面板。' : '类。'}`)
  })

  const where = (meta, s) => s == null ? '' : sectionName(meta, s)
  /** 写入前的范围检查：只能记用户读过的位置（进入章节时批注的临时许可也算）。 */
  const checkSections = (r, list) => {
    const max = scopeOf(r.id, r.meta, false).max
    const first = r.meta.sectionBase, last = r.meta.sectionBase + r.meta.sectionCount - 1
    const bad = list.filter(s => s != null && (s < first || s > last))
    if (bad.length) return `位置超出范围（${first}–${last}）：${bad.join('、')}`
    const ahead = list.filter(s => s != null && s > max)
    if (ahead.length) return `${ahead.map(s => sectionName(r.meta, s)).join('、')}用户还没读到。人物、伏笔、剧情摘要只记用户读过的部分。`
    return null
  }
  const quoteIn = (r, section, quote) => {
    const s = loadBook(r.id)?.sections.find(x => x.index === section)
    return !!s && squash(s.text).includes(squash(quote))
  }

  server.registerTool('list_characters', {
    description: '小说的人物档案。不传 name：人物名单（主次、一句话介绍、第一次出场位置）；传 name（名字、别名或 id）：这个人物的完整档案，每条信息标着出处和 fact_id。'
      + '默认只含用户读到的位置为止的信息。整理人物前先看一眼，避免重复建人。',
    inputSchema: { ...bookArg, name: z.string().optional().describe('人物的名字、别名或 id'), ...unreadArg },
  }, async ({ book_id, name, include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    const upto = scope.max
    if (!name) {
      const list = fiction.listCharacters(r.id, upto)
      if (!list.length) return text('还没有整理人物。读完一章时用 save_character 记下出场的人物。')
      return text(list.map(c => `- ${c.name}${c.aliases.length ? `（${c.aliases.join('、')}）` : ''}${c.role ? ` · ${roleLabel(c.role)}` : ''}${c.tagline ? ` · ${c.tagline.text}` : ''} · 首次出场 ${where(r.meta, c.firstSection)}  [id=${c.id}]`).join('\n'))
    }
    const found = fiction.findCharacter(r.id, name, undefined, upto)
    if (found.ambiguous) return fail(`「${name}」同时是 ${found.ambiguous.map(c => `${c.name}（id=${c.id}）`).join('、')} 的称呼，请用 id。`)
    const c = found.character && fiction.getCharacter(r.id, found.character.id, upto)
    if (!c) return text(`没有「${name}」这个人物${found.character ? '（在用户读到的范围里还没出场）' : ''}。`)
    const at = f => `［${where(r.meta, f.section)}${f.id ? ` · fact_id=${f.id}` : ''}］`
    const one = (label, f) => f ? `${label}：${f.text}${at(f)}` : null
    return text([
      `## ${c.name}（id=${c.id}）${c.role ? ` · ${roleLabel(c.role)}` : ''}`,
      c.aliases.length ? `别名：${c.aliases.join('、')}` : null,
      `首次出场：${where(r.meta, c.firstSection)}`,
      one('一句话', c.tagline), one('身份', c.identity), one('性别', c.gender), one('年龄', c.age), one('外貌', c.appearance), one('小传', c.bio), one('变化', c.arc),
      c.traits.length ? `性格：\n${c.traits.map(t => `- ${t.text}${t.detail ? `：${t.detail}` : ''}${at(t)}`).join('\n')}` : null,
      c.events.length ? `经历：\n${c.events.map(e => `- ${e.text}${at(e)}`).join('\n')}` : null,
      c.relations.length ? `关系：\n${c.relations.map(x => `- ${x.target} 是他/她的${x.text}${x.detail ? `：${x.detail}` : ''}${at(x)}`).join('\n')}` : null,
      c.quotes.length ? `台词：\n${c.quotes.map(q => `- 「${q.text}」${at(q)}`).join('\n')}` : null,
      c.notes.length ? `其他：\n${c.notes.map(n => `- ${n.text}${at(n)}`).join('\n')}` : null,
    ].filter(Boolean).join('\n'))
  })

  const factSchema = z.object({
    kind: z.enum(Object.keys(fiction.FACT_KINDS)).describe(Object.entries(fiction.FACT_KINDS).map(([k, v]) => `${k}=${v}`).join('，')),
    text: z.string().describe('内容。trait 写四字以内的性格词；relation 写「对方是他的什么人」（如师父、宿敌）；quote 逐字照抄原文；其余一两句话'),
    detail: z.string().optional().describe('trait / relation 的一句说明：体现在哪些言行'),
    target: z.string().optional().describe('relation 的对方'),
    section: z.number().int().optional().describe('出处（页 / 节），省略则用外层的 section'),
    quote: z.string().optional().describe('可选：逐字原文依据'),
  })

  server.registerTool('save_character', {
    description: '记下 / 增补一位小说人物的档案。每条信息都要标出处 section（它在书里哪一节第一次写明），阅读器只给用户看到他读到的位置为止，所以出处要准，'
      + '身份揭晓、真名揭晓这种要记在揭晓的那一节，而不是人物第一次出场处。只写用户已经读到的内容，不写「后面会……」「这个人很重要」之类的暗示，也不用书外知识。'
      + '同名或别名对上的人物会自动增补到原档案；同一个人的不同称呼放进 aliases（真名后来才揭晓时，name 用读者先认识的称呼，真名作为别名记在揭晓处）。'
      + '单值信息（role 主次、一句话、身份、外貌、小传、变化）写新说法就行，旧说法保留给读到更早位置时看。先 list_characters 避免重复建人。',
    inputSchema: {
      ...bookArg,
      name: z.string().describe('人物最常用的称呼（新人物必填）'),
      character_id: z.string().optional().describe('已有人物的 id（同一称呼有歧义时用）'),
      section: z.number().int().describe('这次信息主要出自哪一页 / 节；新人物则是第一次出场的位置'),
      role: z.enum(Object.keys(fiction.ROLES)).optional().describe('到 section 为止看得出的主次：protagonist 主角 / major 主要人物 / supporting 配角。别凭书外知识提前定成主要人物'),
      aliases: z.array(z.object({ name: z.string(), section: z.number().int().optional().describe('这个称呼第一次出现的位置，省略则用 section') })).optional(),
      facts: z.array(factSchema).max(30).optional(),
      remove_fact_ids: z.array(z.string()).optional().describe('删掉写错的条目（fact_id 见 list_characters）'),
    },
  }, async ({ book_id, name, character_id, section, role, aliases = [], facts = [], remove_fact_ids = [] }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const bad = checkSections(r, [section, ...aliases.map(a => a.section), ...facts.map(f => f.section)])
    if (bad) return fail(bad)
    const notes = []
    const kept = []
    for (const f of facts) {
      const s = f.section ?? section
      if (f.kind === 'quote' && !quoteIn(r, s, f.text)) { notes.push(`台词「${f.text.slice(0, 20)}」在${sectionName(r.meta, s)}找不到，没有记（台词要逐字照抄）。`); continue }
      if (f.quote && !quoteIn(r, s, f.quote)) { notes.push(`「${f.text.slice(0, 16)}」的原文依据在${sectionName(r.meta, s)}找不到，只记了内容。`); kept.push({ ...f, quote: undefined }); continue }
      kept.push(f)
    }
    const res = fiction.saveCharacter(r.id, { name, characterId: character_id, section, role, aliases, facts: kept, removeFactIds: remove_fact_ids })
    if (res.error) return fail(res.error)
    return text([`${res.created ? '新建' : '更新'}了「${res.character.name}」（id=${res.character.id}）：新记 ${res.added} 条${res.skipped ? `，${res.skipped} 条重复或无效跳过` : ''}${remove_fact_ids.length ? `，删了 ${remove_fact_ids.length} 条` : ''}。`, ...res.warnings, ...notes].join('\n'))
  })

  server.registerTool('merge_characters', {
    description: '把几个其实是同一个人的人物档案合并（比如「黑衣人」后来揭晓就是「沈砚」）。section 是读者在哪一节能知道他们是同一个人：'
      + '读到那里之前，阅读器里两人仍分开显示，合并本身不会剧透；读到之后合成一份，被并进去的名字成为别名。只是建重了（一开始就明显是同一个人）就填较早出现的位置。',
    inputSchema: {
      ...bookArg,
      into: z.string().describe('保留的人物（名字或 id）'),
      from: z.array(z.string()).min(1).describe('并进去的人物（名字或 id）'),
      section: z.number().int().describe('读者在哪一页 / 节知道这是同一个人'),
    },
  }, async ({ book_id, into, from, section }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const bad = checkSections(r, [section])
    if (bad) return fail(bad)
    const res = fiction.mergeCharacters(r.id, into, from, section)
    if (res.error) return fail(res.error)
    if (!res.merged.length) return fail('没有可合并的人物（名字对不上，或就是同一个）。')
    return text(`已把 ${res.merged.join('、')} 并进「${res.character.name}」。读到${sectionName(r.meta, section)}起合成一份；现在的别名：${res.aliases.join('、') || '（无）'}`)
  })

  server.registerTool('list_foreshadows', {
    description: '小说里记下的伏笔 / 悬念：埋在哪、回收了没有。默认只含用户读到的位置；回收处用户还没读到的，显示为未回收。',
    inputSchema: { ...bookArg, status: z.enum(['open', 'resolved']).optional(), ...unreadArg },
  }, async ({ book_id, status, include_unread, user_consent }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const scope = scopeOf(r.id, r.meta, include_unread, user_consent)
    if (scope.error) return fail(scope.error)
    const list = fiction.listForeshadows(r.id, scope.max).filter(f => !status || f.status === status)
    if (!list.length) return text('还没有记下伏笔。')
    return text(list.map(f => `- [${f.status === 'resolved' ? '已回收' : '未回收'}] ${f.text}（${where(r.meta, f.section)}）${f.resolution ? `\n  → ${f.resolution.text}（${where(r.meta, f.resolution.section)}）` : ''}  [foreshadow_id=${f.id}]`).join('\n'))
  })

  server.registerTool('save_foreshadow', {
    description: '记一条伏笔 / 悬念（读者读到这里会好奇、后面可能有呼应的细节、没解开的谜），或者在它被回收时标记「已回收」。'
      + '只记用户读到的地方已经埋下的东西，用读者此刻的口吻写（「那封没拆的信是谁寄的？」），不要凭你对后文的了解写成「这里暗示了……后来……」。'
      + '回收：传 foreshadow_id + resolution（怎么回收的）+ resolved_section（回收的位置，必须是用户已经读到的）。先 list_foreshadows 看有没有记过。',
    inputSchema: {
      ...bookArg,
      foreshadow_id: z.string().optional().describe('更新 / 回收已有的伏笔'),
      text: z.string().optional().describe('伏笔或悬念，一句话（新记时必填）'),
      section: z.number().int().optional().describe('埋下的位置（新记时必填）'),
      quote: z.string().optional().describe('可选：逐字原文'),
      resolution: z.string().optional().describe('怎么回收的，一两句'),
      resolved_section: z.number().int().optional().describe('回收的位置'),
      resolved_quote: z.string().optional().describe('可选：回收处的逐字原文'),
      reopen: z.boolean().optional().describe('之前标错了「已回收」，改回未回收'),
    },
  }, async ({ book_id, foreshadow_id, text: body, section, quote, resolution, resolved_section, resolved_quote, reopen }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    if (resolution && resolved_section == null) return fail('回收时要写 resolved_section（回收的位置）。')
    const bad = checkSections(r, [section, resolved_section])
    if (bad) return fail(bad)
    const notes = []
    if (quote && section != null && !quoteIn(r, section, quote)) { notes.push('埋下处的原文在那一节找不到，没有记原文。'); quote = undefined }
    if (resolved_quote && !quoteIn(r, resolved_section, resolved_quote)) { notes.push('回收处的原文在那一节找不到，没有记原文。'); resolved_quote = undefined }
    const res = fiction.saveForeshadow(r.id, { foreshadowId: foreshadow_id, text: body, section, quote, resolution, resolvedSection: resolved_section, resolvedQuote: resolved_quote, reopen })
    if (res.error) return fail(res.error)
    const f = res.foreshadow
    if (f.resolution && f.resolution.section < f.section) notes.push('注意：回收的位置在埋下的位置之前，检查一下是不是写反了。')
    return text([`${res.created ? '记下了伏笔' : f.resolution ? '已标记回收' : '已更新伏笔'}（foreshadow_id=${f.id}）。`, ...notes].join('\n'))
  })

  server.registerTool('save_plot_summary', {
    description: '更新小说的「滚动剧情摘要」：到 upto 这一页 / 节为止发生了什么。每次在上一版的基础上增补（上一版见 get_reading_progress 的 plot_summary 或任务正文），'
      + '保留仍然重要的旧情节，新读到的并进去，太细的旧情节可以压缩；不要只写最近一章。按时间顺序写，600~1500 字，越读越长是正常的。'
      + '只写到 upto 为止的情节，不评价、不预告后文。旧版都会保留，用户只会看到他读到的位置为止的那一版。',
    inputSchema: { ...bookArg, upto: z.number().int().describe('摘要覆盖到哪一页 / 节（通常是刚读完那一章的最后一节）'), content: z.string().min(20) },
  }, async ({ book_id, upto, content }) => {
    const r = resolve(book_id)
    if (r.error) return fail(r.error)
    const bad = checkSections(r, [upto])
    if (bad) return fail(bad)
    const { prev } = fiction.savePlotSummary(r.id, { upto, content })
    if (prev && prev.upto <= upto && content.length < prev.content.length * 0.6) {
      return text(`剧情摘要已更新。不过新版（${content.length} 字）比上一版（到${sectionName(r.meta, prev.upto)}，${prev.content.length} 字）短了不少。上一版是：\n\n${prev.content}\n\n如果有仍然重要、却没写进新版的情节，请合并后再调用一次 save_plot_summary（同一个 upto 会覆盖）。`)
    }
    return text(`剧情摘要已更新（到${sectionName(r.meta, upto)}为止）。`)
  })
}

/** get_reading_progress 里给小说加的几项。 */
export function fictionProgress(id, meta, upto) {
  if (!shelf.isFiction(id)) return { book_type: shelf.kindChosen(id) ? '学习类' : (getBook(id) && summary(getBook(id)).kindHint ? '学习类（看起来像小说，可以问用户要不要设为小说：set_book_type）' : '学习类') }
  const plot = fiction.getPlotSummary(id, upto)
  const people = fiction.listCharacters(id, upto)
  const open = fiction.listForeshadows(id, upto).filter(f => f.status === 'open')
  return {
    book_type: `${isComic(meta) ? '漫画' : '小说'}${shelf.spoilerOk(id) ? '（用户不怕剧透）' : '（防剧透：只聊读到的地方，不暗示后文）'}`,
    plot_summary: plot ? { upto: isComic(meta) ? `第${plot.upto+1}页` : meta.format === 'pdf' ? `第${plot.upto}页` : `第${plot.upto}节`, content: plot.content } : undefined,
    characters: people.length ? people.slice(0, 30).map(c => `${c.name}${c.role ? `（${fiction.ROLES[c.role]}）` : ''}${c.tagline ? `：${c.tagline.text}` : ''}`) : undefined,
    open_foreshadows: open.length ? open.slice(-12).map(f => f.text) : undefined,
  }
}
