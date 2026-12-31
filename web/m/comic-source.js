// 阅读副本里每张原图独立存放。沿用 zip.js 解析目录和解压，只替换读取字节的方式。
import { BlobReader, ZipReader } from '/vendor/foliate/vendor/zip.js'

const blockSize = 1024 * 1024
class RangeReader extends BlobReader {
  constructor(url, size, etag) {
    super(new Blob())
    this.url = url
    this.size = size
    this.etag = etag
    this.blocks = new Map()
  }
  async fetchBlock(start) {
    const end = Math.min(this.size, start + blockSize) - 1
    const r = await fetch(this.url, { headers: { Range: 'bytes=' + start + '-' + end }, cache:'no-store', signal:AbortSignal.timeout?.(30000) })
    // 阅读期间书被替换时，不把两个版本的字节拼到一起。
    if (r.status !== 206 || r.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + this.size ||
        (this.etag && r.headers.get('etag') !== this.etag)) {
      await r.body?.cancel()
      throw Error(T('下载中断了'))
    }
    const bytes = new Uint8Array(await r.arrayBuffer())
    if (bytes.length !== end - start + 1) throw Error(T('下载中断了'))
    return bytes
  }
  // zip.js 会小块多次读取，合并相邻请求和并发的重复请求。最多保留 8 MiB。
  block(start) {
    let req = this.blocks.get(start)
    if (req) this.blocks.delete(start)
    else {
      req = this.fetchBlock(start)
      req.catch(() => { if (this.blocks.get(start) === req) this.blocks.delete(start) })
    }
    this.blocks.set(start, req)
    if (this.blocks.size > 8) this.blocks.delete(this.blocks.keys().next().value)
    return req
  }
  async readUint8Array(offset, length) {
    const bytes = new Uint8Array(length)
    for (let i = 0; i < length;) {
      const pos = offset + i, from = pos % blockSize
      const block = await this.block(pos - from)
      const part = block.subarray(from, from + length - i)
      if (!part.length) throw Error(T('下载中断了'))
      bytes.set(part, i)
      i += part.length
    }
    return bytes
  }
}

export async function comicEntries(url, download) {
  if (typeof url !== 'string') return new ZipReader(new BlobReader(url)).getEntries()
  const head = await fetch(url, { method:'HEAD', signal:AbortSignal.timeout?.(8000) }).catch(() => null)
  const size = Number(head?.headers.get('content-length'))
  if (head?.ok && size > 4 * blockSize && head.headers.get('accept-ranges') === 'bytes') {
    try {
      const source = new RangeReader(url, size, head.headers.get('etag'))
      return await new ZipReader(source).getEntries()
    } catch { /* 代理可能只转发 HEAD，不支持分段请求。回退到原来的整本下载。 */ }
  }
  const file = download ? await download(head) : await (await fetch(url)).blob()
  return new ZipReader(new BlobReader(file)).getEntries()
}
