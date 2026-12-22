// 自检（1.3.1）：只有 toc.ncx 的 EPUB 能读出目录；平铺目录里的小节不算章；太短的章不派段评。
// 用法：node scripts/test-toc.mjs（只写系统临时目录）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-toc-'))
process.env.MOREAD_DATA_DIR = path.join(tmp, 'data')
const { extractBook } = await import('../server/extract.js')
const { chaptersOf, isTinyUnit, setSectionsLoader } = await import('../server/proactive.js')

let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra ? '  ' + extra : ''}`); if (!ok) failed++ }

// 仿 calibre 输出：OPF 在根目录，只有 toc.ncx，章和节平铺在同一级
const body = t => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${t}</body></html>`
const long = n => `<p>${'宋代的制度与社会。'.repeat(n)}</p>`
const files = [
  ['cover.html', body('<img src="c.jpg"/>')],
  ['pre.html', body('<h1>再版说明</h1><p>短短一段。</p>')],
  ['ch1.html', body('<h1>第一章 建国</h1>' + long(80) + '<h2 id="s2">第二节 制度</h2>' + long(80))],
  ['ch1b.html', body('<h2>第三节 财政</h2>' + long(80))],
  ['ch2.html', body('<h1>第二章 政局</h1>' + long(80))],
  ['ch2b.html', body('<h2>一、新政</h2>' + long(80))],
  ['ch3.html', body('<h1>第三章 文化</h1>' + long(80))],
]
const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试书</dc:title></metadata><manifest>${files.map((f, i) => `<item id="i${i}" href="text/${f[0]}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${files.map((f, i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`
const nav = [['再版说明', 'pre.html'], ['第一章 建国', 'ch1.html'], ['第二节 制度', 'ch1.html#s2'], ['第三节 财政', 'ch1b.html'], ['第二章 政局', 'ch2.html'], ['一、新政', 'ch2b.html'], ['第三章 文化', 'ch3.html']]
const ncx = `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${nav.map(([t, h], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${t}</text></navLabel><content src="text/${h}"/></navPoint>`).join('')}</navMap></ncx>`
const zip = { mimetype: strToU8('application/epub+zip'), 'META-INF/container.xml': strToU8('<?xml version="1.0"?><container><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'), 'content.opf': strToU8(opf), 'toc.ncx': strToU8(ncx) }
for (const [name, html] of files) zip[`text/${name}`] = strToU8(html)
const file = path.join(tmp, 'test.epub')
fs.writeFileSync(file, zipSync(zip))

const book = await extractBook(file)
check('只有 toc.ncx 的 EPUB 读出目录', book.toc.length === nav.length, `${book.toc.length} 条`)
check('带锚点的目录项指向对的节', book.toc.find(t => t.title === '第二节 制度')?.section === 2)

const meta = { ...book, sections: undefined }
setSectionsLoader(() => book.sections)
const chapters = chaptersOf(meta, 10)
check('平铺目录里「第X节」「一、」不算章', chapters.map(c => c.title).join('|') === '第一章 建国|第二章 政局|第三章 文化', chapters.map(c => `${c.title} ${c.start}-${c.end}`).join(' | '))
check('第一章包含它的小节', chapters[0].start === 2 && chapters[0].end === 3)

// 没有目录时每个文件算一章：封面、再版说明很短，不派段评
const fallback = chaptersOf({ ...meta, toc: [] }, 10)
check('没有目录时退回每节一章', fallback.fallback === true && fallback.length === files.length)
check('封面、再版说明算很短', isTinyUnit('x', meta, fallback[0]) && isTinyUnit('x', meta, fallback[1]))
check('正文章节不算很短', !isTinyUnit('x', meta, fallback[2]))
// 扫描版没识别的页：只有单页算很短
const pdfMeta = { format: 'pdf', scanned: true, sectionBase: 1 }
setSectionsLoader(() => [{ index: 1, text: '' }, { index: 2, text: '' }, { index: 3, text: '' }])
check('扫描版单页（封面）算很短', isTinyUnit('x', pdfMeta, { start: 1, end: 1 }))
check('扫描版两页没识别不算很短', !isTinyUnit('x', pdfMeta, { start: 2, end: 3 }))

fs.rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `\n${failed} 项失败` : '\n全部通过')
process.exit(failed ? 1 : 0)
