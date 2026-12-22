// 把 TXT / Markdown / MOBI / AZW3 / FB2 / CBZ 统一转成 EPUB（存成 data/books/<id>/converted.epub）。
// 之后前端（foliate-js）、正文提取、检索、批注锚点、阅读位置全部按 EPUB 那一套走，不再区分格式。
// 转换结果存盘后不会再变，所以同一本书的节划分是稳定的（批注不会错位）。
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { resolveObjectURL } from 'node:buffer'
import { unzlibSync, strFromU8 } from 'fflate'
import { safeUnzip } from './safe-unzip.js'
import { parse as parseHtml, TextNode, NodeType } from 'node-html-parser'
import { marked } from 'marked'
import iconv from 'iconv-lite'
import { buildEpub, escXml } from './epub-writer.js'
import { txtToChapters, detectMeta } from './txt-import.js'
import { T } from './i18n.js'

/** 要先转成 EPUB 才能读的扩展名 → 显示用的格式名 */
export const CONVERT_FORMATS = {
  '.txt': 'txt', '.md': 'md', '.markdown': 'md',
  '.mobi': 'mobi', '.azw3': 'azw3', '.azw': 'azw',
  '.fb2': 'fb2', '.fbz': 'fb2', '.cbz': 'cbz',
}
export const needsConvert = file => path.extname(file).toLowerCase() in CONVERT_FORMATS

/** @returns {Promise<{ epub: Uint8Array, format: string }>} */
export async function convertToEpub(file) {
  const ext = path.extname(file).toLowerCase()
  const format = CONVERT_FORMATS[ext]
  const base = path.basename(file, ext)
  const buf = await fs.readFile(file)
  let epub
  if (format === 'txt') {
    const t = txtToChapters(buf, base)
    epub = buildEpub({ title: t.title, author: t.author, chapters: t.chapters })
  } else if (format === 'md') epub = markdownToEpub(buf, base, path.dirname(file))
  else if (format === 'fb2') epub = fb2ToEpub(ext === '.fbz' ? unzipFb2(buf) : buf, base)
  else if (format === 'cbz') epub = cbzToEpub(buf, base)
  else epub = await mobiToEpub(buf, base)
  return { epub, format }
}

// ---------- 把 HTML 序列化成合法的 XHTML 片段 ----------

const VOID = new Set(['br', 'hr', 'img', 'col', 'wbr'])
const DROP = new Set(['script', 'style', 'link', 'meta', 'head', 'title', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'audio', 'video', 'source', 'canvas'])
const xmlSafe = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '')

/** ctx: { img(src) → 新路径 | null, href(href) → 新链接 } */
function xhtml(node, ctx) {
  if (node.nodeType === NodeType.TEXT_NODE) return escXml(xmlSafe(node.text))
  if (node.nodeType !== NodeType.ELEMENT_NODE) return ''
  const tag = (node.rawTagName ?? '').toLowerCase()
  if (!tag) return node.childNodes.map(c => xhtml(c, ctx)).join('')
  if (DROP.has(tag)) return ''
  const inner = () => node.childNodes.map(c => xhtml(c, ctx)).join('')
  if (tag === 'svg') {
    // MOBI 的封面常是 <svg><image/></svg> 包一张图
    const image = node.querySelector('image')
    const src = image?.getAttribute('xlink:href') ?? image?.getAttribute('href')
    const to = src && ctx.img?.(src)
    return to ? `<img src="${escXml(to)}" alt=""/>` : ''
  }
  const attrs = []
  for (const [k0, v] of Object.entries(node.attributes)) {
    const k = k0.toLowerCase()
    if (k.startsWith('on') || k.includes(':') || k === 'xmlns') continue
    if (k === 'src' && tag === 'img') {
      const to = ctx.img?.(v)
      if (!to) return ''
      attrs.push(` src="${escXml(to)}"`)
    } else if (k === 'href' && tag === 'a') {
      const to = ctx.href ? ctx.href(v) : v
      if (to) attrs.push(` href="${escXml(to)}"`)
    } else if (/^(id|alt|title|colspan|rowspan|style|lang|dir|width|height)$/.test(k) && !(k === 'style' && /expression|url\(/i.test(v))) attrs.push(` ${k}="${escXml(xmlSafe(v))}"`)
  }
  if (tag === 'img' && !node.getAttribute('alt')) attrs.push(' alt=""')
  if (tag === 'a' && !attrs.some(a => a.startsWith(' href'))) return inner()
  if (VOID.has(tag)) return `<${tag}${attrs.join('')}/>`
  return `<${tag}${attrs.join('')}>${inner()}</${tag}>`
}
const htmlToXhtml = (html, ctx = {}) => parseHtml(html, { blockTextElements: { script: false, style: false } }).childNodes.map(n => xhtml(n, ctx)).join('')

const MIME_EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }
function sniffExt(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[0] === 0x89 && b[1] === 0x50) return 'png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[8] === 0x57) return 'webp'
  if (strFromU8(b.subarray(0, 200)).includes('<svg')) return 'svg'
  return null
}

// ---------- Markdown ----------

function markdownToEpub(buf, base, dir) {
  const src = new TextDecoder().decode(buf).replace(/^﻿/, '')
  const tokens = marked.lexer(src)
  const count = d => tokens.filter(t => t.type === 'heading' && t.depth === d).length
  // 按一级标题分章；一级标题不够用（只有一个书名）就按二级标题分
  const level = count(1) >= 2 ? 1 : count(2) >= 2 ? 2 : 0
  const firstH1 = tokens.find(t => t.type === 'heading' && t.depth === 1)
  const meta = detectMeta(base, src)
  const title = firstH1 && count(1) === 1 ? firstH1.text.replace(/[*_`]/g, '') : meta.title
  const groups = []
  let cur = { title: '', tokens: [] }
  for (const t of tokens) {
    if (level && t.type === 'heading' && t.depth === level) {
      if (cur.tokens.some(x => x.type !== 'space')) groups.push(cur)
      cur = { title: t.text.replace(/[*_`]/g, ''), tokens: [t] }
    } else cur.tokens.push(t)
  }
  if (cur.tokens.some(x => x.type !== 'space')) groups.push(cur)
  if (!groups.length) groups.push({ title, tokens: [] })
  const images = []
  const seen = new Map()
  const chapters = groups.map((g, i) => {
    const list = g.tokens
    list.links = tokens.links
    const html = marked.parser(list)
    return { title: g.title || (i === 0 ? '前言' : `第 ${i + 1} 节`), html }
  })
  // 本地图片：同步读入并改写路径
  const ctx2 = {
    img: s => {
      if (/^(https?:|data:)/i.test(s)) return s
      if (seen.get(s)) return seen.get(s)
      try {
        const file = path.resolve(dir, decodeURIComponent(s.split(/[?#]/)[0]))
        const rel = path.relative(dir, file)
        if (rel.startsWith('..') || path.isAbsolute(rel)) return null   // 只收 md 所在目录以内的文件
        const data = fsSync.readFileSync(file)
        if (data.length > 8e6) return null
        const ext = sniffExt(data)
        if (!ext) return null   // 不是图片就不收
        const name = `i${images.length}.${ext}`
        images.push({ name, data: new Uint8Array(data) })
        seen.set(s, `img/${name}`)
        return `img/${name}`
      } catch { return null }
    },
    href: h => (/^(https?:|mailto:|#)/i.test(h) ? h : null),
  }
  const out = chapters.map(c => ({ title: c.title, html: htmlToXhtml(c.html, ctx2) }))
  return buildEpub({ title, author: meta.author, chapters: out, images })
}

// ---------- CBZ（漫画）：一页一节，没有文字 ----------

const IMG_RE = /\.(jpe?g|png|gif|webp)$/i
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true })
function cbzToEpub(buf, base) {
  const zip = safeUnzip(new Uint8Array(buf), f => IMG_RE.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name))
  const names = Object.keys(zip).sort(natural)
  if (!names.length) throw new Error(T('CBZ 里没有图片'))
  const pad = String(names.length).length
  const images = names.map((n, i) => ({ name: `p${String(i + 1).padStart(pad, '0')}.${n.split('.').pop().toLowerCase().replace('jpeg', 'jpg')}`, data: zip[n] }))
  const style = 'display:block;margin:0 auto;max-width:100%;max-height:96vh;object-fit:contain'
  const chapters = images.map((im, i) => ({ title: `第 ${i + 1} 页`, html: `<div style="text-align:center"><img src="img/${im.name}" alt="第 ${i + 1} 页" style="${style}"/></div>` }))
  return buildEpub({ title: base, chapters, images, toc: [{ title: base, chapter: 0 }] })
}

// ---------- FB2 ----------

function unzipFb2(buf) {
  const zip = safeUnzip(new Uint8Array(buf))
  const name = Object.keys(zip).find(n => n.toLowerCase().endsWith('.fb2')) ?? Object.keys(zip)[0]
  if (!name) throw new Error(T('FBZ 是空的'))
  return Buffer.from(zip[name])
}

function fb2ToEpub(buf, base) {
  const head = buf.subarray(0, 200).toString('latin1')
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8'
  const xml = (iconv.encodingExists(enc) ? iconv.decode(buf, enc) : buf.toString('utf8')).replace(/^﻿/, '')
  const root = parseHtml(xml, { blockTextElements: {} })
  const tg = n => (n.rawTagName ?? '').toLowerCase()
  const kids = (n, name) => n.childNodes.filter(c => c.nodeType === NodeType.ELEMENT_NODE && tg(c) === name)
  const find = (n, name) => n.querySelectorAll('*').find(c => tg(c) === name)
  const info = find(root, 'title-info')
  const title = find(info ?? root, 'book-title')?.text.trim() || base
  const authorEl = info && find(info, 'author')
  const author = authorEl ? ['first-name', 'middle-name', 'last-name'].map(k => find(authorEl, k)?.text.trim()).filter(Boolean).join(' ') || find(authorEl, 'nickname')?.text.trim() || '' : ''
  const language = find(info ?? root, 'lang')?.text.trim() || 'zh-CN'

  const images = []
  const imgByHref = new Map()
  for (const b of root.querySelectorAll('*').filter(n => tg(n) === 'binary')) {
    const id = b.getAttribute('id')
    const data = Buffer.from(b.text.replace(/\s+/g, ''), 'base64')
    const ext = sniffExt(data) ?? MIME_EXT[b.getAttribute('content-type')] ?? 'jpg'
    const name = `b${images.length}.${ext}`
    images.push({ name, data: new Uint8Array(data) })
    imgByHref.set(id, `img/${name}`)
  }

  // 章节：每个 body 的顶层 section 一章；整本书套在一个 section 里时，再往里取一层
  const bodies = root.querySelectorAll('*').filter(n => tg(n) === 'body')
  let secCounter = 0
  const pieces = [] // { title, node, depth0: 目录深度, notes? }
  for (const body of bodies) {
    let secs = kids(body, 'section')
    if (secs.length === 1 && kids(secs[0], 'section').length >= 2) secs = kids(secs[0], 'section')
    const isNotes = (body.getAttribute('name') ?? '') === 'notes'
    if (!secs.length) { pieces.push({ title: isNotes ? '注释' : (find(body, 'title')?.text.trim() || title), node: body }); continue }
    for (const s of secs) {
      // 没有 <title> 的书（比如 calibre 转出来的），用开头那个短短的一段当标题
      const lead = kids(s, 'p')[0]?.text.replace(/\s+/g, ' ').trim()
      pieces.push({ title: kids(s, 'title')[0]?.text.replace(/\s+/g, ' ').trim() || (lead && lead.length <= 30 ? lead : '') || (isNotes ? '注释' : `第 ${pieces.length + 1} 节`), node: s })
    }
  }
  // 给没有 id 的 section 补 id（目录锚点用），并记下每个 id 属于哪一章（脚注链接用）
  const chapterOf = new Map()
  pieces.forEach((p, i) => {
    for (const el of [p.node, ...p.node.querySelectorAll('*')]) {
      if (tg(el) === 'section' && !el.getAttribute('id')) el.setAttribute('id', `s${secCounter++}`)
      const id = el.getAttribute?.('id')
      if (id) chapterOf.set(id, i)
    }
  })
  const href = h => {
    const id = h?.startsWith('#') ? h.slice(1) : null
    if (id && chapterOf.has(id)) return `c${chapterOf.get(id)}.xhtml#${id}`
    return /^(https?:|mailto:)/i.test(h ?? '') ? h : null
  }

  const inline = n => n.childNodes.map(render).join('')
  const para = (n, name) => `<${name}>${inline(n)}</${name}>`
  const render = (n, depth = 0) => {
    if (n.nodeType === NodeType.TEXT_NODE) return escXml(xmlSafe(n.text))
    if (n.nodeType !== NodeType.ELEMENT_NODE) return ''
    const t = tg(n)
    switch (t) {
      case 'p': return para(n, 'p')
      case 'v': return `${inline(n)}<br/>`
      case 'subtitle': return `<p><strong>${inline(n)}</strong></p>`
      case 'text-author': return `<p style="text-align:right"><em>${inline(n)}</em></p>`
      case 'empty-line': return '<br/>'
      case 'emphasis': return `<em>${inline(n)}</em>`
      case 'strong': return `<strong>${inline(n)}</strong>`
      case 'strikethrough': return `<s>${inline(n)}</s>`
      case 'sub': case 'sup': case 'code': return `<${t}>${inline(n)}</${t}>`
      case 'style': return inline(n)
      case 'a': { const to = href(n.getAttribute('l:href') ?? n.getAttribute('xlink:href') ?? n.getAttribute('href')); return to ? `<a href="${escXml(to)}">${inline(n)}</a>` : inline(n) }
      case 'image': {
        const to = imgByHref.get((n.getAttribute('l:href') ?? n.getAttribute('xlink:href') ?? n.getAttribute('href') ?? '').replace(/^#/, ''))
        return to ? `<img src="${to}" alt=""/>` : ''
      }
      case 'title': return `<h${Math.min(depth + 2, 6)}>${n.childNodes.filter(c => tg(c) !== 'empty-line').map(c => tg(c) === 'p' ? inline(c) : render(c)).join('<br/>')}</h${Math.min(depth + 2, 6)}>`
      case 'section': return `<div id="${escXml(n.getAttribute('id'))}">${n.childNodes.map(c => render(c, depth + 1)).join('')}</div>`
      case 'poem': return `<blockquote>${n.childNodes.map(c => render(c, depth)).join('')}</blockquote>`
      case 'stanza': return `<p>${inline(n)}</p>`
      case 'epigraph': case 'cite': return `<blockquote>${n.childNodes.map(c => render(c, depth)).join('')}</blockquote>`
      case 'annotation': return `<div>${n.childNodes.map(c => render(c, depth)).join('')}</div>`
      case 'table': return `<table>${inline(n)}</table>`
      case 'tr': return `<tr>${inline(n)}</tr>`
      case 'th': case 'td': return `<${t}>${inline(n)}</${t}>`
      case 'body': return n.childNodes.map(c => render(c, depth)).join('')
      default: return inline(n)
    }
  }
  const chapters = pieces.map(p => ({ title: p.title, html: render(p.node) }))
  // 目录：每章一条，章内的小节作为下一层
  const toc = []
  pieces.forEach((p, i) => {
    toc.push({ title: p.title, chapter: i, depth: 0 })
    for (const s of p.node.querySelectorAll('*').filter(e => tg(e) === 'section' && e !== p.node)) {
      const st = kids(s, 'title')[0]?.text.replace(/\s+/g, ' ').trim()
      if (st) toc.push({ title: st, chapter: i, anchor: s.getAttribute('id'), depth: 1 })
    }
  })
  if (!chapters.length) throw new Error(T('FB2 里没有正文'))
  return buildEpub({ title, author, language, chapters, images, toc })
}

// ---------- MOBI / AZW3：借 foliate-js 的解析器（它要浏览器的 DOMParser，用 linkedom 补上） ----------

let mobiLib = null
async function loadMobiLib() {
  if (mobiLib) return mobiLib
  const { parseHTML, DOMParser } = await import('linkedom')
  const { window } = parseHTML('<html></html>')
  globalThis.DOMParser ??= DOMParser
  globalThis.document ??= window.document
  // linkedom 没有 XMLSerializer；mobi.js 只用它把 Document 转回字符串
  globalThis.XMLSerializer ??= class { serializeToString(n) { return n.toString() } }
  globalThis.CSS ??= { escape: s => String(s).replace(/[^\w-]/g, c => '\\' + c) }
  mobiLib = await import('../vendor/foliate-js/mobi.js')
  return mobiLib
}

async function blobBytes(url) {
  const blob = resolveObjectURL(url)
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null
}

async function mobiToEpub(buf, base) {
  const { MOBI, isMOBI } = await loadMobiLib()
  const file = new File([buf], base + '.mobi')
  if (!(await isMOBI(file))) throw new Error(T('不是有效的 MOBI / AZW3 文件（可能带 DRM，或是不受支持的格式）'))
  const book = await new MOBI({ unzlib: unzlibSync }).open(file)
  try {
    const md = book.metadata ?? {}
    const first = v => (Array.isArray(v) ? v[0] : v)
    const str = v => (typeof v === 'string' ? v : first(v)?.['@value'] ?? (v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v)[0] : first(v)) ?? '')
    const title = String(str(md.title) || base)
    const author = (Array.isArray(md.author) ? md.author : [md.author]).map(a => (typeof a === 'string' ? a : a?.name ?? '')).filter(Boolean).join(', ')
    const language = String(first(md.language) || 'zh-CN')

    // 第一遍：取每节的 XHTML，空节（只有分页符）丢掉，记下旧序号 → 新序号
    const raws = []
    for (let i = 0; i < book.sections.length; i++) {
      let text = ''
      try { text = new TextDecoder().decode(await blobBytes(await book.sections[i].load())) } catch { /* 个别节解析失败就跳过 */ }
      raws.push(text)
    }
    const images = []
    const imgByUrl = new Map()
    const imgFor = async url => {
      if (imgByUrl.has(url)) return imgByUrl.get(url)
      const data = url.startsWith('blob:') ? await blobBytes(url) : null
      let to = null
      if (data?.length) {
        const ext = sniffExt(data)
        if (ext) { const name = `m${images.length}.${ext}`; images.push({ name, data }); to = `img/${name}` }
      }
      imgByUrl.set(url, to)
      return to
    }
    // 先把所有图片 blob 取出来（xhtml 序列化是同步的）
    for (const t of raws) for (const m of t.matchAll(/blob:[^"'\s)<>]+/g)) await imgFor(m[0])

    const keep = [] // { old, html }
    const newIndex = new Map()
    const resolve = async href => { try { return await book.resolveHref(href) } catch { return null } }
    // 书内链接：先把所有 filepos: / kindle: 链接解析成节号（resolveHref 对 KF8 是异步的）
    const links = new Map()
    for (const t of raws) for (const m of t.matchAll(/href=["']((?:filepos|kindle):[^"']+)["']/g)) {
      const h = m[1].replace(/&amp;/g, '&')
      if (!links.has(h)) links.set(h, await resolve(h))
    }
    const ctx = {
      img: s => imgByUrl.get(s) ?? null,
      href: h => {
        if (!h) return null
        if (/^(https?:|mailto:)/i.test(h)) return h
        if (h.startsWith('#')) return h
        const r = /^(filepos:|kindle:)/.test(h) ? links.get(h) : null
        if (!r) return null
        const fp = /^filepos:(\d+)/.exec(h)
        return `@@${r.index}@@${fp ? '#filepos' + Number(fp[1]) : ''}`
      },
    }
    raws.forEach((text, old) => {
      if (!text) return
      const root = parseHtml(text, { blockTextElements: { script: false, style: false } })
      const body = root.querySelector('body') ?? root
      const hasText = body.text.replace(/\s/g, '').length > 0
      if (!hasText && !body.querySelector('img, svg, image')) return
      newIndex.set(old, keep.length)
      keep.push({ old, html: body.childNodes.map(n => xhtml(n, ctx)).join('') })
    })
    if (!keep.length) throw new Error(T('没有解析出正文'))
    // MOBI6 的 filepos 锚点：mobi.js 在原文里插了 <a id="fileposN">，保留下来即可（id 属性在白名单里）
    const chapters = keep.map(k => ({ title: '', html: k.html.replace(/@@(\d+)@@/g, (_, o) => `c${newIndex.get(Number(o)) ?? 0}.xhtml`) }))

    // 目录
    const toc = []
    const walk = async (items, depth) => {
      for (const it of items ?? []) {
        const r = it.href ? await resolve(it.href) : null
        const ch = r && newIndex.get(r.index)
        const fp = /^filepos:(\d+)/.exec(it.href ?? '')
        if (ch != null && (it.label ?? '').trim()) toc.push({ title: it.label.trim(), chapter: ch, anchor: fp ? 'filepos' + Number(fp[1]) : undefined, depth })
        await walk(it.subitems, depth + 1)
      }
    }
    await walk(book.toc, 0)
    // 没有锚点的目录项在同一节里无法定位到节内，但节划分和标题仍然对；MOBI6 的锚点已在上面保留
    chapters.forEach((c, i) => { c.title = toc.find(t => t.chapter === i)?.title ?? '' })
    return buildEpub({ title, author, language, chapters, images, toc: toc.length ? toc : undefined })
  } finally {
    try { book.destroy?.() } catch { /* ignore */ }
  }
}
