// Run on a disposable macOS runner. Windows --chromium rehearses the browser assertions only.
import { copyTestReader } from './test-reader-copy.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

const rehearsal = process.argv.includes('--chromium')
assert.ok(rehearsal || (process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true'), 'Use an isolated macOS runner')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '墨知 Desktop '))
const app = path.join(tmp, '阅读器 ' + path.basename(tmp).slice(-6)), data = path.join(tmp, '记录'), library = path.join(tmp, '合成书库')
let unlinkDeps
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
  unlinkDeps = copyTestReader(app, { linkDeps: rehearsal })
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
  // A fresh Terminal does not inherit the CI shell. Use the same on-disk
  // configuration as a separate installation; leave both .command files intact.
  fs.writeFileSync(path.join(app, 'config.local.json'), JSON.stringify({
    port, dataDir: data, libraryDir: library, embedding: { enabled: false },
  }), { flag: 'wx' })
  const env = { ...process.env }
  for (const key of ['MOREAD_PORT', 'MOREAD_LIBRARY_DIR', 'MOREAD_DATA_DIR']) delete env[key]
  const driver = path.join(app, 'scripts/launch.mjs')
  launch = (...flags) => run(process.execPath, [driver, ...flags], { cwd: tmp, env, timeout: 35000 })
  const mocked = path.join(data, 'claude.jsonl')
  const helper = path.join(tmp, 'finder-test')
  const open = async name => {
    const target = path.join(app, name)
    assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(import.meta.dirname, '..', name)))
    fs.accessSync(target, fs.constants.X_OK)
    const { stdout } = await run(helper, [target], { timeout: 45000 })
    console.log(name, stdout.trim())
  }
  if (rehearsal) {
    await launch('--no-open')
    const { default: puppeteer } = await import('puppeteer-core')
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    const page = await browser.newPage()
    page.on('pageerror', e => console.error(e.message))
    await page.goto(base)
  } else {
    await run('xcrun', ['swiftc', path.join(import.meta.dirname, 'finder-test.swift'), '-o', helper], { timeout: 120000 })
    // Instrument only the disposable copy, never the two command files.
    for (const name of ['ensure-deps.mjs', 'launch.mjs', 'companion.mjs']) {
      const file = path.join(app, 'scripts', name)
      const override = name === 'companion.mjs'
        ? `process.env.MOREAD_TEST_CLAUDE = '"' + process.execPath + '" scripts/mock-claude.mjs'\n` : ''
      const trace = `
        import { appendFileSync as traceStartup } from 'node:fs'
        const record = value => traceStartup(${JSON.stringify(path.join(data, 'startup.log'))}, '${name} ' + value + '\\n')
        record(process.version)
        process.on('exit', code => record('exit ' + code))
      `
      fs.writeFileSync(file, override + trace + fs.readFileSync(file, 'utf8'))
    }
    fs.writeFileSync(path.join(app, 'scripts/mock-claude.mjs'), `
      import fs from 'node:fs'
      const args = process.argv.slice(2)
      const cwd = fs.realpathSync(process.cwd())
      fs.appendFileSync(${JSON.stringify(mocked)}, JSON.stringify({ args, cwd }) + '\\n')
    `)
    assert.ok(!fs.existsSync(path.join(app, 'node_modules')))
    await open('启动阅读器.command')
  }
  await wait('default browser', () => steps.includes('search'), rehearsal ? 110000 : 260000)
  assert.deepEqual(steps, ['library', 'import', 'reader', 'turn', 'search'])
  assert.ok(fs.readFileSync(path.join(library, '来信 甲.txt'), 'utf8').includes('停泊的渔船'))
  const { books, libraryDir } = await api('books')
  assert.equal(fs.realpathSync(libraryDir), fs.realpathSync(library))
  assert.equal(books.length, 1)
  const book = 'books/' + books[0].id
  if (!rehearsal) {
    console.log('Terminal startup', fs.readFileSync(path.join(data, 'startup.log'), 'utf8'))
    const deps = path.join(app, 'node_modules')
    assert.ok(fs.lstatSync(deps).isDirectory() && fs.existsSync(path.join(deps, '.moread-deps')))
    console.log('OK independent first-run install')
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

  // Two .command entries can race on first install. Simulate a slow installer
  // without touching real packages, then count starts of the actual server.
  const lock = path.join(data, 'launch.lock')
  const installer = path.join(app, 'scripts/ensure-deps.mjs')
  const flag = path.join(data, 'installing')
  const counts = path.join(data, 'starts')
  fs.writeFileSync(installer, `
    if (process.argv[1]?.endsWith('ensure-deps.mjs')) {
      const io = await import('node:fs')
      const mark = ${JSON.stringify(flag)}
      io.writeFileSync(mark, '', { flag: 'wx' })
      await new Promise(resolve => setTimeout(resolve, 700))
      io.unlinkSync(mark)
      process.exit(0)
    }
  ` + fs.readFileSync(installer, 'utf8'))
  const server = path.join(app, 'server/index.js')
  fs.writeFileSync(server, `import { appendFileSync as countStart } from 'node:fs'
    countStart(${JSON.stringify(counts)}, '1')
  ` + fs.readFileSync(server, 'utf8'))
  fs.writeFileSync(flag, '')
  await assert.rejects(launch('--prepare', '--no-open'), e => e.stderr.includes('EEXIST'))
  assert.ok(!fs.existsSync(lock) && !fs.existsSync(counts))
  fs.unlinkSync(flag)
  await Promise.all([launch('--prepare', '--no-open'), launch('--prepare', '--no-open')])
  assert.equal(fs.readFileSync(counts, 'utf8'), '1')
  assert.ok(!fs.existsSync(lock))
  assert.doesNotMatch(fs.readFileSync(path.join(data, 'server.log'), 'utf8'), /EADDRINUSE/)
  console.log('OK failed install unlock, concurrent launch, one server')
  const restored = (await api(book)).progress
  assert.equal(restored.cfi, saved.cfi)
  console.log('OK', rehearsal ? 'Chromium rehearsal' : 'macOS Terminal and default browser', 'import, turn, search, restart')
} catch (e) {
  for (const name of ['startup.log', 'server.log']) {
    const file = path.join(data, name)
    if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8').slice(-1200))
  }
  throw e
} finally {
  await browser?.close()
  observer?.close()
  observer?.closeAllConnections()
  if (launch) await launch('--stop')
  unlinkDeps?.()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
