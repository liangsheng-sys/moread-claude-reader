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
 * @param {{ title: string, chapter: number, anchor?: string, depth?: number }[]} [book.toc] 多层目录（指向章节序号，可带锚点）；不给就一章一条
 * @returns {Uint8Array} EPUB 文件内容
 */
export function buildEpub({ title, author = '', language = 'zh-CN', identifier, source, chapters, images = [], toc, comic = false }) {
  const id = identifier ?? `moread-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const items = chapters.map((c, i) => ({ id: `c${i}`, href: `c${i}.xhtml`, title: c.title || `第 ${i + 1} 节`, html: c.html }))
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  }
  for (const it of items) {
    files[`OEBPS/${it.href}`] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escXml(language)}"><head><meta charset="utf-8"/><title>${escXml(it.title)}</title></head><body>${it.html}</body></html>`)
  }
  if (comic) files['OEBPS/sizes.json'] = strToU8(JSON.stringify(images.map(i => i.width / i.height)))
  for (const img of images) files[`OEBPS/img/${img.name}`] = comic ? [img.data, { level: 0 }] : img.data
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>目录</title></head><body><nav epub:type="toc">${navList(toc?.length ? toc.filter(t => items[t.chapter]).map(t => ({ title: t.title, href: items[t.chapter].href + (t.anchor ? '#' + t.anchor : ''), depth: t.depth ?? 0 })) : items.map(i => ({ title: i.title, href: i.href, depth: 0 })))}</nav></body></html>`)
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...items.map(i => `<item id="${i.id}" href="${i.href}" media-type="application/xhtml+xml"/>`),
    ...images.map((img, k) => `<item id="img${k}"${comic && k === 0 ? ' properties="cover-image"' : ''} href="img/${escXml(img.name)}" media-type="${MEDIA[img.name.split('.').pop().toLowerCase()] ?? 'application/octet-stream'}"/>`),
  ].join('')
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${escXml(id)}</dc:identifier><dc:title>${escXml(title)}</dc:title>${author ? `<dc:creator>${escXml(author)}</dc:creator>` : ''}<dc:language>${escXml(language)}</dc:language>${source ? `<dc:source>${escXml(source)}</dc:source>` : ''}<meta property="dcterms:modified">${modified}</meta></metadata><manifest>${manifest}</manifest><spine>${items.map(i => `<itemref idref="${i.id}"/>`).join('')}</spine></package>`)
  // mimetype 必须是第一个文件且不压缩（fflate 按插入顺序写入）
  return zipSync(files, { level: 6 })
}

// 按 depth 生成嵌套的 <ol>（depth 只会比上一条多 1 层，更深的按多 1 层处理）
function navList(entries) {
  let out = '<ol>'
  let depth = 0
  entries.forEach((e, i) => {
    const d = Math.min(e.depth, depth + (i ? 1 : 0), 6)
    if (i) {
      if (d > depth) out += '<ol>'
      else { out += '</li>'; for (let k = depth; k > d; k--) out += '</ol></li>' }
    }
    depth = d
    out += `<li><a href="${e.href}">${escXml(e.title || '　')}</a>`
  })
  for (let k = depth; k > 0; k--) out += '</li></ol>'
  return out + '</li></ol>'
}
