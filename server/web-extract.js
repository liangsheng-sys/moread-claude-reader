// 网页导入：用 Readability 提取正文，转成合法 XHTML 片段，并下载正文里的图片。
import { parseHTML } from 'linkedom'
import { Readability } from '@mozilla/readability'
import { escXml } from './epub-writer.js'
import { fetchBytes } from './web-fetch.js'

const MAX_IMAGES = 50
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 30 * 1024 * 1024 // 单篇图片总量上限，超了后面的图只留 alt

// 保留的标签（其余的把子内容展开），以及每种标签保留的属性
const KEEP = new Set('p div span a img h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em strong b i u s sub sup br hr table thead tbody tfoot tr td th caption figure figcaption small mark cite q abbr del ins kbd samp var time'.split(' '))
const VOID = new Set(['br', 'hr', 'img'])
const ATTRS = { td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], ol: ['start'] }
// 整个丢掉（连同内容）
const DROP = new Set('script style iframe form input button select textarea option object embed svg canvas video audio noscript template nav link meta head title dialog frame frameset applet map area'.split(' '))
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const clean = s => String(s ?? '').replace(INVALID_XML, '')

const abs = (href, base) => { try { return new URL(href, base).href } catch { return null } }

/** 懒加载图片：把 data-src 之类提到 src（Readability 之前做）。 */
function fixLazyImages(doc) {
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') || ''
    const lazy = ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc'].map(a => img.getAttribute(a)).find(Boolean)
    if (lazy && (!src || src.startsWith('data:image/gif') || /placeholder|blank|loading|spacer/i.test(src))) img.setAttribute('src', lazy)
    else if (!src) {
      const first = (img.getAttribute('srcset') || '').split(',')[0]?.trim().split(/\s+/)[0]
      if (first) img.setAttribute('src', first)
    }
  }
}

/**
 * @returns {{ title: string, byline: string, siteName: string, lang: string, textLength: number, contentHtml: string, base: string } | null}
 */
export function extractArticle(html, pageUrl) {
  const { document } = parseHTML(html)
  fixLazyImages(document)
  const baseHref = document.querySelector('base[href]')?.getAttribute('href')
  const base = (baseHref && abs(baseHref, pageUrl)) || pageUrl
  const meta = n => document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.getAttribute('content')?.trim() || ''
  const siteName = meta('og:site_name') || meta('application-name')
  const lang = document.documentElement?.getAttribute('lang') || ''
  let art
  try { art = new Readability(document, { keepClasses: false }).parse() } catch { art = null }
  if (!art || !art.content) return null
  return {
    title: (art.title || meta('og:title') || '').trim(),
    byline: (art.byline || meta('author') || meta('article:author') || '').replace(/\s+/g, ' ').trim(),
    siteName: (art.siteName || siteName || '').trim(),
    lang: art.lang || lang,
    textLength: (art.textContent || '').trim().length,
    contentHtml: art.content,
    base,
  }
}

function sniffImage(buf, ctype) {
  if (buf.length < 12) return null
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg'
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png'
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'gif'
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (/svg/i.test(ctype) || /^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(buf.toString('utf8', 0, 300))) return 'svg'
  return null
}

function dataUrlBytes(src) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?),(.*)$/is.exec(src)
  if (!m) return null
  try {
    const body = /;base64/i.test(m[2]) ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8')
    return { body, ctype: m[1] }
  } catch { return null }
}

async function pool(items, n, fn) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k) }
  }))
}

/**
 * 把 Readability 给出的正文转成 XHTML 片段，同时下载图片。
 * @param {string} contentHtml
 * @param {string} base 解析相对链接用的地址
 * @param {{ isTitleHeading?: (text: string) => boolean }} [opt] 第一个标题如果就是文章标题，去掉（EPUB 里另外放标题）
 * @returns {Promise<{ html: string, images: { name: string, data: Uint8Array }[], imageStats: { ok: number, failed: number } }>}
 */
export async function toXhtml(contentHtml, base, { isTitleHeading } = {}) {
  const { document } = parseHTML(`<!doctype html><html><body>${contentHtml}</body></html>`)
  const root = document.body

  // 先收集并下载图片
  const jobOf = new Map()   // <img> 元素 → 下载任务
  const byUrl = new Map()
  const jobs = []
  for (const el of root.querySelectorAll('img')) {
    const raw = (el.getAttribute('src') || '').trim()
    if (!raw) continue
    const url = raw.startsWith('data:') ? raw : abs(raw, base)
    if (!url || !/^(https?:|data:)/i.test(url)) continue
    if (!byUrl.has(url)) {
      if (jobs.length >= MAX_IMAGES) continue
      const j = { url }
      byUrl.set(url, j); jobs.push(j)
    }
    jobOf.set(el, byUrl.get(url))
  }
  const images = []
  let failed = 0
  let totalBytes = 0
  await pool(jobs, 4, async job => {
    try {
      if (totalBytes >= MAX_TOTAL_IMAGE_BYTES) throw new Error('budget')
      let body, ctype = ''
      if (job.url.startsWith('data:')) ({ body, ctype } = dataUrlBytes(job.url) ?? {})
      else {
        const r = await fetchBytes(job.url, { timeout: 15000, maxBytes: MAX_IMAGE_BYTES, referer: base, accept: 'image/*,*/*;q=0.5' })
        if (r.status >= 400) throw new Error(String(r.status))
        body = r.body; ctype = r.headers.get('content-type') || ''
      }
      const ext = body && body.length >= 100 ? sniffImage(body, ctype) : null
      if (!ext || body.length > MAX_IMAGE_BYTES) throw new Error('unsupported')
      if (totalBytes + body.length > MAX_TOTAL_IMAGE_BYTES) throw new Error('budget')
      totalBytes += body.length
      job.ext = ext; job.data = body
    } catch { failed++ }
  })
  for (const job of jobs) {
    if (!job.data) continue
    job.name = `i${images.length + 1}.${job.ext}`
    images.push({ name: job.name, data: new Uint8Array(job.data) })
  }

  // 序列化成 XHTML
  let headingChecked = !isTitleHeading
  const ser = node => {
    if (node.nodeType === 3) return escXml(clean(node.nodeValue))
    if (node.nodeType !== 1) return ''
    const tag = node.tagName.toLowerCase()
    if (DROP.has(tag)) return ''
    const inner = () => [...node.childNodes].map(ser).join('')
    if (!KEEP.has(tag)) return inner()
    if (!headingChecked && /^h[1-6]$/.test(tag)) {
      headingChecked = true
      if (isTitleHeading(node.textContent || '')) return ''
    }
    if (tag === 'img') {
      const alt = clean(node.getAttribute('alt') || '').trim()
      const name = jobOf.get(node)?.name
      if (!name) return alt ? `<span>${escXml(alt)}</span>` : ''
      return `<img src="img/${name}" alt="${escXml(alt)}"/>`
    }
    if (tag === 'a') {
      const href = abs((node.getAttribute('href') || '').trim(), base)
      if (!href || !/^(https?|mailto):/i.test(href)) return inner()
      return `<a href="${escXml(href)}">${inner()}</a>`
    }
    let attrs = ''
    for (const a of ATTRS[tag] ?? []) {
      const v = node.getAttribute(a)
      if (v && /^\d+$/.test(v)) attrs += ` ${a}="${v}"`
    }
    return VOID.has(tag) ? `<${tag}${attrs}/>` : `<${tag}${attrs}>${inner()}</${tag}>`
  }
  const html = [...root.childNodes].map(ser).join('')
  return { html, images, imageStats: { ok: images.length, failed } }
}
