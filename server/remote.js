// 手机阅读：另开一个只给手机用的入口，再由 remote/ 里的连接程序（内嵌 Tailscale）接进来。
// 主服务（8848）照旧只给本机用。这个入口：
// - 只放行下面白名单里的地址，其余一律 404：MCP、关机、更新、启动伴读、设置、加书删书都不在里面；
// - 只认带口令的请求。口令每次启动随机生成，只交给连接程序，本机的网页和别的程序打不开它；
// - 文字内容压缩后再发，省手机流量。
import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { recordError } from './errors.js'
import { getSettings } from './settings.js'
import * as store from './store.js'
import { events } from './store.js'

export const pkgDir = name => path.dirname(createRequire(import.meta.url).resolve(`${name}/package.json`))
const ID = '[\\w-]+'
const B = `/api/books/${ID}`
const rule = (methods, re) => [new Set(methods.split(' ')), new RegExp(`^${re}$`)]
const API = [
  rule('GET', '/api/books'),
  rule('GET', B),
  rule('GET', `${B}/(file|cover|annotations|notes|messages|knowledge|search|ocr|lang)`),
  rule('GET', `${B}/attachments/[\\w.-]+`),
  rule('POST', `${B}/(progress|selection|annotations|ask|bookmarks)`),
  rule('PATCH DELETE', `${B}/annotations/${ID}`),
  rule('POST', `${B}/annotations/${ID}/(seen|replies|restore)`),
  rule('DELETE', `${B}/bookmarks/${ID}`),
  rule('GET', '/api/(status|events|m/prefs)'),
  rule('POST', '/api/errors'),
  rule('GET', '/locales/[\\w-]+\\.js'),
]
const SHARED = new Set(['theme.js', 'i18n.js', 'model-label.js', 'style.css', 'icons.js', 'anchor.js', 'events.js', 'epub-view.js', 'pdf-view.js', 'favicon.svg'])
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png' }

export const apiAllowed = (method, pathname) => API.some(([m, re]) => m.has(method === 'HEAD' ? 'GET' : method) && re.test(pathname))

/** 手机能取的程序文件 → 磁盘路径；不在范围内返回 null */
export function staticFile(root, pathname) {
  if (!/^\/[\w./-]*$/.test(pathname) || pathname.includes('..')) return null
  if (pathname === '/m/' || pathname === '/m/index.html') return path.join(root, 'web/m/index.html')
  if (/^\/m\/[\w-]+\.(html|js|css|png|svg|webmanifest)$/.test(pathname)) return path.join(root, 'web', pathname)
  if (SHARED.has(pathname.slice(1))) return path.join(root, 'web', pathname)
  let m
  if ((m = /^\/vendor\/foliate\/((?:vendor\/)?[\w-]+\.js)$/.exec(pathname))) return path.join(root, 'vendor/foliate-js', m[1])
  if ((m = /^\/vendor\/pdfjs\/((?:build|web|web\/images|cmaps|standard_fonts)\/[\w.-]+)$/.exec(pathname))) return path.join(pkgDir('pdfjs-dist'), m[1])
  if (pathname === '/vendor/marked/marked.esm.js') return path.join(pkgDir('marked'), 'lib/marked.esm.js')
  return null
}

const zipped = new Map()   // 文件 → { tag, body }：压缩过的程序文件留在内存里（一共几 MB）
async function sendStatic(req, res, file) {
  let st
  try { st = await fs.promises.stat(file) } catch { return void res.writeHead(404).end() }
  if (!st.isFile()) return void res.writeHead(404).end()
  const ext = path.extname(file).slice(1)
  const text = /^(html|js|mjs|css|svg|json|webmanifest)$/.test(ext)
  const gz = text && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}${gz ? '-z' : ''}"`
  const head = { ETag: tag, 'Cache-Control': 'no-cache', 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...(text && { Vary: 'Accept-Encoding' }) }
  if (req.headers['if-none-match'] === tag) return void res.writeHead(304, head).end()
  let body
  if (gz) {
    if (zipped.get(file)?.tag !== tag) zipped.set(file, { tag, body: zlib.gzipSync(await fs.promises.readFile(file), { level: 9 }) })
    body = zipped.get(file).body
    head['Content-Encoding'] = 'gzip'
  } else body = await fs.promises.readFile(file)
  res.writeHead(200, { ...head, 'Content-Length': body.length })
  res.end(req.method === 'HEAD' ? undefined : body)
}

// 手机断网重连后会补发写操作（web/m/outbox.js），可能有的其实已经收到过：同一个编号只做一次，再来就把上次的回答原样给它。
// 记在数据目录的 phone-ops.json，只留最近 500 个
const OPS_MAX = 500, doing = new Set()
const opsDone = () => store.load(null, 'phone-ops', {})
function rememberOp(op, body) {
  const all = opsDone()
  all[op] = body.length < 20000 ? body : '{"ok":true}'
  const keys = Object.keys(all)
  for (const k of keys.slice(0, Math.max(0, keys.length - OPS_MAX))) delete all[k]
  store.save(null, 'phone-ops', all)
}

/** 接口返回的 JSON / 脚本：1KB 以上就压缩。书、封面走 sendFile，不经过这里 */
function wrapSend(req, res, proto, op) {
  const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  if (!gzip && !op) return
  res.send = function (body) {
    delete res.send
    if (op && typeof body === 'string' && res.statusCode < 300) rememberOp(op, body)
    if (!gzip) return proto.send.call(res, body)
    if (typeof body !== 'string' || body.length < 1024 || res.getHeader('Content-Encoding')) return proto.send.call(res, body)
    if (!res.getHeader('Content-Type')) res.type('html')
    res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' })
    return proto.send.call(res, zlib.gzipSync(body))
  }
}

/** 手机页面要用到的几项设置（完整的设置不给） */
export function phonePrefs(newSince) {
  const s = getSettings()
  return { colors: s.highlightColors ?? [], newMark: !!s.newMark?.enabled, newSince }
}

export function createGate({ app, root, mainPort, token }) {
  const want = Buffer.from(token)
  const server = http.createServer((req, res) => {
    const got = Buffer.from(String(req.headers['x-ccreader-remote'] ?? ''))
    if (got.length !== want.length || !timingSafeEqual(got, want)) return res.writeHead(403).end()
    const { method } = req
    const [pathname, query = ''] = req.url.split('?')
    // 别的网页借手机浏览器发来的写请求
    const origin = req.headers.origin
    if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) return res.writeHead(403).end()
    if (method === 'GET' || method === 'HEAD') {
      if (pathname === '/' || pathname === '/m') return res.writeHead(302, { Location: '/m/' }).end()
      const file = staticFile(root, pathname)
      if (file) return void sendStatic(req, res, file).catch(e => { recordError('remote', e, { where: pathname }); if (!res.headersSent) res.writeHead(500); res.end() })
    }
    // client=channel 是伴读程序用的（会被当成 Claude 在线），手机不能带
    if (!apiAllowed(method, pathname) || (pathname === '/api/events' && query)) return res.writeHead(404).end()
    delete req.headers['x-ccreader-remote']
    delete req.headers.origin
    req.headers.host = `127.0.0.1:${mainPort}`
    // 断网时写的、现在才补发：换算成写下时的时间（用「多久以前」而不是手机上的钟点，两边的钟不准也没关系）
    const age = Number(req.headers['x-op-age'])
    if (age >= 1000 && age < 365 * 86400000) req.writtenAt = new Date(Date.now() - age).toISOString()
    const op = method !== 'GET' && method !== 'HEAD' && /^[\w-]{8,64}$/.test(req.headers['x-op-id'] ?? '') ? req.headers['x-op-id'] : null
    if (op) {
      const had = Object.hasOwn(opsDone(), op) ? opsDone()[op] : null
      if (had != null) { req.resume(); return void res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(had) }
      if (doing.has(op)) return void res.writeHead(503).end()   // 上一次还没做完：让它过会儿再来
      doing.add(op)
      res.on('close', () => doing.delete(op))
    }
    wrapSend(req, res, app.response, op)
    app(req, res)
  })
  server.keepAliveTimeout = 125000   // 比连接程序那边的 90 秒长：空闲连接由它先关，不然它会往刚关掉的连接上发，变成 502
  return server
}

// ---------- 连接程序 ----------

const EXE = process.platform === 'win32' ? 'ccreader-remote.exe' : 'ccreader-remote'
const stateDir = () => process.env.MOREAD_REMOTE_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local/share'), 'ccreader-remote')
// 测试环境默认不连：不然测试用的数据副本会顶着真的设备名连出去
const testEnv = () => !!(process.env.MOREAD_DATA_DIR || process.env.MOREAD_PORT) && !process.env.MOREAD_REMOTE_DIR

let ctx = null, gate = null, child = null, retry = null, fails = 0
let state = { state: 'off' }   // off | missing | starting | login（url） | ready（url、ip） | error（message）
const set = s => { state = s; events.emit('change', { type: 'remote' }) }
// MOREAD_TEST_REMOTE：测试用，换成假的连接程序（.mjs，用当前 node 跑）
const exePath = () => process.env.MOREAD_TEST_REMOTE || path.join(ctx.root, 'remote', EXE)

export const remoteStatus = () => ({ ...state, enabled: !!getSettings().remote?.enabled, installed: !!ctx && fs.existsSync(exePath()) })

function stop() {
  clearTimeout(retry); retry = null
  const c = child; child = null
  c?.stdin.end()
  gate?.close(); gate?.closeAllConnections?.(); gate = null
}

function start() {
  stop()
  if (!fs.existsSync(exePath())) return set({ state: 'missing' })
  set({ state: 'starting' })
  const token = randomBytes(24).toString('hex')
  const g = gate = createGate({ ...ctx, token })
  g.on('error', e => { recordError('remote', e, { where: 'gate' }); if (gate === g) { stop(); set({ state: 'error', message: e.message }) } })
  g.listen(0, '127.0.0.1', () => {
    if (gate !== g) return
    const exe = exePath(), args = ['-dir', stateDir(), '-target', `http://127.0.0.1:${g.address().port}`]
    const [cmd, argv] = exe.endsWith('.mjs') ? [process.execPath, [exe, ...args]] : [exe, args]
    const c = child = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, CCREADER_REMOTE_TOKEN: token } })
    let buf = '', lastError = ''
    c.stdin.on('error', () => {})
    c.stdout.setEncoding('utf8').on('data', d => {
      buf += d
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let e
        try { e = JSON.parse(buf.slice(0, i)) } catch { continue }
        if (child !== c) continue
        if (e.type === 'login') set({ state: 'login', url: e.url })
        else if (e.type === 'ready') { fails = 0; set({ state: 'ready', url: `http://${e.dns.split('.')[0]}/`, ip: `http://${e.ips.find(x => x.includes('.')) ?? e.dns}/` }) }
        else if (e.type === 'error') lastError = e.message
      }
    })
    const gone = why => {
      if (child !== c) return
      stop()
      set({ state: 'error', message: why })
      if (++fails <= 5) retry = setTimeout(start, Math.min(60000, 3000 * 2 ** fails))
    }
    c.on('error', e => gone(e.message))
    c.on('exit', code => gone(lastError || `exit ${code}`))
  })
}

/** 按设置里的开关启动 / 停止。没装连接程序时只标成 missing，不影响阅读器 */
export function syncRemote(init) {
  if (init) ctx = init
  const on = !!getSettings().remote?.enabled && !testEnv()
  if (on && !child && !gate) { fails = 0; start() }
  else if (!on && (child || gate || retry || state.state !== 'off')) { stop(); set({ state: 'off' }) }
}
process.on('exit', () => { try { child?.stdin.end() } catch {} })
