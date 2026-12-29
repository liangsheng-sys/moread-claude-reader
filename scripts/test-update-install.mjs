// Exercise scripts/update.mjs against a private local Git origin, no external remote or npm download.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'

const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '更新 测试 '))
const seed = path.join(tmp, 'origin'), install = path.join(tmp, 'reader')
const data = path.join(tmp, 'data'), lib = path.join(tmp, 'library')
const deps = path.join(tmp, 'node_modules') // one level up so writeStamp cannot modify the source tree
const probe = net.createServer()
await new Promise((resolve, reject) => probe.on('error', reject).listen(0, '127.0.0.1', resolve))
const { port } = probe.address()
await new Promise(resolve => probe.close(resolve))
assert.notEqual(port, 8848)
const base = 'http://127.0.0.1:' + port
const env = { ...process.env, MOREAD_PORT: String(port), MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib,
  MOREAD_NO_EMBEDDING: '1', MOREAD_TEST_NPM: 'node ../mock-install.mjs', GIT_ALLOW_PROTOCOL: 'file' }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid',
  '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const node = (...args) => promisify(execFile)(process.execPath, args, { cwd: install, env, timeout: 65000 })
const api = async (url, body) => {
  const r = await fetch(base + '/api/' + url, { signal: AbortSignal.timeout(5000),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  assert.ok(r.ok, url + ' ' + r.status)
  return r.json()
}
const json = f => JSON.parse(fs.readFileSync(f, 'utf8'))
const pkg = path.join(seed, 'package.json')
const release = (version, bad = '') => {
  const p = json(pkg)
  p.version = version
  if (bad === 'npm') p.dependencies['synthetic-package'] = '1.0.0'
  else delete p.dependencies['synthetic-package']
  fs.writeFileSync(pkg, JSON.stringify(p))
  const start = path.join(seed, 'server/index.js')
  if (bad === 'start') fs.writeFileSync(start, 'process.exitCode = 2\n')
  else fs.copyFileSync(path.join(root, 'server/index.js'), start)
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'fixture ' + version)
  return git(seed, 'rev-parse', 'HEAD')
}
let started = false
try {
  for (const d of [seed, lib, data]) fs.mkdirSync(d)
  for (const file of git(root, 'ls-files', '-z', '--', 'server', 'scripts', 'config.json', 'package*.json', 'web', 'vendor', 'remote/release.json').split('\0').filter(Boolean)) {
    const dest = path.join(seed, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.join(root, file), dest)
  }
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ update: { autoCheck: false }, reminders: { enabled: false }, remote: { enabled: false } }))
  fs.writeFileSync(path.join(lib, '灯塔.txt'), '第一章 出海\n' + '远处是灯塔。\n'.repeat(130))
  fs.writeFileSync(path.join(tmp, 'mock-install.mjs'), `
    import fs from 'node:fs'
    const v = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
    fs.appendFileSync('../install-log', v + '\\n')
    if (v === '9.2.0') process.exitCode = 1
  `)
  fs.symlinkSync(path.join(root, 'node_modules'), deps, process.platform === 'win32' ? 'junction' : 'dir')
  git(seed, 'init', '-b', 'main')
  release('9.0.0')
  git(tmp, 'clone', '-q', seed, install)
  await node('scripts/launch.mjs', '--no-open')
  started = true
  let b
  for (let i = 0; i < 60; i++) {
    b = (await api('books')).books[0]
    if (b?.sectionCount) break
    await sleep(250)
  }
  assert.ok(b?.sectionCount)
  const url = 'books/' + b.id
  await api(url + '/progress', { section: 0, fraction: 0.42, label: '灯塔', reading: 1 })
  await api(url + '/annotations', { section: 0, note: '更新前批注', quote: '远处是灯塔' })
  for (const [version, failure] of [['9.1.0', ''], ['9.2.0', 'npm'], ['9.3.0', 'start'], ['9.4.0', '']]) {
    const prev = git(install, 'rev-parse', 'HEAD')
    const next = release(version, failure)
    git(install, 'fetch', '-q', 'origin')
    const apply = node('scripts/update.mjs', '--apply')
    if (failure) await assert.rejects(apply, e => e.code === 1)
    else await apply
    const result = json(path.join(data, 'update-result.json'))
    assert.equal(result.to, version)
    assert.equal(result.ok, !failure, JSON.stringify(result))
    assert.equal(result.rolledBack, !!failure, JSON.stringify(result))
    if (failure) assert.equal(result.errorCode, failure === 'npm' ? 'npmFail' : 'startFail')
    assert.ok(result.serverStarted)
    assert.equal(git(install, 'rev-parse', 'HEAD'), failure ? prev : next)
    assert.ok(!fs.existsSync(path.join(data, 'updating.json')))
    assert.equal((await api(url)).progress.fraction, 0.42)
    assert.deepEqual((await api(url + '/annotations')).map(a => a.note), ['更新前批注'])
    console.log('OK', version, failure ? failure + ' rollback' : 'fast-forward', 'progress and notes intact')
  }
  assert.equal(fs.readFileSync(path.join(tmp, 'install-log'), 'utf8'), '9.2.0\n9.1.0\n')
} catch (e) {
  const file = path.join(data, 'server.log')
  if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8').slice(-1200))
  throw e
} finally {
  if (started) await node('scripts/launch.mjs', '--stop')
  if (fs.lstatSync(deps, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(deps)
  if (!fs.existsSync(deps)) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
