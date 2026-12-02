// 网页导入：把网址变成书库里的 EPUB（或 PDF）。入口：startImport / runImport / getJob / extractUrls。
import fs from 'node:fs'
import path from 'node:path'
import { escXml, buildEpub } from './epub-writer.js'
import { load, save, newId, today } from './store.js'
import { getLibraryDir, scan } from './library.js'
import { fetchBytes, decodeHtml, FetchError } from './web-fetch.js'
import { extractArticle, toXhtml } from './web-extract.js'
import { T } from './i18n.js'

export { parseBookmarks } from './web-bookmarks.js'

const CONCURRENCY = 3
const HTML_MAX = 5 * 1024 * 1024
const PDF_MAX = 80 * 1024 * 1024
const MIN_TEXT = 120
const SUBDIR = '网页'

// ---------- 网址处理 ----------

const TRACKING = /^(utm_.*|fbclid|gclid|msclkid|mc_cid|mc_eid|igshid|spm|_hsenc|_hsmi|yclid)$/i

/** 规范化：去 # 片段和常见跟踪参数，主机名小写。无效返回 null。 */
export function normalizeUrl(raw) {
  let u
  try { u = new URL(String(raw).trim()) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  u.hash = ''
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k)
  return u.href
}

/** 从一大段文字（或字符串数组）里挑出 http(s) 网址，规范化后去重（保留原顺序）。 */
export function extractUrls(input) {
  const parts = Array.isArray(input) ? input : [input]
  const out = []
  const seen = new Set()
  for (const part of parts) {
    for (let m of String(part ?? '').match(/https?:\/\/[^\s<>"'`，。、；：！？）】》」』”’“‘（【《「『　]+/gi) ?? []) {
      // 末尾标点去掉；括号只在不成对时去掉（维基百科网址常以 ) 结尾）
      for (;;) {
        const last = m.slice(-1)
        if (/[.,;:!?'"\]}>]/.test(last)) m = m.slice(0, -1)
        else if (last === ')' && (m.match(/\)/g) ?? []).length > (m.match(/\(/g) ?? []).length) m = m.slice(0, -1)
        else break
      }
      const n = normalizeUrl(m)
      if (n && !seen.has(n)) { seen.add(n); out.push(n) }
    }
  }
  return out
}

// ---------- 文件名 ----------

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
export function safeName(title, fallback = '网页') {
  let s = String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim()
  s = [...s].slice(0, 80).join('').replace(/[. ]+$/, '').trim()
  if (!s || RESERVED.test(s)) s = fallback
  return s
}

function uniquePath(dir, base, ext) {
  let p = path.join(dir, base + ext)
  for (let n = 2; fs.existsSync(p); n++) p = path.join(dir, `${base} (${n})${ext}`)
  return p
}

function writeAtomic(file, data) {
  const tmp = file + '.part'
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, file)
}

// ---------- 去重记录 ----------

const records = () => load(null, 'web-imports', {})
const relPath = file => path.relative(getLibraryDir(), file).split(path.sep).join('/')
function existingRecord(url) {
  const r = records()[url]
  if (r && fs.existsSync(path.join(getLibraryDir(), r.file))) return r
  return null
}
function remember(urls, file, title) {
  const all = records()
  for (const u of new Set(urls)) all[u] = { file, title, at: new Date().toISOString() }
  save(null, 'web-imports', all)
}

// ---------- 单个网址 ----------

const LOGIN_PATH = /\/(log-?in|sign-?in|signin|passport|sso|auth|account\/login)\b|[?&]redirect(_uri|_url)?=/i
const LOGIN_TEXT = /登录|登陆|请先.{0,4}(登|注册)|sign in|log in|login|verify you are human|just a moment|captcha|验证码|人机验证|access denied/i

class Fail extends Error {}

function httpFail(status) {
  if (status === 401 || status === 403) throw new Fail(T('需要登录，或者被网站拦截了（{status}）', { status }))
  if (status === 404 || status === 410) throw new Fail(T('网页不存在（{status}），可能已经被删除', { status }))
  if (status === 429) throw new Fail(T('访问太频繁，被网站限制了（429），过一会儿再试'))
  if (status >= 500) throw new Fail(T('网站自己出错了（{status}），稍后再试', { status }))
  throw new Fail(T('打不开这个网页（{status}）', { status }))
}

const looksChinese = s => (s.match(/[一-鿿]/g)?.length ?? 0) > s.length * 0.15

async function importOne(url, { rescan, force }) {
  let res
  try {
    res = await fetchBytes(url, { timeout: 20000, maxBytes: h => /pdf/i.test(h.get('content-type') ?? '') ? PDF_MAX : HTML_MAX })
  } catch (e) {
    if (e instanceof FetchError) throw new Fail(e.kind === 'toobig' ? T('网页太大了（{reason}）', { reason: e.message }) : e.message) // blocked 的原因已经是人话
    throw e
  }
  if (res.status >= 400) httpFail(res.status)
  const ctype = res.headers.get('content-type') ?? ''
  const dir = path.join(getLibraryDir(), SUBDIR)
  fs.mkdirSync(dir, { recursive: true })
  const keys = [url, normalizeUrl(res.finalUrl)].filter(Boolean)
  const dup = !force && keys.map(existingRecord).find(Boolean)
  if (dup) return { status: 'skipped', title: dup.title, file: dup.file, reason: T('已经导入过（网址跳转到了已导入的页面）') }

  // PDF：原样存进书库
  if (/pdf/i.test(ctype) || res.body.subarray(0, 5).toString('latin1') === '%PDF-') {
    if (res.body.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Fail(T('这个链接说是 PDF，但内容不是有效的 PDF'))
    const cd = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1]
    let name = cd ? (() => { try { return decodeURIComponent(cd) } catch { return cd } })() : (() => { const b = path.basename(new URL(res.finalUrl).pathname) || ''; try { return decodeURIComponent(b) } catch { return b } })()
    name = safeName(name.replace(/\.pdf$/i, ''), new URL(res.finalUrl).hostname)
    const file = uniquePath(dir, name, '.pdf')
    writeAtomic(file, res.body)
    remember(keys, relPath(file), name)
    if (rescan) scan()
    return { title: name, file: relPath(file) }
  }
  if (!/html|xml|text\/plain/i.test(ctype) && ctype) throw new Fail(T('不是网页（内容类型 {type}）', { type: ctype.split(';')[0] }))

  const html = decodeHtml(res.body, ctype)
  const final = res.finalUrl
  const redirectedToLogin = LOGIN_PATH.test(new URL(final).pathname + new URL(final).search) && !LOGIN_PATH.test(new URL(url).pathname + new URL(url).search)
  const art = extractArticle(html, final)
  if (!art) {
    if (redirectedToLogin || LOGIN_TEXT.test(html.slice(0, 3000))) throw new Fail(T('需要登录，或者被网站拦截了'))
    throw new Fail(T('提取不出正文，这个页面可能不是文章（或者内容要靠 JavaScript 才显示）'))
  }
  if (redirectedToLogin) throw new Fail(T('需要登录（网页跳转到了登录页）'))
  if (art.textLength < MIN_TEXT) {
    if (LOGIN_TEXT.test(art.title + ' ' + art.contentHtml.slice(0, 2000))) throw new Fail(T('需要登录，或者被网站拦截了（正文很短，像是登录或验证页）'))
    throw new Fail(T('正文太短，不像文章（可能需要登录、被网站拦截，或内容靠 JavaScript 显示）'))
  }

  const host = new URL(final).hostname.replace(/^www\./, '')
  const title = art.title || host
  const site = art.siteName || host
  const author = art.byline || site
  const titleNorm = s => s.replace(/\s+/g, '').toLowerCase()
  const { html: body, images, imageStats } = await toXhtml(art.contentHtml, art.base, { isTitleHeading: t => titleNorm(t) === titleNorm(title) || titleNorm(title).includes(titleNorm(t)) && titleNorm(t).length > 4 })
  if (!body.replace(/<[^>]*>/g, '').trim()) throw new Fail(T('提取不出正文'))
  const lang = (art.lang || '').split('-')[0] ? art.lang : (looksChinese(body.replace(/<[^>]*>/g, '')) ? 'zh-CN' : 'en')
  const source = `<p class="source">来源：${escXml(site)} · <a href="${escXml(final)}">${escXml(final)}</a> · 抓取于 ${today()}</p>`
  const epub = buildEpub({
    title, author, language: lang, source: final,
    chapters: [{ title, html: `<h1>${escXml(title)}</h1>${source}${body}` }],
    images,
  })
  const file = uniquePath(dir, safeName(title, host), '.epub')
  writeAtomic(file, epub)
  remember(keys, relPath(file), title)
  if (rescan) scan()
  return { title, file: relPath(file), images: imageStats.ok, imagesFailed: imageStats.failed }
}

// ---------- 任务 ----------

const jobs = new Map()
const inFlight = new Set()

/**
 * 启动一批导入。立刻返回 { jobId, total, promise }；promise 在全部处理完后 resolve 为 job。
 * @param {string[] | string} urls 网址数组，或一大段含网址的文字
 * @param {{ force?: boolean, rescan?: boolean }} [opt]
 */
export function startImport(urls, { force = false, rescan = true } = {}) {
  const list = extractUrls(urls)
  const job = { id: newId(), total: list.length, done: 0, items: list.map(url => ({ url, status: 'pending' })) }
  jobs.set(job.id, job)
  if (jobs.size > 50) jobs.delete(jobs.keys().next().value)
  let next = 0
  const worker = async () => {
    while (next < job.items.length) {
      const item = job.items[next++]
      try {
        const old = !force && existingRecord(item.url)
        if (old) { Object.assign(item, { status: 'skipped', title: old.title, file: old.file, reason: T('已经导入过') }) }
        else if (inFlight.has(item.url)) Object.assign(item, { status: 'skipped', reason: T('这个网址正在导入') })
        else {
          inFlight.add(item.url)
          try { Object.assign(item, { status: 'ok' }, await importOne(item.url, { rescan, force })) } finally { inFlight.delete(item.url) }
        }
      } catch (e) {
        Object.assign(item, { status: 'failed', reason: e instanceof Fail ? e.message : T('出错了：{reason}', { reason: e.message }) })
      }
      job.done++
    }
  }
  const promise = Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker)).then(() => job)
  return { jobId: job.id, total: job.total, promise }
}

export const getJob = id => jobs.get(id) ?? null
