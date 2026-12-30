// 自检：手机阅读的准备过程——打开开关后下载连接程序（核对指纹、取消、重试）、扫码页、安装包、应用新版提示。
// 用法：node scripts/test-phone-setup.mjs [截图目录]。临时数据，假的下载源和连接程序，不碰 Tailscale 和 GitHub。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import puppeteer from 'puppeteer-core'

const root = path.resolve(import.meta.dirname, '..'), shots = process.argv[2]
const port = Number(process.env.MOREAD_TEST_PORT || 18965), rport = port + 1, dport = port + 2
if (port <= 1024 || [port, rport, dport].includes(8848)) throw Error('Invalid test port')
const main = `http://127.0.0.1:${port}`, gate = `http://127.0.0.1:${rport}`
if (await fetch(main).then(() => true, () => false)) throw Error('Test port in use')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-ps-')), data = path.join(tmp, 'data'), lib = path.join(tmp, 'library')
fs.mkdirSync(data); fs.mkdirSync(lib)
let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(80) } return null }

const mac = process.platform === 'darwin'
const goArch = process.arch === 'x64' ? 'amd64' : 'arm64'
const filename = mac ? 'ccreader-remote-darwin-' + goArch : 'fake.mjs'
const fake = path.join(root, 'scripts/fake-remote.mjs')
const exe = mac ? Buffer.from('#!/bin/sh\nexec node "$MOREAD_TEST_SCRIPT" "$@"\n') : fs.readFileSync(fake)
const gz = zlib.gzipSync(exe)
let mode = 'bad', hits = 0
const dl = http.createServer((req, res) => {
  hits++
  res.writeHead(200, { 'Content-Length': gz.length })
  if (mode === 'slow') return void res.write(gz.subarray(0, 50))   // 卡住：等取消
  res.end(mode === 'bad' ? Buffer.concat([zlib.gzipSync(Buffer.from('坏的')), Buffer.alloc(gz.length)]).subarray(0, gz.length) : gz)
}).listen(dport, '127.0.0.1')
const record = { file: filename, url: `http://127.0.0.1:${dport}/x.gz`, size: gz.length, sha256: createHash('sha256').update(exe).digest('hex') }
fs.writeFileSync(path.join(tmp, 'release.json'), JSON.stringify(mac ? { darwin: { [goArch]: record } } : record))
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_TEST_SCRIPT: fake, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port), MOREAD_REMOTE_DIR: path.join(tmp, 'remote'), MOREAD_TEST_RELEASE: path.join(tmp, 'release.json'), MOREAD_FAKE_REMOTE_PORT: String(rport) } })
let log = '', browser
for (const s of [server.stdout, server.stderr]) s.on('data', d => { log += d })
const watchdog = setTimeout(() => { console.log('✗ 超时', log.slice(-800)); browser?.close(); server.kill(); process.exit(1) }, 80000)
const st = async () => (await fetch(`${main}/api/remote`)).json()
const turn = on => fetch(`${main}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ remote: { enabled: on } }) })
const bin = path.join(tmp, 'remote/bin')
try {
  await until(async () => (await fetch(`${main}/api/remote`)).ok, 30000)
  check('测试清单有此平台的连接程序', (await (await fetch(`${main}/api/settings`)).json()).phoneConnector === true)
  check('默认关：不下载', (await st()).state === 'off' && hits === 0)
  await turn(true)
  const bad = await until(async () => { const s = await st(); return s.state === 'error' && s }, 25000)
  check('下载的内容不对：报错，不留下、不运行', bad?.kind === 'download' && !fs.readdirSync(bin).length, JSON.stringify(bad))
  mode = 'slow'
  await fetch(`${main}/api/remote/retry`, { method: 'POST' })
  check('重试时显示正在下载', (await st()).state === 'download')
  await turn(false); await sleep(600)
  check('下载到一半关掉开关：停下，不留半个文件', (await st()).state === 'off' && !fs.readdirSync(bin).length)
  mode = 'good'
  await turn(true); await turn(false); await turn(true)
  const ok = await until(async () => { const s = await st(); return s.state === 'ready' && s })
  check('下载好后自动连上', !!ok && fs.readdirSync(bin).join() === filename, JSON.stringify(ok ?? await st()))
  if (mac) {
    const local = path.join(bin, filename)
    check('仅当前用户可执行', (fs.statSync(local).mode & 0o777) === 0o700)
    await turn(false)
    fs.chmodSync(local, 0o600)
  }
  const n = hits
  await turn(false); await turn(true)
  check('再打开不用重新下载', !!(await until(async () => (await st()).state === 'ready')) && hits === n)

  if (process.argv.includes('--connector-only')) {
    await turn(false)
    check('关闭后不再监听', await until(() => fetch(gate).then(() => false, () => true)))
  } else {
  // 程序坏了 / 被系统拦下：spawn 会直接抛错，阅读器不能跟着退出
  const good = fs.readFileSync(path.join(tmp, 'release.json')), junk = Buffer.from('MZ 不是程序')
  await turn(false)
  fs.writeFileSync(path.join(bin, 'junk.exe'), junk)
  fs.writeFileSync(path.join(tmp, 'release.json'), JSON.stringify({ version: 2, file: 'junk.exe', url: 'http://127.0.0.1:1/x', size: 1, sha256: createHash('sha256').update(junk).digest('hex') }))
  await turn(true)
  check('连接程序启动不了：只报错，阅读器照常', !!(await until(async () => (await st()).state === 'error')) && server.exitCode == null, JSON.stringify(await st().catch(e => e.message)))
  await turn(false); fs.rmSync(path.join(bin, 'junk.exe')); fs.writeFileSync(path.join(tmp, 'release.json'), good); await turn(true)
  await until(async () => (await st()).state === 'ready')

  const apk = await fetch(`${gate}/app.apk`), body = Buffer.from(await apk.arrayBuffer()), info = JSON.parse(fs.readFileSync(path.join(root, 'phone/ccreader.json'), 'utf8'))
  check('手机能从电脑下载安装包，和记录的指纹一致', apk.headers.get('content-type') === 'application/vnd.android.package-archive' && createHash('sha256').update(body).digest('hex') === info.sha256)
  const src = Number(/VERSION = (\d+)/.exec(fs.readFileSync(path.join(root, 'phone/src/app/ccreader/phone/MainActivity.java'), 'utf8'))[1])
  check('附带的安装包是最新版', info.version === src && ok.app === src, `${info.version} / ${src}`)
  check('没有口令进不了入口', (await fetch(`${main}/app.apk`)).status === 404)

  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const errors = []
  const open = async (url, { ua, lang = 'zh-CN', app, phone = true } = {}) => {
    const p = await browser.newPage()
    p.on('pageerror', e => errors.push(e.message))
    await p.setViewport(phone ? { width: 393, height: 851, isMobile: true, hasTouch: true } : { width: 1100, height: 900 })
    if (ua) await p.setUserAgent(ua)
    await p.evaluateOnNewDocument((lang, app) => {
      try { localStorage.setItem('moread.lang', lang); localStorage.setItem('moread.langReported', lang) } catch {}
      if (app) window.CCApp = { info: () => JSON.stringify({ version: app.v, insets: { t: 32, b: 0, kb: 0 }, saved: {} }), volume() {}, bars() {}, save() {}, unsave() {}, metered: () => false, ...(app.up && { update() { window.asked = true } }) }
    }, lang, app)
    await p.goto(url, { waitUntil: 'networkidle2' }).catch(() => {})
    return p
  }
  const text = (p, s) => p.evaluate(s => { const e = document.querySelector(s); return e && !e.hidden ? e.textContent : '' }, s)
  for (const lang of ['zh-CN', 'en']) {
    const p = await open(`${main}/settings.html`, { phone: false, lang })
    await p.waitForSelector('#s-phone .qr svg')
    check(`设置页有两个二维码（${lang}）`, await p.evaluate(() => document.querySelectorAll('#s-phone .qr svg').length) === 2)
    await p.evaluate(() => document.querySelector('#s-phone').scrollIntoView({ block: 'center' }))
    if (shots) await (await p.$('#s-phone')).screenshot({ path: path.join(shots, `setup-${lang}.png`) })
    await p.close()
  }
  const android = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/158 Mobile Safari/537.36'
  let p = await open(`${gate}/app`, { ua: android })
  check('安装页：下载、打开应用、浏览器读', await p.evaluate(() => [...document.querySelectorAll('a.big')].map(a => a.getAttribute('href').split(':')[0]).join()) === '/app.apk,intent,/m/')
  if (shots) await p.screenshot({ path: path.join(shots, 'install.png') })
  await p.close()
  p = await open(`${gate}/app`, { ua: `${android} MicroMessenger/8.0` })
  check('微信里提示换浏览器', (await text(p, '#box')).includes('在浏览器打开') && !(await p.$('a.big'))); await p.close()
  p = await open(`${gate}/app`, { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
  check('苹果手机直接给网页版', await p.evaluate(() => [...document.querySelectorAll('a.big')].map(a => a.getAttribute('href')).join()) === '/m/'); await p.close()

  p = await open(`${gate}/m/`, { app: { v: src - 1, up: true } })
  check('应用不是最新：提示更新', !!(await until(async () => (await text(p, '#upd')).includes('更新'))))
  if (shots) await p.screenshot({ path: path.join(shots, 'update.png') })
  await p.click('#upd')
  check('点了就交给外壳', await p.evaluate(() => window.asked === true))
  await p.evaluate(() => window.onCCApp({ type: 'update', state: 'progress', n: 40 }))
  check('显示进度', (await text(p, '#upd')).includes('40%'))
  await p.evaluate(() => window.onCCApp({ type: 'update', state: 'error' }))
  check('没装成可以再点', (await text(p, '#upd')).includes('再试')); await p.close()
  p = await open(`${gate}/m/`, { app: { v: src, up: true } }); await sleep(800)
  check('已经是最新：不提示', !(await text(p, '#upd'))); await p.close()
  p = await open(`${gate}/m/`); await sleep(500)
  check('浏览器里不提示', !(await text(p, '#upd'))); await p.close()
  check('页面没有报错', !errors.length, errors.join(' | '))
  }
} catch (e) { failed++; console.log('✗ 中断', e.stack, log.slice(-600)) }
clearTimeout(watchdog)
await browser?.close(); server.kill(); dl.close(); dl.closeAllConnections()
console.log(failed ? `${failed} 项没过` : '全部通过')
process.exit(failed ? 1 : 0)
