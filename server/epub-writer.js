// 生成最小的 EPUB 3（网页导入、TXT / Markdown 转换共用）。阅读器、检索都按普通 EPUB 处理它。
import { zipSync, strToU8 } from 'fflate'

export const escXml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])

const MEDIA = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }

/**
 * @param {object} book
 * @param {string} book.title
 * @param {string} [book.author]
 * @param {string} [book.language]  默认 zh-CN
 * @param {string} [book.identifier] 默认随机
 * @param {string} [book.source]     来源网址（写进 dc:source）
 * @param {{ title: string, html: string }[]} book.chapters  html 是 <body> 里的 XHTML 片段（须是合法 XML）
 * @param {{ name: string, data: Uint8Array }[]} [book.images] 放在 OEBPS/img/<name>，章节里用 img/<name> 引用
 * @returns {Uint8Array} EPUB 文件内容
 */
export function buildEpub({ title, author = '', language = 'zh-CN', identifier, source, chapters, images = [] }) {
  const id = identifier ?? `moread-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const items = chapters.map((c, i) => ({ id: `c${i}`, href: `c${i}.xhtml`, title: c.title || `第 ${i + 1} 节`, html: c.html }))
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  }
  for (const it of items) {
    files[`OEBPS/${it.href}`] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escXml(language)}"><head><meta charset="utf-8"/><title>${escXml(it.title)}</title></head><body>${it.html}</body></html>`)
  }
  for (const img of images) files[`OEBPS/img/${img.name}`] = img.data
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>目录</title></head><body><nav epub:type="toc"><ol>${items.map(i => `<li><a href="${i.href}">${escXml(i.title)}</a></li>`).join('')}</ol></nav></body></html>`)
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...items.map(i => `<item id="${i.id}" href="${i.href}" media-type="application/xhtml+xml"/>`),
    ...images.map((img, k) => `<item id="img${k}" href="img/${escXml(img.name)}" media-type="${MEDIA[img.name.split('.').pop().toLowerCase()] ?? 'application/octet-stream'}"/>`),
  ].join('')
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${escXml(id)}</dc:identifier><dc:title>${escXml(title)}</dc:title>${author ? `<dc:creator>${escXml(author)}</dc:creator>` : ''}<dc:language>${escXml(language)}</dc:language>${source ? `<dc:source>${escXml(source)}</dc:source>` : ''}<meta property="dcterms:modified">${modified}</meta></metadata><manifest>${manifest}</manifest><spine>${items.map(i => `<itemref idref="${i.id}"/>`).join('')}</spine></package>`)
  // mimetype 必须是第一个文件且不压缩（fflate 按插入顺序写入）
  return zipSync(files, { level: 6 })
}
