// 朗读（听书）自检（web/tts.js + epub-view.js / pdf-view.js 的 ttsSource + reader.js 的时长结算）。
// 在演示数据的副本上起一个测试服务，用本机 Chrome（puppeteer-core）打开阅读器，注入假的 speechSynthesis，不碰 data/。
//   node scripts/test-tts.mjs [演示目录] [--lang zh|en] [--only 名字片段]
// 演示目录由 scripts/make-demo.mjs 生成；省略则临时生成一份。另外临时生成两本测试用 PDF（空白页、长句）。
// 端口默认 18863（MOREAD_TEST_PORT 可改），绝不用 8848。CHROME_PATH 可换 Chrome 路径。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null }
const lang = opt('--lang') ?? 'zh'
const only = opt('--only')
const port = Number(process.env.MOREAD_TEST_PORT || 18863)
if (port === 8848) throw new Error('别用 8848')
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sleep = ms => new Promise(r => setTimeout(r, ms))

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-tts-'))
let demo = args[0]
if (!demo) {
  demo = path.join(work, 'demo')
  execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), demo, '--lang', lang], { stdio: 'ignore' })
}
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'library')
fs.cpSync(path.join(demo, 'data'), dataDir, { recursive: true })
fs.cpSync(path.join(demo, 'library'), libDir, { recursive: true })

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, defaultViewport: { width: 1300, height: 820 }, args: ['--autoplay-policy=no-user-gesture-required'] })

// ---- 测试用 PDF ----
const zh = lang === 'zh'
const text = i => zh
  ? `<h2>第${i}页</h2><p>第${i}页的第一句话。这是用来测试朗读的句子。第${i}页的最后一句。</p>`
  : `<h2>Page ${i}</h2><p>This is the first sentence of page ${i}. It is used to test reading aloud. This is the last sentence of page ${i}.</p>`
async function makePdf(file, pages) {
  const p = await browser.newPage()
  await p.setContent(`<html lang="${lang}"><body style="font:18px/1.8 'Microsoft YaHei',Arial;margin:40px">${pages.map(h => `<div style="page-break-after:always;min-height:40px">${h}</div>`).join('')}</body></html>`)
  await p.pdf({ path: file, format: 'A5' })
  await p.close()
}
fs.mkdirSync(path.join(libDir, 'tts'), { recursive: true })
// 第 1 页有字、2–5 空白、6 有字、7–30 空白、31 有字
await makePdf(path.join(libDir, 'tts', 'blank.pdf'), Array.from({ length: 31 }, (_, i) => [1, 6, 31].includes(i + 1) ? text(i + 1) : '&nbsp;'))
// 第 1 页是一个很长的句子（会切成好几块读）
const longSent = zh ? Array.from({ length: 40 }, (_, i) => `这是长句里的第${i + 1}个小分句`).join('，') + '。' : Array.from({ length: 40 }, (_, i) => `this is clause number ${i + 1} of a long sentence`).join(', ') + '.'
await makePdf(path.join(libDir, 'tts', 'long.pdf'), [`<p>${longSent}</p>`, text(2)])

if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用，先关掉那个服务或换 MOREAD_TEST_PORT`)
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_TEST_NOTIFY: path.join(work, 'notify.log'), MOREAD_TEST_CLAUDE: path.join(work, 'no-claude.cmd') },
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
const mcp = async (name, a) => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) })
  return (await r.json()).result.content.map(c => c.text).join('\n')
}

// ---- 假的 speechSynthesis：按字数算说多久；可以让它失败、在 resume / onend 时调钩子 ----
const FAKE = `(() => {
  const spoken = (window.__spoken = [])
  let cur = null, timer = null
  const voices = [
    { name: 'Fake zh', lang: 'zh-CN', localService: true, voiceURI: 'fake-zh', default: true },
    { name: 'Fake en', lang: 'en-US', localService: true, voiceURI: 'fake-en', default: false },
    // 每种语言再加 4 个，用来测「常用」分组
    ...[2, 3, 4, 5].flatMap(i => [
      { name: 'Fake zh ' + i, lang: 'zh-CN', localService: true, voiceURI: 'fake-zh-' + i, default: false },
      { name: 'Fake en ' + i, lang: 'en-GB', localService: true, voiceURI: 'fake-en-' + i, default: false },
    ]),
  ]
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.rate = 1 } }
  const synth = {
    speaking: false, pending: false, paused: false, onvoiceschanged: null,
    getVoices: () => voices,
    addEventListener() {}, removeEventListener() {},
    speak(u) {
      cur = u; synth.speaking = true
      spoken.push({ text: u.text, rate: u.rate, t: Date.now() })
      if (window.__failAfterStart) { setTimeout(() => { if (cur === u) u.onstart?.({}) }, 5); setTimeout(() => { if (cur === u) { cur = null; synth.speaking = false; u.onerror?.({ error: 'synthesis-failed' }) } }, 25); return }
      if (window.__fail) { setTimeout(() => { if (cur === u) { cur = null; synth.speaking = false; u.onerror?.({ error: 'synthesis-failed' }) } }, 20); return }
      const ms = Math.max(60, u.text.length * (window.__msPerChar ?? 3) / u.rate)
      setTimeout(() => { if (cur === u) u.onstart?.({}) }, 5)
      timer = setTimeout(() => { if (cur === u) { cur = null; synth.speaking = false; u.onend?.({}); window.__onEnd?.(u) } }, ms)
    },
    cancel() { clearTimeout(timer); const u = cur; cur = null; synth.speaking = false; if (u) u.onerror?.({ error: 'canceled' }) },
    pause() { synth.paused = true },
    resume() { synth.paused = false; const h = window.__onResume; window.__onResume = null; h?.() },
  }
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
})()`

/** 打开阅读器（新标签页）。reqs 收集发往 /progress 的请求体 */
async function open(id, { msPerChar = 3 } = {}) {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(FAKE)
  await page.evaluateOnNewDocument(ms => { window.__msPerChar = ms }, msPerChar)
  const reqs = []
  page.on('request', r => { if (r.method() === 'POST' && /\/progress$/.test(r.url())) try { reqs.push(JSON.parse(r.postData() ?? '{}')) } catch {} })
  page.on('pageerror', e => console.log('  [pageerror]', e.message))
  if (process.env.TTS_DEBUG) page.on('console', m => ['error', 'warn', 'warning'].includes(m.type()) && console.log('  [console]', m.text().slice(0, 300)))
  await page.goto(`${base}/reader.html?id=${id}`, { waitUntil: 'networkidle2' })
  await page.waitForFunction(() => window.moreadTts && window.moreadViewer?.(), { timeout: 20000 })
  await sleep(800)
  return { page, reqs }
}
const st = page => page.evaluate(() => window.moreadTts._state())
const waitFor = async (page, fn, arg, ms = 10000) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 50 }, arg); return true } catch { return false } }
const spokenN = page => page.evaluate(() => window.__spoken.length)
/** 页面上有没有这句提示（界面语言跟浏览器走，中英文都认） */
const bodyHas = (page, ts) => page.evaluate(ts => ts.some(t => document.body.innerText.includes(t)), [ts].flat())
/** EPUB 叠加层里有没有朗读高亮（foliate 的 shadow root 是 closed，从 renderer 拿叠加层） */
const deepHas = (page, sel) => page.evaluate(sel => (document.querySelector('foliate-view')?.renderer?.getContents?.() ?? []).some(c => c.overlayer?.element?.querySelector(sel)), sel)
const pdfPage = page => page.evaluate(() => window.moreadViewer().currentPage())
const epubSec = page => page.evaluate(() => window.moreadViewer().getPosition()?.section)

let ok = 0, failed = 0
const check = async (name, fn) => {
  if (only && !name.includes(only)) return
  const pages = []
  try { await fn(p => (pages.push(p), p)); ok++; console.log(`  ✓ ${name}`) } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${String(e.message).split('\n').join('\n    ')}`) } finally { for (const p of pages) await p.close().catch(() => {}) }
}

try {
  for (let i = 0; ; i++) {
    try { const r = await fetch(`${base}/api/books`); if (r.ok) { const { books } = await r.json(); if (books.length && books.every(b => b.status.stage === 'ready')) break } } catch {}
    if (i > 150) throw new Error('测试服务没起来：\n' + log)
    await sleep(200)
  }
  const { books } = await api('/api/books')
  const blank = books.find(b => b.path.endsWith('blank.pdf')), long = books.find(b => b.path.endsWith('long.pdf'))
  const epubs = books.filter(b => /\.epub$/i.test(b.path))
  assert.ok(blank && long && epubs.length >= 2, '演示库里缺书')
  // 有好几个短小、相邻都是正文的章节的 EPUB（论语 / The Art of War）
  const multi = (zh ? epubs.find(b => b.title.startsWith('论语')) : epubs.find(b => /art of war/i.test(b.title))) ?? epubs[0]
  const epub = epubs.find(b => b !== multi) ?? epubs[0]
  // blank.pdf 的目录：甲 1–5、乙 6–30、丙 31
  const tocOut = await mcp('save_toc', { book_id: blank.id, entries: [{ title: zh ? '甲' : 'A', section: 1 }, { title: zh ? '乙' : 'B', section: 6 }, { title: zh ? '丙' : 'C', section: 31 }] })
  assert.match(tocOut, /目录已重建/)
  const go = (page, section) => page.evaluate(s => window.moreadViewer().goTo(s), section)

  console.log('1 听书时长')
  // 服务端记下的「认真读」/「开着没读」总秒数（离开页面时的补报是 keepalive 请求，从服务端看才准）
  const totals = async () => { await sleep(600); const r = (await api('/api/stats')).reading; return { active: r.seconds, idle: r.idleSeconds } }
  await check('1 听了几秒再暂停：这几秒算「开着没读」，暂停后补报也不算认真读', async use => {
    const t0 = await totals(), opened = Date.now()
    const { page } = await open(epub.id, { msPerChar: 60 }); use(page)
    await page.bringToFront(); await page.mouse.move(400, 300)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    const pre = Math.ceil((Date.now() - opened) / 1000)   // 开朗读之前那一小段（刚打开页面）照常算认真读，最多这么多秒
    await sleep(4000)
    await page.evaluate(() => window.moreadTts.pause())
    await sleep(600)
    await page.mouse.move(420, 320)
    await page.goto('about:blank')
    const t1 = await totals()
    const active = t1.active - t0.active, idle = t1.idle - t0.idle
    assert.ok(active <= pre + 1, `听书的时间被算成认真读了：认真读 ${active} 秒（开朗读前最多 ${pre} 秒），开着没读 ${idle} 秒`)
    assert.ok(idle >= 3, `听书的时间没有记成开着没读：开着没读 ${idle} 秒`)
  })
  await check('1 读了几秒再开朗读：读的这几秒照常算认真读；朗读中离开页面补报「开着没读」', async use => {
    const { page } = await open(epub.id, { msPerChar: 60 }); use(page)
    await page.bringToFront()
    const t0 = await totals()
    for (let i = 0; i < 8; i++) { await page.mouse.move(300 + i * 10, 300); await sleep(500) }
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await sleep(2500)
    await page.goto('about:blank')
    const t1 = await totals()
    const active = t1.active - t0.active, idle = t1.idle - t0.idle
    assert.ok(active >= 3, `开朗读之前读的时间丢了：认真读 ${active} 秒`)
    assert.ok(idle >= 2, `朗读中离开页面没有补报开着没读：开着没读 ${idle} 秒`)
  })

  console.log('2 EPUB 同章停止后重开')
  await check('2 同一章停止后再开始：句子照样高亮', async use => {
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await sleep(300)
    assert.ok(await deepHas(page, 'g.mo-tts-hl rect'), '第一次就没有高亮')
    await page.evaluate(() => window.moreadTts.stop())
    await sleep(300)
    assert.ok(!(await deepHas(page, 'g.mo-tts-hl')), '停止后高亮没去掉')
    const n = await spokenN(page)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, n => window.__spoken.length > n, n))
    await sleep(300)
    assert.ok(await deepHas(page, 'g.mo-tts-hl rect'), '重新开始后没有高亮（高亮回调还指着上一次的来源）')
  })

  console.log('3 首句点上一句 / 末句点下一句')
  await check('3 EPUB 在全书第一句点「上一句」：接着读这一句，不会停在播放中没声音', async use => {
    const { page } = await open(multi.id); use(page)
    await go(page, 0); await sleep(800)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    let hit = false
    for (let i = 0; i < 80 && !hit; i++) { await page.evaluate(() => document.querySelector('.tts-bar .prev').click()); await sleep(120); hit = await bodyHas(page, ['已经是第一句了', 'This is the first sentence']) }
    assert.ok(hit, '没走到第一句')
    const n = await spokenN(page)
    await sleep(800)
    const s = await st(page)
    const spoke = (await spokenN(page)) > n || await page.evaluate(() => speechSynthesis.speaking)
    assert.ok(s.state === 'paused' || (s.state === 'playing' && spoke), `状态 ${s.state}，却没有在读`)
  })
  await check('3 PDF 在最后一句点「下一句」：接着读这一句', async use => {
    const { page } = await open(blank.id, { msPerChar: 200 }); use(page)
    await go(page, 31); await sleep(800)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    let hit = false
    for (let i = 0; i < 20 && !hit; i++) { await page.evaluate(() => document.querySelector('.tts-bar .next').click()); await sleep(150); hit = await bodyHas(page, ['已经是最后一句了', 'This is the last sentence']) }
    assert.ok(hit, '没走到最后一句')
    const n = await spokenN(page)
    await sleep(800)
    const s = await st(page)
    const spoke = (await spokenN(page)) > n || await page.evaluate(() => speechSynthesis.speaking)
    assert.ok(s.state === 'paused' || (s.state === 'playing' && spoke), `状态 ${s.state}，却没有在读`)
  })

  console.log('4 PDF 空白页')
  await check('4 第 1 页读完、正在跳过空白页时停止：不再翻页', async use => {
    const { page } = await open(blank.id); use(page)
    await go(page, 1); await sleep(800)
    // 第 1 页最后一句一读完就停止（这时正在往后找有字的页）
    await page.evaluate(last => { window.__onEnd = u => { if (u.text.includes(last)) setTimeout(() => window.moreadTts.stop(), 0) } }, zh ? '最后一句' : 'last sentence')
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.moreadTts._state().state === 'idle' && window.__spoken.length > 0))
    const at = await pdfPage(page)
    await sleep(7000)
    assert.equal(await pdfPage(page), at, '停止后还在翻页')
    assert.ok(at < 6, `停止时已经翻到第 ${at} 页`)
  })
  await check('4「读完本章」：本章后面是空白页时，不越过本章翻到下一章', async use => {
    const { page } = await open(blank.id); use(page)
    await go(page, 1); await sleep(800)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await page.evaluate(() => { const s = document.querySelector('.tts-bar .tm'); s.value = 'chapter'; s.dispatchEvent(new Event('change')) })
    assert.ok(await waitFor(page, () => window.moreadTts._state().state === 'idle', null, 15000), '没有停')
    await sleep(500)
    assert.ok(await pdfPage(page) < 6, `翻到了第 ${await pdfPage(page)} 页（下一章）`)
    assert.ok(!(await page.evaluate(() => window.__spoken.some(s => /6/.test(s.text)))), '读到了下一章')
  })
  await check('4 连着很多页没有文字：跳过一定页数就停下提示，不把全书找一遍', async use => {
    const { page } = await open(blank.id); use(page)
    await go(page, 6); await sleep(800)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.moreadTts._state().state === 'idle' && window.__spoken.length > 0, null, 15000), '15 秒还没停')
    assert.ok(!(await page.evaluate(() => window.__spoken.some(s => /31/.test(s.text)))), '读到了第 31 页')
    assert.ok(await pdfPage(page) < 31)
  })

  console.log('5 取句途中暂停')
  await check('5 第一句还在加载时暂停，再继续：照样开读', async use => {
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => { window.__onResume = () => window.moreadTts.pause() })   // start() 里调 synth.resume() 的那一刻暂停
    await page.evaluate(() => window.moreadTts.start())
    await sleep(800)
    assert.equal((await st(page)).state, 'paused', '前提：开头就暂停了')
    await page.evaluate(() => window.moreadTts.resume())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0, null, 3000), '继续之后没有声音')
  })
  await check('5 取下一句途中暂停，继续后读的是取回来的那句（不重读上一句、不跳句）', async use => {
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => {
      const v = window.moreadViewer(), orig = v.ttsSource
      v.ttsSource = o => {
        const s = orig(o), next = s.next
        s.next = async (...a) => {
          const pausing = window.__pauseOnNext
          window.__pauseOnNext = false
          if (pausing) setTimeout(() => window.moreadTts.pause(), 0)
          const r = await next.apply(s, a)
          if (pausing) { await new Promise(res => setTimeout(res, 400)); window.__nextText = r?.text ?? null }
          return r
        }
        return s
      }
    })
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length >= 2))
    await page.evaluate(() => { window.__pauseOnNext = true })
    assert.ok(await waitFor(page, () => window.__nextText !== undefined && window.moreadTts._state().state === 'paused'))
    const { n, want } = await page.evaluate(() => ({ n: window.__spoken.length, want: window.__nextText }))
    assert.ok(want, '前提：取到了下一句')
    await sleep(300)
    await page.evaluate(() => window.moreadTts.resume())
    assert.ok(await waitFor(page, n => window.__spoken.length > n, n, 3000))
    const got = await page.evaluate(n => window.__spoken[n].text, n)
    assert.ok(want.startsWith(got.slice(0, 12)), `继续后读的是「${got.slice(0, 30)}」，应该是「${want.slice(0, 30)}」`)
  })

  console.log('6 朗读中跳到别的章')
  await check('6 读甲章时跳到丙章：接着读甲章，读完读乙章，页面留在丙章', async use => {
    const { page } = await open(multi.id, { msPerChar: 10 }); use(page)
    const toc = await page.evaluate(() => window.moreadViewer().getPosition())
    const k = toc.section + 1
    await go(page, k); await sleep(1000)
    assert.equal(await epubSec(page), k)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await go(page, k + 2); await sleep(300)
    assert.equal(await epubSec(page), k + 2, '前提：跳到了丙章')
    assert.equal((await st(page)).cur?.section, k, '跳走后朗读的节号变成了丙章')
    const n = await spokenN(page)
    assert.ok(await waitFor(page, n => window.__spoken.length > n, n))
    assert.ok([k, k + 1].includes((await st(page)).cur?.section), `接着读的是第 ${(await st(page)).cur?.section} 节`)
    assert.ok(await waitFor(page, k => window.moreadTts._state().cur?.section !== k, k, 90000), '甲章读不完')
    assert.equal((await st(page)).cur?.section, k + 1, '甲章读完后没有接着读乙章')
    assert.equal(await epubSec(page), k + 2, '页面被朗读翻走了')
    await sleep(500)
    // 回到朗读处：页面翻到乙章，高亮跟上
    await page.evaluate(() => document.querySelector('.tts-bar .back').click())
    // 页面翻回朗读处，之后跟着朗读走（朗读读到哪页面就在哪）
    assert.ok(await waitFor(page, () => window.moreadViewer().getPosition()?.section === window.moreadTts._state().cur?.section && !window.moreadTts._state().detached, null, 3000), `「回到朗读处」后页面在第 ${await epubSec(page)} 节，朗读在第 ${(await st(page)).cur?.section} 节`)
    await sleep(300)
    assert.ok(await deepHas(page, 'g.mo-tts-hl rect'), '回到朗读处后没有高亮')
  })

  console.log('7 合成失败')
  await check('7 语音连续合成失败：暂停并提示，不会无声地一路读下去、自动翻页', async use => {
    const { page } = await open(multi.id); use(page)
    const sec = await epubSec(page)
    await page.evaluate(() => { window.__fail = true })
    await page.evaluate(() => window.moreadTts.start())
    await waitFor(page, () => window.moreadTts._state().state === 'paused', null, 3000)
    const tip = await bodyHas(page, ['没有发出声音', 'made no sound'])
    await sleep(1500)
    const s = await st(page)
    assert.equal(s.state, 'paused', `状态 ${s.state}`)
    assert.ok(await spokenN(page) <= 4, `试了 ${await spokenN(page)} 次`)
    assert.equal(await epubSec(page), sec, '自动翻走了')
    assert.ok(tip, '没有提示')
  })

  console.log('8 连点')
  await check('8 快速连续调两次语速：当前句只重读一次', async use => {
    const { page } = await open(epub.id, { msPerChar: 60 }); use(page)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await sleep(200)
    const n = await spokenN(page)
    await page.evaluate(() => { const r = document.querySelector('.tts-bar .rate-in'); r.value = 1.5; r.dispatchEvent(new Event('change')); r.value = 1.6; r.dispatchEvent(new Event('change')) })
    await sleep(400)
    const got = await page.evaluate(n => window.__spoken.slice(n), n)
    assert.ok(got.length >= 1 && got[0].rate === 1.6, JSON.stringify(got))
    assert.ok(got.length < 2 || got[1].text !== got[0].text, `当前句重读了两遍：${JSON.stringify(got)}`)
  })
  await check('8 双击开始再马上停止：慢的准备回来后不会又开读', async use => {
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => { const t = window.moreadTts; t.start(); t.start(); t.stop() })
    await sleep(2000)
    assert.equal((await st(page)).state, 'idle')
    assert.equal(await spokenN(page), 0)
  })

  console.log('11 定时、多个标签页、离开页面')
  await check('11 长句分块读时定时到点：当块读完就停，不读完整句', async use => {
    const { page } = await open(long.id, { msPerChar: 8 }); use(page)
    await page.evaluate(() => localStorage.setItem('moread.tts.minuteMs', '50'))   // 「15 分钟」= 0.75 秒
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await page.evaluate(() => { const s = document.querySelector('.tts-bar .tm'); s.value = '15'; s.dispatchEvent(new Event('change')) })
    await sleep(3500)
    const s = await st(page)
    await page.evaluate(() => localStorage.removeItem('moread.tts.minuteMs'))
    assert.equal(s.state, 'idle', '到点了还在读')
    assert.ok(await spokenN(page) <= 3, `读了 ${await spokenN(page)} 块`)
  })
  await check('11 另一个标签页开始朗读：这个标签页暂停', async use => {
    const a = use((await open(epub.id, { msPerChar: 60 })).page), b = use((await open(multi.id, { msPerChar: 60 })).page)
    await a.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(a, () => window.__spoken.length > 0))
    await b.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(b, () => window.__spoken.length > 0))
    await sleep(500)
    assert.equal((await st(b)).state, 'playing')
    assert.notEqual((await st(a)).state, 'playing', '两个标签页同时在读')
  })
  await check('11 离开页面（pagehide）：完整停止', async use => {
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
    await sleep(200)
    assert.equal((await st(page)).state, 'idle')
  })

  console.log('第二轮复核')
  await check('复核 1 每次开口后紧接着报错：失败照样计数，三次后暂停', async use => {
    const { page } = await open(multi.id); use(page)
    const sec = await epubSec(page)
    await page.evaluate(() => { window.__failAfterStart = true })
    await page.evaluate(() => window.moreadTts.start())
    await waitFor(page, () => window.moreadTts._state().state === 'paused', null, 4000)
    await sleep(800)
    const s = await st(page)
    assert.equal(s.state, 'paused', `状态 ${s.state}，已经试了 ${await spokenN(page)} 次`)
    assert.ok(await spokenN(page) <= 4, `试了 ${await spokenN(page)} 次`)
    assert.equal(await epubSec(page), sec)
  })
  await check('复核 2 EPUB 跨章载入途中停止：载入回来后不再画出高亮', async use => {
    const { page } = await open(multi.id, { msPerChar: 2 }); use(page)
    const k = (await page.evaluate(() => window.moreadViewer().getPosition())).section + 1
    await go(page, k); await sleep(800)
    // 让翻到下一章慢一点：翻章一开始就停止朗读
    await page.evaluate(() => {
      const r = document.querySelector('foliate-view').renderer, orig = r.nextSection.bind(r)
      r.nextSection = async () => { setTimeout(() => window.moreadTts.stop(), 0); await new Promise(res => setTimeout(res, 300)); return orig() }
    })
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0 && window.moreadTts._state().state === 'idle', null, 60000), '没读到章末')
    await sleep(1500)
    assert.ok(!(await deepHas(page, 'g.mo-tts-hl')), '停止后又画出了高亮')
  })
  await check('复核 3「读完本章」时在章末手动点「下一句」：不读到下一章', async use => {
    const { page } = await open(blank.id, { msPerChar: 200 }); use(page)
    await go(page, 1); await sleep(800)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    await page.evaluate(() => { const s = document.querySelector('.tts-bar .tm'); s.value = 'chapter'; s.dispatchEvent(new Event('change')) })
    for (let i = 0; i < 6; i++) { await page.evaluate(() => document.querySelector('.tts-bar .next')?.click()); await sleep(250) }
    await sleep(1000)
    assert.ok(!(await page.evaluate(() => window.__spoken.some(s => /6/.test(s.text)))), '读到了下一章：' + JSON.stringify(await page.evaluate(() => window.__spoken.map(s => s.text))))
    assert.ok(await pdfPage(page) < 6, `翻到了第 ${await pdfPage(page)} 页`)
  })
  await check('复核 4 播放 0.4 秒、暂停 0.1 秒地来回切：只有暂停的那些时间算认真读', async use => {
    const { page } = await open(epub.id, { msPerChar: 60 }); use(page)
    await page.bringToFront(); await page.mouse.move(400, 300)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    const t0 = await totals()
    await page.evaluate(() => new Promise(res => {
      // 先暂停 0.5 秒，之后每轮「继续 → 读 0.4 秒 → 暂停 0.1 秒」：每次继续都落在 0.5 秒整，
      // 按「切换那一刻的状态」四舍五入归类的话，每 0.5 秒就会多记 1 秒认真读
      const t = window.moreadTts, end = Date.now() + 10000
      const mv = () => document.dispatchEvent(new MouseEvent('mousemove'))
      const loop = () => {
        if (Date.now() > end) return res()
        t.resume()
        setTimeout(() => { t.pause(); mv(); setTimeout(loop, 100) }, 400)
      }
      t.pause(); mv()
      setTimeout(loop, 500)
    }))
    await page.evaluate(() => window.moreadTts.pause())
    await page.goto('about:blank')
    const t1 = await totals()
    const active = t1.active - t0.active, idle = t1.idle - t0.idle
    assert.ok(active <= 4, `10 秒里大多在朗读，却记了认真读 ${active} 秒（开着没读 ${idle} 秒）`)
    assert.ok(idle >= 6, `开着没读只记了 ${idle} 秒`)
  })

  console.log('12 常用语音')
  // 第 n 个语音的 voiceURI（zh 演示用 fake-zh-*，en 演示用 fake-en-*）
  const VO = n => (zh ? 'fake-zh' : 'fake-en') + (n === 1 ? '' : '-' + n)
  const fresh = async () => { const { page } = await open(epub.id); await page.evaluate(() => localStorage.removeItem('moread.tts')); await page.close() }
  // 读一段：开始（按当前下拉框选的语音计数）→ 等开口 → 把下拉框换成 next → 停止
  const session = async (page, next) => {
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0), '没开口')
    if (next) await page.evaluate(u => { const s = document.querySelector('.tts-bar .voice'); s.value = u; s.dispatchEvent(new Event('change')) }, next)
    await page.evaluate(() => window.moreadTts.stop())
  }
  const groups = page => page.evaluate(() => [...document.querySelectorAll('.tts-bar .voice optgroup')].map(g => ({ g: g.dataset.g, labels: [...g.children].map(o => o.value) })))
  const common = page => page.evaluate(() => { const g = document.querySelector('.tts-bar .voice optgroup[data-g=common]'); return g ? [...g.children].map(o => o.value) : null })

  await check('12 没用过语音：没有「常用」分组（只开过界面、没开读时不计数）；开读一次后「常用」只有这一个', async use => {
    await fresh()
    const { page } = await open(epub.id); use(page)
    const stored = await page.evaluate(() => localStorage.getItem('moread.tts'))
    assert.ok(!stored || !JSON.parse(stored).voiceUse, '没开读就记了使用次数：' + stored)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    const gs = await groups(page)
    assert.deepEqual((await common(page)), [VO(1)], '「常用」应只有开读用的默认语音：' + JSON.stringify(gs))
    const all = gs.find(g => g.g === 'all')
    assert.ok(all && all.labels.length === 5, '「全部语音」应有 5 个 ' + (zh ? '中文' : '英文') + '语音：' + JSON.stringify(gs))
  })

  await check('12 用过几个语音后：「常用」按次数排，同次数按最近使用，最多 4 个，排在最前面', async use => {
    await fresh()
    const { page } = await open(epub.id); use(page)
    // 开始时用的语音依次为：默认（VO 1）、5、2、4、3、3、1、1
    // 次数：1 为 3 次、3 为 2 次、2 / 4 / 5 各 1 次（5 最早、2 次之、4 最近）；另外最后再开始一次 VO(1)，共 4 次
    const plan = [1, 5, 2, 4, 3, 3, 1, 1]
    for (let i = 0; i < plan.length; i++) await session(page, i + 1 < plan.length ? VO(plan[i + 1]) : null)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0))
    // 期望：1（4 次）、3（2 次）、再 4 / 2 按最近使用排；5 只用过 1 次且最早，被挤掉
    assert.deepEqual(await common(page), [VO(1), VO(3), VO(4), VO(2)], '常用顺序不对')
    const gs = await groups(page)
    assert.deepEqual(gs.filter(g => g.g).map(g => g.g), ['common', 'all'], '分组：' + JSON.stringify(gs))
    const sel = await page.evaluate(() => [...document.querySelectorAll('.tts-bar .voice option:checked')].map(o => o.value))
    assert.deepEqual(sel, [VO(1)], '当前语音应只被选中一次：' + JSON.stringify(sel))
  })

  await check('12 旧配置（没有使用次数）照常工作：读得出，选中原来的语音，开始一次就出现在「常用」', async use => {
    await fresh()
    const { page: p0 } = await open(epub.id)
    await p0.evaluate((k, u) => localStorage.setItem('moread.tts', JSON.stringify({ rate: 1, voices: { [k]: u } })), zh ? 'zh' : 'en', VO(3))
    await p0.close()
    const { page } = await open(epub.id); use(page)
    await page.evaluate(() => window.moreadTts.start())
    assert.ok(await waitFor(page, () => window.__spoken.length > 0), '旧配置下没有声音')
    const sel = await page.evaluate(() => document.querySelector('.tts-bar .voice').value)
    assert.equal(sel, VO(3), '没选中原来的语音')
    assert.deepEqual(await common(page), [VO(3)])
  })

  console.log(failed ? `\n${failed} 项没通过，${ok} 项通过` : `\n全部通过（${ok} 项）`)
  if (failed) process.exitCode = 1
} catch (e) {
  console.error(e)
  console.error('\n--- 服务日志 ---\n' + log.slice(-3000))
  process.exitCode = 1
} finally {
  await browser.close().catch(() => {})
  server.kill()
  await sleep(300)
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
