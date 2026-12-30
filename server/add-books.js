// 加书任务（1.8）：「选择文件…」由服务端弹出 Windows 原生选文件窗口，拿到路径后直接在本机复制（和资源管理器一样快）；
// 拖进页面的文件仍走上传。两种都登记在这里的任务列表里，经 /api/events 推送（type: 'add'），任何页面都能看进度，
// 离开页面不中断，每个文件可取消。复制 / 上传没完时挂起新书的解析和建索引（library.js 的 holdProcessing），
// 全部加完再扫描一次统一排队。
//
// 安全：复制的源路径只来自选文件窗口（服务端自己弹的），浏览器传不进来任意路径；目标按 categoryDir / safeSegment / freeName
// 的规则放进书库；先写 .part 再改名，同名同大小跳过、同名不同大小加序号（和上传一样）。
//
// 测试开关：MOREAD_TEST_ADD_PATHS（不真弹窗，用 | 分隔的路径当作选中的文件；写 - 当作用户取消；@文件 = 每次从这个文件读）、
// MOREAD_TEST_COPY_DELAY（复制时每块之后等的毫秒数）、MOREAD_TEST_COPY_CHUNK（每块字节数）、MOREAD_TEST_ADD_GRACE（加完后等多久再放开解析，毫秒）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import express from 'express'
import { checkComic, BOOK_EXT, getLibraryDir, holdProcessing, processingHeld, releaseProcessing, scan } from './library.js'
import { categoryDir, freeName, maxUploadBytes, safeSegment } from './library-ops.js'
import { events } from './store.js'
import { recordError } from './errors.js'
import { T } from './i18n.js'

const ACTIVE = new Set(['queued', 'copying', 'uploading'])
const KEEP = 200                  // 列表里最多留多少条（做完的先丢最早的）
const PART = /^\.(upload|add)-(\d+)-.+\.part$/
const grace = () => Number(process.env.MOREAD_TEST_ADD_GRACE ?? 3000)

const items = []
let nextId = 1
const isActive = it => ACTIVE.has(it.state)
const pub = it => ({ id: it.id, kind: it.kind, name: it.name, size: it.size, done: it.done, state: it.state, error: it.error ?? null, finalName: it.finalName ?? null, category: it.category, client: it.client ?? null })
export const addItems = () => items.map(pub)
export const addActive = () => items.some(isActive)

// ---------- 推送：状态变化立刻推，进度最多每 250ms 推一次 ----------
let emitTimer = null
function emitNow() {
  clearTimeout(emitTimer); emitTimer = null
  events.emit('change', { type: 'add', items: addItems(), active: addActive() })
}
function emitSoon() { if (!emitTimer) emitTimer = setTimeout(emitNow, 250) }

// ---------- 加书期间挂起解析 ----------
let releaseTimer = null
function syncHold() {
  if (addActive()) {
    clearTimeout(releaseTimer); releaseTimer = null
    holdProcessing('add')
    return
  }
  if (releaseTimer || !processingHeld()) return
  // 拖进来的几本是一本一本上传的，两本之间有个空档：等一会儿没有新的再放开
  releaseTimer = setTimeout(() => {
    releaseTimer = null
    if (addActive()) return
    try { scan() } catch (e) { console.error(e); recordError('library', e, { where: 'add-scan' }) }
    releaseProcessing('add')
  }, grace())
}

function add(it) {
  items.push(it)
  while (items.length > KEEP) { const i = items.findIndex(x => !isActive(x)); if (i < 0) break; items.splice(i, 1) }
  syncHold()
  emitNow()
  return it
}
function finish(it, state, error) {
  it.state = state
  if (error) it.error = error
  delete it.abort; delete it.req
  syncHold()
  emitNow()
}

/** 把写好的 .part 放到位：同名同大小 → 跳过；同名不同大小 → 加序号。返回 'exists' | 'added' | 'renamed'。 */
async function place(it, dir, tmp) {
  if (/\.(?:cb[rz]|zip)$/i.test(it.name)) {
    await checkComic(tmp, it.name)
    if (it.cancelling) throw new Error('cancelled')
  }
  const size = fs.statSync(tmp).size
  const target = path.join(dir, it.name)
  if (fs.existsSync(target) && fs.statSync(target).size === size) {
    fs.rmSync(tmp, { force: true })
    it.finalName = it.name
    return 'exists'
  }
  const finalName = freeName(dir, it.name)
  fs.renameSync(tmp, path.join(dir, finalName))
  it.finalName = finalName
  // 马上扫描一次，书就出现在书库里（解析被挂起，排着队等全部加完）
  try { scan() } catch (e) { console.error(e); recordError('library', e, { where: 'add-scan' }) }
  return finalName === it.name ? 'added' : 'renamed'
}

// 中断后要等写入流真正关掉再删 .part：流还没打开就被中断时，它会在之后才建出文件（Windows 上开着的文件也删不掉）
const closed = ws => ws.closed ? null : new Promise(r => { ws.once('close', r); setTimeout(r, 5000) })
async function dropPart(ws, tmp) {
  await closed(ws)
  try { fs.rmSync(tmp, { force: true }) } catch (e) { console.error(`[书库] 删不掉临时文件 ${tmp}：${e.message}`) }   // i18n-ignore
}

const partName = kind => `.${kind}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.part`

// ---------- 本机复制（一次一个） ----------
let copying = false
async function pumpCopy() {
  if (copying) return
  copying = true
  try {
    for (;;) {
      const it = items.find(x => x.kind === 'copy' && x.state === 'queued')
      if (!it) break
      await copyOne(it).catch(e => { console.error(e); finish(it, 'failed', T('复制失败：{reason}', { reason: e.message })) })
    }
  } finally { copying = false; syncHold() }
}

async function copyOne(it) {
  const dir = categoryDir(it.category)
  if (!dir) return finish(it, 'failed', T('分类不存在'))
  let st
  try { st = fs.statSync(it.src) } catch (e) { return finish(it, 'failed', T('读不到这个文件：{reason}', { reason: e.code ?? e.message })) }
  if (!st.isFile()) return finish(it, 'failed', T('读不到这个文件：{reason}', { reason: 'not a file' }))
  it.size = st.size
  // 同名同大小：不用复制
  const target = path.join(dir, it.name)
  try { if (fs.statSync(target).size === st.size) { it.finalName = it.name; return finish(it, 'exists') } } catch {}
  const tmp = path.join(dir, partName('add'))
  const ac = new AbortController()
  it.abort = () => ac.abort()
  it.state = 'copying'
  emitNow()
  const delay = Number(process.env.MOREAD_TEST_COPY_DELAY) || 0
  const counter = new Transform({
    transform(chunk, enc, cb) {
      it.done += chunk.length
      emitSoon()
      if (delay) setTimeout(() => cb(null, chunk), delay); else cb(null, chunk)
    },
  })
  const ws = fs.createWriteStream(tmp)
  try {
    await pipeline(fs.createReadStream(it.src, { highWaterMark: Number(process.env.MOREAD_TEST_COPY_CHUNK) || 1 << 20 }), counter, ws, { signal: ac.signal })
    if (it.cancelling) throw new Error('cancelled')
    // 复制期间源文件被改过（还在下载、同步软件在写）：复制到的可能前后不是一份，不收
    const now = fs.statSync(it.src)
    if (now.size !== st.size || now.mtimeMs !== st.mtimeMs || fs.statSync(tmp).size !== st.size) throw Object.assign(new Error('changed'), { changed: true })
    finish(it, await place(it, dir, tmp))
  } catch (e) {
    await dropPart(ws, tmp)
    if (it.cancelling || ac.signal.aborted) finish(it, 'cancelled')
    else finish(it, 'failed', e.changed ? T('复制时原文件变了（可能还在下载或同步），等它写完再加一次') : T('复制失败：{reason}', { reason: e.code ?? e.message }))
  }
}

/** 把选中的本机文件排进复制队列。paths 只能来自 pickFiles()。 */
function queueCopies(paths, category) {
  const out = []
  for (const src of paths) {
    const name = path.basename(src)
    const it = { id: String(nextId++), kind: 'copy', src, name, size: 0, done: 0, state: 'queued', category }
    try { it.size = fs.statSync(src).size } catch {}
    if (!BOOK_EXT.test(name)) { it.state = 'failed'; it.error = T('不支持的格式') }
    else if (!safeSegment(name)) { it.state = 'failed'; it.error = T('文件名不合法') }
    out.push(add(it))
  }
  pumpCopy()
  return out
}

// ---------- 原生选文件窗口 ----------
const PICK_SCRIPT = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class MoreadFg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
# powershell 没声明支持屏幕缩放，缩放不是 100% 时窗口会被系统拉大、字发糊。必须在建任何窗口之前声明；旧系统没有前一个函数 i18n-ignore
try { $dpi = [MoreadFg]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { $dpi = $false }
if (-not $dpi) { [void][MoreadFg]::SetProcessDPIAware() }
[System.Windows.Forms.Application]::EnableVisualStyles()
# 不可见的置顶小窗当对话框的主人：对话框跟着置顶，不会被浏览器挡住 i18n-ignore
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.StartPosition = 'Manual'
$owner.Size = New-Object System.Drawing.Size(1, 1)
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$owner.Location = New-Object System.Drawing.Point([int]($wa.X + $wa.Width / 2), [int]($wa.Y + $wa.Height / 3))
$owner.Opacity = 0
$owner.Show()
# 后台进程默认抢不到前台：按一下 Alt（不产生字符）解开前台锁，再把自己设成前台，这样对话框能直接接收键盘 i18n-ignore
[MoreadFg]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[MoreadFg]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[void][MoreadFg]::SetForegroundWindow($owner.Handle)
$owner.Activate()
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Multiselect = $true
$d.Title = $env:MOREAD_PICK_TITLE
$d.Filter = $env:MOREAD_PICK_FILTER
$d.RestoreDirectory = $true
if ($env:MOREAD_PICK_DIR) { $d.InitialDirectory = $env:MOREAD_PICK_DIR }
$r = $d.ShowDialog($owner)
$owner.Close()
if ($r -eq [System.Windows.Forms.DialogResult]::OK) { foreach ($f in $d.FileNames) { [Console]::Out.WriteLine('F ' + $f) } } else { [Console]::Out.WriteLine('CANCEL') }
`
const EXT_LIST = '*.pdf;*.epub;*.txt;*.md;*.markdown;*.mobi;*.azw3;*.azw;*.fb2;*.fbz;*.cbz;*.cbr;*.zip'
let picking = false
let lastDir = ''   // 上次选文件的文件夹；第一次从「下载」开始
const startDir = () => [lastDir, path.join(os.homedir(), 'Downloads')].find(d => d && fs.existsSync(d)) ?? ''

/** 弹出选文件窗口，返回选中的绝对路径（用户取消返回 []）。 */
function pickFiles() {
  const fake = process.env.MOREAD_TEST_ADD_PATHS
  if (fake) {
    // @文件：每次选文件时读这个文件（自检脚本在两次选文件之间改它）
    const v = fake.startsWith('@') ? fs.readFileSync(fake.slice(1), 'utf8').trim() : fake
    return Promise.resolve(v === '-' ? [] : v.split(/[|\n]/).map(x => x.trim()).filter(Boolean))
  }
  return new Promise((resolve, reject) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(PICK_SCRIPT, 'utf16le').toString('base64')], {
      env: { ...process.env, MOREAD_PICK_TITLE: T('选择要加进书库的书'), MOREAD_PICK_FILTER: `${T('电子书')}|${EXT_LIST}|${T('所有文件')}|*.*`, MOREAD_PICK_DIR: startDir() },
      windowsHide: true,
    })
    let out = '', err = ''
    ps.stdout.on('data', d => { out += d })
    ps.stderr.on('data', d => { err += d })
    ps.on('error', reject)
    ps.on('close', code => {
      const files = [...out.matchAll(/^F (.+?)\r?$/gm)].map(m => m[1])
      if (files.length) lastDir = path.dirname(files[0])
      if (files.length || /^CANCEL/m.test(out)) resolve(files)
      else reject(new Error(err.trim().split('\n')[0] || `powershell ${code}`))
    })
  })
}

// ---------- 取消 / 清理 ----------
function cancel(it) {
  if (!isActive(it)) return false
  if (it.state === 'queued') { finish(it, 'cancelled'); return true }
  // 复制 / 上传中：先标记，等那边删完 .part 再记为已取消（这之前仍算进行中）
  it.cancelling = true
  it.abort?.()          // 复制中：中断流，copyOne 里删 .part
  it.req?.destroy()     // 上传中：断开请求，上传那边删 .part
  emitNow()
  return true
}

/** 服务启动时删掉上次没写完的 .part（写它的进程已经不在了）。 */
export function cleanStaleParts() {
  const alive = pid => { if (pid === process.pid) return false; try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
  let n = 0
  const walk = dir => {
    let ents = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else {
        const m = e.isFile() && PART.exec(e.name)
        if (m && !alive(Number(m[2]))) { try { fs.rmSync(full, { force: true }); n++ } catch {} }
      }
    }
  }
  walk(getLibraryDir())
  if (n) console.log(`[书库] 清掉了 ${n} 个上次没加完的临时文件`)   // i18n-ignore
  return n
}

export function addBooksRouter() {
  const r = express.Router()

  r.get('/api/library/add', (req, res) => res.json({ items: addItems(), active: addActive(), held: processingHeld() }))

  // 弹出选文件窗口；选好后服务端直接复制。等窗口关掉才返回
  r.post('/api/library/add/pick', express.json(), async (req, res) => {
    const category = String(req.body?.category ?? '')
    if (!categoryDir(category)) return res.status(400).json({ error: T('分类不存在') })
    if (process.platform !== 'win32' && !process.env.MOREAD_TEST_ADD_PATHS) return res.status(400).json({ error: T('只有 Windows 上能这样选文件'), fallback: true })
    if (picking) return res.status(409).json({ error: T('选文件的窗口已经开着了，可能在别的窗口后面'), busy: true })
    picking = true
    let paths
    try { paths = await pickFiles() } catch (e) {
      recordError('library', e, { where: 'pick' })
      return res.status(500).json({ error: T('打不开选文件窗口：{reason}', { reason: e.message }), fallback: true })
    } finally { picking = false }
    const ok = paths.filter(p => path.isAbsolute(p))
    res.json({ picked: ok.length, items: queueCopies(ok, category).map(pub) })
  })

  r.post('/api/library/add/cancel', express.json(), (req, res) => {
    const id = req.body?.id == null ? null : String(req.body.id)
    let n = 0
    for (const it of items) if ((id == null || it.id === id) && cancel(it)) n++
    res.json({ cancelled: n })
  })

  r.post('/api/library/add/clear', (req, res) => {
    for (let i = items.length - 1; i >= 0; i--) if (!isActive(items[i])) items.splice(i, 1)
    emitNow()
    res.json({ items: addItems() })
  })

  // 上传（拖进页面的文件）：请求体就是文件本身（application/octet-stream），文件名、分类放在查询参数里；边收边写，不整个读进内存
  r.post('/api/library/upload', async (req, res) => {
    const name = String(req.query.name ?? '')
    if (!safeSegment(name)) return res.status(400).json({ error: T('文件名不合法') })
    if (!BOOK_EXT.test(name)) return res.status(400).json({ error: T('不支持的格式') })
    const category = String(req.query.category ?? '')
    const dir = categoryDir(category)
    if (!dir) return res.status(400).json({ error: T('分类不存在') })
    const limit = maxUploadBytes()
    const tooBig = () => T('文件太大（超过 {n} MB）', { n: Math.round(limit / 1048576) })
    if (Number(req.headers['content-length']) > limit) return res.status(413).json({ error: tooBig() })
    const it = add({ id: String(nextId++), kind: 'upload', name, size: Number(req.headers['content-length']) || 0, done: 0, state: 'uploading', category, req, client: String(req.query.client ?? '').slice(0, 40) || null })
    res.set('X-Add-Id', it.id)
    let received = 0
    const cap = new Transform({ transform(chunk, enc, cb) { received += chunk.length; it.done = received; emitSoon(); cb(received > limit ? Object.assign(new Error('too large'), { tooLarge: true }) : null, chunk) } })
    const tmp = path.join(dir, partName('upload'))
    const ws = fs.createWriteStream(tmp)
    try {
      await pipeline(req, cap, ws)
      if (req.aborted || req.destroyed && !req.complete || it.cancelling) throw new Error('aborted')
      const status = await place(it, dir, tmp)
      finish(it, status)
      res.json({ status, name: it.finalName, id: it.id })
    } catch (e) {
      await dropPart(ws, tmp)
      if (e.tooLarge) {
        finish(it, 'failed', tooBig())
        if (!res.headersSent) res.status(413).set('Connection', 'close').json({ error: tooBig(), id: it.id })
        return
      }
      if (it.cancelling || req.aborted || (req.destroyed && !req.complete)) { finish(it, 'cancelled'); if (!res.headersSent && !res.destroyed) res.status(499).json({ error: T('已取消'), id: it.id }); return }
      finish(it, 'failed', T('保存失败：{reason}', { reason: e.message }))
      if (!res.headersSent) res.status(500).json({ error: T('保存失败：{reason}', { reason: e.message }), id: it.id })
    }
  })
  return r
}
