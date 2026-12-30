// Launch a real, isolated reader twice. No external models, pairing or GUI.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildEpub } from '../server/epub-writer.js'
import { browserCommand, prepareMacFolders } from '../server/desktop.js'

import { samplePdf } from './sample-pdf.mjs'

const probe = net.createServer()
await new Promise((resolve, reject) => probe.on('error', reject).listen(0, '127.0.0.1', resolve))
const port = probe.address().port
await new Promise(resolve => probe.close(resolve))
assert.notEqual(port, 8848)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "阅读器 It's OK "))
const lib = path.join(tmp, '演示 书库'), data = path.join(tmp, '阅读 记录')
fs.mkdirSync(lib)
fs.mkdirSync(data)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ update: { autoCheck: false }, reminders: { enabled: false }, remote: { enabled: false } }))
fs.writeFileSync(path.join(lib, '甲 1.pdf'), samplePdf())
fs.writeFileSync(path.join(lib, '乙 2.epub'), buildEpub({ title: '海岸', chapters: [{ title: '岛', html: '<p>Lighthouse 海岸</p>' }] }))
fs.writeFileSync(path.join(lib, '丙 3.txt'), '第一章 海岸\n' + '岸边的 Lighthouse 还亮着。\n'.repeat(80))
const env = { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port), MOREAD_NO_EMBEDDING: '1' }
const base = 'http://127.0.0.1:' + port
assert.deepEqual(browserCommand(base, 'darwin'), ['/usr/bin/open', [base]])
const entry = process.platform === 'darwin'
  ? [path.resolve(import.meta.dirname, '../启动阅读器.command')]
  : [process.execPath, path.join(import.meta.dirname, 'launch.mjs')]
const launch = flag => promisify(execFile)(entry[0], [...entry.slice(1), flag], { env, cwd: tmp, timeout: 35000 })
const api = async (p, body) => {
  const res = await fetch(base + '/api/' + p, { signal: AbortSignal.timeout(12000), ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  assert.equal(res.status, 200, p)
  return res
}
const json = async (...args) => (await api(...args)).json()
let started = false
try {
  // A directory in place of either registry cannot be treated as an empty file.
  const probeData = path.join(tmp, '权限检查')
  for (const name of ['paths.json', 'book-ids.json']) {
    const file = path.join(probeData, name)
    fs.mkdirSync(file, { recursive: true })
    assert.throws(() => prepareMacFolders(probeData, lib), e => e.message.includes(name) && e.message.includes('记录目录'))
    fs.rmdirSync(file)
  }
  assert.throws(() => prepareMacFolders(probeData, path.join(lib, '甲 1.pdf')), /书库的读取权限/)
  prepareMacFolders(probeData, lib)
  if (process.platform === 'darwin' && process.getuid() !== 0) {
    fs.chmodSync(data, 0o500)
    try {
      await assert.rejects(launch('--no-open'), e => /EACCES|EPERM/.test(e.stderr))
    } finally { fs.chmodSync(data, 0o700) }
    await assert.rejects(fetch(base))
  }
  await launch('--no-open')
  started = true
  await launch('--no-open')
  assert.equal(fs.realpathSync((await json('books')).libraryDir), fs.realpathSync(lib))
  assert.equal((await json('settings')).phoneConnector, process.platform === 'win32')
  let books
  for (let i = 0; i < 200; i++) {
    books = (await json('books')).books
    if (books.length === 3 && books.every(b => b.sectionCount)) break
    await sleep(150)
  }
  assert.deepEqual(books.map(b => b.format).sort(), ['epub', 'pdf', 'txt'])
  for (const b of books) {
    assert.ok(b.sectionCount, JSON.stringify(b.status))
    const url = 'books/' + b.id
    const file = Buffer.from(await (await api(url + '/file')).arrayBuffer())
    assert.ok(file.toString('ascii', 0, 4).startsWith(b.format === 'pdf' ? '%PDF' : 'PK'))
    if (b.format === 'pdf') assert.match((await api(url + '/cover')).headers.get('content-type'), /^image\//)
    assert.ok((await json(url + '/search?q=Lighthouse')).total, b.format)
    assert.ok((await json(url + '/progress', { section: b.format === 'pdf' ? 1 : 0, fraction: 0.37, label: '海岸', reading: 1 })).at)
  }
  // The CLI owns sign-in. Exercise its failure and normal exit without using an account.
  const cli = path.join(tmp, 'fake-claude.mjs')
  const record = path.join(tmp, 'called.json')
  fs.writeFileSync(cli, `
    import fs from 'node:fs'
    fs.writeFileSync(process.env.MOCK_RECORD, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }))
    if (process.env.MOCK_DENIED === '1') { console.error('Login required'); process.exitCode = 7 }
  `)
  const mock = { ...env, MOREAD_IN_WT: '1', MOCK_RECORD: record }
  if (process.platform === 'win32') {
    mock.MOREAD_TEST_CLAUDE = '"'+process.execPath+'" "'+cli+'"'
  } else {
    delete mock.MOREAD_TEST_CLAUDE
    mock.PATH = tmp
    mock.MOCK_NODE = process.execPath
    mock.MOCK_CLI = cli
    fs.writeFileSync(path.join(tmp, 'claude'), '#!/bin/sh\nexec "$MOCK_NODE" "$MOCK_CLI" "$@"\n', { mode: 0o700 })
  }
  const companion = denied => promisify(execFile)(process.execPath, [path.join(import.meta.dirname, 'companion.mjs'), '--backend', 'claude'],
    { env: { ...mock, MOCK_DENIED: denied }, cwd: tmp, timeout: 15000 })
  const session = path.join(data, 'companion.json')
  await assert.rejects(companion('1'), e => e.code === 7 && e.stderr.includes('Login required'))
  assert.ok(!fs.existsSync(session))
  fs.unlinkSync(record)
  await companion('0')
  const call = JSON.parse(fs.readFileSync(record, 'utf8'))
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(path.resolve(import.meta.dirname, '..')))
  assert.ok(call.args.includes('--session-id') && call.args.includes('/companion'))
  assert.ok(!fs.existsSync(session))
  console.log('OK simulated Claude login failure, working directory, exit and session cleanup')
  await launch('--stop')
  started = false
  await assert.rejects(fetch(base))
  if (process.platform === 'darwin' && process.getuid() !== 0) {
    const registries = ['paths.json', 'book-ids.json'].map(name => path.join(data, name))
    const original = registries.map(file => fs.readFileSync(file))
    for (const target of [lib, path.join(data, 'books'), ...registries]) {
      const mode = fs.statSync(target).mode & 0o777
      fs.chmodSync(target, 0o000)
      try {
        await assert.rejects(launch('--no-open'), e => /EACCES|EPERM/.test(e.stderr)
          && e.stderr.includes(target) && e.stderr.includes(target === lib ? '书库的读取权限' : '记录目录'))
      } finally { fs.chmodSync(target, mode) }
      await assert.rejects(fetch(base))
      assert.deepEqual(registries.map(file => fs.readFileSync(file)), original)
    }
    console.log('OK denied library, data/books and both ID files, no registry changes')
  }
  await launch('--no-open')
  started = true
  for (const b of books) {
    const restored = await json('books/' + b.id)
    assert.equal(restored.progress.fraction, 0.37)
    assert.equal(restored.progress.label, '海岸')
  }
  console.log('OK', process.platform, process.arch, 'PDF render, EPUB, TXT, search, relaunch, progress')
} catch (e) {
  const log = path.join(data, 'server.log')
  if (fs.existsSync(log)) console.error(fs.readFileSync(log, 'utf8').slice(-1800))
  throw e
} finally {
  if (started) await launch('--stop')
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
}
