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
import { browserCommand } from '../server/desktop.js'

export function samplePdf() {
  const stream = 'BT /F1 22 Tf 48 725 Td (Lighthouse near the shore) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let doc = '%PDF-1.4\n', xref = 'xref\n0 6\n0000000000 65535 f \n'
  objects.forEach((o, i) => {
    xref += String(doc.length).padStart(10, '0') + ' 00000 n \n'
    doc += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'
  })
  return doc + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + doc.length + '\n%%EOF\n'
}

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
const launch = flag => promisify(execFile)(process.execPath, [path.join(import.meta.dirname, 'launch.mjs'), flag], { env, cwd: tmp, timeout: 35000 })
const api = async (p, body) => {
  const res = await fetch(base + '/api/' + p, { signal: AbortSignal.timeout(12000), ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  assert.equal(res.status, 200, p)
  return res
}
const json = async (...args) => (await api(...args)).json()
let started = false
try {
  await launch('--no-open')
  started = true
  await launch('--no-open')
  assert.equal(fs.realpathSync((await json('books')).libraryDir), fs.realpathSync(lib))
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
  await launch('--stop')
  started = false
  await assert.rejects(fetch(base))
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
