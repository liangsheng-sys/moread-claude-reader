// 「回来了」的招呼自检：先翻开书、后启动伴读（手机上几乎总是这样），招呼要等伴读上线后补上，而且只打一次。
//   node scripts/test-welcome.mjs     端口 18957（MOREAD_TEST_PORT 可改），绝不用 8848
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), port = Number(process.env.MOREAD_TEST_PORT || 18957), base = `http://127.0.0.1:${port}`
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-w-')), data = path.join(tmp, 'data'), lib = path.join(tmp, 'library')
fs.mkdirSync(data); fs.mkdirSync(lib)
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ reminders: { enabled: false } }))
for (const n of ['甲书', '乙书', '丙书']) fs.writeFileSync(path.join(lib, `${n}.txt`), Array.from({ length: 3 }, (_, i) => `第${'一二三'[i]}章 ${n}\n\n${`${n}里的一段文字，写得长一点。`.repeat(60)}\n\n`).join(''))
let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${!ok && extra !== '' ? '  ' + extra : ''}`); if (!ok) failed++ }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 40000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(150) } return null }
const api = async (url, b) => (await fetch(base + url, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) })).json()
let server
const start = () => { server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: 'ignore', env: { ...process.env, MOREAD_DATA_DIR: data, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port) } }) }
const stop = async () => { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone }
const watchdog = setTimeout(() => { console.log('✗ 超时'); server.kill(); process.exit(1) }, 110000)
const channel = new AbortController()
try {
  start()
  const books = await until(async () => { const l = (await api('/api/books')).books; return l.length === 3 && l.every(b => b.sectionCount) && l })
  if (!books) throw new Error('书没解析好 ' + JSON.stringify(await api('/api/books').catch(e => e.message)).slice(0, 600))
  const id = n => books.find(b => b.title.includes(n)).id, A = id('甲书'), B = id('乙书'), C = id('丙书')
  const beat = b => api(`/api/books/${b}/progress`, { activeSeconds: 30 }), open = b => api(`/api/books/${b}/progress`, { section: 1, fraction: 0.4, label: '', reading: 1, readingSince: null })
  for (const b of [A, B, C]) { await open(b); await beat(b) }
  await sleep(800); await stop()
  // 甲：8 小时前读过；乙：1 小时前；丙：8 小时前，这次开始读已经半小时
  const edit = (b, f) => { const p = path.join(data, 'books', b, 'state.json'), s = JSON.parse(fs.readFileSync(p, 'utf8')); f(s); fs.writeFileSync(p, JSON.stringify(s)) }
  const ago = h => new Date(Date.now() - h * 3600000).toISOString()
  edit(A, s => { s.lastActiveAt = ago(8); delete s.session }); edit(B, s => { s.lastActiveAt = ago(1); delete s.session })
  edit(C, s => { s.lastActiveAt = ago(0.01); s.session = { start: Date.now() - 30 * 60000, active: 60, from: 1, to: 1, welcome: 8, lastBeat: Date.now() - 30000 } })
  start(); await until(() => api('/api/books'))
  const hi = async b => (await api('/api/inbox/pending')).filter(i => i.meta.event === 'welcome_back' && (!b || JSON.stringify(i).includes(b)))
  for (const b of [A, B, C]) await beat(b)
  check('伴读没开：先不派', (await hi()).length === 0)
  fetch(`${base}/api/events?client=channel`, { signal: channel.signal }).then(async r => { for await (const _ of r.body); }).catch(() => {})
  await until(async () => (await api('/api/status')).online)
  for (const b of [A, B, C]) await beat(b)
  check('伴读上线后补上，说的是隔了 8 小时', (await hi(A)).length === 1 && JSON.stringify(await hi(A)).includes('8 小时'), JSON.stringify(await hi()))
  await beat(A)
  check('只打一次招呼', (await hi(A)).length === 1)
  check('刚读过不久的不打招呼', (await hi(B)).length === 0)
  check('已经读了半小时才上线的不再补', (await hi(C)).length === 0)
} catch (e) { failed++; console.log('✗ 中断', e.stack) } finally {
  clearTimeout(watchdog); channel.abort(); await stop().catch(() => {})
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  console.log(failed ? `${failed} 项没过` : '全部通过'); process.exit(failed ? 1 : 0)
}
