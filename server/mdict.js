// MDict（.mdx / .mdd）读取器：按需读盘，只把块索引放在内存里，不把整本词典解开。
// 格式与算法参照 MoRead 的 MdictReader / Ripemd128（MIT），用 Node 自己实现，没有引入第三方库：
// 常见的 js-mdict 是 AGPL，与本项目的 MIT 不兼容。
// 支持 v1.2 / v2.0（zlib、LZO、不压缩；加密的索引块 Encrypted=2），不支持 v3.0 和需要授权码的整本加密。
import fs from 'node:fs'
import zlib from 'node:zlib'

// ---------- RIPEMD-128：只用来从 8 字节种子派生加密索引的密钥 ----------

const R_L = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2]
const R_R = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14]
const S_L = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12]
const S_R = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8]
const K_L = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc]
const K_R = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x00000000]
const rol = (x, n) => (x << n) | (x >>> (32 - n))
const F = (r, x, y, z) => r === 0 ? x ^ y ^ z : r === 1 ? (x & y) | (~x & z) : r === 2 ? (x | ~y) ^ z : (x & z) | (y & ~z)

export function ripemd128(input) {
  const len = input.length
  const padded = Buffer.alloc(Math.floor((len + 8) / 64) * 64 + 64)
  input.copy(padded)
  padded[len] = 0x80
  padded.writeUInt32LE((len * 8) >>> 0, padded.length - 8)
  padded.writeUInt32LE(Math.floor(len / 0x20000000), padded.length - 4)
  let [h0, h1, h2, h3] = [0x67452301 | 0, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476 | 0]
  const x = new Int32Array(16)
  for (let blk = 0; blk < padded.length; blk += 64) {
    for (let i = 0; i < 16; i++) x[i] = padded.readInt32LE(blk + i * 4)
    let [a, b, c, d] = [h0, h1, h2, h3]
    let [ap, bp, cp, dp] = [h0, h1, h2, h3]
    for (let j = 0; j < 64; j++) {
      const r = j >> 4
      let t = rol((a + F(r, b, c, d) + x[R_L[j]] + K_L[r]) | 0, S_L[j])
      a = d; d = c; c = b; b = t
      t = rol((ap + F(3 - r, bp, cp, dp) + x[R_R[j]] + K_R[r]) | 0, S_R[j])
      ap = dp; dp = cp; cp = bp; bp = t
    }
    const t = (h1 + c + dp) | 0
    h1 = (h2 + d + ap) | 0
    h2 = (h3 + a + bp) | 0
    h3 = (h0 + b + cp) | 0
    h0 = t
  }
  const out = Buffer.alloc(16)
  ;[h0, h1, h2, h3].forEach((v, i) => out.writeInt32LE(v, i * 4))
  return out
}

// ---------- LZO1X 解压（v1.2 老词典偶尔用） ----------

export function lzo1xDecompress(src, outLen) {
  const out = Buffer.alloc(outLen)
  let ip = 0, op = 0, t, m
  const copyLiterals = n => { if (op + n > outLen || ip + n > src.length) throw new Error('LZO 数据损坏'); src.copy(out, op, ip, ip + n); op += n; ip += n }
  const copyMatch = (from, n) => {
    if (from < 0 || op + n > outLen) throw new Error('LZO 数据损坏')
    for (let i = 0; i < n; i++) out[op++] = out[from + i]
  }
  const ext = base => { // 长度的扩展字节：0 字节累加 255
    let n = 0
    while (src[ip] === 0) { n += 255; ip++; if (ip >= src.length) throw new Error('LZO 数据损坏') }
    return n + base + src[ip++]
  }
  let state = 'top'
  if (src[0] > 17) {
    t = src[ip++] - 17
    if (t < 4) { copyLiterals(t); t = src[ip++]; state = 'match' } else { copyLiterals(t); state = 'first' }
  }
  for (;;) {
    if (state === 'top') {
      t = src[ip++]
      if (t >= 16) state = 'match'
      else {
        if (t === 0) t = ext(15)
        copyLiterals(t + 3)
        state = 'first'
      }
    }
    if (state === 'first') {
      t = src[ip++]
      if (t < 16) { // 紧接字面量之后的 M1：固定偏移 +0x800，拷 3 字节
        m = op - (1 + 0x0800) - (t >> 2) - (src[ip++] << 2)
        copyMatch(m, 3)
        state = 'done'
      } else state = 'match'
    }
    if (state === 'match') {
      if (t >= 64) { m = op - 1 - ((t >> 2) & 7) - (src[ip++] << 3); copyMatch(m, (t >> 5) - 1 + 2) }
      else if (t >= 32) {
        let n = t & 31
        if (n === 0) n = ext(31)
        m = op - 1 - ((src[ip] >> 2) + (src[ip + 1] << 6)); ip += 2
        copyMatch(m, n + 2)
      } else if (t >= 16) {
        const hi = (t & 8) << 11
        let n = t & 7
        if (n === 0) n = ext(7)
        m = op - hi - ((src[ip] >> 2) + (src[ip + 1] << 6)); ip += 2
        if (m === op) break // 结束标记
        copyMatch(m - 0x4000, n + 2)
      } else { // M1：上一段匹配之后，字面量长度 0
        m = op - 1 - (t >> 2) - (src[ip++] << 2)
        copyMatch(m, 2)
      }
      state = 'done'
    }
    if (state === 'done') {
      t = src[ip - 2] & 3
      if (t === 0) { state = 'top'; continue }
      copyLiterals(t)
      t = src[ip++]
      state = 'match'
    }
  }
  if (op !== outLen) throw new Error('LZO 解压长度不符')
  return out
}

// ---------- Adler32 ----------

function adler32(buf) {
  let a = 1, b = 0
  for (let i = 0; i < buf.length;) {
    const end = Math.min(i + 5000, buf.length)
    for (; i < end; i++) { a += buf[i]; b += a }
    a %= 65521; b %= 65521
  }
  return ((b << 16) | a) >>> 0
}

const MAX_BLOCK = 64 * 1024 * 1024

function unpack(block, expected) {
  if (block.length < 8 || expected < 0 || expected > MAX_BLOCK) throw new Error('词典分块无效')
  const body = block.subarray(8)
  let out
  switch (block.readUInt32LE(0) & 0xff) {
    case 0: out = Buffer.from(body); break
    case 1: out = lzo1xDecompress(body, expected); break
    case 2: out = zlib.inflateSync(body); break
    default: throw new Error('不支持的词典压缩格式')
  }
  if (out.length !== expected) throw new Error('词典分块大小不符')
  return out
}

/** 加密索引块（Encrypted & 2）的解密：密钥 = ripemd128(块头 4~8 字节 + 固定盐) */
export function decodeIndex(input) {
  const seed = Buffer.concat([input.subarray(4, 8), Buffer.from([0x95, 0x36, 0, 0])])
  const key = ripemd128(seed)
  const out = Buffer.from(input)
  let prev = 0x36
  for (let i = 8; i < input.length; i++) {
    const v = input[i]
    out[i] = (((v >> 4) | (v << 4)) & 0xff) ^ prev ^ ((i - 8) & 0xff) ^ key[(i - 8) % 16]
    prev = v
  }
  return out
}

const unescapeXml = s => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e) => {
  const k = e.toLowerCase()
  if (k === 'lt') return '<'
  if (k === 'gt') return '>'
  if (k === 'quot') return '"'
  if (k === 'apos') return "'"
  if (k === 'amp') return '&'
  return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10))
})

/** MDX 头里的 StyleSheet：每三行一组「编号 / 开标签 / 闭标签」，词条正文里用 `编号` 引用 */
function parseStylesheet(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const out = new Map()
  for (let i = 0; i + 2 < lines.length;) {
    if (/^\d+$/.test(lines[i].trim())) { out.set(lines[i].trim(), [lines[i + 1], lines[i + 2]]); i += 3 } else i++
  }
  return out
}
function applyStylesheet(source, styles) {
  if (!styles.size) return source
  const marks = [...source.matchAll(/`(\d+)`/g)]
  if (!marks.length) return source
  let out = source.slice(0, marks[0].index)
  marks.forEach((m, i) => {
    const text = source.slice(m.index + m[0].length, marks[i + 1]?.index ?? source.length)
    const st = styles.get(m[1])
    out += st ? st[0] + text + st[1] : m[0] + text
  })
  return out
}

export class MdictReader {
  constructor(file, { resource = /\.mdd$/i.test(file) } = {}) {
    this.file = file
    this.resource = resource
    this.keys = []      // 键块：{ last, pos, comp, size, entries }
    this.records = []   // 记录块：{ pos, offset, comp, size }
    this.totalRecordBytes = 0
    this.cache = new Map() // 解开的块（LRU），一次查词常常连续用到同一块
    const fd = fs.openSync(file, 'r')
    try { this.#open(fd) } finally { fs.closeSync(fd) }
  }

  #bytes(fd, pos, n) {
    if (n < 0 || n > MAX_BLOCK) throw new Error('词典数据不完整或分块过大')
    const buf = Buffer.alloc(n)
    if (fs.readSync(fd, buf, 0, n, pos) !== n) throw new Error('词典数据不完整')
    return buf
  }

  #open(fd) {
    let pos = 0
    const headLen = this.#bytes(fd, pos, 4).readUInt32BE(0); pos += 4
    if (headLen < 1 || headLen > 1 << 20) throw new Error('词典文件头无效')
    const header = this.#bytes(fd, pos, headLen); pos += headLen
    const sum = this.#bytes(fd, pos, 4).readUInt32LE(0); pos += 4
    if (adler32(header) !== sum) throw new Error('词典校验失败，文件可能损坏')
    const xml = header.toString('utf16le')
    const attrs = {}
    for (const m of xml.matchAll(/([A-Za-z]+)="([^"]*)"/g)) attrs[m[1]] = m[2]
    this.version = parseFloat(attrs.GeneratedByEngineVersion) || 1.2
    if (this.version >= 3) throw new Error('暂不支持 MDX 3.0，请用 MDict 导出为 2.0 格式')
    const encrypted = attrs.Encrypted === 'Yes' ? 1 : parseInt(attrs.Encrypted) || 0
    if (encrypted & 1) throw new Error('此词典需要授权密码，暂不支持加密授权词典')
    const enc = (attrs.Encoding ?? '').replace('-', '').toUpperCase()
    this.encoding = this.resource || enc === 'UTF16' ? 'utf16le' : enc === 'GBK' || enc === 'GB2312' || enc === 'GB18030' ? 'gbk' : enc === 'BIG5' ? 'big5' : 'utf8'
    this.unit = this.encoding === 'utf16le' ? 2 : 1
    this.caseSensitive = /^yes$/i.test(attrs.KeyCaseSensitive ?? '')
    this.stripKeys = !this.resource && !/^no$/i.test(attrs.StripKey ?? '')
    this.stylesheet = parseStylesheet(unescapeXml(attrs.StyleSheet ?? ''))
    this.declaredTitle = unescapeXml(attrs.Title ?? '').replace(/<[^>]*>/g, '').trim()
    this.description = unescapeXml(attrs.Description ?? '').replace(/<[^>]*>/g, '').trim()
    this.decoder = this.encoding === 'utf16le' ? null : new TextDecoder(this.encoding === 'utf8' ? 'utf-8' : this.encoding)

    const v2 = this.version >= 2
    const nsize = v2 ? 8 : 4
    const num = (buf, o) => v2 ? Number(buf.readBigUInt64BE(o)) : buf.readUInt32BE(o)
    const hb = this.#bytes(fd, pos, v2 ? 40 : 16); pos += hb.length
    const blocks = num(hb, 0)
    const expandedIndex = v2 ? num(hb, 16) : 0
    const indexSize = num(hb, v2 ? 24 : 12)
    const keyBlocksSize = num(hb, v2 ? 32 : 12 - 4 + 4) // v1：第 4 个数是键块总长（见下）
    let keyBlocksTotal = keyBlocksSize
    if (!v2) keyBlocksTotal = num(hb, 12)
    if (v2) { const s = this.#bytes(fd, pos, 4).readUInt32BE(0); pos += 4; if (adler32(hb) !== s) throw new Error('词典校验失败，文件可能损坏') }
    const rawIndex = this.#bytes(fd, pos, v2 ? num(hb, 24) : num(hb, 8)); pos += rawIndex.length
    void indexSize
    const indexBytes = v2 ? unpack(encrypted & 2 ? decodeIndex(rawIndex) : rawIndex, expandedIndex) : rawIndex

    const text = (buf, o) => { // 索引里的词：长度（字符数）+ 内容 +（v2）结束符
      const n = v2 ? buf.readUInt16BE(o) : buf[o]
      o += v2 ? 2 : 1
      const bytes = buf.subarray(o, o + n * this.unit)
      o += n * this.unit + (v2 ? this.unit : 0)
      return [this.#decode(bytes), o]
    }
    let o = 0, keyPos = pos
    for (let i = 0; i < blocks; i++) {
      const entries = num(indexBytes, o); o += nsize
      let last
      ;[, o] = text(indexBytes, o)
      ;[last, o] = text(indexBytes, o)
      const comp = num(indexBytes, o); o += nsize
      const size = num(indexBytes, o); o += nsize
      this.keys.push({ last: this.norm(last), pos: keyPos, comp, size, entries })
      keyPos += comp
    }
    pos = keyPos
    void keyBlocksTotal
    const rh = this.#bytes(fd, pos, nsize * 4); pos += rh.length
    const recBlocks = num(rh, 0)
    const recIndex = this.#bytes(fd, pos, recBlocks * nsize * 2); pos += recIndex.length
    let off = 0, rpos = pos
    for (let i = 0; i < recBlocks; i++) {
      const comp = num(recIndex, i * nsize * 2), size = num(recIndex, i * nsize * 2 + nsize)
      this.records.push({ pos: rpos, offset: off, comp, size })
      rpos += comp; off += size
    }
    this.totalRecordBytes = off
    this.fileSize = fs.fstatSync(fd).size
    if (rpos > this.fileSize) throw new Error('词典正文不完整')
    this.title = this.declaredTitle || file2title(this.file)
  }

  #decode(bytes) { return this.decoder ? this.decoder.decode(bytes) : bytes.toString('utf16le') }

  norm(value) {
    let s = this.resource ? value.replace(/\//g, '\\') : value.trim()
    if (this.resource && !s.startsWith('\\')) s = '\\' + s
    if (this.stripKeys) s = s.replace(/[\p{P}\p{Z}\s]/gu, '')
    return this.caseSensitive ? s : s.toLowerCase()
  }

  #read(pos, n) {
    const fd = fs.openSync(this.file, 'r')
    try { return this.#bytes(fd, pos, n) } finally { fs.closeSync(fd) }
  }

  #block(kind, i, info) {
    const key = `${kind}${i}`
    let v = this.cache.get(key)
    if (v) { this.cache.delete(key); this.cache.set(key, v); return v }
    v = unpack(this.#read(info.pos, info.comp), info.size)
    this.cache.set(key, v)
    if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value)
    return v
  }

  #keyEntries(i) {
    const kb = this.keys[i]
    const buf = this.#block('k', i, kb)
    const out = []
    let o = 0
    const v2 = this.version >= 2
    for (let n = 0; n < kb.entries; n++) {
      const offset = v2 ? Number(buf.readBigUInt64BE(o)) : buf.readUInt32BE(o)
      o += v2 ? 8 : 4
      let e = o
      if (this.unit === 2) while (e + 1 < buf.length && (buf[e] || buf[e + 1])) e += 2
      else while (e < buf.length && buf[e]) e++
      out.push({ offset, text: this.#decode(buf.subarray(o, e)) })
      o = e + this.unit
    }
    return out
  }

  /** 取出一个词条的原始字节；同一个键有多条（同形异义）时返回全部 */
  lookupAll(word, max = 6) {
    const target = this.norm(word)
    if (!target) return []
    let lo = 0, hi = this.keys.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.keys[mid].last < target) lo = mid + 1; else hi = mid
    }
    const found = []
    // 排序规则和这里的比较不完全一致时，目标可能落在相邻的块里
    for (const i of [lo, lo - 1, lo + 1]) {
      if (i < 0 || i >= this.keys.length || found.length) continue
      const entries = this.#keyEntries(i)
      entries.forEach((e, n) => {
        if (found.length < max && this.norm(e.text) === target) {
          let end = entries.slice(n + 1).find(x => x.offset > e.offset)?.offset
          if (end == null) end = i + 1 < this.keys.length ? this.#keyEntries(i + 1).find(x => x.offset > e.offset)?.offset ?? this.totalRecordBytes : this.totalRecordBytes
          found.push({ key: e.text, start: e.offset, end })
        }
      })
    }
    return found.map(f => ({ key: f.key, data: this.#record(f.start, f.end) }))
  }

  lookup(word) { return this.lookupAll(word, 1)[0]?.data ?? null }

  #record(start, end) {
    if (!(start >= 0 && end >= start && end <= this.totalRecordBytes && end - start <= 32 << 20)) throw new Error('词条过大或索引损坏')
    const parts = []
    this.records.forEach((r, i) => {
      if (r.offset < end && r.offset + r.size > start) {
        const b = this.#block('r', i, r)
        parts.push(b.subarray(Math.max(0, start - r.offset), Math.min(b.length, end - r.offset)))
      }
    })
    return Buffer.concat(parts)
  }

  /** 词条的 HTML 文本（处理 @@@LINK= 重定向和 StyleSheet 标记），查不到返回 null */
  definition(word) {
    let current = word
    const seen = new Set()
    for (let n = 0; n < 8; n++) {
      if (seen.has(this.norm(current))) return null
      seen.add(this.norm(current))
      const hit = this.lookupAll(current, 1)[0]
      if (!hit) return null
      const value = this.#decode(hit.data).replace(/\u0000+$/, '')
      if (!value.startsWith('@@@LINK=')) return { key: hit.key, html: applyStylesheet(value, this.stylesheet) }
      current = value.slice(8).trim()
    }
    return null
  }

  /** 前几个词条的 HTML，用来检查词典是否真的能读 */
  sample(n = 8) {
    if (!this.keys.length) return []
    return this.#keyEntries(0).slice(0, n).map(e => this.definition(e.text)?.html).filter(Boolean)
  }

  /** 按前缀列出词条名（找不到原词时给「相近词」；只扫词典里相邻的一两块） */
  prefix(word, limit = 8) {
    const target = this.norm(word)
    if (!target || this.resource) return []
    let lo = 0, hi = this.keys.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.keys[mid].last < target) lo = mid + 1; else hi = mid
    }
    const out = []
    for (let i = lo; i < Math.min(lo + 2, this.keys.length) && out.length < limit; i++) {
      for (const e of this.#keyEntries(i)) {
        if (this.norm(e.text).startsWith(target) && !out.includes(e.text)) out.push(e.text)
        if (out.length >= limit) break
      }
    }
    return out
  }
}

const file2title = f => f.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
