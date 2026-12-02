// MDict 词典（.mdx / .mdd）读取器。
// 依据 writemdict 项目的 fileformat.md（MIT）实现，没有参考其它实现的代码。
// RIPEMD-128 依据公开的算法规范（Dobbertin / Bosselaers / Preneel 1996）。
// 只读头和块索引，按需读块并解压，带一个小 LRU 缓存，不把整本词典载入内存。
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { T } from './i18n.js'

// ───────────────────────── RIPEMD-128 ─────────────────────────
const RL = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
  1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2]
const RR = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
  6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
  8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14]
const SL = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
  7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
  11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12]
const SR = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
  9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
  15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8]
const KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc]
const KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x00000000]
const F = [
  (x, y, z) => x ^ y ^ z,
  (x, y, z) => (x & y) | (~x & z),
  (x, y, z) => (x | ~y) ^ z,
  (x, y, z) => (x & z) | (y & ~z),
]
const rol = (x, n) => (x << n) | (x >>> (32 - n))

export function ripemd128(buf) {
  const len = buf.length
  const total = (len + 9 + 63) & ~63
  const m = Buffer.alloc(total)
  buf.copy(m)
  m[len] = 0x80
  m.writeUInt32LE((len * 8) >>> 0, total - 8)
  m.writeUInt32LE(Math.floor(len / 0x20000000) >>> 0, total - 4)
  let h0 = 0x67452301, h1 = 0xefcdab89 | 0, h2 = 0x98badcfe | 0, h3 = 0x10325476
  const X = new Array(16)
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) X[i] = m.readInt32LE(off + i * 4)
    let a = h0, b = h1, c = h2, d = h3
    let a2 = h0, b2 = h1, c2 = h2, d2 = h3
    for (let j = 0; j < 64; j++) {
      const r = j >> 4
      let t = rol((a + F[r](b, c, d) + X[RL[j]] + KL[r]) | 0, SL[j])
      a = d; d = c; c = b; b = t
      t = rol((a2 + F[3 - r](b2, c2, d2) + X[RR[j]] + KR[r]) | 0, SR[j])
      a2 = d2; d2 = c2; c2 = b2; b2 = t
    }
    const t = (h1 + c + d2) | 0
    h1 = (h2 + d + a2) | 0
    h2 = (h3 + a + b2) | 0
    h3 = (h0 + b + c2) | 0
    h0 = t
  }
  const out = Buffer.alloc(16)
  out.writeInt32LE(h0, 0); out.writeInt32LE(h1, 4); out.writeInt32LE(h2, 8); out.writeInt32LE(h3, 12)
  return out
}

// ───────────────────────── 通用小工具 ─────────────────────────
export function adler32(buf) {
  let a = 1, b = 0
  const n = buf.length
  for (let i = 0; i < n;) {
    const end = Math.min(i + 5552, n)
    for (; i < end; i++) { a += buf[i]; b += a }
    a %= 65521; b %= 65521
  }
  return ((b << 16) | a) >>> 0
}

class LRU {
  constructor(maxBytes, maxItems) { this.max = maxBytes; this.maxItems = maxItems; this.map = new Map(); this.bytes = 0 }
  get(k) {
    const v = this.map.get(k)
    if (v === undefined) return undefined
    this.map.delete(k); this.map.set(k, v)
    return v.value
  }
  set(k, value, size) {
    const old = this.map.get(k)
    if (old) { this.bytes -= old.size; this.map.delete(k) }
    this.map.set(k, { value, size })
    this.bytes += size
    while (this.map.size > 1 && (this.bytes > this.max || this.map.size > this.maxItems)) {
      const first = this.map.keys().next().value
      this.bytes -= this.map.get(first).size
      this.map.delete(first)
    }
  }
}

const bad = msg => new Error(T('词典文件已损坏或格式异常：{msg}', { msg }))
const MAX_BLOCK = 1 << 30

function num(buf, off, width) {
  if (off < 0 || off + width > buf.length) throw bad('数据越界')
  if (width === 4) return buf.readUInt32BE(off)
  const v = buf.readBigUInt64BE(off)
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw bad('数值过大')
  return Number(v)
}

function parseAttrs(xml) {
  const attrs = {}
  const unesc = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const l = e.toLowerCase()
    if (l === 'lt') return '<'
    if (l === 'gt') return '>'
    if (l === 'amp') return '&'
    if (l === 'quot') return '"'
    if (l === 'apos') return "'"
    const cp = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10)
    try { return String.fromCodePoint(cp) } catch { return m }
  })
  for (const m of xml.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) attrs[m[1]] = unesc(m[2])
  return attrs
}

const stripTags = s => s.replace(/<[^>]*>/g, '').trim()

function normEncoding(name, resource) {
  if (resource) return 'utf16le'
  const n = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!n || n.startsWith('utf8')) return 'utf8'
  if (n.startsWith('utf16')) return 'utf16le'
  if (n === 'gbk' || n === 'gb2312' || n === 'gb18030') return 'gb18030'
  if (n === 'big5') return 'big5'
  throw new Error(T('这本词典使用了暂不支持的文字编码：{name}', { name }))
}

const decoders = {}
function decodeText(buf, enc) {
  if (enc === 'utf8') return buf.toString('utf8')
  if (enc === 'utf16le') return buf.toString('utf16le')
  return (decoders[enc] ??= new TextDecoder(enc)).decode(buf)
}

const STRIP_RE = /[\p{P}\s]/gu

// ───────────────────────── 读取器 ─────────────────────────
export class MdictReader {
  constructor(filePath, { resource } = {}) {
    this.file = filePath
    this.resource = resource ?? /\.mdd$/i.test(filePath)
    this.fd = fs.openSync(filePath, 'r')
    try {
      this.size = fs.fstatSync(this.fd).size
      this.#open()
    } catch (e) {
      try { fs.closeSync(this.fd) } catch { /* ignore */ }
      throw e
    }
    this.keyCache = new LRU(32 << 20, 24)
    this.recCache = new LRU(64 << 20, 12)
  }

  #read(off, len) {
    if (off < 0 || len < 0 || off + len > this.size) throw bad('读取范围超出文件')
    const buf = Buffer.alloc(len)
    let got = 0
    while (got < len) {
      const n = fs.readSync(this.fd, buf, got, len - got, off + got)
      if (n <= 0) throw bad('文件被截断')
      got += n
    }
    return buf
  }

  #open() {
    // 头
    const lenBuf = this.#read(0, 4)
    const hlen = lenBuf.readUInt32BE(0)
    if (hlen < 2 || hlen > (1 << 24)) throw bad('文件头长度异常，这可能不是 MDict 词典')
    const hbuf = this.#read(4, hlen)
    const hsum = this.#read(4 + hlen, 4).readUInt32LE(0)
    if (adler32(hbuf) !== hsum) throw bad('文件头校验失败')
    const attrs = (this.header = parseAttrs(hbuf.toString('utf16le')))
    this.version = parseFloat(attrs.GeneratedByEngineVersion ?? attrs.RequiredEngineVersion ?? '')
    if (!(this.version > 0)) throw bad('读不出词典版本号')
    if (this.version >= 3) throw new Error(T('这本词典是 MDict 3.0 格式，暂不支持'))
    if (this.version < 1 || this.version >= 3) throw new Error(T('不支持的 MDict 版本：{version}', { version: this.version }))
    const encrypted = /^yes$/i.test(attrs.Encrypted ?? '') ? 1 : (parseInt(attrs.Encrypted ?? '0', 10) || 0)
    if (encrypted & 1) throw new Error(T('这本词典需要注册码才能打开，暂不支持'))
    this.v2 = this.version >= 2
    this.encoding = normEncoding(attrs.Encoding, this.resource)
    this.unit = this.encoding === 'utf16le' ? 2 : 1
    this.caseSensitive = /^(yes|true)$/i.test(attrs.KeyCaseSensitive ?? '')
    this.strip = !this.resource && !/^no$/i.test(attrs.StripKey ?? 'Yes')
    this.declaredTitle = stripTags(attrs.Title ?? '')
    this.title = this.declaredTitle || path.basename(this.file).replace(/\.[^.]*$/, '')
    this.description = stripTags(attrs.Description ?? '')
    this.#parseStyleSheet(attrs.StyleSheet ?? '')

    // 键区头
    const W = this.v2 ? 8 : 4
    let pos = 4 + hlen + 4
    const kh = this.#read(pos, this.v2 ? 44 : 16)
    if (this.v2 && adler32(kh.subarray(0, 40)) !== kh.readUInt32BE(40)) throw bad('键区头校验失败')
    const numBlocks = num(kh, 0, W), numEntries = num(kh, W, W)
    let idxDecomp = 0, idxComp, keyBlocksLen
    if (this.v2) { idxDecomp = num(kh, 16, 8); idxComp = num(kh, 24, 8); keyBlocksLen = num(kh, 32, 8) }
    else { idxComp = num(kh, 8, 4); keyBlocksLen = num(kh, 12, 4) }
    pos += kh.length
    this.numEntries = numEntries

    // 键索引
    let idx = this.#read(pos, idxComp)
    pos += idxComp
    if (this.v2) {
      if (idx.length < 8) throw bad('键索引过短')
      if (encrypted & 2) {
        const key = ripemd128(Buffer.concat([idx.subarray(4, 8), Buffer.from([0x95, 0x36, 0, 0])]))
        idx = Buffer.from(idx)
        let prev = 0x36
        for (let i = 8; i < idx.length; i++) {
          const c = idx[i], j = i - 8
          const t = ((c >> 4) | (c << 4)) & 0xff
          idx[i] = t ^ prev ^ (j & 0xff) ^ key[j % 16]
          prev = c
        }
      }
      idx = this.#inflate(idx, idxDecomp)
    }
    const blocks = (this.keyBlocks = [])
    let p = 0, compOff = pos
    const nlen = this.v2 ? 2 : 1
    const readWord = () => {
      const size = nlen === 2 ? idx.readUInt16BE(p) : idx[p]
      p += nlen
      const bytes = size * this.unit
      const extra = this.v2 ? this.unit : 0
      if (p + bytes + extra > idx.length) throw bad('键索引越界')
      const w = decodeText(idx.subarray(p, p + bytes), this.encoding)
      p += bytes + extra
      return w
    }
    try {
      for (let i = 0; i < numBlocks; i++) {
        const n = num(idx, p, W); p += W
        const first = readWord(), last = readWord()
        const compSize = num(idx, p, W), decompSize = num(idx, p + W, W); p += 2 * W
        blocks.push({ n, first, last, nf: this.#norm(first), nl: this.#norm(last), compOff, compSize, decompSize })
        compOff += compSize
      }
    } catch (e) {
      if (e instanceof RangeError) throw bad('键索引越界')
      throw e
    }
    if (compOff - pos > keyBlocksLen + 8 || compOff > this.size) throw bad('键块区超出文件')
    pos += keyBlocksLen

    // 记录区
    const RW = this.v2 ? 8 : 4
    const rh = this.#read(pos, RW * 4)
    const rn = num(rh, 0, RW), rindex = num(rh, RW * 2, RW)
    pos += RW * 4
    if (rindex !== rn * 2 * RW) throw bad('记录索引长度不符')
    const ri = this.#read(pos, rindex)
    pos += rindex
    const rec = (this.recBlocks = [])
    let start = 0
    for (let i = 0; i < rn; i++) {
      const compSize = num(ri, i * 2 * RW, RW), decompSize = num(ri, i * 2 * RW + RW, RW)
      rec.push({ start, compOff: pos, compSize, decompSize })
      start += decompSize; pos += compSize
    }
    if (pos > this.size) throw bad('记录区超出文件')
    this.recTotal = start
  }

  #parseStyleSheet(raw) {
    this.styles = null
    if (!raw.trim()) return
    const lines = raw.split(/\r?\n/)
    const map = new Map()
    for (let i = 0; i + 2 < lines.length + 1; i += 3) {
      const id = (lines[i] ?? '').trim()
      if (/^\d+$/.test(id)) map.set(id, [lines[i + 1] ?? '', lines[i + 2] ?? ''])
    }
    if (map.size) this.styles = map
  }

  #applyStyles(html) {
    if (!this.styles || !html.includes('`')) return html
    // `n` 开启第 n 号样式，作用到下一个 `m` 之前；每段用开、闭标签包起来
    const parts = html.split(/`(\d+)`/)
    let out = parts[0]
    for (let i = 1; i < parts.length; i += 2) {
      const st = this.styles.get(parts[i])
      out += st ? st[0] + parts[i + 1] + (st[1] ?? '') : '`' + parts[i] + '`' + parts[i + 1]
    }
    return out
  }

  #norm(w) {
    if (this.resource) return this.caseSensitive ? w : w.toLowerCase()
    if (!this.caseSensitive) w = w.toLowerCase()
    if (this.strip) w = w.replace(STRIP_RE, '')
    return w
  }

  /** 解一个"类型 + 校验和 + 数据"的块。 */
  #inflate(raw, decompSize) {
    if (raw.length < 8) throw bad('数据块过短')
    const type = raw.readUInt32LE(0), sum = raw.readUInt32BE(4)
    if (decompSize > MAX_BLOCK) throw bad('数据块过大')
    const body = raw.subarray(8)
    let out
    if (type === 0) out = body
    else if (type === 2) {
      try { out = zlib.inflateSync(body, { maxOutputLength: Math.max(decompSize, 1) + 16 }) } catch { throw bad('zlib 解压失败') }
    } else if (type === 1) throw new Error(T('这本词典用了 LZO 压缩，暂不支持'))
    else throw bad(`未知的压缩类型 ${type}`)
    if (out.length !== decompSize) throw bad('解压后长度不符')
    if (adler32(out) !== sum) throw bad('数据块校验失败')
    return out
  }

  #readBlock(b) {
    return this.#inflate(this.#read(b.compOff, b.compSize), b.decompSize)
  }

  #keyEntries(bi) {
    const hit = this.keyCache.get(bi)
    if (hit) return hit
    const b = this.keyBlocks[bi]
    const buf = this.#readBlock(b)
    const W = this.v2 ? 8 : 4, u = this.unit
    const offs = [], keys = []
    let p = 0
    while (p < buf.length) {
      const off = num(buf, p, W); p += W
      let e = p
      if (u === 1) { while (e < buf.length && buf[e] !== 0) e++ }
      else { while (e + 1 < buf.length && (buf[e] !== 0 || buf[e + 1] !== 0)) e += 2 }
      if (e >= buf.length + (u === 1 ? 0 : -1)) throw bad('键块里的词条没有结束符')
      keys.push(decodeText(buf.subarray(p, e), this.encoding))
      offs.push(off)
      p = e + u
    }
    if (keys.length !== b.n) throw bad('键块词条数与索引不符')
    const v = { offs, keys, norm: keys.map(k => this.#norm(k)) }
    this.keyCache.set(bi, v, buf.length * 3 + 1024)
    return v
  }

  #recBlock(i) {
    const hit = this.recCache.get(i)
    if (hit) return hit
    const buf = this.#readBlock(this.recBlocks[i])
    this.recCache.set(i, buf, buf.length)
    return buf
  }

  #findRecBlock(off) {
    const rb = this.recBlocks
    let lo = 0, hi = rb.length - 1
    if (!rb.length || off < 0 || off >= this.recTotal) throw bad('记录偏移越界')
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (rb[mid].start <= off) lo = mid; else hi = mid - 1
    }
    return lo
  }

  /** 读 [start, end) 的记录；end 为 null 时读到结束符（mdx 文本）。 */
  #readRecord(start, end) {
    const parts = []
    let bi = this.#findRecBlock(start)
    let pos = start
    const u = this.unit
    for (;;) {
      const rb = this.recBlocks[bi], buf = this.#recBlock(bi)
      const local = pos - rb.start
      if (end !== null) {
        const stop = Math.min(end, rb.start + buf.length) - rb.start
        parts.push(buf.subarray(local, Math.max(stop, local)))
        pos = rb.start + stop
        if (pos >= end) break
      } else {
        let e = local
        if (u === 1) { const z = buf.indexOf(0, local); e = z < 0 ? buf.length : z }
        else { while (e + 1 < buf.length && (buf[e] !== 0 || buf[e + 1] !== 0)) e += 2; if (e + 1 >= buf.length) e = buf.length }
        parts.push(buf.subarray(local, e))
        if (e < buf.length) break
        pos = rb.start + buf.length
      }
      if (++bi >= this.recBlocks.length) break
    }
    return parts.length === 1 ? Buffer.from(parts[0]) : Buffer.concat(parts)
  }

  #entryData(bi, ei) {
    const ent = this.#keyEntries(bi)
    const start = ent.offs[ei]
    let end
    if (ei + 1 < ent.offs.length) end = ent.offs[ei + 1]
    else if (bi + 1 < this.keyBlocks.length) end = this.#keyEntries(bi + 1).offs[0]
    else end = this.recTotal
    if (!(end >= start)) end = this.recTotal
    return this.#readRecord(start, end)
  }

  /** 候选块：先取首尾范围包含目标的块；一个都没有，就看插入位置左右的块。 */
  #candidates(nq) {
    const kb = this.keyBlocks, out = []
    for (let i = 0; i < kb.length; i++) if (kb[i].nf <= nq && nq <= kb[i].nl) out.push(i)
    if (out.length) return out
    let pos = kb.findIndex(b => b.nl >= nq)
    if (pos < 0) pos = kb.length - 1
    return [pos - 1, pos, pos + 1].filter(i => i >= 0 && i < kb.length)
  }

  #queryKey(word) {
    if (this.resource) {
      let w = String(word).replace(/\//g, '\\')
      if (!w.startsWith('\\')) w = '\\' + w
      return this.#norm(w)
    }
    return this.#norm(String(word))
  }

  lookupAll(word, max = 6) {
    const nq = this.#queryKey(word)
    if (!nq) return []
    const out = []
    const seen = new Set()
    const scan = list => {
      for (const bi of list) {
        if (seen.has(bi)) continue
        seen.add(bi)
        const ent = this.#keyEntries(bi)
        for (let ei = 0; ei < ent.keys.length && out.length < max; ei++) {
          if (ent.norm[ei] === nq) out.push({ key: ent.keys[ei], data: this.#entryData(bi, ei) })
        }
        if (out.length >= max) return
      }
    }
    const c = this.#candidates(nq)
    scan(c)
    if (!out.length && c.length) {
      // 词典的排序规则和这里的比较可能不完全一致：再看紧邻的块
      scan([Math.max(0, c[0] - 1), Math.min(this.keyBlocks.length - 1, c[c.length - 1] + 1)])
    }
    return out
  }

  lookup(word) {
    return this.lookupAll(word, 1)[0]?.data ?? null
  }

  #text(data) {
    let s = decodeText(data, this.encoding)
    let n = s.length
    while (n > 0 && s.charCodeAt(n - 1) === 0) n--
    return n === s.length ? s : s.slice(0, n)
  }

  /** 取词条正文并跟随 @@@LINK= 重定向（可多跳，防环）。 */
  #resolve(cur, seen = new Set()) {
    for (let hop = 0; hop < 10; hop++) {
      const all = this.lookupAll(cur, 1)
      if (!all.length) return null
      const { key, data } = all[0]
      const html = this.#text(data)
      const m = /^@@@LINK=([^]*)$/.exec(html)
      if (!m) return { key, html: this.#applyStyles(html) }
      const target = m[1].trim()
      if (!target || seen.has(target)) return null
      seen.add(target)
      cur = target
    }
    return null
  }

  definition(word) {
    if (this.resource) return null
    return this.#resolve(String(word), new Set([String(word)]))
  }

  /** 词典开头几个词条的正文（逐个按词条名查询，查不到的略过）。 */
  sample(n = 8) {
    if (this.resource || !this.keyBlocks.length) return []
    const keys = []
    for (let bi = 0; bi < this.keyBlocks.length && keys.length < n; bi++) {
      for (const k of this.#keyEntries(bi).keys) { if (keys.length < n) keys.push(k) }
    }
    const out = []
    for (const k of keys) {
      const d = this.definition(k)
      if (d) out.push(d.html)
    }
    return out
  }

  prefix(word, limit = 8) {
    if (this.resource) return []
    const nq = this.#norm(String(word))
    if (!nq) return []
    const kb = this.keyBlocks
    let bi = kb.findIndex(b => b.nl >= nq)
    if (bi < 0) return []
    const out = []
    for (; bi < kb.length && out.length < limit; bi++) {
      if (kb[bi].nf > nq && !kb[bi].nf.startsWith(nq)) break
      const ent = this.#keyEntries(bi)
      for (let ei = 0; ei < ent.keys.length && out.length < limit; ei++) {
        if (ent.norm[ei].startsWith(nq) && !out.includes(ent.keys[ei])) out.push(ent.keys[ei])
      }
    }
    return out
  }
}
