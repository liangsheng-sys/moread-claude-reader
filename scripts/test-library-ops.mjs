// 书库加书 / 批量操作自检（server/library-ops.js、library.js 的 id 分配、safe-unzip.js）。
// 在演示数据的临时副本上起测试服务，走真的 HTTP 接口，不碰 data/ 和真实书库；删除只测被拒绝的路径，不往回收站里放东西。
//   node scripts/test-library-ops.mjs        端口默认 18864（MOREAD_TEST_PORT 可改），绝不用 8848
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { safeUnzip } from '../server/safe-unzip.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18864)
if (port === 8848) throw new Error('别用 8848')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-libops-'))
const demo = path.join(work, 'demo')
execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), demo, '--lang', 'zh'], { stdio: 'ignore' })
const dataDir = path.join(demo, 'data'), libDir = path.join(demo, 'library')
const LIMIT = 1_500_000
if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_MAX_UPLOAD_BYTES: String(LIMIT), MOREAD_TEST_ADD_GRACE: '0' },
})
let log = ''
server.stdout.on('data', d => { log += d })
server.stderr.on('data', d => { log += d })
const base = `http://127.0.0.1:${port}`
const books = async () => (await (await fetch(base + '/api/books')).json()).books
const batch = async body => (await fetch(base + '/api/library/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
const upload = async (name, content, category = '') => {
  const r = await fetch(`${base}/api/library/upload?name=${encodeURIComponent(name)}&category=${encodeURIComponent(category)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: content })
  const out = { ...(await r.json()), status: r.status }
  // 1.8 起加完书才统一解析：等这一轮解析完再往下（没解析完的书不让挪）
  for (let i = 0; i < 150 && (await books()).some(b => ['queued', 'extracting'].includes(b.status.stage)); i++) await new Promise(r => setTimeout(r, 100))
  return out
}
const rescan = () => fetch(base + '/api/rescan', { method: 'POST' })
const byRel = async name => (await books()).filter(b => b.path.endsWith(name))
let ok = 0
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }

try {
  for (let i = 0; ; i++) {
    try { const r = await fetch(`${base}/api/books`); if (r.ok && (await r.json()).books.every(b => b.status.stage === 'ready' || b.status.stage === 'embedding')) break } catch {}
    if (i > 100) throw new Error('测试服务没起来：\n' + log)
    await new Promise(r => setTimeout(r, 200))
  }

  console.log('#6 新书不能和旧书共用 id')
  await check('根目录 A.txt 移进分类后，原处上传不同大小的 A.txt：两本书、两个 id、记录不串', async () => {
    assert.equal((await upload('A.txt', '第一版内容，比较短。')).status, 200)
    const a = (await byRel(path.join('library', 'A.txt')).catch(() => null)) ?? []
    const idA = (await books()).find(b => b.path === path.join(libDir, 'A.txt')).id
    await batch({ ids: [idA], action: 'tags', add: ['甲'] })
    await batch({ ids: [idA], action: 'status', status: 'finished' })
    const m = await batch({ ids: [idA], action: 'move', category: '哲学' })
    assert.equal(m.done, 1, JSON.stringify(m))
    assert.equal((await upload('A.txt', '第二版内容，明显更长一些，所以大小不一样。')).status, 200)
    const all = await books()
    const oldA = all.find(b => b.id === idA), newA = all.find(b => b.path === path.join(libDir, 'A.txt'))
    assert.ok(oldA && newA, '两本都应该在')
    assert.notEqual(newA.id, idA)
    assert.equal(oldA.category, '哲学')
    assert.deepEqual(oldA.tags, ['甲'])
    assert.equal(oldA.readStatus, 'finished')
    assert.deepEqual(newA.tags, [])
    assert.notEqual(newA.readStatus, 'finished')
    // 再扫一遍还是两本
    await rescan()
    assert.equal((await books()).filter(b => b.id === idA || b.id === newA.id).length, 2)
  })
  await check('书被删掉后，同路径出现大小不同的文件：当新书（新 id），不沿用旧记录', async () => {
    const file = path.join(libDir, 'A.txt')
    const before = (await books()).find(b => b.path === file)
    await batch({ ids: [before.id], action: 'tags', add: ['乙'] })
    fs.rmSync(file)
    await rescan()
    assert.ok(!(await books()).some(b => b.id === before.id))
    fs.writeFileSync(file, '完全不同的另一本书，内容长度也不同。。。。。')
    await rescan()
    const after = (await books()).find(b => b.path === file)
    assert.ok(after)
    assert.notEqual(after.id, before.id)
    assert.deepEqual(after.tags, [])
    // 同大小放回去（比如从回收站还原）则沿用：用另一个文件验证
    const keep = (await books()).find(b => b.path === path.join(libDir, '哲学', 'A.txt'))
    assert.ok(keep)
    const content = fs.readFileSync(keep.path)
    fs.rmSync(keep.path); await rescan()
    fs.writeFileSync(keep.path, content); await rescan()
    const back = (await books()).find(b => b.path === keep.path)
    assert.equal(back.id, keep.id)
    assert.deepEqual(back.tags, ['甲'])
  })

  console.log('\n#10 大小上限')
  await check('Content-Length 超限直接 413，目录里没留临时文件', async () => {
    const r = await upload('huge.pdf', Buffer.alloc(LIMIT + 1000, 1))
    assert.equal(r.status, 413)
    assert.deepEqual(fs.readdirSync(libDir).filter(n => /huge|\.part$/.test(n)), [])
  })
  await check('分块上传（没有 Content-Length）超限：中止、删临时文件', async () => {
    const status = await new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/library/upload?name=chunky.pdf&category=', headers: { 'Content-Type': 'application/octet-stream', 'Transfer-Encoding': 'chunked' } }, res => { res.resume(); resolve(res.statusCode) })
      req.on('error', () => resolve('aborted'))
      const chunk = Buffer.alloc(300_000, 2)
      let n = 0
      const pump = () => { while (n++ < 12) { if (!req.write(chunk)) return req.once('drain', pump) } req.end() }
      pump()
    })
    assert.ok(status === 413 || status === 'aborted', String(status))
    await new Promise(r => setTimeout(r, 300))
    assert.deepEqual(fs.readdirSync(libDir).filter(n => /chunky|\.part$/.test(n)), [])
    assert.ok(!(await books()).some(b => b.path.endsWith('chunky.pdf')))
  })
  await check('限额内的文件正常收下', async () => assert.equal((await upload('small.txt', '小文件，没问题。')).status, 200))
  await check('解压总量 / 条目数超限的压缩包被拒绝', async () => {
    const zip = zipSync({ 'a.txt': new Uint8Array(3 * 1024 * 1024) })
    assert.throws(() => safeUnzip(zip, null, { maxBytes: 1024 * 1024 }), /太大/)
    assert.equal(Object.keys(safeUnzip(zip, null, { maxBytes: 8 * 1024 * 1024 })).length, 1)
    // filter 掉的条目不计入
    assert.equal(Object.keys(safeUnzip(zip, f => f.name === 'nope', { maxBytes: 10 })).length, 0)
  })

  console.log('\n#13 联接指到库外')
  for (const action of ['trash', 'move']) await check(`扫描后源目录被换成指向库外的联接：${action === 'trash' ? '删除' : '移动'}被拒，库外文件原样`, async () => {
    const dir = path.join(libDir, 'cat13' + action)
    fs.mkdirSync(dir)
    const file = path.join(dir, 'J.txt')
    fs.writeFileSync(file, '联接测试用的书，内容不重要。' + action)
    await rescan()
    const j = (await books()).find(b => b.path === file)
    assert.ok(j)
    const stash = path.join(work, 'stash-' + action), outside = path.join(work, 'outside-' + action)
    fs.renameSync(dir, stash)
    fs.mkdirSync(outside)
    const outFile = path.join(outside, 'J.txt')
    fs.copyFileSync(path.join(stash, 'J.txt'), outFile)
    const st = fs.statSync(path.join(stash, 'J.txt'))
    fs.utimesSync(outFile, st.atime, st.mtime)   // 大小、mtime 都和扫描时一样：只有 realpath 复核能拦住
    fs.symlinkSync(outside, dir, 'junction')
    try {
      const r = await batch(action === 'trash' ? { ids: [j.id], action } : { ids: [j.id], action, category: '哲学' })
      assert.equal(r.done, 0, JSON.stringify(r))
      assert.equal(r.failed.length, 1, JSON.stringify(r))
      assert.ok(fs.existsSync(outFile), '库外的文件还在')
      assert.ok(!fs.existsSync(path.join(libDir, '哲学', 'J.txt')))
    } finally { try { fs.rmdirSync(dir) } catch {} }
  })
  await check('库内的正常文件通过复核（移动成功）', async () => {
    const b = (await books()).find(x => x.path.endsWith('small.txt'))
    const m = await batch({ ids: [b.id], action: 'move', category: '文学' })
    assert.equal(m.done, 1, JSON.stringify(m))
  })

  // ---------- 新建分类 ----------
  const mk = async name => { const r = await fetch(base + '/api/library/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); return { ...(await r.json()), status: r.status } }
  await check('新建分类：多层、已有的层沿用磁盘上的大小写', async () => {
    const a = await mk('历史/宋代')
    assert.equal(a.category, '历史/宋代')
    assert.ok(fs.statSync(path.join(libDir, '历史', '宋代')).isDirectory())
    fs.mkdirSync(path.join(libDir, 'History'))
    const b = await mk('history/Song')
    assert.equal(b.category, 'History/Song', '只差大小写时用已有的 History')
    assert.ok(!fs.readdirSync(libDir).includes('history'))
  })
  await check('新建分类：怪名字被拒（穿越、保留名、上标数字保留名、零宽字符、全角斜杠、尾随点）', async () => {
    for (const bad of ['../外面', 'a/../../b', 'con', 'COM¹', 'a\u200bb', '甲／乙', '尾点.', '  ', 'a:b', '.隐藏']) {
      const r = await mk(bad)
      assert.equal(r.status, 400, bad + ' → ' + JSON.stringify(r))
    }
  })
  await check('新建分类：书库里的联接指向库外时，库外一个文件夹都不建、已有的也不删', async () => {
    const outside = path.join(work, 'outside')
    fs.mkdirSync(path.join(outside, 'old-empty'), { recursive: true })
    fs.symlinkSync(outside, path.join(libDir, '联接'), 'junction')
    for (const name of ['联接/a/b', '联接/old-empty', '联接']) {
      const r = await mk(name)
      assert.equal(r.status, 400, name + ' → ' + JSON.stringify(r))
    }
    assert.deepEqual(fs.readdirSync(outside), ['old-empty'], '库外没有新建、原有空文件夹还在')
  })

  console.log(`\n全部通过（${ok} 项）`)
} catch (e) {
  console.error(e)
  console.error('\n--- 服务日志 ---\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  server.kill()
  await new Promise(r => setTimeout(r, 300))
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
