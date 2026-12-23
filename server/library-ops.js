// 书库页的 GUI 操作：加书（上传，流式写盘）、批量操作（标签 / 状态 / 移到分类 / 删除到回收站）。
// 书的 id 靠 data/paths.json 记「路径 → id」：移动、删除后记录都不丢（见 library.js 的 scan / movedFrom）。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import express from 'express'
import { BOOK_EXT, bookFileCheck, getBook, getLibraryDir, moveBookFile, readStatus, scan, setFinished, setShelved } from './library.js'
import { getState } from './store.js'
import * as shelf from './shelf.js'
import { T } from './i18n.js'

/** 单个上传文件的大小上限（字节）；测试可用环境变量调小。 */
export const maxUploadBytes = () => Number(process.env.MOREAD_MAX_UPLOAD_BYTES) || 2 * 1024 ** 3

const BAD_CHARS = /[<>:"|?*\u0000-\u001f]/
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i
// 看不见或长得像分隔符的字符：零宽、方向控制、全角 / 除号斜杠、反斜杠变体
const SNEAKY = /[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff\uff0f\uff3c\u2215\u2216\u29f8\u29f9\u2044]/

/** 一段文件 / 文件夹名是否安全（不含路径分隔、.. 、Windows 保留字符）。 */
export function safeSegment(s) {
  return !!s && s !== '.' && s !== '..' && !/[\\/]/.test(s) && !BAD_CHARS.test(s) && !SNEAKY.test(s) && !/[. ]$/.test(s) && !RESERVED.test(s)
}

/** 书库里所有子文件夹（相对路径，用 / 连接），不含隐藏文件夹。 */
export function listCategories() {
  const base = getLibraryDir()
  const out = []
  const walk = (dir, rel) => {
    let ents = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      out.push(r)
      walk(path.join(dir, e.name), r)
    }
  }
  walk(base, '')
  return out.sort((a, b) => a.localeCompare(b, 'zh'))
}

/** 分类（相对路径）→ 绝对目录；必须是书库里已有的子文件夹，空串是书库根目录。不合法返回 null。 */
export function categoryDir(category) {
  const base = getLibraryDir()
  const c = String(category ?? '').trim()
  if (!c) return base
  const segs = c.split('/')
  if (!segs.every(safeSegment)) return null
  const dir = path.join(base, ...segs)
  try {
    if (!fs.statSync(dir).isDirectory()) return null
    const rb = fs.realpathSync(base), rd = fs.realpathSync(dir)
    if (rd !== rb && !rd.startsWith(rb + path.sep)) return null
  } catch { return null }
  return dir
}

/**
 * 新建分类文件夹（可写「历史/宋代」建多层），已有的层直接沿用（按磁盘上的实际大小写）。
 * 一层一层地建：已有的一层不能是联接 / 符号链接、必须真在书库里；中途失败只删这次新建的空文件夹。
 * 返回 { category }（实际的相对路径）或 { error }。
 */
export function createCategory(name) {
  const segs = String(name ?? '').normalize('NFC').split(/[\\/]/).map(x => x.trim()).filter(Boolean)
  if (!segs.length) return { error: T('分类名不能为空') }
  if (!segs.every(safeSegment) || segs.some(x => x.startsWith('.'))) return { error: T('分类名里不能有 < > : " | ? * 这些字符，也不能以点或空格结尾') }
  const base = getLibraryDir()
  let rb
  try { rb = fs.realpathSync(base) } catch (e) { return { error: T('建不了这个文件夹：{reason}', { reason: e.message }) } }
  const inside = p => { const r = fs.realpathSync(p); return r === rb || r.startsWith(rb + path.sep) }
  const created = [], actual = []
  let cur = base
  const undo = () => { for (const d of created.reverse()) try { fs.rmdirSync(d) } catch {} }
  try {
    for (const seg of segs) {
      // Windows 不分大小写：同名（只差大小写）的已有文件夹就用它原来的名字
      const hit = fs.readdirSync(cur, { withFileTypes: true }).find(e => e.name === seg) ?? fs.readdirSync(cur, { withFileTypes: true }).find(e => e.name.toLowerCase() === seg.toLowerCase())
      const next = path.join(cur, hit?.name ?? seg)
      if (hit) {
        const st = fs.lstatSync(next)
        if (st.isSymbolicLink() || !st.isDirectory() || !inside(next)) { undo(); return { error: T('分类必须在书库文件夹里') } }
      } else {
        fs.mkdirSync(next)
        created.push(next)
        if (!inside(next)) { undo(); return { error: T('分类必须在书库文件夹里') } }
      }
      actual.push(hit?.name ?? seg)
      cur = next
    }
  } catch (e) { undo(); return { error: T('建不了这个文件夹：{reason}', { reason: e.message }) } }
  return { category: actual.join('/') }
}

/**
 * 把一批书挪进分类文件夹 dir（categoryDir 校验过的绝对目录），沿用原 id（moveBookFile：先写日志再动文件）。
 * 书库页的批量移动和「请 Claude 整理」采纳移动都走这里。逐本处理，一本失败不影响别的。挪完重新扫描一次。
 * books 是 getBook 的结果；返回 { done, failed: [{ id, title, error }] }。
 */
export function moveBooks(books, dir) {
  const failed = []
  let done = 0
  for (const b of books) {
    const m = moveBookFile(b.id, dir)
    if (m.error) failed.push({ id: b.id, title: b.meta?.title ?? b.rel, error: m.error })
    else done++
  }
  scan()
  return { done, failed }
}

function freeName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length)
  for (let i = 2; i < 1000; i++) {
    const n = `${stem} (${i})${ext}`
    if (!fs.existsSync(path.join(dir, n))) return n
  }
  return `${stem} (${Date.now()})${ext}`
}

/** 放进回收站（Windows）。返回每个路径的结果 [{ ok } | { error }]。 */
export function moveToRecycleBin(files) {
  if (process.platform !== 'win32') return Promise.resolve(files.map(() => ({ error: T('只有 Windows 上能放进回收站') })))
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Microsoft.VisualBasic
$i = 0
foreach ($p in ($env:MOREAD_TRASH_PATHS -split "\`n")) {
  try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin'); Write-Output "OK $i" }
  catch { Write-Output "ERR $i" }
  $i++
}`
  return new Promise(resolve => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: { ...process.env, MOREAD_TRASH_PATHS: files.join('\n') }, windowsHide: true,
    })
    let out = ''
    ps.stdout.on('data', d => { out += d })
    ps.on('error', e => resolve(files.map(() => ({ error: e.message }))))
    ps.on('close', () => {
      const res = files.map(() => ({ error: T('没能放进回收站') }))
      for (const m of out.matchAll(/^(OK|ERR) (\d+)/gm)) if (m[1] === 'OK') res[Number(m[2])] = { ok: true }
      resolve(res)
    })
  })
}

export function libraryOpsRouter() {
  const r = express.Router()

  r.get('/api/library/categories', (req, res) => res.json({ categories: listCategories() }))
  r.post('/api/library/categories', express.json(), (req, res) => {
    const out = createCategory(req.body?.name)
    res.status(out.error ? 400 : 200).json(out)
  })

  // 加书：请求体就是文件本身（application/octet-stream），文件名、分类放在查询参数里；边收边写，不整个读进内存
  r.post('/api/library/upload', async (req, res) => {
    const name = String(req.query.name ?? '')
    if (!safeSegment(name)) return res.status(400).json({ error: T('文件名不合法') })
    if (!BOOK_EXT.test(name)) return res.status(400).json({ error: T('不支持的格式') })
    const dir = categoryDir(req.query.category)
    if (!dir) return res.status(400).json({ error: T('分类不存在') })
    const limit = maxUploadBytes()
    if (Number(req.headers['content-length']) > limit) return res.status(413).json({ error: T('文件太大（超过 {n} MB）', { n: Math.round(limit / 1048576) }) })
    let received = 0
    const cap = new Transform({ transform(chunk, enc, cb) { received += chunk.length; cb(received > limit ? Object.assign(new Error('too large'), { tooLarge: true }) : null, chunk) } })
    const tmp = path.join(dir, `.upload-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.part`)
    try {
      await pipeline(req, cap, fs.createWriteStream(tmp))
      if (req.aborted || req.destroyed && !req.complete) throw new Error('aborted')
      const size = fs.statSync(tmp).size
      const target = path.join(dir, name)
      if (fs.existsSync(target) && fs.statSync(target).size === size) {
        fs.rmSync(tmp, { force: true })
        return res.json({ status: 'exists', name })
      }
      const finalName = freeName(dir, name)
      fs.renameSync(tmp, path.join(dir, finalName))
      scan()
      res.json({ status: finalName === name ? 'added' : 'renamed', name: finalName })
    } catch (e) {
      fs.rmSync(tmp, { force: true })
      if (e.tooLarge) { if (!res.headersSent) res.status(413).set('Connection', 'close').json({ error: T('文件太大（超过 {n} MB）', { n: Math.round(limit / 1048576) }) }); return }
      if (!res.headersSent) res.status(500).json({ error: T('保存失败：{reason}', { reason: e.message }) })
    }
  })

  // 批量操作：{ ids, action: 'tags' | 'status' | 'move' | 'trash', ... }
  r.post('/api/library/batch', async (req, res) => {
    const { action } = req.body ?? {}
    const ids = [...new Set(Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [])]
    const books = ids.map(getBook).filter(Boolean)
    if (!books.length) return res.status(400).json({ error: T('没有选中的书') })
    const failed = []
    let done = 0, note = 0

    if (action === 'tags') {
      const add = Array.isArray(req.body.add) ? req.body.add.map(String) : []
      const remove = Array.isArray(req.body.remove) ? req.body.remove.map(String) : []
      for (const b of books) { shelf.editBookTags(b.id, { add, remove }); done++ }
    } else if (action === 'status') {
      const st = req.body.status
      if (!['unread', 'reading', 'finished', 'shelved'].includes(st)) return res.status(400).json({ error: T('不认识的阅读状态') })
      for (const b of books) {
        const state = getState(b.id)
        // 和单本的「搁置」「已读完」按钮同一套逻辑；「在读 / 未读」是去掉这两个手动标记，其余按进度推出
        if (st === 'shelved') setShelved(b.id, true)
        else {
          if (state.shelved) setShelved(b.id, false)
          if (st === 'finished') setFinished(b.id, true)
          else if (state.finished) setFinished(b.id, false)
        }
        if (st !== 'finished' && st !== 'shelved' && readStatus(getState(b.id)) !== st) note++
        done++
      }
    } else if (action === 'move') {
      const dir = categoryDir(req.body.category)
      if (!dir) return res.status(400).json({ error: T('分类不存在') })
      const m = moveBooks(books, dir)
      done += m.done
      failed.push(...m.failed)
    } else if (action === 'trash') {
      // 动手前复核：文件还在书库里（真实路径没跑到库外）、还是扫描时见到的那个文件
      const okBooks = []
      for (const b of books) {
        const c = bookFileCheck(b)
        if (c.error) failed.push({ id: b.id, title: b.meta?.title ?? b.rel, error: c.error })
        else okBooks.push(b)
      }
      const results = okBooks.length ? await moveToRecycleBin(okBooks.map(b => b.file)) : []
      okBooks.forEach((b, i) => {
        if (results[i].ok) done++
        else failed.push({ id: b.id, title: b.meta?.title ?? b.rel, error: results[i].error })
      })
      scan()
    } else return res.status(400).json({ error: T('不认识的操作') })

    res.json({ done, failed, note })
  })
  return r
}
