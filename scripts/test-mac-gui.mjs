// Run on a disposable macOS runner. Windows --chromium rehearses the browser assertions only.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

const rehearsal = process.argv.includes('--chromium')
assert.ok(rehearsal || (process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true'), 'Use an isolated macOS runner')
const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '墨知 Desktop '))
const app = path.join(tmp, '阅读器'), data = path.join(tmp, '记录'), library = path.join(tmp, '合成书库')
const deps = path.join(app, 'node_modules')
const run = promisify(execFile)
const listen = server => new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port)))
const steps = []
let browser, observer, launch
const wait = async (label, cond, ms = 30000) => {
  for (let end = Date.now() + ms; Date.now() < end; ) {
    if (steps.at(-1)?.startsWith('FAIL')) throw Error(steps.at(-1))
    const result = await cond()
    if (result) return result
    await sleep(250)
  }
  throw Error('Timeout ' + label + ' after ' + steps.join(', '))
}
try {
  for (const dir of [app, data, library]) fs.mkdirSync(dir)
  // Only tracked program files, never the user's config, data, books, or credentials.
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'server', 'web', 'vendor', 'scripts',
    'package.json', 'package-lock.json', 'config.json', '*.command'], { cwd: root, encoding: 'utf8' })
  for (const file of tracked.split('\0').filter(Boolean)) {
    const dest = path.join(app, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.join(root, file), dest)
  }
  fs.symlinkSync(path.join(root, 'node_modules'), deps, process.platform === 'win32' ? 'junction' : 'dir')
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    update: { autoCheck: false }, reminders: { enabled: false }, remote: { enabled: false },
    companion: { backend: 'claude', duo: { enabled: false } }, proactive: { chapterAnnotations: false },
  }))
  observer = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/test') return res.writeHead(404).end()
    let label = ''
    req.on('data', chunk => { label += chunk })
    req.on('end', () => {
      console.log('Desktop', label, req.headers['user-agent'])
      steps.push(label)
      res.writeHead(204).end()
    })
  })
  const probe = 'http://127.0.0.1:' + await listen(observer) + '/test'
  const reservation = http.createServer()
  const port = await listen(reservation)
  await new Promise(resolve => reservation.close(resolve))
  assert.notEqual(port, 8848)
  const base = 'http://127.0.0.1:' + port
  const api = async (endpoint, body) => {
    const res = await fetch(base + '/api/' + endpoint, { signal: AbortSignal.timeout(4000),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    assert.ok(res.ok, endpoint + ': ' + res.status)
    return res.json()
  }
  for (const name of ['index.html', 'reader.html']) {
    const f = path.join(app, 'web', name)
    const script = '<script type="module" src="/desktop-probe.js" data-observer="' + probe + '"></script>'
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('</body>', script + '</body>'))
  }
  fs.copyFileSync(path.join(import.meta.dirname, 'desktop-probe.js'), path.join(app, 'web/desktop-probe.js'))
  const env = { MOREAD_PORT: String(port), MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: library,
    MOREAD_NO_EMBEDDING: '1', MOREAD_CLI_LANG: 'zh', PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH }
  const driver = path.join(app, 'scripts/launch.mjs')
  launch = flag => run(process.execPath, [driver, flag], { cwd: app, env: { ...process.env, ...env }, timeout: 35000 })
  const mocked = path.join(data, 'claude.jsonl')
  const open = async name => {
    const wrapper = path.join(tmp, name)
    const quote = s => "'" + s.replaceAll("'", "'\\''") + "'"
    const lines = ['#!/bin/bash', 'set -e', 'cd ' + quote(app)]
    for (const [k, v] of Object.entries(env)) lines.push('export ' + k + '=' + quote(v))
    lines.push('exec ./' + name + ' >> ' + quote(path.join(data, 'terminal.log')) + ' 2>&1')
    fs.writeFileSync(wrapper, lines.join('\n') + '\n', { mode: 0o700 })
    // Use the system handler for .command, as when opening a file in Finder.
    await run('/usr/bin/open', [wrapper], { timeout: 15000 })
  }
  if (rehearsal) {
    await launch('--no-open')
    const { default: puppeteer } = await import('puppeteer-core')
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    const page = await browser.newPage()
    page.on('pageerror', e => console.error(e.message))
    await page.goto(base)
  } else {
    env.MOREAD_TEST_CLAUDE = '"' + process.execPath + '" scripts/mock-claude.mjs'
    fs.writeFileSync(path.join(app, 'scripts/mock-claude.mjs'), `
      import fs from 'node:fs'
      import path from 'node:path'
      const args = process.argv.slice(2)
      const cwd = fs.realpathSync(process.cwd())
      fs.appendFileSync(path.join(process.env.MOREAD_DATA_DIR, 'claude.jsonl'), JSON.stringify({ args, cwd }) + '\\n')
    `)
    await open('启动阅读器.command')
  }
  await wait('default browser', () => steps.includes('search'), 110000)
  assert.deepEqual(steps, ['library', 'import', 'reader', 'turn', 'search'])
  assert.ok(fs.readFileSync(path.join(library, '来信 甲.txt'), 'utf8').includes('停泊的渔船'))
  const books = (await api('books')).books
  assert.equal(books.length, 1)
  const book = 'books/' + books[0].id
  if (!rehearsal) {
    const calls = () => fs.existsSync(mocked) ? fs.readFileSync(mocked, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : []
    const finished = n => calls().length === n && !fs.existsSync(path.join(data, 'companion.json'))
    await open('和Claude一起读.command')
    await wait('companion launcher', () => finished(1))
    const result = await api('companion/launch', { backend: 'claude' })
    assert.ok(result.ok && result.launching)
    await wait('Terminal from reader', () => finished(2))
    for (const c of calls()) {
      assert.equal(c.cwd, fs.realpathSync(app))
      assert.ok(c.args.includes('/companion') && c.args.includes('--session-id'))
    }
    console.log('OK companion .command, Terminal from reader, fake Claude, exit cleanup')
  }
  await sleep(1000)
  const saved = (await api(book)).progress
  assert.ok(saved.fraction > 0 && saved.cfi)
  await launch('--stop')
  await assert.rejects(fetch(base))
  await launch('--no-open')
  const restored = (await api(book)).progress
  assert.equal(restored.cfi, saved.cfi)
  console.log('OK', rehearsal ? 'Chromium rehearsal' : 'macOS Terminal and default browser', 'import, turn, search, restart')
} catch (e) {
  for (const name of ['terminal.log', 'server.log']) {
    const file = path.join(data, name)
    if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8').slice(-1200))
  }
  throw e
} finally {
  await browser?.close()
  observer?.close()
  observer?.closeAllConnections()
  if (launch) await launch('--stop')
  if (fs.existsSync(deps)) fs.unlinkSync(deps)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
