// 自检：双伴读的界面（名字 / 颜色 / 筛选 / @ 点名 / 启动按钮 / 设置 / 手机）。临时书和数据；接口里的双伴读字段在浏览器侧拦截伪造，不启动任何伴读。
// 用法：node scripts/test-duo-ui.mjs [截图目录]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'
import puppeteer from 'puppeteer-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18761), base = `http://127.0.0.1:${port}`
if (await fetch(base).then(() => true, () => false)) throw new Error(`${base} 已被占用`)
const shots = process.argv[2]
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-duo-'))
const lib = path.join(tmp, 'library'), data = path.join(tmp, 'data')
fs.mkdirSync(lib); fs.mkdirSync(data)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ reminders: { enabled: false } }))
const quote = '宋代的制度与社会变迁'
const zip = {
  mimetype: strToU8('application/epub+zip'),
  'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  'content.opf': strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>双伴读测试书</dc:title><dc:language>zh</dc:language><dc:identifier id="u">duo-1</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c" href="c.html" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c"/></spine></package>'),
  'toc.ncx': strToU8('<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap><navPoint id="n" playOrder="1"><navLabel><text>第一章</text></navLabel><content src="c.html"/></navPoint></navMap></ncx>'),
  'c.html': strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN"><head><title>x</title></head><body><h1>第一章</h1>${`<p>${(quote + '。').repeat(6)}</p>`.repeat(20)}</body></html>`),
}
fs.writeFileSync(path.join(lib, 'd.epub'), zipSync(zip))

let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(60) } return null }

const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port) } })
let log = ''
for (const s of [server.stdout, server.stderr]) s.on('data', d => { log += d })
let browser
const watchdog = setTimeout(() => { console.log('✗ 超时', log.slice(-800)); browser?.close(); server.kill(); process.exit(1) }, 110000)

// ---------- 假的双伴读数据 ----------
const fake = {
  duo: true, speaking: 'agy', online: ['claude', 'agy'], installed: true, serverDuo: true,
  settings: { enabled: true, tasks: 'alternate', crossTalk: 2 },
  posts: [], launches: [],
}
const at = n => new Date(Date.now() - (60 - n) * 60000).toISOString()
const claudeModel = 'claude-opus-5-5', gemModel = 'gemini-4-hydrogen-medium'
const ann = (id, o) => ({ id, section: 1, quote, color: 'purple', style: 'wavy', note: '', replies: [], createdAt: at(1), ...o })
const annotations = [
  ann('a1', { author: 'claude', by: 'claude', model: claudeModel, note: '这里的「变迁」是全章的线索。', replies: [{ author: 'claude', by: 'agy', model: gemModel, text: '补一个角度：也可以看成财政问题。', to: 'claude', at: at(2) }, { author: 'me', text: '有意思', at: at(3) }] }),
  ann('a2', { author: 'claude', by: 'agy', model: gemModel, note: '和上一节的科举有呼应。' }),
  ann('a3', { author: 'claude', model: gemModel, note: '旧数据：只有模型。' }),
  ann('a4', { author: 'claude', note: '旧数据：什么都没有。' }),
  ann('a5', { author: 'me', note: '我自己的想法' }),
]
const messages = [
  { id: 'm1', role: 'user', text: '@Gemini 怎么看？', at: at(4), section: 1 },
  { id: 'm2', role: 'claude', by: 'agy', model: gemModel, text: '我觉得重点在制度。', to: 'claude', at: at(5), section: 1 },
  { id: 'm3', role: 'claude', by: 'claude', model: claudeModel, text: '同意一半，社会层面也要看。', to: 'user', at: at(6), section: 1 },
]
const companions = () => [['claude', 'Claude', claudeModel], ['agy', 'Gemini', gemModel]].map(([backend, name, model]) => ({ backend, name, model, online: fake.online.includes(backend), busy: null }))
const status = real => {
  if (!fake.duo) return real
  const online = fake.online.length > 0
  return { ...real, online, ai: 'claude', defaultBackend: 'claude', model: online ? claudeModel : null, busy: null, canLaunch: true, launching: false, duo: { enabled: true, companions: companions(), speaking: online ? fake.speaking : null, next: online && fake.speaking === 'agy' ? 'claude' : null } }
}
const json = (req, body) => req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
async function intercept(req) {
  const u = new URL(req.url()), p = u.pathname, m = req.method()
  try {
    if (p === '/api/status') return json(req, status(await (await fetch(base + p)).json()))
    if (p === '/api/agy/models') return json(req, fake.installed ? [{ id: gemModel }] : { installed: false })
    if (p === '/api/host') return json(req, { reader: true, wake: true, online: false, launching: false, canLaunch: true, ai: 'claude', defaultBackend: 'claude', agy: true })
    if (p === '/api/companion/launch') { fake.launches.push(req.postData() ?? ''); return json(req, { ok: true }) }
    if (p === '/api/settings') {
      const real = await (await fetch(base + p)).json()
      if (m === 'POST') { const body = JSON.parse(req.postData()); fake.posts.push(body); if (body.companion?.duo) fake.settings = body.companion.duo }
      real.agyInstalled = fake.installed
      if (fake.serverDuo) real.settings.companion.duo = fake.settings
      else delete real.settings.companion.duo
      return json(req, real)
    }
    if (fake.duo && m === 'GET' && /\/api\/books\/[^/]+\/annotations$/.test(p)) return json(req, annotations)
    if (fake.duo && m === 'GET' && /\/api\/books\/[^/]+\/messages$/.test(p)) return json(req, messages)
    if (m === 'POST' && /\/(ask|replies)$/.test(p)) return json(req, {})
    if (p === '/api/review') return json(req, { books: [{ id: 'b1', title: '书', format: 'epub' }], annotations: annotations.map(a => ({ ...a, bookId: 'b1' })), notes: [] })
    return req.continue()
  } catch { req.abort().catch(() => {}) }
}

try {
  const book = await until(async () => (await (await fetch(`${base}/api/books`)).json()).books.find(b => b.sectionCount), 30000)
  if (!book) throw new Error('书没解析好 ' + log.slice(-500))
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser = await puppeteer.launch({ executablePath: chrome, headless: true })
  const errors = []
  const mk = async (phone = false, lang = 'zh-CN') => {
    const ctx = await browser.createBrowserContext()
    const p = await ctx.newPage()
    await p.setViewport(phone ? { width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { width: 1280, height: 800 })
    await p.evaluateOnNewDocument(l => { try { if (!sessionStorage.getItem('t.init')) { sessionStorage.setItem('t.init', '1'); localStorage.setItem('m.tip', '1'); localStorage.setItem('moread.lang', l); localStorage.setItem('moread.side', 'open') } } catch {} }, lang)
    p.on('pageerror', e => errors.push(e.message))
    p.on('dialog', d => d.accept())
    await p.setRequestInterception(true)
    p.on('request', intercept)
    return p
  }
  const shot = async (p, n) => { if (shots) { await sleep(400); await p.screenshot({ path: path.join(shots, `${n}.png`) }) } }
  const texts = (p, sel) => p.$$eval(sel, els => els.map(e => e.textContent.trim()))
  const has = (p, sel) => p.$(sel).then(Boolean)
  const overflow = p => p.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  const tab = async (p, t) => { await p.click(`#tabs [data-tab=${t}]`); await sleep(150) }
  const theme = async (p, t) => { await p.evaluate(t => moreadTheme.set(t), t); await sleep(250) }
  // 名字与头像的对比度（WCAG）；返回不到 4.5 的那些
  const lowContrast = p => p.evaluate(() => {
    const rgb = c => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data] }
    const lum = c => { const [r, g, b] = c.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b }
    const bg = el => { for (; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === 255) return c } return rgb(getComputedStyle(document.body).backgroundColor) }
    return [...document.querySelectorAll('.who-name, .avatar.by-claude, .avatar.by-agy')].filter(el => el.getClientRects().length).map(el => {
      const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg(el)), r = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
      return r < 4.5 ? `${el.className} ${r.toFixed(2)}` : ''
    }).filter(Boolean)
  })
  const menu = p => p.$$eval('.mention-menu button', b => b.map(x => x.textContent + (x.getAttribute('aria-selected') === 'true' ? '*' : '')))
  const value = (p, sel) => p.$eval(sel, e => e.value)
  /** 在一个输入框里走一遍 @ 菜单 */
  async function mention(p, sel, label) {
    await sleep(300)   // 手机面板滑出的动画
    await p.click(sel); await p.type(sel, '看看@')
    check(`${label}：打 @ 出两项菜单`, (await menu(p)).join() === '@Claude*,@Gemini', await menu(p))
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter')
    check(`${label}：下键、回车插入「@Gemini 」`, await value(p, sel) === '看看@Gemini ' && !(await has(p, '.mention-menu')), JSON.stringify(await value(p, sel)))
    await p.type(sel, '@c')
    check(`${label}：按字母过滤`, (await menu(p)).join() === '@Claude*')
    await p.keyboard.press('Escape')
    check(`${label}：Esc 只关菜单`, !(await has(p, '.mention-menu')) && !!(await p.$(sel)) && await p.$eval(sel, e => !!e.getClientRects().length))
    await p.$eval(sel, e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })) })
  }

  // ---------- 单伴读：和以前一样 ----------
  {
    fake.duo = false; fake.serverDuo = false
    const p = await mk()
    await p.goto(`${base}/reader.html?id=${book.id}`)
    await p.waitForSelector('#presence .dot-status')
    await tab(p, 'ann')
    check('单伴读：没有 data-duo、没有彩色名字', !(await has(p, 'html[data-duo]')) && !(await has(p, '.who-name')))
    check('单伴读：筛选还是三项', (await texts(p, '#panel .chip[data-filter]')).join() === '全部,我的,Claude')
    check('单伴读：顶栏还是「Claude 离线」', (await texts(p, '#presence')).join() === 'Claude 离线')
    await tab(p, 'chat'); await p.type('#chatInput', '@')
    check('单伴读：打 @ 不出菜单', !(await has(p, '.mention-menu')))
    await p.goto(`${base}/settings.html`); await p.waitForSelector('#s-companion')
    check('服务端没有 companion.duo 时设置页不出现开关', !(await has(p, '[data-path="companion.duo.enabled"]')))
    await p.browserContext().close()
    fake.duo = true; fake.serverDuo = true
  }

  // ---------- 电脑版 ----------
  const p = await mk()
  await p.goto(`${base}/reader.html?id=${book.id}`)
  await p.waitForSelector('#presence .who-pres')
  check('顶栏两位都在', (await texts(p, '#presence .who-pres')).join() === 'Claude,Gemini')
  await tab(p, 'ann')
  check('筛选分成 Claude、Gemini', (await texts(p, '#panel .chip[data-filter]')).join() === '全部,我的,Claude,Gemini')
  check('批注按 by 定名字（缺 by 按模型，再缺算 Claude）', (await texts(p, '#panel .card .head .who-name')).join() === 'Claude,Gemini,Gemini,Claude', await texts(p, '#panel .card .head .who-name'))
  await p.click('#panel [data-expandall]')
  check('回复带名字和「对 Claude 说」', (await texts(p, '#panel .reply .model-line')).some(t => t.startsWith('Gemini') && t.endsWith('对 Claude 说')), await texts(p, '#panel .reply .model-line'))
  await shot(p, 'desk-light-ann')
  await p.click('#panel [data-filter=agy]')
  check('筛 Gemini 只剩 Gemini 写过开头的', (await p.$$eval('#panel .card', c => c.map(x => x.dataset.ann))).join() === 'a2,a3')
  await p.click('#panel [data-filter=all]')
  await p.click('#panel [data-cardreply=a1]')
  await mention(p, '#panel [data-replyfor=a1]', '卡片回复框')
  await tab(p, 'chat')
  check('面板消息：名字、对谁说', (await texts(p, '#panel .msg.claude .who')).join('|') === 'Gemini对 Claude 说|Claude', await texts(p, '#panel .msg.claude .who'))
  check('面板下方写谁在说、轮到谁', (await texts(p, '#chatHint')).join() === 'Gemini 正在说… · 然后是 Claude', await texts(p, '#chatHint'))
  check('泛指的话换成「伴读」，输入框提示 @', (await p.$eval('#chatInput', e => e.placeholder)).startsWith('和两位说点什么…（@ 点名'))
  await mention(p, '#chatInput', '面板输入框')
  // 组字中：回车是给输入法的
  await p.type('#chatInput', '@')
  await p.$eval('#chatInput', e => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })))
  check('组字时回车不选中', await value(p, '#chatInput') === '@' && !!(await has(p, '.mention-menu')))
  await shot(p, 'desk-light-chat-mention')
  await p.keyboard.press('Escape')
  await p.$eval('#chatInput', e => { e.value = '' }); await p.type('#chatInput', 'a@')
  check('邮箱那样的 a@ 不出菜单', !(await has(p, '.mention-menu')))
  await p.$eval('#chatInput', e => { e.value = '' })
  for (const t of ['light', 'dark', 'sepia', 'green']) {
    await theme(p, t)
    await tab(p, 'chat')
    let low = await lowContrast(p)
    await tab(p, 'ann')
    low = [...low, ...await lowContrast(p)]
    check(`${t} 主题：名字和头像对比度 ≥ 4.5`, !low.length, low.join('; '))
    if (t !== 'light') { await tab(p, t === 'dark' ? 'chat' : 'ann'); await shot(p, `desk-${t}`) }
  }
  await theme(p, 'light')
  // 批注弹出框（书页上点划线走的同一个函数：从侧栏「更多…」打开）
  await tab(p, 'ann')
  await p.evaluate(() => { const b = document.querySelector('[data-cardmore]') ?? document.querySelector('#panel [data-ann=a2]'); b.click() })
  if (await until(() => p.$('#popover:not([hidden]) #replyInput'), 3000)) {
    await mention(p, '#replyInput', '批注弹出框')
    check('弹出框里的按钮措辞', (await texts(p, '#popover [data-reply]')).join().match(/^(回复|问伴读)$/), await texts(p, '#popover [data-reply]'))
    await p.type('#replyInput', '@'); await p.click('.mention-menu button:nth-child(2)')
    check('鼠标点菜单不会关掉弹出框', await value(p, '#replyInput') === '@Gemini ' && !(await p.$eval('#popover', e => e.hidden)))
    await shot(p, 'desk-popover')
  } else check('打开批注弹出框', false)

  // 启动按钮
  fake.online = []
  await p.reload(); await p.waitForSelector('[data-launch]:not([hidden])')
  await until(async () => (await texts(p, '[data-launch]'))[0] === '和 Claude、Gemini 一起读')
  check('两位都离线：按钮写「和 Claude、Gemini 一起读」', (await texts(p, '[data-launch]'))[0] === '和 Claude、Gemini 一起读', await texts(p, '[data-launch]'))
  await p.click('.launch-caret')
  check('角标菜单：只开某一位', (await texts(p, '.launch-menu button')).join() === '只开 Claude（这一次）,只开 Gemini（这一次）')
  await shot(p, 'desk-offline-launch')
  await p.keyboard.press('Escape')
  fake.online = ['claude']
  await p.reload(); await until(async () => (await texts(p, '[data-launch]'))[0] === '叫 Gemini 来')
  check('只缺一位：按钮叫 ta 来', (await texts(p, '[data-launch]'))[0] === '叫 Gemini 来', await texts(p, '[data-launch]'))
  await p.click('[data-launch]'); await until(() => fake.launches.length)
  check('叫人时请求 backend: both', fake.launches.at(-1).includes('"both"'), fake.launches.at(-1))
  fake.online = ['claude', 'agy']

  // 收藏、回顾页
  annotations[0].favoritedAt = at(7)
  await p.goto(`${base}/settings.html`); await p.waitForSelector('[data-path="companion.duo.enabled"]')
  check('设置页：开关和两个选项', await has(p, '[data-path="companion.duo.tasks"]') && await has(p, '[data-path="companion.duo.crossTalk"]'))
  await p.$eval('#s-companion', e => e.scrollIntoView())
  await shot(p, 'settings')
  await p.select('[data-path="companion.duo.crossTalk"]', '4'); await until(() => fake.posts.length)
  check('选项整组提交、轮数是数字', JSON.stringify(fake.posts.at(-1)) === JSON.stringify({ companion: { duo: { enabled: true, tasks: 'alternate', crossTalk: 4 } } }), JSON.stringify(fake.posts.at(-1)))
  fake.installed = false; fake.settings = { enabled: false, tasks: 'alternate', crossTalk: 2 }; fake.duo = false
  await p.reload(); await p.waitForSelector('[data-path="companion.duo.enabled"]')
  check('没装 agy：开关不可用并说明', await p.$eval('[data-path="companion.duo.enabled"]', e => e.disabled && e.closest('.row').textContent.includes('没找到 agy')))
  await p.$eval('#s-companion', e => e.scrollIntoView())
  await shot(p, 'settings-no-agy')
  fake.installed = true; fake.duo = true; fake.settings.enabled = true
  await p.browserContext().close()

  {
    const r = await mk()
    await r.goto(`${base}/review.html`); await r.waitForSelector('#list .item')
    check('回顾页：筛选分两位', (await texts(r, '#fWho option')).join() === '我和伴读,我的,Claude 的,Gemini 的', await texts(r, '#fWho option'))
    await r.select('#fWho', 'agy')
    check('回顾页：按 by 筛出 Gemini 的', (await r.$$('#list .item')).length === 2 && (await texts(r, '#list .meta .who-name')).every(t => t === 'Gemini'), await texts(r, '#list .meta .who-name'))
    await r.browserContext().close()
  }

  // ---------- 手机 ----------
  const m = await mk(true)
  await m.goto(`${base}/m/reader.html?id=${book.id}`)
  await m.waitForSelector('html[data-duo]')
  await until(() => m.$eval('#wait', e => e.hidden))
  const menuOpen = async (q = m) => { await q.evaluate(() => document.querySelector('#rd').classList.add('menu')); await sleep(350) }
  await menuOpen()
  check('手机底栏写「伴读」', (await texts(m, '#aiName'))[0] === '伴读')
  await m.click('[data-key=chat]'); await m.waitForSelector('.sheet .msg-m')
  check('手机对话：每条带名字、对谁说', (await texts(m, '.bub-who')).join('|') === 'Gemini对 Claude 说|Claude', await texts(m, '.bub-who'))
  check('手机对话标题写谁在说', (await texts(m, '.sheet-title small'))[0] === 'Gemini 正在说…')
  await mention(m, '.sheet textarea', '手机输入框')
  await m.type('.sheet textarea', '@'); await shot(m, 'phone-chat-mention')
  await m.tap('.mention-menu button:nth-child(2)')
  check('手机点菜单插入', await value(m, '.sheet textarea') === '@Gemini ', await value(m, '.sheet textarea'))
  check('手机对话：对比度、不横向溢出', !(await lowContrast(m)).length && !(await overflow(m)), await lowContrast(m))
  await m.evaluate(() => history.back()); await sleep(300)
  await menuOpen(); await m.click('[data-key=ann]'); await m.waitForSelector('.sheet .li')
  check('手机批注筛选分两位', (await texts(m, '.sheet-title [data-seg]')).join() === '全部,我的,Claude,Gemini', await texts(m, '.sheet-title [data-seg]'))
  await shot(m, 'phone-ann')
  await m.click('.sheet .li[data-ann=a1]'); await m.waitForSelector('.sheet .talk')
  check('手机讨论带名字', (await texts(m, '.talk .who-name')).join() === 'Claude,Gemini')
  await mention(m, '.sheet textarea', '手机回复框')
  await shot(m, 'phone-one')
  await theme(m, 'dark')
  check('手机深色对比度', !(await lowContrast(m)).length, await lowContrast(m))
  await shot(m, 'phone-one-dark')
  await theme(m, 'light')
  const hostPanel = async (page, name) => {
    await page.click('.sheet .host, #host'); await page.waitForSelector('.host-pick')
    const box = await page.$$eval('.host-pick button', b => b.map(x => ({ t: x.textContent, h: x.getBoundingClientRect().height, fit: x.scrollWidth <= x.clientWidth + 1, on: x.classList.contains('on') })))
    check(`${name}「电脑」面板三个选项不换行、不溢出，默认两位一起`, box.length === 3 && box[2].on && box.every(b => b.fit && b.h <= 40) && !(await overflow(page)), JSON.stringify(box))
    return box
  }
  fake.online = []
  await m.goto(`${base}/m/reader.html?id=${book.id}`); await until(() => m.$eval('#wait', e => e.hidden))
  await menuOpen(); await m.click('[data-key=chat]'); await m.waitForSelector('.start-m')
  check('手机启动按钮文字', (await texts(m, '.start-m'))[0] === '和 Claude、Gemini 一起读' && !(await overflow(m)), await texts(m, '.start-m'))
  await shot(m, 'phone-offline')
  const box = await hostPanel(m, 'zh-CN')
  check('选项是 Claude / Gemini / 两位一起', box.map(b => b.t).join() === 'Claude,Gemini,两位一起')
  await shot(m, 'phone-host')
  fake.launches.length = 0
  await m.click('[data-host=companion]'); await until(() => fake.launches.length, 5000)
  check('手机启动请求 backend: both', fake.launches[0]?.includes('"both"'), fake.launches[0])
  await m.browserContext().close()
  for (const lang of ['en', 'ja', 'ko']) {
    const q = await mk(true, lang)
    await q.goto(`${base}/m/reader.html?id=${book.id}`); await until(() => q.$eval('#wait', e => e.hidden))
    await menuOpen(q)
    await q.click('[data-key=chat]'); await q.waitForSelector('.start-m')
    const head = await q.$eval('.sheet-title', e => {
      const b = e.querySelector('.start-m').getBoundingClientRect(), h = e.querySelector('.host').getBoundingClientRect()
      return { over: h.right > innerWidth || b.right > h.left + 1 || b.height > 40, text: e.textContent, height: b.height }   // 按钮不折行、右边的图标没被挤出去
    })
    check(`${lang} 手机对话标题不溢出`, !head.over && !/[一-龥]{2}正在|两位/.test(head.text), JSON.stringify(head))
    await shot(q, `phone-${lang}-offline`)
    await hostPanel(q, lang)
    await shot(q, `phone-${lang}-host`)
    await q.browserContext().close()
  }
  check('页面没有脚本错误', !errors.length, errors.join(' | '))
} catch (e) {
  check('跑完', false, e.stack)
} finally {
  clearTimeout(watchdog)
  await browser?.close()
  server.kill()
  await sleep(300)
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log(failed ? `${failed} 项失败` : '全部通过')
process.exit(failed ? 1 : 0)
