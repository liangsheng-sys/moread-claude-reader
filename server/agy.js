// Gemini 伴读（1.7）：Antigravity CLI（agy）的命令行和模型列表。驱动在 scripts/companion-agy.mjs，这里只放服务端和驱动都要用的几样。
// 只用 Node 内置模块（驱动也引用）。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/**
 * agy 的可执行文件和固定前缀参数。MOREAD_TEST_AGY 仅测试用：换成假 agy 脚本（.mjs / .js 用当前 node 跑）。
 * agy.exe 不是 .cmd，直接 spawn，不经 shell（参数里的中文路径、JSON 不会被 cmd 拆坏）。
 */
export function agyCommand() {
  const t = process.env.MOREAD_TEST_AGY
  if (t) return /\.[cm]?js$/i.test(t) ? { cmd: process.execPath, pre: [t] } : { cmd: t, pre: [] }
  return { cmd: process.platform === 'win32' ? 'agy.exe' : 'agy', pre: [] }
}

/** 装没装 agy：只在 PATH 里找文件，不运行它（手机面板几秒问一次） */
export function hasAgy() {
  const { cmd } = agyCommand()
  const executable = file => {
    try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile() } catch { return false }
  }
  if (path.isAbsolute(cmd)) return executable(cmd)
  return (process.env.PATH ?? '').split(path.delimiter).some(d => d && executable(path.join(d.replace(/^"|"$/g, ''), cmd)))
}

export function spawnAgy(args, opts = {}) {
  const { cmd, pre } = agyCommand()
  return spawn(cmd, [...pre, ...args], { windowsHide: true, ...opts })
}

/** 跑一次 agy 子命令，收集输出。没装 agy 时 installed=false。 */
export function runAgy(args, { timeoutMs = 60000, cwd } = {}) {
  return new Promise(resolve => {
    let child
    try { child = spawnAgy(args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return resolve({ installed: e.code !== 'ENOENT', code: null, out: '', err: e.message }) }
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    const timer = setTimeout(() => { try { child.kill() } catch {} ; resolve({ installed: true, code: null, out, err: err || 'timeout', timedOut: true }) }, timeoutMs)
    child.on('error', e => { clearTimeout(timer); resolve({ installed: e.code !== 'ENOENT', code: null, out, err: e.message }) })
    child.on('exit', code => { clearTimeout(timer); resolve({ installed: true, code, out, err }) })
  })
}

/** `agy models` 的输出：每行「id<Tab>名称」（前面还有一行 Fetching available models...）。 */
export function parseModels(text) {
  const out = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^([\w.-]+)\t+(.+?)\s*$/.exec(line)
    if (m) out.push({ id: m[1], label: m[2] })
  }
  return out
}

// 模型列表缓存几分钟：设置页每打开一次就问一次 agy 太慢（实测要 5~60 秒，偶尔超时）
const CACHE_MS = 5 * 60000
let cache = null      // { at, value }
let inflight = null

/**
 * 可用模型：{ installed: true, models: [{ id, label }] } | { installed: false } | { installed: true, models: [], error }。
 * 出错的结果只缓存 30 秒，免得 agy 偶发超时后一直显示空列表。
 */
export async function listAgyModels({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < (cache.value.error ? 30000 : CACHE_MS)) return cache.value
  if (inflight) return inflight
  inflight = (async () => {
    // agy models 偶尔报「timed out waiting for available models」，重试一次
    let r, models = []
    for (let i = 0; i < 2; i++) {
      r = await runAgy(['models'], { timeoutMs: 90000 })
      if (!r.installed) break
      models = parseModels(r.out)
      if (models.length) break
    }
    const value = !r.installed ? { installed: false }
      : models.length ? { installed: true, models }
      : { installed: true, models: [], error: (r.err || r.out).trim().split(/\r?\n/).pop()?.slice(0, 200) || 'no models' }
    cache = { at: Date.now(), value }
    return value
  })()
  try { return await inflight } finally { inflight = null }
}

/** 测试用。 */
export const _resetModelsCache = () => { cache = null }

// ---------- 输出里的几种「起不来」 ----------

/** 项目文件夹没被信任时 agy 不加载项目里的 .agents/：报 unknown agent / no custom agents are available。 */
export const isUntrusted = s => /unknown agent|no custom agents are available/i.test(String(s ?? ''))
/** 没登录 / 登录过期。 */
export const isAuthError = s => /not (signed|logged) in|please (sign|log) ?in|agy login|unauthenticated|invalid_grant|token (has been )?(expired|revoked)|re-?authenticate|\b401\b/i.test(String(s ?? ''))
