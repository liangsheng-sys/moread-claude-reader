// 网页导入：抓取（超时 / 大小上限 / 手动重定向 / 内网地址限制 / 字符集解码）。用 Node 内置 http(s)。
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import dns from 'node:dns'
import zlib from 'node:zlib'
import iconv from 'iconv-lite'
import { T } from './i18n.js'

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export class FetchError extends Error {
  constructor(kind, message) { super(message); this.kind = kind }
}

const netMsg = code => ({
  ENOTFOUND: () => T('找不到这个网站（域名无法解析）'),
  ECONNREFUSED: () => T('网站拒绝了连接'),
  ECONNRESET: () => T('连接被中断'),
  ETIMEDOUT: () => T('连接超时'),
  CERT_HAS_EXPIRED: () => T('网站的安全证书已过期'),
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: () => T('网站的安全证书无法验证'),
  DEPTH_ZERO_SELF_SIGNED_CERT: () => T('网站的安全证书无法验证'),
})[code]?.()

// ---------- 地址限制：不导入本机 / 局域网地址 ----------

export const BLOCKED_MSG = '不导入本机或局域网地址'   // i18n-ignore 常量，显示时由 blockedMsg() 翻
const blockedMsg = () => T('不导入本机或局域网地址')

/** 仅供测试：MOREAD_WEBIMPORT_ALLOW_LOOPBACK=1 时放行 127.0.0.0/8 和 ::1（测试用的本地假站在本机）；其余内网段仍然拒绝。默认不放行。 */
const allowLoopback = () => process.env.MOREAD_WEBIMPORT_ALLOW_LOOPBACK === '1'

function v4Blocked([a, b]) {
  if (a === 127) return !allowLoopback()
  return a === 0 || a === 10 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224
}

function parseV6(ip) {
  ip = ip.split('%')[0]
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip)
  if (m) {
    const q = m[2].split('.').map(Number)
    ip = m[1] + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16)
  }
  const [head, rest] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = rest === undefined ? [] : rest ? rest.split(':') : []
  const fill = rest === undefined ? [] : Array(Math.max(0, 8 - h.length - t.length)).fill('0')
  const w = [...h, ...fill, ...t].map(x => parseInt(x || '0', 16))
  return w.length === 8 && w.every(n => n >= 0 && n <= 0xffff) ? w : null
}

/** 这个 IP 该不该拒绝：回环、私网、CGNAT、link-local、ULA、未指定、组播、IPv4 映射等。无法解析的也拒绝。 */
export function isBlockedIp(ip) {
  const kind = net.isIP(ip)
  if (kind === 4) return v4Blocked(ip.split('.').map(Number))
  if (kind !== 6) return true
  const w = parseV6(ip)
  if (!w) return true
  const v4 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255]
  if (w.slice(0, 5).every(n => n === 0) && (w[5] === 0xffff || w[5] === 0)) {
    // ::ffff:a.b.c.d（映射）、::a.b.c.d（兼容）；:: 和 ::1 也落在这里
    if (w[5] === 0 && w[6] === 0 && w[7] <= 1) return w[7] === 0 || !allowLoopback()
    return v4Blocked(v4(w[6], w[7]))
  }
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every(n => n === 0)) return v4Blocked(v4(w[6], w[7])) // NAT64
  if (w[0] === 0x2002) return v4Blocked(v4(w[1], w[2])) // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return true // ULA
  if ((w[0] & 0xffc0) === 0xfe80) return true // link-local
  if ((w[0] & 0xff00) === 0xff00) return true // 组播
  return false
}

/** 给 http.request 用的 lookup：解析后检查，通过了就用这个结果去连（连的就是检查过的 IP，防 DNS rebinding）。 */
function safeLookup(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {} }
  dns.lookup(hostname, { all: true, verbatim: true }, (err, list) => {
    if (err) return cb(err)
    if (!list.length || list.some(a => isBlockedIp(a.address))) {
      const e = new Error(blockedMsg()); e.code = 'EMOREADBLOCKED'; return cb(e)
    }
    if (options?.all) return cb(null, list)
    cb(null, list[0].address, list[0].family)
  })
}

const MAX_REDIRECTS = 5

/**
 * 手动处理重定向（最多 5 跳），每一跳都检查目标地址。
 * @param {string} url
 * @param {{ timeout?: number, maxBytes?: number | ((headers: Headers) => number), referer?: string, accept?: string }} [opt]
 * @returns {Promise<{ status: number, finalUrl: string, headers: Headers, body: Buffer }>}
 */
export async function fetchBytes(url, { timeout = 20000, maxBytes = 5 * 1024 * 1024, referer, accept = 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5' } = {}) {
  const deadline = Date.now() + timeout
  let cur = url
  for (let hop = 0; ; hop++) {
    const r = await requestOnce(cur, { timeout: Math.max(1, deadline - Date.now()), fullTimeout: timeout, maxBytes, referer, accept })
    if (!r.redirect) return r
    if (hop >= MAX_REDIRECTS) throw new FetchError('network', T(T('网页跳转次数太多')))
    let next
    try { next = new URL(r.redirect, cur) } catch { throw new FetchError('network', T(T('网页跳转到了无效的地址'))) }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new FetchError('network', T(T('网页跳转到了不支持的地址')))
    cur = next.href
  }
}

function requestOnce(url, { timeout, fullTimeout, maxBytes, referer, accept }) {
  return new Promise((resolve, reject) => {
    let u
    try { u = new URL(url) } catch { return reject(new FetchError('network', T(T('网址无效')))) }
    // IP 字面量不会走 lookup，这里直接查
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host) && isBlockedIp(host)) return reject(new FetchError('blocked', blockedMsg()))
    let settled = false
    let timer
    const done = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); fn(v) }
    const lib = u.protocol === 'https:' ? https : http
    const req = lib.request(u, {
      method: 'GET', lookup: safeLookup, agent: false,
      headers: { 'user-agent': UA, accept, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8', 'accept-encoding': 'gzip, deflate, br', ...(referer ? { referer } : {}) },
    })
    let phase = 'connect'
    timer = setTimeout(() => {
      req.destroy()
      done(reject, new FetchError('timeout', phase === 'body' ? T('等了 {n} 秒网页还没有下载完', { n: Math.round(fullTimeout / 1000) }) : T('等了 {n} 秒网站还没有响应', { n: Math.round(fullTimeout / 1000) })))
    }, timeout)
    req.on('error', e => {
      if (e.code === 'EMOREADBLOCKED') return done(reject, new FetchError('blocked', blockedMsg()))
      if (phase === 'body') return done(reject, new FetchError('network', T('下载到一半连接断了')))
      const code = e.cause?.code ?? e.code
      done(reject, new FetchError('network', netMsg(code) ?? (code ? T('连不上这个网站（{code}）', { code }) : T('连不上这个网站'))))
    })
    req.on('response', res => {
      const status = res.statusCode
      const headers = new Headers()
      for (const [k, v] of Object.entries(res.headers)) { try { headers.set(k, Array.isArray(v) ? v.join(', ') : String(v)) } catch {} }
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) { res.resume(); return done(resolve, { redirect: res.headers.location }) }
      if (status >= 400) { res.resume(); return done(resolve, { status, finalUrl: url, headers, body: Buffer.alloc(0) }) }
      const limit = typeof maxBytes === 'function' ? maxBytes(headers) : maxBytes
      const tooBig = () => new FetchError('toobig', T('文件太大（超过 {n}MB）', { n: Math.round(limit / 1048576) }))
      if (Number(headers.get('content-length')) > limit) { req.destroy(); return done(reject, tooBig()) }
      phase = 'body'
      let stream = res
      const enc = String(res.headers['content-encoding'] || '').toLowerCase()
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip())
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate())
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress())
      const chunks = []
      let size = 0
      stream.on('data', c => {
        size += c.length
        if (size > limit) { req.destroy(); stream.destroy(); return done(reject, tooBig()) }
        chunks.push(c)
      })
      stream.on('end', () => done(resolve, { status, finalUrl: url, headers, body: Buffer.concat(chunks) }))
      const onErr = () => { req.destroy(); done(reject, new FetchError('network', T('下载到一半连接断了'))) }
      stream.on('error', onErr); res.on('error', onErr)
    })
    req.end()
  })
}

/** 按 HTTP 头 / BOM / <meta charset> 解码网页；都没有就先试 UTF-8，不合法再按 GB18030（兼容 GBK / GB2312）。 */
export function decodeHtml(buf, contentType = '') {
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.subarray(3).toString('utf8')
  if (buf[0] === 0xFF && buf[1] === 0xFE) return iconv.decode(buf, 'utf-16le')
  if (buf[0] === 0xFE && buf[1] === 0xFF) return iconv.decode(buf, 'utf-16be')
  let cs = /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1]
  if (!cs) {
    const head = buf.subarray(0, 4096).toString('latin1')
    cs = /<meta[^>]+charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(head)?.[1]
  }
  cs = cs?.toLowerCase()
  if (cs && /^(gb2312|gbk|gb_2312-80|x-gbk|gb18030)$/.test(cs)) cs = 'gb18030'
  if (cs && cs !== 'utf-8' && cs !== 'utf8' && iconv.encodingExists(cs)) return iconv.decode(buf, cs)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch {}
  return cs ? buf.toString('utf8') : iconv.decode(buf, 'gb18030')
}
