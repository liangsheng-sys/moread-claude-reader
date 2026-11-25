// 网页导入：抓取（超时 / 大小上限 / 重定向 / 字符集解码）。只用 Node 内置 fetch。
import iconv from 'iconv-lite'

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export class FetchError extends Error {
  constructor(kind, message) { super(message); this.kind = kind }
}

const NET_CODES = {
  ENOTFOUND: '找不到这个网站（域名无法解析）',
  ECONNREFUSED: '网站拒绝了连接',
  ECONNRESET: '连接被中断',
  ETIMEDOUT: '连接超时',
  CERT_HAS_EXPIRED: '网站的安全证书已过期',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '网站的安全证书无法验证',
  DEPTH_ZERO_SELF_SIGNED_CERT: '网站的安全证书无法验证',
}

/**
 * @param {string} url
 * @param {{ timeout?: number, maxBytes?: number | ((headers: Headers) => number), referer?: string, accept?: string }} [opt]
 * @returns {Promise<{ status: number, finalUrl: string, headers: Headers, body: Buffer }>}
 */
export async function fetchBytes(url, { timeout = 20000, maxBytes = 5 * 1024 * 1024, referer, accept = 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5' } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  try {
    let res
    try {
      res = await fetch(url, {
        redirect: 'follow',
        signal: ctrl.signal,
        headers: { 'user-agent': UA, accept, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8', ...(referer ? { referer } : {}) },
      })
    } catch (e) {
      if (ctrl.signal.aborted) throw new FetchError('timeout', `等了 ${Math.round(timeout / 1000)} 秒网站还没有响应`)
      const code = e.cause?.code ?? e.code
      throw new FetchError('network', NET_CODES[code] ?? `连不上这个网站${code ? `（${code}）` : ''}`)
    }
    const status = res.status
    const finalUrl = res.url || url
    if (status >= 400) {
      try { await res.body?.cancel() } catch {}
      return { status, finalUrl, headers: res.headers, body: Buffer.alloc(0) }
    }
    const limit = typeof maxBytes === 'function' ? maxBytes(res.headers) : maxBytes
    const declared = Number(res.headers.get('content-length'))
    if (declared > limit) { try { await res.body?.cancel() } catch {} throw new FetchError('toobig', `文件太大（超过 ${Math.round(limit / 1048576)}MB）`) }
    const chunks = []
    let size = 0
    try {
      for await (const chunk of res.body) {
        size += chunk.length
        if (size > limit) { ctrl.abort(); throw new FetchError('toobig', `文件太大（超过 ${Math.round(limit / 1048576)}MB）`) }
        chunks.push(chunk)
      }
    } catch (e) {
      if (e instanceof FetchError) throw e
      if (ctrl.signal.aborted) throw new FetchError('timeout', `等了 ${Math.round(timeout / 1000)} 秒网页还没有下载完`)
      throw new FetchError('network', '下载到一半连接断了')
    }
    return { status, finalUrl, headers: res.headers, body: Buffer.concat(chunks) }
  } finally {
    clearTimeout(timer)
  }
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
