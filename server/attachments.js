// 用户在阅读器输入框里粘贴 / 拖入的图片：文件存在这本书的数据目录下 attachments/，
// 消息记录里只存 images: [{ id, mime, width, height }]。
import fs from 'node:fs'
import path from 'node:path'
import { bookDir, newId } from './store.js'
import { T } from './i18n.js'

export const MAX_ATTACH_BYTES = 6 * 1024 * 1024
export const MAX_IMAGES_PER_MESSAGE = 4
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

export const attachmentDir = bookId => path.join(bookDir(bookId), 'attachments')

/** 读图片头得到宽高（PNG / JPEG / WebP / GIF），认不出就返回 null。 */
export function imageSize(buf, mime) {
  try {
    if (mime === 'image/png' && buf.length > 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    if (mime === 'image/gif' && buf.length > 10) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    if (mime === 'image/jpeg') {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue }
        const m = buf[i + 1]
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
        i += 2 + buf.readUInt16BE(i + 2)
      }
    }
    if (mime === 'image/webp' && buf.length > 30) {
      const kind = buf.toString('ascii', 12, 16)
      if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
      if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) } }
      if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    }
  } catch { /* 读不出就不带宽高 */ }
  return null
}

export const sniff = buf => {
  if (buf.length < 12) return null
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return null
}

/**
 * 存一张图到这本书的附件目录。mime 以文件内容为准（传的和实际不符时用实际的）。
 * 返回可直接放进消息 images 里的 { id, mime, width?, height? }。
 */
export function saveAttachment(bookId, buffer, mime) {
  const real = sniff(buffer)
  if (!real) throw new Error(T('不是支持的图片（PNG / JPEG / WebP / GIF）'))
  if (buffer.length > MAX_ATTACH_BYTES) throw new Error(T('图片太大'))
  const id = newId() + newId()
  fs.mkdirSync(attachmentDir(bookId), { recursive: true })
  fs.writeFileSync(path.join(attachmentDir(bookId), `${id}.${EXT[real]}`), buffer)
  return { id, mime: real, ...imageSize(buffer, real) }
}

const validId = id => /^[0-9a-f-]{8,40}$/.test(id ?? '')

/** 按 id 找到文件，找不到返回 null。{ file, mime } */
export function attachmentFile(bookId, id) {
  if (!validId(id)) return null
  for (const [mime, ext] of Object.entries(EXT)) {
    const file = path.join(attachmentDir(bookId), `${id}.${ext}`)
    if (fs.existsSync(file)) return { file, mime }
  }
  return null
}

/** 把请求里的 images 过滤成文件确实存在的、最多 4 张，只留 id / mime / width / height。 */
export function cleanImages(bookId, images) {
  if (!Array.isArray(images)) return []
  const out = []
  for (const im of images.slice(0, MAX_IMAGES_PER_MESSAGE)) {
    const f = attachmentFile(bookId, im?.id)
    if (!f) continue
    out.push({ id: im.id, mime: f.mime, ...(im.width && { width: +im.width }), ...(im.height && { height: +im.height }) })
  }
  return out
}
