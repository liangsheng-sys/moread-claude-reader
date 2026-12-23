// 1.5 记忆（核心 / 版本 / 软删除）自检：复制真实 data 的副本，起测试服务（端口 18872），走真的 REST / MCP / hook。
//   node scripts/test-memory.mjs [临时目录]
// 不碰真实 data/（只读复制）；绝不用 8848。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18872)
if (port === 8848) throw new Error('别用 8848')
const work = path.resolve(process.argv[2] || 'E:/Temp/claude/31137665e72483f6/c3e59d4d-a230-408f-b068-e167210ade18/scratchpad/w2')
const dataDir = path.join(work, 'data')
const realData = process.env.MOREAD_REAL_DATA || path.resolve(root, '..', '..', 'data')   // worktree 在 .wt/<名> 下，真实 data 在主目录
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
fs.rmSync(path.join(dataDir, 'memories.pre-1.5.json'), { force: true })
const memFile = path.join(dataDir, 'memories.json'), bakFile = path.join(dataDir, 'memories.pre-1.5.json')
const orig = JSON.parse(fs.readFileSync(memFile, 'utf8'))
const origRaw = fs.readFileSync(memFile, 'utf8')
assert.ok(orig.length > 0, '真实数据里应该有记忆')
assert.ok(orig.every(m => !('core' in m) && !('history' in m)), '副本里的旧记忆应是旧格式')

const env = { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_PORT: String(port) }
const srv = spawn(process.execPath, [path.join(root, 'server/index.js')], { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d)
const base = `http://127.0.0.1:${port}`
let n = 0
const ok = m => console.log(`  ok ${++n} ${m}`)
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
const hook = event => spawnSync(process.execPath, [path.join(root, 'hooks/companion-report.mjs')], { input: JSON.stringify({ hook_event_name: event }), env: { ...env, MOREAD_COMPANION: '1' }, encoding: 'utf8', timeout: 8000 })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const diskMem = async () => { await sleep(600); return JSON.parse(fs.readFileSync(memFile, 'utf8')) }   // store 延迟 300ms 落盘

let failed = false
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/api/memories')).ok) break } catch {} await sleep(300) }

  // 1 旧格式照常读
  let r = await api('GET', '/api/memories')
  assert.equal(r.body.memories.length, orig.length)
  assert.equal(r.body.deleted.length, 0)
  assert.ok(r.body.memories.every(m => !m.vector))
  ok('旧格式记忆照常读：' + orig.length + ' 条')
  assert.ok(!fs.existsSync(bakFile), '只读不该生成备份')
  ok('只读时不生成备份')
  const old = orig[0]
  const rec = await tool('recall_memory', { query: old.content.slice(0, 20) })
  assert.ok(rec.text.includes(`[${old.id}`), 'recall 输出带 id')
  ok('recall_memory 带 id')

  // 2 第一次写 -> 备份一次
  let s = await tool('save_memory', { kind: 'insight', content: '测试记忆甲：用户喜欢用类比理解递归', global: true, triggers: ['递归', '类比'] })
  const idA = s.text.match(/id: (\w+)/)[1]
  await sleep(700)
  assert.ok(fs.existsSync(bakFile))
  assert.equal(fs.readFileSync(bakFile, 'utf8'), origRaw, '备份应是旧文件原样')
  const bakMtime = fs.statSync(bakFile).mtimeMs
  await tool('save_memory', { kind: 'habit', content: '测试记忆乙', global: true })
  await sleep(700)
  assert.equal(fs.statSync(bakFile).mtimeMs, bakMtime)
  assert.equal(fs.readFileSync(bakFile, 'utf8'), origRaw)
  ok('备份只生成一次、内容是旧文件原样')
  let m = (await diskMem()).find(x => x.id === idA)
  assert.deepEqual(m.triggers, ['递归', '类比'])
  assert.ok(!('core' in m))
  ok('save_memory 带 triggers')

  // 3 update 留版本，最多 20
  let u = await tool('update_memory', { id: idA, content: '测试记忆甲：改1' })
  assert.ok(!u.isError, u.text)
  m = (await diskMem()).find(x => x.id === idA)
  assert.equal(m.history.length, 1)
  assert.equal(m.history[0].content, '测试记忆甲：用户喜欢用类比理解递归')
  assert.equal(m.history[0].by, 'claude')
  assert.ok(m.updatedAt)
  ok('update 留旧版（by=claude）')
  for (let i = 2; i <= 25; i++) await tool('update_memory', { id: idA, content: `测试记忆甲：改${i}` })
  m = (await diskMem()).find(x => x.id === idA)
  assert.equal(m.history.length, 20)
  assert.equal(m.history.at(-1).content, '测试记忆甲：改24')
  assert.equal(m.history[0].content, '测试记忆甲：改5')
  ok('历史最多 20 版（保留最近的）')
  u = await tool('update_memory', { id: idA, content: '测试记忆甲：改25' })
  assert.ok(!u.isError)
  assert.equal((await diskMem()).find(x => x.id === idA).history.length, 20, '内容没变不留版本')
  ok('内容没变不留版本')

  // 4 用户编辑 + 恢复
  r = await api('PATCH', `/api/memories/${idA}`, { content: '测试记忆甲：用户改的', triggers: '递归、栈' })
  assert.equal(r.status, 200)
  m = (await diskMem()).find(x => x.id === idA)
  assert.equal(m.history.at(-1).by, 'user')
  assert.equal(m.history.at(-1).content, '测试记忆甲：改25')
  assert.deepEqual(m.triggers, ['递归', '栈'])
  ok('用户编辑留旧版（by=user）')
  const lenBefore = m.history.length
  r = await api('POST', `/api/memories/${idA}/restore-version`, { index: m.history.length - 1 })
  assert.equal(r.status, 200)
  m = (await diskMem()).find(x => x.id === idA)
  assert.equal(m.content, '测试记忆甲：改25')
  assert.equal(m.history.at(-1).content, '测试记忆甲：用户改的')
  assert.equal(m.history.at(-1).by, 'user')
  assert.equal(m.history.length, Math.min(20, lenBefore + 1))
  ok('恢复某一版，恢复本身也留一版')
  r = await api('POST', `/api/memories/${idA}/restore-version`, { index: 99 })
  assert.equal(r.status, 400)
  ok('不存在的版本被拒')

  // 5 核心上限
  const ids = []
  for (let i = 0; i < 8; i++) {
    const x = await tool('save_memory', { kind: 'habit', content: `核心测试${i}：这是第 ${i} 条核心记忆`, global: true, core: true })
    if (i < 8 - 0 && x.isError) { ids.push(null); break }
    ids.push(x.text.match(/id: (\w+)/)[1])
  }
  const nCore = (await api('GET', '/api/memories')).body.memories.filter(x => x.core).length
  assert.equal(nCore, 8)
  const over = await tool('save_memory', { kind: 'habit', content: '第九条核心', global: true, core: true })
  assert.ok(over.isError && over.text.includes('设置'), over.text)
  const over2 = await tool('update_memory', { id: idA, core: true })
  assert.ok(over2.isError)
  r = await api('PATCH', `/api/memories/${idA}`, { core: true })
  assert.equal(r.status, 400)
  ok('核心上限 8：save / update / 设置页接口都拒绝，并提示请用户取消一条')
  r = await api('PATCH', `/api/memories/${ids[0]}`, { core: false })
  assert.equal(r.status, 200)
  r = await api('PATCH', `/api/memories/${idA}`, { core: true })
  assert.equal(r.status, 200)
  ok('取消一条后可以再设')

  // 6 get_recent_context / hook（服务开）
  const books = (await api('GET', '/api/books')).body
  const book = (Array.isArray(books) ? books : books.books)?.[0]
  assert.ok(book, '数据里应该有书')
  const ctx = await tool('get_recent_context', { book_id: book.id })
  const cj = JSON.parse(ctx.text)
  assert.ok(Array.isArray(cj.core_memories) && cj.core_memories.length <= 8 && cj.core_memories.length >= 8)
  assert.ok(cj.core_memories.reduce((a, c) => a + c.content.length, 0) <= 1200)
  ok('get_recent_context 带 core_memories（≤8 条 / 1200 字）')
  const h = hook('SessionStart')
  assert.equal(h.status, 0)
  assert.match(h.stdout, /^\[墨知伴读\] 核心记忆：/)
  assert.ok(h.stdout.includes('核心测试1'))
  ok('SessionStart hook（服务开）输出核心记忆')
  const h2 = spawnSync(process.execPath, [path.join(root, 'hooks/companion-report.mjs')], { input: JSON.stringify({ hook_event_name: 'SessionStart' }), env: { ...env, MOREAD_COMPANION: '' }, encoding: 'utf8' })
  assert.equal(h2.stdout, '')
  ok('不是伴读会话时 hook 不输出')

  // 7 软删除：recall / 统计 / get_recent_context 都看不到
  const idKill = ids[1]
  const f = await tool('forget_memory', { id: idKill, reason: '测试：记错了' })
  assert.ok(!f.isError, f.text)
  const stats0 = (await api('GET', '/api/stats')).body
  r = await api('GET', '/api/memories')
  assert.ok(!r.body.memories.some(x => x.id === idKill))
  assert.equal(r.body.deleted.length, 1)
  assert.equal(r.body.deleted[0].deleteReason, '测试：记错了')
  assert.equal(r.body.deleted[0].deletedBy, 'claude')
  const rec2 = await tool('recall_memory', { query: '核心测试1：这是第 1 条核心记忆', top_k: 20 })
  assert.ok(!rec2.text.includes(idKill))
  const cj2 = JSON.parse((await tool('get_recent_context', { book_id: book.id })).text)
  assert.ok(!JSON.stringify(cj2.core_memories).includes('核心测试1：'))
  assert.ok(!(await api('GET', `/api/books/${book.id}/knowledge`)).body.memories.some(x => x.id === idKill))
  const allMem = JSON.stringify((await api('GET', '/api/stats')).body)
  assert.ok(!allMem.includes('核心测试1：'), '统计里不该出现已删除的记忆')
  assert.ok((await tool('forget_memory', { id: idKill, reason: 'x' })).isError, '重复删除应拒绝')
  assert.ok((await tool('update_memory', { id: idKill, content: 'x' })).isError, '已删除的不能改')
  ok('软删除后 recall / 阅读器知识 / get_recent_context / 统计都看不到；重复删、改已删的被拒')
  assert.ok(typeof stats0 === 'object')

  // 8 恢复删除
  r = await api('POST', `/api/memories/${idKill}/restore`)
  assert.ok(r.body.ok)
  r = await api('GET', '/api/memories')
  const back = r.body.memories.find(x => x.id === idKill)
  assert.ok(back && !back.deletedAt && !back.core, '恢复后回到列表，不自动回到核心')
  assert.equal(r.body.deleted.length, 0)
  ok('恢复删除')

  // 9 彻底删除：只能删「最近删除」里的
  r = await api('DELETE', `/api/memories/${idKill}/purge`)
  assert.equal(r.body.ok, false)
  await api('DELETE', `/api/memories/${idKill}`)
  r = await api('DELETE', `/api/memories/${idKill}/purge`)
  assert.equal(r.body.ok, true)
  assert.ok(!(await diskMem()).some(x => x.id === idKill))
  ok('彻底删除只对已删除的有效，文件里真去掉')

  // 10 hook：服务关
  srv.kill()
  await sleep(1200)
  const t0 = Date.now()
  const h3 = hook('SessionStart')
  assert.equal(h3.status, 0)
  assert.equal(h3.stdout, '')
  assert.ok(Date.now() - t0 < 4000)
  ok(`SessionStart hook（服务关）无输出、不阻塞（${Date.now() - t0}ms）`)

  // 旧记忆原样还在
  const fin = await diskMem()
  for (const o of orig) assert.ok(fin.find(x => x.id === o.id)?.content === o.content, '旧记忆不能丢')
  ok('真实数据副本里的旧记忆都在、内容未变')
  console.log(`\n全部通过（${n} 项）`)
} catch (e) {
  failed = true
  console.error('\n失败：', e)
  console.error('--- 服务日志尾部 ---\n' + log.slice(-1500))
} finally {
  srv.kill()
}
process.exit(failed ? 1 : 0)
