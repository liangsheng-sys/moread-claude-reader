// 书单的替换版本、合集分册自检（server/shelf.js）。在演示数据的副本上起一个测试服务，走真的 HTTP / MCP 接口，不碰 data/。
//   node scripts/test-lists.mjs [演示目录]      演示目录由 scripts/make-demo.mjs 生成；省略则临时生成一份
// 端口默认 18863（MOREAD_TEST_PORT 可改），绝不用 8848。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18863)
if (port === 8848) throw new Error('别用 8848')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-lists-'))
let demo = process.argv[2]
if (!demo) {
  demo = path.join(work, 'demo')
  execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), demo, '--lang', 'zh'], { stdio: 'ignore' })
}
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'library')
fs.cpSync(path.join(demo, 'data'), dataDir, { recursive: true })
fs.cpSync(path.join(demo, 'library'), libDir, { recursive: true })

// 旧格式书单（1.1 及以前：条目没有 alts / part）：再手写一个只有最少字段的
const shelfFile = path.join(dataDir, 'shelf.json')
const shelf0 = JSON.parse(fs.readFileSync(shelfFile, 'utf8'))
shelf0.lists.push({ id: 'legacy01', name: '旧书单', description: '', items: [{ id: 'old1', title: '论语' }, { id: 'old2', title: '一本不存在的书', author: '某人' }] })
fs.writeFileSync(shelfFile, JSON.stringify(shelf0, null, 1))

// 端口上已经有服务（上次没关掉的测试服务）就别跑：请求会打到它那里
if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用，先关掉那个服务或换 MOREAD_TEST_PORT`)
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port) },
})
let log = ''
server.stdout.on('data', d => { log += d })
server.stderr.on('data', d => { log += d })
const base = `http://127.0.0.1:${port}`
const api = async (url, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text()
  try { return JSON.parse(t) } catch { return t }
}
const mcp = async (name, args) => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const j = await r.json()
  return j.result.content.map(c => c.text).join('\n')
}

let ok = 0
// 存盘有 300ms 延迟（store.save），等它写完再读文件
const rawShelf = async () => { await new Promise(r => setTimeout(r, 600)); return JSON.parse(fs.readFileSync(shelfFile, 'utf8')) }
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }

try {
  for (let i = 0; ; i++) {
    // 等书都解析好（meta 读进来之前书名、目录都还没有）
    try { const r = await fetch(`${base}/api/books`); if (r.ok && (await r.json()).books.every(b => b.status.stage === 'ready' || b.status.stage === 'embedding')) break } catch {}
    if (i > 100) throw new Error('测试服务没起来：\n' + log)
    await new Promise(r => setTimeout(r, 200))
  }
  const { books } = await api('/api/books')
  const byTitle = t => books.find(b => b.title.startsWith(t))
  const gw = byTitle('古文观止'), lunyu = byTitle('论语'), gitPdf = books.find(b => b.title === 'Git 图解入门'), gitEpub = byTitle('Git 图解入门（EPUB')
  assert.ok(gw && lunyu && gitPdf && gitEpub, '演示库里缺书')
  const list = id => api('/api/lists').then(ls => ls.find(l => l.id === id))
  const progress = (id, section, extra = {}) => api(`/api/books/${id}/progress`, { section, fraction: 0, ...extra })
  const stamp = async id => { const b = await api(`/api/books/${id}`); return { reading: b.reading.n, readingSince: b.reading.startedAt } }

  console.log('旧格式')
  await check('旧书单照常读：对上书库、不在书库、状态', async () => {
    const l = await list('legacy01')
    assert.equal(l.items[0].bookId, lunyu.id)
    assert.equal(l.items[0].inLibrary, true)
    assert.equal(l.items[0].openId, lunyu.id)
    assert.equal(l.items[1].status, 'missing')
    assert.equal(l.items[1].inLibrary, false)
    assert.equal(l.items[0].alts, undefined)
    assert.equal(l.nextItemId, l.items.find(i => i.status !== 'finished').id)
  })
  await check('演示书单（make-demo 写的旧格式）也能读', async () => {
    const ls = await api('/api/lists')
    const g = ls.find(l => l.name === '国学入门路线')
    assert.ok(g.items.length && g.items.every(i => i.status && (i.inLibrary ? i.openId === i.bookId : i.status === 'missing')))
  })

  console.log('替换版本')
  const L = await api('/api/lists', { name: '测试：替换' })
  const r1 = await api(`/api/lists/${L.id}/items`, { items: [{ bookId: gitPdf.id, alts: [gitEpub.id] }, { title: '一本还没有的书', alts: ['道德经'] }, { bookId: lunyu.id }] })
  assert.equal(r1.added.length, 3)
  const [A, M, N] = r1.added
  await check('加书时带替换版本；没有的书 + 在书库的替换 → 算在书库', async () => {
    const l = await list(L.id)
    const a = l.items[0], m = l.items[1]
    assert.equal(a.bookId, gitPdf.id)
    assert.deepEqual(a.alts.map(x => x.bookId), [gitEpub.id])
    assert.equal(a.status, 'unread')
    assert.equal(a.openId, gitPdf.id, '都没读时打开主书')
    assert.equal(m.bookId, null)
    assert.equal(m.inLibrary, true)
    assert.equal(m.openId, byTitle('道德经').id)
  })
  await check('书名自动匹配只管主书：主书名不在书库时 bookId 仍为空', async () => {
    const raw = (await rawShelf()).lists.find(l => l.id === L.id).items[1]
    assert.equal(raw.bookId, null)
  })
  await check('替换版本读起来：状态取进度最好的那本，打开在读的那本', async () => {
    await progress(gitEpub.id, 1, { fraction: 0.4 })
    const a = (await list(L.id)).items[0]
    assert.equal(a.status, 'reading')
    assert.equal(a.openId, gitEpub.id)
    assert.ok(Math.abs(a.fraction - 0.4) < 1e-9)
  })
  await check('任一本读完即读完；读完替换版本时「下一本」是书单里的下一条', async () => {
    await api(`/api/books/${gitEpub.id}/finished`, { on: true })
    const l = await list(L.id)
    assert.equal(l.items[0].status, 'finished')
    const nx = (await api(`/api/books/${gitEpub.id}/next-in-list`)).next
    assert.equal(nx.listId, L.id)
    assert.equal(nx.title, '一本还没有的书')
    assert.equal(nx.bookId, byTitle('道德经').id, '下一条的主书不在书库，打开它的替换版本')
  })
  await check('主书和替换互换：书名跟着主书走', async () => {
    const it = await api(`/api/lists/${L.id}/items/${A.id}`, { makeMain: gitEpub.id }, 'PATCH')
    assert.equal(it.bookId, gitEpub.id)
    assert.equal(it.title, gitEpub.title)
    assert.deepEqual(it.alts.map(x => x.bookId), [gitPdf.id])
  })
  await check('添加 / 移除替换（按书名找），书库里没有的书报错', async () => {
    let it = await api(`/api/lists/${L.id}/items/${N.id}`, { addAlt: '论语' }, 'PATCH')
    assert.equal(it.alts, undefined, '主书本身不能当替换')
    it = await api(`/api/lists/${L.id}/items/${N.id}`, { addAlt: '呐喊（选）' }, 'PATCH')
    assert.equal(it.alts.length, 1)
    it = await api(`/api/lists/${L.id}/items/${N.id}`, { removeAlt: it.alts[0].bookId }, 'PATCH')
    assert.equal(it.alts, undefined)
    const bad = await api(`/api/lists/${L.id}/items/${N.id}`, { addAlt: '根本没有这本' }, 'PATCH')
    assert.ok(bad.error)
  })
  await check('同一本书已经作为替换版本在书单里，不重复加', async () => {
    const r = await api(`/api/lists/${L.id}/items`, { bookId: gitPdf.id })
    assert.equal(r.added.length, 0)
  })

  console.log('合集分册（EPUB）')
  const P = await api('/api/lists', { name: '测试：分册' })
  // 古文观止：桃花源记(0) 师说(1) 岳阳楼记(2) 前赤壁赋(3)
  const r2 = await api(`/api/lists/${P.id}/items`, { items: [
    { part: { bookId: gw.id, from: 0, to: 0 } },
    { title: '唐宋两篇', part: { bookId: gw.id, from: 1, to: 2 } },
    { bookId: lunyu.id },
  ] })
  assert.equal(r2.added.length, 3, JSON.stringify(r2))
  const [P1, P2] = r2.added
  const item = async id => (await list(P.id)).items.find(i => i.id === id)
  await check('分册条目：名字、起止节号、同一本书出现两次不算重复', async () => {
    assert.equal(P1.title, '桃花源记（陶渊明）')
    assert.deepEqual([P1.part.from, P1.part.end], [0, 0])
    assert.equal(P2.title, '唐宋两篇')
    assert.deepEqual([P2.part.from, P2.part.end], [1, 2])
    assert.equal(P2.bookId, gw.id)
    const again = await api(`/api/lists/${P.id}/items`, { part: { bookId: gw.id, from: 1, to: 2 } })
    assert.equal(again.added.length, 0, '同一段不重复加')
  })
  const gwState0 = await api(`/api/books/${gw.id}`)
  await check('读到分册里面但没到结尾：在读，不算读完', async () => {
    let r = await progress(gw.id, 1, { secEnd: 1 })
    assert.equal(r.partsDone, undefined)
    r = await progress(gw.id, 2, { secEnd: 0.5 })
    assert.equal(r.partsDone, undefined)
    const p2 = await item(P2.id)
    assert.equal(p2.status, 'reading')
    assert.ok(p2.fraction > 0.5 && p2.fraction < 1)
  })
  await check('读到分册结尾：这一条读完，返回下一本；同书别的分册不受影响；整本书状态不变', async () => {
    const r = await progress(gw.id, 2, { secEnd: 1, activeSeconds: 120 })
    assert.equal(r.finished, false)
    assert.equal(r.partsDone.length, 1)
    assert.equal(r.partsDone[0].itemId, P2.id)
    assert.equal(r.partsDone[0].bookTitle, gw.title)
    assert.equal(r.partsDone[0].next.bookId, lunyu.id)
    assert.equal((await item(P2.id)).status, 'finished')
    assert.equal((await item(P1.id)).status, 'unread')
    const b = await api(`/api/books/${gw.id}`)
    assert.equal(b.finished, gwState0.finished)
    assert.equal(b.readStatus === 'finished', gwState0.readStatus === 'finished')
    const l = await list(P.id)
    assert.equal(l.nextItemId, P1.id, '书单的下一本是还没读的第一条')
  })
  await check('读完的分册不会重复报读完', async () => {
    const r = await progress(gw.id, 2, { secEnd: 1 })
    assert.equal(r.partsDone, undefined)
  })
  await check('从别处直接跳到分册后面不算读完；从分册里接着往后翻出结尾算读完', async () => {
    await progress(gw.id, 0, { secEnd: 0.2 })
    let r = await progress(gw.id, 3, { secEnd: 0.1 })
    assert.equal(r.partsDone, undefined)
    assert.equal((await item(P1.id)).status, 'reading')
    await progress(gw.id, 0, { secEnd: 0.6, activeSeconds: 120 })
    r = await progress(gw.id, 1, { secEnd: 0.05 })
    assert.equal(r.partsDone?.[0]?.itemId, P1.id)
    assert.equal(r.partsDone[0].next.bookId, lunyu.id, '唐宋两篇已读完，下一本跳过它')
  })
  await check('书单进度：两个分册都读完，下一本是论语', async () => {
    const l = await list(P.id)
    assert.equal(l.done, 2)
    assert.equal(l.nextItemId, l.items[2].id)
  })
  await check('整本书读完不会把分册标成读完', async () => {
    const Q = await api('/api/lists', { name: '测试：分册2' })
    const { added: [q] } = await api(`/api/lists/${Q.id}/items`, { part: { bookId: gw.id, from: 3, to: 3 } })
    await api(`/api/books/${gw.id}/finished`, { on: true })
    assert.equal((await list(Q.id)).items[0].status, 'unread')
    await api(`/api/books/${gw.id}/finished`, { on: false })
    assert.equal(q.part.end, 3)
  })
  await check('手动标记 / 取消分册读完', async () => {
    let it = await api(`/api/lists/${P.id}/items/${P1.id}`, { partDone: false }, 'PATCH')
    assert.equal((await item(P1.id)).status, 'reading')
    it = await api(`/api/lists/${P.id}/items/${P1.id}`, { partDone: true }, 'PATCH')
    assert.equal(it.part.done.by, 'me')
    assert.equal((await item(P1.id)).status, 'finished')
  })
  await check('第 2 遍重读：按这一遍算，以前读到过的不算这一遍读完', async () => {
    const rr = await api(`/api/books/${gw.id}/reread`, {})
    assert.equal(rr.n, 2, JSON.stringify(rr))
    assert.equal((await item(P2.id)).status, 'unread')
    assert.equal((await item(P1.id)).status, 'unread')
    const s = await stamp(gw.id)
    let r = await progress(gw.id, 1, { secEnd: 1, ...s })
    assert.equal(r.partsDone, undefined)
    assert.equal((await item(P2.id)).status, 'reading')
    r = await progress(gw.id, 2, { secEnd: 1, activeSeconds: 120, ...s })
    assert.equal(r.partsDone?.[0]?.itemId, P2.id)
    const raw = (await rawShelf()).lists.find(l => l.id === P.id).items.find(i => i.id === P2.id)
    assert.equal(raw.part.done.n, 2)
  })
  await check('分册打开位置：书的当前位置不在这一段时跳到这一段', async () => {
    const p1 = await item(P1.id)
    assert.equal(p1.openId, gw.id)
    assert.equal(p1.openSection, 0)
  })
  await check('改回整本书 / 再设成分册（按目录标题）', async () => {
    let it = await api(`/api/lists/${P.id}/items/${P1.id}`, { part: null }, 'PATCH')
    assert.equal(it.part, undefined)
    assert.equal(it.title, gw.title)
    it = await api(`/api/lists/${P.id}/items/${P1.id}`, { part: { fromTitle: '前赤壁赋' } }, 'PATCH')
    assert.deepEqual([it.part.from, it.part.end], [3, 3])
    assert.equal(it.title, '前赤壁赋（苏轼）')
    const bad = await api(`/api/lists/${P.id}/items/${P1.id}`, { part: { fromTitle: '没有这一篇' } }, 'PATCH')
    assert.ok(bad.error)
  })

  console.log('合集分册（PDF，没有 secEnd）')
  await check('PDF 分册：读到最后一页就算读完', async () => {
    const G = await api('/api/lists', { name: '测试：PDF 分册' })
    // Git PDF 目录：前言(1) 什么是Git(2) 工作区(4) 分支(6) …
    const { added: [g] } = await api(`/api/lists/${G.id}/items`, { part: { bookId: gitPdf.id, from: 2, to: 2 } })
    assert.deepEqual([g.part.from, g.part.end], [4, 5])
    let r = await progress(gitPdf.id, 4)
    assert.equal(r.partsDone, undefined)
    r = await progress(gitPdf.id, 5, { activeSeconds: 120 })
    assert.equal(r.partsDone?.[0]?.itemId, g.id)
    assert.equal(r.partsDone[0].next, null)
  })

  console.log('读完要认真读够时间')
  await check('一屏短篇打开就到结尾、马上离开：不算读完；回来停够了才算', async () => {
    const nh = byTitle('呐喊')
    const H = await api('/api/lists', { name: '测试：短篇' })
    // 呐喊：自序(0) 狂人日记(1) 孔乙己(2) 一件小事(3) 故乡(4)
    const { added: [h] } = await api(`/api/lists/${H.id}/items`, { part: { bookId: nh.id, from: 2, to: 2 } })
    const st = async () => (await list(H.id)).items[0].status
    let r = await progress(nh.id, 2, { secEnd: 1 })
    assert.equal(r.partsDone, undefined, '打开就在结尾，没读时间不算')
    r = await progress(nh.id, 3, { secEnd: 0.1 })
    assert.equal(r.partsDone, undefined, '马上翻走也不算')
    r = await api(`/api/books/${nh.id}/progress`, { activeSeconds: 30 })
    assert.equal(r.partsDone, undefined, '在别的地方读的时间不算这一段的')
    assert.equal(await st(), 'reading')
    await progress(nh.id, 2, { secEnd: 1 })
    r = await api(`/api/books/${nh.id}/progress`, { activeSeconds: 10 })
    assert.equal(r.partsDone, undefined, '不到 20 秒不算')
    let beats = 1
    while (!r.partsDone && beats < 40) { r = await api(`/api/books/${nh.id}/progress`, { activeSeconds: 10 }); beats++ }
    assert.equal(r.partsDone?.[0]?.itemId, h.id, '停够了在心跳时算读完')
    assert.ok(beats >= 2)
    assert.equal(await st(), 'finished')
    const raw = (await rawShelf()).lists.find(l => l.id === H.id).items[0].part
    assert.ok(raw.reach.active >= 20)
  })

  console.log('MCP 工具')
  await check('save_reading_list 写替换和分册，list_reading_lists 读得出来', async () => {
    const out = await mcp('save_reading_list', { name: '测试：MCP', items: [
      { title: '师说', part: { book_id: gw.id, chapter_from: '师说' } },
      { title: 'Git 图解入门', book_id: gitPdf.id, alts: [gitEpub.id] },
      { title: '坏的', part: { book_id: gw.id, chapter_from: '不存在的篇目' } },
    ] })
    assert.match(out, /新加 2 本/)
    assert.match(out, /没做成的/)
    assert.match(out, /里的「师说」/)
    assert.match(out, /替换版本：《Git 图解入门（EPUB 版）》/)
    const id = out.match(/list_id=(\w+)/)[1]
    const itemId = out.match(/「师说」[^\n]*item_id=(\w+)/)[1]
    const out2 = await mcp('save_reading_list', { list_id: id, edit_items: [{ item_id: itemId, part: { chapter_from: '桃花源记', chapter_to: '师说', title: '前两篇' } }] })
    assert.match(out2, /里的「前两篇」/)
    const out3 = await mcp('list_reading_lists', { list_id: id })
    assert.match(out3, /分册：桃花源记（陶渊明） 至 师说（韩愈）/)
  })
  await check('get_reading_progress 的书单信息认识分册', async () => {
    const out = await mcp('get_reading_progress', { book_id: gw.id })
    assert.match(out, /书单里是其中的/)
  })

  console.log(`\n全部通过（${ok} 项）`)
} catch (e) {
  console.error(e)
  console.error('\n--- 服务日志 ---\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  server.kill()
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
