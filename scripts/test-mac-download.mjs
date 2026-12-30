// Run last on a fresh hosted Mac. Keep system dialogs unanswered. The VM is
// discarded at the end of the job, including the synthetic Safari download.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { copyTestReader } from './test-reader-copy.mjs'

assert.ok(process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true' &&
  process.env.RUNNER_ENVIRONMENT === 'github-hosted', 'Use a disposable hosted Mac')
const exec = promisify(execFile)
const run = async (cmd, ...args) => (await exec(cmd, args, { timeout: 90000 })).stdout.trim()
const id = 'moread-' + randomBytes(8).toString('hex')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-download-'))
const source = path.join(tmp, id)
const archive = source + '.zip'
const project = path.join(os.homedir(), 'Downloads', id)
const download = project + '.zip'
const name = '启动阅读器.command'
const target = path.join(project, name)
const warning = path.join(tmp, 'warning')
const prompt = path.join(tmp, 'prompt'), finder = path.join(tmp, 'finder')
const listen = server => new Promise((resolve, reject) =>
  server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port)))
assert.ok(!fs.existsSync(project) && !fs.existsSync(download))
const reservation = http.createServer()
const port = await listen(reservation)
assert.notEqual(port, 8848)
let requested = false
const site = http.createServer((req, res) => {
  if (req.url !== '/' + id + '.zip' || req.method !== 'GET') return res.writeHead(404).end()
  requested = /Safari\//.test(req.headers['user-agent'] ?? '')
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(archive).size,
    'Content-Disposition': 'attachment; filename="' + id + '.zip"' })
  fs.createReadStream(archive).pipe(res)
})
async function observe(mode, attempt) {
  const lines = (await run(prompt, mode)).split('\n')
  const outcome = lines.pop()
  if ([0, 5, 20].includes(attempt)) console.log('AX', mode, lines.join(' '))
  return outcome
}

// Probe the real directory preflight independently of the downloaded copy.
// Only read an exact synthetic file in the disposable account's Documents.
async function checkFolder() {
  const folder = path.join(os.homedir(), 'Documents', id)
  const status = path.join(tmp, 'folder-status')
  const terminal = path.join(tmp, 'folder-check.command')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'coast.txt'), '灯塔')
  fs.writeFileSync(path.join(tmp, 'folder-check.mjs'), [
    "import fs from 'node:fs'",
    "import { prepareMacFolders } from './" + id + "/server/desktop.js'",
    'const folder = ' + JSON.stringify(folder),
    'const status = ' + JSON.stringify(status),
    "try {",
    "  prepareMacFolders('./records', folder)",
    "  if (fs.readFileSync(folder + '/coast.txt', 'utf8') !== '灯塔') throw Error('missing fixture')",
    "  fs.writeFileSync(status, 'read')",
    "} catch (err) { fs.writeFileSync(status, err.cause?.code || err.code || 'unknown') }",
  ].join('\n'))
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
  fs.writeFileSync(terminal, '#!/bin/bash\ncd ' + quote(tmp) + ' || exit 1\nexec ' +
    quote(process.execPath) + ' folder-check.mjs\n', { mode: 0o700 })
  await run('/usr/bin/open', '-a', 'Terminal', terminal)
  for (let i = 0; i < 20; ++i) {
    await sleep(1000)
    if (fs.existsSync(status)) return fs.readFileSync(status, 'utf8')
    if (await observe('folder', i) === 'folder access') return 'prompt'
  }
  return 'unconfirmed'
}

try {
  copyTestReader(source, { linkDeps: false })
  fs.writeFileSync(path.join(source, 'config.local.json'), JSON.stringify({
    port, dataDir: './data', libraryDir: './books', embedding: { enabled: false },
  }))
  for (const dir of ['books', 'data']) fs.mkdirSync(path.join(source, dir))
  fs.writeFileSync(path.join(source, 'books/coast.txt'), '第一章 海边\n灯塔照亮小船。\n'.repeat(15))
  fs.writeFileSync(path.join(source, 'data/settings.json'), JSON.stringify({
    remote: { enabled: false }, reminders: { enabled: false }, update: { autoCheck: false },
  }))
  for (const [file, binary] of [['mac-prompt.swift', prompt], ['finder-test.swift', finder]])
    await run('xcrun', 'swiftc', path.join(import.meta.dirname, file), '-o', binary)
  await run('xcrun', 'swiftc', '-target', (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx14.0',
    path.join(import.meta.dirname, 'mac-warning.swift'), '-o', warning)
  const folderResult = await checkFolder()
  console.log('Documents preflight', folderResult)
  await run('/usr/bin/ditto', '-c', '-k', '--keepParent', source, archive)
  const origin = 'http://127.0.0.1:' + await listen(site)
  await run('/usr/bin/open', '-a', 'Safari', origin + '/' + id + '.zip')
  let opened = false, allowed = false
  for (let i = 0; i < 60 && !fs.existsSync(target); i++) {
    await sleep(1000)
    if (!allowed && i % 5 === 2) {
      const response = await run(prompt, 'download')
      if (response !== 'none') { console.log(response); allowed = true }
    }
    if (!opened && i > 16 && fs.existsSync(download) && !fs.existsSync(project)) {
      assert.deepEqual(fs.readFileSync(download), fs.readFileSync(archive))
      await run('/usr/bin/open', download)
      opened = true
    }
  }
  assert.ok(requested, 'Missing Safari download request')
  assert.ok(fs.existsSync(target), 'No extracted launcher in Safari Downloads')
  assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(source, name)))
  assert.deepEqual(fs.readFileSync(path.join(project, 'config.local.json')), fs.readFileSync(path.join(source, 'config.local.json')))
  fs.accessSync(target, fs.constants.X_OK)
  const quarantine = await run('/usr/bin/xattr', '-p', 'com.apple.quarantine', target)
  assert.ok(quarantine && quarantine.includes('Safari'), 'No Safari quarantine on extracted launcher')
  console.log('OK Safari download, original executable and quarantine', opened ? 'manual unzip' : 'automatic unzip')
  await new Promise(resolve => reservation.close(resolve))
  const result = await run(finder, target)
  console.log(result)
  assert.match(result, /Finder double click/)
  for (let i = 0; i < 40; ++i) {
    const outcome = await observe('observe', i)
    if (outcome !== 'none') {
      console.log('Observed macOS prompt:', outcome)
      assert.notEqual(outcome, 'damage warning')
      break
    }
    if (fs.existsSync(path.join(project, 'data/server.log'))) {
      const res = await fetch('http://127.0.0.1:' + port + '/api/books',
        { signal: AbortSignal.timeout(2000) }).catch(() => null)
      if (res?.ok) {
        const { libraryDir } = await res.json()
        assert.equal(fs.realpathSync(libraryDir), fs.realpathSync(path.join(project, 'books')))
        console.log('Observed downloaded reader start without a prompt')
        await fetch('http://127.0.0.1:' + port + '/api/shutdown', { method: 'POST' })
        break
      }
    }
    if (i === 5) {
      const category = await run(warning)
      console.log('Local warning recognition', category)
      if (['unverified download', 'folder access', 'internet confirmation'].includes(category)) break
    }
    if (i === 39) throw Error('No recognized system prompt or startup')
    await sleep(2000)
  }
  assert.ok(['read', 'EPERM', 'EACCES', 'prompt'].includes(folderResult), 'Unknown Documents access')
} finally {
  reservation.close()
  site.close()
  site.closeAllConnections()
  fs.rmSync(tmp, { recursive: true, force: true })
}
