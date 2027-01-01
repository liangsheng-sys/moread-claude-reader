// 手机阅读：另开一个只给手机用的入口，再由 remote/ 里的连接程序（内嵌 Tailscale）接进来。
// 主服务（8848）照旧只给本机用。这个入口：
// - 只放行下面白名单里的地址，其余一律 404：MCP、关机、更新、设置、加书删书都不在里面；
// - 只认带口令的请求。口令每次启动随机生成，只交给连接程序，本机的网页和别的程序打不开它；
// - 文字内容压缩后再发，省手机流量。
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import zlib from 'node:zlib'
import { dismissDoor } from './door.js'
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
  rule('POST', `${B}/(progress|selection|annotations|ask|bookmarks|comic-ocr)`),
  rule('GET', '/api/lang/lookup'),
  rule('POST', '/api/vocab'),
  rule('PATCH DELETE', `${B}/annotations/${ID}`),
  rule('POST', `${B}/annotations/${ID}/(seen|replies|restore)`),
  rule('GET POST', `${B}/annotations/${ID}/guests`),
  rule('PATCH DELETE', `${B}/bookmarks/${ID}`),
  rule('GET', '/api/(status|events|lists|m/prefs)'),
  rule('POST', '/api/errors'),
  rule('GET POST', '/api/group'),
  rule('GET', '/api/room'),                // 双伴读的公共记录，只读
  rule('GET', '/api/host'),                // 阅读器、伴读开着没有
  rule('POST', '/api/(host|companion)/(start|stop|launch)'),   // 开关阅读器、伴读：不接受任何参数，只能按电脑上的设置来
  rule('GET', '/locales/[\\w-]+\\.js'),
]
const SHARED = new Set(['theme.js', 'i18n.js', 'model-label.js', 'style.css', 'icons.js', 'anchor.js', 'events.js', 'new-marks.js', 'tag-color.js', 'epub-view.js', 'pdf-view.js', 'favicon.svg'])
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', apk: 'application/vnd.android.package-archive' }

export const apiAllowed = (method, pathname) => API.some(([m, re]) => m.has(method === 'HEAD' ? 'GET' : method) && re.test(pathname))

/** 手机能取的程序文件 → 磁盘路径；不在范围内返回 null */
export function staticFile(root, pathname) {
  if (!/^\/[\w./-]*$/.test(pathname) || pathname.includes('..')) return null
  if (pathname === '/m/' || pathname === '/m/index.html') return path.join(root, 'web/m/index.html')
  if (pathname === '/app') return path.join(root, 'web/m/app.html')   // 扫码装应用的那一页
  if (pathname === '/app.apk') return path.join(root, 'phone/ccreader.apk')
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
  const head = { ETag: tag, 'Cache-Control': 'no-cache', 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...(ext === 'apk' && { 'Content-Disposition': 'attachment; filename="ccreader.apk"' }), ...(text && { Vary: 'Accept-Encoding' }) }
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

/** 随阅读器附带的安装包是第几版（phone/build.mjs 打包时写下）；没有就是 0 */
const appVersion = () => { try { return ctx && fs.existsSync(path.join(ctx.root, 'phone/ccreader.apk')) ? JSON.parse(fs.readFileSync(path.join(ctx.root, 'phone/ccreader.json'), 'utf8')).version : 0 } catch { return 0 } }

/** 手机页面要用到的几项设置（完整的设置不给） */
export function phonePrefs(newSince) {
  const s = getSettings()
  return { colors: s.highlightColors ?? [], newMark: s.newMark ?? { enabled: false }, newSince, batchDivider: s.annotationBatch?.sidebarDivider !== false, tags: s.tags ?? {}, app: appVersion() }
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
    // 开关都不接受参数；只有启动伴读可以带一个 { backend }，用谁由主服务核对（只认 claude / agy，双伴读开着时还有 both）
    if (/^\/api\/(host|companion)\//.test(pathname)) { if (query || Number(req.headers['content-length'] ?? 0) > (pathname === '/api/companion/launch' ? 32 : 2) || req.headers['transfer-encoding']) return res.writeHead(400).end() }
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

const stateDir = () => process.env.MOREAD_REMOTE_DIR || path.join(process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.env.LOCALAPPDATA || path.join(os.homedir(), '.local/share'), 'ccreader-remote')
// 测试环境默认不连：不然测试用的数据副本会顶着真的设备名连出去
const testEnv = () => !!(process.env.MOREAD_DATA_DIR || process.env.MOREAD_PORT) && !process.env.MOREAD_REMOTE_DIR

let ctx = null, gate = null, child = null, retry = null, fails = 0, download = null
let state = { state: 'off' }   // off | missing | download（n、size） | starting | login（url） | ready（url、ip） | error（message）
const set = s => { state = s; events.emit('change', { type: 'remote' }) }
// 连接程序不随仓库分发（压缩后 9 MB，会让所有人的更新变慢），打开开关时才按 remote/release.json 下载，核对指纹后放进状态目录。
// 自己编译的（remote/build.mjs）也认：指纹对得上就拿来用，不用下载。
// MOREAD_TEST_REMOTE：测试用，换成假的连接程序（.mjs，用当前 node 跑）；MOREAD_TEST_RELEASE：换掉 release.json
export function connectorRelease(manifest, platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return manifest?.file ? manifest : null
  if (platform !== 'darwin') return null
  const goArch = arch === 'x64' ? 'amd64' : arch === 'arm64' ? arch : null
  const item = goArch && manifest?.darwin?.[goArch]
  return item && item.file === 'ccreader-remote-darwin-' + goArch ? item : null
}
function release() {
  try {
    const testFile = process.env.MOREAD_TEST_RELEASE
    const manifest = JSON.parse(fs.readFileSync(testFile || path.join(ctx.root, 'remote/release.json'), 'utf8'))
    return testFile && !manifest.darwin ? manifest : connectorRelease(manifest)
  } catch { return null }
}
export const hasPhoneConnector = () => !!process.env.MOREAD_TEST_REMOTE || !!release()
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const matches = (file, rel) => {
  try {
    if (!fs.lstatSync(file).isFile() || sha256(file) !== rel.sha256) return false
    if (process.platform === 'darwin') {
      try { fs.accessSync(file, fs.constants.X_OK) } catch { fs.chmodSync(file, 0o700) }
    }
    return true
  } catch { return false }
}
function findExe() {
  if (process.env.MOREAD_TEST_REMOTE) return process.env.MOREAD_TEST_REMOTE
  const rel = release()
  if (!rel) return null
  const mine = path.join(stateDir(), 'bin', rel.file)
  if (matches(mine, rel)) return mine
  const built = path.join(ctx.root, 'remote', rel.file)
  return matches(built, rel) ? built : null
}

async function downloadExe(rel, signal) {
  const dir = path.join(stateDir(), 'bin'), tmp = path.join(dir, `dl-${randomBytes(4).toString('hex')}`)
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 })
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    try {
      // 一分钟没有新数据就算断了
      const stall = new AbortController()
      let timer = setTimeout(() => stall.abort(), 60000), n = 0, shown = 0
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(), 60000) }
      try {
        const both = AbortSignal.any([signal, stall.signal])
        const res = await fetch(rel.url, { signal: both })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const count = new Transform({ transform(d, _, cb) { n += d.length; alive(); if (n - shown > 300000) { shown = n; state = { state: 'download', n, size: rel.size } } cb(null, d) } })
        await pipeline(Readable.fromWeb(res.body), count, fs.createWriteStream(tmp), { signal: both })
      } finally { clearTimeout(timer) }
    } catch (e) {
      if (signal.aborted || process.platform !== 'win32') throw e
      // 直连不通：很多人的代理只设在系统里，Node 不认，PowerShell 认
      await new Promise((resolve, reject) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing -Uri $env:CCR_URL -OutFile $env:CCR_OUT"],
        { signal, windowsHide: true, timeout: 20 * 60000, env: { ...process.env, CCR_URL: rel.url, CCR_OUT: tmp } }, err => err ? reject(e) : resolve()))
    }
    const body = zlib.gunzipSync(fs.readFileSync(tmp), { maxOutputLength: 200 << 20 })
    if (createHash('sha256').update(body).digest('hex') !== rel.sha256) throw new Error('下载的文件不完整')
    if (signal.aborted) return
    fs.writeFileSync(tmp, body)
    if (process.platform === 'darwin') fs.chmodSync(tmp, 0o700)
    const to = path.join(dir, rel.file)
    // 旧的可能还没退干净，删不掉就先挪开
    try { fs.rmSync(to, { force: true }) } catch { fs.renameSync(to, path.join(dir, `old-${Date.now()}`)) }
    fs.renameSync(tmp, to)
    for (const f of fs.readdirSync(dir)) if (/^(old|dl)-/.test(f)) try { fs.rmSync(path.join(dir, f)) } catch {}
  } finally { try { fs.rmSync(tmp, { force: true }) } catch {} }
}

export const remoteStatus = () => ({ ...state, enabled: !!getSettings().remote?.enabled, app: appVersion() })

function stop() {
  clearTimeout(retry); retry = null
  download?.abort(); download = null
  const c = child; child = null
  if (c) {
    c.stdin.end()
    if (process.platform === 'darwin') {
      const timer = setTimeout(() => { if (c.exitCode == null && !c.signalCode) c.kill('SIGKILL') }, 5000)
      timer.unref()
      c.once('close', () => clearTimeout(timer))
    }
  }
  gate?.close(); gate?.closeAllConnections?.(); gate = null
}

function start() {
  stop()
  const exe = findExe()
  if (!exe) {
    const rel = release()
    if (!rel) return set({ state: 'missing' })
    const mine = download = new AbortController()
    set({ state: 'download', n: 0, size: rel.size })
    return void downloadExe(rel, mine.signal).then(() => { if (download === mine) { download = null; fails = 0; if (findExe()) start(); else set({ state: 'error', message: '连接程序不见了，可能被杀毒软件拦下了', kind: 'download' }) } }, e => {
      if (download !== mine) return
      download = null
      recordError('remote', e, { where: 'download' })
      set({ state: 'error', kind: 'download', message: e.cause?.code || e.message })
      retry = setTimeout(start, Math.min(30 * 60000, 60000 * 2 ** fails++))   // 人可能不在电脑前：隔一阵自己再试
    })
  }
  set({ state: 'starting' })
  const token = randomBytes(24).toString('hex')
  const g = gate = createGate({ ...ctx, token })
  g.on('error', e => { recordError('remote', e, { where: 'gate' }); if (gate === g) { stop(); set({ state: 'error', message: e.message }) } })
  g.listen(0, '127.0.0.1', async () => {
    if (!ctx.door) await dismissDoor()   // 看门程序放开了连接程序才能接手
    if (gate !== g) return
    const args = ['-dir', stateDir(), '-target', `http://127.0.0.1:${g.address().port}`]
    const [cmd, argv] = exe.endsWith('.mjs') ? [process.execPath, [exe, ...args]] : [exe, args]
    let c
    try { c = child = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, CCREADER_REMOTE_TOKEN: token } }) } catch (e) {
      // 文件坏了、被系统或杀毒软件拦下时会直接抛错：不能连累整个阅读器
      recordError('remote', e, { where: 'spawn' })
      stop()
      return set({ state: 'error', message: e.message })
    }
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
  if (on && !child && !gate && !download) { fails = 0; start() }
  else if (!on && (child || gate || download || retry || state.state !== 'off')) { stop(); set({ state: 'off' }) }
}
/** 看门程序离开前：放开连接程序，等它退干净 */
export async function closeRemote() {
  const c = child
  const gone = c && c.exitCode == null ? new Promise(r => { c.once('exit', r); setTimeout(() => { c.kill(); r() }, 5000).unref() }) : null
  stop()
  await gone
}
/** 设置页的「重试」 */
export function retryRemote() { if (getSettings().remote?.enabled && !testEnv() && state.state === 'error') { fails = 0; start() } }
process.on('exit', () => { try { child?.stdin.end() } catch {} })
