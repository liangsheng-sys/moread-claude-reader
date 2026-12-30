// End-to-end OCR using the configured Python on an image-only PDF. No private books or local settings.
import { copyTestReader } from './test-reader-copy.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = path.resolve(import.meta.dirname, '..')
const mac = process.platform === 'darwin'
const py = mac ? './.venv/bin/python' : 'python'
const socket = net.createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const { port } = socket.address()
socket.close()
await once(socket, 'close')
assert.notEqual(port, 8848)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '墨知 OCR '))
const data = path.join(tmp, '记录'), library = path.join(tmp, '书库')
const scan = path.join(library, '扫描 1.pdf')
const venv = path.join(tmp, '.venv')
let child, browser, page, unlinkDeps
async function openReader(book, action) {
  if (!process.argv.includes('--chromium')) return
  if (!browser) {
    const { default: puppeteer } = await import('puppeteer-core')
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true, defaultViewport: { width: 1440, height: 930 } })
  }
  page = await browser.newPage()
  page.on('pageerror', e => console.error(e.message))
  await page.goto('http://127.0.0.1:' + port + '/reader.html?id=' + book.split('/')[1])
  await page.waitForSelector('#ocr [data-ocr="' + action + '"]', { visible: true })
  await page.waitForSelector('.pdfViewer .textLayer')
}
async function stop() {
  if (page && !page.isClosed()) await page.close()
  if (!child || child.exitCode !== null || child.signalCode) return
  const closed = once(child, 'close')
  child.kill()
  await closed
}
async function api(endpoint, method = 'GET', expected = 200) {
  const res = await fetch('http://127.0.0.1:' + port + '/api/' + endpoint, { method, signal: AbortSignal.timeout(20000) })
  assert.equal(res.status, expected, endpoint)
  return res.json()
}
async function wait(label, check, ms = 45000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    assert.equal(child.exitCode, null, 'Reader exited during ' + label)
    const result = await check()
    if (result) return result
    await sleep(250)
  }
  throw Error('Timeout ' + label)
}
async function start(python) {
  fs.writeFileSync(path.join(tmp, 'config.local.json'), JSON.stringify({ ocr: { python } }))
  child = spawn(process.execPath, [path.join(tmp, 'server/index.js')], {
    cwd: data, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
    env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: library,
      MOREAD_NO_EMBEDDING: '1', MOREAD_PORT: String(port), MOREAD_TEST_OCR_SETUP: '' },
  })
  return wait('scan', async () => {
    const list = await api('books').catch(e => {
      if (e.cause?.code !== 'ECONNREFUSED') throw e
    })
    if (!list?.books[0]?.sectionCount) return
    assert.equal(list.books.length, 1)
    const [b] = list.books
    assert.equal(b.scanned, true)
    return 'books/' + b.id
  })
}
try {
  fs.mkdirSync(data)
  fs.mkdirSync(library)
  unlinkDeps = copyTestReader(tmp)
  if (mac) fs.symlinkSync(path.join(root, '.venv'), venv, 'dir')
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    update: { autoCheck: false }, reminders: { enabled: false }, remote: { enabled: false },
  }))
  execFileSync(py, ['-c', `
import sys, platform
from PIL import Image, ImageDraw, ImageFont
from importlib.metadata import version
print(platform.machine(), sys.version, [(p,version(p)) for p in ['rapidocr','onnxruntime','pypdfium2']])
img = Image.new('RGB', (1100, 750), 'white')
draw = ImageDraw.Draw(img)
font = ImageFont.load_default(size=46)
draw.text((80, 210), 'Lighthouse near the shore', font=font, fill='black')
draw.text((80, 310), 'Sailing across the blue ocean', font=font, fill='black')
img.save(sys.argv[1], 'PDF', resolution=144, quality=98)
`, scan], { cwd: tmp, stdio: 'inherit' })
  const original = fs.readFileSync(scan)
  const book = await start('./missing-python')
  const search = () => api(book + '/search?q=Lighthouse')
  assert.equal((await search()).total, 0)
  const missing = await api('ocr/setup')
  assert.equal(missing.ready, false)
  if (mac) {
    assert.ok(missing.manualOnly && missing.manual.includes('.venv/bin/python'))
    assert.ok((await api('ocr/setup/install', 'POST', 400)).error)
  }
  await openReader(book, 'setup')
  await api(book + '/ocr', 'POST')
  await wait('missing Python', async () => (await api(book)).ocr.stage === 'error')
  assert.equal((await search()).total, 0)
  const failed = (await api(book)).ocr
  assert.match(failed.error, /missing-python/)
  assert.equal(failed.engine, null)
  if (page) await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some(t => t.textContent.includes('missing-python')))
  console.log('OK missing interpreter reported without stopping reader')
  await stop()
  assert.equal(await start(py), book)
  const setup = await api('ocr/setup')
  assert.equal(setup.ready, true, JSON.stringify(setup))
  assert.equal(setup.python.cmd, py)
  await openReader(book, 'start')
  if (page) await page.click('#ocr [data-ocr="start"]')
  else await api(book + '/ocr', 'POST')
  await wait('OCR', async () => {
    const { ocr } = await api(book)
    if (ocr.stage === 'error') throw Error(ocr.error)
    return ocr.stage === 'done' && ocr.done === 1
  }, 180000)
  const layer = await api(book + '/ocr')
  const line = layer[1]?.find(l => /Lighthouse/i.test(l.t))
  assert.ok(line && line.b.length === 4 && line.b.every(x => x >= 0 && x <= 1), JSON.stringify(layer))
  assert.ok(line.b[0] < line.b[2] && line.b[1] < line.b[3])
  if (page) {
    await page.waitForSelector('.textLayer .mo-ocr', { visible: true })
    assert.match(await page.$eval('.textLayer', e => e.textContent), /Lighthouse/i)
    await page.click('[data-tab="search"]')
    await page.type('#searchInput', 'Lighthouse')
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-hit="0"]', { visible: true })
    assert.match(await page.$eval('[data-hit="0"]', e => e.textContent), /Lighthouse/i)
    console.log('OK browser error notice, OCR button, rendered text and search result')
  }
  assert.deepEqual((await search()).exact.map(h => h.section), [1])
  await stop()
  assert.equal(await start(py), book)
  assert.deepEqual(await api(book + '/ocr'), layer)
  assert.equal((await search()).total, 1)
  assert.ok(original.equals(fs.readFileSync(scan)))
  console.log('OK OCR', process.platform, process.arch, 'image-only PDF, text layer, search, restart, original intact')
} finally {
  await stop()
  await browser?.close()
  unlinkDeps?.()
  if (mac && fs.lstatSync(venv, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(venv)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
