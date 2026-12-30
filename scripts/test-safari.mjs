// Test an iOS simulator against a disposable local reader. --chromium checks the same harness on Windows.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import { promisify } from 'node:util'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { copyTestReader } from './test-reader-copy.mjs'
import { samplePdf } from './sample-pdf.mjs'

const root = path.resolve(import.meta.dirname, '..')
const chromium = process.argv.includes('--chromium')
const gestures = process.argv.includes('--gestures')
const home = process.argv.includes('--home-screen')
assert.ok(!home || !gestures, 'Choose one native UI scenario per fresh device')
const nativeUI = gestures || home
assert.ok(chromium || process.platform === 'darwin')
const gestureFiles = path.join(import.meta.dirname, 'ios-gestures')
let gesture = { action: 'starting' }
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 180000 }).trim()
const host = '127.0.0.1'
const listen = server => new Promise((resolve, reject) => server.once('error', reject).listen(0, host, () => resolve(server.address().port)))
const localPort = async () => {
  const probe = http.createServer()
  const port = await listen(probe)
  await new Promise(resolve => probe.close(resolve))
  assert.notEqual(port, 8848)
  return port
}
const port = await localPort(), gate = await localPort()
assert.notEqual(port, gate)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-safari-'))
const library = path.join(tmp, 'books')
fs.mkdirSync(library)
fs.writeFileSync(path.join(library, '来信.txt'), '第一章 来信\n' + '信封上写着昨天的日期。灯塔在远方。\n'.repeat(160))
fs.writeFileSync(path.join(library, '大页.pdf'), samplePdf(2400, 3200))
fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ remote: { enabled: true }, reminders: { enabled: false }, update: { autoCheck: false } }))
// Change a real module at its original URL in the test copy only. Leave
// the gateway's ETag, cache and compression handling intact for that asset.
const app = home ? path.join(tmp, 'reader') : root
const unlinkDeps = home ? copyTestReader(app) : null
const homeModule = path.join(app, 'web/m/home.js')
const stamp = version => fs.appendFileSync(homeModule, '\ndocument.documentElement.dataset.build = "' + version + '"\n')
if (home) stamp('original')
const reader = spawn(process.execPath, ['server/index.js'], {
  cwd: app, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
  env: { ...process.env, MOREAD_PORT: String(port), MOREAD_DATA_DIR: tmp, MOREAD_LIBRARY_DIR: library,
    MOREAD_REMOTE_DIR: path.join(tmp, 'remote'), MOREAD_NO_EMBEDDING: '1',
    MOREAD_TEST_REMOTE: path.join(root, 'scripts/fake-remote.mjs'), MOREAD_FAKE_REMOTE_PORT: String(gate) },
})

// Compile with the device shut down. An Intel runner can otherwise run out of
// resources when the Swift compiler, SpringBoard and Safari are active together.
function prepareUI(url, udid) {
  const dir = path.join(tmp, 'ui')
  fs.mkdirSync(dir)
  for (const name of ['Gestures.swift', 'ReaderHost.swift', 'project.rb']) {
    const file = home && name === 'Gestures.swift' ? 'HomeScreen.swift' : name
    const source = fs.readFileSync(path.join(gestureFiles, file), 'utf8')
    fs.writeFileSync(path.join(dir, name), source.replaceAll('OBSERVER_URL', new URL('/__gesture', url).href))
  }
  execFileSync('ruby', ['project.rb'], { cwd: dir, stdio: 'inherit' })
  const args = ['-project', 'ReaderTest.xcodeproj', '-scheme', 'ReaderHost', '-destination', 'id=' + udid,
    '-derivedDataPath', path.join(dir, 'build'), '-parallel-testing-enabled', 'NO']
  return async action => {
    console.log('Xcode', action)
    try {
      const flags = action === 'build-for-testing' ? ['-quiet'] : []
      await promisify(execFile)('xcodebuild', [...args, ...flags, action], { cwd: dir, timeout: 600000, maxBuffer: 8 << 20 })
    } catch (e) {
      // xcodebuild -quiet suppresses the assertion that identifies a failed UI step.
      const errors = e.stdout?.split('\n').filter(line => /error:|XCTAssert|failed to|Timed out/i.test(line))
      if (errors?.length) console.error(errors.slice(-6).map(line => line.slice(0, 500)).join('\n'))
      console.error(e.code, e.signal, e.stdout?.slice(-2000), e.stderr?.slice(-2000))
      throw Error('UI test ' + action + ' failed at ' + gesture.action)
    }
  }
}

const steps = []
let disconnected = false, browser, page, udid, agent, xcode, homeBook
const traces = [], actions = []
// Optional readiness signal from the new simulator only. Never read user
// profiles or rely on a file as proof of a successful standalone launch.
let webClip = false
function hasWebClip() {
  if (webClip || !home || !udid || !traces.includes('confirmed')) return webClip
  const dir = path.join(os.homedir(), 'Library/Developer/CoreSimulator/Devices', udid, 'data/Library/WebClips')
  try {
    webClip = fs.readdirSync(dir).some(name => name.endsWith('.webclip') && fs.existsSync(path.join(dir, name, 'Info.plist')))
    if (webClip) console.log('Home Screen simulator created a Web Clip')
  } catch { /* The simulator may not expose this directory. Use the UI after the deadline. */ }
  return webClip
}
// Forward real UI and API requests through the fake phone connector. Only test pages receive the probe.
const bridge = http.createServer((req, res) => {
  if (home && req.url.startsWith('/__gesture?step=')) {
    const step = req.url.split('=')[1]
    console.log('Home Screen', step)
    if (!/^(page-\d+|safari-foreground)$/.test(step)) traces.push(step)
    return res.writeHead(200).end('ok')
  }
  if (nativeUI && req.url === '/__gesture') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ ...gesture, ...homeBook, rehearsal: chromium, webClip: hasWebClip() }))
    }
    let data = ''
    req.on('data', chunk => { data += chunk })
    req.on('end', () => {
      try { gesture = JSON.parse(data) } catch { return res.writeHead(400).end() }
      actions.push(gesture)
      console.log('Gesture', gesture)
      res.writeHead(204).end()
    })
    return
  }
  if (req.url === '/__probe' && req.method === 'POST') {
    let label = ''
    req.on('data', data => { label += data })
    req.on('end', () => {
      if (label === 'disconnect') disconnected = true
      if (label === 'reconnect') disconnected = false
      agent = req.headers['user-agent']
      steps.push(label)
      console.log('Safari step', label)
      if (home && label === 'library') res.writeHead(200).end('home')
      else if (home && label === 'pdf') {
        stamp('updated')
        res.writeHead(200, { 'Content-Type': 'text/plain' }).end('home')
      } else if (gestures && label === 'pdf') res.writeHead(200, { 'Content-Type': 'text/plain' }).end('gestures')
      else res.writeHead(204).end()
    })
    return
  }
  if (req.url === '/__driver.js' || (gestures && req.url === '/__driver.js?native')) {
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' })
    if (home && steps.includes('pdf')) return res.end(fs.readFileSync(path.join(gestureFiles, 'home-page.js')))
    return res.end(fs.readFileSync(req.url === '/__driver.js?native'
      ? path.join(gestureFiles, 'page.js') : path.join(import.meta.dirname, 'safari-probe.js')))
  }
  if (disconnected && req.method === 'POST' && req.headers['x-op-id'] && /\/(bookmarks|progress)$/.test(req.url)) return res.writeHead(503).end()
  const page = ['/m/', '/m/reader.html'].includes(req.url.split('?')[0])
  const headers = { ...req.headers }
  if (page) { headers['accept-encoding'] = 'identity'; delete headers['if-none-match'] }
  const out = http.request({ host, port: gate, path: req.url, method: req.method, headers }, r => {
    if (!page || r.statusCode !== 200) {
      res.writeHead(r.statusCode, r.headers)
      res.flushHeaders()
      return r.pipe(res)
    }
    let body = ''
    r.setEncoding('utf8').on('data', s => { body += s }).on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      const suffix = gestures && req.url.endsWith('&native=1') ? '?native' : ''
      res.end(body.replace('</body>', '<script src="/__driver.js' + suffix + '"></script></body>'))
    })
  })
  out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
  res.on('close', () => out.destroy())
  req.pipe(out)
})
const json = async p => (await fetch('http://' + host + ':' + gate + '/api/' + p, { signal: AbortSignal.timeout(3000) })).json()
try {
  let books
  for (let i = 0; i < 180; i++) {
    books = (await json('books').catch(() => null))?.books
    if (books?.length === 2 && books.every(b => b.sectionCount)) break
    await sleep(250)
  }
  assert.ok(books?.length === 2 && books.every(b => b.sectionCount), 'Test books not ready')
  if (home) homeBook = { id: books.find(b => b.format === 'txt').id }
  const url = 'http://' + host + ':' + await listen(bridge) + '/m/'
  if (chromium) {
    const { default: puppeteer } = await import('puppeteer-core')
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    page = await browser.newPage()
    page.on('pageerror', console.error)
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await page.goto(url)
  } else {
    const runtimes = Object.entries(JSON.parse(sim('list', 'devices', 'available', '-j')).devices)
      .filter(([k, list]) => k.includes('iOS-') && list.some(d => d.name.startsWith('iPhone')))
      .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))
    assert.ok(runtimes.length, 'No iOS simulator installed')
    const [runtime, devices] = runtimes.find(([k]) => k.includes('iOS-18-')) ?? runtimes[0]
    const device = devices.find(d => d.name.startsWith('iPhone'))
    console.log('Creating simulator', runtime, device.name)
    udid = sim('create', 'Reader-' + process.pid, device.deviceTypeIdentifier, runtime)
    if (nativeUI) {
      xcode = prepareUI(url, udid)
      await xcode('build-for-testing')
    }
    // A fresh iOS runtime may spend several minutes migrating system apps on Intel.
    console.log('Booting iPhone simulator')
    execFileSync('xcrun', ['simctl', 'bootstatus', udid, '-b'], { timeout: 600000, stdio: 'inherit' })
    console.log('Opening the test library in Safari')
    // Serve the browser while simctl waits for LaunchServices to finish.
    await promisify(execFile)('xcrun', ['simctl', 'openurl', udid, url], { timeout: 180000 })
  }
  for (let i = 0; i < 840 && !steps.some(s => s === 'pdf' || s.startsWith('FAIL')); i++) await sleep(250)
  console.log('Browser', agent)
  if (!chromium) assert.match(agent ?? '', /iPhone.*Safari/)
  assert.deepEqual(steps, ['library', 'epub', 'annotation', 'progress', 'disconnect', 'reconnect', 'bookmark', 'jump', 'restored', 'pdf'])
  const book = 'books/' + books.find(b => b.format === 'txt').id
  assert.ok((await json(book)).progress.fraction > 0)
  assert.equal((await json(book + '/annotations')).length, 1)
  assert.equal((await json(book + '/knowledge')).bookmarks.length, 1)
  if (home) {
    homeBook.cfi = (await json(book)).progress.cfi
    const wait = async action => {
      for (let i = 0; i < 400 && gesture.action !== action && !gesture.action.startsWith('FAIL'); i++) await sleep(250)
      assert.equal(gesture.action, action)
    }
    await wait('share')
    if (chromium) {
      const context = await browser.createBrowserContext()
      const isolated = await context.newPage()
      await isolated.setViewport({ width: 390, height: 900, isMobile: true, hasTouch: true })
      await isolated.goto(url)
    } else {
      await xcode('test-without-building')
      assert.deepEqual(traces, ['share', 'choose-home', 'confirm', 'confirmed', 'locate', 'launch'])
    }
    await wait('done')
    assert.deepEqual(actions.map(a => a.action), ['share', 'library', 'done'])
    if (!chromium) assert.deepEqual(actions.map(a => a.standalone), [false, true, true])
    assert.equal((await json(book)).progress.fraction, gesture.fraction)
    console.log('OK', chromium ? 'isolated browser context' : 'iPhone Home Screen standalone',
      'updated module, library, resume, annotations, bookmark and new progress')
  } else if (gestures && chromium) {
    // Local coordinate rehearsal only. Actual system long press is tested with XCTest.
    const wait = async action => {
      for (let i = 0; i < 100 && gesture.action !== action && !gesture.action.startsWith('FAIL'); i++) await sleep(150)
      assert.equal(gesture.action, action)
      return gesture
    }
    await wait('rotate')
    await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true })
    await wait('landscape')
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await wait('portrait')
    const other = await browser.newPage()
    await other.bringToFront()
    await wait('hidden')
    await page.bringToFront()
    const word = await wait('press')
    await page.mouse.click(word.x, word.y, { clickCount: 2 })
    const button = await wait('highlight')
    await page.touchscreen.tap(button.x, button.y)
    await wait('done')
  } else if (gestures) {
    for (let i = 0; i < 240 && gesture.action === 'starting'; i++) await sleep(250)
    assert.equal(gesture.action, 'rotate')
    await xcode('test-without-building')
    assert.equal(gesture.action, 'done')
    assert.equal((await json(book + '/annotations')).length, 2)
    console.log('OK iOS rotation, background, foreground, system long press, tap and highlight')
  }
  console.log('OK', chromium ? 'Chromium rehearsal' : 'iOS Simulator Safari')
} finally {
  await browser?.close()
  if (udid) {
    try { sim('shutdown', udid) } catch {}
    try { sim('delete', udid) } catch {}
  }
  bridge.close()
  bridge.closeAllConnections()
  if (reader.exitCode == null) {
    const exited = new Promise(resolve => reader.once('exit', resolve))
    reader.kill()
    await exited
  }
  unlinkDeps?.()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
