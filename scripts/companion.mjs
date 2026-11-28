// 伴读启动脚本（和Claude一起读.bat 调用）：按阅读器里的设置选好阅读风格和伴读角色，再启动 `claude "/companion"`。
// - 阅读风格 / 角色只通过 `claude --settings <临时文件>` 指定 outputStyle，只影响这一次伴读会话；
//   不写 .claude/settings.json / settings.local.json，开发会话和其它项目不受影响。
// - 用 --session-id 指定会话 id 并记进 data/companion.json：服务端据此认出伴读会话（世界书带上角色卡内嵌条目、say 署角色名）。
// 用法：node scripts/companion.mjs [--dry-run]   （--dry-run 只生成文件、打印命令，不启动 claude）
// 调试：MOREAD_DATA_DIR / MOREAD_PORT 同服务端。
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { loadConfig, root } from '../server/config.js'
import { DEFAULTS } from '../server/settings.js'
import { initPersonas, writeCompanionSession, clearCompanionSession } from '../server/persona.js'
import { prepareLaunch } from '../server/companion-style.js'

const dryRun = process.argv.includes('--dry-run')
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
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/settings`, { signal: AbortSignal.timeout(1500) })
    if (r.ok) return (await r.json()).settings
  } catch { /* 服务没开 */ }
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) } catch {}
  return merge(DEFAULTS, saved)
}

const settings = await loadSettings()
let launch
try { launch = prepareLaunch({ root, settings }) } catch (e) {
  console.error(`[墨知] 准备阅读风格 / 角色时出错，按原来的方式启动：${e.message}`)
  launch = { args: [], notes: [] }
}
for (const n of launch.notes) console.log(`[墨知] ${n}`)
const label = [launch.style ? `阅读风格：${launch.style.label}` : '不用阅读风格', launch.persona ? `伴读角色：${launch.persona.card.name}` : ''].filter(Boolean).join(' · ')
console.log(`[墨知] ${label}`)

// 终端：Win10 不能把 Windows Terminal 设为默认终端，双击 .bat 会落在旧的 conhost 里。
// config.json 的 terminal："auto"（默认）= 不在 WT 里且找得到 wt.exe 时用 wt 新窗口重跑本脚本；"console" = 总在当前窗口。
function findWt() {
  if (process.platform !== 'win32') return null
  try { return execFileSync('where', ['wt'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).split('\n').map(x => x.trim()).find(Boolean) || null } catch { return null }
}
const wantWt = process.platform === 'win32' && config.terminal !== 'console' && !process.env.WT_SESSION && !process.env.MOREAD_IN_WT
// 返回 true = 已交给 wt（本进程应退出）；false = 就在当前窗口运行
async function relaunchInWt() {
  const wt = findWt()
  if (!wt) return false
  const rest = process.argv.slice(2)
  const wtArgs = ['-d', root, process.execPath, path.join(root, 'scripts', 'companion.mjs'), ...rest]
  return await new Promise(resolve => {
    let child
    try { child = spawn(wt, wtArgs, { stdio: 'ignore', windowsHide: true, env: { ...process.env, MOREAD_IN_WT: '1' } }) } catch { return resolve(false) }
    const timer = setTimeout(() => resolve(true), 8000)   // wt 一般几百毫秒内交接完；超时也当成功，免得重复开
    child.on('error', () => { clearTimeout(timer); resolve(false) })
    child.on('exit', code => { clearTimeout(timer); resolve(code === 0) })
  })
}
if (wantWt && !dryRun) {
  if (await relaunchInWt()) { console.log('[墨知] 已在 Windows Terminal 中打开'); process.exit(0) }
  console.error('[墨知] 没能用 Windows Terminal 打开，改在当前窗口运行')
} else if (dryRun) console.log(`[墨知] 终端：${wantWt && findWt() ? '将用 Windows Terminal 新窗口' : '当前窗口'}（config.terminal=${config.terminal ?? 'auto'}）`)

const sessionId = randomUUID()
const args = ['--session-id', sessionId, ...launch.args, '/companion']

if (dryRun) {
  console.log(['claude', ...args].join(' '))
  process.exit(0)
}

writeCompanionSession({ sessionId, personaId: launch.persona?.id ?? null, personaName: launch.persona?.card.name ?? null, style: launch.style?.id ?? null, outputStyle: launch.outputStyle ?? null, startedAt: new Date().toISOString() })

// Windows 上 claude 常是 .cmd（或用户自己的包装脚本），要经 shell 调用；参数里只有 uuid、相对路径和 /companion，不含引号和空格。
const child = process.platform === 'win32'
  ? spawn(['claude', ...args].join(' '), { cwd: root, stdio: 'inherit', shell: true })
  : spawn('claude', args, { cwd: root, stdio: 'inherit' })
const done = code => { clearCompanionSession(sessionId); process.exit(code ?? 0) }
child.on('exit', done)
child.on('error', e => { console.error(`[墨知] 启动 claude 失败：${e.message}`); done(1) })
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => {})   // Ctrl+C 交给 claude 自己处理
