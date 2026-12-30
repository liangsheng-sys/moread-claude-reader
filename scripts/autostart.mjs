// 开机启动（「启动」文件夹里的快捷方式 → scripts/autostart.vbs 用隐藏窗口运行它）：静默拉起阅读器服务。
// 不开浏览器；带 --open 时服务起来后打开阅读器。依赖缺了先补装（同 .bat 里的 ensure-deps，没有窗口，日志在 data/server.log 旁边）。
import { openBrowser } from '../server/desktop.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { ensureServer, base, readUpdateLock } = await import('../server/launcher.js')
while (readUpdateLock()) await new Promise(r => setTimeout(r, 1000))   // 正在更新：别和它同时装组件
spawnSync(process.execPath, [path.join(root, 'scripts', 'ensure-deps.mjs')], { cwd: root, stdio: 'ignore', windowsHide: true })
// 开机时系统忙，多等一会儿：ensureServer 自己等 20 秒，不行再试一次
const ok = await ensureServer() || await ensureServer()
if (ok && process.argv.includes('--open')) await openBrowser(`${base}/`)
process.exitCode = ok ? 0 : 1
