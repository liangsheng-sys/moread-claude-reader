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
// 同名的另一版：同一本《呐喊（选）》放在另一个文件夹（书名相同、id 不同）
fs.mkdirSync(path.join(libDir, '另一版'))
fs.copyFileSync(path.join(libDir, '文学', '呐喊（选）.epub'), path.join(libDir, '另一版', '呐喊（选）.epub'))

// 旧格式书单（1.1 及以前：条目没有 alts / part）：再手写一个只有最少字段的
const shelfFile = path.join(dataDir, 'shelf.json')
const shelf0 = JSON.parse(fs.readFileSync(shelfFile, 'utf8'))
shelf0.lists.push({ id: 'legacy01', name: '旧书单', description: '', items: [{ id: 'old1', title: '论语' }, { id: 'old2', title: '一本不存在的书', author: '某人' }] })
fs.writeFileSync(shelfFile, JSON.stringify(shelf0, null, 1))

// 端口上已经有服务（上次没关掉的测试服务）就别跑：请求会打到它那里
if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用，先关掉那个服务或换 MOREAD_TEST_PORT`)
let log = ''
const startServer = () => {
  const s = spawn(process.execPath, [path.join(root, 'server/index.js')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port) },
  })
  s.stdout.on('data', d => { log += d })
  s.stderr.on('data', d => { log += d })
  return s
}
let server = startServer()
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
const rawShelf = async listId => {
  for (let i = 0; ; i++) {
    await new Promise(r => setTimeout(r, 500))
    const j = JSON.parse(fs.readFileSync(shelfFile, 'utf8'))
    if (!listId || j.lists.some(l => l.id === listId)) return j
    if (i > 20) throw new Error(`shelf.json 里迟迟没有书单 ${listId}：${j.lists.map(l => l.name).join('、')}`)
  }
}
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }

try {
  for (let i = 0; ; i++) {
    // 等书都解析好（meta 读进来之前书名、目录都还没有）
    try { const r = await fetch(`${base}/api/books`); if (r.ok && (await r.json()).books.every(b => b.status.stage === 'ready')) break } catch {}
    if (i > 100) throw new Error('测试服务没起来：\n' + log)
    await new Promise(r => setTimeout(r, 200))
  }
  const { books } = await api('/api/books')
  const byTitle = t => books.find(b => b.title.startsWith(t))
  const gw = byTitle('古文观止'), lunyu = byTitle('论语'), gitPdf = books.find(b => b.title === 'Git 图解入门'), gitEpub = byTitle('Git 图解入门（EPUB')
  assert.ok(gw && lunyu && gitPdf && gitEpub, '演示库里缺书')
  const list = id => api('/api/lists').then(ls => ls.find(l => l.id === id))
  // 带 activeSeconds 时，这段时间算在 section 上（阅读器的心跳会带 activeSection）
  const progress = (id, section, extra = {}) => api(`/api/books/${id}/progress`, { section, fraction: 0, ...(extra.activeSeconds && { activeSection: section }), ...extra })
  const beat = (id, section, secs, extra = {}) => api(`/api/books/${id}/progress`, { activeSeconds: secs, activeSection: section, ...extra })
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
    const raw = (await rawShelf(L.id)).lists.find(l => l.id === L.id).items[1]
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
    it = await api(`/api/lists/${L.id}/items/${N.id}`, { addAlt: byTitle('呐喊').id }, 'PATCH')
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
    assert.ok(Object.values(it.part.runs).some(x => x.done?.by === 'me'))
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
    const raw = (await rawShelf(P.id)).lists.find(l => l.id === P.id).items.find(i => i.id === P2.id)
    assert.ok(Object.entries(raw.part.runs).some(([k, x]) => k.startsWith('2@') && x.done))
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
    r = await beat(nh.id, 3, 30)
    assert.equal(r.partsDone, undefined, '在别的地方读的时间不算这一段的')
    assert.equal(await st(), 'reading')
    await progress(nh.id, 2, { secEnd: 1 })
    r = await beat(nh.id, 2, 10)
    assert.equal(r.partsDone, undefined, '不到 20 秒不算')
    let beats = 1
    while (!r.partsDone && beats < 40) { r = await beat(nh.id, 2, 10); beats++ }
    assert.equal(r.partsDone?.[0]?.itemId, h.id, '停够了在心跳时算读完')
    assert.ok(beats >= 2)
    assert.equal(await st(), 'finished')
    const raw = (await rawShelf(H.id)).lists.find(l => l.id === H.id).items[0].part
    assert.ok(Object.values(raw.runs)[0].active >= 20)
  })

  console.log('审查回归')
  const ddj = byTitle('道德经')
  const D = await api('/api/lists', { name: '测试：道德经分章' })
  // 道德经：第一章(0) 第八章(1) 第十一章(2) 第三十三章(3) …
  const { added: [D1, D2, D3] } = await api(`/api/lists/${D.id}/items`, { items: [0, 1, 3].map(k => ({ part: { bookId: ddj.id, from: k, to: k } })) })
  const ditem = async id => (await list(D.id)).items.find(i => i.id === id)
  const druns = async id => Object.values((await rawShelf(D.id)).lists.find(l => l.id === D.id).items.find(i => i.id === id).part.runs ?? {})
  await check('1 分册串计时：在甲读 27 秒、翻到一页的乙 3 秒，心跳只把 3 秒记给乙，不判乙读完', async () => {
    await progress(ddj.id, 0, { secEnd: 0.3 })
    await beat(ddj.id, 0, 27)
    let r = await progress(ddj.id, 1, { secEnd: 1 })
    assert.ok(!r.partsDone?.some(p => p.itemId === D2.id), '甲接着翻出结尾、读够了，甲算读完可以；乙不行')
    r = await beat(ddj.id, 1, 3)
    assert.equal(r.partsDone, undefined)
    assert.equal((await druns(D2.id))[0].active, 3)
    assert.equal((await druns(D1.id))[0].active, 27)
    const s = await stamp(ddj.id)
    r = await beat(ddj.id, 1, 60, { reading: s.reading + 1, readingSince: 'x' })
    assert.equal(r.partsDone, undefined, '别的一遍（旧标签页）的心跳不记')
    assert.equal((await ditem(D2.id)).status, 'reading')
  })
  await check('5 自动读完后手动取消，翻到别处再回来也不再自动判完', async () => {
    const r = await beat(ddj.id, 1, 30)
    assert.equal(r.partsDone?.[0]?.itemId, D2.id)
    await api(`/api/lists/${D.id}/items/${D2.id}`, { partDone: false }, 'PATCH')
    await progress(ddj.id, 0, { secEnd: 0.5 })
    await progress(ddj.id, 1, { secEnd: 1, activeSeconds: 120 })
    await beat(ddj.id, 1, 60)
    assert.equal((await ditem(D2.id)).status, 'reading')
  })
  await check('6 两遍都读完短篇后撤回第二遍：第一遍的读完还在；再开第二遍从头算', async () => {
    let r = await progress(ddj.id, 3, { secEnd: 1, activeSeconds: 120 })
    assert.equal(r.partsDone?.[0]?.itemId, D3.id)
    assert.equal((await api(`/api/books/${ddj.id}/reread`, {})).n, 2)
    assert.equal((await ditem(D3.id)).status, 'unread')
    let s = await stamp(ddj.id)
    r = await progress(ddj.id, 3, { secEnd: 1, activeSeconds: 120, ...s })
    assert.equal(r.partsDone?.[0]?.itemId, D3.id)
    const u = await api(`/api/books/${ddj.id}/reread`, null, 'DELETE')
    assert.equal(u.n, 1, JSON.stringify(u))
    assert.equal((await ditem(D3.id)).status, 'finished', '撤回后回到第一遍：第一遍读完过')
    assert.equal((await api(`/api/books/${ddj.id}/reread`, {})).n, 2)
    assert.equal((await ditem(D3.id)).status, 'unread', '重新开的第二遍从头算')
    s = await stamp(ddj.id)
    r = await progress(ddj.id, 3, { secEnd: 1, ...s })
    assert.equal(r.partsDone, undefined)
    assert.equal((await ditem(D3.id)).status, 'reading')
  })
  await check('2 同名两版：添加替换按 id 加到指定那本；只改备注不清空主书', async () => {
    const twins = books.filter(b => b.title === byTitle('呐喊').title)
    assert.equal(twins.length, 2, '演示库里要有两本同名的呐喊')
    const S2 = await api('/api/lists', { name: '测试：同名' })
    const { added: [x] } = await api(`/api/lists/${S2.id}/items`, { bookId: twins[1].id })
    assert.equal(x.bookId, twins[1].id)
    let it = await api(`/api/lists/${S2.id}/items/${x.id}`, { addAlt: twins[0].id }, 'PATCH')
    assert.deepEqual(it.alts.map(a => a.bookId), [twins[0].id])
    it = await api(`/api/lists/${S2.id}/items/${x.id}`, { note: '改个备注', author: '鲁迅' }, 'PATCH')
    assert.equal(it.bookId, twins[1].id)
    it = await api(`/api/lists/${S2.id}/items/${x.id}`, { title: x.title, note: '再改一次' }, 'PATCH')
    assert.equal(it.bookId, twins[1].id, '书名没变就不重新匹配')
    assert.equal((await list(S2.id)).items[0].bookId, twins[1].id)
  })
  await check('4 主版未读、替换版读完：条目算读完，bestId 指向读完的那本，打开主版', async () => {
    const S4 = await api('/api/lists', { name: '测试：替换读完' })
    // 主版：没碰过的那本同名《呐喊》；替换：Git PDF（前面只读了几页）
    const mainB = books.filter(b => b.title === byTitle('呐喊').title)[1]
    assert.equal(mainB.readStatus, 'unread')
    const { added: [x] } = await api(`/api/lists/${S4.id}/items`, { bookId: mainB.id, alts: [gitPdf.id] })
    await api(`/api/books/${gitPdf.id}/finished`, { on: true })
    const v = (await list(S4.id)).items[0]
    assert.equal(v.status, 'finished')
    assert.equal(v.bestId, gitPdf.id)
    assert.equal(v.openId, x.bookId)
    assert.equal((await list(S4.id)).done, 1)
  })
  await check('3 同一合集甲乙丙：读甲时下一本是乙不是丙；只读完甲，小结也问下一本', async () => {
    const R = await api('/api/lists', { name: '测试：甲乙丙' })
    await api(`/api/lists/${R.id}/items`, { items: [0, 1, 2].map(k => ({ part: { bookId: lunyu.id, from: k, to: k } })) })
    await progress(lunyu.id, 0, { secEnd: 0.2 })
    let out = await mcp('get_reading_progress', { book_id: lunyu.id })
    assert.match(out, /「测试：甲乙丙」第 1\/3 本（书单里是其中的「学而第一」），下一本《论语》里的「为政第二」/)
    const r = await progress(lunyu.id, 0, { secEnd: 1, activeSeconds: 120 })
    assert.equal(r.partsDone?.find(p => p.listId === R.id)?.next?.title, '为政第二')
    const sum = (await api('/api/session-summary')).summary
    assert.equal(sum.bookId, lunyu.id)
    assert.equal(sum.partDone?.title, '学而第一')
    assert.equal(sum.next?.title, '为政第二')
    out = await mcp('get_reading_progress', { book_id: lunyu.id })
    assert.match(out, /「测试：甲乙丙」第 1\/3 本[^，]*，下一本《论语》里的「为政第二」/)
  })

  console.log('第二轮审查')
  await check('3 25 秒读完一页短篇分册：回书库有小结，问下一本（分册已有自己的时长门槛，不再要求满一分钟）', async () => {
    const twin = books.filter(b => b.title === byTitle('呐喊').title)[1]
    const K = await api('/api/lists', { name: '测试：短篇小结' })
    const { added: [k] } = await api(`/api/lists/${K.id}/items`, { items: [{ part: { bookId: twin.id, from: 2, to: 2 } }, { part: { bookId: twin.id, from: 3, to: 3 } }] })
    await progress(twin.id, 2, { secEnd: 1 })
    const r = await beat(twin.id, 2, 25)
    assert.equal(r.partsDone?.[0]?.itemId, k.id)
    const sum = (await api('/api/session-summary')).summary
    assert.equal(sum?.bookId, twin.id, JSON.stringify(sum))
    assert.equal(sum.partDone?.title, k.title)
    assert.equal(sum.next?.title, '一件小事')
    assert.equal(sum.finishedNow, false)
  })
  await check('9 连续七次「开第二遍 → 读 → 撤回」：第一遍的分册读完记录一直在', async () => {
    const G = await api('/api/lists', { name: '测试：反复撤回' })
    const { added: [g] } = await api(`/api/lists/${G.id}/items`, { part: { bookId: gitEpub.id, from: 4, to: 4 } })
    const r = await progress(gitEpub.id, 4, { secEnd: 1, activeSeconds: 120 })
    assert.equal(r.partsDone?.[0]?.itemId, g.id)
    for (let i = 0; i < 7; i++) {
      assert.equal((await api(`/api/books/${gitEpub.id}/reread`, {})).n, 2)
      const s = await stamp(gitEpub.id)
      await progress(gitEpub.id, 4, { secEnd: 0.5, ...s })
      assert.equal((await api(`/api/books/${gitEpub.id}/reread`, null, 'DELETE')).n, 1)
    }
    assert.equal((await list(G.id)).items[0].status, 'finished')
    const runs = (await rawShelf(G.id)).lists.find(l => l.id === G.id).items[0].part.runs
    assert.ok(Object.keys(runs).length <= 2, '撤回的那几遍会被清掉：' + Object.keys(runs).join(' '))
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

  console.log('第三轮审查')
  await check('3 25 秒读完分册甲，隔一阵在同书别处读 2 分钟：小结是普通小结，不再祝贺读完甲', async () => {
    const twin = books.filter(b => b.title === byTitle('呐喊').title)[1]
    const K = (await api('/api/lists')).find(l => l.name === '测试：短篇小结')
    const k2 = K.items[1]
    await progress(twin.id, 3, { secEnd: 1 })
    const r = await beat(twin.id, 3, 25)
    assert.equal(r.partsDone?.[0]?.itemId, k2.id)
    assert.equal((await api('/api/session-summary')).summary?.partDone?.title, k2.title, '前提：刚读完时祝贺')
    // 关服务，把这本书所有分册的读完时间和那一段阅读都往前挪 15 分钟（超过 10 分钟的段间隔），再起服务
    await new Promise(r => setTimeout(r, 800))
    server.kill()
    await new Promise(r => server.once('exit', r))
    const shift = iso => new Date(Date.parse(iso) - 15 * 60000).toISOString()
    const sh = JSON.parse(fs.readFileSync(shelfFile, 'utf8'))
    for (const l of sh.lists) for (const it of l.items) if (it.part && it.bookId === twin.id) for (const run of Object.values(it.part.runs ?? {})) if (run.done) run.done.at = shift(run.done.at)
    fs.writeFileSync(shelfFile, JSON.stringify(sh))
    const stFile = path.join(dataDir, 'books', twin.id, 'state.json')
    const st = JSON.parse(fs.readFileSync(stFile, 'utf8'))
    for (const k of ['lastRun', 'runDraft']) if (st[k]) { st[k].start -= 15 * 60000; st[k].lastBeat -= 15 * 60000 }
    fs.writeFileSync(stFile, JSON.stringify(st))
    server = startServer()
    for (let i = 0; ; i++) { try { if ((await fetch(`${base}/api/books`)).ok) break } catch {} if (i > 100) throw new Error('重启没起来'); await new Promise(r => setTimeout(r, 200)) }
    await progress(twin.id, 0, { secEnd: 0.3 })
    await beat(twin.id, 0, 120)
    const sum = (await api('/api/session-summary')).summary
    assert.equal(sum?.bookId, twin.id, JSON.stringify(sum))
    assert.equal(sum.partDone, undefined, JSON.stringify(sum))
    assert.ok(Date.parse(sum.start) > Date.now() - 5 * 60000, '小结只算这一段，不往回扩到读完甲的时候：' + sum.start)
    assert.ok(sum.minutes >= 2 && !String(sum.key).includes(':part:'))
  })

  console.log('身份、备选（1.4）')
  {
  const ddj = byTitle('道德经'), nh = byTitle('呐喊')
  for (const b of [ddj, nh, lunyu]) await api(`/api/books/${b.id}/finished`, { on: false })
  const R = await api('/api/lists', { name: '测试：身份与备选' })
  const rr = await api(`/api/lists/${R.id}/items`, { items: [
    { bookId: ddj.id, note: '主线', backups: [{ title: '论语', note: '若读起来太玄' }, { title: '一本没有的备选', author: '某人' }, { title: '道德经' }] },
    { bookId: nh.id, role: 'reference' },
    { bookId: gitPdf.id, role: 'optional' },
    { title: '书库里没有的末本', role: 'nonsense' },
  ] })
  const [D, H, P, Z] = rr.added
  const statusOf = async id => (await api('/api/books')).books.find(b => b.id === id).readStatus
  await check('新字段：身份默认主读，备选可在书库也可不在，和主书重复的备选不挂', async () => {
    const l = await list(R.id)
    assert.deepEqual(l.items.map(i => i.role), ['main', 'reference', 'optional', 'main'])
    assert.equal(l.count, 2)
    const d = l.items[0]
    assert.deepEqual(d.backups.map(b => [b.title, b.inLibrary]), [[lunyu.title, true], ['一本没有的备选', false]])
    assert.equal(d.backups[0].note, '若读起来太玄')
    assert.equal(d.status, await statusOf(ddj.id), '备选不影响条目状态')
    assert.equal(l.nextItemId, D.id)
    const raw = (await rawShelf(R.id)).lists.find(x => x.id === R.id).items
    assert.equal(raw[0].role, undefined, '主读不写 role 字段')
    assert.equal(raw[3].role, undefined, '不认识的身份按主读')
  })
  await check('只查阅 / 可选的书读完：不计入书单进度；下一本跳过它们', async () => {
    await api(`/api/books/${nh.id}/finished`, { on: true })
    await api(`/api/books/${gitPdf.id}/finished`, { on: true })
    let l = await list(R.id)
    assert.equal(l.items[1].status, 'finished', '书本身照样读完')
    assert.equal(l.done, 0)
    assert.equal(l.nextItemId, D.id)
    // 这几本书也在前面测试建的书单里，按书单名看 get_reading_progress
    const where = async id => (await mcp('get_reading_progress', { book_id: id })).split('\n').find(x => x.includes('测试：身份与备选」')) ?? ''
    // 只查阅的书读完：下一本是书单里第一本没读完的主读，不分前后（1.4 审查后定的规则）
    assert.match(await where(nh.id), /里的只查阅书（不计入书单进度），下一本《道德经/)
    await api(`/api/books/${ddj.id}/finished`, { on: true })
    l = await list(R.id)
    assert.equal(l.done, 1)
    assert.equal(l.nextItemId, Z.id)
    assert.match(await where(ddj.id), /第 1\/2 本，下一本《书库里没有的末本》/)
  })
  await check('把末本改成可选：主读都读完 = 书单读完，没有下一本', async () => {
    const it = await api(`/api/lists/${R.id}/items/${Z.id}`, { role: 'optional' }, 'PATCH')
    assert.equal(it.role, 'optional')
    const l = await list(R.id)
    assert.equal(l.count, 1); assert.equal(l.done, 1); assert.equal(l.nextItemId, null)
    assert.match((await mcp('get_reading_progress', { book_id: ddj.id })).split('\n').find(x => x.includes('测试：身份与备选」')), /第 1\/1 本，书单的主读都读完了"/)
    assert.ok((await api(`/api/lists/${R.id}/items/${Z.id}`, { role: 'bad' }, 'PATCH')).error)
    await api(`/api/lists/${R.id}/items/${Z.id}`, { role: 'main' }, 'PATCH')
    assert.equal((await list(R.id)).count, 2)
  })
  const bkOf = async (title, itemId = D.id) => (await list(R.id)).items.find(i => i.id === itemId).backups.find(b => b.title === title)
  await check('改用备选、原来那本改为只查阅：新的一条紧跟在后；阅读进度不动；撤销后一切复原', async () => {
    const lb = await bkOf(lunyu.title)
    const it = await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: lb.id, old: 'reference' } }, 'PATCH')
    assert.equal(it.id, D.id); assert.equal(it.bookId, lunyu.id); assert.equal(it.note, '若读起来太玄', '带上备选自己的备注')
    let l = await list(R.id)
    assert.equal(l.items[0].status, await statusOf(lunyu.id), '现在这一条的状态是论语的')
    assert.equal(l.items[1].title, ddj.title); assert.equal(l.items[1].role, 'reference'); assert.equal(l.items[1].status, 'finished', '道德经的读完还在')
    assert.equal(l.items[1].note, '主线')
    assert.deepEqual(l.items[0].backups.map(b => b.title), ['一本没有的备选'])
    assert.equal(l.done, 0); assert.equal(l.nextItemId, D.id)
    await api(`/api/lists/${R.id}/items/${D.id}`, { undoSwap: true }, 'PATCH')
    l = await list(R.id)
    assert.equal(l.items.length, 4)
    assert.equal(l.items[0].bookId, ddj.id); assert.equal(l.items[0].note, '主线')
    assert.deepEqual(l.items[0].backups.map(b => [b.id, b.note]), [[lb.id, '若读起来太玄'], [l.items[0].backups[1].id, '']])
    assert.equal(l.items[0].swap, undefined)
    assert.ok((await api(`/api/lists/${R.id}/items/${D.id}`, { undoSwap: true }, 'PATCH')).error, '没有可换回的')
  })
  await check('改用后原来那本留作备选：可以从备选「改用」换回；移出书单 / 改为可选也能撤销', async () => {
    const lb = await bkOf(lunyu.title)
    await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: lb.id } }, 'PATCH')
    let l = await list(R.id)
    assert.equal(l.items.length, 4)
    const back = l.items[0].backups.find(b => b.bookId === ddj.id)
    assert.ok(back, '道德经成了备选'); assert.equal(back.note, '主线'); assert.equal(back.status, 'finished')
    await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: back.id, old: 'backup' } }, 'PATCH')
    l = await list(R.id)
    assert.equal(l.items[0].bookId, ddj.id); assert.ok(l.items[0].backups.some(b => b.bookId === lunyu.id))
    for (const old of ['remove', 'optional']) {
      const b = await bkOf(lunyu.title)
      await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: b.id, old } }, 'PATCH')
      l = await list(R.id)
      assert.equal(l.items[0].bookId, lunyu.id)
      assert.equal(l.items.some(i => i.bookId === ddj.id), old === 'optional', old)
      await api(`/api/lists/${R.id}/items/${D.id}`, { undoSwap: true }, 'PATCH')
      l = await list(R.id)
      assert.equal(l.items[0].bookId, ddj.id, old); assert.equal(l.items.length, 4, old)
    }
    assert.ok((await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: 'nope' } }, 'PATCH')).error)
    assert.ok((await api(`/api/lists/${R.id}/items/${D.id}`, { useBackup: { id: (await bkOf(lunyu.title)).id, old: 'bad' } }, 'PATCH')).error)
  })
  await check('备选：添加（重复的不加）、改备注、去掉', async () => {
    let it = await api(`/api/lists/${R.id}/items/${H.id}`, { addBackup: { title: '彷徨', author: '鲁迅', note: '想多读几篇' } }, 'PATCH')
    assert.equal(it.backups.length, 1)
    assert.ok((await api(`/api/lists/${R.id}/items/${H.id}`, { addBackup: { title: '彷徨' } }, 'PATCH')).error)
    assert.ok((await api(`/api/lists/${R.id}/items/${H.id}`, { addBackup: { title: nh.title } }, 'PATCH')).error, '主书不能当备选')
    it = await api(`/api/lists/${R.id}/items/${H.id}`, { editBackup: { id: it.backups[0].id, note: '改过的备注' } }, 'PATCH')
    assert.equal(it.backups[0].note, '改过的备注')
    it = await api(`/api/lists/${R.id}/items/${H.id}`, { removeBackup: it.backups[0].id }, 'PATCH')
    assert.equal(it.backups, undefined)
  })
  await check('MCP：save_reading_list 写身份、备选、改用、换回；list_reading_lists / get_reading_progress 读得出来', async () => {
    const out = await mcp('save_reading_list', { name: '测试：MCP 备选', items: [
      { title: '道德经', book_id: ddj.id, backups: [{ title: '论语', note: '若太玄就换' }] },
      { title: '呐喊', book_id: nh.id, role: 'reference' },
    ] })
    assert.match(out, /新加 2 本/)
    assert.match(out, /备选：《论语[^\n]*若太玄就换  \[backup_id=\w+\]/)
    assert.match(out, /［只查阅，不计入进度］《呐喊/)
    const id = out.match(/list_id=(\w+)/)[1]
    const itemId = out.match(/《道德经[^\n]*item_id=(\w+)/)[1]
    const bid = out.match(/backup_id=(\w+)/)[1]
    assert.match(await mcp('get_reading_progress', { book_id: lunyu.id }), /测试：MCP 备选」里《道德经》的备选（还没改用），备注：若太玄就换/)
    const out2 = await mcp('save_reading_list', { list_id: id, edit_items: [{ item_id: itemId, use_backup: { backup_id: bid, old: 'remove' } }] })
    assert.match(out2, /1\. 《论语/)
    assert.match(out2, /由《道德经》改用而来，原来那本移出书单/)
    assert.doesNotMatch(out2, /\n\d+\. [^\n]*《道德经/, '移出书单了')
    const out3 = await mcp('save_reading_list', { list_id: id, edit_items: [{ item_id: itemId, undo_swap: true }, { item_id: out.match(/《呐喊[^\n]*item_id=(\w+)/)[1], role: 'optional' }] })
    assert.match(out3, /1\. 《道德经/)
    assert.match(out3, /［可选，不计入进度］《呐喊/)
    const out4 = await mcp('save_reading_list', { list_id: id, edit_items: [{ item_id: itemId, use_backup: { backup_id: '论语' } }] })
    assert.match(out4, /备选：《道德经/, '按书名找备选，默认留作备选')
    const listed = await mcp('list_reading_lists', { list_id: id })
    assert.match(listed, /读完 \d\/1，另有 1 本可选 \/ 只查阅/)
  })
  await check('旧书单不受影响：没有 role / backups 字段，照旧全部算主读', async () => {
    const l = await list('legacy01')
    assert.ok(l.items.every(i => i.role === 'main' && !i.backups))
    assert.equal(l.count, l.items.length)
    const raw = (await rawShelf('legacy01')).lists.find(x => x.id === 'legacy01')
    assert.ok(raw.items.every(i => !('role' in i) && !('backups' in i) && !('swap' in i)))
  })

  }
  // ---------- 1.4 审查修正（Codex 第一轮，编号对应审查报告） ----------
  // 前面建的书单都删掉：下面看 next-in-list（读完时问的下一本）要只看这里建的书单
  console.log('审查修正（1.4）')
  {
    for (const l of await api('/api/lists')) await api(`/api/lists/${l.id}`, null, 'DELETE')
    const ddj = byTitle('道德经'), nh = byTitle('呐喊')
    for (const b of [ddj, nh, gw, gitPdf, gitEpub]) await api(`/api/books/${b.id}/finished`, { on: false })
    const mk = async (name, items) => { const L = await api('/api/lists', { name }); const r = await api(`/api/lists/${L.id}/items`, { items }); return { id: L.id, items: r.added, r } }
    const lv = id => list(id)
    const nextOf = async id => api(`/api/books/${id}/next-in-list`)
    const patchIt = (lid, iid, body) => api(`/api/lists/${lid}/items/${iid}`, body, 'PATCH')
    const finish = (id, on = true) => api(`/api/books/${id}/finished`, { on })
    const progressLine = async (id, name) => (await mcp('get_reading_progress', { book_id: id })).split('\n').find(x => x.includes(`「${name}」`)) ?? ''

    await check('#3 改用后读完原书（只查阅）：下一本是新主书，不跳到后面的书', async () => {
      const X = await mk('审查3甲', [{ bookId: ddj.id, backups: [{ bookId: nh.id, title: nh.title }] }, { bookId: gitPdf.id }])
      const [A] = X.items
      const r = await patchIt(X.id, A.id, { useBackup: { id: (await lv(X.id)).items[0].backups[0].id, old: 'reference' } })
      assert.equal(r.bookId, nh.id)
      await finish(ddj.id)
      const n = await nextOf(ddj.id)
      assert.equal(n.next?.bookId, nh.id, '只查阅的书读完，下一本是第一本没读完的主读（在它前面）：' + JSON.stringify(n))
      assert.match(await progressLine(ddj.id, '审查3甲'), /里的只查阅书（不计入书单进度），下一本《呐喊/)
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })
    await check('#3 没有后面的书时：没读完不说「书单读完」；主读都读完才算，且 listsDone 只在这时给', async () => {
      await finish(ddj.id, false); await finish(nh.id, false)
      const X = await mk('审查3乙', [{ bookId: ddj.id, backups: [{ bookId: nh.id, title: nh.title }] }])
      await patchIt(X.id, X.items[0].id, { useBackup: { id: (await lv(X.id)).items[0].backups[0].id, old: 'reference' } })
      await finish(ddj.id)
      let n = await nextOf(ddj.id)
      assert.equal(n.next?.bookId, nh.id)
      assert.equal(n.listsDone, undefined)
      await finish(nh.id)
      n = await nextOf(nh.id)
      assert.equal(n.next, null)
      assert.deepEqual(n.listsDone.map(x => x.name), ['审查3乙'])
      assert.match(await progressLine(nh.id, '审查3乙'), /第 1\/1 本，书单的主读都读完了/)
      const sum = (await api('/api/session-summary')).summary
      if (sum?.finishedNow && sum.bookId === nh.id) assert.deepEqual(sum.listsDone.map(x => x.name), ['审查3乙'])
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })
    await check('#3 主读往后找：后面没有了、前面还没读完 → 没有下一本，也不算书单读完', async () => {
      for (const b of [gitPdf, gitEpub]) await finish(b.id, false)
      const X = await mk('审查3丙', [{ bookId: gitPdf.id }, { bookId: gitEpub.id }])
      await finish(gitEpub.id)
      const n = await nextOf(gitEpub.id)
      assert.equal(n.next, null)
      assert.deepEqual(n.listsDone, [])
      const l = await lv(X.id)
      assert.equal(l.done, 1); assert.equal(l.count, 2)
      await api(`/api/lists/${X.id}`, null, 'DELETE')
      await finish(gitEpub.id, false)
    })
    await check('#3 只有只查阅条目的书单：主读数 0，不算读完；读完那本也不报书单读完', async () => {
      const X = await mk('审查3丁', [{ bookId: gw.id, role: 'reference' }])
      await finish(gw.id)
      const l = await lv(X.id)
      assert.equal(l.count, 0); assert.equal(l.nextItemId, null)
      const n = await nextOf(gw.id)
      assert.equal(n.next, null); assert.deepEqual(n.listsDone, [])
      assert.match(await progressLine(gw.id, '审查3丁'), /里的只查阅书（不计入书单进度）"/)
      await finish(gw.id, false)
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })
    await check('#3 读的是备选：下一本是第一本没读完的主读（不分前后，不推荐它替补的那一条）', async () => {
      const X = await mk('审查3戊', [{ bookId: gitPdf.id }, { bookId: ddj.id, backups: [{ bookId: gitEpub.id, title: gitEpub.title }] }, { bookId: nh.id }])
      await finish(ddj.id, false); await finish(nh.id, false)
      await finish(gitEpub.id)
      const n = await nextOf(gitEpub.id)
      assert.equal(n.next?.bookId, gitPdf.id, JSON.stringify(n))
      assert.match(await progressLine(gitEpub.id, '审查3戊'), /里《道德经[^》]*》的备选（还没改用，不计入书单进度），下一本《Git 图解入门》/)
      await finish(gitEpub.id, false)
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    await check('#9 备选不能和书单里别的条目重复：挂备选、加书时带备选、MCP 都拒绝；改用前再查一遍', async () => {
      const X = await mk('审查9', [{ bookId: ddj.id }, { bookId: nh.id }, { bookId: gitPdf.id, alts: [gitEpub.id] }, { part: { bookId: gw.id, from: 1, to: 1 } }])
      const [A] = X.items
      let r = await patchIt(X.id, A.id, { addBackup: { bookId: nh.id, title: nh.title } })
      assert.match(r.error, /第 2 条/)
      r = await patchIt(X.id, A.id, { addBackup: { bookId: gitEpub.id, title: gitEpub.title } })
      assert.match(r.error, /第 3 条/, '和别的条目的替换版本重复')
      r = await patchIt(X.id, A.id, { addBackup: { part: { bookId: gw.id, from: 1, to: 1 } } })
      assert.match(r.error, /第 4 条/, '和同一段分册重复')
      const add = await api(`/api/lists/${X.id}/items`, { title: '新加的一本', backups: [{ bookId: ddj.id, title: ddj.title }] })
      assert.equal(add.added[0].backups, undefined); assert.match(add.errors[0], /第 1 条/)
      const out = await mcp('save_reading_list', { list_id: X.id, edit_items: [{ item_id: A.id, add_backups: [{ title: nh.title, book_id: nh.id }] }] })
      assert.match(out, /没做成的[^\n]*第 2 条/)
      // 先挂上一本书单里还没有的，再把它作为一条加进书单：改用时拦住
      r = await patchIt(X.id, A.id, { addBackup: { title: '后来成了一条的书' } })
      assert.equal(r.backups.length, 1)
      await api(`/api/lists/${X.id}/items`, { title: '后来成了一条的书' })
      r = await patchIt(X.id, A.id, { useBackup: { id: r.backups[0].id } })
      assert.match(r.error, /已经是书单里的第 \d 条/)
      assert.equal((await lv(X.id)).items[0].bookId, ddj.id, '没改用')
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    await check('#10 分册退成备选后继续读：计时、读完照记（换回后就是读完），备选期间不报读完', async () => {
      await finish(gw.id, false)
      const X = await mk('审查10', [{ title: '前赤壁赋', part: { bookId: gw.id, from: 3, to: 3 }, backups: [{ title: '一本备选书' }] }])
      const [A] = X.items
      await patchIt(X.id, A.id, { useBackup: { id: (await lv(X.id)).items[0].backups[0].id } })
      const sp = await stamp(gw.id)   // 这本书前面开过第 2 遍，进度要带上是哪一遍
      let r = await progress(gw.id, 3, { secEnd: 0.5, ...sp })
      r = await progress(gw.id, 3, { secEnd: 1, activeSeconds: 120, ...sp })
      assert.equal(r.partsDone, undefined, '备选期间不报分册读完：' + JSON.stringify(r.partsDone))
      const raw = (await rawShelf(X.id)).lists.find(l => l.id === X.id).items[0].backups.find(b => b.part)
      const run = Object.values(raw.part.runs ?? {})[0]
      assert.ok(run?.active >= 120 && run.done, '备选分册的 runs 照记：' + JSON.stringify(raw.part.runs))
      await patchIt(X.id, A.id, { undoSwap: true })
      const it = (await lv(X.id)).items[0]
      assert.ok(it.part); assert.equal(it.status, 'finished', '换回后这一段是读完的')
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    await check('#11 撤销只回存当前字段：已经去掉的替换版本 / 分册不会从旧快照里回来', async () => {
      const X = await mk('审查11', [{ bookId: ddj.id, alts: [gitPdf.id], backups: [{ bookId: nh.id, title: nh.title }] }])
      const [A] = X.items
      let l = await lv(X.id)
      await patchIt(X.id, A.id, { useBackup: { id: l.items[0].backups[0].id } })   // 改用 B，A 留作备选（带着替换版 F）
      l = await lv(X.id)
      await patchIt(X.id, A.id, { useBackup: { id: l.items[0].backups.find(b => b.bookId === ddj.id).id } })   // 再改回 A
      await patchIt(X.id, A.id, { removeAlt: gitPdf.id })   // 去掉 A 的替换版 F
      await patchIt(X.id, A.id, { undoSwap: true })   // 撤销最近一次：A 回到备选
      l = await lv(X.id)
      const a = l.items[0].backups.find(b => b.bookId === ddj.id)
      assert.ok(a); assert.equal(a.alts, undefined, '去掉的替换版本不该回来：' + JSON.stringify(a.alts))
      // 分册：改用后把原来那本从分册改回整本，再撤销，part 不回来
      const Y = await mk('审查11分册', [{ title: '前赤壁赋', part: { bookId: gw.id, from: 3, to: 3 }, backups: [{ title: '另一本' }] }])
      const [P] = Y.items
      let m = await lv(Y.id)
      await patchIt(Y.id, P.id, { useBackup: { id: m.items[0].backups[0].id } })
      m = await lv(Y.id)
      await patchIt(Y.id, P.id, { useBackup: { id: m.items[0].backups.find(b => b.part).id } })
      await patchIt(Y.id, P.id, { part: null })
      await patchIt(Y.id, P.id, { undoSwap: true })
      m = await lv(Y.id)
      assert.ok(m.items[0].backups.every(b => !b.part), '改回整本后撤销，分册不该回来')
      await api(`/api/lists/${X.id}`, null, 'DELETE'); await api(`/api/lists/${Y.id}`, null, 'DELETE')
    })

    await check('#12 移出成单独一条的原书后来又改用过：撤销上一层先提示，不换错书；按顺序撤销后复原', async () => {
      const X = await mk('审查12', [{ bookId: ddj.id, backups: [{ bookId: nh.id, title: nh.title }] }])
      const [A] = X.items
      let l = await lv(X.id)
      await patchIt(X.id, A.id, { useBackup: { id: l.items[0].backups[0].id, old: 'reference' } })   // A → B，A 成了只查阅的一条 M
      l = await lv(X.id)
      const M = l.items[1]
      assert.equal(M.bookId, ddj.id)
      await patchIt(X.id, M.id, { addBackup: { bookId: gitPdf.id, title: gitPdf.title } })
      l = await lv(X.id)
      await patchIt(X.id, M.id, { useBackup: { id: l.items[1].backups[0].id } })   // M：A → C
      const r = await patchIt(X.id, A.id, { undoSwap: true })
      assert.match(r.error, /先在那一条上点「换回」/)
      l = await lv(X.id)
      assert.equal(l.items[0].bookId, nh.id, '没动'); assert.equal(l.items[1].bookId, gitPdf.id)
      await patchIt(X.id, M.id, { undoSwap: true })
      await patchIt(X.id, A.id, { undoSwap: true })
      l = await lv(X.id)
      assert.equal(l.items.length, 1); assert.equal(l.items[0].bookId, ddj.id)
      assert.deepEqual(l.items[0].backups.map(b => b.bookId).sort(), [gitPdf.id, nh.id].sort(), 'M 上挂的备选跟着回来')
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    await check('#14 改备选书名：重新对书库，空名、和主书 / 别的备选 / 别的条目重复都拒绝（MCP 同样）', async () => {
      const X = await mk('审查14', [{ bookId: ddj.id, backups: [{ title: '甲书' }, { title: '乙书' }] }, { bookId: gitPdf.id }])
      const [A] = X.items
      const bks = (await lv(X.id)).items[0].backups
      const ed = (title, id = bks[0].id) => patchIt(X.id, A.id, { editBackup: { id, title } })
      assert.ok((await ed(ddj.title)).error, '和主书重复')
      assert.ok((await ed('乙书')).error, '和别的备选重复')
      assert.match((await ed(gitPdf.title)).error, /第 2 条/, '和别的条目重复')
      assert.ok((await ed('  ')).error, '空书名')
      const ok = await ed(gitEpub.title)   // 《呐喊》书库里有同名两版，对不上是对的；换一本名字唯一的
      assert.equal(ok.backups[0].bookId, gitEpub.id, '重新对上书库')
      const out = await mcp('save_reading_list', { list_id: X.id, edit_items: [{ item_id: A.id, edit_backups: [{ backup_id: bks[1].id, title: ddj.title }] }] })
      assert.match(out, /没做成的/)
      assert.equal((await lv(X.id)).items[0].backups[1].title, '乙书')
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    await check('#15 备选的替换版本也认得出是备选', async () => {
      const X = await mk('审查15', [{ title: '书库里没有的主书', backups: [{ bookId: ddj.id, title: ddj.title, alts: [gitPdf.id] }] }])
      const out = await mcp('get_reading_progress', { book_id: gitPdf.id })
      assert.match(out, /书单「审查15」里《书库里没有的主书》的备选/)
      await api(`/api/lists/${X.id}`, null, 'DELETE')
    })

    // ---------- 界面（本机 Chrome）----------
    const { default: puppeteer } = await import('puppeteer-core')
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, defaultViewport: { width: 1280, height: 900 } })
    try {
      const page = await browser.newPage()
      const errs = []
      page.on('pageerror', e => errs.push(e.message))
      const open = async (id, lang = 'zh-CN', width = 1280) => {
        await page.setViewport({ width, height: 900 })
        await page.goto(`${base}/lists.html`, { waitUntil: 'domcontentloaded' })
        await page.evaluate(l => localStorage.setItem('moread.lang', l), lang)
        await page.goto(`${base}/lists.html?id=${id}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('#main .item, #main .empty')
        await new Promise(r => setTimeout(r, 300))
      }
      const wait = () => new Promise(r => setTimeout(r, 700))
      const setVal = (sel, v) => page.$eval(sel, (el, v) => { el.value = v }, v)

      await check('#2 编辑时添加 / 去掉备选、添加替换版本，不丢没保存的身份、说明、备选备注', async () => {
        const X = await mk('审查2', [{ bookId: ddj.id, note: '旧说明', backups: [{ title: '甲书', note: '旧备注' }, { title: '丙书' }] }])
        const [A] = X.items
        await open(X.id)
        await page.click(`[data-edit="${A.id}"]`); await wait()
        await page.click('input[name=iRole][value=optional]')
        await setVal('#iNote', '新说明')
        const bkId = (await lv(X.id)).items[0].backups[0].id
        await setVal(`[data-bknote="${bkId}"]`, '新备注')
        await setVal('#eBkTitle', '乙书')
        await page.click(`[data-addbk="${A.id}"]`); await wait()
        const state = () => page.evaluate(id => ({ role: document.querySelector('input[name=iRole]:checked')?.value, note: document.querySelector('#iNote')?.value, bk: document.querySelector(`[data-bknote="${id}"]`)?.value, newBk: document.querySelector('#eBkTitle')?.value }), bkId)
        let st = await state()
        assert.deepEqual(st, { role: 'optional', note: '新说明', bk: '新备注', newBk: '' }, '添加备选后：' + JSON.stringify(st))
        assert.equal((await lv(X.id)).items[0].backups.length, 3)
        // 去掉一本备选
        const drop = (await lv(X.id)).items[0].backups.find(b => b.title === '丙书').id
        await page.click(`[data-unbk="${A.id}"][data-bk="${drop}"]`); await wait()
        st = await state()
        assert.deepEqual([st.role, st.note, st.bk], ['optional', '新说明', '新备注'], '去掉备选后：' + JSON.stringify(st))
        // 添加替换版本
        await page.select('#altBook', gitPdf.id)
        await page.click(`[data-addalt="${A.id}"]`); await wait()
        st = await state()
        assert.deepEqual([st.role, st.note, st.bk], ['optional', '新说明', '新备注'], '添加替换后：' + JSON.stringify(st))
        await page.click(`[data-saveitem="${A.id}"]`); await wait()
        const it = (await lv(X.id)).items[0]
        assert.equal(it.role, 'optional'); assert.equal(it.note, '新说明'); assert.equal(it.backups.find(b => b.id === bkId).note, '新备注')
        assert.deepEqual(it.alts.map(a => a.bookId), [gitPdf.id])
        await api(`/api/lists/${X.id}`, null, 'DELETE')
      })

      await check('#4 改用面板：120 字母书名、1000 字备注，英文界面 1280 / 800 宽都不撑宽', async () => {
        const long = c => c.repeat(120)
        const X = await mk('审查4', [{ title: long('A'), note: 'n'.repeat(1000), backups: [{ title: long('B'), note: 'x'.repeat(1000) }] }])
        for (const w of [1280, 800]) {
          await open(X.id, 'en', w)
          await page.click('[data-use]'); await new Promise(r => setTimeout(r, 300))
          assert.ok(await page.$('.swapbox'), '面板打开了')
          const [sw, iw] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
          assert.ok(sw <= iw, `${w} 宽下页面宽 ${sw} > ${iw}`)
        }
        await api(`/api/lists/${X.id}`, null, 'DELETE')
      })
      assert.deepEqual(errs, [], '页面没有脚本错误')
    } finally { await browser.close() }
  }

  console.log(`\n全部通过（${ok} 项）`)
} catch (e) {
  console.error(e)
  console.error('\n--- 服务日志 ---\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  server.kill()
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
