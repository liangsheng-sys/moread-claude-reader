// 一次性无头调用（server/oneshot.js，1.7）的自检：假 claude / 假 agy，不真的调用；不起服务、不碰 data/。
//   node scripts/test-oneshot.mjs
// 覆盖：claude 的参数和 1.6 一样（不带工具 / 只读图）、取最后一行 JSON；agy 的参数、工作目录、两个 agent 文件、ASCII 写入、
// result 后不退出也收得回来、超时、取消、偶发「model not recognized」自动重试一次、未信任 / 没登录 / 没装的提示、用完删对话；
// 能不能用（--version）按后端走。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-test-oneshot-'))
const data = path.join(tmp, 'data'), ws = path.join(tmp, 'ws'), fake = path.join(tmp, 'fake')
for (const d of [data, ws, fake]) fs.mkdirSync(d, { recursive: true })
const store = await import('../server/store.js')
store.initStore(data)   // 设置读这里（空目录 = 默认值）
const { updateSettings } = await import('../server/settings.js')
// Set the test timeout before oneshot.js captures its production five-minute minimum.
process.env.MOREAD_AGY_ONESHOT_MIN_MS = '0'
const O = await import('../server/oneshot.js')

// ---- 假 claude：把参数和 stdin 记下来，回一行 JSON（前面再打一行杂话，像 .cmd 包装脚本） ----
const logf = path.join(fake, 'log.jsonl')
const entries = () => { try { return fs.readFileSync(logf, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } }
fs.writeFileSync(path.join(fake, 'claude.mjs'), `
import fs from 'node:fs'
if (process.argv.includes('--version')) { console.log('2.1.0 (Claude Code)'); process.exit(0) }
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => { input += d })
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(logf)}, JSON.stringify({ who: 'claude', args: process.argv.slice(2), input }) + '\\n')
  console.log('proxy ok')
  console.log(JSON.stringify({ type: 'result', is_error: false, result: 'claude says ' + input.length }))
})
`)
fs.writeFileSync(path.join(fake, 'claude.cmd'), '@node "%~dp0claude.mjs" %*\r\n')

// ---- 假 agy：模式写在 mode.txt ----
fs.writeFileSync(path.join(fake, 'agy.mjs'), `
import fs from 'node:fs'
import path from 'node:path'
const args = process.argv.slice(2)
const log = o => fs.appendFileSync(${JSON.stringify(logf)}, JSON.stringify({ who: 'agy', pid: process.pid, ...o }) + '\\n')
if (args.includes('--version')) { console.log('1.6.3'); process.exit(0) }
if (args[0] === 'conversations') { log({ clean: args.at(-1), args }); process.exit(0) }
const modeFile = ${JSON.stringify(path.join(fake, 'mode.txt'))}
const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8').trim() : 'ok'
const count = (() => { const f = ${JSON.stringify(path.join(fake, 'count.txt'))}; const n = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0; fs.writeFileSync(f, String(n + 1)); return n })()
const agent = args[args.indexOf('--agent') + 1]
const agentFile = path.join(process.cwd(), '.agents', 'agents', agent + '.md')
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
if (mode === 'untrusted') { out({ event: 'result', result: { conversation_id: '', status: 'ERROR', error: 'unknown agent "' + agent + '" (no custom agents are available)' } }); setInterval(() => {}, 1000) }
else if (mode === 'auth') { process.stderr.write('Error: not logged in. Run agy login\\n'); process.exit(1) }
else {
  const conv = 'conv-' + process.pid
  out({ event: 'init', conversation_id: conv, init: { model: args[args.indexOf('--model') + 1] } })
  let buf = ''
  process.stdin.on('data', d => {
    buf += d
    const i = buf.indexOf('\\n'); if (i < 0) return
    const raw = buf.slice(0, i); buf = ''
    const text = JSON.parse(raw).message.content
    log({ args, cwd: process.cwd(), agentFile: fs.existsSync(agentFile) ? fs.readFileSync(agentFile, 'utf8') : null, ascii: /^[\\x00-\\x7f]*$/.test(raw), text, count })
    const done = () => {
      if (mode === 'transient' && count === 0) return out({ event: 'result', result: { conversation_id: conv, status: 'ERROR', error: 'invalid model selection: model x is not recognized as a known model or custom model in settings' } })
      if (mode === 'error') return out({ event: 'result', result: { conversation_id: conv, status: 'ERROR', error: 'quota exhausted' } })
      out({ event: 'step_update', step_update: { conversation_id: conv, step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'gemini says ' + text.length } })
      out({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: 'gemini says ' + text.length } })
    }
    if (mode === 'hang') return
    setTimeout(done, mode === 'transient' && count === 0 ? Number(process.env.FAKE_TRANSIENT_MS || 0) : 50)
  })
  // linger：回了 result 也不退出（实测真 agy 报错后有时这样）
  if (mode !== 'linger') process.stdin.on('end', () => process.exit(0))
  else setInterval(() => {}, 1000)
}
`)
const setMode = m => { fs.writeFileSync(path.join(fake, 'mode.txt'), m); fs.rmSync(path.join(fake, 'count.txt'), { force: true }) }
process.env.MOREAD_TEST_AGY = path.join(fake, 'agy.mjs')
process.env.MOREAD_AGY_WORKSPACE = ws

let failed = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`) } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack?.split('\n').slice(0, 3).join('\n     ')}`) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const PROMPT = '请只回 JSON：《测试》{"a":1}'
const claudeCmd = path.join(fake, 'claude.cmd')

await test('默认后端是 claude；参数和 1.6 一字不差（不带工具 / 只读图），取最后一行 JSON', async () => {
  assert.equal(O.oneShotBackend(), 'claude')
  let r = await O.runOneShot({ prompt: PROMPT, timeoutMs: 20000, cwd: tmp, claude: { command: claudeCmd, model: 'sonnet' } }).done
  assert.equal(r.backend, 'claude'); assert.equal(r.code, 0)
  assert.equal(r.res.result, `claude says ${PROMPT.length}`)
  let e = entries().filter(x => x.who === 'claude').at(-1)
  assert.deepEqual(e.args, ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--tools', '', '--permission-mode', 'dontAsk', '--output-format', 'json', '--model', 'sonnet'])
  assert.equal(e.input, PROMPT)
  r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000, cwd: tmp, claude: { command: claudeCmd, model: 'sonnet', tools: 'read' } }).done
  e = entries().filter(x => x.who === 'claude').at(-1)
  assert.deepEqual(e.args, ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--tools', 'Read', '--allowedTools', 'Read', '--permission-mode', 'dontAsk', '--output-format', 'json', '--model', 'sonnet'])
  assert.ok(!entries().some(x => x.who === 'agy'), 'claude 后端不能起 agy')
})

await test('能不能用：claude 用各功能的命令，agy 用 agy --version；没装给人话', async () => {
  O._resetAvail()
  let v = await O.oneShotAvailable({ command: claudeCmd })
  assert.equal(v.ok, true); assert.equal(v.backend, 'claude')
  v = await O.oneShotAvailable({ backend: 'agy' })
  assert.equal(v.ok, true); assert.equal(v.backend, 'agy'); assert.equal(v.version, '1.6.3')
  O._resetAvail()
  process.env.MOREAD_TEST_AGY = path.join(fake, 'no-such-agy.exe')
  try {
    v = await O.oneShotAvailable({ backend: 'agy' })
    assert.equal(v.ok, false); assert.match(v.reason, /没找到 Gemini/)
    const r = await O.runOneShot({ backend: 'agy', prompt: 'x', timeoutMs: 5000 }).done
    assert.equal(r.res, null); assert.match(r.hint, /没找到 Gemini/)
  } finally { process.env.MOREAD_TEST_AGY = path.join(fake, 'agy.mjs'); O._resetAvail() }
})

await test('设置选了 Gemini：agy 参数、工作目录、agent 文件（无工具 / 只读文件、没有 MCP），中文按 ASCII 写入，用完删对话', async () => {
  updateSettings({ companion: { backend: 'agy', agyModel: 'fake-gemini' } })
  assert.equal(O.oneShotBackend(), 'agy')
  setMode('ok')
  const r = await O.runOneShot({ prompt: PROMPT, timeoutMs: 20000, claude: { command: claudeCmd } }).done
  assert.equal(r.backend, 'agy'); assert.equal(r.code, 0); assert.equal(r.res.is_error, false)
  assert.equal(r.res.result, `gemini says ${PROMPT.length}`)
  const e = entries().filter(x => x.who === 'agy' && x.args).at(-1)
  assert.deepEqual(e.args, ['--model', 'fake-gemini', '--agent', 'moread-oneshot', '--input-format', 'stream-json', '--output-format', 'stream-json'])
  assert.equal(e.cwd.toLowerCase(), ws.toLowerCase())
  assert.equal(e.ascii, true); assert.equal(e.text, PROMPT)
  assert.match(e.agentFile, /excludeDefaultComponents: true/); assert.match(e.agentFile, /tools: \[\]/); assert.doesNotMatch(e.agentFile, /mcpServers/)
  // 看图用的 agent：只开 read_file；功能 config 里的 agyModel 优先
  await O.runOneShot({ prompt: 'look', timeoutMs: 20000, agy: { model: 'feature-model', read: true } }).done
  const e2 = entries().filter(x => x.who === 'agy' && x.args).at(-1)
  assert.deepEqual(e2.args.slice(0, 4), ['--model', 'feature-model', '--agent', 'moread-oneshot-read'])
  assert.match(e2.agentFile, /tools:\n {2}- read_file\n---/)
  for (let i = 0; i < 50 && entries().filter(x => x.clean).length < 2; i++) await sleep(100)
  const cleaned = entries().filter(x => x.clean).map(x => x.clean)
  assert.ok(cleaned.includes(`conv-${e.pid}`) && cleaned.includes(`conv-${e2.pid}`), '两次的对话都要删掉：' + cleaned)
  assert.deepEqual(entries().find(x => x.clean).args.slice(0, 3), ['conversations', 'clean', '-y'])
})

await test('agy：报错（result ERROR）、回了 result 不退出、超时、取消', async () => {
  setMode('error')
  let r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000 }).done
  assert.equal(r.code, 1); assert.equal(r.res.is_error, true); assert.equal(r.res.result, 'quota exhausted'); assert.equal(O.agyDetail(r), 'quota exhausted')
  setMode('linger')
  const t0 = Date.now()
  r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000 }).done
  assert.equal(r.res.result, 'gemini says 1'); assert.equal(r.timedOut, false)
  assert.ok(Date.now() - t0 < 12000, '回了 result 后几秒内收回（杀掉）')
  setMode('hang')
  r = await O.runOneShot({ prompt: 'x', timeoutMs: 1500 }).done
  assert.equal(r.timedOut, true); assert.equal(r.res, null)
  let child = null
  const p = O.runOneShot({ prompt: 'x', timeoutMs: 20000, onChild: c => { child = c } })
  await sleep(600)
  assert.ok(child?.pid && alive(child.pid))
  O.killTree(child)
  r = await p.done
  assert.equal(r.res, null); assert.equal(r.timedOut, false)
  await sleep(500); assert.ok(!alive(child.pid), '取消后进程没了')
})

await test('agy：未信任 / 没登录给人话提示', async () => {
  setMode('untrusted')
  let r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000 }).done
  assert.match(r.hint, /信任/); assert.match(r.hint, new RegExp(ws.replace(/\\/g, '\\\\').replace(/[.()]/g, '\\$&')))
  assert.equal(r.timedOut, false)
  setMode('auth')
  r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000 }).done
  assert.match(r.hint, /agy login/)
})

await test('agy：偶发「model not recognized」等了很久才报时自动重试一次；马上报的（模型名写错）不重试；取消了不重试', async () => {
  // 「等了很久」的门槛测试里用 MOREAD_AGY_TRANSIENT_MS 缩短（默认 30 秒）
  setMode('transient')
  let r = await O.runOneShot({ prompt: 'x', timeoutMs: 20000 }).done
  assert.equal(r.res.is_error, true, '马上报的不重试'); assert.match(r.res.result, /not recognized/)
  assert.equal(entries().filter(x => x.who === 'agy' && x.args).at(-1).count, 0)
  process.env.FAKE_TRANSIENT_MS = '800'; process.env.MOREAD_AGY_TRANSIENT_MS = '500'
  try {
    setMode('transient')
    r = await O.runOneShot({ prompt: 'x', timeoutMs: 40000 }).done
    assert.equal(r.res.is_error, false); assert.equal(r.res.result, 'gemini says 1')
    assert.equal(entries().filter(x => x.who === 'agy' && x.args).at(-1).count, 1, '重试了一次')
    setMode('transient')
    r = await O.runOneShot({ prompt: 'x', timeoutMs: 40000, stopped: () => true }).done
    assert.equal(r.res.is_error, true, '取消了不重试')
  } finally { delete process.env.FAKE_TRANSIENT_MS; delete process.env.MOREAD_AGY_TRANSIENT_MS }
})

await test('killStale：记录太旧或没有 pid 时不动手', async () => {
  assert.deepEqual(O.killStale(null), [])
  assert.deepEqual(O.killStale({ pid: process.pid, at: new Date(Date.now() - 7200000).toISOString(), backend: 'agy' }), [])
  // 命令行对不上的不杀（pid 4 是系统进程）
  assert.deepEqual(O.killStale({ pid: 4, at: new Date().toISOString(), backend: 'agy' }), [])
})

updateSettings({ companion: { backend: 'claude' } })
await sleep(300)
fs.rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `\n${failed} 项没通过` : '\n全部通过')
process.exit(failed ? 1 : 0)
