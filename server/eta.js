// 书库卡片用的剩余时间：EPUB 要每节字数，从 sections.json 读一次后缓存在内存里。
import fs from 'node:fs'
import path from 'node:path'
import { bookDir, pastReadings } from './store.js'
import { estimate } from '../web/eta.js'
import { paragraphBreaks } from './read-pos.js'

const cache = new Map() // id -> { mtime, sectionChars, cjk, breaks }

export function sectionInfo(id) {
  const file = path.join(bookDir(id), 'sections.json')
  let mtime
  try { mtime = fs.statSync(file).mtimeMs } catch { return null }
  const hit = cache.get(id)
  if (hit?.mtime === mtime) return hit
  try {
    const sections = JSON.parse(fs.readFileSync(file, 'utf8'))
    const sectionChars = sections.map(s => (s.text ?? '').length)
    const sample = sections.slice(0, 6).map(s => s.text ?? '').join('').slice(0, 4000)
    const cjk = (sample.match(/[㐀-鿿]/g) ?? []).length > sample.length * 0.3
    // 长的节（EPUB 一个文件可能上万字）：段落结尾的位置，随读段评按字数切段时用
    const breaks = new Map(sections.map((s, i) => [i, s.text ?? '']).filter(([, t]) => t.length > 2000).map(([i, t]) => [i, paragraphBreaks(t)]))
    const info = { mtime, sectionChars, cjk, breaks }
    cache.set(id, info)
    return info
  } catch { return null }
}

/** 书的估计所需信息 + 当前读到哪，给 estimate()。 */
export function bookEta(id, meta, state, format) {
  if (!meta || !state.progress) return null
  const info = format === 'pdf' ? null : sectionInfo(id)
  return estimate({
    format, sectionBase: meta.sectionBase, sectionCount: meta.sectionCount, toc: meta.toc,
    sectionChars: info?.sectionChars, cjk: info?.cjk,
    readSeconds: Object.values(state.readingLog ?? {}).reduce((a, b) => a + b, 0), furthest: state.furthest,
    pastFurthest: pastReadings(state).map(r => r.furthest).filter(x => x != null),
  }, state.progress)
}
export { sectionInfo as _sectionInfo }
