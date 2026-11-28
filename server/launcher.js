// 确保阅读器服务在运行：没开就在后台拉起（日志写到 data/server.log）。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { buildId } from './build.js'
import { loadConfig, root } from './config.js'

export { root }
const config = loadConfig()
export const base = `http://127.0.0.1:${Number(process.env.MOREAD_PORT) || config.port}`   // MOREAD_PORT：测试时换端口

export async function alive() {
  try { return (await fetch(`${base}/api/books`, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}

async function runningStatus() {
  try { return await (await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(1500) })).json() } catch { return null }
}

// 在跑的服务是不是从这个目录启动的。从 git worktree / 别的拷贝里启动伴读时，不能停掉用户正在用的那个服务。
// 0.8.0 之前的服务不报 root，就比书库目录（worktree 没有 config.local.json，书库目录不同）。
async function sameInstall(status) {
  const norm = p => path.resolve(p).toLowerCase()
  if (status?.root) return norm(status.root) === norm(root)
  try {
    const { libraryDir } = await (await fetch(`${base}/api/books`, { signal: AbortSignal.timeout(1500) })).json()
    return norm(libraryDir) === norm(path.resolve(root, config.libraryDir ?? './书库'))
  } catch { return false }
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
  for (let i = 0; i < 20 && await alive(); i++) await new Promise(r => setTimeout(r, 300))
  return true
}

export async function ensureServer() {
  if (await alive()) {
    if (!await stopIfOutdated()) return true
    if (await alive()) return true   // 0.6.0 及更早的服务没有退出接口，只能先用着
    console.log('[墨知] 代码已更新，已重启阅读器服务')
  }
  const dataDir = path.resolve(root, config.dataDir ?? './data')
  fs.mkdirSync(dataDir, { recursive: true })
  const out = fs.openSync(path.join(dataDir, 'server.log'), 'a')
  const child = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true })
  child.unref()
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500))
    if (await alive()) return true
  }
  return false
}
