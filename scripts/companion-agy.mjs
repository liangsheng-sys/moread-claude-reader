// Gemini 伴读（1.7）：用 Antigravity CLI（agy）代替 Claude Code 陪读。由 scripts/companion.mjs 在设置 companion.backend = 'agy' 时调用
// （和Claude一起读.bat、阅读器里的启动按钮都走那里），也可以直接 node scripts/companion-agy.mjs [--dry-run]。
//
// 和 Claude 伴读的区别：agy 没有 Monitor / hooks，所以这个脚本自己当「监听 + 钩子」——
// - 订阅 /api/events?client=channel&backend=agy（阅读器据此显示伴读在线、派主动任务），从 /api/inbox/pending 取消息；
// - 常驻一个 `agy --agent moread-companion --input-format stream-json --output-format stream-json`，**一次一轮**：
//   写进 stdin → 等这一轮的 result → 再下一条。写进 stdin 之后才 ack（标记已读，服务端同时记为「忙」），result 回来报空闲；
// - 每条消息前拼上阅读上下文（server/reading-context.js，和 Claude 的 UserPromptSubmit 钩子同一段逻辑），新会话的第一条先请它接上前情；
// - 一轮超时 / agy 意外退出：杀掉进程树，用 --conversation 续接同一个对话重开，这条消息重投一次，还不行就记失败；连续失败逐步退避；
// - 对话太长（按 agy 上报的上下文 token，超过设置 companion.compactWindow）或换书（server/companion-context.js 判定）时开新会话。
// 窗口里每件事一行人话日志（中英按 scripts/cli-lang.mjs），关窗口 / Ctrl+C 就停止伴读，不留孤儿 agy。
//
// agent 文件写在项目里 .agents/agents/moread-companion.md（server/agy-agent.js 生成，不入库）：agy 只在用户信任过的文件夹里加载项目自带的 agent，
// 第一次用要在 agy 里信任 CC伴读 文件夹（没信任时下面会一步步引导）。运行权限用临时 --settings 文件，不碰用户 ~/.gemini 里的任何文件。
//
// 测试开关：MOREAD_TEST_AGY=<假 agy 脚本>（server/agy.js）；MOREAD_AGY_WORKSPACE 换掉 agy 的工作目录（agent 文件写在那里，真 agy 验证时用受信任的目录）；
// MOREAD_AGY_TURN_MS / MOREAD_AGY_EVENT_TURN_MS（一轮最长）、MOREAD_AGY_IDLE_MS（一轮里多久没输出算卡住）、MOREAD_AGY_INIT_MS（启动等多久）、
// MOREAD_AGY_BACKOFF_MS（退避基数）、MOREAD_CTX_POLL_MS（换书轮询间隔）、MOREAD_TEST_QUIT=1（往 stdin 写 __quit__ 模拟 Ctrl+C）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { loadConfig, root } from '../server/config.js'
import { DEFAULTS } from '../server/settings.js'
import { duoGuide } from '../server/speakers.js'
import { initPersonas, writeCompanionSession, clearCompanionSession } from '../server/persona.js'
import { resolveStyle, personaSection } from '../server/companion-style.js'
import { agyCommand, spawnAgy, isUntrusted, isAuthError } from '../server/agy.js'
import { AGENT_NAME, AGENT_FILE, buildAgentMarkdown } from '../server/agy-agent.js'
import { wantWt, relaunchInWt } from './companion-term.mjs'
import { L } from './cli-lang.mjs'

const num = (v, d) => (Number(v) > 0 ? Number(v) : d)
const TURN_MS = num(process.env.MOREAD_AGY_TURN_MS, 5 * 60000)          // 回答问题这类一轮最长
const EVENT_TURN_MS = num(process.env.MOREAD_AGY_EVENT_TURN_MS, 15 * 60000)  // 主动任务（段评、学习摘要）可以更长
const IDLE_MS = num(process.env.MOREAD_AGY_IDLE_MS, 3 * 60000)          // 一轮里这么久一点输出都没有，就当卡住了
const INIT_MS = num(process.env.MOREAD_AGY_INIT_MS, 90000)
const BACKOFF_MS = num(process.env.MOREAD_AGY_BACKOFF_MS, 5000)
const POLL_MS = num(process.env.MOREAD_CTX_POLL_MS, 5000)
const LOCAL_URL_DENY = ['read_url(localhost)', 'read_url(127.0.0.1)', 'read_url(0.0.0.0)', 'read_url([::1])']
const TEST_WRITE_FAIL = process.env.MOREAD_TEST_WRITE_FAIL || ''
const MAX_TRIES = 2                 // 一条消息最多交给 agy 几次（第一次 + 重启后重投一次）
const isWin = process.platform === 'win32'
const pidAlive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const dur = ms => ms < 60000 ? L(`${Math.round(ms / 1000)} 秒`, `${Math.round(ms / 1000)}s`) : L(`${Math.round(ms / 60000)} 分钟`, `${Math.round(ms / 60000)} min`)

// ---------- 日志：每件事一行 ----------
// 「收到提问《书名》第 28 页」先写出来，等这一轮结束再在同一行补上「→ 已回复（8 秒）」；中间有别的日志就先换行。
const ts = () => new Date().toTimeString().slice(0, 8)
let openLine = false
let held = null          // 交互式 agy 占着窗口时，日志先攒着
const out = s => { if (held) held.push(s); else process.stdout.write(s) }
function log(zh, en = zh) {
  if (openLine) { out('\n'); openLine = false }
  out(`${ts()}  ${L(zh, en)}\n`)
}
function logStart(zh, en = zh) {
  if (openLine) out('\n')
  out(`${ts()}  ${L(zh, en)}`)
  openLine = true
}
function logEnd(zh, en = zh) {
  if (openLine) { out(` → ${L(zh, en)}\n`); openLine = false } else log(`  → ${zh}`, `  → ${en}`)
}

const KIND = {
  ask: ['收到提问', 'Question'], message: ['收到留言', 'Message'], reply: ['收到批注回复', 'Reply on a note'],
  list: ['书单页留言', 'Reading-list request'], dict: ['查词', 'Dictionary entry'], gloss: ['标注生词', 'Word glosses'], translate: ['翻译', 'Translation'],
}
const EVENT = {
  chapter_complete: ['写段评', 'Writing chapter notes'], chapter_entry: ['写段评', 'Writing chapter notes'], stuck: ['看你卡在哪', 'Checking where you got stuck'],
  welcome_back: ['回顾上次读到哪', 'Recapping where you left off'], session_end: ['整理阅读笔记', 'Updating the reading summary'], break: ['想提醒你休息的话', 'Suggesting a break'],
}
// 每种消息应该用哪个工具回到阅读器（没用就提醒一次）
const EXPECT = {
  ask: ['say', 'reply_annotation'], message: ['say', 'reply_annotation'], reply: ['reply_annotation', 'say'], list: ['save_reading_list'],
  dict: ['save_dict_entry'], gloss: ['save_glosses'], translate: ['save_translation'],
}

export async function runAgyCompanion({ settings, dryRun = false } = {}) {
  const config = loadConfig()
  const dataDir = path.resolve(root, process.env.MOREAD_DATA_DIR || config.dataDir)
  const port = Number(process.env.MOREAD_PORT || config.port)
  const base = `http://127.0.0.1:${port}`
  initPersonas(dataDir)
  const { ensureServer } = await import('../server/launcher.js')
  if (!settings) settings = await loadSettings(base, dataDir)

  const model = settings.companion?.agyModel || DEFAULTS.companion.agyModel
  const compactWindow = Number(settings.companion?.compactWindow ?? DEFAULTS.companion.compactWindow)
  const workspace = path.resolve(process.env.MOREAD_AGY_WORKSPACE || root)
  const agentPath = path.join(workspace, AGENT_FILE)
  const settingsFile = path.join(os.tmpdir(), `moread-agy-${process.pid}.json`)
  // 上次窗口被强行结束时留下的临时 settings：进程已经不在的就删掉
  for (const f of (() => { try { return fs.readdirSync(os.tmpdir()) } catch { return [] } })()) {
    const m = /^moread-agy-(\d+)\.json$/.exec(f)
    if (m && Number(m[1]) !== process.pid && !pidAlive(Number(m[1]))) fs.rmSync(path.join(os.tmpdir(), f), { force: true })
  }
  const style = resolveStyle({ root, settings })
  const label = [L('Gemini 伴读', 'Gemini companion') + ` · ${model}`, style.base ? L(`阅读风格：${style.base.label}`, `Style: ${style.base.label}`) : '', style.persona ? L(`伴读角色：${style.persona.card.name}`, `Persona: ${style.persona.card.name}`) : ''].filter(Boolean).join(' · ')

  if (wantWt(config) && !dryRun) {
    if (await relaunchInWt()) { console.log(L('[墨知] 已在 Windows Terminal 中打开', '[CC Reader] Opened in Windows Terminal')); process.exit(0) }
    console.error(L('[墨知] 没能用 Windows Terminal 打开，改在当前窗口运行', '[CC Reader] Could not open Windows Terminal; running here'))
  }
  process.stdout.write(`\x1b]0;${L('CC伴读 · Gemini 伴读（关掉窗口就停止）', 'CC Reader · Gemini companion (close to stop)')}\x07`)

  const api = async (p, body, ms = 5000) => {
    const r = await fetch(base + p, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }
      : { signal: AbortSignal.timeout(ms) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json()
  }
  // 双伴读（1.11）：和 Claude 同时陪读。请求都带 as=agy，关着时服务端不理它；开着时会话记在 companion-agy.json，中断的消息还给服务端排（不自己重投）
  let duo = settings.companion?.duo?.enabled === true
  const report = body => api('/api/companion/status', { backend: 'agy', ...body }).catch(() => {})

  // ---------- agent 文件 ----------
  async function fetchTools() {
    const r = await fetch(`${base}/mcp?as=agy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), signal: AbortSignal.timeout(10000),
    })
    let text = await r.text()
    if (/^(event|data):/m.test(text)) text = text.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('')
    const tools = JSON.parse(text).result?.tools
    if (!Array.isArray(tools) || !tools.length) throw new Error('tools/list 没有返回工具')
    return tools
  }
  let toolCount = 0
  async function writeAgent() {
    const tools = await fetchTools()
    toolCount = tools.length
    let langLine = ''
    try { langLine = (await api('/api/context?for=agy')).replyLangLine ?? '' } catch {}
    const personaText = style.persona ? personaSection(style.persona, { userName: settings.persona?.userName, greeting: settings.persona?.greeting !== false, host: 'agy' }) : ''
    fs.mkdirSync(path.dirname(agentPath), { recursive: true })
    fs.writeFileSync(agentPath, buildAgentMarkdown({ mcpUrl: `${base}/mcp?as=agy`, tools, style: style.base, personaText, langLine, duo: duo ? duoGuide('agy') : '' }))
    // 只放行本服务的 MCP 工具，不弹询问；只对这一次运行有效（agy --settings 不写回任何文件）
    // deny：读网页不许读本机地址（阅读器服务、别的本地服务）。agy 1.7 时实测：这几种写法都能解析（cli 日志里 Deny 列表照样载入）
    fs.writeFileSync(settingsFile, JSON.stringify({ permissions: { allow: ['mcp(moread/*)'], deny: LOCAL_URL_DENY } }))
  }
  const streamArgs = conv => ['--model', model, '--agent', AGENT_NAME, '--settings', settingsFile, '--input-format', 'stream-json', '--output-format', 'stream-json', ...(conv ? ['--conversation', conv] : [])]

  if (dryRun) {
    for (const n of style.notes) console.log(`[墨知] ${n}`)
    console.log(`[墨知] ${label}`)
    try { await writeAgent(); console.log(L(`[墨知] agent 已生成：${agentPath}（${toolCount} 个工具）`, `[CC Reader] Agent written: ${agentPath} (${toolCount} tools)`)) } catch (e) { console.log(L(`[墨知] 阅读器服务没开，没生成 agent（${e.message}）`, `[CC Reader] Reader not running; agent not written (${e.message})`)) }
    const { cmd, pre } = agyCommand()
    console.log([cmd, ...pre, ...streamArgs(null)].join(' '))
    console.log(L(`[墨知] 工作目录：${workspace}`, `[CC Reader] Working folder: ${workspace}`))
    console.log(L(`[墨知] ${compactWindow > 0 ? `对话超过约 ${compactWindow / 10000} 万 token 时开新会话` : '对话长度：不限'}；换书时：${{ none: '不处理', compact: '开新会话', new: '开新会话' }[settings.companion?.onBookSwitch ?? 'none'] ?? '不处理'}`,
      `[CC Reader] ${compactWindow > 0 ? `New conversation after ~${compactWindow / 1000}k tokens` : 'No conversation length limit'}; on book switch: ${settings.companion?.onBookSwitch ?? 'none'}`))
    fs.rmSync(settingsFile, { force: true })
    process.exit(0)
  }

  // ---------- 状态 ----------
  let stopping = false
  let interactive = false   // 交互式 agy（信任 / 登录）占着窗口
  let interactiveChild = null
  let proc = null           // { child, alive, initDone, conv, tail, lastOutput }
  let turn = null           // 正在进行的一轮
  let failures = 0          // 连续失败次数（成功一轮清零）
  let session = null        // { id, conv, fresh, reason, ctxTokens, startedAt }
  let rotateReason = null   // 下一条消息前要开新会话的原因
  let switching = false
  let refreshAgent = false  // 双伴读开关变了：下一条消息前重起 agy，让它重读 agent 文件（接着原来的对话）
  let curModel = null
  const handled = new Set()   // 已经交给 agy（ack 过）的消息 id，这次运行里不再从收件箱取
  const unacked = new Set()   // 写进去了但 ack 没成功（服务一时连不上），稍后再 ack
  const retryQueue = []       // 交出去后中断了、要重投的消息
  const tries = new Map()

  const sessionWho = () => duo ? 'agy' : undefined
  function saveSession() {
    writeCompanionSession({
      sessionId: session.id, backend: 'agy', conversationId: session.conv, model: curModel ?? model,
      personaId: style.persona?.id ?? null, personaName: style.persona?.card.name ?? null, style: style.base?.id ?? null,
      startedAt: session.startedAt,
    }, sessionWho())
  }
  function newSession(reason) {
    if (session) clearCompanionSession(session.id, sessionWho())
    session = { id: randomUUID(), conv: null, fresh: true, reason, ctxTokens: 0, startedAt: new Date().toISOString(), convFails: 0 }
    saveSession()
  }

  // ---------- agy 进程 ----------
  const lastLine = s => String(s ?? '').trim().split(/\r?\n/).filter(Boolean).pop()?.replace(/^Error:\s*/i, '').slice(0, 200) ?? ''
  const classify = s => isUntrusted(s) ? 'untrusted' : isAuthError(s) ? 'auth' : 'other'

  function killSync(p) {
    if (!p || !p.alive) return
    p.killed = true
    if (isWin) { try { execFileSync('taskkill', ['/PID', String(p.child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }) } catch { /* 已经退了 */ } }
    else { try { p.child.kill('SIGKILL') } catch {} }
  }
  /** 先关 stdin 请它自己退出（实测 agy 读到 EOF 会正常退出），3 秒没退再杀进程树。 */
  async function stopProc(p) {
    if (!p) return
    if (proc === p) proc = null
    p.killed = true   // 是我们要它停的：退出时不报「意外退出」
    if (!p.alive) return
    const closed = new Promise(r => p.child.once('close', r))
    try { p.child.stdin.end() } catch {}
    await Promise.race([closed, sleep(3000)])
    if (p.alive) { killSync(p); await Promise.race([closed, sleep(5000)]) }
  }

  /** 起一个 agy 进程，绑定启动时的会话 s：它的 init / result / 用量只写回 s，换书后旧进程改不了新会话。 */
  function startProc(s) {
    const conv = s.conv
    const child = spawnAgy(streamArgs(conv), { cwd: workspace, stdio: ['pipe', 'pipe', 'pipe'] })
    const p = { child, alive: true, initDone: false, conv, session: s, tail: '', lastOutput: Date.now(), killed: false }
    proc = p
    const addTail = s => { p.tail = (p.tail + s).slice(-4000) }
    return new Promise(resolve => {
      let settled = false
      const settle = v => { if (settled) return; settled = true; clearTimeout(timer); resolve(v) }
      const timer = setTimeout(() => { settle({ ok: false, kind: 'other', detail: L(`启动 ${dur(INIT_MS)}还没响应`, `no response ${dur(INIT_MS)} after start`) }); killSync(p) }, INIT_MS)
      child.stdin.on('error', () => {})   // 进程退了还在写：交给 close 处理
      child.on('error', e => {
        p.alive = false
        if (proc === p) proc = null
        settle({ ok: false, kind: e.code === 'ENOENT' ? 'missing' : 'other', detail: e.message })
      })
      let buf = ''
      child.stdout.on('data', d => {
        p.lastOutput = Date.now()
        buf += d
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (!line) continue
          let e
          try { e = JSON.parse(line) } catch { addTail(line + '\n'); continue }
          if (e.event === 'init') {
            p.initDone = true
            p.conv = e.conversation_id || p.conv
            onInit(p, e)
            settle({ ok: true })
          } else if (e.event === 'result') {
            if (!p.initDone) settle({ ok: false, kind: classify(e.result?.error), detail: lastLine(e.result?.error) })
            else onResult(p, e.result ?? {})
          } else if (e.event === 'step_update') onStep(p, e.step_update ?? {})
        }
      })
      child.stderr.on('data', d => { p.lastOutput = Date.now(); addTail(String(d)) })
      child.on('close', code => {
        p.alive = false
        if (proc === p) proc = null
        if (!p.initDone) return settle({ ok: false, stopped: p.killed, kind: classify(p.tail), detail: lastLine(p.tail) || `exit ${code}` })
        onExit(p, code)
      })
    })
  }

  // 只写回进程启动时绑定的会话，而且它还得是当前会话（换书 / 换会话之后，旧进程的事件一律不记）
  const ownSession = p => p.session === session && !p.killed

  function onInit(p, e) {
    if (!ownSession(p)) return
    if (session.conv !== p.conv) { session.conv = p.conv; saveSession() }
    const m = e.init?.model
    if (m && m !== curModel) { curModel = m; saveSession() }
    report({ model: curModel ?? model })
  }

  function onStep(p, s) {
    if (!turn || turn.p !== p) return
    if (s.step_type === 'tool' && s.state === 'ACTIVE') {
      const name = s.tool_info?.parameters?.ToolName ?? s.tool_name ?? s.tool_info?.name
      if (name) turn.tools.push(name)
      // 调了阅读器（moread MCP）的工具：agy 偶尔启动时没挂上 MCP，那样整轮一次都不会有
      if (s.tool_name === 'call_mcp_tool' || s.tool_info?.name === 'call_mcp_tool' || s.tool_info?.parameters?.ServerName === 'moread') turn.mcp++
    }
    // 上下文有多长：最近一次模型调用读进去的（input + cache_read）加它写出来的
    const u = s.usage
    if (s.step_type === 'agent_response' && s.state === 'DONE' && u) {
      const n = (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0) + (u.output_tokens ?? 0)
      if (n > 0 && p.session === session) session.ctxTokens = n
    }
  }

  function onResult(p, r) {
    if (r.conversation_id && r.conversation_id !== session.conv && p === proc && ownSession(p)) { session.conv = r.conversation_id; saveSession() }
    if (!turn || turn.p !== p) return
    finishTurn(r.status === 'SUCCESS' ? { ok: true, result: r } : { ok: false, why: 'error', detail: lastLine(r.error) || r.status || 'error' })
  }

  function onExit(p, code) {
    const inTurn = turn?.p === p
    // 不是我们让它停的：先断开监听（阅读器显示离线，主循环随即重启 agy，好了再连上），再收掉这一轮。
    // 一轮中途退出、又查到已经回复过（不重投）时，也要靠这里触发重启，不然阅读器会一直显示在线。
    if (!stopping && !p.killed) {
      if (!inTurn) {
        failures++
        log(`Gemini 进程退出了（${lastLine(p.tail) || `exit ${code}`}），正在重启`, `Gemini exited (${lastLine(p.tail) || `exit ${code}`}); restarting`)
      }
      goOffline()
    }
    if (inTurn) finishTurn({ ok: false, why: p.killed ? 'killed' : 'crash', detail: lastLine(p.tail) || `exit ${code}` })
  }

  function finishTurn(outcome) {
    const t = turn
    if (!t) return
    turn = null
    clearTimeout(t.timer)
    clearInterval(t.watch)
    t.resolve({ ...outcome, tools: t.tools, mcp: t.mcp, secs: Math.round((Date.now() - t.started) / 1000) })
  }

  // 全部转成 ASCII 再写（\uXXXX）：Windows 管道上不会因为代码页把中文弄乱
  const asciiJson = o => JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

  /** 交给 agy 一轮。返回 { written: Promise<boolean>, done: Promise<结果> }。 */
  function runTurn(text, { limitMs }) {
    const p = proc
    // agy 可能刚好在 ensureProc() 之后退出了：不写，按「没交出去」走统一重试
    if (!p?.alive || !p.initDone) return { written: Promise.resolve(false), done: Promise.resolve({ ok: false, why: 'write', detail: L('Gemini 刚退出', 'Gemini just exited'), tools: [], mcp: 0, secs: 0 }) }
    // 仅测试用（MOREAD_TEST_WRITE_FAIL=暗号）：重投轮里带暗号的消息当作写不进去
    if (TEST_WRITE_FAIL && text.includes(TEST_WRITE_FAIL) && text.includes('中断了')) return { written: Promise.resolve(false), done: Promise.resolve({ ok: false, why: 'write', detail: 'test write failure', tools: [], mcp: 0, secs: 0 }) }
    let resolve
    const done = new Promise(r => { resolve = r })
    turn = { p, tools: [], mcp: 0, started: Date.now(), resolve }
    p.lastOutput = Date.now()
    turn.timer = setTimeout(() => { finishTurn({ ok: false, why: 'timeout', detail: L(`超过 ${dur(limitMs)}没完成`, `not done after ${dur(limitMs)}`) }) }, limitMs)
    turn.watch = setInterval(() => {
      if (Date.now() - p.lastOutput > IDLE_MS) finishTurn({ ok: false, why: 'timeout', detail: L(`${dur(IDLE_MS)}没有任何输出`, `no output for ${dur(IDLE_MS)}`) })
    }, Math.min(10000, IDLE_MS / 3))
    const written = new Promise(res => {
      try {
        p.child.stdin.write(asciiJson({ event: 'user', message: { content: text } }) + '\n', err => {
          if (err) { finishTurn({ ok: false, why: 'write', detail: err.message }); res(false) } else res(true)
        })
      } catch (e) { finishTurn({ ok: false, why: 'write', detail: e.message }); res(false) }
    })
    return { written, done }
  }

  // ---------- 起不来的几种情况：要用户动手 ----------
  function waitEnter() {
    return new Promise(resolve => {
      if (!process.stdin.readable) return resolve(false)
      const rl = readline.createInterface({ input: process.stdin })
      rl.once('line', () => { resolve(true); rl.close() })   // 先 resolve：close() 会同步触发下面的 close
      rl.once('close', () => resolve(false))
    }).finally(() => { if (process.env.MOREAD_TEST_QUIT) process.stdin.resume() })   // rl.close() 会暂停 stdin，测试还要靠它收 __quit__
  }
  /** 在 workspace 里以交互方式运行 agy（窗口交给它），它退出后回来。 */
  function runInteractive(args) {
    return new Promise(resolve => {
      interactive = true
      held = []
      let c
      try { c = spawnAgy(args, { cwd: workspace, stdio: 'inherit', windowsHide: false }) } catch { return done() }
      interactiveChild = c
      c.on('error', done)
      c.on('exit', done)
      function done() {
        if (!interactive) return
        interactive = false
        interactiveChild = null
        process.stdout.write('\x1b[?1049l\x1b[?25h\x1b[0m\n')   // agy 的界面可能把窗口留在备用屏幕 / 隐藏光标
        const h = held; held = null
        for (const s of h) process.stdout.write(s)
        resolve()
      }
    })
  }
  async function askUser(zh, en, args, after) {
    log(zh, en)
    if (!await waitEnter()) { log('这个窗口没法输入：一分钟后再试一次。', 'This window cannot take input; retrying in a minute.'); await sleep(60000); return }
    log(...after)
    await runInteractive(args)
    log('agy 已退出，重新开始伴读…', 'agy exited; starting the companion again…')
    failures = 0
  }
  const trustFlow = () => askUser(
    `Gemini 还没信任 CC伴读 文件夹，第一次要你确认一下：按回车，我会在这个文件夹里打开 agy，看到信任提示时选信任，然后退出 agy（Ctrl+D 两次），再重新开始伴读。\n          （文件夹：${workspace}）`,
    `Gemini does not trust the CC Reader folder yet, so you need to confirm once: press Enter and I will open agy in this folder. When it asks, choose to trust the folder, then quit agy (Ctrl+D twice) and the companion starts again.\n          (Folder: ${workspace})`,
    [], ['正在打开 agy：看到信任提示时选信任，然后按两次 Ctrl+D 退出。', 'Opening agy: choose to trust the folder, then press Ctrl+D twice to quit.'])
  const loginFlow = () => askUser(
    'Gemini 还没登录（或登录过期了）：按回车，我会运行 agy login，照提示在浏览器里登录 Google 账号，登录完会自动继续。',
    'Gemini is not signed in (or the sign-in expired): press Enter and I will run agy login. Sign in with your Google account in the browser; the companion continues afterwards.',
    ['login'], ['正在运行 agy login…', 'Running agy login…'])

  async function backoff() {
    const steps = [1, 3, 6, 12, 24, 60]
    const ms = BACKOFF_MS * steps[Math.min(failures, steps.length) - 1]
    log(`等 ${dur(ms)}再试（已连续失败 ${failures} 次）`, `Retrying in ${dur(ms)} (${failures} failures in a row)`)
    const until = Date.now() + ms
    while (!stopping && Date.now() < until) await sleep(Math.min(500, until - Date.now()))
  }

  /** 确保有一个可用的 agy 进程（需要时先开新会话）。返回 false = 正在退出。同一时间只跑一个（投递循环和监听循环都会调）。 */
  let ensuring = null
  function ensureProc() {
    ensuring ??= ensureProcOnce().finally(() => { ensuring = null })
    return ensuring
  }
  async function ensureProcOnce() {
    for (;;) {
      if (stopping) return false
      if (rotateReason) {
        if (proc) await stopProc(proc)
        newSession(rotateReason)
        rotateReason = null
      }
      if (refreshAgent) { refreshAgent = false; if (proc) await stopProc(proc) }
      if (proc?.alive && proc.initDone) return true
      if (failures > 0) { goOffline(); await backoff() }   // 重启不顺：先让阅读器显示离线
      if (stopping) return false
      // 换书进行中：等它换好新会话再起，免得用旧会话的对话 id 启动
      while (switching && !stopping) await sleep(100)
      if (stopping) return false
      try { await writeAgent() } catch (e) {
        failures++
        log(`准备 agent 时连不上阅读器服务（${e.message}）`, `Could not reach the reader while preparing the agent (${e.message})`)
        continue
      }
      const s = session
      const resumed = !!s.conv
      const r = await startProc(s)
      // 启动途中换了书 / 换了会话：这个进程是旧会话的，停掉按新会话重起，不算失败
      if (s !== session || r.stopped) {
        if (r.ok && proc) await stopProc(proc)
        continue
      }
      if (r.ok) {
        s.convFails = 0
        log(resumed ? `Gemini 已重新启动，接着原来的对话（${model}）` : `Gemini 已就绪（${curModel ?? model}，${toolCount} 个工具）`,
          resumed ? `Gemini restarted, continuing the conversation (${model})` : `Gemini is ready (${curModel ?? model}, ${toolCount} tools)`)
        return true
      }
      if (r.kind === 'missing') {
        log('没找到 agy（Antigravity CLI）。请先安装它，装好后在终端运行 agy login 登录，再重新开始伴读；或者在阅读器设置里把伴读换回 Claude。',
          'agy (Antigravity CLI) was not found. Install it, run agy login in a terminal, then start the companion again — or switch the companion back to Claude in the reader settings.')
        cleanup()
        // Windows 下强退可能打断 spawn 失败后的管道清理，等事件循环自然结束。
        process.exitCode = 1
        return false
      }
      if (r.kind === 'untrusted') { await trustFlow(); continue }
      if (r.kind === 'auth') { await loginFlow(); continue }
      failures++
      log(`Gemini 没能启动：${r.detail}`, `Gemini failed to start: ${r.detail}`)
      // 续接原来的对话连着失败两次：可能是那个对话已经没了，开新对话（会先接上前情）
      if (resumed && ++s.convFails >= 2) {
        log('接不上原来的对话，下次开一个新对话（会先接上前情）。', 'Could not resume the conversation; starting a new one next (it will catch up first).')
        newSession('resume')
      }
    }
  }

  // ---------- 拼消息 ----------
  const books = new Map()
  async function bookInfo(id) {
    if (!id) return null
    if (!books.has(id)) {
      try { for (const b of (await api('/api/books')).books) books.set(b.id, b) } catch {}
    }
    return books.get(id) ?? null
  }
  async function describe(it) {
    const m = it.meta
    const b = await bookInfo(m.book_id)
    const unit = b?.format === 'pdf' ? L('页', 'p.') : L('节', '§')
    const where = b ? L(`《${b.title}》${m.section ? `第 ${m.section} ${unit}` : ''}`, `“${b.title}”${m.section ? ` ${unit} ${m.section}` : ''}`) : ''
    const what = m.kind === 'event' ? (EVENT[m.event] ?? [m.event, m.event]) : (KIND[m.kind] ?? [m.kind, m.kind])
    return L(`${what[0]}${where}…`, `${what[1]} ${where}…`)
  }
  const REASON = {
    start: '（伴读刚开始）', book: '（用户换了一本书）', long: '（之前的对话太长，已换成新对话）', resume: '（原来的对话接不上了）',
  }
  async function compose(body, { retry = false } = {}) {
    const head = []
    if (retry) head.push('[墨知] 上一次处理到一半中断了：先检查你是否已经回复 / 写过（get_recent_context、list_annotations 看看这条消息之后有没有你写的），做过的不要重复，没做完的接着做完。')
    if (session.fresh) {
      head.push(`[墨知] 这是一个新的伴读会话${REASON[session.reason] ?? ''}。先调用 get_recent_context（不传 book_id，就是用户在读的这本）接上前情：这本书的学习摘要、最近的批注和最近几条伴读对话。心里有数就好，不要向用户复述，然后处理下面的消息。`)
      try {
        const list = (await api('/api/memories/core')).memories ?? []
        if (list.length) head.push(`[墨知伴读] 核心记忆：${list.map(m => m.content.replace(/\s+/g, ' ')).join(' ｜ ')}`)
      } catch {}
    }
    try { head.push(...(await api('/api/context?for=agy')).lines) } catch {}
    return [...head, ...(head.length ? [''] : []), body].join('\n')
  }
  const attrsOf = m => Object.entries(m).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${v}`).join(' ')

  function summarize(o, kind) {
    const n = name => o.tools.filter(t => t === name).length
    const parts = []
    if (n('say')) parts.push(L('已回复', 'replied'))
    if (n('reply_annotation')) parts.push(L('回在了批注下', 'replied on the note'))
    if (n('add_annotation')) parts.push(L(`留了 ${n('add_annotation')} 条批注`, `left ${n('add_annotation')} note(s)`))
    if (n('write_note')) parts.push(L('写了笔记', 'wrote a note'))
    if (n('save_book_summary')) parts.push(L('更新了学习摘要', 'updated the summary'))
    if (n('save_memory') + n('update_memory')) parts.push(L('记了一笔', 'saved a memory'))
    if (n('save_reading_list')) parts.push(L('改了书单', 'updated the list'))
    if (n('save_dict_entry') + n('save_glosses') + n('save_translation')) parts.push(L('写好了', 'done'))
    if (n('save_character') + n('save_foreshadow') + n('save_plot_summary')) parts.push(L('整理了人物 / 伏笔', 'updated characters / clues'))
    if (!parts.length) parts.push(kind === 'event' ? L('完成（这次没写什么）', 'done (nothing to add)') : L('完成', 'done'))
    return `${parts.join(L('、', ', '))}${L(`（${o.secs} 秒）`, ` (${o.secs}s)`)}`
  }
  const WHY = { nomcp: ['Gemini 这次没连上阅读器的工具（多半是 Google 那边一时响应慢）', 'Gemini did not get the reader tools this time (usually Google responding slowly)'], timeout: ['超时', 'timed out'], crash: ['Gemini 意外退出', 'Gemini exited unexpectedly'], killed: ['被中止', 'stopped'], error: ['出错', 'error'], write: ['没交出去', 'could not be sent'] }

  /** 一轮结束后：对话太长就安排下一条前开新会话。 */
  function checkLength() {
    if (compactWindow > 0 && session.ctxTokens > compactWindow && !rotateReason) {
      rotateReason = 'long'
      log(`对话已经很长（约 ${Math.round(session.ctxTokens / 1000)}k token），下一条消息开新会话（会先接上前情）`, `The conversation is long (~${Math.round(session.ctxTokens / 1000)}k tokens); the next message starts a new one (it will catch up first)`)
    }
  }

  /**
   * 一轮在 result 之前中断了：这一轮开始后伴读是不是已经为这条消息写过东西。
   * true = 已经做完了，不重投；false = 查过，没写；null = 判断不了（照旧带「上次中断」前缀重投，宁可重复不丢）。
   */
  async function alreadyHandled(it, since) {
    const m = it.meta, book = m.book_id
    const fresh = at => Date.parse(at) >= since
    try {
      // 只认本窗口的回复。旧服务没有游标时才按时间判断。
      const mine = x => !x.participant && (x.by ?? 'agy') === 'agy'
      if ((m.kind === 'ask' || m.kind === 'message') && book) {
        const list = await api(`/api/books/${book}/messages`)
        const cursor = it.messageCursor ? list.findIndex(x => x.id === it.messageCursor) : -1
        const useCursor = cursor >= 0 || it.messageCursor === null
        return list.some((x, i) => x.role === 'claude' && mine(x) && (useCursor ? i > cursor : fresh(x.at)))
      }
      // 只认目标批注下的新回复，回到侧栏的 say 不算。
      if (m.kind === 'reply' && book && m.annotation_id) {
        const a = (await api(`/api/books/${book}/annotations`)).find(x => x.id === m.annotation_id)
        return a?.replies?.some((r, i) => r.author === 'claude' && mine(r) &&
          (it.replyCount == null ? fresh(r.at) : i >= it.replyCount)) ? true : null
      }
      // 主动任务（段评常要写好几条）：写了一条也看不出做没做完，一律当判断不了，带「上次中断」前缀重投，
      // 让它先 list_annotations 看自己写过什么再补（带 task_id 的批注有每日额度，重复也有上限）
    } catch { /* 服务一时连不上：当判断不了 */ }
    return null
  }

  const pendingItems = () => api('/api/inbox/pending?for=agy&as=agy')
  /** 双伴读：这条中断了、确认没写回，还给服务端。返回会不会再排给我们一次 */
  const release = async id => { try { return (await api('/api/inbox/release', { id, as: 'agy' })).again } catch { return false } }
  async function ack(id) {
    try { await api('/api/inbox/ack', { ids: [id], as: 'agy' }); unacked.delete(id) } catch { unacked.add(id) }
  }

  /** 交一条收件箱消息给 agy，等这一轮结束。 */
  async function deliver(it) {
    const attempt = tries.get(it.id) ?? 0
    if (!await ensureProc()) return
    if (duo) {   // 起 agy 可能花了一阵子：这中间可能已经轮到 Claude 了，再核对一次还是不是这一条
      const now = (await pendingItems())[0]
      if (now?.id !== it.id) return
      it = now
    }
    const text = await compose(`[墨知 ${attrsOf(it.meta)}]\n${it.content}`, { retry: attempt > 0 })
    logStart(await describe(it))
    const limitMs = it.meta.kind === 'event' ? EVENT_TURN_MS : TURN_MS
    const startedAt = Date.now()
    const t = runTurn(text, { limitMs })
    const written = await t.written
    if (!written) {
      // 没写进去：和其它中断一样计入尝试次数（不然反复写不进去会无限重试），到上限就放弃、记失败
      failures++
      if (proc) await stopProc(proc)
      const wd = (await t.done).detail
      if (attempt + 1 < MAX_TRIES) {
        tries.set(it.id, attempt + 1)
        // 还没 ack 过的留在收件箱里，下次照常取；ack 过的（重投轮）放回重投队列
        if (handled.has(it.id)) retryQueue.unshift(it)
        logEnd('没交给 Gemini，稍后再试', 'not handed to Gemini; will retry')
      } else {
        tries.delete(it.id)
        if (!handled.has(it.id)) { handled.add(it.id); await ack(it.id) }
        logEnd(`没交给 Gemini（${wd}），这条没处理成，请在阅读器里重发一次`, `not handed to Gemini (${wd}); this one failed — please send it again in the reader`)
        await report({ failed: { kind: it.meta.kind, bookId: it.meta.book_id || null, reason: `write: ${wd}` } })
        await report({ idle: true })
      }
      return
    }
    if (!handled.has(it.id)) { handled.add(it.id); await ack(it.id) }
    if (session.fresh) session.fresh = false
    let o = await t.done
    const userKind = ['ask', 'message', 'reply'].includes(it.meta.kind)
    const expect = duo && userKind ? [...EXPECT[it.meta.kind], 'pass_turn'] : EXPECT[it.meta.kind]
    // 一轮下来一次阅读器工具都没调：多半是这个 agy 进程启动时没挂上 moread MCP（之后每轮都会这样），
    // 提醒也没用。按中断处理：杀掉、--conversation 续接起新进程（MCP 重新挂），这条带「上次中断」重投
    // 只看用户在等回复的消息（EXPECT 里的 kind）：主动任务（event，比如额度用完的段评）和开场白可以合法地什么都不调
    if (o.ok && expect && !o.mcp) o = { ...o, ok: false, why: 'nomcp', detail: L('这一轮没调用任何阅读器工具', 'no reader tool was called this turn') }
    // 答完（SUCCESS）就退出、又没写回：没法提醒，按中断重投（计入上限；先查一下是不是其实回过了）
    const noReply = () => o.ok && expect && !o.tools.some(x => expect.includes(x))
    const gone = () => ({ ...o, ok: false, why: 'crash', detail: L('答完就退出了，没回到阅读器', 'exited right after answering without replying in the reader') })
    if (noReply() && !proc?.alive) o = gone()
    if (noReply()) {
      // 用户在等回复，它调过阅读器的工具（工具是挂上了的），却没用写回的工具回到阅读器：提醒一次
      logEnd(`没回到阅读器，提醒它一次…（${o.secs} 秒）`, `did not reply in the reader; reminding it… (${o.secs}s)`)
      logStart('  补发', '  Follow-up')
      const nudge = runTurn(`[墨知] 驱动提示：这条消息（kind=${it.meta.kind}${it.meta.book_id ? ` book_id=${it.meta.book_id}` : ''}）你还没有用 ${expect.join(' / ')} 回到阅读器，用户看不到你的普通文字。请现在用工具完成；如果确实不需要回复，用一句话说明原因。`, { limitMs: TURN_MS })
      if (await nudge.written) {
        const o2 = await nudge.done
        o = o2.ok ? { ...o2, tools: [...o.tools, ...o2.tools] } : o2
      } else o = gone()
      // 提醒后还是没写回：不能算完成，用户在阅读器里什么也看不到
      if (o.ok && !o.tools.some(x => expect.includes(x))) {
        tries.delete(it.id)
        const said = lastLine(o.result?.response).slice(0, 80)
        logEnd(`提醒后还是没回到阅读器${said ? `（它说：${said}）` : ''}，这条没处理成，请在阅读器里重发一次（${o.secs} 秒）`,
          `still did not reply in the reader after the reminder${said ? ` (it said: ${said})` : ''}; this one failed — please send it again in the reader (${o.secs}s)`)
        await report({ failed: { kind: it.meta.kind, bookId: it.meta.book_id || null, reason: `noreply: ${said || 'no reader reply after reminder'}` } })
        await report({ idle: true })
        return
      }
    }
    if (o.ok) {
      failures = 0
      tries.delete(it.id)
      logEnd(summarize(o, it.meta.kind))
      await report({ idle: true })
      checkLength()
      return
    }
    // 超时 / 退出 / 出错：杀掉，下一次用 --conversation 续接
    failures++
    // 卡住的这一轮直接杀掉（不等它自己收尾：收完尾再重投会重复回复）
    if (proc) { const p = proc; proc = null; killSync(p) }
    goOffline()   // agy 已经不在了：先显示离线，主循环重启好再连上
    const why = WHY[o.why] ?? WHY.error
    // 中断前可能已经回复过了（say 成功后才崩）：查一下，做过了就不重投，免得说两遍
    const done = o.why !== 'write' && o.why !== 'nomcp' && await alreadyHandled(it, startedAt)
    if (done) {
      tries.delete(it.id)
      logEnd(`${why[0]}（${o.detail}），不过中断前已经回到阅读器了，不再重投`, `${why[1]} (${o.detail}), but it had already replied in the reader; not resending`)
    } else if (duo ? await release(it.id) : attempt + 1 < MAX_TRIES) {
      if (!duo) { tries.set(it.id, attempt + 1); retryQueue.unshift(it) }
      if (o.why === 'nomcp') logEnd(`${why[0]}，重启后再试（${o.secs} 秒）`, `${why[1]}; restarting and trying again (${o.secs}s)`)
      else logEnd(`${why[0]}（${o.detail}），重启 Gemini 后再试一次`, `${why[1]} (${o.detail}); restarting Gemini and trying once more`)
    } else {
      tries.delete(it.id)
      if (o.why === 'nomcp') logEnd(`重启后 Gemini 还是没连上阅读器的工具，这条没处理成，请稍后在阅读器里重发一次（之后的消息会等一会儿再试；一直这样的话，在终端运行 agy 看看能否正常使用）`,
        `Even after a restart Gemini did not get the reader tools; this one failed — please send it again later in the reader (the next messages will wait a bit; if this keeps happening, run agy in a terminal to check it works)`)
      else logEnd(`${why[0]}（${o.detail}），这条没处理成，请在阅读器里重发一次`, `${why[1]} (${o.detail}); this one failed — please send it again in the reader`)
      await report({ failed: { kind: it.meta.kind, bookId: it.meta.book_id || null, reason: `${o.why}: ${o.detail}` } })
    }
    await report({ idle: true })
  }

  /** 伴读开场白（选了角色、开了「开场白」时）：不是收件箱消息，单独一轮。 */
  async function greet() {
    if (!style.persona || settings.persona?.greeting === false || !style.persona.card.firstMes) return
    if (!await ensureProc()) return
    logStart('发开场白…', 'Sending the greeting…')
    const t = runTurn(await compose('[墨知] 伴读开始。按「开场白」一节，用 say 发一次开场白（没有在读的书就省掉）。'), { limitMs: TURN_MS })
    if (!await t.written) return logEnd('没交出去', 'not sent')
    session.fresh = false
    const o = await t.done
    logEnd(o.ok ? summarize(o) : `${(WHY[o.why] ?? WHY.error)[0]}（${o.detail}）`, o.ok ? summarize(o) : `${(WHY[o.why] ?? WHY.error)[1]} (${o.detail})`)
    if (o.ok) failures = 0
    else { if (proc) await stopProc(proc); goOffline() }
    await report({ idle: true })
  }

  // 断开监听（阅读器显示离线），主循环等 agy 重新起来再连
  let sse = null
  function goOffline() { if (sse && !sse.signal.aborted) sse.abort() }

  // ---------- 投递循环：一次一条 ----------
  let pumping = false, again = false
  async function kick() {
    if (pumping) { again = true; return }
    pumping = true
    try {
      do {
        again = false
        while (!stopping && !switching) {
          for (const id of [...unacked]) await ack(id)
          let it = retryQueue.shift()
          if (!it) {
            let items
            try { items = await pendingItems() } catch { break }
            it = items.find(i => !handled.has(i.id))
          }
          if (!it) break
          try { await deliver(it) } catch (e) {
            // 一条消息出了意外不能拖垮驱动：记下来，退避后再来（turn 没结束就收掉）
            if (turn) finishTurn({ ok: false, why: 'error', detail: e.message })
            failures++
            log(`处理消息时出错：${e.message}，稍后再试`, `Error while handling a message: ${e.message}; will retry`)
            if (duo) await release(it.id)
            else if ((tries.get(it.id) ?? 0) > 0 || handled.has(it.id)) {
              const n = (tries.get(it.id) ?? 0) + 1
              if (n < MAX_TRIES) { tries.set(it.id, n); retryQueue.unshift(it) } else tries.delete(it.id)
            }
            setTimeout(kick, BACKOFF_MS)
            break
          }
        }
      } while (again && !stopping && !switching)
    } finally { pumping = false }
  }

  // ---------- 换书：开新会话（agy 没有无头压缩，「压缩」也按开新会话处理） ----------
  async function switchBook() {
    if (pumping || switching) return
    switching = true
    let begun = false
    try {
      const b = await api('/api/companion/context/begin', { sessionId: session.id, as: 'agy' })
      if (!b.ok) return
      begun = true
      log(`换书了（${b.toTitle ? `《${b.toTitle}》` : '另一本书'}），为这本书开一个新的伴读会话（会先接上这本书的前情）`, `Switched books (${b.toTitle ? `“${b.toTitle}”` : 'another book'}); starting a new conversation for it (it will catch up first)`)
      if (proc) await stopProc(proc)
      rotateReason = null
      newSession('book')
      await api('/api/companion/context/end', { sessionId: session.id, book: b.to, connected: true, as: 'agy' })
      begun = false
    } catch (e) {
      log(`换书时出错：${e.message}，照旧接着聊`, `Error while switching books: ${e.message}; carrying on`)
    } finally {
      if (begun) await api('/api/companion/context/end', { ok: false, as: 'agy' }).catch(() => {})
      switching = false
      kick()
    }
  }
  async function pollContext() {
    for (;;) {
      await sleep(POLL_MS)
      if (stopping) return
      if (!session) continue
      try {
        const s = await api(`/api/companion/context?session=${session.id}&as=agy`)
        if (s.quit) return quit()   // 在手机上关掉了伴读
        if (pumping || switching || interactive) continue
        if (!!s.duo !== duo) {   // 用户开 / 关了双伴读
          clearCompanionSession(session.id, sessionWho())
          duo = !!s.duo
          saveSession()
          refreshAgent = true
        }
        if (s.pending && s.ready && !s.restarting) await switchBook()
      } catch { /* 服务没开 / 重启中：下一轮再看 */ }
    }
  }

  // ---------- 退出 ----------
  let cleaned = false
  function cleanup() {
    if (cleaned) return
    cleaned = true
    stopping = true
    if (proc) killSync(proc)
    if (interactiveChild) killSync({ alive: true, child: interactiveChild })
    if (session) clearCompanionSession(session.id, sessionWho())
    fs.rmSync(settingsFile, { force: true })
  }
  const quit = () => {
    log('正在停止伴读…', 'Stopping the companion…')
    cleanup()
    process.exit(0)
  }
  // 只有 Ctrl+C（SIGINT）在信任 / 登录流程里交给交互式 agy；关窗口（SIGHUP，之后只有几秒）、SIGTERM、SIGBREAK 一律清理退出
  process.on('SIGINT', () => { if (!interactive) quit() })
  for (const sig of ['SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, quit)
  process.on('exit', cleanup)
  // 仅测试用（MOREAD_TEST_QUIT=1）：Windows 上没法给子进程发 Ctrl+C，测试往 stdin 写 __quit__ 模拟
  if (process.env.MOREAD_TEST_QUIT) process.stdin.on('data', d => { if (String(d).includes('__quit__')) quit() })

  // ---------- 开始 ----------
  for (const n of style.notes) log(n)
  log(label)
  log(compactWindow > 0 ? `对话超过约 ${compactWindow / 10000} 万 token 时开新会话；关掉这个窗口就停止伴读。` : '关掉这个窗口就停止伴读。',
    compactWindow > 0 ? `A new conversation starts after ~${compactWindow / 1000}k tokens. Close this window to stop.` : 'Close this window to stop.')
  if (!await ensureServer()) { log('阅读器服务没能启动，请先打开阅读器再试。', 'The reader service did not start; open the reader and try again.'); cleanup(); process.exitCode = 1; return }
  newSession('start')
  if (!await ensureProc()) return
  pollContext()

  let announced = false
  let greeted = false
  for (;;) {
    if (stopping) return
    // agy 没起来就不连：阅读器显示离线，消息留在收件箱里
    if (!await ensureProc()) return
    const ctl = new AbortController()
    sse = ctl
    try {
      await ensureServer()
      const res = await fetch(`${base}/api/events?client=channel&backend=agy`, { signal: ctl.signal })
      log(announced ? '重新连上了阅读器' : '已连接阅读器，开始伴读。在阅读器里问就好。', announced ? 'Reconnected to the reader' : 'Connected to the reader. Ask in the reader.')
      announced = true
      report({ model: curModel ?? model })
      if (!greeted) { greeted = true; await greet() }
      kick()
      const decoder = new TextDecoder()
      let buf = ''
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const data = frame.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n')
          try { if (data && JSON.parse(data).type === 'inbox') kick() } catch {}
        }
      }
      if (!stopping) log('和阅读器的连接断了，3 秒后重连', 'Lost the connection to the reader; reconnecting in 3s')
    } catch (e) {
      if (ctl.signal.aborted) { if (!stopping) log('Gemini 重启好之前阅读器里显示离线', 'The reader shows offline until Gemini is back'); continue }
      if (!stopping) log(`和阅读器的连接断了（${e.message}），3 秒后重连`, `Lost the connection to the reader (${e.message}); reconnecting in 3s`)
    }
    await sleep(3000)
  }
}

// 服务开着就问服务（拿到还没写盘的最新设置），没开就直接读 data/settings.json（直接运行本脚本时用；从 companion.mjs 进来会带上 settings）
async function loadSettings(base, dataDir) {
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b ?? {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return o }
  try {
    const r = await fetch(`${base}/api/settings`, { signal: AbortSignal.timeout(1500) })
    if (r.ok) return (await r.json()).settings
  } catch { /* 服务没开 */ }
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) } catch {}
  return merge(DEFAULTS, saved)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runAgyCompanion({ dryRun: process.argv.includes('--dry-run') })
}
