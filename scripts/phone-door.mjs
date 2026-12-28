// 看门程序：阅读器关着时替它守着手机入口，只回应「现在什么状态」和「打开阅读器」，别的一律 503（页面和程序文件照给，手机上才有界面可点）。
// 由阅读器退出时留下（server/door.js），或登录 Windows 时经「启动」文件夹运行；阅读器起来、或者开关关掉，它就退出。
// 数据目录只读：不写任何阅读数据。
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { clearDoor, doorRunning, wantsDoor, writeDoor } from '../server/door.js'
import { base, dataDir, readUpdateLock, root } from '../server/launcher.js'

const sleep = ms => new Promise(r => setTimeout(r, ms))
import { preferred, shown } from '../server/backends.js'
function options() {
  let cfg
  try { cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).companion } catch {}
  return { defaultBackend: preferred(cfg), backends: shown(cfg), duo: { enabled: !!cfg?.duo?.enabled } }
}
const wanted = () => { try { return wantsDoor(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'))) } catch { return false } }
// 端口上有人在听就算阅读器开着：它忙着建索引时可能好几秒不回话，那也不能去抢连接
const readerUp = () => new Promise(r => { const c = net.connect(Number(new URL(base).port), '127.0.0.1'); const end = v => { c.destroy(); r(v) }; c.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(2000, () => end(true)) })
if (!wanted() || await doorRunning()) process.exit(0)

let T = s => s, remote = null, starting = 0, failed = false, leaving = false
const secret = randomBytes(24).toString('hex')
async function leave() {
  if (leaving) return
  leaving = true
  await remote?.closeRemote()
}
const quit = () => { clearDoor(process.pid); process.exit(0) }

// 阅读器用它来请看门程序离开；只在本机，要带口令
const control = http.createServer(async (req, res) => {
  if (req.headers['x-door'] !== secret || req.method !== 'POST') return void res.writeHead(403).end()
  if (req.url === '/leave') { await leave(); res.writeHead(200, { Connection: 'close' }).end(); return void setTimeout(quit, 200) }
  res.writeHead(200, { Connection: 'close' }).end()
})
await new Promise(r => control.listen(0, '127.0.0.1', r))
writeDoor({ pid: process.pid, port: control.address().port, secret })
process.on('exit', () => clearDoor(process.pid))
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0))

const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))
/** 手机入口（server/remote.js 的白名单）放进来的请求 */
function answer(req, res) {
  const p = req.url.split('?')[0]
  req.resume()
  if (p === '/api/host' && req.method === 'GET') return json(res, 200, { reader: false, ...options(), starting: !!starting, failed })
  if (p === '/api/host/start' && req.method === 'POST') {
    if (readUpdateLock()) return json(res, 409, { ok: false, error: T('电脑上正在更新 CC伴读，更新完再打开') })
    if (!starting) {
      failed = false
      starting = Date.now()
      // 和开机启动走同一个脚本：缺组件先补装，再拉起服务
      const c = spawn(process.execPath, [path.join(root, 'scripts', 'autostart.mjs')], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true })
      c.on('error', () => { starting = 0; failed = true })
      c.on('exit', code => { starting = 0; failed = code !== 0 })
      c.unref()
    }
    return json(res, 200, { ok: true })
  }
  return json(res, 503, { error: '电脑上的阅读器没开', code: 'closed' })
}

let down = 0
for (;;) {
  if (leaving) { await sleep(3000); quit() }   // 平时回完话就退了，这里只是兜底
  if (!wanted()) { await leave(); quit() }
  if (await readerUp()) { await leave(); quit() }
  // 阅读器重启、更新都会先停一下再起来：停稳了才接手
  down = readUpdateLock() ? 0 : down + 1
  if (down >= 3 && !remote && !leaving) {
    const store = await import('../server/store.js')
    store.initStore(dataDir); store.setReadOnly(true)
    const [r, { default: express }, i18n] = await Promise.all([import('../server/remote.js'), import('express'), import('../server/i18n.js')])
    const app = express()
    T = i18n.T
    app.use(i18n.i18nRouter, answer)   // 界面语言的词典也要给，不然页面都是中文
    if (!leaving) { remote = r; r.syncRemote({ app, root, mainPort: 0, door: true }) }
  }
  await sleep(2000)
}
