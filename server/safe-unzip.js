// 解压 ZIP（EPUB / CBZ / FBZ）：限制解压后的总大小和条目数，防「压缩炸弹」耗尽内存。
// fflate 的 filter 在解压每个条目之前调用，能拿到声明的 originalSize，超了直接抛错、不解压。
import { unzipSync } from 'fflate'
import { T } from './i18n.js'

export const MAX_UNZIPPED_BYTES = 1024 ** 3   // 1 GiB（只算真正要解压的条目）
export const MAX_ZIP_ENTRIES = 50000

export function safeUnzip(data, filter, { maxBytes = MAX_UNZIPPED_BYTES } = {}) {
  let total = 0, count = 0
  return unzipSync(data, {
    filter: f => {
      if (++count > MAX_ZIP_ENTRIES) throw new Error(T('压缩包里的文件太多，不处理'))
      if (filter && !filter(f)) return false
      total += f.originalSize
      if (total > maxBytes) throw new Error(T('压缩包解压后太大（超过 {n} MB），不处理', { n: Math.round(maxBytes / 1048576) }))
      return true
    },
  })
}
