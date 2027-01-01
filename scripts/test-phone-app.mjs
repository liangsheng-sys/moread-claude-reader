// 手机应用用到的网页部分自检：假的外壳（window.CCApp + 模拟 phone/…/Store.java 的「连得上取新的、连不上用存着的」），在电脑的 Chrome 里跑。
// 覆盖：音量键、藏系统栏、存书、断网打开、断网时的进度 / 批注 / 书签 / 留言 / 时长，连上后补发且不重复。
//   node scripts/test-phone-app.mjs [截图目录]     端口 18953（MOREAD_TEST_PORT 可改），绝不用 8848
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import puppeteer from 'puppeteer-core'

const root = path.resolve(import.meta.dirname, '..'), shots = process.argv[2]
const port = Number(process.env.MOREAD_TEST_PORT || 18953), rport = port + 1
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-app-')), data = path.join(tmp, 'data'), lib = path.join(tmp, 'library')
fs.mkdirSync(data); fs.mkdirSync(lib)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ remote: { enabled: true }, reminders: { enabled: false } }))
const ch = n => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${n}</title></head><body><h1>第${n}章</h1>${Array.from({ length: 40 }, (_, i) => `<p>${n}第${String(i).padStart(3, '0')}段，这一段是测试用的文字，写得长一点好让它占满几行，看看翻页对不对。</p>`).join('')}</body></html>`
fs.writeFileSync(path.join(lib, 'a.epub'), zipSync({
  mimetype: [strToU8('application/epub+zip'), { level: 0 }],
  'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  'c.opf': strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">app-test</dc:identifier><dc:title>应用测试书</dc:title><dc:language>zh</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
  'a.xhtml': strToU8(ch('甲')), 'b.xhtml': strToU8(ch('乙')),
}))

let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(80) } return null }
const main = `http://127.0.0.1:${port}`, gate = `http://127.0.0.1:${rport}`
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port), MOREAD_REMOTE_DIR: path.join(tmp, 'r'), MOREAD_TEST_REMOTE: path.join(root, 'scripts/fake-remote.mjs'), MOREAD_FAKE_REMOTE_PORT: String(rport) } })
let log = ''; for (const s of [server.stdout, server.stderr]) s.on('data', d => { log += d })
let browser
const watchdog = setTimeout(() => { console.log('✗ 超时', log.slice(-500)); browser?.close(); server.kill(); process.exit(1) }, 95000)
try {
  const book = await until(async () => (await (await fetch(`${gate}/api/books`)).json()).books.find(b => b.sectionCount), 40000)
  const B = `/api/books/${book.id}`, get = async p => (await fetch(main + B + p)).json()
  check('书目带文件大小', book.size === fs.statSync(path.join(lib, 'a.epub')).size)

  // ---------- 电脑那边：同一个编号只做一次；补发的时长记到当时 ----------
  const op = () => `t-${randomBytes(6).toString('hex')}`
  const send = (id, method, p, body) => fetch(gate + B + p, { method, headers: { 'Content-Type': 'application/json', 'X-Op-Id': id }, body: JSON.stringify(body) }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }))
  const one = op(), r1 = await send(one, 'POST', '/annotations', { section: 0, quote: '甲第001段', color: 'yellow' }), r2 = await send(one, 'POST', '/annotations', { section: 0, quote: '甲第001段', color: 'yellow' })
  check('同一个编号重发：只有一条，回答一样', r1.j.id === r2.j.id && (await get('/annotations')).length === 1)
  const yesterday = new Date(Date.now() - 86400000), day = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
  const t = op(); for (let i = 0; i < 2; i++) await send(t, 'POST', '/progress', { activeSeconds: 600, activeSection: 0, offlineAt: yesterday.toISOString() })
  await sleep(500)
  const st = () => JSON.parse(fs.readFileSync(path.join(data, 'books', book.id, 'state.json'), 'utf8'))
  check('补发的时长记到昨天、只记一次', st().readingLog[day] === 600 && st().readingHours[day][yesterday.getHours()] === 600 && !st().lastRun, JSON.stringify(st().readingLog))
  await send(op(), 'POST', '/progress', { activeSeconds: 30, offlineAt: '2099-01-01T00:00:00Z' }); await sleep(500)
  check('不合理的时间按现在记', !st().readingLog['2099-01-01'])
  await fetch(`${main}${B}/annotations/${r1.j.id}`, { method: 'DELETE' })

  // ---------- 页面 ----------
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const p = await browser.newPage(), errors = []
  p.on('pageerror', e => errors.push(e.message))
  await p.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  let offline = false, lostReply = false
  const store = new Map(), saved = {}, calls = []
  const KEEP = /^\/m\/|^\/[\w-]+\.(js|css|svg)$|^\/vendor\/|^\/locales\/|^\/api\/books(\/[\w-]+(\/(cover|annotations|messages|knowledge|lang|ocr|notes))?)?$|^\/api\/status$|^\/api\/m\/prefs$/
  await p.setRequestInterception(true)
  p.on('request', async r => {
    const u = new URL(r.url()), key = u.pathname
    if (u.origin !== gate) return r.continue()
    try {
      if (key.endsWith('/file') && saved[key.split('/')[3]]) return await r.respond({ status: 200, body: store.get(key).body, contentType: 'application/epub+zip' })
      if (r.method() === 'GET' && KEEP.test(key)) {
        if (!offline) {
          const res = await fetch(r.url()), body = Buffer.from(await res.arrayBuffer()), type = res.headers.get('content-type') ?? 'text/plain'
          if (res.ok) store.set(key, { body, type })
          return await r.respond({ status: res.status, body, contentType: type })
        }
        const had = store.get(key)
        return await r.respond(had ? { status: 200, body: had.body, contentType: had.type, headers: { 'X-CC-Offline': '1' } } : { status: 504, body: '{}', contentType: 'application/json', headers: { 'X-CC-Offline': '1' } })
      }
      if (offline) return await r.abort('internetdisconnected')
      if (lostReply && r.method() !== 'GET') { // 发到了，但回信丢了
        await fetch(r.url(), { method: r.method(), headers: { 'Content-Type': 'application/json', 'X-Op-Id': r.headers()['x-op-id'] ?? '', 'X-Op-Age': r.headers()['x-op-age'] ?? '' }, body: r.postData() }); return await r.abort('connectionreset')
      }
      await r.continue()
    } catch { /* 页面已经跳走 */ }
  })
  await p.exposeFunction('_native', async (name, ...a) => {
    calls.push([name, ...a])
    const tell = o => p.evaluate(o => window.onCCApp?.(o), o).catch(() => {})
    if (name === 'save') {
      const body = Buffer.from(await (await fetch(`${gate}/api/books/${a[0]}/file`)).arrayBuffer())
      store.set(`/api/books/${a[0]}/file`, { body }); saved[a[0]] = body.length
      await tell({ type: 'save', id: a[0], state: 'progress', n: 10, size: body.length }); await tell({ type: 'save', id: a[0], state: 'done', n: body.length, size: body.length })
    }
    if (name === 'unsave') { delete saved[a[0]]; await tell({ type: 'save', id: a[0], state: 'removed' }) }
  })
  const shell = async () => p.evaluateOnNewDocument(saved => {
    if (window !== top) return
    try { localStorage.setItem('m.tip', '1'); localStorage.setItem('moread.lang', 'zh-CN'); localStorage.setItem('moread.langReported', 'zh-CN') } catch {}
    const f = n => (...a) => { window._native(n, ...a) }
    window.CCApp = { info: () => JSON.stringify({ version: 1, insets: { t: 32, b: 0, kb: 0 }, saved }), volume: f('volume'), bars: f('bars'), save: f('save'), unsave: f('unsave'), metered: () => false }
  }, { ...saved })
  let shellId = (await shell()).identifier
  const goto = async url => { await p.removeScriptToEvaluateOnNewDocument(shellId); shellId = (await shell()).identifier; await p.goto(gate + url, { waitUntil: 'domcontentloaded' }) }
  const shot = async n => { if (shots) { await sleep(400); await p.screenshot({ path: path.join(shots, `${n}.png`) }) } }
  const open = async () => { await goto(`/m/reader.html?id=${book.id}`); return until(() => p.evaluate(() => document.querySelector('#wait').hidden && !!window.moreadViewer), 12000) }
  const pos = () => p.evaluate(() => window.moreadViewer().getPosition?.()?.fraction ?? document.querySelector('#pct').textContent)
  const box = () => p.evaluate(() => JSON.parse(localStorage.getItem('m.outbox') ?? '[]').map(o => o.kind))

  await goto('/m/')
  await p.waitForSelector('.bk')
  await p.click('#keep'); await p.waitForSelector('.sheet [data-id]')
  await shot('a1-存到手机')
  await p.evaluate(() => document.querySelector('.sheet [data-id]').click())
  check('书库里存到手机，封面有绿点', !!(await until(() => p.evaluate(() => !!document.querySelector('.bk .kept') && document.querySelector('.sheet small').textContent.includes('已用')))))
  await sleep(1500)
  check('要用到的程序文件都存下来了', ['/epub-view.js', '/vendor/foliate/paginator.js', '/m/reader.html', '/m/chat-history.js', '/m/annotation-list.js', '/m/jump-history.js', '/m/bookmarks.js', `${B}/annotations`].every(k => store.has(k)))

  // 断网，从头打开
  offline = true
  await goto('/m/')
  check('断网时书库照样打开，有提示', !!(await until(() => p.evaluate(() => !!document.querySelector('.bk') && document.querySelector('#net').textContent.includes('没连上')))))
  await shot('a2-断网书库')
  check('断网时打开存好的书', !!(await open()), await p.evaluate(() => document.querySelector('#wait').innerText))
  check('默认藏系统栏', calls.some(c => c[0] === 'bars' && c[1] === true))
  await shot('a3-断网阅读')

  // 音量键
  check('音量键默认关', calls.filter(c => c[0] === 'volume').every(c => c[1] === false))
  const p0 = await p.evaluate(() => document.querySelector('foliate-view').lastLocation.cfi)
  await p.evaluate(() => window.moreadKey(1))
  check('音量键翻到下一页', !!(await until(() => p.evaluate(c => document.querySelector('foliate-view').lastLocation.cfi !== c, p0))))
  await sleep(500)
  await p.evaluate(() => document.querySelector('[data-key=look]').click()); await p.waitForSelector('[data-vol="1"]')
  await p.evaluate(() => document.querySelector('[data-vol="1"]').click())
  check('打开音量键开关', calls.at(-1)[0] === 'volume' && calls.at(-1)[1] === true)
  await p.evaluate(() => document.querySelector('.sheet-body').scrollTo(0, 9999)); await shot('a4-显示')
  const p1 = await p.evaluate(() => { const c = document.querySelector('foliate-view').lastLocation.cfi; window.moreadKey(1); return c })
  await sleep(500)
  check('面板开着时音量键不翻页', p1 === await p.evaluate(() => document.querySelector('foliate-view').lastLocation.cfi))
  await p.evaluate(() => document.querySelector('.shade').click()); await sleep(400)

  // 断网时写东西
  const select = q => p.evaluate(q => {
    const { doc } = document.querySelector('foliate-view').renderer.getContents()[0], w = doc.createTreeWalker(doc.body, 4)
    for (let n; (n = w.nextNode());) { const i = n.nodeValue.indexOf(q); if (i >= 0) { const r = doc.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length); const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); return true } }
  }, q)
  const mark = async q => { await select(q); await p.waitForSelector('#sel [data-color]', { visible: true }); await p.evaluate(() => document.querySelector('#sel [data-color]').click()); await sleep(300) }
  await mark('甲第010段'); await mark('甲第011段'); await mark('甲第012段')
  const anns = () => p.evaluate(() => { document.querySelector('[data-key=ann]').click(); const r = [...document.querySelectorAll('.sheet [data-ann] .q')].map(e => e.textContent); document.querySelector('.shade').click(); return r })
  check('断网划线马上显示', (await anns()).length === 3); await sleep(400)
  // 其中一条改颜色、一条删掉再撤销、一条删掉
  const openAnn = async q => { await p.evaluate(() => document.querySelector('[data-key=ann]').click()); await p.evaluate(q => [...document.querySelectorAll('.sheet [data-ann]')].find(e => e.textContent.includes(q)).click(), q); await p.waitForSelector('.sheet[data-name=one] [data-del]'); await sleep(300) }
  await openAnn('甲第010段')
  await p.type('.sheet textarea', '暂时没写完')
  await p.evaluate(() => document.querySelector('.shade').click())
  await sleep(350)

  await openAnn('甲第011段'); await p.evaluate(() => { document.querySelector('.sheet textarea').value = '断网时的回复'; document.querySelector('.sheet .send').click() }); await sleep(400)
  await p.evaluate(() => document.querySelector('.shade').click()); await sleep(400)
  await openAnn('甲第012段'); await p.evaluate(() => document.querySelector('.sheet [data-del]').click()); await sleep(500)
  await p.evaluate(() => document.querySelector('#mark').click())
  await p.waitForSelector('#mark[aria-pressed=true]')
  await p.click('.m-toast button')
  await p.type('.bm-edit input', '断网书签')
  await p.click('.bm-edit [type=submit]')
  await p.waitForSelector('.bm-edit', { hidden: true })
  await sleep(350)
  await p.evaluate(() => document.querySelector('[data-key=chat]').click()); await p.waitForSelector('.sheet[data-name=chat] textarea')
  await p.evaluate(() => { document.querySelector('.sheet textarea').value = '断网时的留言'; document.querySelector('.sheet .send').click() }); await sleep(400)
  check('断网留言显示在对话里，说明连上后再发', await p.evaluate(() => document.querySelector('.sheet-body').textContent.includes('断网时的留言') && document.querySelector('.sheet-body').textContent.includes('连上后自动发')))
  await shot('a5-断网留言')
  await p.evaluate(() => document.querySelector('.shade').click()); await sleep(400)
  await p.evaluate(() => window.moreadViewer().goToFraction(0.7)); await sleep(2200)
  const far = await p.evaluate(() => document.querySelector('foliate-view').lastLocation.fraction)
  const kinds = await box()
  check('都记在手机里（删掉的那条不留痕迹）', kinds.filter(k => k === 'ann+').length === 2 && kinds.includes('reply') && kinds.includes('ask') && kinds.includes('bm+') && kinds.filter(k => k === 'pos').length === 1 && !kinds.includes('ann-'), kinds.join())
  check('电脑上还什么都没有', (await get('/annotations')).length === 0)

  // 断网重开：位置、批注都在
  check('断网重开这本书', !!(await open()))
  check('回到断网时读到的地方', !!(await until(() => p.evaluate(f => Math.abs(document.querySelector('foliate-view').lastLocation.fraction - f) < 0.03, far))))
  check('断网时的批注还在', (await anns()).length === 2); await sleep(400)

  await p.$eval('[data-key=toc]', b => b.click())
  await p.click('[data-seg=marks]')
  check('离线重开仍能看到改名后的书签', await p.$eval('.bm-row b', el => el.textContent === '断网书签'))
  await p.$eval('.shade', b => b.click())
  await sleep(350)

  // 连上了，但第一轮回信全丢：再补一次也不能重复
  await p.evaluate(() => { const l = JSON.parse(localStorage.getItem('m.outbox')); for (const o of l) if (o.kind !== 'pos') o.at = new Date(Date.parse(o.at) - 3 * 3600000).toISOString(); localStorage.setItem('m.outbox', JSON.stringify(l)) })   // 当作三小时前写的
  offline = false; lostReply = true
  await p.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(2500)
  check('回信丢了：还留在手机里', (await box()).length > 0)
  lostReply = false
  for (let i = 0; i < 3 && (await box()).length; i++) { await p.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(1500) }
  check('全部补发完', (await box()).length === 0, (await box()).join())
  const A = await get('/annotations'), M = await get('/messages'), K = await get('/knowledge')
  check('批注不多不少，回复挂对了', A.length === 2 && A.find(a => a.quote === '甲第011段')?.replies.map(r => r.text).join() === '断网时的回复', JSON.stringify(A.map(a => [a.quote, a.replies.length])))
  check('留言、书签各一条', M.filter(m => m.text === '断网时的留言').length === 1 && K.bookmarks.length === 1, `${M.length} ${K.bookmarks.length}`)
  check('断网添加、改名和丢回信重试保留名称及摘录', K.bookmarks[0]?.name === '断网书签' && !!K.bookmarks[0].excerpt)
  const ago = t => Math.abs((Date.now() - Date.parse(t)) / 3600000 - 3) < 0.05
  check('批注、回复、留言、书签都按写下的时间记', [...A.map(a => a.createdAt), ...A.flatMap(a => a.replies.map(r => r.at)), M.find(m => m.text === '断网时的留言').at, K.bookmarks[0].createdAt].every(ago), JSON.stringify([A.map(a => a.createdAt), K.bookmarks[0].createdAt]))
  check('电脑上的进度跟上了', Math.abs((await (await fetch(main + B)).json()).progress.fraction - far) < 0.03)
  await sleep(800)
  check('页面上换成了真的批注', await p.evaluate(() => { document.querySelector('[data-key=ann]').click(); const ids = [...document.querySelectorAll('.sheet [data-ann]')].map(e => e.dataset.ann); document.querySelector('.shade').click(); return ids.length === 2 && ids.every(i => !i.startsWith('tmp-')) }))
  await sleep(400)

  await openAnn('甲第010段')
  check('离线批注换成正式编号后保留草稿', await p.$eval('.sheet textarea', t => t.value === '暂时没写完'))
  await p.evaluate(() => document.querySelector('.shade').click())
  await sleep(350)

  // 单独测队列时先退到书库，避免阅读页的定时保存夹进模拟的进度写入。
  await goto('/m/')
  await p.waitForSelector('.bk')
  await until(async () => !(await box()).length)
  // 直接在页面里调补发模块：电脑出错、回信丢了之后又改又删
  const box2 = await p.evaluate(async B => {
    const { write, flush, pending, tmpId } = await import('/m/outbox.js'), real = window.fetch, wait = ms => new Promise(r => setTimeout(r, ms))
    const add = q => { const id = tmpId(), body = { section: 1, quote: q, note: '', color: 'yellow' }; return write('ann+', 'POST', B + '/annotations', body, { ...body, id, author: 'me', replies: [] }).then(() => id) }
    const isWrite = o => o?.method && o.method !== 'GET'
    // 发到了，回信丢了
    window.fetch = async (u, o) => { const r = await real(u, o); if (isWrite(o)) throw new TypeError('lost'); return r }
    const a = await add('丢信改'), b = await add('丢信删')
    window.fetch = async (u, o) => { if (isWrite(o)) throw new TypeError('off'); return real(u, o) }
    await write('ann~', 'PATCH', B + '/annotations/' + a, { note: '改过' }, null)
    await write('ann-', 'DELETE', B + '/annotations/' + b, undefined, null)
    // 电脑出错：留着；它后面的照发
    window.fetch = async (u, o) => isWrite(o) && o.body?.includes('出错') ? new Response('{}', { status: 500 }) : real(u, o)
    const c = await add('出错的'); await write('reply', 'POST', B + '/annotations/' + c + '/replies', { text: '跟着的回复' }, null)
    await flush(); const left = pending().map(o => o.kind)
    window.fetch = real; await flush(); await wait(100)
    return { left, end: pending().length }
  }, B)
  const A2 = await get('/annotations')
  check('回信丢了之后再改、再删都生效', A2.filter(a => a.quote === '丢信改').length === 1 && A2.find(a => a.quote === '丢信改').note === '改过' && !A2.some(a => a.quote === '丢信删'), JSON.stringify(A2.map(a => [a.quote, a.note])))
  check('电脑出错时不丢，恢复后补上', box2.left.join() === 'ann+,reply' && box2.end === 0 && A2.find(a => a.quote === '出错的')?.replies.length === 1, JSON.stringify(box2))

  // online 比旧请求的网络错误先到。不能等 20 秒轮询，重发仍用同一个操作编号。
  const replay = await p.evaluate(async B => {
    const { write, pending, tmpId } = await import('/m/outbox.js')
    const real = window.fetch, ids = []
    window.fetch = async (url, options) => {
      if (options?.body?.includes('重连未决')) {
        ids.push(options.headers['X-Op-Id'])
        if (ids.length === 1) {
          dispatchEvent(new Event('online'))
          throw new TypeError('offline')
        }
        return new Response(JSON.stringify({ id: 'test-id' }), { status: 200 })
      }
      return real(url, options)
    }
    try {
      dispatchEvent(new Event('online'))
      await write('bm+', 'POST', B + '/bookmarks', { section: 1, label: '重连未决' }, { id: tmpId() })
      for (let i = 0; i < 40 && pending().some(o => o.body?.label === '重连未决'); i++)
        await new Promise(resolve => setTimeout(resolve, 50))
      return ids.length === 2 && ids[0] === ids[1] && !pending().some(o => o.body?.label === '重连未决')
    } finally { window.fetch = real }
  }, B)
  check('重连早于断网回执时立即用原编号补发', replay)

  // 审查时复现过的几种丢数据（2026-12-26）
  const more = await p.evaluate(async B => {
    const { write, writePosition, flush, pending, tmpId, undoDelete } = await import('/m/outbox.js'), real = window.fetch, out = {}
    const isWrite = o => o?.method && o.method !== 'GET', json = (s, o) => new Response(JSON.stringify(o), { status: s })
    const off = async (u, o) => { if (isWrite(o)) throw new TypeError('off'); return real(u, o) }
    const body = q => ({ section: 1, quote: q, note: '', color: 'yellow' })
    const add = q => { const id = tmpId(); return write('ann+', 'POST', B + '/annotations', body(q), { ...body(q), id, author: 'me', replies: [] }).then(r => r.id) }
    // 发送途中就已经存下来了
    let during; window.fetch = async (u, o) => { if (isWrite(o)) during = pending().length; return real(u, o) }
    const a = await add('撤销用'); out.during = during
    // 删除到了、回信丢了，再撤销
    window.fetch = async (u, o) => { const r = await real(u, o); if (isWrite(o)) throw new TypeError('lost'); return r }
    const local = { ...body('撤销用'), id: a, author: 'me', replies: [] }
    await write('ann-', 'DELETE', B + '/annotations/' + a, undefined, local)
    window.fetch = real
    if (!undoDelete(B + '/annotations/' + a)) await write('ann!', 'POST', B + '/annotations/' + a + '/restore', {}, local)
    await flush()   // 刚模拟过断网，会先歇 15 秒：催一次
    // 书暂时不在：留着，不挡别的书
    window.fetch = async (u, o) => isWrite(o) ? json(404, { error: 'x', code: 'book' }) : real(u, o)
    await add('书不在时写的'); await flush(); out.held = pending().map(o => o.held)
    window.fetch = real; await flush(); out.back = pending().length
    // 新建被拒：跟着它的一起处理，队列不能锁死
    window.fetch = off
    const t = tmpId(), l = { ...body('被拒的'), id: t, author: 'me', replies: [] }
    await write('ann+', 'POST', B + '/annotations', body('被拒的'), l)
    for (const x of ['一', '二']) await write('reply', 'POST', B + '/annotations/' + t + '/replies', { text: x }, l)
    window.fetch = async (u, o) => isWrite(o) && String(o.body).includes('被拒的') ? json(400, {}) : real(u, o)
    await flush(); out.stuck = pending().length
    window.fetch = real
    out.after = !(await add('之后写的')).startsWith('tmp-')
    // 旧位置和新位置：只按先后到
    const seen = []; window.fetch = async (u, o) => { if (isWrite(o)) { seen.push(JSON.parse(o.body).section); await new Promise(r => setTimeout(r, 150)) } return isWrite(o) ? json(200, { ok: true }) : real(u, o) }
    const w1 = writePosition('zz', { section: 5 }), w2 = new Promise(r => setTimeout(r, 40)).then(() => writePosition('zz', { section: 6 }))
    await Promise.all([w1, w2]); out.order = seen.join(); window.fetch = real
    return out
  }, B)
  const A3 = (await get('/annotations')).map(a => a.quote)
  check('发送途中退出也不丢：先存再发', more.during >= 1, more.during)
  check('删除到了但没回信，撤销后电脑上也回来', A3.filter(q => q === '撤销用').length === 1)
  check('书暂时不在书库：留着，回来后补上', more.held.join() === 'true' && more.back === 0 && A3.includes('书不在时写的'), JSON.stringify(more))
  check('新建被拒不会锁死队列', more.stuck === 0 && more.after && A3.includes('之后写的'))
  check('位置按先后到', more.order === '5,6', more.order)
  const put = b => fetch(main + B + '/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'x', ...b }) }).then(r => r.json())
  const at = async () => (await (await fetch(main + B)).json()).progress
  await put({ section: 2, fraction: 0.5 }); const base0 = (await at()).updatedAt; await sleep(5)
  await put({ section: 3, fraction: 0.8 })
  check('拿着旧进度打开、没翻页：不盖掉', !!(await put({ section: 1, fraction: 0.9, by: 'p1', basedOn: base0, moved: false })).behind && (await at()).fraction === 0.8)
  check('翻过页但没电脑上读得远：不盖掉', !!(await put({ section: 2, fraction: 0.55, by: 'p1', basedOn: base0, moved: true })).behind && (await at()).fraction === 0.8)
  check('翻过页、更晚、更靠后：收下', !(await put({ section: 3, fraction: 0.85, by: 'p1', basedOn: base0, moved: true })).behind && (await at()).fraction === 0.85)
  check('自己写的可以往回翻', !(await put({ section: 1, fraction: 0.1, by: 'p1', basedOn: base0, moved: true })).behind && (await at()).fraction === 0.1)
  check('同一台手机拿旧资料打开、没翻页：不倒回去', !!(await put({ section: 3, fraction: 0.9, by: 'p1', basedOn: base0, moved: false })).behind && (await at()).fraction === 0.1)
  check('电脑版不受影响', !(await put({ section: 1, fraction: 0.05 })).behind && (await at()).fraction === 0.05)

  const back = await p.evaluate(async B => {
    const { writePosition, writeTime, localPosition, me } = await import('/m/outbox.js'), id = B.split('/').pop(), wait = ms => new Promise(r => setTimeout(r, ms)), out = {}
    const now = async () => (await (await fetch(B + '?x=' + Math.random())).json()).progress
    let toasts = 0; addEventListener('outbox-sent', () => toasts++)
    const old = await now()
    await writeTime(id, { activeSeconds: 6, activeSection: 1, reading: 1, readingSince: null }); await wait(50)
    out.toasts = toasts
    await writePosition(id, { section: 3, fraction: 0.95, reading: 1, readingSince: null, basedOn: old.updatedAt, moved: true })
    out.reopen = localPosition(id, old, { n: 1, startedAt: null }).fraction   // 没网时重开，拿到的是存着的旧资料
    await fetch(B + '/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 1, fraction: 0.05, label: 'x' }) })
    out.newer = localPosition(id, await now(), { n: 1, startedAt: null }).fraction   // 电脑上后来又读过
    return out
  }, B)
  check('在线心跳不提示「已经补上」', back.toasts === 0, back.toasts)
  check('没网重开：回到自己最后读到的地方', back.reopen === 0.95 && back.newer === 0.05, JSON.stringify(back))

  // 已同步的书签离线改名。重开时用队列里的新名称覆盖缓存，联网后只改这一枚。
  const queued = await p.evaluate(async ({ B, item }) => {
    const { write, overlay, flush } = await import('/m/outbox.js')
    const real = window.fetch, bookmarks = [item]
    try {
      window.fetch = async () => { throw new TypeError('offline') }
      await write('bm~', 'PATCH', B + '/bookmarks/' + item.id, { name: '联网前的新名称' })
      overlay(B.split('/').pop(), { bookmarks })
    } finally { window.fetch = real }
    await flush()
    return bookmarks[0].name
  }, { B, item: K.bookmarks[0] })
  check('已有书签改名在断网和补发后都生效', queued === '联网前的新名称' && (await get('/knowledge')).bookmarks.find(b => b.id === K.bookmarks[0].id)?.name === queued)

  check('再打开阅读页', !!(await open()))
  await sleep(400)
  // 断网翻了页，但电脑上后来又读过：以电脑为准
  offline = true
  await p.$eval('[data-key=toc]', b => b.click())
  await p.click('[data-seg=marks]')
  await p.click('[data-delbm]')
  await p.click('.bm-edit [type=submit]')
  await p.waitForSelector('.bm-empty')
  await p.$eval('.shade', b => b.click())
  await sleep(350)
  check('断网删除书签留在手机队列里', (await box()).includes('bm-') && (await get('/knowledge')).bookmarks.length === 1)
  await p.evaluate(() => { window.moreadViewer().goToFraction(0.2) }); await sleep(2200)
  check('断网时的位置记下了', (await box()).includes('pos'))
  await fetch(`${main}${B}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 1, fraction: 0.9, label: '90%' }) })
  offline = false
  await p.evaluate(() => window.onCCApp({ type: 'online' })); await sleep(1500)
  // 上面这次是外壳说「连上了」（Tailscale 重新接上，系统的 online 事件不会有）
  check('电脑上读得更新：不被手机的旧位置盖掉', (await (await fetch(main + B)).json()).progress.fraction === 0.9 && !(await box()).includes('pos'))
  check('重连后删除同步完成', (await get('/knowledge')).bookmarks.length === 0 && !(await box()).includes('bm-'))
  check('页面没有报错', !errors.filter(e => !/ResizeObserver/.test(e)).length, errors.join(' | '))
} catch (e) { failed++; console.log('✗ 中断', e.stack, log.slice(-600)) }
clearTimeout(watchdog)
await browser?.close(); server.kill()
console.log(failed ? `${failed} 项没过` : '全部通过')
process.exit(failed ? 1 : 0)
