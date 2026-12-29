// 确保阅读器服务在运行：没开就在后台拉起（日志写到 data/server.log）。
// 只用 Node 内置模块：一键更新（server/updater.js、scripts/update.mjs）在依赖装坏时也要能用它。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { buildId } from './build.js'
import { loadConfig, root } from './config.js'

export { root }
const config = loadConfig()
export const base = `http://127.0.0.1:${Number(process.env.MOREAD_PORT) || config.port}`   // MOREAD_PORT：测试时换端口
export const dataDir = path.resolve(root, process.env.MOREAD_DATA_DIR || config.dataDir || './data')
const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function alive() {
  try { return (await fetch(`${base}/api/books`, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}

export async function runningStatus() {
  try { return await (await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(1500) })).json() } catch { return null }
}

// 在跑的服务是不是从这个目录启动的。从 git worktree / 别的拷贝里启动伴读时，不能停掉用户正在用的那个服务。
// 0.8.0 之前的服务不报 root，就比书库目录（worktree 没有 config.local.json，书库目录不同）。
export async function sameInstall(status) {
  const norm = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p)
  if (status?.root) return norm(status.root) === norm(root)
  try {
    const { libraryDir } = await (await fetch(`${base}/api/books`, { signal: AbortSignal.timeout(1500) })).json()
    return norm(libraryDir) === norm(path.resolve(root, config.libraryDir ?? './书库'))
  } catch { return false }
}

// ---------- 一键更新期间别拉起服务 ----------
// 更新程序（scripts/update.mjs）换代码、装依赖时写 data/updating.json。伴读监听、MCP 通道发现服务停了会立刻重新拉起，
// 这时拉起来的是旧代码，还会占住 node_modules 里的文件，所以要等更新做完。
export const updateLock = path.join(dataDir, 'updating.json')
const LOCK_MAX_MS = 20 * 60e3

const pidAlive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

export function readUpdateLock() {
  try {
    const lock = JSON.parse(fs.readFileSync(updateLock, 'utf8'))
    // 更新程序崩了 / 被关掉，留下的锁不算
    if (Date.now() - lock.startedAt > LOCK_MAX_MS || !pidAlive(lock.pid)) { fs.rmSync(updateLock, { force: true }); return null }
    return lock
  } catch { return null }
}

async function waitForUpdate() {
  let said = false
  while (readUpdateLock()) {
    if (!said) { console.log('[墨知] 正在更新 CC伴读，更新完再连上阅读器'); said = true }
    await sleep(1000)
  }
}

/** 请在跑的服务退出（只停这个目录启动的），等它真的停了。返回 false = 端口上是别的目录启动的服务，没去动它。 */
export async function stopServer() {
  if (!await alive()) return true
  if (!await sameInstall(await runningStatus())) return false
  try { await fetch(`${base}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }) } catch {}
  for (let i = 0; i < 40 && await alive(); i++) await sleep(300)
  await sleep(800)   // HTTP 停了之后进程还要一会儿才完全退出、放开文件
  return !await alive()
}

/** 在跑的服务是旧代码（更新过之后没重启）就请它退出，返回是否重启了。 */
async function stopIfOutdated() {
  const status = await runningStatus()
  if (status?.build === buildId(root)) return false
  if (!await sameInstall(status)) {
    console.error(`[墨知] ${base} 上在跑的是另一个目录里的 CC伴读，不去重启它；要测试请换端口（MOREAD_PORT）`)
    return false
  }
  try { await fetch(`${base}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }) } catch {}
  for (let i = 0; i < 20 && await alive(); i++) await sleep(300)
  return true
}

export async function ensureServer({ ignoreUpdateLock = false, requireSameInstall = false } = {}) {
  if (!ignoreUpdateLock) await waitForUpdate()
  if (await alive()) {
    if (requireSameInstall && !await sameInstall(await runningStatus())) throw Error(`${base} 已被其他目录占用 / Another installation is running`)
    if (!await stopIfOutdated()) return true
    if (await alive()) return true   // 0.6.0 及更早的服务没有退出接口，只能先用着
    console.log('[墨知] 代码已更新，已重启阅读器服务')
  }
  fs.mkdirSync(dataDir, { recursive: true })
  if (process.platform === 'darwin') {
    fs.accessSync(dataDir, fs.constants.W_OK | fs.constants.X_OK)
    const library = path.resolve(root, config.libraryDir)
    fs.mkdirSync(library, { recursive: true })
    fs.accessSync(library, fs.constants.R_OK | fs.constants.X_OK)
  }
  const out = fs.openSync(path.join(dataDir, 'server.log'), 'a')
  let child
  try {
    child = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true })
  } finally { fs.closeSync(out) }
  let failure
  child.on('error', err => { failure = err })
  child.unref()
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    if (failure) throw failure
    if (await alive()) return !requireSameInstall || await sameInstall(await runningStatus())
    if (child.exitCode != null || child.signalCode) return false
  }
  return false
}
