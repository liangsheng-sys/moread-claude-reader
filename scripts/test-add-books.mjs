// 加书任务自检（1.8，server/add-books.js）：选文件后本机复制、上传、取消、.part 清理、加书期间挂起解析。
// 在演示数据的临时副本上起测试服务，选文件窗口用 MOREAD_TEST_ADD_PATHS=@文件 注入假路径（不真弹窗），不碰 data/ 和真实书库。
//   node scripts/test-add-books.mjs          端口默认 18883（MOREAD_TEST_PORT 可改），绝不用 8848
//   MOREAD_TEST_WORK=<目录>                   临时目录放在哪（默认系统临时目录）
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { childJobs } from '../server/child-job.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18883)
if (port === 8848) throw new Error('别用 8848')
const parent = process.env.MOREAD_TEST_WORK || os.tmpdir()
fs.mkdirSync(parent, { recursive: true })
const work = fs.mkdtempSync(path.join(parent, 'moread-add-'))
const demo = path.join(work, 'demo')
execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), demo, '--lang', 'zh'], { stdio: 'ignore' })
const dataDir = path.join(demo, 'data'), libDir = path.join(demo, 'library')
const src = path.join(work, 'src')            // 「用户电脑上别处」的文件
fs.mkdirSync(src)
const pickFile = path.join(work, 'pick.txt')  // 选文件窗口「选中」的路径
const pick = paths => fs.writeFileSync(pickFile, paths.join('\n') || '-')
const base = `http://127.0.0.1:${port}`
const sleep = ms => new Promise(r => setTimeout(r, ms))

let server, log = ''
async function start(extra = {}) {
  if (await fetch(`${base}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
  log = ''
  server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port),
      MOREAD_TEST_ADD_PATHS: '@' + pickFile, MOREAD_TEST_ADD_GRACE: '600', MOREAD_TEST_COPY_CHUNK: String(256 * 1024), ...extra,
    },
  })
  server.stdout.on('data', d => { log += d })
  server.stderr.on('data', d => { log += d })
  for (let i = 0; ; i++) {
    try { const r = await fetch(`${base}/api/books`); if (r.ok && (await r.json()).books.every(b => ['ready', 'embedding', 'error'].includes(b.status.stage))) break } catch {}
    if (i > 150) throw new Error('测试服务没起来：\n' + log)
    await sleep(200)
  }
}
async function stop() {
  if (!server) return
  const s = server
  server = null
  const gone = new Promise(r => s.once('exit', r))
  s.kill()
  await gone
  await sleep(300)
}

const json = async (p, body) => {
  const r = await fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ...(await r.json().catch(() => ({}))), httpStatus: r.status }
}
const books = async () => (await (await fetch(base + '/api/books')).json()).books
const state = () => json('/api/library/add')
const cancel = id => json('/api/library/add/cancel', id == null ? {} : { id })
async function until(fn, what, ms = 20000) {
  const t = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t > ms) throw new Error('等太久：' + what)
    await sleep(100)
  }
}
const idle = () => until(async () => !(await state()).active, '加书任务做完')
const released = () => until(async () => !(await state()).held, '解析放开')
const parts = dir => {
  const out = []
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith('.part')) out.push(f) } }
  walk(dir)
  return out
}
const mkTxt = (name, text) => { const f = path.join(src, name); fs.writeFileSync(f, text); return f }
const mkBig = (name, mb) => { const f = path.join(src, name); const fd = fs.openSync(f, 'w'); const buf = Buffer.alloc(1 << 20, 'a'); for (let i = 0; i < mb; i++) fs.writeSync(fd, buf); fs.closeSync(fd); return f }
const bookByFile = async file => (await books()).find(b => path.resolve(b.path) === path.resolve(file))

let ok = 0
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }

try {
  const idsBefore = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(dataDir, 'paths.json'), 'utf8'))).map(([rel, v]) => [rel, v.id]))
  // .part 残留：一个属于已经不在的进程（该清），一个不是我们的格式（不动）
  const stale = path.join(libDir, '哲学', '.upload-99999999-1-abc.part')
  fs.writeFileSync(stale, 'x')
  const other = path.join(libDir, '哲学', 'keep.part')
  fs.writeFileSync(other, 'x')
  await start()

  console.log('启动')
  await check('上次没写完的 .part 启动时清掉，别的文件不动', async () => {
    assert.ok(!fs.existsSync(stale))
    assert.ok(fs.existsSync(other))
    fs.rmSync(other)
  })

  console.log('选文件后本机复制')
  const a = mkTxt('甲书.txt', '第一章\n\n这是甲书的正文，用来测试从本机复制加书。'.repeat(20))
  const b = mkTxt('乙书.md', '# 乙书\n\n正文。'.repeat(30))
  const bad = mkTxt('不是书.exe', 'MZ')
  await check('选中两本 + 一个不支持的：两本复制进分类、不支持的报错；书出现在书库里', async () => {
    pick([a, b, bad])
    const r = await json('/api/library/add/pick', { category: '文学' })
    assert.equal(r.httpStatus, 200, JSON.stringify(r))
    assert.equal(r.picked, 3)
    await idle()
    const items = (await state()).items
    assert.equal(items.find(x => x.name === '甲书.txt').state, 'added')
    assert.equal(items.find(x => x.name === '乙书.md').state, 'added')
    assert.equal(items.find(x => x.name === '不是书.exe').state, 'failed')
    assert.equal(fs.readFileSync(path.join(libDir, '文学', '甲书.txt'), 'utf8'), fs.readFileSync(a, 'utf8'))
    assert.ok(!fs.existsSync(path.join(libDir, '文学', '不是书.exe')))
    assert.ok(await bookByFile(path.join(libDir, '文学', '甲书.txt')), '甲书在书库里')
    assert.deepEqual(parts(libDir), [])
  })
  await check('同名同大小跳过，同名不同大小加序号', async () => {
    const a2dir = path.join(src, 'other'); fs.mkdirSync(a2dir)
    const a2 = path.join(a2dir, '甲书.txt'); fs.writeFileSync(a2, '不一样的甲书，长度也不一样。')
    pick([a, a2])
    await json('/api/library/add/pick', { category: '文学' })
    await idle()
    const items = (await state()).items.slice(-2)
    assert.equal(items[0].state, 'exists')
    assert.equal(items[1].state, 'renamed')
    assert.equal(items[1].finalName, '甲书 (2).txt')
    assert.equal(fs.readFileSync(path.join(libDir, '文学', '甲书 (2).txt'), 'utf8'), '不一样的甲书，长度也不一样。')
  })
  await check('分类不合法、用户取消选文件：不加东西', async () => {
    assert.equal((await json('/api/library/add/pick', { category: '../外面' })).httpStatus, 400)
    assert.equal((await json('/api/library/add/pick', { category: '没有这个分类' })).httpStatus, 400)
    pick([])
    const n = (await state()).items.length
    const r = await json('/api/library/add/pick', { category: '' })
    assert.equal(r.picked, 0)
    assert.equal((await state()).items.length, n)
  })
  await check('浏览器传不进源路径：pick 不认 body 里的 paths', async () => {
    pick([])
    const r = await json('/api/library/add/pick', { category: '', paths: [a], files: [a] })
    assert.equal(r.picked, 0)
    assert.ok(!fs.existsSync(path.join(libDir, '甲书.txt')))
  })
  await check('加完后（等一会儿）才统一解析，书变成可读', async () => {
    await released()
    await until(async () => (await bookByFile(path.join(libDir, '文学', '甲书.txt')))?.status.stage === 'ready', '甲书解析完', 60000)
  })

  await stop()
  // 慢速复制：每块 256KB 之后等 80ms
  await start({ MOREAD_TEST_COPY_DELAY: '80' })
  console.log('取消、离开页面、加书期间不解析')
  const slow1 = mkBig('慢一.pdf', 8), slow2 = mkBig('慢二.pdf', 8), slow3 = mkBig('慢三.pdf', 8)
  const quick = mkTxt('丙书.txt', '丙书的正文。'.repeat(50))
  await check('复制中取消单个：.part 删掉、目标没有、后面的照常', async () => {
    pick([slow1, quick])
    await json('/api/library/add/pick', { category: '' })
    const it = await until(async () => (await state()).items.find(x => x.name === '慢一.pdf' && x.state === 'copying' && x.done > 0), '开始复制')
    assert.equal(parts(libDir).length, 1, '复制中有一个 .part')
    assert.equal((await cancel(it.id)).cancelled, 1)
    await idle()
    const items = (await state()).items
    assert.equal(items.find(x => x.id === it.id).state, 'cancelled')
    assert.equal(items.find(x => x.name === '丙书.txt').state, 'added')
    assert.ok(!fs.existsSync(path.join(libDir, '慢一.pdf')))
    assert.deepEqual(parts(libDir), [])
  })
  await check('加书期间不解析：先加进来的书排着队，复制全部完成后才解析', async () => {
    await released()
    const quick2 = mkTxt('丁书.txt', '丁书的正文。'.repeat(50))
    pick([quick2, slow2])
    await json('/api/library/add/pick', { category: '' })
    await until(async () => (await state()).items.find(x => x.name === '丁书.txt')?.state === 'added', '丁书复制完')
    const st = await state()
    assert.equal(st.held, true, '复制还没完：解析挂起')
    const ding = await until(() => bookByFile(path.join(libDir, '丁书.txt')), '丁书出现在书库')
    assert.equal(ding.status.stage, 'queued', '丁书排着队，没开始解析')
    await sleep(1500)
    assert.equal((await bookByFile(path.join(libDir, '丁书.txt'))).status.stage, 'queued', '过了一会儿还在排队')
    await idle()
    await released()
    await until(async () => (await bookByFile(path.join(libDir, '丁书.txt'))).status.stage === 'ready', '全部加完后丁书解析完', 60000)
  })
  await check('全部取消：排队的和复制中的都取消，不留 .part', async () => {
    const s4 = mkBig('慢四.pdf', 8)
    pick([slow1, slow3, s4])
    await json('/api/library/add/pick', { category: '哲学' })
    await until(async () => (await state()).items.some(x => x.state === 'copying' && x.done > 0), '开始复制')
    const r = await cancel(null)
    assert.equal(r.cancelled, 3)
    await idle()
    const last = (await state()).items.slice(-3)
    assert.deepEqual(last.map(x => x.state), ['cancelled', 'cancelled', 'cancelled'])
    assert.deepEqual(parts(libDir), [])
    for (const n of ['慢一.pdf', '慢三.pdf', '慢四.pdf']) assert.ok(!fs.existsSync(path.join(libDir, '哲学', n)))
  })
  await check('离开页面（关掉推送连接）任务照常做完；推送里有进度', async () => {
    const got = []
    const req = http.get(`${base}/api/events`, res => {
      res.setEncoding('utf8')
      res.on('data', d => { for (const m of d.matchAll(/^data: (.+)$/gm)) { try { const e = JSON.parse(m[1]); if (e.type === 'add') got.push(e) } catch {} } })
    })
    await sleep(200)
    pick([slow3])
    await json('/api/library/add/pick', { category: '' })
    await until(async () => got.some(e => e.items.some(x => x.name === '慢三.pdf' && x.state === 'copying' && x.done > 0)), '推送里有复制进度')
    req.destroy()   // 页面关掉了
    await idle()
    assert.equal((await state()).items.at(-1).state, 'added')
    assert.equal(fs.statSync(path.join(libDir, '慢三.pdf')).size, 8 << 20)
  })

  await stop()
  await start()
  console.log('大文件、上传')
  await check('复制一个 300MB 的文件时，书库接口照常及时响应（每次 < 500ms）', async () => {
    const big = mkBig('大书.pdf', 300)
    pick([big])
    await json('/api/library/add/pick', { category: '' })
    let max = 0, n = 0
    while ((await state()).active) {
      const t = Date.now()
      await books()
      max = Math.max(max, Date.now() - t); n++
      await sleep(50)
    }
    console.log(`    （复制期间请求 ${n} 次，最慢 ${max}ms）`)
    assert.ok(max < 500, `最慢 ${max}ms`)
    assert.equal(fs.statSync(path.join(libDir, '大书.pdf')).size, 300 << 20)
    fs.rmSync(big)
  })
  const uploadRaw = (name, total, { onOpen } = {}) => new Promise(resolve => {
    const req = http.request(`${base}/api/library/upload?name=${encodeURIComponent(name)}&category=&client=t${Date.now()}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': total } }, res => {
      let body = ''
      res.on('data', d => { body += d })
      res.on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('error', e => resolve({ error: e.code ?? e.message }))
    onOpen?.(req)
  })
  await check('上传中浏览器取消（xhr.abort）：服务端删 .part、任务记为已取消', async () => {
    let req
    const p = uploadRaw('上传一.pdf', 4 << 20, { onOpen: r => { req = r; r.write(Buffer.alloc(1 << 20, 'b')) } })
    const it = await until(async () => (await state()).items.find(x => x.name === '上传一.pdf' && x.done > 0), '服务端收到一部分')
    assert.equal(it.state, 'uploading')
    assert.equal((await state()).held, true, '上传期间解析挂起')
    assert.equal(parts(libDir).length, 1)
    req.destroy()
    await p
    await until(async () => (await state()).items.find(x => x.id === it.id).state === 'cancelled', '记为已取消')
    assert.deepEqual(parts(libDir), [])
    assert.ok(!fs.existsSync(path.join(libDir, '上传一.pdf')))
  })
  await check('上传中在别的页面点取消：服务端断开请求、删 .part', async () => {
    let req
    const p = uploadRaw('上传二.pdf', 4 << 20, { onOpen: r => { req = r; r.write(Buffer.alloc(1 << 20, 'c')) } })
    const it = await until(async () => (await state()).items.find(x => x.name === '上传二.pdf' && x.done > 0), '服务端收到一部分')
    assert.equal((await cancel(it.id)).cancelled, 1)
    const r = await p
    assert.ok(r.error || r.status === 499, JSON.stringify(r))
    await until(async () => (await state()).items.find(x => x.id === it.id).state === 'cancelled', '记为已取消')
    assert.deepEqual(parts(libDir), [])
    req.destroy()
  })
  await check('上传完整的：加入书库，和以前一样返回 status / name', async () => {
    const r = await fetch(`${base}/api/library/upload?name=${encodeURIComponent('上传三.txt')}&category=${encodeURIComponent('文学')}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: '上传的正文。'.repeat(40) })
    const j = await r.json()
    assert.equal(r.status, 200)
    assert.equal(j.status, 'added')
    assert.equal(j.name, '上传三.txt')
    await idle()
    await released()
  })
  await check('清除已完成：只剩进行中的（没有）', async () => {
    const r = await json('/api/library/add/clear', {})
    assert.deepEqual(r.items, [])
  })
  await check('已有书的 id 一个都没变', async () => {
    const now = JSON.parse(fs.readFileSync(path.join(dataDir, 'paths.json'), 'utf8'))
    for (const [rel, id] of idsBefore) assert.equal(now[rel]?.id, id, rel)
    const all = await books()
    for (const [rel, id] of idsBefore) assert.ok(all.some(b => b.id === id), rel)
  })
  // 界面：真开一次书库页（本机没有 Chrome 就跳过）
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  if (!fs.existsSync(chrome)) console.log('  - 没找到 Chrome，跳过界面检查')
  else {
    await stop()
    // 前面造的几本假 PDF（全是同一个字母）pdf.js 要翻很久才认输，先拿掉，免得占着解析队列
    for (const n of ['大书.pdf', '慢二.pdf', '慢三.pdf']) fs.rmSync(path.join(libDir, n), { force: true })
    await start({ MOREAD_TEST_COPY_DELAY: '80' })
    console.log('界面')
    const { default: puppeteer } = await import('puppeteer-core')
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true, defaultViewport: { width: 1300, height: 900 } })
    try {
      const page = await browser.newPage()
      const errs = []
      page.on('pageerror', e => errs.push(e.message))
      const text = sel => page.$eval(sel, e => e.textContent).catch(() => '')
      const itemOf = async name => (await state()).items.find(x => x.name === name)
      const openPanel = async () => {
        await page.waitForSelector('#grid .book')
        if (await page.$eval('#add', e => e.hidden)) await page.click('#addBtn')
        await page.waitForSelector('#addPick:not([disabled])')
      }
      await check('书库页点「选择文件…」：列表有进度，点 × 能取消，「全部取消」也行', async () => {
        await page.goto(base + '/')
        await openPanel()
        pick([mkBig('界面一.pdf', 8), mkBig('界面二.pdf', 8), mkBig('界面三.pdf', 8)])
        await page.click('#addPick')
        await until(async () => /复制中 \d+%/.test(await text('#addJobs')), '列表里出现复制进度')
        const id = (await itemOf('界面一.pdf')).id
        await page.click('[data-cancel="' + id + '"]')
        await until(async () => (await itemOf('界面一.pdf')).state === 'cancelled', '× 取消')
        await until(async () => (await itemOf('界面二.pdf')).state === 'copying', '下一本接着复制')
        await page.click('[data-cancel-all]')
        await idle()
        await until(async () => (await page.$$('[data-cancel]')).length === 0, '列表里没有进行中的')
        assert.equal((await itemOf('界面三.pdf')).state, 'cancelled')
        assert.deepEqual(parts(libDir), [])
      })
      await check('换到设置页：任务继续，顶栏有进度、点了回书库页', async () => {
        await page.goto(base + '/')
        await openPanel()
        pick([mkBig('界面四.pdf', 12)])
        await page.click('#addPick')
        await until(async () => (await state()).active, '开始复制')
        await page.goto(base + '/settings.html')
        await page.waitForSelector('.add-pill')
        assert.match(await text('.add-pill'), /加书/)
        assert.equal(await page.$eval('.add-pill', e => e.getAttribute('href')), '/#add')
        await idle()
        assert.equal((await itemOf('界面四.pdf')).state, 'added')
        assert.equal(fs.statSync(path.join(libDir, '界面四.pdf')).size, 12 << 20)
        await until(async () => /加书完成/.test(await text('.add-pill')), '顶栏显示加完了')
      })
      await check('拖进来的文件上传：离开页面会提醒，点 × 取消、全部取消', async () => {
        await page.goto(base + '/')
        await openPanel()
        const cdp = await page.createCDPSession()
        await cdp.send('Network.enable')
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 1 << 20 })
        const input = await page.$('#addFiles')
        await input.uploadFile(mkBig('上传界面.pdf', 20), mkBig('上传界面二.pdf', 20))
        const it = await until(async () => { const x = await itemOf('上传界面.pdf'); return x?.state === 'uploading' && x }, '开始上传')
        await page.waitForSelector('[data-cancel="' + it.id + '"]')
        let asked = null
        page.once('dialog', d => { asked = d.type(); d.dismiss() })
        await page.evaluate(() => { setTimeout(() => { location.href = '/settings.html' }, 0) })
        await until(() => asked, '离开提醒')
        assert.equal(asked, 'beforeunload')
        await page.click('[data-cancel="' + it.id + '"]')
        await until(async () => (await itemOf('上传界面.pdf')).state === 'cancelled', '取消上传')
        await until(async () => (await itemOf('上传界面二.pdf'))?.state === 'uploading', '下一本接着传')
        await page.click('[data-cancel-all]')
        await idle()
        assert.deepEqual(parts(libDir), [])
        assert.ok(!fs.existsSync(path.join(libDir, '上传界面.pdf')))
      })
      await check('页面没有脚本错误', async () => assert.deepEqual(errs, []))
    } finally { await browser.close() }
    await stop()
    fs.rmSync(path.join(libDir, '界面四.pdf'), { force: true })
    await start()
  }

  await check('解析在子进程里：解析 / 建索引时服务照常响应（书库接口每次 < 1s）', async () => {
    // 造一本 400 页的 PDF（每页一行字），加进来后量解析、建索引期间的响应
    const pages = 400
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    for (let i = 0; i < pages; i++) {
      const text = `BT /F1 12 Tf 72 720 Td (Page ${i + 1} ${'lorem ipsum dolor sit amet '.repeat(8)}) Tj ET`
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`)
      objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`)
    }
    let pdf = '%PDF-1.4\n'
    const offs = []
    objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
    const xref = pdf.length
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
    const f = path.join(src, '四百页.pdf')
    fs.writeFileSync(f, pdf)
    pick([f])
    await json('/api/library/add/pick', { category: '' })
    await idle()
    let max = 0, saw = new Set()
    for (const t0 = Date.now(); Date.now() - t0 < 120000;) {
      const t = Date.now()
      const b = await bookByFile(path.join(libDir, '四百页.pdf'))
      max = Math.max(max, Date.now() - t)
      if (b) saw.add(b.status.stage)
      // 关闭向量时不会出现 vectors 或 vectorError。继续等两分钟会等到解析进程正常退出。
      if (b?.status.stage === 'ready' && (process.env.MOREAD_NO_EMBEDDING === '1' || b.status.vectors || b.status.vectorError)) break
      await sleep(100)
    }
    console.log(`    （经历 ${[...saw].join(' → ')}，最慢 ${max}ms）`)
    assert.ok(saw.has('ready'), '解析完了')
    assert.ok(max < 1000, `最慢 ${max}ms`)
  })

  await check('解析的子进程中途崩掉：服务没事，自动重来一次，书照样能读', async () => {
    const f = mkTxt('戊书.txt', '戊书的正文，写长一点。\n'.repeat(200000))
    const kids = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${server.pid}" | Where-Object { $_.CommandLine -like '*book-worker*' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' }).split(/\s+/).filter(Boolean).map(Number)
    const old = kids()
    assert.equal(old.length, 1, '上一本解析完，子进程还在待命')
    pick([f])
    await json('/api/library/add/pick', { category: '' })
    await until(async () => (await bookByFile(path.join(libDir, '戊书.txt')))?.status.stage === 'extracting', '开始解析')
    process.kill(old[0])
    await until(async () => (await bookByFile(path.join(libDir, '戊书.txt'))).status.stage !== 'extracting', '重来一次后解析完', 60000)
    const st = (await bookByFile(path.join(libDir, '戊书.txt'))).status
    assert.ok(['ready', 'embedding'].includes(st.stage), JSON.stringify(st))
    assert.notDeepEqual(kids(), old)
  })

  await check('子进程卡死：到时杀掉、这件报错，后面排队的照常做', async () => {
    const w = path.join(work, 'hang-worker.mjs')
    fs.writeFileSync(w, `import { serveJobs } from ${JSON.stringify(new URL('../server/child-job.js', import.meta.url).href)}\nserveJobs(j => j === 'hang' ? new Promise(() => {}) : j + 1)`)
    const run = childJobs(pathToFileURL(w).href, { idleMs: 200 })
    const hung = run('hang', { timeoutMs: 1500 }), next = run(1, { timeoutMs: 10000 })
    await assert.rejects(hung, /超时/)
    assert.equal(await next, 2)
  })

  await check('复制途中原文件被改：不收，.part 清掉', async () => {
    await stop()
    await start({ MOREAD_TEST_COPY_DELAY: '100' })
    const f = mkBig('在变.txt', 6)
    pick([f])
    await json('/api/library/add/pick', { category: '' })
    await until(async () => (await state()).items.some(x => x.name === '在变.txt' && x.done > 0), '开始复制')
    fs.appendFileSync(f, '又写了一点')
    await idle()
    const it = (await state()).items.find(x => x.name === '在变.txt')
    assert.equal(it.state, 'failed', JSON.stringify(it))
    assert.ok(!fs.existsSync(path.join(libDir, '在变.txt')))
    assert.deepEqual(parts(libDir), [])
  })

  console.log(`\n全部通过（${ok} 项）`)
} catch (e) {
  console.error(e)
  console.error('\n--- 服务日志 ---\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  await stop().catch(() => {})
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
