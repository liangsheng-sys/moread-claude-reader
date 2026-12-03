// 造演示数据（README 截图用）：node scripts/make-demo.mjs <输出目录> [--lang zh|en]
// 输出目录里生成 library/（带封面的公版书 EPUB）和 data/（划线、批注、讨论、伴读对话、笔记、记忆、书单、进度、足迹历史）。
// 做法：先生成书库 → 起一个测试服务（端口 18857，只指向输出目录）→ 通过 HTTP 接口和 MCP 工具写入内容 →
// 关掉服务，再把需要「过去日期」的部分（时间戳、阅读时长、交流流水）直接写进 JSON（只写进输出目录）。
// 不会碰仓库自己的 data/ 和 8848 端口。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'
import { drawCover } from './demo/cover.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const li = args.indexOf('--lang')
const out = args.find((a, i) => !a.startsWith('--') && i !== li + 1)
const lang = li >= 0 ? args[li + 1] : 'zh'
if (!out || !['zh', 'en'].includes(lang)) { console.error('用法：node scripts/make-demo.mjs <输出目录> [--lang zh|en]'); process.exit(1) }
const outDir = path.resolve(out)
const PORT = Number(process.env.MOREAD_DEMO_PORT) || 18857
const base = `http://127.0.0.1:${PORT}`
const libDir = path.join(outDir, 'library'), dataDir = path.join(outDir, 'data')

// 安全：不往仓库、真实数据目录里写
const realData = path.join(root, 'data')
const inside = (p, d) => { const r = path.relative(d, p); return !r.startsWith('..') && !path.isAbsolute(r) }
if (inside(outDir, realData) || outDir === root || inside(root, outDir)) { console.error('输出目录不能是仓库本身、仓库里的 data/ 或它的上级目录'); process.exit(1) }

const { books } = await import(`./demo/books-${lang}.mjs`)
const { story } = await import(`./demo/story-${lang}.mjs`)
const MIN = 60000, DAY = 86400000

// ---------- 校验：引文必须逐字取自原文 ----------
const squash = s => s.replace(/\s+/g, '')
for (const b of books) {
  const st = story.books[b.key]
  for (const a of st?.annotations ?? []) {
    const text = squash(b.chapters[a.section].paras.join(''))
    if (!text.includes(squash(a.quote))) throw new Error(`引文不在原文里：《${b.title}》第 ${a.section} 节：${a.quote}`)
  }
}

// ---------- 1. 书库 ----------
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(libDir, { recursive: true })
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
function buildEpub(b) {
  const cover = drawCover(b.cover)
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/cover.png': cover,
    'OEBPS/style.css': strToU8('body{line-height:1.8} h1{font-size:1.5em;margin:1.2em 0 1em} p{text-indent:2em;margin:.6em 0}'),
  }
  b.chapters.forEach((c, i) => {
    files[`OEBPS/c${i}.xhtml`] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${b.lang}"><head><meta charset="utf-8"/><title>${esc(c.title)}</title><link rel="stylesheet" href="style.css"/></head><body><h1>${esc(c.title)}</h1>${c.paras.map(p => `<p>${esc(p)}</p>`).join('')}</body></html>`)
  })
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>${lang === 'zh' ? '目录' : 'Contents'}</title></head><body><nav epub:type="toc"><ol>${b.chapters.map((c, i) => `<li><a href="c${i}.xhtml">${esc(c.title)}</a></li>`).join('')}</ol></nav></body></html>`)
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">demo-${b.key}</dc:identifier><dc:title>${esc(b.title)}</dc:title><dc:creator>${esc(b.author)}</dc:creator><dc:language>${b.lang}</dc:language><meta name="cover" content="cover"/><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="css" href="style.css" media-type="text/css"/>${b.chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${b.chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`)
  return zipSync(files)
}
for (const b of books) {
  fs.mkdirSync(path.join(libDir, b.dir), { recursive: true })
  fs.writeFileSync(path.join(libDir, b.dir, b.file), buildEpub(b))
}
// 中文套带上仓库自带的示例书
if (lang === 'zh') {
  const src = path.join(root, '书库', '示例')
  fs.mkdirSync(path.join(libDir, '示例'), { recursive: true })
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(libDir, '示例', f))
}
console.log(`书库已生成：${books.length} 本公版书${lang === 'zh' ? ' + 示例书' : ''}`)

// ---------- 2. 起测试服务 ----------
try { await fetch(`${base}/api/books`); console.error(`端口 ${PORT} 已被占用，换一个：MOREAD_DEMO_PORT=…`); process.exit(1) } catch { /* 没人用，正好 */ }
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root, stdio: 'ignore',
  env: { ...process.env, MOREAD_PORT: String(PORT), MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir },
})
const exited = new Promise(r => server.on('exit', r))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
  return res.json()
}
let rpcId = 0
const mcp = async (tool, a = {}) => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: a } }) })
  const r = await res.json()
  if (r.error) throw new Error(`${tool}: ${JSON.stringify(r.error)}`)
  const t = r.result.content.map(c => c.text ?? '').join('\n')
  if (r.result.isError) throw new Error(`${tool}: ${t}`)
  return t
}
const stop = async () => { try { await api('POST', '/api/shutdown') } catch {} await Promise.race([exited, sleep(5000)]); try { server.kill() } catch {} }

try {
  for (let i = 0; ; i++) {
    if (i > 120) throw new Error('服务没起来')
    try { await api('GET', '/api/books'); break } catch { await sleep(500) }
  }
  // 书解析完（向量索引可以在后台继续，批注只要正文）
  let list
  for (let i = 0; ; i++) {
    list = (await api('GET', '/api/books')).books
    const bad = list.find(b => b.status?.stage === 'error')
    if (bad) throw new Error(`解析失败：${bad.title} ${bad.status.error}`)
    if (list.length >= books.length && list.every(b => ['ready', 'embedding'].includes(b.status?.stage))) break
    if (i > 240) throw new Error('书解析超时')
    await sleep(500)
  }
  const idOf = key => {
    const b = books.find(x => x.key === key)
    const hit = list.find(x => x.path?.endsWith(`${b.dir}/${b.file}`) || x.path?.endsWith(`${b.dir}\\${b.file}`) || x.title === b.title)
    if (!hit) throw new Error(`书库里找不到 ${b.title}`)
    return hit.id
  }
  const ids = Object.fromEntries(books.map(b => [b.key, idOf(b.key)]))

  await api('POST', '/api/ui-lang', { lang: story.uiLang })
  // 演示里不要主动陪读的任务混进来
  await api('POST', '/api/settings', { proactive: { chapterAnnotations: false, stuck: false, welcomeBack: false, sessionMemory: false, breakReminder: false } })

  // 进度标签的写法和阅读器一致（{pct}% · 位置 {cur}/{total}）
  const posLabel = (fr, i, n) => `${Math.round(fr * 100)}% · ${lang === 'zh' ? '位置' : 'position'} ${i + 1}/${n}`
  const stamps = { ann: [], msg: [], note: [] }   // 待改时间：{ bookKey, id, s, k }
  for (const b of books) {
    const st = story.books[b.key]
    if (st.tags?.length) await mcp('set_book_tags', { book_id: ids[b.key], add: st.tags })
    if (st.status === 'unread') continue
    const id = ids[b.key], n = b.chapters.length
    const last = st.status === 'finished' ? n - 1 : st.section
    for (let i = 0; i <= last; i++) {
      const fr = st.status === 'finished' && i === last ? 1 : (i + 0.5) / n
      await api('POST', `/api/books/${id}/progress`, { section: i, fraction: i === last && st.fraction ? st.fraction : fr, label: posLabel(fr, i, n), tocLabel: b.chapters[i].title })
    }
    let k = 0
    for (const a of st.annotations) {
      let annId
      if (a.who === 'me') annId = (await api('POST', `/api/books/${id}/annotations`, { section: a.section, quote: a.quote, note: a.note, style: a.style, color: a.color })).id
      else annId = (await mcp('add_annotation', { book_id: id, section: a.section, quote: a.quote, note: a.note, style: a.style, color: a.color })).match(/id: (\w+)/)[1]
      stamps.ann.push({ key: b.key, id: annId, s: a.s, k: k++, replies: (a.replies ?? []).map(r => r[1]) })
      for (const [who, , text] of a.replies ?? []) {
        if (who === 'me') await api('POST', `/api/books/${id}/annotations/${annId}/replies`, { text })
        else await mcp('reply_annotation', { book_id: id, annotation_id: annId, text })
      }
      await api('POST', `/api/books/${id}/annotations/${annId}/seen`, {})
    }
    for (const m of st.messages) {
      let msgId
      if (m.who === 'me') msgId = (await api('POST', `/api/books/${id}/ask`, { section: m.section, quote: m.quote, text: m.text })).id
      else { await mcp('say', { book_id: id, message: m.text }); const all = await api('GET', `/api/books/${id}/messages`); msgId = all.at(-1).id }
      stamps.msg.push({ key: b.key, id: msgId, s: m.s, k: k++, section: m.section })
    }
    for (const nt of st.notes) {
      const r = await mcp('write_note', { book_id: id, title: nt.title, content: nt.content })
      stamps.note.push({ key: b.key, id: r.match(/id: (\w+)/)[1], s: nt.s })
    }
    if (st.summary) await mcp('save_book_summary', { book_id: id, content: st.summary })
  }
  // 最后回到想让用户「正在读」的位置（进度已经按顺序写过，这里只确保当前位置）
  for (const b of books) {
    const st = story.books[b.key]
    if (st.status === 'reading') await api('POST', `/api/books/${ids[b.key]}/progress`, { section: st.section, fraction: st.fraction, label: posLabel(st.fraction, st.section, b.chapters.length), tocLabel: b.chapters[st.section].title })
  }
  for (const m of story.memories) {
    await mcp('save_memory', { kind: m.kind, content: m.text, ...(m.global ? { global: true } : { book_id: ids[m.book] }) })
  }
  const lst = story.list
  await mcp('save_reading_list', { name: lst.name, description: lst.description, items: lst.items.map(i => i.book ? { title: books.find(b => b.key === i.book).title, author: books.find(b => b.key === i.book).author, note: i.note, book_id: ids[i.book] } : { title: i.title, author: i.author, note: i.note }) })
  console.log('内容已写入，正在补历史记录…')
  await stop()

  // ---------- 3. 补过去的日期（直接写 JSON，只写输出目录） ----------
  const rd = (...p) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, ...p), 'utf8')) } catch { return null } }
  const wr = (v, ...p) => fs.writeFileSync(path.join(dataDir, ...p), JSON.stringify(v, null, 1))
  const now = Date.now()
  const startOf = s => {
    if (s.hour < 0) return now - (s.active + 12) * MIN
    const d = new Date(now - s.ago * DAY); d.setHours(s.hour, s.min, 0, 0)
    return Math.min(d.getTime(), now - (s.active + 12) * MIN)
  }
  const dayOf = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
  const atOf = (key, s, k) => { const ss = story.books[key].sessions[s]; return new Date(startOf(ss) + (3 + (k % 7) * 2) * MIN) }
  const exchanges = []
  const ex = e => exchanges.push(e)

  for (const b of books) {
    const st = story.books[b.key]
    const id = ids[b.key]
    if (!st.sessions) continue
    // 注释：st.sessions 的 ago/hour 决定时间
    const state = rd('books', id, 'state.json')
    state.readingLog = {}; state.readingHours = {}; state.idleLog = {}; state.runs = []
    const sess = st.sessions.map(s => ({ ...s, start: startOf(s) }))
    sess.forEach(s => {
      const day = dayOf(s.start)
      state.readingLog[day] = (state.readingLog[day] ?? 0) + s.active * 60
      const hrs = (state.readingHours[day] ??= {})
      // 按小时拆开
      let t = s.start, left = s.active * 60
      while (left > 0) {
        const h = new Date(t).getHours(), toNext = 3600 - (new Date(t).getMinutes() * 60 + new Date(t).getSeconds())
        const part = Math.min(left, toNext)
        hrs[h] = (hrs[h] ?? 0) + part; left -= part; t += part * 1000
      }
      state.idleLog[day] = (state.idleLog[day] ?? 0) + 150
      state.runs.push({ start: s.start, lastBeat: s.start + s.active * 60000 + 2 * MIN, active: s.active * 60, idle: 150, from: s.from, to: s.to })
    })
    state.runsSince = sess[0].start
    state.lastRun = { ...state.runs.at(-1) }
    const lastBeat = state.lastRun.lastBeat
    if (state.progress) state.progress.updatedAt = new Date(lastBeat).toISOString()
    state.lastOpened = new Date(lastBeat).toISOString()
    state.lastActiveAt = state.lastOpened
    if (state.finished) state.finished.at = new Date(sess[st.finishedSession ?? sess.length - 1].start + sess[st.finishedSession ?? sess.length - 1].active * 60000).toISOString()
    wr(state, 'books', id, 'state.json')

    // 批注
    const anns = rd('books', id, 'annotations.json') ?? []
    for (const x of stamps.ann.filter(x => x.key === b.key)) {
      const a = anns.find(y => y.id === x.id)
      const t = atOf(b.key, x.s, x.k)
      a.createdAt = t.toISOString()
      a.seenAt = new Date(t.getTime() + 5 * MIN).toISOString()
      a.replies.forEach((r, i) => { r.at = new Date(t.getTime() + (i + 1) * 3 * MIN).toISOString() })
      if (a.author === 'claude') ex({ at: a.createdAt, role: 'claude', kind: 'annotation', bookId: id, section: a.section, chars: a.note.length, proactive: false })
    }
    wr(anns, 'books', id, 'annotations.json')
    // 对话
    const msgs = rd('books', id, 'messages.json') ?? []
    for (const x of stamps.msg.filter(x => x.key === b.key)) {
      const m = msgs.find(y => y.id === x.id)
      m.at = atOf(b.key, x.s, x.k).toISOString(); m.section = x.section
    }
    wr(msgs, 'books', id, 'messages.json')
    // 笔记
    const notes = rd('books', id, 'notes.json') ?? []
    for (const x of stamps.note.filter(x => x.key === b.key)) {
      const nt = notes.find(y => y.id === x.id)
      const ss = sess[x.s]
      nt.createdAt = nt.updatedAt = new Date(ss.start + (ss.active - 2) * MIN).toISOString()
      ex({ at: nt.createdAt, role: 'claude', kind: 'note', bookId: id, chars: nt.content.length })
    }
    wr(notes, 'books', id, 'notes.json')
    const sum = rd('books', id, 'summary.json')
    if (sum) { sum.updatedAt = new Date(lastBeat).toISOString(); wr(sum, 'books', id, 'summary.json') }

    // 交流流水：每一轮＝用户一句、Claude 一句（相隔一分钟）
    sess.forEach((s, si) => {
      const gap = Math.max(2, Math.floor((s.active - 2) / s.rounds))
      for (let r = 0; r < s.rounds; r++) {
        const at = s.start + (1 + r * gap) * MIN
        const source = (b.key.length + si + r) % 5 === 0 ? 'terminal' : 'reader'
        ex({ at: new Date(at).toISOString(), role: 'user', kind: 'chat', source, bookId: id, chars: 18 + ((r * 13 + si * 7) % 40) })
        ex({ at: new Date(at + MIN).toISOString(), role: 'claude', kind: 'chat', source, bookId: id, chars: 90 + ((r * 37 + si * 11) % 150) })
      }
      for (let c = s.from; c < s.to; c++) ex({ at: new Date(s.start + (s.active - 1) * MIN).toISOString(), role: 'system', kind: 'chapter_done', bookId: id, title: b.chapters[c].title })
      if (st.status === 'finished' && si === (st.finishedSession ?? sess.length - 1)) {
        ex({ at: new Date(s.start + (s.active - 1) * MIN).toISOString(), role: 'system', kind: 'chapter_done', bookId: id, title: b.chapters[s.to].title })
        ex({ at: state.finished.at, role: 'system', kind: 'book_done', bookId: id, title: b.title })
      }
    })
  }
  // 记忆
  const mems = rd('memories.json') ?? []
  story.memories.forEach((m, i) => {
    const mem = mems[i]
    mem.createdAt = new Date(now - m.ago * DAY - (i % 3) * 20 * MIN).toISOString()
    ex({ at: mem.createdAt, role: 'claude', kind: 'memory', bookId: mem.bookId, chars: mem.content.length })
  })
  wr(mems, 'memories.json')
  exchanges.sort((a, b) => a.at.localeCompare(b.at))
  wr(exchanges, 'exchanges.json')
  wr([], 'inbox.json')
  // 书单、全局状态里的时间不用改
  console.log(`完成：${exchanges.filter(e => e.kind === 'chat' && e.role === 'user').length} 轮交流，数据在 ${dataDir}`)
} catch (e) {
  await stop()
  throw e
}
