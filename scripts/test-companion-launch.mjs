// 从阅读器启动伴读时指定后端（1.7 快捷切换）的自检：POST /api/companion/launch 的 backend、/api/status 的 ai / defaultBackend、
// scripts/companion.mjs 的 --backend。起一个测试服务（临时数据目录 + 示例书库），.bat 换成只记参数的假 .bat，claude / agy 都是假的；不碰 data/。
//   node scripts/test-companion-launch.mjs
// 端口默认 18875（MOREAD_TEST_PORT 可改），绝不用 8848。会短暂闪一个命令行窗口（start 打开假 .bat，记下参数就退出）。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18875)
if (port === 8848) throw new Error('别用 8848')
const base = `http://127.0.0.1:${port}`
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-launch-'))
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'library'), ws = path.join(work, 'ws'), fake = path.join(work, 'fake')
for (const d of [dataDir, libDir, ws, fake]) fs.mkdirSync(d, { recursive: true })
fs.copyFileSync(path.join(root, '书库', '示例', fs.readdirSync(path.join(root, '书库', '示例'))[0]), path.join(libDir, fs.readdirSync(path.join(root, '书库', '示例'))[0]))
const sleep = ms => new Promise(r => setTimeout(r, ms))

const argsFile = path.join(fake, 'bat-args.txt')
const bat = path.join(fake, 'fake-companion.bat')
fs.writeFileSync(bat, `@echo off\r\necho [%*]>>"${argsFile}"\r\nexit\r\n`)
const batCalls = () => { try { return fs.readFileSync(argsFile, 'utf8').trim().split(/\r?\n/).filter(Boolean) } catch { return [] } }
const fakeClaude = path.join(fake, 'claude.mjs')
fs.writeFileSync(fakeClaude, `console.log('FAKE CLAUDE ' + process.argv.slice(2).join(' '))`)
// 假 agy：dry-run 用不到它，真被调用就记下来
const fakeAgy = path.join(fake, 'agy.mjs')
fs.writeFileSync(fakeAgy, `require('fs').appendFileSync(${JSON.stringify(path.join(fake, 'agy-called.txt'))}, process.argv.slice(2).join(' ') + '\\n')`.replace("require('fs')", "(await import('node:fs')).default"))

const env = {
  ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_CLI_LANG: 'zh',
  MOREAD_TEST_CLAUDE: `"${process.execPath}" "${fakeClaude}"`, MOREAD_TEST_AGY: fakeAgy, MOREAD_AGY_WORKSPACE: ws,
  MOREAD_TEST_COMPANION_BAT: bat, MOREAD_TEST_LAUNCH_LOCK_MS: '3000',
}
if (await fetch(`${base}/api/status`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
let serverOut = ''
server.stdout.on('data', d => { serverOut += d })
server.stderr.on('data', d => { serverOut += d })
const api = async (p, body) => {
  const r = await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  const j = await r.json()
  return { status: r.status, ...j }
}
async function until(fn, ms, what) {
  const t0 = Date.now()
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(150) }
}
/** 模拟伴读监听连上：Claude 的 watch.mjs 不带 backend，Gemini 驱动带 backend=agy */
function connect(backend) {
  const ctl = new AbortController()
  const p = fetch(`${base}/api/events?client=channel${backend ? `&backend=${backend}` : ''}`, { signal: ctl.signal }).then(r => { r.body.getReader().read().catch(() => {}) }).catch(() => {})
  return { close: () => ctl.abort(), p }
}
const dryRun = (args, extra = {}) => new Promise(r => {
  const c = spawn(process.execPath, [path.join(root, 'scripts/companion.mjs'), ...args, '--dry-run'], { cwd: root, env: { ...env, MOREAD_IN_WT: '1', ...extra } })
  let o = ''
  c.stdout.on('data', x => { o += x }); c.stderr.on('data', x => { o += x })
  c.on('exit', () => r(o))
})

let failed = false
let n = 0
const ok = s => { n++; console.log(`✓ ${s}`) }
try {
  await until(async () => { try { return (await fetch(`${base}/api/status`)).ok } catch { return false } }, 30000, '测试服务')

  // ---- 离线：ai 跟默认后端 ----
  let st = await api('/api/status')
  assert.equal(st.online, false); assert.equal(st.backend, null)
  assert.equal(st.ai, 'claude'); assert.equal(st.defaultBackend, 'claude')
  await api('/api/settings', { companion: { backend: 'agy' } })
  st = await api('/api/status')
  assert.equal(st.ai, 'agy'); assert.equal(st.defaultBackend, 'agy')
  ok('离线时 ai = 设置里的默认后端，defaultBackend 同')

  // ---- launch：不带 backend = 按默认（.bat 不带参数）；带了就传 --backend；不认识的拒绝 ----
  let r = await api('/api/companion/launch', {})
  assert.equal(r.ok, true); assert.equal(r.launching, true); assert.equal(r.backend, 'agy')
  st = await api('/api/status')
  assert.equal(st.launching, true); assert.equal(st.launchingBackend, 'agy')
  // 启动中又点了另一个后端：不起第二个
  r = await api('/api/companion/launch', { backend: 'claude' })
  assert.equal(r.ok, false); assert.equal(r.reason, 'launching'); assert.equal(r.backend, 'agy')
  r = await api('/api/companion/launch', {})
  assert.equal(r.ok, true); assert.equal(r.launching, true)
  await until(() => batCalls().length >= 1, 10000, '假 .bat 被调用')
  assert.equal(batCalls().at(-1), '[]', '不带 backend 时 .bat 不带参数（companion.mjs 自己读设置）')
  assert.equal(batCalls().length, 1)
  ok('不带 backend：按默认后端，.bat 不带参数；启动中再点另一个后端被拒')

  await sleep(3200)   // 过了启动锁（测试里缩短成 3 秒）
  r = await api('/api/companion/launch', { backend: 'claude' })
  assert.equal(r.ok, true); assert.equal(r.backend, 'claude')
  await until(() => batCalls().length >= 2, 10000, '第二次调用假 .bat')
  assert.equal(batCalls().at(-1), '[--backend claude]')
  assert.equal((await api('/api/settings')).settings.companion.backend, 'agy', '快捷切换不改设置')
  await sleep(3200)
  r = await api('/api/companion/launch', { backend: 'bogus' })
  assert.equal(r.status, 400); assert.equal(r.ok, false)
  ok('带 backend：传 --backend 给 .bat，不改设置；不认识的值 400')

  // ---- 在线：ai 跟在线的后端；另一个后端被拒，同一个 / 不带 = already ----
  const claudeConn = connect(null)
  await until(async () => (await api('/api/status')).online, 5000, 'Claude 在线')
  st = await api('/api/status')
  assert.equal(st.backend, 'claude'); assert.equal(st.ai, 'claude', '默认是 Gemini，但在线的是 Claude'); assert.equal(st.defaultBackend, 'agy')
  r = await api('/api/companion/launch', { backend: 'agy' })
  assert.deepEqual([r.ok, r.reason, r.backend], [false, 'online', 'claude'])
  r = await api('/api/companion/launch', { backend: 'claude' })
  assert.deepEqual([r.ok, r.already, r.backend], [true, true, 'claude'])
  r = await api('/api/companion/launch', {})
  assert.deepEqual([r.ok, r.already], [true, true])
  const calls0 = batCalls().length
  claudeConn.close()
  await until(async () => !(await api('/api/status')).online, 5000, '离线')
  assert.equal((await api('/api/status')).ai, 'agy')
  const agyConn = connect('agy')
  await until(async () => (await api('/api/status')).online, 5000, 'Gemini 在线')
  await api('/api/settings', { companion: { backend: 'claude' } })
  st = await api('/api/status')
  assert.equal(st.backend, 'agy'); assert.equal(st.ai, 'agy'); assert.equal(st.defaultBackend, 'claude')
  r = await api('/api/companion/launch', { backend: 'claude' })
  assert.deepEqual([r.ok, r.reason, r.backend], [false, 'online', 'agy'])
  agyConn.close()
  await sleep(300)
  assert.equal(batCalls().length, calls0, '在线时不再起')
  ok('在线时 ai = 在线的后端；launch 另一个后端返回 reason=online，不起第二个')

  // ---- companion.mjs --backend：只这一次，参数优先于设置 ----
  let o = await dryRun(['--backend', 'agy'])   // 设置是 claude
  assert.match(o, /--agent moread-companion/, o); assert.ok(!o.includes('claude --session-id'), o)
  await api('/api/settings', { companion: { backend: 'agy' } })
  o = await dryRun(['--backend', 'claude'])
  assert.match(o, /claude --session-id/, o); assert.ok(!o.includes('moread-companion'), o)
  o = await dryRun([])
  assert.match(o, /--agent moread-companion/, '不带参数照旧按设置')
  o = await dryRun(['--backend', 'nonsense'])
  assert.match(o, /--agent moread-companion/, '不认识的参数值按设置')
  assert.equal((await api('/api/settings')).settings.companion.backend, 'agy')
  assert.ok(!fs.existsSync(path.join(fake, 'agy-called.txt')), 'dry-run 不该真的起 agy')
  ok('companion.mjs --backend 优先于设置，不改设置；不带 / 不认识时按设置')

  console.log(`\n${n} 项通过`)
} catch (e) {
  failed = true
  console.error(e)
  console.error('--- 服务输出（末尾）---\n' + serverOut.slice(-2000))
} finally {
  server.kill()
  await sleep(500)
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
  process.exit(failed ? 1 : 0)
}
