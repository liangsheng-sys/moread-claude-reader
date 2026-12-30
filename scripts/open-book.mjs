// ccreader:// 协议的处理程序（server/scheduler.js 注册到 HKCU\Software\Classes，经 scripts/hidden.vbs 隐藏运行）：
// 点读书提醒的通知时，阅读器服务没开就先在后台拉起，再用浏览器打开那本书 / 书库 / 书单。
// 参数必须正好是：<地址> --env <Base64>。地址只认 ccreader://open、?book=<书 id 字符集>、?page=lists|library，
// 其余一律拒绝（防止地址里塞引号、假参数，或拿它打开任意网址）。
import { openBrowser } from '../server/desktop.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyEnvArgs } from './env-args.mjs'

const argv = process.argv.slice(2)
if (argv.length !== 3 || argv[1] !== '--env') process.exit(2)
const { env } = applyEnvArgs(argv)
if (!env) process.exit(2)
const { parseOpenUrl } = await import('../server/scheduler.js')
const page = parseOpenUrl(argv[0])
if (!page) process.exit(2)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
spawnSync(process.execPath, [path.join(root, 'scripts', 'ensure-deps.mjs')], { cwd: root, stdio: 'ignore', windowsHide: true })
const { ensureServer, base } = await import('../server/launcher.js')
const ok = await ensureServer() || await ensureServer()
if (ok) await openBrowser(`${base}${page}`)
process.exitCode = ok ? 0 : 1
