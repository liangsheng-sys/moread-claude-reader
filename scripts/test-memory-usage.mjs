// 1.6 自检：记忆使用记录（memory-usage.json）+ 学习摘要历史版本。复制真实 data 的副本，起测试服务（端口 18873）。
//   node scripts/test-memory-usage.mjs [临时目录]
// 不碰真实 data/（只读复制）；绝不用 8848；不调真 claude。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18873)
if (port === 8848) throw new Error('别用 8848')
const work = path.resolve(process.argv[2] || 'E:/Temp/claude/31137665e72483f6/c3e59d4d-a230-408f-b068-e167210ade18/scratchpad/w3')
const dataDir = path.join(work, 'data')
const realData = process.env.MOREAD_REAL_DATA || path.resolve(root, '..', '..', 'data')
fs.rmSync(dataDir, { recursive: true, force: true })
fs.mkdirSync(work, { recursive: true })
// 不用 fs.cpSync：Node 24 在这份数据上会直接闪退，手写递归复制（只读真实数据）
const copyDir = (a, b) => {
  fs.mkdirSync(b, { recursive: true })
  for (const e of fs.readdirSync(a, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(a, e.name), path.join(b, e.name))
    else if (e.isFile() && !/\.(lock|tmp)$/.test(e.name)) fs.copyFileSync(path.join(a, e.name), path.join(b, e.name))
  }
}
copyDir(realData, dataDir)
fs.rmSync(path.join(dataDir, 'memory-usage.json'), { force: true })
const memFile = path.join(dataDir, 'memories.json'), useFile = path.join(dataDir, 'memory-usage.json')

const env = { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_PORT: String(port) }
const base = `http://127.0.0.1:${port}`
let srv, log = '', n = 0
const ok = m => console.log(`  ok ${++n} ${m}`)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const start = async () => {
  srv = spawn(process.execPath, [path.join(root, 'server/index.js')], { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d)
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/api/memories')).ok) return } catch {} await sleep(300) }
  throw new Error('服务没起来')
}
// 走 /api/shutdown：和用户关服务同一条路（flushAll + exit），等进程真的退出
const stop = async () => {
  const done = new Promise(r => srv.once('exit', r))
  await fetch(base + '/api/shutdown', { method: 'POST' }).catch(() => {})
  await Promise.race([done, sleep(5000)])
}
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) }
}
let rpcId = 1
const tool = async (name, args = {}) => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } }) })
  const j = await r.json()
  if (j.error) throw new Error(JSON.stringify(j.error))
  return { isError: !!j.result.isError, text: j.result.content.map(c => c.text ?? '').join('\n') }
}
const usageOf = async id => (await api('GET', '/api/memories')).body.memories.find(m => m.id === id)?.usage ?? null
const diskUse = () => JSON.parse(fs.readFileSync(useFile, 'utf8'))

let failed = false
try {
  await start()
  const memRaw0 = fs.readFileSync(memFile, 'utf8')

  // A 记录
  let r = await api('GET', '/api/memories')
  assert.ok(r.body.memories.every(m => m.usage === null))
  ok('全新数据：每条记忆 usage 都是空的（旧记忆照常读）')
  const since0 = r.body.usageSince
  assert.ok(since0 && Date.parse(since0) > Math.max(...JSON.parse(memRaw0).map(m => Date.parse(m.createdAt))), 'since 晚于所有旧记忆的创建时间')
  ok('带 usageSince（开始记录的时间）：升级前创建的旧记忆都早于它，界面据此 60 天内不标「很久没用」')
  const mk = async (content, extra = {}) => (await tool('save_memory', { kind: 'insight', content, global: true, ...extra })).text.match(/id: (\w+)/)[1]
  const idA = await mk('使用记录测试甲：用户总把量子纠缠测试词和叠加态搞混', { triggers: ['量子纠缠测试词', '从不出现的词'] })
  assert.equal(await usageOf(idA), null)
  ok('新存的记忆没有使用记录（存记忆不算用到）')

  const hist0 = JSON.stringify((await api('GET', '/api/memories')).body.memories.find(m => m.id === idA).history ?? null)

  // recall
  await tool('recall_memory', { query: '量子纠缠测试词 叠加态', top_k: 1 })
  let u = await usageOf(idA)
  assert.equal(u.by.recall.n, 1); assert.equal(u.n, 1); assert.ok(u.last)
  ok('recall_memory 返回的记忆记 recall')
  // search_notes（MCP）和 /api/notes/search（复习页 / 测试页）
  await tool('search_notes', { query: '量子纠缠测试词', sources: ['memory'] })
  u = await usageOf(idA)
  assert.equal(u.by.search.n, 1)
  r = await api('GET', '/api/notes/search?q=' + encodeURIComponent('量子纠缠测试词') + '&sources=memory')
  assert.equal(r.status, 200)
  u = await usageOf(idA)
  assert.equal(u.by.search.n, 2)
  assert.equal(u.n, 3)
  ok('search_notes 与 /api/notes/search 里的记忆条目记 search')
  // 跨书联想：触发词命中 + 记忆当证据
  r = await api('POST', '/api/context', { prompt: '我又把量子纠缠测试词搞混了', promptChars: 0 })
  assert.equal(r.status, 200)
  u = await usageOf(idA)
  assert.equal(u.trig['量子纠缠测试词'].n, 1)
  assert.ok(!u.trig['从不出现的词'])
  assert.equal(u.by.link?.n, 1)
  assert.equal(u.n, 4)
  ok('触发词命中记 trig；记忆当联想证据记 link；没命中的触发词没有记录')

  // boot 不算用到（核心记忆在这之后才存，免得被前面的 recall / search 碰到）
  const idC = await mk('使用记录测试丙：核心记忆示例', { core: true })
  await api('GET', '/api/memories/core')
  const book = ((await api('GET', '/api/books')).body.books)[0]
  assert.ok(book)
  await tool('get_recent_context', { book_id: book.id })
  u = await usageOf(idC)
  assert.ok(u.by.boot.n >= 2)
  assert.ok(!u.n && !u.last, 'boot 不计入 n / last')
  ok('核心记忆载入记 boot，但不算「用到」（n / last 没有）')

  // 节流：第一次写盘很快，之后 30 秒内不再写
  await sleep(1200)
  assert.ok(fs.existsSync(useFile), '第一次记录后应已写盘')
  const early = JSON.stringify(diskUse().memories)   // 开始记录（since）那次已经写过盘，30 秒的窗口从那时算起
  await tool('recall_memory', { query: '量子纠缠测试词 叠加态', top_k: 1 })
  await tool('recall_memory', { query: '量子纠缠测试词 叠加态', top_k: 1 })
  await sleep(1500)
  assert.equal(JSON.stringify(diskUse().memories), early, '30 秒内不会再写盘')
  assert.equal((await usageOf(idA)).n, 6)
  ok('写盘节流：30 秒内内存里在涨、磁盘不动')
  // memories.json 没被碰
  const mem1 = JSON.parse(fs.readFileSync(memFile, 'utf8'))
  assert.ok(mem1.every(m => !('usage' in m)))
  assert.equal(JSON.stringify(mem1.find(m => m.id === idA).history ?? null), hist0)
  ok('使用记录不写进 memories.json，也没产生记忆版本')

  // 彻底删除清记录
  const idB = await mk('使用记录测试乙：别的内容丁卯寅辰')
  await api('DELETE', `/api/memories/${idB}`)
  await tool('recall_memory', { query: '丁卯寅辰', top_k: 20 })   // 已删除的不该被 recall 到，也就不记
  assert.equal(await usageOf(idB), null)
  await api('DELETE', `/api/memories/${idA}`)
  await api('DELETE', `/api/memories/${idA}/purge`)
  assert.ok(!(JSON.stringify((await api('GET', '/api/memories')).body).includes(idA)))
  ok('彻底删除前（软删除）不动记录，已删除的记忆不会被记用到')

  // 摘要历史
  const sum = async c => (await tool('save_book_summary', { book_id: book.id, content: c })).isError
  const h0 = (await api('GET', `/api/books/${book.id}/summary/history`)).body.versions.length
  assert.equal(await sum('摘要版本一：【进度】第一版'), false)
  assert.equal(await sum('摘要版本二：【进度】第二版，内容更多一些'), false)
  assert.equal(await sum('摘要版本三：【进度】第三版，内容再多一些一些'), false)
  let hv = (await api('GET', `/api/books/${book.id}/summary/history`)).body.versions
  assert.equal(hv.length, h0 + 2, '历史版本数')
  assert.equal(hv[0].content, '摘要版本二：【进度】第二版，内容更多一些', '新的在前')
  assert.equal((await api('GET', `/api/books/${book.id}/knowledge`)).body.summaryHistoryCount, hv.length)
  ok(`列出历史版本（新的在前，共 ${hv.length} 版）；knowledge 带历史条数`)
  const target = hv.find(v => v.content.startsWith('摘要版本一'))
  r = await api('POST', `/api/books/${book.id}/summary/restore`, { index: target.i })
  assert.equal(r.status, 200)
  assert.equal(r.body.summary.content, target.content)
  assert.equal(r.body.summary.by, 'user')
  const cur = (await api('GET', `/api/books/${book.id}/knowledge`)).body.summary
  assert.equal(cur.content, target.content)
  const hv2 = (await api('GET', `/api/books/${book.id}/summary/history`)).body.versions
  assert.equal(hv2.length, hv.length + 1, '版本数不丢，恢复后多一版')
  assert.equal(hv2[0].content, '摘要版本三：【进度】第三版，内容再多一些一些', '恢复前的当前版进了历史')
  assert.ok(hv.every(v => hv2.some(x => x.content === v.content && x.updatedAt === v.updatedAt)), '原有版本一个不少')
  ok('恢复 = 存为新版（by=user），原当前版进历史，原有版本都在')
  r = await api('POST', `/api/books/${book.id}/summary/restore`, { index: 9999 })
  assert.equal(r.status, 400)
  r = await api('GET', `/api/books/nope/summary/history`)
  assert.equal(r.status, 404)
  ok('不存在的版本 / 书被拒')

  // 退出 flush
  await stop()
  assert.ok(diskUse().memories[idC], '退出后核心记忆的 boot 记录在盘上')
  assert.ok(!diskUse().memories[idA], '彻底删除的记忆，使用记录也清掉了')
  assert.ok(!diskUse().memories[idB] )
  ok('退出时 flush：盘上的记录追上了内存（含 boot），彻底删除的记录已清')
  const sh = JSON.parse(fs.readFileSync(path.join(dataDir, 'books', book.id, 'summary-history.json'), 'utf8'))
  assert.equal(sh.length, hv2.length)
  ok('摘要历史落盘')

  // 重启后还在
  await start()
  u = await usageOf(idC)
  assert.ok(u.by.boot.n >= 2)
  assert.equal((await api('GET', '/api/memories')).body.usageSince, since0)
  ok('重启后使用记录还在，开始记录的时间不变')
  // 只读旧记忆没丢
  const orig = JSON.parse(memRaw0)
  const fin = JSON.parse(fs.readFileSync(memFile, 'utf8'))
  for (const o of orig) assert.equal(fin.find(x => x.id === o.id)?.content, o.content)
  ok('真实数据副本里的旧记忆都在')
  console.log(`\n全部通过（${n} 项）`)
} catch (e) {
  failed = true
  console.error('\n失败：', e)
  console.error('--- 服务日志尾部 ---\n' + log.slice(-1500))
} finally {
  srv?.kill()
}
process.exit(failed ? 1 : 0)
