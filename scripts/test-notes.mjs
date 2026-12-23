// 跨书记忆（1.5）自检：跨书检索 search_notes / 复习页接口、防剧透、增量、跨书联想（格式 / 上限 / 冷却 / 开关 / 收件箱 / 新章节）、性能。
//   node scripts/test-notes.mjs [数据目录] [--library 书库目录] [--work 临时目录] [--samples 词1,词2] [--prompt "一句话"] [--prompt-book 书id]
// 数据目录：make-demo 生成的演示目录（里面有 data/ 和 library/），或者一份数据**副本**（配 --library）。省略则临时生成演示数据。
// 不管给的是什么，都先整份复制到临时目录再起服务，不改原目录。端口 18871（MOREAD_TEST_PORT 可改），绝不用 8848。
// --samples：在测试夹具写入之前，先用这几个词检索并打印前 3 条，--prompt 打印一条跨书联想（看真实数据上的质量）。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const port = Number(process.env.MOREAD_TEST_PORT || 18871)
if (port === 8848) throw new Error('别用 8848')
const realData = path.join(root, 'data')
const work = path.resolve(opt('--work') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'moread-notes-')))
fs.mkdirSync(work, { recursive: true })

let src = positional[0] ? path.resolve(positional[0]) : null
if (!src) {
  src = path.join(work, 'demo')
  execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), src, '--lang', 'zh'], { stdio: 'ignore' })
}
const srcData = fs.existsSync(path.join(src, 'data', 'books')) ? path.join(src, 'data') : src
let libDir = opt('--library') ? path.resolve(opt('--library')) : path.join(src, 'library')
if (!fs.existsSync(libDir)) throw new Error(`找不到书库：${libDir}（数据副本要配 --library）`)
const dataDir = path.join(work, 'data')
if (path.resolve(dataDir) === path.resolve(realData)) throw new Error('不能在真实数据上跑')
fs.rmSync(dataDir, { recursive: true, force: true })
let t = Date.now()
fs.cpSync(srcData, dataDir, { recursive: true })
console.log(`数据已复制到 ${dataDir}（${Date.now() - t} ms）`)

if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
let log = ''
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port) },
})
server.stdout.on('data', d => { log += d })
server.stderr.on('data', d => { log += d })
const base = `http://127.0.0.1:${port}`
const api = async (url, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const s = await r.text()
  try { return JSON.parse(s) } catch { return s }
}
const mcp = async (name, a) => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) })
  const j = await r.json()
  if (j.error) throw new Error(JSON.stringify(j.error))
  return j.result.content.map(c => c.text).join('\n')
}
const context = prompt => api('/api/context', { prompt, promptChars: 0 })
const crossOf = s => String(s).split('\n').filter(l => l.startsWith('[跨书联想]'))
const sleep = ms => new Promise(r => setTimeout(r, ms))
let ok = 0
const check = (cond, msg) => { assert.ok(cond, msg); ok++; console.log(`  ✓ ${msg}`) }
let channel = null

try {
  for (let i = 0; i < 60 && !(await fetch(`${base}/api/books`).then(() => true, () => false)); i++) await sleep(250)
  let books = (await api('/api/books')).books
  for (let i = 0; i < 40 && books.filter(b => b.status?.stage === 'ready').length < 2; i++) { await sleep(500); books = (await api('/api/books')).books }

  // ---------- 性能：首次建索引 + 单次检索（在写入任何夹具之前，用的是原样的数据） ----------
  console.log('\n性能')
  t = Date.now()
  const first = await api(`/api/notes/search?q=${encodeURIComponent('设计')}`)
  const firstWall = Date.now() - t
  console.log(`  首次检索：${firstWall} ms（建索引 ${first.ms.index} ms，查询向量 ${first.ms.queryVector} ms，检索 ${first.ms.search} ms），共 ${first.total} 条，缺向量 ${first.pendingVectors} 条，用了向量：${first.usedVector}`)
  check(firstWall < 1500, '首次检索不等向量，1.5 秒内返回')
  const times = []
  for (const q of ['对比', '排版', '颜色', '为什么', '记忆']) {
    t = Date.now(); const r = await api(`/api/notes/search?q=${encodeURIComponent(q)}`); times.push(Date.now() - t)
    if (r.usedVector == null) throw new Error('接口没返回')
  }
  console.log(`  之后的单次检索：${times.join(' / ')} ms`)
  check(Math.max(...times) < 1200, '后台补向量期间单次检索也在约 1 秒内')
  const p0 = (await api(`/api/notes/search?q=x`)).pendingVectors
  await sleep(10000)
  const p1 = (await api(`/api/notes/search?q=x`)).pendingVectors
  console.log(`  后台补向量：10 秒内补了 ${p0 - p1} 条，还差 ${p1} 条`)

  // ---------- 真实数据上的样例 ----------
  if (opt('--samples')) {
    console.log('\n样例')
    for (const q of opt('--samples').split(',')) console.log(`\n—— search_notes「${q}」\n${await mcp('search_notes', { query: q, top_k: 3 })}`)
  }
  if (opt('--prompt')) {
    if (opt('--prompt-book')) await api(`/api/books/${opt('--prompt-book')}/progress`, { section: (await api(`/api/books/${opt('--prompt-book')}`)).progress?.section ?? 1 })
    t = Date.now()
    const c = await context(opt('--prompt'))
    console.log(`\n—— /api/context「${opt('--prompt')}」（${Date.now() - t} ms）\n${c}`)
  }

  // ---------- 夹具 ----------
  const ready = books.filter(b => b.status?.stage === 'ready' && (b.sectionCount ?? 0) >= 6)
  const last = b => (b.sectionBase ?? 0) + b.sectionCount - 1
  const B = ready.find(b => b.furthest == null || b.furthest < last(b) - 2)
  const A = ready.find(b => b !== B && b.furthest == null) ?? ready.find(b => b !== B)
  assert.ok(A && B, '需要至少两本解析好的书')
  console.log(`\n夹具：A《${A.title}》(${A.id})，B《${B.title}》(${B.id})`)
  const bBase = B.sectionBase ?? 0
  const bRead = B.furthest ?? bBase + 1
  await api(`/api/books/${B.id}/progress`, { section: bRead })
  const bLast = last(B)
  const ann = (book, body) => api(`/api/books/${book}/annotations`, body)
  const a1 = await ann(B.id, { section: bRead, quote: '这是一段测试用的原文', note: '我觉得琉璃效应就是看得见却摸不着的那层隔阂' })
  const spoil = await ann(B.id, { section: bLast, quote: '后面的原文', note: '剧透标记甲乙丙：琉璃效应' })
  await ann(B.id, { section: bRead, quote: '另一段原文', note: '这里的Glassy Effect和前面一样，还有雾岛法则、潮汐原理、回声定律' })
  await mcp('save_term', { book_id: B.id, term: '雾岛法则', definition: '测试用术语一' })
  await mcp('save_term', { book_id: B.id, term: '潮汐原理', definition: '测试用术语二' })
  await mcp('save_term', { book_id: B.id, term: '回声定律', definition: '测试用术语三' })
  await mcp('save_term', { book_id: A.id, term: '琉璃效应', definition: 'A 书里的定义', aliases: ['Glassy Effect'] })
  await mcp('save_term', { book_id: A.id, term: '孤岛术语', definition: '只在 A 书里有' })
  await mcp('save_term', { book_id: A.id, term: '开关测试词', definition: '测开关' })
  await ann(B.id, { section: bRead, quote: '再一段', note: '开关测试词在这里也出现了；收件箱测试词也是' })
  await mcp('save_term', { book_id: A.id, term: '收件箱测试词', definition: '测收件箱' })
  const aSec = A.furthest ?? (A.sectionBase ?? 0)
  await api(`/api/books/${A.id}/progress`, { section: aSec })

  // ---------- A. 检索 ----------
  console.log('\n检索')
  let r = await mcp('search_notes', { query: '琉璃效应' })
  check(r.includes(`ann:${B.id}:${a1.id}`) && r.includes(`《${B.title}》`), '检索命中别的书里的批注，带书名和 id')
  check(r.includes('· 批注（用户）·'), '结果标出来源和作者')
  check(r.includes(`term:${A.id}:`), '术语也能搜到')
  r = await mcp('search_notes', { query: '琉璃效应', exclude_book: B.id })
  check(!r.includes(`ann:${B.id}:`), 'exclude_book 生效')
  r = await mcp('search_notes', { query: '琉璃效应', book_id: B.id, sources: ['term'] })
  check(!r.includes(`ann:${B.id}:${a1.id}`), 'book_id + sources 过滤生效')
  r = await mcp('search_notes', { query: '琉璃效应', author: 'claude', sources: ['annotation'] })
  check(!r.includes(`ann:${B.id}:${a1.id}`), 'author 过滤生效（用户的批注不算 Claude 写的）')
  r = await mcp('search_notes', { expand: `ann:${B.id}:${a1.id}` })
  check(r.includes('看得见却摸不着的那层隔阂') && r.includes('这是一段测试用的原文'), 'expand 返回完整内容')
  r = await mcp('search_notes', { query: '设计 为什么 怎么 这个', top_k: 30 })
  check(r.length < 3600, `总字符预算约 3000（这次 ${r.length} 字）`)

  console.log('\n防剧透')
  r = await mcp('search_notes', { query: '剧透标记甲乙丙' })
  check(!r.includes(spoil.id), `读到第 ${bRead} 处时，第 ${bLast} 处的批注搜不到`)
  check((await mcp('search_notes', { expand: `ann:${B.id}:${spoil.id}` })).includes('找不到'), 'expand 也不给没读到的')
  check(!(await api(`/api/notes/search?q=${encodeURIComponent('剧透标记甲乙丙')}`)).results.some(x => x.id.endsWith(spoil.id)), '复习页接口同样防剧透')
  await api(`/api/books/${B.id}/spoiler`, { on: true }, 'PUT')
  r = await mcp('search_notes', { query: '剧透标记甲乙丙' })
  check(r.includes(spoil.id), '这本书设了「我不怕剧透」后能搜到')
  await api(`/api/books/${B.id}/spoiler`, { on: false }, 'PUT')

  console.log('\n增量')
  r = await mcp('search_notes', { query: '增量测试词巽坎' })
  check(!r.includes('增量测试词巽坎'), '加批注前搜不到')
  const inc = await ann(B.id, { section: bRead, quote: '增量原文', note: '增量测试词巽坎：刚加的' })
  r = await mcp('search_notes', { query: '增量测试词巽坎' })
  check(r.includes(inc.id), '加了一条批注后马上能搜到')
  await api(`/api/books/${B.id}/annotations/${inc.id}`, null, 'DELETE')
  r = await mcp('search_notes', { query: '增量测试词巽坎' })
  check(!r.includes(inc.id), '删掉后搜不到')

  // ---------- B. 跨书联想 ----------
  console.log('\n跨书联想（终端发言 /api/context）')
  let c = crossOf(await context('琉璃效应到底是什么意思？'))
  console.log(`    ${c.join('\n    ')}`)
  check(c.length === 1 && c[0].startsWith('[跨书联想] 「琉璃效应」——') && c[0].includes(`《${B.title}》`) && c[0].includes('你批注过：「') && c[0].includes(`〔ann:${B.id}:`), '命中别的书里的批注，格式对')
  check(!c[0].includes('剧透标记'), '证据也防剧透')
  c = crossOf(await context('再问一次琉璃效应'))
  check(c.length === 0, '同一词 → 同一本书，冷却期内不重复')
  c = crossOf(await context('孤岛术语是什么'))
  check(c.length === 0, '只在当前书里出现的词不算跨书')
  c = crossOf(await context('glassy effects are everywhere'))
  check(c.length === 0, '拉丁词按词边界（effects 不算 Effect）')
  c = crossOf(await context('What is the GLASSY EFFECT here?'))
  check(c.length === 1 && c[0].includes('「Glassy Effect」'), '拉丁词不分大小写')
  c = crossOf(await context('雾岛法则、潮汐原理、回声定律放在一起看'))
  console.log(`    ${c.join('\n    ')}`)
  check(c.length === 2, '每条消息最多 2 行')
  check(c.join('\n').length <= 320, `约 300 字以内（这次 ${c.join('\n').length} 字）`)
  await api('/api/settings', { memory: { crossLinks: false } })
  c = crossOf(await context('开关测试词怎么样'))
  check(c.length === 0, '设置关掉后不附')
  await api('/api/settings', { memory: { crossLinks: true } })
  c = crossOf(await context('开关测试词怎么样'))
  check(c.length === 1, '打开后又能附上')

  console.log('\n跨书联想（阅读器消息 /api/inbox/pending）')
  await api(`/api/books/${A.id}/ask`, { section: aSec, text: '收件箱测试词怎么理解' })
  const pend = async () => (await api('/api/inbox/pending')).filter(i => i.meta.book_id === A.id && i.content.includes('收件箱测试词怎么理解'))
  const p1s = await pend(), p2s = await pend()
  check(p1s.length === 1 && crossOf(p1s[0].content).length === 1, '阅读器消息附上联想')
  check(p2s[0].content === p1s[0].content, '同一条消息再取一次结果不变（冷却不会把它吃掉）')
  await api('/api/inbox/ack', { ids: (await api('/api/inbox/pending')).map(i => i.id) })

  console.log('\n跨书联想（进入新章节的陪读任务）')
  let entryOk = false
  for (const C of [A, ...ready.filter(b => b !== A && b !== B)].slice(0, 8)) {
    const chapters = [...(await mcp('list_chapters', { book_id: C.id })).matchAll(/→ 第(\d+)[页节]/g)].map(m => Number(m[1]))
    const starts = [...new Set(chapters)].sort((x, y) => x - y)
    for (let k = 1; k + 1 < starts.length && k < 6 && !entryOk; k++) {
      const [s1, s2] = [starts[k], starts[k + 1]]
      const body = await mcp('read_book_section', { book_id: C.id, from: s2, include_unread: true, user_consent: '测试' })
      const word = (body.split('\n').slice(1).filter(l => l.length >= 20 && !l.startsWith('（')).join('').match(/\p{Script=Han}{4,}/u)?.[0] ?? '').slice(0, 4)
      if (!word) continue
      await mcp('save_term', { book_id: B.id, term: word, definition: `测试：${word}` })
      await ann(B.id, { section: bRead, quote: '章节测试原文', note: `章节测试：${word}` })
      await api('/api/settings', { proactive: { timing: 'entry', chapterAnnotations: true, dailyEventMax: 300 }, fiction: { allowEntry: true } })
      if (!channel) {
        channel = new AbortController()
        fetch(`${base}/api/events?client=channel`, { signal: channel.signal }).then(res => res.body.getReader().read()).catch(() => {})
        await sleep(300)
      }
      await api(`/api/books/${C.id}/progress`, { section: s1 })
      await api(`/api/books/${C.id}/progress`, { section: s2 })
      const ev = (await api('/api/inbox/pending')).find(i => i.meta.event === 'chapter_entry' && i.meta.book_id === C.id && Number(i.meta.section) === s2)
      if (!ev) continue
      const lines = crossOf(ev.content)
      console.log(`    《${C.title}》第 ${s2} 处，词「${word}」→\n    ${lines.join('\n    ')}`)
      check(lines.length >= 1 && lines.length <= 2 && ev.content.includes(`「${word}」`), '进入新章节的任务扫这一章正文，附上联想')
      entryOk = true
    }
    if (entryOk) break
  }
  if (!entryOk) console.log('  （这本书的目录没法测新章节任务，跳过）')

  console.log(`\n全部通过：${ok} 项`)
} catch (e) {
  console.error('\n失败：', e)
  console.error('服务日志：\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  channel?.abort()
  server.kill()
}
