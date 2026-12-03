// README 截图：node scripts/shoot-readme.mjs <演示目录> --lang zh|en
// 演示目录由 scripts/make-demo.mjs 生成。起一个测试服务（端口 18857，只读这个目录），用本机 Chrome 拍：
// reader-chat / annotation / library / stats / book / settings-lang，中文存 docs/images/，英文存 docs/images/en/。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const li = args.indexOf('--lang')
const lang = li >= 0 ? args[li + 1] : 'zh'
const demo = args.find((a, i) => !a.startsWith('--') && i !== li + 1)
if (!demo || !['zh', 'en'].includes(lang)) { console.error('用法：node scripts/shoot-readme.mjs <演示目录> --lang zh|en'); process.exit(1) }
const demoDir = path.resolve(demo)
const PORT = Number(process.env.MOREAD_DEMO_PORT) || 18857
const base = `http://127.0.0.1:${PORT}`
const outDir = path.join(root, 'docs', 'images', ...(lang === 'en' ? ['en'] : []))
const SCALE = Number(process.env.SHOT_SCALE) || 1.5
const uiLang = lang === 'en' ? 'en' : 'zh-CN'
const sleep = ms => new Promise(r => setTimeout(r, ms))
fs.mkdirSync(outDir, { recursive: true })

// 阅读页会写回进度和阅读时长：在数据的副本上拍，演示目录保持原样可以重拍
const dataCopy = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-shoot-'))
fs.cpSync(path.join(demoDir, 'data'), dataCopy, { recursive: true })
try { await fetch(`${base}/api/books`); console.error(`端口 ${PORT} 已被占用，换一个：MOREAD_DEMO_PORT=…`); process.exit(1) } catch { /* 没人用 */ }
const server = spawn(process.execPath, ['server/index.js'], { cwd: root, stdio: 'ignore', env: { ...process.env, MOREAD_PORT: String(PORT), MOREAD_DATA_DIR: dataCopy, MOREAD_LIBRARY_DIR: path.join(demoDir, 'library') } })
const exited = new Promise(r => server.on('exit', r))
const stop = async () => { try { await fetch(`${base}/api/shutdown`, { method: 'POST' }) } catch {} await Promise.race([exited, sleep(5000)]); try { server.kill() } catch {} }
const api = async url => (await fetch(base + url)).json()

let browser
try {
  for (let i = 0; ; i++) { if (i > 120) throw new Error('服务没起来'); try { await api('/api/books'); break } catch { await sleep(500) } }
  // 书解析完、封面缓存好
  for (let i = 0; ; i++) {
    const { books } = await api('/api/books')
    if (books.every(b => ['ready', 'embedding'].includes(b.status?.stage))) break
    if (i > 240) throw new Error('书解析超时'); await sleep(500)
  }
  const { books } = await api('/api/books')
  const byTitle = re => books.find(b => re.test(b.title))
  const reading = books.filter(b => b.readStatus === 'reading').sort((a, b) => (b.lastOpened ?? '').localeCompare(a.lastOpened ?? ''))
  const finished = books.find(b => b.readStatus === 'finished')
  // 阅读页用「有讨论、有伴读对话」最多的在读书
  const richest = (await Promise.all(reading.map(async b => ({ b, n: (await api(`/api/books/${b.id}/messages`)).length })))).sort((x, y) => y.n - x.n)[0].b
  for (const b of books) await fetch(`${base}/api/books/${b.id}/cover`).catch(() => {})

  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, defaultViewport: { width: 1440, height: 900, deviceScaleFactor: SCALE } })
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(l => { try { localStorage.setItem('moread.lang', l); localStorage.setItem('moread.epubFlow', 'scrolled') } catch {} }, uiLang)
  const problems = []
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`))
  page.on('response', r => { if (r.status() >= 400 && !/cover/.test(r.url())) problems.push(`http ${r.status()} ${r.url()}`) })
  const go = async (p, wait = 3500) => { await page.goto(base + p, { waitUntil: 'load' }); await sleep(wait) }
  const save = async (name, opts = {}) => {
    const file = path.join(outDir, name)
    await page.screenshot({ path: file, ...opts })
    console.log(`${path.relative(root, file)}  ${(fs.statSync(file).size / 1024).toFixed(0)} KB`)
  }

  // 3. 书库
  await go('/', 4500)
  await page.evaluate(p => { const e = document.querySelector('#libPath'); if (e) e.textContent = p }, uiLang === 'en' ? 'D:/Books' : 'D:/书库')
  await save('library.png')

  // 4. 足迹页：上半部分
  await go('/stats.html', 4500)
  await save('stats.png', { clip: { x: 0, y: 0, width: 1440, height: 900 } })

  // 5. 纪念页
  await go(`/book.html?id=${finished.id}`, 4500)
  await save('book.png', { clip: { x: 0, y: 0, width: 1440, height: 900 } })

  // 6. 设置页的语言一节
  await go('/settings.html', 3500)
  const sec = await page.evaluateHandle(() => [...document.querySelectorAll('h2')].find(h => /Language/.test(h.textContent))?.closest('section, .card, .group') ?? null)
  const el = sec.asElement()
  if (!el) throw new Error('设置页没找到语言一节')
  const b2 = await el.boundingBox()
  await page.evaluate(y => window.scrollTo(0, Math.max(0, y - 40)), b2.y + await page.evaluate(() => scrollY))
  await sleep(500)
  const b3 = await el.boundingBox()
  await save('settings-lang.png', { clip: { x: Math.max(0, b3.x - 24), y: Math.max(0, b3.y - 24), width: Math.min(1440, b3.width + 48), height: b3.height + 48 } })

  // 阅读页放最后：它会写回进度（在数据副本上，不影响演示目录）
  // 1. 阅读页 + 伴读对话
  const richAnns = await api(`/api/books/${richest.id}/annotations`)
  const wavy = richAnns.find(a => a.author === 'claude' && a.style === 'wavy' && a.replies.length) ?? richAnns.find(a => a.style === 'wavy')
  await go(`/reader.html?id=${richest.id}&section=${wavy.section}`, 4500)
  await page.click('#tabs [data-tab=chat]'); await sleep(1500)
  // 「回到 …」的小条是跳转带出来的，截图里不要；对话从第一条看起
  await page.evaluate(() => { document.querySelectorAll('button').forEach(b => /^(回到|Back to)/.test(b.textContent.trim()) && (b.hidden = true)); document.querySelector('#panel').scrollTop = 0 })
  await sleep(300)
  await save('reader-chat.png')

  // 2. 批注弹窗（带讨论）
  await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: SCALE })   // 弹窗最高到窗口高度，高一点才不会被截断
  await go(`/reader.html?id=${richest.id}&ann=${wavy.id}`, 5000)
  const pop = await page.$('#popover')
  await sleep(800)   // 弹窗里的字体、回复排完版再量高度
  const box = pop && await pop.boundingBox()
  if (!box) throw new Error('批注弹窗没出来')
  // 弹窗连同左右一点书页一起截，看得出它是从哪段原文上开的
  const x0 = Math.max(0, box.x - 240), y0 = Math.max(0, box.y - 40)
  await save('annotation.png', { captureBeyondViewport: false, clip: { x: x0, y: y0, width: Math.min(1080 - x0, box.width + 480), height: box.height + 80 } })

  if (problems.length) console.log('页面上出现的问题：\n' + [...new Set(problems)].join('\n'))
} finally {
  await browser?.close()
  await stop()
  fs.rmSync(dataCopy, { recursive: true, force: true })
}
