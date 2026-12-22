// 扫描页的阅读顺序手动调整（阅读器「调整这一页的文字顺序」）。
// 本机识别出的文字块按位置自动排序，图上的装饰字、图注、分栏有时会插进正文。用户可以：
//   - 自己排：给块重新排顺序、把装饰字之类标成「不是正文」（不进正文，但仍留在页面文字层的末尾，能选中复制）；
//   - 请 Claude 整理：服务端开一个独立的一次性 `claude -p` 会话（不连伴读、不读项目配置），看页面图片和块列表，
//     只回 JSON；结果作为「建议」放进编辑界面，用户点保存才生效。
// 保存后这一页的正文（read_book_section、检索分块）和文字层都按新顺序；这一页上的划线能对上的换成新引文，
// 对不上的原样保留并标出来，改之前备份 annotations。数据在 data/books/<id>/ocr-order.json（格式见 ocr.js）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import express from 'express'
import { getBook, refreshOcrText } from './library.js'
import { loadOcr, loadOrders, manualFor, ocrStatus, pageSig, saveOrders } from './ocr.js'
import { autoBlocks, layoutPage, remapForOrder, usableLines } from './ocr-layout.js'
import { renderPdfPage } from './render.js'
import { loadConfig } from './config.js'
import { recordError } from './errors.js'
import * as store from './store.js'
import { T } from './i18n.js'

const settings = () => ({ command: 'claude', model: 'sonnet', timeoutSec: 240, ...(loadConfig().ocrOrder ?? {}) })

function pageOf(id, page) {
  const ocr = loadOcr(id)
  const raw = ocr?.pages?.[page]
  if (!raw) throw Object.assign(new Error(T('这一页不是本机识别出的文字，没有可调整的顺序')), { status: 404 })
  return raw
}
const usableSet = raw => new Set(usableLines(raw).map(l => raw.indexOf(l)))

/** 编辑界面要的数据。 */
export async function editorData(id, page) {
  const raw = pageOf(id, page)
  const orders = loadOrders(id)
  const saved = orders.pages[page] ?? null
  const manual = manualFor(orders, page, raw)
  const ok = usableSet(raw)
  return {
    page,
    lines: raw.map((l, i) => ok.has(i) ? { i, t: l.t, b: l.b } : null).filter(Boolean),
    auto: autoBlocks(raw),
    manual: manual && { blocks: manual.blocks, aside: manual.aside, by: manual.by, at: manual.at },
    // 存过手动顺序，但这一页后来重新识别过，行对不上了
    stale: !!saved && !manual,
    annotations: store.listAnnotations(id).filter(a => a.section === page).length,
    claude: await claudeAvailable(),
    job: jobView(id, page),
  }
}

function validate(raw, blocks, aside) {
  const ok = usableSet(raw)
  const seen = new Set()
  const check = i => {
    if (!Number.isInteger(i) || !ok.has(i)) throw Object.assign(new Error(T('行号不对：{i}', { i })), { status: 400 })
    if (seen.has(i)) throw Object.assign(new Error(T('第 {i} 行出现了两次', { i })), { status: 400 })
    seen.add(i)
  }
  if (!Array.isArray(blocks) || !Array.isArray(aside ?? [])) throw Object.assign(new Error(T('格式不对')), { status: 400 })
  const bs = blocks.map(b => Array.isArray(b) ? b : [b]).filter(b => b.length)
  bs.flat().forEach(check)
  ;(aside ?? []).forEach(check)
  if (seen.size !== ok.size) throw Object.assign(new Error(T('有文字块没排进去（每块要么在正文顺序里，要么标为不是正文）')), { status: 400 })
  return { blocks: bs, aside: [...(aside ?? [])] }
}

// 改划线前留一份原样备份（每本书最多留 20 份）
function backupAnnotations(id, list, page) {
  const dir = path.join(store.bookDir(id), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const name = `annotations-before-order-p${page}-${stamp}.json`
  fs.writeFileSync(path.join(dir, name), JSON.stringify(list))
  const old = fs.readdirSync(dir).filter(f => f.startsWith('annotations-before-order-')).sort()
  for (const f of old.slice(0, Math.max(0, old.length - 20))) fs.rmSync(path.join(dir, f), { force: true })
  return path.join('backups', name)
}

/**
 * 保存这一页的顺序（blocks 为 null 表示恢复自动顺序）。
 * 返回 { ok, annotations: { moved, shortened, lost, backup } }。
 */
export function saveOrder(id, page, { blocks, aside, by = 'me' } = {}) {
  const book = getBook(id)
  if (!book?.meta) throw Object.assign(new Error(T('书还在解析中')), { status: 409 })
  const st = ocrStatus(id)?.stage
  if (st === 'running' || st === 'queued') throw Object.assign(new Error(T('这本书正在识别文字，识别完再调整顺序')), { status: 409 })
  const raw = pageOf(id, page)
  const orders = loadOrders(id)
  const before = layoutPage(raw, manualFor(orders, page, raw))
  if (blocks == null) delete orders.pages[page]
  else {
    const m = validate(raw, blocks, aside)
    orders.pages[page] = { ...m, sig: pageSig(raw), by: by === 'claude' ? 'claude' : 'me', at: new Date().toISOString() }
  }
  const after = layoutPage(raw, manualFor(orders, page, raw))

  // 这一页上的划线跟着换引文
  const list = store.listAnnotations(id)
  const changes = []
  for (const a of list) {
    if (a.section !== page || !a.quote) continue
    const r = remapForOrder(before, after, a.quote)
    if (r.status === 'absent') continue
    if (r.status === 'lost') { if (!a.ocrUnmatched) changes.push([a, { ocrUnmatched: true }, 'lost']); continue }
    const patch = {}
    if (r.quote && r.quote !== a.quote) { patch.quote = r.quote; if (a.ocrQuote == null) patch.ocrQuote = a.quote }
    if (a.ocrUnmatched) patch.ocrUnmatched = undefined
    if (Object.keys(patch).length) changes.push([a, patch, r.status])
  }
  let backup = null
  if (changes.length) {
    store.flushAll()
    backup = backupAnnotations(id, list, page)
  }
  saveOrders(id, orders)
  for (const [a, patch] of changes) {
    for (const [k, v] of Object.entries(patch)) v === undefined ? delete a[k] : (a[k] = v)
  }
  if (changes.length) {
    store.save(id, 'annotations', list)
    store.flushAll()
    for (const [a] of changes) store.events.emit('change', { type: 'annotation', bookId: id, item: a, quiet: true })
  }
  refreshOcrText(id)
  const count = s => changes.filter(c => c[2] === s).length
  console.log(`[识别] 《${book.meta.title}》第 ${page} 页${blocks == null ? '恢复自动顺序' : '保存了手动顺序'}${changes.length ? `，${changes.length} 条划线跟着调整` : ''}`)
  return { ok: true, manual: blocks != null, annotations: { moved: count('moved') + count('same'), shortened: count('shortened'), lost: count('lost'), backup } }
}

// ---------- 请 Claude 整理：独立的一次性 claude -p 会话 ----------
// 和伴读完全分开：
//   - 工作目录是系统临时目录里新建的空文件夹（只放这一页的图片），不加载本项目的 .claude/settings.json（伴读 hook）、
//     .mcp.json（moread 工具）和 CLAUDE.md；
//   - --safe-mode：用户级的 CLAUDE.md、hook、MCP、插件、output style 也都不加载；--strict-mcp-config 再保险一次不连任何 MCP；
//   - --tools Read：只能读图，--permission-mode dontAsk：其它一律拒绝，不会卡在权限确认上；
//   - --no-session-persistence：不存会话，不会出现在伴读的 /resume 列表里，也不 --resume 任何会话。
// Windows 上 claude 常是 .cmd 包装脚本（设代理之类），和 companion.mjs 一样经 shell 调用；参数里没有空格和引号，
// 提示词走 stdin。

let avail = null // { at, value: { ok, reason?, version? } }
export function runShell(cmd, args, { input, timeoutMs, cwd } = {}) {
  const env = { ...process.env }
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'MCP_CONNECTION_NONBLOCKING']) delete env[k]
  const quoted = /\s/.test(cmd) && !/^".*"$/.test(cmd) ? `"${cmd}"` : cmd
  const child = process.platform === 'win32'
    ? spawn([quoted, ...args].join(' '), { cwd, env, shell: true, windowsHide: true })
    : spawn(cmd, args, { cwd, env })
  let out = '', err = '', timedOut = false
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { err = (err + d).slice(-4000) })
  const timer = setTimeout(() => { timedOut = true; killTree(child) }, timeoutMs ?? 30000)
  const done = new Promise(resolve => {
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: e.message, timedOut }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err, timedOut }) })
  })
  if (input != null) child.stdin.end(input, 'utf8')
  else child.stdin.end()
  return { child, done }
}
function killTree(child) {
  if (!child?.pid) return
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {})
  else child.kill()
}

/** Claude Code 能不能用：{ ok, reason? }。结果缓存一会儿（能用 5 分钟，不能用 30 秒）。 */
export async function claudeAvailable() {
  if (avail && Date.now() - avail.at < (avail.value.ok ? 300000 : 30000)) return avail.value
  const { command } = settings()
  const { done } = runShell(command, ['--version'], { timeoutMs: 20000, cwd: os.tmpdir() })
  const r = await done
  const version = r.out.trim().split('\n').pop()
  const value = r.code === 0 && /\d+\.\d+/.test(version)
    ? { ok: true, version }
    : { ok: false, reason: r.timedOut ? 'Claude Code 没有响应（claude --version 超时）' : `没找到 Claude Code（${command} 命令）。装好并登录 Claude Code 后再试。` }
  avail = { at: Date.now(), value }
  return value
}

const jobs = new Map() // `${id}:${page}` -> { stage, startedAt, endedAt?, suggestion?, error?, child? }
const keyOf = (id, page) => `${id}:${page}`
function jobView(id, page) {
  const j = jobs.get(keyOf(id, page))
  if (!j) return null
  const { child, ...rest } = j
  return { ...rest, elapsed: Math.round(((j.endedAt ?? Date.now()) - j.startedAt) / 1000) }
}
const notify = (id, page) => store.events.emit('change', { type: 'ocr-order', bookId: id, page, job: jobView(id, page) })

const PROMPT = (img, blocks) => `你在帮一个本地阅读器整理扫描版 PDF 一页的「阅读顺序」。这一页的文字是本机 OCR 识别的，被分成了若干文字块；按位置自动排出的顺序有时会乱：图片里的装饰字、图注、分栏会插进正文。

1. 先用 Read 工具看这一页的图片：${img}
2. 下面是文字块，按目前的自动顺序列出。坐标是 [左, 上, 右, 下]，单位是页面宽 / 高的千分之一（左上角为 0）。

${blocks}

请决定：
- order：读者读这一页时依次读的块（标题、正文段落、有意义的图注 / 表格文字等）。正文要整段连着读，图注放在正文之后（或它说明的那段之后），不要插进句子中间。
- exclude：不属于正文、读出来会打断正文的块：图片里的装饰字 / 艺术字 / 标签、页眉页脚、页码、水印、识别出来的乱码。
- 每个块必须出现且只出现在 order 或 exclude 之一。块的内容、拆分你都不用改。
- note：一句中文，30 字以内，说明你怎么排的；读者看不到 b1 这种编号，用内容来说（如「先读右栏正文，图注放最后，图上的英文标签不算正文」）。

只输出一个 JSON 对象，不要任何别的文字、不要代码块标记：
{"order":["b1","b2"],"exclude":["b3"],"note":"……"}`

function parseResult(text) {
  const s = String(text ?? '').trim()
  try { return JSON.parse(s) } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}')
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)) } catch {} }
  return null
}

/** Claude 回的 { order, exclude, note } → 编辑界面用的 { blocks, aside, note }；不合格抛错。 */
export function suggestionFrom(auto, parsed) {
  if (!parsed || !Array.isArray(parsed.order)) throw new Error(T('Claude 的回复不是约定的格式'))
  const idx = v => {
    const m = /^b?(\d+)$/i.exec(String(v).trim())
    const k = m ? Number(m[1]) - 1 : -1
    return k >= 0 && k < auto.length ? k : -1
  }
  const used = new Set()
  const take = list => (Array.isArray(list) ? list : []).map(idx).filter(k => k >= 0 && !used.has(k) && used.add(k))
  const order = take(parsed.order)
  const exclude = take(parsed.exclude)
  if (!order.length) throw new Error(T('Claude 没给出正文顺序'))
  const missing = auto.map((_, k) => k).filter(k => !used.has(k))
  order.push(...missing)
  const note = String(parsed.note ?? '').trim().replace(/[。.！!]+$/, '').slice(0, 120)
  return {
    blocks: order.map(k => auto[k]),
    aside: exclude.flatMap(k => auto[k]),
    exclude: exclude.map(k => k + 1),
    note: missing.length ? `${note}${note ? T('；') : ''}${T('有 {n} 块 Claude 没提到，放在了最后', { n: missing.length })}` : note,
  }
}

export async function startClaude(id, page) {
  const book = getBook(id)
  if (!book?.meta) throw Object.assign(new Error(T('书还在解析中')), { status: 409 })
  const raw = pageOf(id, page)
  const key = keyOf(id, page)
  if (jobs.get(key)?.stage === 'running') return jobView(id, page)
  const other = [...jobs.entries()].find(([, j]) => j.stage === 'running')
  if (other) throw Object.assign(new Error(T('Claude 正在整理另一页，等它好了再试')), { status: 409 })
  const can = await claudeAvailable()
  if (!can.ok) throw Object.assign(new Error(can.reason), { status: 503 })

  const job = { stage: 'running', startedAt: Date.now() }
  jobs.set(key, job)
  notify(id, page)
  run(id, page, raw, book, job).catch(e => {
    if (job.stage !== 'running') return
    job.stage = 'error'
    job.error = e.message
    job.endedAt = Date.now()
    recordError('ocr', e, { where: 'ocr-order-claude', bookId: id, page })
    notify(id, page)
  })
  return jobView(id, page)
}

async function run(id, page, raw, book, job) {
  const { command, model, timeoutSec } = settings()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-ocr-order-'))
  try {
    const img = await renderPdfPage(book.file, page, { maxSide: 1600 })
    const file = path.join(dir, `page-${page}.jpg`)
    fs.writeFileSync(file, Buffer.from(img.data, 'base64'))
    const auto = autoBlocks(raw)
    const pm = v => Math.round(v * 1000)
    const list = auto.map((ids, k) => {
      const ls = ids.map(i => raw[i])
      const box = [Math.min(...ls.map(l => l.b[0])), Math.min(...ls.map(l => l.b[1])), Math.max(...ls.map(l => l.b[2])), Math.max(...ls.map(l => l.b[3]))].map(pm)
      const text = ls.map(l => l.t).join(' ')
      return `b${k + 1} [${box.join(', ')}] ${ls.length} 行：${text.length > 160 ? text.slice(0, 160) + '…' : text}`
    }).join('\n')
    if (job.stage !== 'running') return
    const args = ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--tools', 'Read', '--allowedTools', 'Read',
      '--permission-mode', 'dontAsk', '--output-format', 'json', ...(model ? ['--model', model] : [])]
    const proc = runShell(command, args, { input: PROMPT(file, list), timeoutMs: timeoutSec * 1000, cwd: dir })
    job.child = proc.child
    const r = await proc.done
    if (job.stage !== 'running') return
    // 包装脚本（.cmd）可能在前后多打几行（代理检查之类）：取最后一行能解析的 JSON
    let res = null
    for (const line of r.out.split(/\r?\n/).reverse()) {
      if (!line.trim().startsWith('{')) continue
      try { res = JSON.parse(line); break } catch {}
    }
    if (r.timedOut) throw new Error(T('Claude 超过 {n} 秒还没回，已停止', { n: timeoutSec }))
    if (!res) throw new Error((r.err || r.out).trim() ? T('Claude Code 没有正常返回：{detail}', { detail: (r.err || r.out).trim().split('\n').pop().slice(0, 200) }) : T('Claude Code 没有正常返回（退出码 {code}）', { code: r.code }))
    if (res.is_error) throw new Error(T('Claude 出错了：{detail}', { detail: String(res.result ?? res.subtype ?? '').slice(0, 200) }))
    const suggestion = suggestionFrom(auto, parseResult(res.result))
    Object.assign(job, { stage: 'done', endedAt: Date.now(), suggestion: { ...suggestion, sig: pageSig(raw), cost: res.total_cost_usd } })
    delete job.child
    console.log(`[识别] Claude 整理了《${book.meta.title}》第 ${page} 页的顺序（${Math.round((job.endedAt - job.startedAt) / 1000)}s）`)
    notify(id, page)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function cancelClaude(id, page) {
  const job = jobs.get(keyOf(id, page))
  if (!job || job.stage !== 'running') return false
  job.stage = 'cancelled'
  job.endedAt = Date.now()
  killTree(job.child)
  delete job.child
  notify(id, page)
  return true
}

// ---------- 接口 ----------
export const ocrOrderRouter = express.Router()
const handle = fn => async (req, res) => {
  const book = getBook(req.params.id)
  if (!book) return res.status(404).json({ error: T('书籍不存在') })
  const page = Number(req.params.page)
  if (!Number.isInteger(page) || page < 1) return res.status(400).json({ error: T('页码不对') })
  try { res.json(await fn(book.id, page, req.body ?? {})) } catch (e) {
    if (!e.status) { console.error('[识别] 调整顺序出错：', e); recordError('ocr', e, { where: 'ocr-order', bookId: book.id, page }) }
    res.status(e.status ?? 500).json({ error: e.message })
  }
}
ocrOrderRouter.get('/api/books/:id/ocr-order/:page', handle((id, page) => editorData(id, page)))
ocrOrderRouter.put('/api/books/:id/ocr-order/:page', handle((id, page, body) => saveOrder(id, page, { blocks: body.blocks, aside: body.aside ?? [], by: body.by })))
ocrOrderRouter.delete('/api/books/:id/ocr-order/:page', handle((id, page) => saveOrder(id, page, { blocks: null })))
ocrOrderRouter.post('/api/books/:id/ocr-order/:page/claude', handle((id, page) => startClaude(id, page)))
ocrOrderRouter.get('/api/books/:id/ocr-order/:page/claude', handle((id, page) => jobView(id, page) ?? { stage: 'none' }))
ocrOrderRouter.delete('/api/books/:id/ocr-order/:page/claude', handle((id, page) => ({ ok: cancelClaude(id, page) })))
