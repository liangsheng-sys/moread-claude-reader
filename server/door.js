// 看门程序（scripts/phone-door.mjs）和阅读器之间的交接。只用 Node 内置模块。
// 阅读器关着时，手机要能把它打开，电脑上就得有个东西在听：阅读器退出时（和登录 Windows 时）留下看门程序，
// 它接过连接程序，只回应「现在什么状态」「打开阅读器」；阅读器一起来就请它走。两边不会同时占着连接程序。
// 只有「允许手机连接」和「阅读器关着时，也能从手机打开」都开了才有它。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { dataDir, root } from './launcher.js'

const file = path.join(dataDir, 'door.json')   // { pid, port, secret }
export const wantsDoor = s => process.platform === 'win32' && !!(s?.remote?.enabled && s.remote.wake)
export const readDoor = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
export const writeDoor = d => fs.writeFileSync(file, JSON.stringify(d))
export const clearDoor = pid => { if (readDoor()?.pid === pid) fs.rmSync(file, { force: true }) }

const ask = (d, p) => new Promise(resolve => {
  const req = http.request({ host: '127.0.0.1', port: d.port, path: p, method: 'POST', agent: false, timeout: 1500, headers: { 'x-door': d.secret } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode === 200)) })
  req.on('timeout', () => req.destroy()).on('error', () => resolve(false)).end()
})
/** 已经有一个在看门了吗 */
export async function doorRunning() { const d = readDoor(); return !!d && ask(d, '/ping') }
/** 请看门程序离开，等它放开连接程序（它放开了才回话） */
export async function dismissDoor() {
  const d = readDoor()
  if (!d) return
  const left = new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: d.port, path: '/leave', method: 'POST', agent: false, timeout: 8000, headers: { 'x-door': d.secret } }, res => { res.resume(); res.on('end', resolve) })
    req.on('timeout', () => req.destroy()).on('error', resolve).end()
  })
  await left
}
export function spawnDoor() {
  try { spawn(process.execPath, [path.join(root, 'scripts', 'phone-door.mjs')], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true }).unref() } catch {}
}
