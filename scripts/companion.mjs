// 伴读启动脚本（和Claude一起读.bat 调用）：按阅读器里的设置选好阅读风格和伴读角色，再启动 `claude "/companion"`。
// - 阅读风格 / 角色只通过 `claude --settings <临时文件>` 指定 outputStyle，只影响这一次伴读会话；
//   不写 .claude/settings.json / settings.local.json，开发会话和其它项目不受影响。
// - 用 --session-id 指定会话 id 并记进 data/companion.json：服务端据此认出伴读会话（世界书带上角色卡内嵌条目、say 署角色名）。
// 用法：node scripts/companion.mjs [--backend claude|agy|codex|pi] [--dry-run]   （--dry-run 只生成文件、打印命令，不启动 claude）
// --backend（1.7）：只这一次用指定的后端（阅读器按钮上的快捷切换经 POST /api/companion/launch 传来），不改设置；不给就按设置 companion.backend。
// 守护：claude 退出时本脚本跟着退出；伴读换书时按设置（换书时：压缩 / 开新会话）结束并重启 claude，见下面「A. 换书时整理上下文」。
// 调试：MOREAD_DATA_DIR / MOREAD_PORT 同服务端。
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { findWt, relaunchInWt, wantWt as wantWtFor } from './companion-term.mjs'
import { launchTerminal, canLaunch } from '../server/companion-terminal.js'
import { randomUUID } from 'node:crypto'
import { loadConfig, root } from '../server/config.js'
import { BACKENDS, isBridge, preferred, shown } from '../server/backends.js'
import { DEFAULTS } from '../server/settings.js'
import { initPersonas, writeCompanionSession, clearCompanionSession } from '../server/persona.js'
import { prepareLaunch } from '../server/companion-style.js'

const dryRun = process.argv.includes('--dry-run')
const argBackend = (() => { const i = process.argv.indexOf('--backend'); const v = i >= 0 ? process.argv[i + 1] : null; return BACKENDS.includes(v) ? v : null })()
// 标记这是伴读会话：hooks/companion-report.mjs 只在有它时上报模型和忙闲（开发会话不带）。放进 process.env，下面所有 spawn（含经 Windows 终端启动）都会继承
process.env.MOREAD_COMPANION = '1'
const config = loadConfig()
const dataDir = path.resolve(root, process.env.MOREAD_DATA_DIR || config.dataDir)
const port = Number(process.env.MOREAD_PORT || config.port)
initPersonas(dataDir)

const merge = (base, over) => {
  const out = { ...base }
  for (const [k, v] of Object.entries(over ?? {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v
  return out
}

// 服务开着就问服务（拿到还没写盘的最新设置），没开就直接读 data/settings.json
async function loadSettings() {
  // 服务正忙（刚启动在建索引）时 1.5 秒可能不够，回退去读文件又可能读到还没写盘的旧设置（1.7：选了 Gemini 却起了 Claude），所以多等一会儿
  for (const ms of [1500, 5000]) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/settings`, { signal: AbortSignal.timeout(ms) })
      if (r.ok) return (await r.json()).settings
    } catch (e) { if (e.cause?.code === 'ECONNREFUSED') break /* 服务没开 */ }
  }
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) } catch {}
  return merge(DEFAULTS, saved)
}

const settings = await loadSettings()
let backend = argBackend ?? preferred(settings.companion)
if (!shown(settings.companion).includes(backend)) { console.error('[CC] Enable a backend in Settings first.'); process.exit(1) }

// 双伴读（1.11）：双击 .bat（没指定后端）时两位都要。这个窗口给 Claude，另开一个给 Gemini（已经在线、没装 agy 就不开）
if (!argBackend && !dryRun && settings.companion?.duo?.enabled === true && canLaunch) {
  const { hasAgy } = await import('../server/agy.js')
  const there = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()).then(s => s.duo?.companions ?? [], () => [])
  const on = w => there.some(c => c.backend === w && c.online)
  if (hasAgy()) {
    backend = on('claude') && !on('agy') ? 'agy' : 'claude'
    if (backend === 'claude' && !on('agy')) {
      const env = { ...process.env }
      delete env.MOREAD_IN_WT   // 那个窗口自己决定用哪种终端
      delete env.WT_SESSION
      launchTerminal('agy', 'agy', console.error, env)
    }
  } else { backend = 'claude'; console.log('[墨知] 双伴读开着，但没找到 agy（Antigravity CLI），这次只有 Claude') }
  process.argv.push('--backend', backend)   // 换到 Windows Terminal 里重跑时照这个来，不再开第二个
}

// 1.7：这次用 Gemini（Antigravity CLI）伴读（参数指定，或设置里的默认），交给 scripts/companion-agy.mjs（它自己管窗口、守护和退出，不会返回）
if (isBridge(backend)) {
  const { runCompanion } = await import('./companion-rpc.mjs')
  await runCompanion({ settings, backend, dryRun })
} else if (backend === 'agy') {
  const { runAgyCompanion } = await import('./companion-agy.mjs')
  await runAgyCompanion({ settings, dryRun })
} else {
  await runClaudeCompanion()
}

async function runClaudeCompanion() {
  let launch
  try { launch = prepareLaunch({ root, settings }) } catch (e) {
    console.error(`[墨知] 准备阅读风格 / 角色时出错，按原来的方式启动：${e.message}`)
    launch = { args: [], notes: [] }
  }
  for (const n of launch.notes) console.log(`[墨知] ${n}`)
  const label = [launch.style ? `阅读风格：${launch.style.label}` : '不用阅读风格', launch.persona ? `伴读角色：${launch.persona.card.name}` : ''].filter(Boolean).join(' · ')
  console.log(`[墨知] ${label}`)

  // 终端：config.terminal（auto / console），找 wt、用 wt 新窗口重跑本脚本的做法见 scripts/companion-term.mjs
  const wantWt = wantWtFor(config)
  if (wantWt && !dryRun) {
    if (await relaunchInWt()) { console.log('[墨知] 已在 Windows Terminal 中打开'); process.exit(0) }
    console.error('[墨知] 没能用 Windows Terminal 打开，改在当前窗口运行')
  } else if (dryRun) console.log(`[墨知] 终端：${wantWt && findWt() ? '将用 Windows Terminal 新窗口' : '当前窗口'}（config.terminal=${config.terminal ?? 'auto'}）`)

  // ---------- 启动 claude ----------
  // 仅测试用：MOREAD_TEST_CLAUDE 换掉 claude 可执行文件（如 `node <假 claude 脚本>`），验证守护循环的重启逻辑。
  const claudeCmd = process.env.MOREAD_TEST_CLAUDE || 'claude'
  const isWin = process.platform === 'win32'
  // 参数里有空格或中文（「/companion 换书续接」、/compact 的说明）时要加引号；说明文字里的引号和 cmd 特殊字符事先去掉了
  const quote = a => /^[\w\-./:=\\]+$/.test(a) ? a : isWin ? `"${a.replace(/"/g, '')}"` : `'${a.replace(/'/g, '')}'`
  // Windows 上 claude 常是 .cmd（或用户自己的包装脚本），要经 shell 调用
  const runClaude = (args, opts) => isWin || process.env.MOREAD_TEST_CLAUDE
    ? spawn([claudeCmd, ...args.map(quote)].join(' '), { cwd: root, shell: true, ...opts })
    : spawn('claude', args, { cwd: root, ...opts })

  // B. 伴读会话的自动压缩门槛：Claude Code 按这个窗口大小算什么时候自动压缩（最小 10 万）。0 = 不限，不设变量（0.15 及以前）。
  // 写进子进程的 env；经 Windows 终端重跑时，新窗口里的本脚本会重新读一遍设置，不靠环境变量继承。
  const compactWindow = Number(settings.companion?.compactWindow ?? DEFAULTS.companion.compactWindow)
  const env = { ...process.env }
  if (compactWindow > 0) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(compactWindow)
  console.log(`[墨知] ${compactWindow > 0 ? `对话超过约 ${compactWindow / 10000} 万 token 时自动压缩` : '自动压缩：不限（按模型的整个窗口）'}`)

  let sessionId = randomUUID()
  const startArgs = id => ['--session-id', id, ...launch.args, '/companion']

  if (dryRun) {
    console.log([compactWindow > 0 ? `CLAUDE_CODE_AUTO_COMPACT_WINDOW=${compactWindow}` : '', 'claude', ...startArgs(sessionId).map(quote)].filter(Boolean).join(' '))
    console.log(`[墨知] 换书时：${{ none: '不处理', compact: '压缩之前的对话', new: '开新会话' }[settings.companion?.onBookSwitch ?? 'none'] ?? '不处理'}`)
    process.exit(0)
  }

  const sessionInfo = id => ({ sessionId: id, personaId: launch.persona?.id ?? null, personaName: launch.persona?.card.name ?? null, style: launch.style?.id ?? null, outputStyle: launch.outputStyle ?? null, startedAt: new Date().toISOString() })
  writeCompanionSession(sessionInfo(sessionId))

  let child = null
  let exiting = false
  const done = code => { exiting = true; clearCompanionSession(sessionId); process.exit(code ?? 0) }

  /** 交互式 claude，终端交给它（stdio inherit）。它自己退出（用户 /exit、关窗口）时守护进程跟着退出；为换书结束它时不退。 */
  function startInteractive(args) {
    const c = runClaude(args, { stdio: 'inherit', env })
    c.on('exit', code => { if (!c.restarting) done(code) })
    c.on('error', e => { if (c.restarting) return; console.error(`[墨知] 启动 claude 失败：${e.message}`); done(1) })
    return c
  }
  child = startInteractive(startArgs(sessionId))
  for (const sig of isWin ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT']) process.on(sig, () => {})   // Ctrl+C 交给 claude 自己处理

  // ---------- A. 换书时整理上下文（守护循环） ----------
  // 服务端（server/companion-context.js）判断伴读换到了另一本书、伴读也空闲时，GET /api/companion/context 返回 pending + ready。
  // 这里先 begin（服务端暂停收件箱投递），结束交互式 claude，按设置压缩或换新会话，再用 /companion 重新进入，最后 end（恢复投递）。
  // 用户直接在终端里跑的 claude 不经过这里，不受影响。
  const POLL_MS = Number(process.env.MOREAD_CTX_POLL_MS) || 5000
  const base = `http://127.0.0.1:${port}`
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const api = async (p, body) => {
    const r = await fetch(base + p, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) }
      : { signal: AbortSignal.timeout(3000) })
    return r.json()
  }
  const say = s => process.stdout.write(`\n\x1b[0m[墨知] ${s}\n`)

  /** 结束子进程和它下面的整棵树（shell:true 时 pid 是 cmd，claude 和它起的监听 watch.mjs 都在下面，只杀 cmd 会留下孤儿）。 */
  async function killTree(c) {
    if (c.exitCode != null || c.signalCode != null) return
    const exited = new Promise(r => c.once('exit', r))
    if (isWin) { try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }) } catch { /* 已经退了 */ } }
    else c.kill('SIGTERM')
    const t = setTimeout(() => { try { c.kill('SIGKILL') } catch {} }, 5000)
    await Promise.race([exited, sleep(8000)])
    clearTimeout(t)
  }
  if (!isWin) {
    for (const sig of ['SIGHUP', 'SIGTERM']) process.once(sig, async () => {
      exiting = true
      child.restarting = true
      await killTree(child)
      done(0)
    })
  }
  // 被强制结束的界面可能把终端留在备用屏幕 / 隐藏光标 / 鼠标上报里，恢复一下
  const resetTerminal = () => process.stdout.write('\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m\n')

  // 书名进命令行前去掉引号和 cmd 的特殊字符
  const safe = s => String(s ?? '').replace(/["%^&|<>!`$\r\n]/g, '').slice(0, 60)
  function compactPrompt(p) {
    const from = p.fromTitle ? `《${safe(p.fromTitle)}》` : '上一本书'
    const to = p.toTitle ? `《${safe(p.toTitle)}》` : '另一本书'
    return `/compact 用户从${from}换到了${to}，接下来读${to}。摘要里保留：用户的阅读习惯、偏好和说话方式，长期的兴趣与困惑，伴读中约定过的事；${from}的具体讨论只用两三句话概括，${to}相关的内容尽量保留。`
  }

  /** 无头压缩同一个会话：claude -p --resume <id> "/compact …"（实测 2.1.332：写回同一个会话文件，之后 --resume 正常续上）。 */
  function compact(id, prompt) {
    return new Promise(resolve => {
      // MOREAD_COMPANION=0：这次一次性调用不上报模型和忙闲
      const c = runClaude(['-p', '--resume', id, ...launch.args, prompt], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, MOREAD_COMPANION: '0' } })
      let out = ''
      c.stdout.on('data', d => { out += d })
      c.stderr.on('data', d => { out += d })
      const timer = setTimeout(() => { killTree(c); resolve({ ok: false, out: '超过 5 分钟没完成' }) }, 5 * 60000)
      c.on('exit', code => { clearTimeout(timer); resolve({ ok: code === 0, out: out.trim().slice(-300) }) })
      c.on('error', e => { clearTimeout(timer); resolve({ ok: false, out: e.message }) })
    })
  }

  async function switchBook() {
    const b = await api('/api/companion/context/begin', { sessionId })
    if (!b.ok) return
    let nextId = sessionId
    try {
      // 刚好在 begin 前一刻有消息交了出去：再看一眼，忙了就放弃这次、过会儿再来
      await sleep(1500)
      const again = await api(`/api/companion/context?session=${sessionId}`)
      if (!again.pending || !again.ready) { await api('/api/companion/context/end', { ok: false }); return }
      const to = b.toTitle ? `《${b.toTitle}》` : '另一本书'
      say(`换书了（${to}），${b.mode === 'compact' ? '要压缩一下之前的对话' : '要为这本书开一个新的伴读会话'}，伴读马上会重启。终端里还没发出去的字请等它回来再发；阅读器里的消息不会丢。`)
      await sleep(3000)
      // 这几秒里用户在终端发了话、或来了新消息：先不重启，等它忙完
      const last = await api(`/api/companion/context?session=${sessionId}`)
      if (!last.pending || !last.ready) { say('Claude 又忙起来了，等它忙完再整理。'); await api('/api/companion/context/end', { ok: false }); return }
      child.restarting = true
      await killTree(child)
      resetTerminal()
      if (b.mode === 'compact') {
        say('正在压缩之前的对话（通常要半分钟左右）…')
        const r = await compact(sessionId, compactPrompt(b))
        say(r.ok ? '压缩好了，接着聊。' : `这次没压缩成（${r.out || '原因不明'}），先照旧接着聊。`)
      } else {
        nextId = randomUUID()
        clearCompanionSession(sessionId)
        writeCompanionSession(sessionInfo(nextId))
        say('新会话会先看一眼这本书的学习摘要、批注和最近的对话，接上前情。')
      }
    } catch (e) {
      say(`整理上下文时出错：${e.message}，照旧接着聊。`)
      // 还没动 claude 就出错了：旧会话还在，马上恢复投递（不然要等 HOLD_MS 才自己恢复）
      if (!child.restarting) await api('/api/companion/context/end', { ok: false }).catch(() => {})
    } finally {
      if (child.restarting && !exiting) {
        // 压缩：--resume 同一个会话；开新会话：新的 --session-id。阅读风格 / 角色（--settings）每次都要重新带上
        const args = nextId === sessionId ? ['--resume', sessionId, ...launch.args, '/companion 换书续接'] : ['--session-id', nextId, ...launch.args, '/companion 换书续接']
        sessionId = nextId
        child = startInteractive(args)
        await api('/api/companion/context/end', { sessionId, book: b.to }).catch(() => {})
      }
    }
  }

  ;(async () => {
    for (;;) {
      await sleep(POLL_MS)
      if (exiting) return
      try {
        const s = await api(`/api/companion/context?session=${sessionId}`)
        if (s.quit) {   // 在手机上关掉了伴读
          child.restarting = true
          await killTree(child)
          resetTerminal()
          say('伴读已从手机上关掉。')
          done(0)
        }
        if (s.pending && s.ready && !s.restarting) await switchBook()
      } catch { /* 服务没开 / 重启中：下一轮再看 */ }
    }
  })()
}
