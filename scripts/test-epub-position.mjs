// 自检（1.8.1）：一章是一个长文件的 EPUB——随读段评只派读过的那一段、防剧透只给看过的部分、打开最后一节不算读完；
// 页面上：点书页关掉批注弹窗、侧栏批注跳到所在那一屏、同一文件里的小节从目录能跳准。
// 用法：node scripts/test-epub-position.mjs（临时书和数据，端口 18876；没有 Chrome 就跳过页面部分）
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18876)
if (port === 8848) throw new Error('别用 8848')
const base = `http://127.0.0.1:${port}`
if (await fetch(base).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-pos-'))
const lib = path.join(tmp, 'library'), data = path.join(tmp, 'data')
fs.mkdirSync(lib); fs.mkdirSync(data)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ proactive: { annotationMode: 'pages', segmentPages: 10, dailyMax: 300, dailyEventMax: 200, stuck: true, stuckMinutes: 8 } }))

// 第 1 节约 1.2 万字（两段），第 2 节约 4 千字，第 3 节（最后）约 1.2 万字
const para = (tag, i) => `<p>${tag}第${String(i).padStart(3, '0')}段开头，${'宋代的制度与社会变迁。'.repeat(8)}</p>`
const body = t => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN"><head><title>x</title></head><body>${t}</body></html>`
const paras = (tag, n, mid = '') => Array.from({ length: n }, (_, i) => (i === Math.floor(n * 0.6) ? mid : '') + para(tag, i)).join('\n')
const files = [
  ['pre.html', body('<h1>前言</h1><p>短短一段。历刘隐、\ue863、玢，奕<span>\ue844</span>。</p><p style="font-family:MyIcons">\ue838</p>')],
  ['a.html', body('<h1 id="s0">第一章 甲</h1>' + paras('甲', 120, '<h2 id="s2">第二节 先南后北</h2>'))],
  ['b.html', body('<h1>第二章 乙</h1>' + paras('乙', 40))],
  ['c.html', body('<h1>第三章 丙</h1>' + paras('丙', 120))],
]
const nav = [['前言', 'pre.html'], ['第一章 甲', 'a.html#s0'], ['第二节 先南后北', 'a.html#s2'], ['第二章 乙', 'b.html'], ['第三章 丙', 'c.html']]
const zip = {
  mimetype: strToU8('application/epub+zip'),
  'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  'content.opf': strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>长章测试</dc:title><dc:language>zh</dc:language><dc:identifier id="u">x</dc:identifier></metadata><manifest>${files.map((f, i) => `<item id="i${i}" href="${f[0]}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${files.map((f, i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`),
  'toc.ncx': strToU8(`<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${nav.map(([t, h], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${t}</text></navLabel><content src="${h}"/></navPoint>`).join('')}</navMap></ncx>`),
}
for (const [n, h] of files) zip[n] = strToU8(h)
fs.writeFileSync(path.join(lib, 'long.epub'), zipSync(zip))

let failed = 0, log = ''
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await fn(); if (v) return v; await sleep(150) } return null }
const api = async (url, b, method = b ? 'POST' : 'GET') => (await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json()
const mcp = async (name, a) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) })).json()).result.content.map(c => c.text).join('\n')

const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port) } })
for (const s of [server.stdout, server.stderr]) s.on('data', d => { log += d })
const channel = new AbortController()
let browser
try {
  const book = await until(async () => { try { return (await api('/api/books')).books.find(b => b.sectionCount) } catch { return null } })
  const id = book.id, url = `/api/books/${id}`
  fetch(`${base}/api/events?client=channel`, { signal: channel.signal }).then(async r => { for await (const _ of r.body); }).catch(() => {})
  await until(async () => (await api('/api/status')).online)
  const tasks = async () => (await api('/api/inbox/pending')).filter(i => i.meta.event === 'chapter_complete')
  const at = (section, inFrom, inTo) => api(`${url}/progress`, { section, inFrom, inTo, fraction: 0, label: '', reading: 1, readingSince: null })
  const read = async (n = 1) => { for (let i = 0; i < n; i++) await api(`${url}/progress`, { activeSeconds: 60 }) }

  const units = (await api(`${url}/companion`)).units
  console.log(units.map(u => `${u.start} ${u.title}`).join(' | '))
  const mid = units.find(u => u.start > 1 && u.start < 2)?.start - 1
  check('长章按字数切成两段，短章不切', units.filter(u => Math.floor(u.start) === 1).length === 2 && units.filter(u => Math.floor(u.start) === 2).length === 1 && mid > 0.4 && mid < 0.6)

  await at(1, 0, 0.05); await read(3)
  check('刚打开长文件、停 3 分钟：不派段评', (await tasks()).length === 0)
  await at(1, 0.05, 0.1)
  const sec = await mcp('read_book_section', { book_id: id, from: 1 })
  check('只能读到看过的地方', sec.includes('甲第005段') && !sec.includes('甲第020段') && sec.includes('后面的已省略'))
  check('查找不给没看过的', /没有命中/.test(await mcp('grep_book', { book_id: id, pattern: '甲第100段' })) && /共 1 处/.test(await mcp('grep_book', { book_id: id, pattern: '甲第005段' })))
  check('检索不给没看过的', !/甲第(0[2-9]|1)\d+段/.test(await mcp('search_book', { book_id: id, query: '甲第100段开头', mode: 'lexical' })))
  check('不能在没看过的地方留批注', /还没读到/.test(await mcp('add_annotation', { book_id: id, section: 1, quote: '甲第100段开头', note: 'x' })))
  check('引文后半句没看过也不能留', /还没读到/.test(await mcp('add_annotation', { book_id: id, section: 1, quote: Array.from({ length: 30 }, (_, i) => `甲第0${String(i).padStart(2, '0')}段开头，${'宋代的制度与社会变迁。'.repeat(8)}`).slice(5, 25).join(''), note: 'x' })))
  await api(`${url}/annotations`, { section: 1, quote: '甲第110段开头', style: 'highlight', color: 'blue' })
  check('没读到处的批注列出时有标记', /甲第110段[^}]*/.test(await mcp('list_annotations', { book_id: id })) && /还没读到这里/.test(await mcp('list_annotations', { book_id: id })))
  check('读到的位置告诉 Claude', /on_screen/.test(await mcp('get_reading_progress', { book_id: id })))

  check('老编码的字给 Claude 的是正式编码', (await mcp('read_book_section', { book_id: id, from: 0 })).includes('刘隐、䶮、玢，奕䜣'))
  for (let p = 0.1; p < mid; p += 0.05) { await at(1, p, Math.min(1, p + 0.05)); await read() }
  await at(1, mid + 0.01, mid + 0.06)
  let ts = await tasks()
  check('读过第一段才派，而且只派一次', ts.length === 1, ts.length)
  const task = ts[0]?.content ?? '', taskId = ts[0]?.meta.task_id
  const m = /from: 1, start_char: (\d+), end_char: (\d+)/.exec(task)
  check('任务写明只读哪一段', !!m, m?.[0])
  const seg = m ? await mcp('read_book_section', { book_id: id, from: 1, start_char: Number(m[1]), end_char: Number(m[2]) }) : ''
  check('按任务读到的正是这一段', seg.includes('甲第000段') && seg.includes('甲第050段') && !seg.includes('甲第070段'))
  check('任务范围内能留批注', /留下批注/.test(await mcp('add_annotation', { book_id: id, section: 1, quote: '甲第030段开头', note: '测试', task_id: taskId })))
  check('范围外（看过但不是这一段）不能带这个任务留', /不在里面/.test(await mcp('add_annotation', { book_id: id, section: 1, quote: '甲第063段开头', note: 'x', task_id: taskId })))

  for (let i = 0; i < 12; i++) { await at(1, 0.62 + i * 0.02, 0.66 + i * 0.02); await read() }
  check('一直往下读不会被当成卡住', !(await api('/api/inbox/pending')).some(i => i.meta.event === 'stuck'))

  await at(3, 0, 0.05)
  check('打开最后一节不算读完整本', !(await api(url)).finished)
  await at(3, 0.95, 1)
  check('看到最后一节末尾才算读完', !!(await api(url)).finished)

  // ---------- 页面 ----------
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  if (!fs.existsSync(chrome)) console.log('（没有 Chrome，跳过页面部分）')
  else {
    await api(`${url}/annotations`, { section: 1, quote: '甲第090段开头', style: 'highlight', color: 'blue' })
    await api(`${url}/annotations`, { section: 1, quote: '甲第002段开头', style: 'highlight', color: 'blue' })
    const puppeteer = (await import('puppeteer-core')).default
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, defaultViewport: { width: 1500, height: 860 } })
    const page = await browser.newPage()
    page.on('pageerror', e => check('页面没有报错', false, e.message))
    await page.goto(`${base}/reader.html?id=${id}`)
    const visible = () => page.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.range?.toString() ?? '')
    await until(visible)
    await page.evaluate(() => document.querySelector('foliate-view').goTo(0))
    check('老编码的字在页面上换成正式编码，图标字体不动', !!(await until(async () => /刘隐、䶮、玢，奕䜣。[^]*\ue838/.test(await visible()), 5000)))
    await page.evaluate(() => document.querySelector('foliate-view').goTo(1))
    await until(async () => (await visible()).includes('甲第002段'))
    const openTab = t => page.evaluate(t => document.querySelector(`#tabs [data-tab=${t}]`).click(), t)
    const popOpen = () => page.evaluate(() => !document.querySelector('#popover').hidden)
    await openTab('ann')
    const card = q => page.evaluate(q => [...document.querySelectorAll('#panel [data-ann]')].find(c => c.textContent.includes(q)).click(), q)
    await card('甲第090段')
    check('侧栏批注跳到所在那一屏', !!(await until(async () => (await visible()).includes('甲第090段'), 5000)))
    check('并打开这条批注', !!(await until(popOpen, 5000)))
    await page.type('#replyInput', '写了一半')
    // 点书页空白处（弹窗在侧栏旁边，点左栏的正文）
    await page.mouse.click(200, 400)
    check('点书页关掉批注弹窗', !!(await until(async () => !(await popOpen()), 2000)))
    await sleep(500)
    await card('甲第090段')
    await until(popOpen, 5000)
    check('写了一半的回复还在', await page.$eval('#replyInput', e => e.value) === '写了一半')
    await page.evaluate(() => document.querySelector('#popover [data-savenote]').click())
    await sleep(500)
    await page.mouse.click(200, 400)
    await sleep(300)
    await card('甲第090段')
    await until(popOpen, 5000)
    check('保存过的文字不会再当草稿带回来', await page.$eval('#replyInput', e => e.value) === '')
    await page.mouse.click(200, 400)
    await page.evaluate(() => document.querySelector('#display').click())
    await page.mouse.click(200, 400)
    check('点书页也关掉显示菜单', !!(await until(() => page.evaluate(() => document.querySelector('#displayMenu').hidden), 2000)))
    await openTab('toc')
    await page.evaluate(() => [...document.querySelectorAll('#panel .toc-item')].find(x => x.textContent.includes('第二节')).click())
    check('目录跳到同一文件里的第二节', !!(await until(async () => (await visible()).includes('甲第072段'), 5000)))
    check('目录高亮的是第二节', !!(await until(() => page.evaluate(() => document.querySelector('#panel .toc-item.current')?.textContent.includes('第二节')), 5000)))
    await page.evaluate(() => [...document.querySelectorAll('#panel .toc-item')].find(x => x.textContent.includes('第一章')).click())
    await until(async () => (await visible()).includes('甲第002段'), 5000)
    check('回到章首时高亮的是第一章', !!(await until(() => page.evaluate(() => document.querySelector('#panel .toc-item.current')?.textContent.includes('第一章')), 5000)))
    // 点书上的划线：弹窗照样能打开（不被「点书页关闭」抢掉）
    const pt = await until(() => page.evaluate(() => {
      const c = document.querySelector('foliate-view').renderer.getContents()[0], f = c.doc.defaultView.frameElement.getBoundingClientRect()
      const n = [...c.doc.querySelectorAll('p')].find(p => p.textContent.startsWith('甲第002段')).firstChild
      const g = c.doc.createRange(); g.setStart(n, 2); g.setEnd(n, 4)
      const r = g.getBoundingClientRect(); return { x: f.left + r.left + 5, y: f.top + r.top + 8 }
    }))
    await sleep(600)
    await page.mouse.click(pt.x, pt.y)
    check('点划线打开批注弹窗', !!(await until(popOpen, 3000)))
    const st = await until(async () => { const p = (await api('/api/books')).books[0].progress; return p?.inTo != null && p }, 6000)
    check('页面上报了节内位置', st && st.inFrom < st.inTo && st.inTo < 0.3, st && `${st.inFrom}–${st.inTo}`)
  }
} catch (e) { console.log(e); failed++ } finally {
  await browser?.close()
  channel.abort()
  server.kill()
  await sleep(500)
  if (failed) console.log(log.slice(-1500))
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(failed ? `\n${failed} 项没过` : '\n全部通过')
process.exit(failed ? 1 : 0)
