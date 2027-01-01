// 自检：手机阅读（server/remote.js 的入口 + web/m/ 的页面）。临时书和数据，假连接程序，不碰 Tailscale。
// 用法：node scripts/test-mobile.mjs [截图目录]；MOREAD_TEST_PDF=某个 pdf 时改测 PDF（取数据量、翻页），不测 EPUB 那一段
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18951), rport = port + 1
const main = `http://127.0.0.1:${port}`, base = `http://127.0.0.1:${rport}`
for (const u of [main, base]) if (await fetch(u).then(() => true, () => false)) throw new Error(`${u} 已被占用`)
const chatOnly = process.argv[2] === '--chat'
const annotationsOnly = process.argv[2] === '--annotations'
const jumpsOnly = process.argv[2] === '--jumps'
const marksOnly = process.argv[2] === '--bookmarks'
const shots = process.argv[chatOnly || annotationsOnly || jumpsOnly || marksOnly ? 3 : 2]
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-m-'))
const lib = path.join(tmp, 'library'), data = path.join(tmp, 'data')
fs.mkdirSync(lib); fs.mkdirSync(data)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ remote: { enabled: true }, reminders: { enabled: false } }))
const para = (tag, i) => `<p>${tag}第${String(i).padStart(3, '0')}段开头，${'宋代的制度与社会变迁。'.repeat(6)}</p>`
const body = t => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN"><head><title>x</title></head><body>${t}</body></html>`
const files = ['甲', '乙', '丙'].map((t, k) => [`c${k}.html`, body(`<h1>第${k + 1}章 ${t}</h1>${Array.from({ length: 30 }, (_, i) => para(t, i)).join('')}`), `第${k + 1}章 ${t}`])
const zip = {
  mimetype: strToU8('application/epub+zip'),
  'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  'content.opf': strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>手机测试书</dc:title><dc:language>zh</dc:language><dc:identifier id="u">m-1</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${files.map(([n], i) => `<item id="i${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine toc="ncx">${files.map((_, i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`),
  'toc.ncx': strToU8(`<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${files.map(([n, , t], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${t}</text></navLabel><content src="${n}"/></navPoint>`).join('')}</navMap></ncx>`),
}
for (const [n, h] of files) zip[n] = strToU8(h)
fs.writeFileSync(path.join(lib, 'm.epub'), zipSync(zip))
if (jumpsOnly || marksOnly) fs.writeFileSync(path.join(lib, 'links.pdf'), (await import('./sample-pdf.mjs')).samplePdf(612, 1300, true))
else if (chatOnly) fs.writeFileSync(path.join(lib, 'chat.pdf'), (await import('./sample-pdf.mjs')).samplePdf())
else if (process.env.MOREAD_TEST_PDF) fs.copyFileSync(process.env.MOREAD_TEST_PDF, path.join(lib, 'p.pdf'))

let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 10000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(80) } return null }
const code = async (method, url, headers = {}, b) => (await fetch(base + url, { method, headers, redirect: 'manual', body: b })).status

const bat = path.join(tmp, 'fake.bat'), ran = path.join(tmp, 'ran.txt')   // 假的伴读启动脚本：只留个记号
fs.writeFileSync(bat, `@echo off\r\necho 1>"${ran}"\r\nexit\r\n`)
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port), MOREAD_REMOTE_DIR: path.join(tmp, 'remote'), MOREAD_TEST_REMOTE: path.join(root, 'scripts/fake-remote.mjs'), MOREAD_FAKE_REMOTE_PORT: String(rport), MOREAD_TEST_COMPANION_BAT: bat } })
let log = ''
for (const s of [server.stdout, server.stderr]) s.on('data', d => { log += d })
let browser, page, errorsOf = () => ''
const watchdog = setTimeout(() => { console.log('✗ 超时', log.slice(-800)); browser?.close(); server.kill(); process.exit(1) }, 100000)
try {
  const wantBooks = jumpsOnly || marksOnly || chatOnly || process.env.MOREAD_TEST_PDF ? 2 : 1
  const books = await until(async () => { const l = (await (await fetch(`${base}/api/books`)).json()).books; return l.length === wantBooks && l.every(b => b.sectionCount || b.format === 'pdf') && l }, 40000)
  if (!books) throw new Error(`书没解析好；连接状态 ${await (await fetch(`${main}/api/remote`)).text()}；入口 ${await fetch(`${base}/api/books`).then(async r => `${r.status} ${(await r.text()).slice(0, 1500)}`, e => e.message)}`)
  const id = books.find(b => b.format === 'epub').id, B = `/api/books/${id}`

  // ---------- 入口 ----------
  check('根地址转到手机页面', await code('GET', '/') === 302)
  check('该放行的能打开', (await Promise.all(['/m/', '/m/reader.js', '/m/guests.js', '/theme.js', '/vendor/foliate/view.js', '/vendor/pdfjs/build/pdf.mjs', '/vendor/pdfjs/web/pdf_viewer.css', '/vendor/marked/marked.esm.js', B, `${B}/lang`, '/api/m/prefs', '/api/lists', '/new-marks.js', '/tag-color.js'].map(u => code('GET', u)))).every(c => c === 200))
  const no = [['POST', '/api/guest-cards'], ['POST', '/mcp'], ['POST', '/api/shutdown'], ['POST', '/api/update/apply'], ['GET', '/api/companion/launch'], ['POST', '/api/companion/launch?backend=agy'.replace('?', '/')], ['POST', '/api/lists'], ['DELETE', '/api/lists/x'], ['GET', '/api/tags'], ['GET', '/api/settings'], ['POST', '/api/settings'], ['GET', '/api/memories'], ['GET', '/settings.html'], ['GET', '/reader.html'], ['POST', '/api/rescan'], ['DELETE', B], ['GET', '/api/events?client=channel'], ['GET', '/api/remote'], ['POST', '/api/inbox/ack'],
    ['POST', '//api/shutdown'], ['POST', '/API/SHUTDOWN'], ['POST', '/api/books/..%2f..%2fshutdown'], ['GET', '/m/../settings.html'], ['GET', '/m/%2e%2e/settings.html'], ['GET', '/vendor/pdfjs/build/..%2f..%2fpackage.json'], ['POST', `${B}/finished`]]
  const got = await Promise.all(no.map(([m, u]) => code(m, u)))
  check('不该放行的一律 404', got.every(c => c === 404), no.filter((_, i) => got[i] !== 404).map(([m, u], i) => `${m} ${u}`).join(', '))
  check('从手机启动伴读只能选 Claude / Gemini', await code('POST', '/api/companion/launch', { 'Content-Type': 'application/json' }, '{"backend":"x&calc"}') === 400 && await code('POST', '/api/companion/launch', { 'Content-Type': 'application/json' }, JSON.stringify({ backend: 'agy', more: 'x'.repeat(40) })) === 400)
  check('别的网站发来的写请求被拒', await code('POST', `${B}/ask`, { Origin: 'http://evil.example', 'Content-Type': 'application/json' }, '{"text":"x"}') === 403)
  const gatePort = await (async () => { const r = await (await fetch(`${main}/api/remote`)).json(); check('电脑上能看到连接状态', r.state === 'ready' && r.enabled, r.state); return null })()
  const js = await fetch(`${base}/m/reader.js`)
  check('程序文件压缩并带校验', js.headers.get('content-encoding') === 'gzip' && await code('GET', '/m/reader.js', { 'If-None-Match': js.headers.get('etag') }) === 304)
  check('主服务照旧只认本机地址', (await new Promise(async res => { const http = await import('node:http'); http.get({ host: '127.0.0.1', port, path: '/api/books', headers: { Host: 'ccreader' } }, r => res(r.statusCode)) })) === 403)

  // ---------- 页面 ----------
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  if (!fs.existsSync(chrome)) console.log('（没有 Chrome，跳过页面部分）')
  else {
    browser = await (await import('puppeteer-core')).default.launch({ executablePath: chrome, headless: true })
    const errors = []
    errorsOf = () => errors.join(' | ')
    const mk = async () => {
      const p = await browser.newPage()
      await p.setViewport({ width: 393, height: 851, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true })
      await p.evaluateOnNewDocument(() => { try { localStorage.setItem('m.tip', '1'); localStorage.setItem('moread.lang', 'zh-CN') } catch {} })
      // MOREAD_TEST_NOLOAD=1：模拟有的手机，章节的 iframe 一直没有动静，走备用办法
      if (process.env.MOREAD_TEST_NOLOAD) await p.evaluateOnNewDocument(() => { Object.defineProperty(HTMLIFrameElement.prototype, 'src', { set() {}, get() { return '' } }) })
      p.on('pageerror', e => errors.push(e.message))
      const c = await p.createCDPSession(); await c.send('Network.enable')
      p.bytes = 0; c.on('Network.loadingFinished', e => { p.bytes += e.encodedDataLength })
      return p
    }
    const shot = async (p, n) => { if (shots) { await sleep(350); await p.screenshot({ path: path.join(shots, `${n}.png`) }) } }
    if (marksOnly) {
      const { checkBookmarks } = await import('./bookmarks.mjs')
      await checkBookmarks({ mk, main, base, id, shot, pdf: books.find(b => b.format === 'pdf') })
    } else if (jumpsOnly) {
      const { checkJumps } = await import('./jump-history.mjs')
      await checkJumps({ mk, main, base, id, shot, pdf: books.find(b => b.format === 'pdf') })
    } else if (annotationsOnly) {
      const { checkAnnotations } = await import('./annotation-list.mjs')
      await checkAnnotations({ mk, main, base, B, id, shot })
    } else if (chatOnly) {
      const { checkHistory } = await import('./chat-history.mjs')
      await checkHistory({ mk, main, base, B, id, shot, pdf: books.find(b => b.format === 'pdf') })
    } else if (!process.env.MOREAD_TEST_PDF) {
    const p = page = await mk()
    await p.goto(`${base}/`)
    await p.waitForSelector('.bk')
    check('书库页不横向溢出', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await shot(p, '1-书库')
    // 书单、标签：在电脑上建好，手机上能看、能筛
    const mpost = (u, b, method = 'POST') => fetch(main + u, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json())
    await mpost(`${B}/tags`, { tags: ['K24 宋史', '通史'] }, 'PUT')
    const list = await mpost('/api/lists', { name: '宋代入门' })
    await mpost(`/api/lists/${list.id}/items`, { items: [{ title: '还没买的书', author: '某人' }, { bookId: id }] })
    await p.reload(); await p.waitForSelector('#facets [data-open=lists]')
    check('封面下能看到标签', await p.evaluate(() => document.querySelector('.bk .tl')?.textContent.includes('K24 宋史')))
    await p.tap('#facets [data-open=tags]'); await p.waitForSelector('.sheet [data-tag]'); await sleep(400)
    await shot(p, '1b-标签')
    await p.tap('.sheet [data-tag="tag:通史"]')
    check('按标签筛', !!(await until(() => p.evaluate(() => document.querySelector('#facets .on')?.textContent.includes('通史') && document.querySelectorAll('.bk').length === 1))))
    await sleep(300); await p.tap('#facets [data-open=clear]')
    await p.tap('#facets [data-open=lists]'); await p.waitForSelector('.sheet [data-list]'); await sleep(400)
    await shot(p, '1c-书单')
    await p.evaluate(() => document.querySelectorAll('.sheet [data-list]')[1].click())
    check('书单按顺序列出，不在书库的也在', !!(await until(() => p.evaluate(() => { const c = [...document.querySelectorAll('.bk')]; return c.length === 2 && c[0].classList.contains('gone') && c[1].href.includes('reader.html') }))))
    check('筛选后不横向溢出', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await shot(p, '1d-书单里')
    await p.reload()
    check('从书里回来还在这个书单', !!(await until(() => p.evaluate(() => document.querySelectorAll('.bk').length === 2 && document.querySelector('#facets .on')?.textContent.includes('宋代入门')))))
    await p.goto(`${base}/m/reader.html?id=${id}`)
    const text = () => p.evaluate(() => window.moreadViewer?.() && document.querySelector('foliate-view')?.lastLocation?.range?.toString() || '')
    check('打开书能看到正文', !!(await until(async () => (await text()).includes('甲第000段'))))
    await shot(p, '2-阅读')
    const t0 = await text()
    const menuOn = () => p.evaluate(() => document.querySelector('#rd').classList.contains('menu'))
    await p.touchscreen.tap(360, 420)
    check('点右侧往后翻', !!(await until(async () => (await text()) !== t0)))
    await sleep(500)
    await p.touchscreen.tap(30, 420)
    check('点左侧往回翻', !!(await until(async () => (await text()) === t0)))
    await sleep(500)
    // 手指横滑翻页
    const drag = async (x0, x1) => { await p.touchscreen.touchStart(x0, 420); for (let i = 1; i <= 8; i++) { await p.touchscreen.touchMove(x0 + (x1 - x0) * i / 8, 420); await sleep(16) } await p.touchscreen.touchEnd() }
    await drag(320, 60)
    check('左滑翻到下一页', !!(await until(async () => !(await text()).includes('甲第000段'), 3000)))
    await sleep(500)
    await drag(60, 320)
    check('右滑翻回来', !!(await until(async () => (await text()) === t0, 3000)))
    await sleep(500)
    await p.touchscreen.tap(196, 420)
    check('点中间出菜单', !!(await until(menuOn, 2000)))
    await sleep(300)
    check('菜单都在屏幕里', await p.evaluate(() => [...document.querySelectorAll('.bar button, .bar input')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && (b.tagName === 'INPUT' || r.height >= 44) })))
    await shot(p, '3-菜单')
    await p.tap('[data-key=toc]')
    await p.waitForSelector('.sheet .li')
    await shot(p, '4-目录')
    await p.evaluate(() => [...document.querySelectorAll('.sheet .li')].find(b => b.textContent.includes('乙')).click())
    check('目录跳转', !!(await until(async () => (await text()).includes('乙第000段'))))
    check('出现「返回原处」', await p.evaluate(() => !document.querySelector('#back').hidden))
    await sleep(300)
    await p.tap('#back')
    check('返回原处', !!(await until(async () => (await text()) === t0)))

    await sleep(500)
    // 选字 → 划线 / 批注
    const select = q => p.evaluate(q => { const d = document.querySelector('foliate-view').renderer.getContents()[0].doc; const w = d.createTreeWalker(d.body, 4); for (let n; (n = w.nextNode());) { const i = n.nodeValue.indexOf(q); if (i >= 0) { const r = d.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); return true } } return false }, q)
    await select('甲第000段开头')
    check('选字出现工具条', !!(await p.waitForSelector('#sel:not([hidden]) [data-act=ask]', { timeout: 3000 }).catch(() => null)))
    await shot(p, '5-选字')
    await p.tap('#sel [data-color]')
    const anns = async () => (await fetch(`${base}${B}/annotations`)).json()
    check('点颜色就划线', !!(await until(async () => (await anns()).length === 1)))
    check('工具条收起', await p.evaluate(() => document.querySelector('#sel').hidden))
    const a0 = (await anns())[0]
    await sleep(500)
    // 点划线打开批注，而不是翻页 / 出菜单
    const at = await p.evaluate(() => { const c = document.querySelector('foliate-view').renderer.getContents()[0]; const w = c.doc.createTreeWalker(c.doc.body, 4); for (let n; (n = w.nextNode());) if (n.nodeValue.includes('甲第000段')) { const r = c.doc.createRange(); r.setStart(n, 1); r.setEnd(n, 3); const b = r.getBoundingClientRect(), f = c.doc.defaultView.frameElement.getBoundingClientRect(); return { x: b.left + f.left + b.width / 2, y: b.top + f.top + b.height / 2 } } })
    await p.touchscreen.tap(at.x, at.y)
    check('点划线打开批注', !!(await until(() => p.evaluate(() => document.querySelector('.sheet').dataset.name === 'one' && !document.querySelector('#sheetWrap').hidden), 3000)))
    check('点划线不出菜单', !(await menuOn()))
    await p.type('.sheet textarea', '这里不太懂')
    await sleep(400)   // 等面板滑到位
    await p.tap('.sheet .send')
    check('回复批注', !!(await until(async () => (await anns())[0].replies[0]?.text === '这里不太懂')))
    await shot(p, '6-批注')
    await p.goBack()
    check('返回键只关面板，不离开这一页', await p.evaluate(() => document.querySelector('#sheetWrap').hidden && location.pathname === '/m/reader.html'))

    // 波浪线；选的字在屏幕底部时工具条和批注面板都让到上面
    await sleep(400)
    // 选中这一屏最后一行开头的 6 个字
    const low = await p.evaluate(() => {
      const c = document.querySelector('foliate-view').renderer.getContents()[0], w = c.doc.createTreeWalker(c.doc.body, 4), f = c.doc.defaultView.frameElement.getBoundingClientRect()
      let best = null
      for (let n; (n = w.nextNode());) for (let i = 0; i + 6 <= n.nodeValue.length; i++) {
        const r = c.doc.createRange(); r.setStart(n, i); r.setEnd(n, i + 6)
        const b = r.getBoundingClientRect(), x = b.left + f.left, top = b.top + f.top
        if (b.height && b.height < 40 && x >= 0 && x + b.width <= innerWidth && (!best || top > best.top + 2)) best = { r, x, w: b.width, top, bottom: b.bottom + f.top }
      }
      const s = c.doc.getSelection(); s.removeAllRanges(); s.addRange(best.r)
      return { ...best, r: undefined, q: best.r.toString() }
    })
    await p.waitForSelector('#sel:not([hidden]) [data-act=wavy]')
    const bar = () => p.evaluate(() => { const r = document.querySelector('#sel').getBoundingClientRect(); return { top: r.top, bottom: r.bottom } })
    await shot(p, '6c-底部选字')
    check('选的字在底部：工具条在字上方', low.top > 700 && (await bar()).bottom <= low.top && (await bar()).top >= 0, JSON.stringify([low, await bar()]))
    await p.tap('#sel [data-act=wavy]')
    check('手机上划波浪线', !!(await until(async () => (await anns()).some(a => a.style === 'wavy' && a.quote === low.q))))
    await sleep(600)
    await p.touchscreen.tap(low.x + low.w / 2, (low.top + low.bottom) / 2)
    await p.waitForSelector('#sheetWrap:not([hidden]) .sheet[data-name=one]'); await sleep(400)
    const sh = await p.evaluate(() => { const r = document.querySelector('.sheet').getBoundingClientRect(); return { top: r.top, bottom: r.bottom } })
    await shot(p, '6d-底部划线的面板')
    check('点底部的划线：面板不盖住它', sh.bottom <= low.top && sh.top >= 0, JSON.stringify([low.top, sh]))
    await p.goBack(); await sleep(300)
    check('选中间的字：工具条照旧在底部', await (async () => { await select('甲第000段开头'); await p.waitForSelector('#sel:not([hidden])'); return (await bar()).top > 600 })())
    await p.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].doc.getSelection().removeAllRanges())
    await until(() => p.evaluate(() => document.querySelector('#sel').hidden)); await sleep(300)

    // 伴读没开：对话面板里能启动它
    await p.evaluate(() => document.querySelector('[data-key=chat]').click())
    await p.waitForSelector('.sheet[data-name=chat] .start-m')
    await sleep(400); await shot(p, '6b-启动伴读')
    await p.tap('.start-m')
    check('手机上启动伴读', !!(await until(() => fs.existsSync(ran), 15000)) && !!(await until(() => p.evaluate(() => !document.querySelector('.start-m') && document.querySelector('.sheet-title').textContent.includes('正在启动')))))
    await p.goBack(); await sleep(400)

    // 问 Claude：带着原文；Claude 的回答实时出现
    await sleep(400)
    await select('甲第001段开头')
    await p.waitForSelector('#sel:not([hidden]) [data-act=ask]')
    await p.tap('#sel [data-act=ask]')
    await p.waitForSelector('.sheet .cite:not([hidden])')
    await p.type('.sheet textarea', '这句什么意思？')
    await sleep(400)
    await p.goBack(); await sleep(300)
    await p.evaluate(() => document.querySelector('[data-key=chat]').click())
    check('重新打开对话保留问题和引文', await p.evaluate(() => document.querySelector('.sheet .cite').textContent.includes('甲第001段开头') && document.querySelector('.sheet textarea').value === '这句什么意思？'))
    await sleep(400)   // 等面板滑到位
    await p.tap('.sheet .send')
    const inbox = async () => (await fetch(`${main}/api/inbox/pending`)).json()
    check('提问送到伴读收件箱，带着原文', !!(await until(async () => JSON.stringify(await inbox()).includes('甲第001段开头'))))
    const mcp = (name, a) => fetch(`${main}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) }).then(r => r.json())
    check('选段消息保留 EPUB 精确位置', (await (await fetch(main + B + '/messages')).json()).at(-1).cfi?.startsWith('epubcfi('))
    await mcp('say', { book_id: id, message: '这里讲的是**制度**的变化。' })
    check('Claude 的回答实时出现', !!(await until(() => p.evaluate(() => document.querySelector('.sheet .msg-m:not(.me) .md strong')?.textContent === '制度'), 4000)))
    await shot(p, '7-对话')
    await p.goBack(); await sleep(300)
    await mcp('add_annotation', { book_id: id, section: 0, quote: '甲第002段开头', note: '注意这里', include_unread: true })
    check('Claude 留批注有提示', !!(await until(() => p.evaluate(() => document.querySelector('.m-toast')?.textContent.includes('留了批注')), 4000)))

    // 新批注：标出是新的、是哪一批；点开看过就不算新；下一批来了，上一批不再算新
    const openAnns = async () => { await p.evaluate(() => document.querySelector('[data-key=ann]').click()); await p.waitForSelector('.sheet[data-name=ann] .li'); await sleep(300) }
    const news = () => p.evaluate(() => [...document.querySelectorAll('.sheet .li')].filter(l => l.querySelector('.new')).map(l => l.querySelector('.q').textContent))
    const glow = () => p.evaluate(() => { const o = document.querySelector('foliate-view').renderer.getContents()[0].overlayer; return [...o.element.children].filter(g => g.style.filter.includes('drop-shadow')).length })
    check('Claude 新留的在书页上有柔光', !!(await until(async () => await glow() === 1, 3000)), String(await glow()))
    await openAnns(); await shot(p, '7b-新批注')
    check('列表里标「新」', (await news()).join() === '甲第002段开头', (await news()).join())
    await p.evaluate(() => [...document.querySelectorAll('.sheet .li')].find(l => l.querySelector('.new')).click())
    await p.waitForSelector('#sheetWrap:not([hidden]) .sheet[data-name=one]'); await sleep(300)
    await p.goBack(); await sleep(300)
    check('点开看过：柔光和小点都去掉', !!(await until(async () => await glow() === 0 && await p.evaluate(() => document.querySelector('#annDot').hidden), 3000)))
    // 两批随读段评：从页面里塞进去（真的要等 Claude 派）
    const batch = (taskId, taskAt, quote) => p.evaluate((x) => { window.moreadTestAnns?.(x) }, [{ id: taskId, section: 0, quote, note: '批', style: 'wavy', color: 'purple', author: 'claude', replies: [], createdAt: new Date(Date.parse(taskAt) + 1000).toISOString(), taskId, taskAt, taskType: 'chapter_complete' }])
    const now = Date.now()
    await batch('t1', new Date(now + 10000).toISOString(), '甲第003段开头')
    await openAnns(); check('这一批标新，并写明是哪一批', (await news()).join() === '甲第003段开头' && await p.evaluate(() => document.querySelectorAll('.batch-m').length === 1)); await p.goBack(); await sleep(300)
    await batch('t2', new Date(now + 60000).toISOString(), '甲第004段开头')
    await openAnns(); await shot(p, '7c-两批'); check('下一批来了，上一批自动不算新', (await news()).join() === '甲第004段开头' && await p.evaluate(() => document.querySelectorAll('.batch-m').length === 2), (await news()).join()); await p.goBack(); await sleep(300)

    // 查找、显示
    await p.evaluate(() => document.querySelector('#search').click())
    await p.type('#sq', '丙第005段'); await p.keyboard.press('Enter')
    await p.waitForSelector('.sheet [data-h]')
    await p.evaluate(() => document.querySelector('.sheet [data-h]').click())
    check('查找并跳过去', !!(await until(async () => (await text()).includes('丙第005段'))))
    await sleep(400)
    await p.evaluate(() => { document.querySelector('foliate-view').renderer.getContents()[0].doc.getSelection().removeAllRanges(); document.querySelector('[data-key=look]').click() })
    await p.waitForSelector('.sheet [data-theme=dark]')
    await sleep(400) // 面板滑上来的动画，滑动中点会点到别处
    await shot(p, '8-显示')
    await p.tap('.sheet [data-theme=dark]')
    check('换主题', await p.evaluate(() => document.documentElement.dataset.mode === 'dark'))
    await p.goBack(); await sleep(300)
    await shot(p, '9-深色')

    // 进度：手机读到的位置存回电脑；电脑上读到别处，回到手机时问要不要跟过去
    await sleep(1700)
    const prog = async () => (await (await fetch(`${main}${B}`)).json()).progress
    check('进度存回电脑', (await prog())?.section === 2, JSON.stringify((await prog())?.section))
    await fetch(`${main}${B}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 1, fraction: 0.4, tocLabel: '第2章 乙', reading: 1, readingSince: null }) })
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    check('电脑上读到别处会提示', !!(await until(() => p.evaluate(() => document.querySelector('.m-toast')?.textContent.includes('电脑上读到了')), 4000)))
    await p.evaluate(() => document.querySelector('.m-toast button').click())
    check('跳到电脑上的位置', !!(await until(async () => (await text()).includes('乙第'), 4000)))
    await p.close()
    } else {
      const pdf = books.find(b => b.format === 'pdf'), size = fs.statSync(process.env.MOREAD_TEST_PDF).size
      const q = page = await mk()
      await q.goto(`${base}/m/reader.html?id=${pdf.id}`)
      await q.waitForSelector('.pdfViewer .page canvas', { timeout: 20000 })
      await sleep(4000)
      check('PDF 不整本下载', q.bytes < size / 2, `${(q.bytes / 1e6).toFixed(1)} / ${(size / 1e6).toFixed(1)} MB（含程序）`)
      await shot(q, '10-pdf')
      const num = () => q.evaluate(() => window.moreadViewer().currentPage())
      const pages = () => q.evaluate(() => [...document.querySelectorAll('.pdfViewer .page')].map(p => { const r = p.getBoundingClientRect(); return { n: +p.dataset.pageNumber, in: r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1 } }))
      const one = await pages()
      check('PDF 默认分页：一屏一整页', one.length === 1 && one[0].in, JSON.stringify(one))
      await q.touchscreen.tap(360, 420)
      check('PDF 点右侧翻一页', !!(await until(async () => await num() === 2, 3000)))
      const swipe = async (x0, x1) => { await q.touchscreen.touchStart(x0, 420); for (let i = 1; i <= 8; i++) { await q.touchscreen.touchMove(x0 + (x1 - x0) * i / 8, 420); await sleep(16) } await q.touchscreen.touchEnd() }
      await swipe(320, 80)
      check('PDF 左滑翻一页', !!(await until(async () => await num() === 3, 3000)))
      await swipe(80, 320)
      check('PDF 右滑翻回来', !!(await until(async () => await num() === 2, 3000)))
      await sleep(500)
      await q.touchscreen.tap(30, 420)
      check('PDF 点左侧翻回来', !!(await until(async () => await num() === 1, 3000)))
      // 放大后一页比屏幕高：先往下看完这一页，再翻
      await q.evaluate(() => { window.moreadViewer().goTo(2); for (let i = 0; i < 9; i++) window.moreadViewer().zoom(1) })
      await sleep(500)
      const top = () => q.evaluate(() => document.querySelector('.pdf-container').scrollTop)
      const z0 = await top()
      await q.touchscreen.tap(360, 420); await sleep(300)
      check('放大后点右侧先往下看', await num() === 2 && await top() > z0, `${z0} → ${await top()}`)
      await q.evaluate(() => { window.moreadViewer().zoom(0); window.moreadViewer().goTo(5); window.moreadViewer().setDisplay('flow', 'scroll') })
      await sleep(500)
      check('换成滚动：留在原来那页，页面连着排', await num() === 5 && (await pages()).length > 1, String(await num()))
      const s0 = await top()
      await q.touchscreen.tap(360, 420); await sleep(400)
      check('滚动时点右侧往下翻', (await top()) > s0)
      const at = await num()
      await sleep(2500)
      await q.reload(); await q.waitForSelector('.pdfViewer .page canvas', { timeout: 20000 })
      check('重新打开：还是滚动，回到原来那页', !!(await until(async () => Math.abs(await num() - at) <= 1 && (await pages()).length > 1, 5000)), `${at} / ${await num()}`)
      await q.evaluate(() => window.moreadViewer().setDisplay('flow', 'page')); await sleep(500)
      check('换回分页', (await pages()).length === 1)
      await q.touchscreen.tap(196, 420)
      check('PDF 点中间出菜单', !!(await until(() => q.evaluate(() => document.querySelector('#rd').classList.contains('menu')), 2000)))
      await shot(q, '11-pdf菜单')
      await sleep(300)
      await q.tap('#full')
      check('全屏', !!(await until(() => q.evaluate(() => !!document.fullscreenElement && document.querySelector('#rd').classList.contains('fs')), 3000)))
      check('菜单都在屏幕里', await q.evaluate(() => [...document.querySelectorAll('#top button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth })))
      await q.close()
    }
    check('页面没有报错', !errors.length, errors.join(' | '))
  }

  await fetch(`${main}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"remote":{"enabled":false}}' })
  check('关掉开关，手机入口随之关闭', !!(await until(async () => await fetch(base).then(() => false, () => true), 5000)))
} catch (e) {
  failed++
  const now = await page?.evaluate(() => ({ sheet: document.querySelector('.sheet')?.dataset.name, hidden: document.querySelector('#sheetWrap')?.hidden, sel: document.querySelector('#sel')?.hidden, menu: document.querySelector('#rd')?.className, url: location.href, hist: history.state })).catch(e => e.message)
  console.log('现场', JSON.stringify(now), errorsOf())
  console.log('✗ 中断', e.stack, log.slice(-500)) } finally {
  clearTimeout(watchdog)
  await browser?.close()
  server.kill()
  await sleep(500)
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}
console.log(failed ? `${failed} 项没过` : '全部通过')
process.exit(failed ? 1 : 0)
