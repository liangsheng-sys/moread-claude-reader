// 从手机开关电脑上的阅读器和伴读的自检：看门程序（scripts/phone-door.mjs）的交接、放行范围、手机「电脑」面板。
// 伴读走真的 scripts/companion.mjs，里面的 claude 换成假的（连上监听就待着）。「启动」文件夹换成临时目录。
//   node scripts/test-phone-door.mjs [截图目录]     端口 18961、18962（MOREAD_TEST_PORT 可改），绝不用 8848
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const root = path.resolve(import.meta.dirname, '..'), shots = process.argv[2], port = Number(process.env.MOREAD_TEST_PORT || 18961), rport = port + 1
const main = `http://127.0.0.1:${port}`, gate = `http://127.0.0.1:${rport}`
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-door-')), data = path.join(tmp, 'data'), lib = path.join(tmp, 'library'), links = path.join(tmp, 'links')
for (const d of [data, lib, links]) fs.mkdirSync(d)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ remote: { enabled: true }, reminders: { enabled: false }, update: { autoCheck: false } }))
fs.writeFileSync(path.join(lib, '测试书.txt'), `第一章 甲\n\n${'一段文字。'.repeat(200)}`)
const fake = path.join(tmp, 'claude.mjs')
fs.writeFileSync(fake, `const r = await fetch('${main}/api/events?client=channel'); for await (const _ of r.body); await new Promise(() => setInterval(() => {}, 1000))`)
// Gemini：带 --backend agy 启动时换成只连监听的假驱动，agy.stop 出现就退出
const fakeAgy = path.join(tmp, 'agy.mjs'), agyStop = path.join(tmp, 'agy.stop')
fs.writeFileSync(fakeAgy, `import fs from 'node:fs'; setInterval(() => { if (fs.existsSync(${JSON.stringify(agyStop)})) process.exit(0) }, 200); const r = await fetch('${main}/api/events?client=channel&backend=agy'); for await (const _ of r.body);`)
const bat = path.join(tmp, 'companion.bat')
fs.writeFileSync(bat, `@echo off\r\nchcp 65001 >nul\r\nif "%~2"=="agy" ("${process.execPath}" "${fakeAgy}" & exit /b)\r\n"${process.execPath}" "${path.join(root, 'scripts', 'companion.mjs')}"\r\nexit /b\r\n`)
const env = { ...process.env, MOREAD_TEST_AGY: fakeAgy, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port), MOREAD_REMOTE_DIR: path.join(tmp, 'r'), MOREAD_TEST_REMOTE: path.join(root, 'scripts/fake-remote.mjs'), MOREAD_FAKE_REMOTE_PORT: String(rport), MOREAD_SHORTCUT_DIR: links, MOREAD_TEST_COMPANION_BAT: bat, MOREAD_TEST_CLAUDE: `"${process.execPath}" "${fake}"`, MOREAD_IN_WT: '1', MOREAD_CTX_POLL_MS: '1000' }
let failed = 0, browser
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 40000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(200) } return null }
const post = (base, p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }))
const host = async () => (await fetch(`${gate}/api/host`, { signal: AbortSignal.timeout(3000) })).json()
const door = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'door.json'), 'utf8')) } catch { return null } }
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const lnks = () => fs.existsSync(path.join(links, 'startup')) ? fs.readdirSync(path.join(links, 'startup')) : []
const finish = async () => {
  clearTimeout(watchdog)
  await browser?.close().catch(() => {})
  // 先关掉开关，再关服务：不留看门程序
  await post(main, '/api/settings', { remote: { enabled: false } }).catch(() => {})
  try { const f = path.join(data, 'settings.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), remote: { enabled: false } })) } catch {}
  await post(main, '/api/shutdown').catch(() => {})
  await until(() => !door(), 9000)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  console.log(failed ? `${failed} 项没过` : '全部通过'); process.exit(failed ? 1 : 0)
}
const watchdog = setTimeout(() => { failed++; console.log('✗ 超时'); finish() }, 200000)
try {
  spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: 'ignore', detached: true, env }).unref()
  check('阅读器开着', !!(await until(async () => (await host()).reader === true)))
  const no = await post(gate, '/api/host/stop')
  check('电脑上没打开那一项：手机关不掉阅读器，并说明原因', no.s === 409 && no.j.error.includes('手机'), JSON.stringify(no))
  await post(main, '/api/settings', { remote: { wake: true } })
  check('打开那一项：登录时也启动看门程序', lnks().length === 1, lnks().join())
  check('开关都不接受参数', (await post(gate, '/api/host/stop', { x: 1 })).s === 400 && (await fetch(`${gate}/api/companion/stop?x=1`, { method: 'POST' })).status === 400)
  check('别的网站发来的关不掉', (await fetch(`${gate}/api/host/stop`, { method: 'POST', headers: { Origin: 'http://evil.example' } })).status === 403)

  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const p = await browser.newPage(), errors = []
  p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept())
  await p.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const shot = async n => { if (shots) { await sleep(400); await p.screenshot({ path: path.join(shots, `${n}.png`) }) } }
  const sw = what => p.evaluate(w => { const b = document.querySelector(`[data-host=${w}]`); return b && { on: b.getAttribute('aria-checked') === 'true', off: b.disabled, text: b.innerText } }, what)
  const settled = (what, on, ms) => until(async () => { const s = await sw(what); return s && s.on === on && !s.off && !s.text.includes('正在') }, ms)
  await p.goto(`${gate}/m/`); await p.waitForSelector('.bk')
  await p.tap('#host'); await p.waitForSelector('[data-host=reader]'); await sleep(600)
  check('面板：阅读器开着，伴读没开', (await sw('reader')).on && !(await sw('companion')).on); await shot('h1')
  await p.tap('[data-pick=agy]')
  check('可以选 Gemini 陪读', (await sw('companion')).text.includes('Gemini 伴读')); await shot('h1b')
  await p.tap('[data-host=companion]')
  check('选了 Gemini 就由 Gemini 陪读', !!(await settled('companion', true, 25000)) && (await host()).ai === 'agy' && (await sw('companion')).text.includes('Gemini 伴读') && !(await p.$('[data-pick]')))
  fs.writeFileSync(agyStop, '')
  await until(async () => !(await host()).online && !(await host()).launching, 30000)
  check('只这一次：默认项没变', (await host()).defaultBackend === 'claude')
  await until(() => p.$('[data-pick=claude]'), 8000); await p.tap('[data-pick=claude]')
  await p.tap('[data-host=companion]')
  check('打开伴读', !!(await settled('companion', true, 25000)) && (await host()).online)
  const session = JSON.parse(fs.readFileSync(path.join(data, 'companion.json'), 'utf8')).sessionId
  await shot('h2')
  // 正在回答时不关：把一条提问交给它，还没答完
  const book = (await (await fetch(`${main}/api/books`)).json()).books[0].id
  await post(main, `/api/books/${book}/ask`, { text: '问一句' })
  const item = await until(async () => (await (await fetch(`${main}/api/inbox/pending?wait=0`)).json())[0], 5000)
  const ack = item && await post(main, '/api/inbox/ack', { ids: [item.id] })
  const busy = await post(gate, '/api/companion/stop'), busy2 = await post(gate, '/api/host/stop')
  check('正在回答时关不掉，并说明', busy.s === 409 && busy.j.error.includes('正忙') && busy2.s === 409 && (await host()).online, JSON.stringify([item?.id, ack, busy, busy2]))
  await post(main, '/api/companion/status', { idle: true })
  await p.tap('[data-host=companion]')
  check('关掉伴读', !!(await settled('companion', false, 25000)) && !(await host()).online && !!(await until(() => !fs.existsSync(path.join(data, 'companion.json')), 5000)))
  await p.tap('[data-host=companion]')
  const early = await until(async () => { const r = await post(gate, '/api/host/stop'); return r.s === 409 && r.j.error.includes('正在打开') ? r : (await host()).online && { late: true } }, 3000)
  check('伴读还在打开时，不会只关掉阅读器', !!early && !early.late, JSON.stringify(early))
  check('再打开是新的一次', !!(await settled('companion', true, 25000)) && JSON.parse(fs.readFileSync(path.join(data, 'companion.json'), 'utf8')).sessionId !== session)
  await p.tap('[data-host=reader]')
  check('关掉阅读器，伴读一起关', !!(await settled('reader', false, 40000)) && !(await sw('companion')).on && !await fetch(main).then(() => true, () => false)); await shot('h3')
  const d = door()
  check('看门程序在', !!d && alive(d.pid))
  const code = (m, u) => fetch(gate + u, { method: m }).then(r => r.status)
  check('看门时只给页面和开关', (await Promise.all([code('GET', '/m/'), code('GET', '/m/home.js'), code('GET', '/locales/en.js')])).join() === '200,200,200' && (await Promise.all([code('GET', '/api/books'), code('GET', '/api/status')])).join() === '503,503' && (await Promise.all([code('POST', '/api/shutdown'), code('GET', '/api/settings'), code('POST', '/mcp')])).join() === '404,404,404')
  check('外人不能冒充阅读器请它走', await fetch(`http://127.0.0.1:${d.port}/leave`, { method: 'POST' }).then(r => r.status) === 403 && alive(d.pid))
  const lock = path.join(data, 'updating.json')
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: Date.now() }))
  const upd = await post(gate, '/api/host/start')
  fs.rmSync(lock)
  check('正在更新时不去打开', upd.s === 409 && upd.j.error.includes('更新'), JSON.stringify(upd))
  const back = await browser.newPage()
  await back.evaluateOnNewDocument(() => { const E = window.EventSource, t0 = Date.now(); window.trail = []; window.EventSource = class extends E { constructor(u) { super(u); const n = window.trail.push('new ' + (Date.now() - t0)); for (const k of ['open', 'error']) this.addEventListener(k, () => window.trail.push(`${k}#${n} rs${this.readyState} ${Date.now() - t0}`)) } } })
  await back.goto(`${gate}/m/`)
  await back.evaluate(async () => { window.got = 0; addEventListener('events-back', () => window.got++); (await import('/events.js')).onServerEvent(() => {}) })
  await p.bringToFront(); await p.goto(`${gate}/m/`)
  check('书库页提示阅读器没开', !!(await until(() => p.evaluate(() => !document.querySelector('#hostOff').hidden && !document.querySelector('#again')), 10000))); await shot('h4')
  await p.tap('#hostOff'); await p.waitForSelector('[data-host=companion]'); await sleep(600)   // 面板滑完再点
  await p.tap('[data-host=companion]')
  check('直接打开伴读：先把阅读器打开', !!(await settled('companion', true, 70000)) && (await host()).reader)
  check('书库自己刷新出来', !!(await until(() => p.evaluate(() => document.querySelectorAll('.bk').length === 1 && document.querySelector('#hostOff').hidden), 8000)))
  check('推送断过会自己接上', !!(await until(() => back.evaluate(() => window.got >= 1), 12000)), JSON.stringify(await back.evaluate(async () => ({ got: window.got, trail: window.trail, now: performance.now() | 0, s: (await fetch('/api/status')).status }))))
  check('看门程序退场', !!(await until(() => !alive(d.pid) && !door(), 8000)))
  check('页面没有报错', !errors.length, errors.join(' | '))
  await post(gate, '/api/companion/stop')
  // 在电脑上退出阅读器，手机照样能叫醒；关掉开关，看门程序自己走
  await post(main, '/api/shutdown')
  check('电脑上退出后也有看门程序', !!(await until(async () => (await host()).reader === false, 25000)))
  const s = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')); s.remote.wake = false; fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify(s))
  check('开关关掉，看门程序自己退出', !!(await until(() => !door(), 9000)))
} catch (e) { failed++; console.log('✗ 中断', e.stack) }
await finish()
