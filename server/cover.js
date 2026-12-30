// 书的封面：PDF 渲染第 1 页，EPUB 取 OPF 里的封面图；缩成小图缓存在这本书的数据目录（cover.jpg / cover.png + cover.json）。
// 书文件的修改时间变了就重新生成；失败也记一笔（ok: false），不每次请求都重算。同时最多生成 2 本。
import fs from 'node:fs'
import path from 'node:path'
import { bookDir } from './store.js'
import { renderPdfPage } from './render.js'
import { readEpubCover } from './extract.js'
import { readableFile, readiness } from './library.js'

const WIDTH = 360
const MAX_PARALLEL = 2
let running = 0
const waiting = []
const pending = new Map() // bookId -> Promise
const slot = async fn => {
  if (running >= MAX_PARALLEL) await new Promise(r => waiting.push(r))
  running++
  try { return await fn() } finally { running--; waiting.shift()?.() }
}

let canvasLib
const sniff = b => b[0] === 0x89 ? 'png' : b[0] === 0x47 ? 'gif' : b[0] === 0x52 ? 'webp' : 'jpg'
export const MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }

async function shrink(buf) {
  try {
    canvasLib ??= await import('@napi-rs/canvas')
    const img = await canvasLib.loadImage(buf)
    if (!img.width || !img.height || img.width <= WIDTH) return { buf, ext: sniff(buf) }
    const w = WIDTH, h = Math.round(img.height * WIDTH / img.width)
    const canvas = canvasLib.createCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    return { buf: Buffer.from(await canvas.encode('jpeg', 80)), ext: 'jpg' }
  } catch { return { buf, ext: sniff(buf) } }
}

async function generate(file, comic) {
  if (/\.pdf$/i.test(file)) {
    const r = await renderPdfPage(file, 1, { maxSide: Math.round(WIDTH * 4 / 3), quality: 80 })
    return { buf: Buffer.from(r.data, 'base64'), ext: 'jpg' }
  }
  const raw = await readEpubCover(file, comic)
  return raw ? shrink(raw) : null
}

/** 返回 { file, ext, mtime } 或 null（没有封面 / 还不能读）。 */
export async function coverFor(book) {
  if (!readiness(book).ok) return null
  const dir = bookDir(book.id), metaFile = path.join(dir, 'cover.json')
  let m = null
  try { m = JSON.parse(fs.readFileSync(metaFile, 'utf8')) } catch {}
  const comic = /\.cb[rz]$/i.test(book.file) || ['cbz', 'cbr'].includes(book.meta?.sourceFormat)
  if (!m || m.mtime !== book.mtime || (comic && !m.comic)) {
    if (!pending.has(book.id)) {
      pending.set(book.id, slot(async () => {
        let out = null
        try { out = await generate(readableFile(book), comic) } catch {}
        fs.mkdirSync(dir, { recursive: true })
        for (const e of Object.keys(MIME)) fs.rmSync(path.join(dir, `cover.${e}`), { force: true })
        if (out) fs.writeFileSync(path.join(dir, `cover.${out.ext}`), out.buf)
        fs.writeFileSync(metaFile, JSON.stringify({ mtime: book.mtime, comic, ok: !!out, ext: out?.ext }))
      }).finally(() => pending.delete(book.id)))
    }
    await pending.get(book.id)
    try { m = JSON.parse(fs.readFileSync(metaFile, 'utf8')) } catch { return null }
  }
  return m.ok ? { file: path.join(dir, `cover.${m.ext}`), ext: m.ext, mtime: m.mtime } : null
}
