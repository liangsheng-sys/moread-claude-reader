// 仅用内置模块，依赖还没安装时也能用。锁的主人退出或超过 staleMs 后可重新获取。
import fs from 'node:fs'

const pidAlive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
export async function withLock(file, fn, { staleMs = 10 * 60000, pidCheck = pidAlive } = {}) {
  const token = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`
  const take = () => {
    try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now(), token }), { flag: 'wx' }); return true } catch (e) {
      if (e.code === 'EEXIST') return false
      throw Object.assign(e, { transient: true })
    }
  }
  if (!take()) {
    let info = null, age = 0
    try { age = Date.now() - fs.statSync(file).mtimeMs; info = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
    // 刚建好还没写完内容的（读出来是空的）不算残留
    const stale = info ? (Date.now() - info.at > staleMs || !pidCheck(info.pid)) : age > 5000
    if (!stale || !(fs.rmSync(file, { force: true }), take())) return { action: 'locked' }
  }
  try { return await fn() } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }) } catch {}
  }
}
