// 只在图书子进程中解包。7-Zip 只写 stdout，不把归档内的文件名交给系统。
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { ZipReader, BlobReader, BlobWriter, configure } from '../vendor/foliate-js/vendor/zip.js'
import { imageSize, sniff } from './attachments.js'
import { T } from './i18n.js'

const MB = 1024 ** 2, limit = 384 * MB
const bad = () => new Error(T('漫画文件损坏或格式不支持，请检查压缩包和图片'))
const locked = () => new Error(T('暂不支持加密或分卷漫画，请先解压再打包成 CBZ'))
const large = () => new Error(T('漫画过大，请分册导入（每册最多 2000 页、解压后 384 MB，单图最多 4800 万像素）'))

function inspect(rows) {
  if (rows.length > 5000) throw large()
  let bytes = 0, pages = 0
  const names = new Set()
  for (const row of rows) {
    const name = row.path.replaceAll('\\', '/')
    if (!name || /(^\/|:|[\x00-\x1f]|(?:^|\/)\.\.(?:\/|$))/.test(name) || names.has(name)) throw bad()
    names.add(name)
    if (row.locked) throw locked()
    if (row.dir) continue
    if (/\.(zip|rar|cbz|cbr|7z|tar|gz)$/i.test(name)) throw new Error(T('漫画里还有压缩包，请先拆成单册'))
    if (!Number.isSafeInteger(row.size) || row.size < 0) throw bad()
    if ((bytes += row.size) > limit || row.size > 64 * MB) throw large()
    row.image = /\.(jpe?g|png|gif|webp)$/i.test(name) && !/(^|\/)(__MACOSX|[.])/.test(name)
    if (row.image && ++pages > 2000) throw large()
  }
  if (!pages) throw new Error(T('压缩包内没有可读的漫画图片'))
  return bytes
}

function rar(file) {
  const run = (command, maxBuffer) => {
    const r = spawnSync('7z', [command, ...(command === 'l' ? ['-slt', '-sccUTF-8'] : ['-so']), '-p-', '-bd', '--', file],
      { maxBuffer, timeout: 90000, windowsHide: true, input: '' })
    if (r.error?.code === 'ENOENT') throw new Error(T('读取 RAR / CBR 需要 7-Zip，请安装并将 7z 加到 PATH，或改用 CBZ'))
    if (/password|encrypted|volume/i.test(String(r.stderr))) throw locked()
    if (r.status !== 0 || r.error) throw bad()
    return r.stdout
  }
  const [head, listing] = run('l', 4 * MB).toString().replaceAll('\r', '').split('\n----------\n')
  if (/Multivolume = \+|Volumes = (?!1\n)\d+|Encrypted = \+/.test(head)) throw locked()
  if (!/^Type = Rar5?$/m.test(head) || listing == null) throw bad()
  const rows = listing.trim().split(/\n\n+/).filter(Boolean).map(block => {
    const get = key => block.split('\n').find(l => l.startsWith(key + ' = '))?.slice(key.length + 3)
    return { path: get('Path') || '', dir: get('Folder') === '+', size: Number(get('Size')),
      locked: /^(Encrypted|Split Before|Split After) = \+$/m.test(block) }
  })
  const bytes = inspect(rows)
  const data = run('x', bytes + 65536)
  if (data.length !== bytes) throw bad()
  let at = 0
  for (const r of rows) if (!r.dir) {
    if (r.image) r.data = data.subarray(at, at + r.size)
    at += r.size
  }
  return rows
}

async function zip(file) {
  configure({ useWebWorkers: false })
  const reader = new ZipReader(new BlobReader(new Blob([fs.readFileSync(file)])))
  try {
    const rows = (await reader.getEntries()).map(e => ({ entry: e, path: e.filename, dir: e.directory, size: e.uncompressedSize, locked: e.encrypted || e.diskNumberStart > 0 }))
    inspect(rows)
    for (const row of rows) if (row.image) {
      const out = await row.entry.getData(new BlobWriter(), { checkSignature: true, onprogress: n => { if (n > row.size) throw large() } })
      if (out.size !== row.size) throw bad()
      row.data = Buffer.from(await out.arrayBuffer())
    }
    return rows
  } finally { await reader.close() }
}

export async function comicImages(file) {
  if (fs.statSync(file).size > limit) throw large()
  const fd = fs.openSync(file, 'r'), header = Buffer.alloc(8)
  try { fs.readSync(fd, header) } finally { fs.closeSync(fd) }
  const rows = header.toString('ascii', 0, 4) === 'Rar!' ? rar(file)
    : header.toString('ascii', 0, 2) === 'PK' ? await zip(file) : null
  if (!rows) throw bad()
  const pages = rows.filter(r => r.image).sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }))
  return pages.map(({ data }, i) => {
    const mime = sniff(data), dim = imageSize(data, mime)
    if (!dim?.width || !dim.height) throw bad()
    if (dim.width * dim.height > 48e6) throw large()
    const ext = mime === 'image/jpeg' ? 'jpg' : mime.slice(6)
    return { name: 'p' + String(i + 1).padStart(String(pages.length).length, '0') + '.' + ext, data, ...dim }
  })
}
