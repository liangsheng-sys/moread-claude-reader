// 扫描版 PDF 的本机文字识别（RapidOCR，scripts/ocr.py）。一次只跑一本，排队处理。
// 结果存 data/books/<id>/ocr.json，原 PDF 不改：
//   - 识别出的文字并入 sections.json（检索、Claude 读原文、随读批注都用它），重新解析也会再并回去
//   - 每行的位置交给阅读器，叠成一层透明文字，扫描页上也能选中、划线
// 服务中途重启时，没识别完的书会接着从断点继续。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { applyOcrText, getBook } from './library.js'
import { recordError } from './errors.js'
import { createHash } from 'node:crypto'
import { layerLines, layoutPage, ocrPageText } from './ocr-layout.js'
import { bookDir, events, getState } from './store.js'
import { resolvePython } from './ocr-setup.js'
import { T } from './i18n.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const OCR_ENGINE = 'RapidOCR'
let python = ''   // config 里的 ocr.python；空则用一键安装记下的路径，再退回 PATH 上的 python
const jobs = new Map()   // id -> { stage: 'queued' | 'running', done, total, child? }
const queue = []
let working = false

const ocrPath = id => path.join(bookDir(id), 'ocr.json')
export function loadOcr(id) {
  try { return JSON.parse(fs.readFileSync(ocrPath(id), 'utf8')) } catch { return null }
}
const saveOcr = (id, data) => fs.writeFileSync(ocrPath(id), JSON.stringify(data))

// 一页的识别结果 → 正文（与 PDF 文字层同样的分段规则）。多栏、图文混排的页按栏 / 块排阅读顺序，见 ocr-layout.js
export { ocrPageText }

// ---------- 手动阅读顺序（阅读器「调整这一页的文字顺序」）：data/books/<id>/ocr-order.json ----------
// { pages: { 页码: { blocks: [[行下标…]…], aside: [行下标…], sig, by: 'me' | 'claude', at } } }
// 行下标指 ocr.json 这一页 lines 的下标。sig 是这一页识别结果的指纹：页面重新识别过（行变了）就对不上，
// 这时手动顺序不再生效（文件里先留着，编辑界面会提示），这一页退回自动顺序。排序规则（OCR_LAYOUT）升级不影响手动顺序。
const orderPath = id => path.join(bookDir(id), 'ocr-order.json')
export function loadOrders(id) {
  try { const d = JSON.parse(fs.readFileSync(orderPath(id), 'utf8')); return { pages: {}, ...d } } catch { return { pages: {} } }
}
export function saveOrders(id, data) {
  const file = orderPath(id)
  if (!Object.keys(data.pages).length) return fs.rmSync(file, { force: true })
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 1))
  fs.renameSync(file + '.tmp', file)
}
export const pageSig = raw => createHash('sha1').update(JSON.stringify((raw ?? []).map(l => [l.t, l.b]))).digest('hex').slice(0, 16)
/** 这一页生效的手动顺序；没有或已经对不上（重新识别过）返回 null。 */
export function manualFor(orders, page, raw) {
  const m = orders?.pages?.[page]
  return m && raw && m.sig === pageSig(raw) ? m : null
}

/** 给阅读器画透明文字层用：{ 页码: [{ t, b, x? }] }，行序与正文一致（选中的文字、划线引文都按这个顺序）；
 *  x: 1 是手动标为「不是正文」的行，排在最后，仍能选中，但不在正文里。 */
export function ocrLayer(id) {
  const data = loadOcr(id)
  if (!data) return {}
  const orders = loadOrders(id)
  const out = {}
  for (const [n, lines] of Object.entries(data.pages)) {
    const manual = manualFor(orders, n, lines)
    if (!manual) { out[n] = layerLines(lines).map(({ t, b }) => ({ t, b })); continue }
    const r = layoutPage(lines, manual)
    out[n] = [...r.lines.map(({ t, b }) => ({ t, b })), ...r.aside.map(({ t, b }) => ({ t, b, x: 1 }))]
  }
  return out
}

export function ocrStatus(id) {
  const job = jobs.get(id)
  if (job) return { stage: job.stage, done: job.done, total: job.total }
  const data = loadOcr(id)
  if (!data) return null
  return { stage: data.error ? 'error' : data.complete ? 'done' : 'paused', done: Object.keys(data.pages).length, error: data.error }
}

const notify = id => events.emit('change', { type: 'book', bookId: id, ocr: ocrStatus(id) })

export function initOcr(cfg = {}) {
  python = cfg.python || ''
  // 接着跑上次没跑完的
  for (const dir of fs.existsSync(bookDir('')) ? fs.readdirSync(bookDir('')) : []) {
    const data = loadOcr(dir)
    if (data?.wanted && !data.complete && getBook(dir)) startOcr(dir)
  }
}

export function startOcr(id) {
  const book = getBook(id)
  if (!book?.meta) throw new Error(T('书还在解析中'))
  if (book.meta.format !== 'pdf') throw new Error(T('只有 PDF 需要识别文字'))
  if (jobs.has(id)) return ocrStatus(id)
  const data = loadOcr(id) ?? { engine: OCR_ENGINE, pages: {} }
  data.wanted = true
  delete data.error
  saveOcr(id, data)
  jobs.set(id, { stage: 'queued', done: Object.keys(data.pages).length, total: book.meta.sectionCount })
  queue.push(id)
  notify(id)
  if (!working) runQueue()
  return ocrStatus(id)
}

export function cancelOcr(id) {
  const job = jobs.get(id)
  if (!job) return false
  const i = queue.indexOf(id)
  if (i >= 0) queue.splice(i, 1)
  job.cancelled = true
  job.child?.kill()
  const data = loadOcr(id)
  if (data) { data.wanted = false; saveOcr(id, data) }
  if (job.stage === 'queued') { jobs.delete(id); notify(id) }
  return true
}

async function runQueue() {
  working = true
  while (queue.length) {
    const id = queue.shift()
    try { await runBook(id) }
    catch (e) {
      console.error(`[识别] 失败 ${id}:`, e.message)
      recordError('ocr', e, { bookId: id })
      const data = loadOcr(id)
      if (data) { data.error = e.message; data.wanted = false; saveOcr(id, data) }
    }
    jobs.delete(id)
    notify(id)
  }
  working = false
}

async function runBook(id) {
  const book = getBook(id)
  const job = jobs.get(id)
  if (!book?.meta || job.cancelled) return
  const data = loadOcr(id)
  const sections = JSON.parse(fs.readFileSync(path.join(bookDir(id), 'sections.json'), 'utf8'))
  // 已经有文字层的页、已经识别过的页都跳过；从用户读到的地方往后先做，读书的人很快就能用上
  const start = getState(id).progress?.section ?? 1
  const todo = sections.filter(s => !data.pages[s.index] && (s.ocr || (s.text ?? '').trim().length < 20)).map(s => s.index)
    .sort((a, b) => (a >= start) === (b >= start) ? a - b : a >= start ? -1 : 1)
  job.total = Object.keys(data.pages).length + todo.length
  job.stage = 'running'
  notify(id)
  if (!todo.length) return finish(id, data, book)

  const t0 = Date.now()
  console.log(`[识别] 开始《${book.meta.title}》${todo.length} 页`)
  const py = resolvePython(python)
  const child = spawn(py.cmd, [...py.args, path.join(root, 'scripts/ocr.py'), book.file, todo.join(',')], { cwd: root, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  job.child = child
  // 让出 CPU：用户一边读书，识别在后台慢慢跑
  if (child.pid) {
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
  }
  let stderr = ''
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000) })
  // 启动失败的 error 可能早于 stdout 结束，等 close 后再交给队列处理，避免未捕获的拒绝让服务退出。
  let childError
  child.on('error', e => { childError = e })
  const exited = new Promise(resolve => child.once('close', resolve))
  let sinceApply = 0, applied = 0, lastNotify = 0
  for await (const line of readline.createInterface({ input: child.stdout })) {
    let r
    try { r = JSON.parse(line) } catch { continue }
    data.pages[r.page] = r.lines
    job.done = Object.keys(data.pages).length
    sinceApply++
    if (sinceApply % 5 === 0) saveOcr(id, data)
    // 先并入前 10 页，之后每 40 页一次：一边识别一边就能检索、让 Claude 读
    if (sinceApply >= (applied ? 40 : 10)) {
      saveOcr(id, data)
      applyOcrText(id, data, { complete: false })
      sinceApply = 0
      applied++
    }
    if (Date.now() - lastNotify > 2000) { lastNotify = Date.now(); notify(id) }
  }
  const code = await exited
  saveOcr(id, data)
  if (job.cancelled) {
    applyOcrText(id, data, { complete: false })
    console.log(`[识别] 已暂停《${book.meta.title}》${job.done}/${job.total}`)
    return
  }
  if (childError || code !== 0) {
    if (sinceApply) applyOcrText(id, data, { complete: false })
    if (childError) throw new Error(childError.code === 'ENOENT' ? T('找不到 Python（{cmd}）', { cmd: py.cmd }) : childError.message)
    throw new Error(stderr.trim().split('\n').pop() || T('识别进程退出（{code}）', { code }))
  }
  console.log(`[识别] 完成《${book.meta.title}》${todo.length} 页，${Math.round((Date.now() - t0) / 1000)}s`)
  finish(id, data, book)
}

function finish(id, data, book) {
  data.complete = true
  data.wanted = false
  data.finishedAt = new Date().toISOString()
  saveOcr(id, data)
  applyOcrText(id, data, { complete: true })
}
