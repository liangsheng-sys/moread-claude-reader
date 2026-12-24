// 标签颜色、请 Claude 整理标签 / 文件夹的自检（server/tag-suggest.js、web/tag-color.js）。起一个测试服务，用假 claude，不真的调用；不碰 data/。
//   node scripts/test-tag-suggest.mjs [演示目录] [--agy]      演示目录由 scripts/make-demo.mjs 生成；省略则临时生成一份
//   --agy（1.7）：设置里的默认后端换成 Gemini，同一套用例走假 agy（MOREAD_TEST_AGY，包一层同一个假 claude 的回复逻辑），另核对 agy 的参数、agent 文件、用完删对话。
// 端口默认 18864（MOREAD_TEST_PORT 可改），绝不用 8848。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18864)
if (port === 8848) throw new Error('别用 8848')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-tags-'))
const agyMode = process.argv.includes('--agy')
let demo = process.argv.slice(2).find(a => !a.startsWith('--'))
if (!demo) { demo = path.join(work, 'demo'); execFileSync(process.execPath, [path.join(root, 'scripts/make-demo.mjs'), demo, '--lang', 'zh'], { stdio: 'ignore' }) }
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'library')
fs.cpSync(path.join(demo, 'data'), dataDir, { recursive: true })
fs.cpSync(path.join(demo, 'library'), libDir, { recursive: true })
// 演示数据里本来没有标签建议的存盘
fs.rmSync(path.join(dataDir, 'tag-suggest.json'), { force: true })

// ---- 假 claude：模式写在 mode.txt 里，每次调用现读；把收到的提示词记在 prompts/ ----
const fake = path.join(work, 'fake')
fs.mkdirSync(path.join(fake, 'prompts'), { recursive: true })
fs.writeFileSync(path.join(fake, 'mode.txt'), 'ok')
fs.mkdirSync(path.join(fake, 'pids'), { recursive: true })
fs.writeFileSync(path.join(fake, 'fake.mjs'), `
import fs from 'node:fs'
import path from 'node:path'
const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\\/([A-Za-z]:)/, '$1'))
if (process.argv.includes('--version')) { console.log('2.0.0 (fake)'); process.exit(0) }
if (process.argv.includes('--safe-mode')) fs.writeFileSync(path.join(dir, 'claude-called'), '1')
fs.writeFileSync(path.join(dir, 'pids', String(process.pid)), '')
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => input += d)
process.stdin.on('end', async () => {
  const mode = fs.readFileSync(path.join(dir, 'mode.txt'), 'utf8').trim()
  fs.writeFileSync(path.join(dir, 'prompts', Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.txt'), input)
  const reply = result => console.log(JSON.stringify({ type: 'result', is_error: false, result }))
  if (mode === 'timeout' || mode === 'slow') { await new Promise(r => setTimeout(r, 30000)); return }
  if (mode === 'delay') await new Promise(r => setTimeout(r, 2500))
  if (mode === 'error') { console.error('boom'); process.exit(1) }
  if (mode === 'bad') return reply('我觉得这些书都不错！')
  const line = (input.split('书（JSON）：')[1] ?? '').split('\\n')[0]
  const ids = [...line.matchAll(/"id":"b(\\d+)"/g)].map(m => m[1])
  let titles = []; try { titles = JSON.parse(line).map(b => b.title) } catch {}
  const head = input.split('书（JSON）：')[0]
  const clc = /中图法/.test(head), ddc = /杜威/.test(head)
  // 输出格式那一行说要什么：tags / move_to
  const ex = input.trim().split('\\n').pop()
  const wantTags = ex.includes('"tags"'), wantFolder = ex.includes('"move_to"')
  let plan = {}; try { plan = JSON.parse(fs.readFileSync(path.join(dir, 'folders.json'), 'utf8')) } catch {}
  const tagsFor = n => ddc ? (n === '1' ? ['940 欧洲史'] : ['940 欧洲历史', '800 文学']) : clc ? ['K24 宋史', 'I2 中国文学'] : ['历史', 'NEW' + n, '历史']
  let books = ids.map((n, i) => ({ id: 'b' + n, ...(wantTags && { tags: tagsFor(n), new: ['NEW' + n] }), ...(wantFolder && { move_to: titles[i] in plan ? plan[titles[i]] : (plan['*'] ?? null) }) }))
  if (wantTags && /"name":"旧"/.test(input) && books[0]) books[0].tags.push('旧')
  if (mode === 'miss') books = [books[0], books[1] && { ...books[1] }, books[1] && { ...books[1], tags: ['重复'] }].filter(Boolean)   // 只回前两本，第二本的编号写了两遍
  if (mode === 'none') books = books.map(b => ({ id: b.id, tags: [] }))
  books.push({ id: 'b999', tags: ['不存在的书'] })
  const text = JSON.stringify({ books })
  reply(mode === 'fence' ? '好的：\\n\`\`\`json\\n' + text + '\\n\`\`\`' : text)
})
`)
fs.writeFileSync(path.join(fake, 'fake.cmd'), '@node "%~dp0fake.mjs" %*\r\n')
// ---- 假 agy（--agy）：照真 agy 的 stream-json 输出；回复内容交给上面的假 claude 生成（同一套模式）。参数、cwd、agent 文件、删对话记在 agy/ 下 ----
const ws = path.join(work, 'ws')
fs.mkdirSync(path.join(fake, 'agy'), { recursive: true })
fs.writeFileSync(path.join(fake, 'fake-agy.mjs'), `
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\\/([A-Za-z]:)/, '$1')))
const args = process.argv.slice(2)
const logf = o => fs.appendFileSync(path.join(dir, 'agy', 'log.jsonl'), JSON.stringify({ pid: process.pid, ...o }) + '\\n')
if (args.includes('--version')) { console.log('1.6.3'); process.exit(0) }
if (args[0] === 'conversations') { logf({ type: 'clean', args }); process.exit(0) }
const agent = args[args.indexOf('--agent') + 1]
if (fs.existsSync(path.join(dir, 'agy', 'untrusted'))) { process.stderr.write('Error: unknown agent "' + agent + '" (no custom agents are available)\\n'); process.stdout.write(JSON.stringify({ event: 'result', result: { conversation_id: '', status: 'ERROR', error: 'unknown agent "' + agent + '" (no custom agents are available)' } }) + '\\n'); setInterval(() => {}, 1000) }
else if (fs.existsSync(path.join(dir, 'agy', 'auth'))) { process.stderr.write('Error: not logged in. Run agy login\\n'); process.exit(1) }
else {
const agentFile = path.join(process.cwd(), '.agents', 'agents', agent + '.md')
logf({ type: 'spawn', args, cwd: process.cwd(), agentFile: fs.existsSync(agentFile) ? fs.readFileSync(agentFile, 'utf8') : null })
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
const conv = 'conv-' + process.pid
out({ event: 'init', conversation_id: conv, init: { model: args[args.indexOf('--model') + 1], agent } })
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => {
  buf += d
  const i = buf.indexOf('\\n')
  if (i < 0) return
  const text = JSON.parse(buf.slice(0, i)).message.content
  buf = ''
  const inner = spawn(process.execPath, [path.join(dir, 'fake.mjs')], { stdio: ['pipe', 'pipe', 'pipe'] })
  let o = '', e = ''
  inner.stdout.on('data', x => { o += x }); inner.stderr.on('data', x => { e += x })
  inner.on('close', code => {
    const last = o.trim().split('\\n').pop()
    let r = null; try { r = JSON.parse(last) } catch {}
    if (code !== 0 || !r) out({ event: 'result', result: { conversation_id: conv, status: 'ERROR', response: '', error: e.trim() || 'exit ' + code } })
    else {
      out({ event: 'step_update', step_update: { conversation_id: conv, step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: r.result } })
      out({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: r.result } })
    }
  })
  inner.stdin.end(text)
})
}
`)
const agyLog = () => { try { return fs.readFileSync(path.join(fake, 'agy', 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } }
if (agyMode) {
  // 默认后端设成 Gemini（服务启动前写进设置文件）
  const sf = path.join(dataDir, 'settings.json')
  let st = {}; try { st = JSON.parse(fs.readFileSync(sf, 'utf8')) } catch {}
  st.companion = { ...(st.companion ?? {}), backend: 'agy', agyModel: 'fake-gemini' }
  fs.writeFileSync(sf, JSON.stringify(st))
}
const setMode = m => fs.writeFileSync(path.join(fake, 'mode.txt'), m)
const prompts = () => fs.readdirSync(path.join(fake, 'prompts')).sort().map(f => fs.readFileSync(path.join(fake, 'prompts', f), 'utf8'))

if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
let log = ''
const startServer = () => {
  const s = spawn(process.execPath, [path.join(root, 'server/index.js')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_TEST_CLAUDE: path.join(fake, 'fake.cmd'), MOREAD_TEST_CLAUDE_TIMEOUT: '3', MOREAD_TEST_TAG_DELAY: '600', MOREAD_TEST_TAG_BACKOFF: '1500',
      ...(agyMode ? { MOREAD_TEST_AGY: path.join(fake, 'fake-agy.mjs'), MOREAD_AGY_WORKSPACE: ws } : { MOREAD_TEST_AGY: path.join(fake, 'no-agy-in-claude-mode.exe') }) },
  })
  s.stdout.on('data', d => { log += d })
  s.stderr.on('data', d => { log += d })
  return s
}
let server = startServer()
const base = `http://127.0.0.1:${port}`
const api = async (url, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text()
  let j; try { j = JSON.parse(t) } catch { j = t }
  if (!r.ok && typeof j === 'object') j.__status = r.status
  return j
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, what, ms = 20000) => { for (let t = 0; t < ms; t += 150) { const v = await fn(); if (v) return v; await sleep(150) } throw new Error('等不到：' + what + '\n' + log.slice(-1500)) }
const settled = () => until(async () => (await api('/api/tag-suggest')).job?.stage !== 'running', '任务结束')
const view = () => api('/api/tag-suggest')
const books = async () => (await api('/api/books')).books
let ok = 0
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }

try {
  await until(async () => { try { const r = await fetch(`${base}/api/books`); return r.ok && (await r.json()).books.every(b => b.status.stage === 'ready' || b.status.stage === 'embedding') } catch { return false } }, '书解析完')
  const all0 = await books()
  assert.ok(all0.length >= 4, '演示库里书太少')
  const tagsOf = async id => (await books()).find(b => b.id === id).tags
  const [b1, b2] = all0

  console.log('颜色')
  const C = await import(pathToFileURL(path.join(root, 'web/tag-color.js')).href)
  await check('同名永远同色、落在 0~9，不同名大致分散', () => {
    for (const n of ['历史', '编程', 'K24 宋史', 'science fiction', '😀']) { assert.equal(C.autoIndex(n), C.autoIndex(n)); assert.ok(C.autoIndex(n) >= 0 && C.autoIndex(n) < 10) }
    const used = new Set(['历史', '编程', '小说', '科幻', '心理学', '宋史', '哲学', '经济', '数学', '物理', '诗词', '传记'].map(C.autoIndex))
    assert.ok(used.size >= 5, `12 个标签只用了 ${used.size} 种颜色`)
    assert.equal(C.autoIndex('历史'), 3, '算法变了：升级后老标签颜色会跳变，确认是故意的再改这个数') ; 
  })
  await check('用户自选优先，非法值退回自动', () => {
    assert.equal(C.colorIndex('历史', { 历史: 3 }), 3)
    assert.equal(C.colorIndex('历史', { 历史: 12 }), C.autoIndex('历史'))
    assert.equal(C.colorIndex('历史', { 历史: null }), C.autoIndex('历史'))
    assert.equal(C.colorIndex('历史', undefined), C.autoIndex('历史'))
  })
  await check('四种主题、10 种颜色，文字对比度都 ≥ 4.5（含选中时的反色）', () => {
    const rgb = hsl => { const [h, s, l] = hsl.match(/[\d.]+/g).map(Number); const a = s / 100 * Math.min(l / 100, 1 - l / 100); const f = n => { const k = (n + h / 30) % 12; return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)) }; return [f(0), f(8), f(4)] }
    const lum = c => { const [r, g, b] = rgb(c).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b }
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
    for (const mode of Object.keys(C.TONES)) for (let i = 0; i < 10; i++) { const { bg, fg } = C.colors(mode, i); assert.ok(ratio(bg, fg) >= 4.5, `${mode} #${i} 对比度 ${ratio(bg, fg).toFixed(2)}`) }
    // 书标（封面上的横条）：字对底 >= 4.5
    for (let i = 0; i < 10; i++) { const { bg, fg } = C.labelColors(i); assert.ok(ratio(bg, fg) >= 4.5, `书标 #${i} 对比度 ${ratio(bg, fg).toFixed(2)}`) }
  })
  await check('classOf：杜威 / 中图法类目标签识别，普通标签不算', () => {
    assert.deepEqual(C.classOf('900 历史与地理'), { scheme: 'ddc', key: '9' })
    assert.deepEqual(C.classOf('940 欧洲史'), { scheme: 'ddc', key: '9' })
    assert.deepEqual(C.classOf('005.1 软件工程'), { scheme: 'ddc', key: '0' })
    assert.deepEqual(C.classOf('K24 宋史'), { scheme: 'clc', key: 'K' })
    assert.deepEqual(C.classOf('TP31 计算机软件'), { scheme: 'clc', key: 'T' })
    assert.deepEqual(C.classOf('I247.5 当代小说'), { scheme: 'clc', key: 'I' })
    for (const n of ['历史', '科幻', '900', '900历史', 'K24', 'Python', 'science fiction', '2024 年计划', '']) assert.equal(C.classOf(n), null, n)
  })
  await check('类目默认配色：杜威 10 类各占一色、中图法 22 类都有色', () => {
    assert.equal(new Set(C.DDC_DEFAULT).size, 10)
    assert.equal(C.CLC_KEYS.length, 22)
    for (const k of C.CLC_KEYS) assert.ok(C.CLC_DEFAULT[k] >= 0 && C.CLC_DEFAULT[k] < 10, k)
    assert.equal(C.colorIndex('900 历史与地理'), 0)
    assert.equal(C.colorIndex('940 欧洲史'), 0)
    assert.equal(C.colorIndex('K24 宋史'), C.CLC_DEFAULT.K)
    assert.equal(C.colorIndex('TP31 计算机软件'), C.colorIndex('U 交通'))   // 同在「工程技术」一组
  })
  await check('配色优先级：标签自己选的 > 类目（用户改的 > 默认）> 哈希；普通标签不受类目配色影响', () => {
    const cc = { ddc: { 9: 5 }, clc: { K: 2 } }
    assert.equal(C.colorIndex('940 欧洲史', {}, cc), 5, '用户改的类目色')
    assert.equal(C.colorIndex('940 欧洲史', { '940 欧洲史': 8 }, cc), 8, '标签自己的色最优先')
    assert.equal(C.colorIndex('K24 宋史', {}, cc), 2)
    assert.equal(C.colorIndex('800 文学', {}, cc), C.DDC_DEFAULT[8], '没改的大类用默认')
    assert.equal(C.colorIndex('K24 宋史', {}, { clc: { K: 99 } }), C.CLC_DEFAULT.K, '非法值退回默认')
    assert.equal(C.colorIndex('历史', {}, cc), C.autoIndex('历史'))
  })
  await check('色标：圆点最多 3 个、类目标签优先；书脊取第一个类目标签，没有取第一个标签，没标签不显示', () => {
    global.document = { getElementById: () => ({}), createElement: () => ({}), head: { append() {} } }
    C.setTagPrefs({ colors: false, colorMap: {}, classColors: {}, marks: 'dots' })
    const m = C.markIndexes(['小说', '科幻', '历史', '900 历史与地理', '诗'])
    assert.deepEqual(m.map(x => x.name), ['900 历史与地理', '小说', '科幻'])
    assert.equal(m[0].i, 0)
    assert.equal((C.marksDots({ tags: ['a', 'b', 'c', 'd'] }).match(/<i /g) || []).length, 3)
    assert.equal(C.marksDots({ tags: [] }), '')
    assert.equal(C.marksSpine({ tags: ['x'] }), '', 'dots 模式下没有书脊')
    C.setTagPrefs({ colors: false, colorMap: {}, classColors: {}, marks: 'spine' })
    assert.ok(C.marksSpine({ tags: ['小说', 'K24 宋史'] }).includes(`mk${C.CLC_DEFAULT.K}`))
    assert.ok(C.marksSpine({ tags: ['K24 宋史'] }).includes('<span>宋史</span><b>K24</b>'), '书标写类名 + 类号')
    assert.ok(C.marksSpine({ tags: ['小说'] }).includes(`mk${C.autoIndex('小说')}`))
    assert.equal(C.marksSpine({ tags: [] }), '')
    assert.equal(C.marksDots({ tags: ['x'] }), '')
    C.setTagPrefs({ colors: false, marks: 'none' })
    assert.equal(C.marksSpine({ tags: ['x'] }) + C.marksDots({ tags: ['x'] }), '')
    assert.equal(C.tagCls('历史'), '', '颜色关着时标签 chip 不变')
    delete global.document
  })
  await check('色标颜色对四套主题的页面底色 / 卡片底色对比度 ≥ 3', async () => {
    const rgb = hsl => { const [h, s, l] = hsl.match(/[\d.]+/g).map(Number); const a = s / 100 * Math.min(l / 100, 1 - l / 100); const f = n => { const k = (n + h / 30) % 12; return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)) }; return [f(0), f(8), f(4)] }
    const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    const lum = c => { const [r, g, b] = c.map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b }
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
    // 页面底色（--paper / --surface），取自 web/style.css
    const css = fs.readFileSync(path.join(root, 'web/style.css'), 'utf8')
    const block = sel => css.slice(css.indexOf(sel))
    const grab = (sel, v) => block(sel).match(new RegExp(`--${v}:\\s*(#[0-9a-fA-F]{6})`))[1]
    const bgs = { light: ':root {', sepia: ':root[data-mode="sepia"]', green: ':root[data-mode="green"]', dark: ':root[data-mode="dark"]' }
    for (const [mode, sel] of Object.entries(bgs)) for (const v of ['paper', 'surface']) {
      const bg = grab(sel, v)
      for (let i = 0; i < 10; i++) { const r = ratio(rgb(C.markColor(mode, i)), hex(bg)); assert.ok(r >= 3, `${mode} 色标 #${i} 对 ${v} ${bg} 对比度 ${r.toFixed(2)}`) }
    }
  })
  await check('设置：默认关，自选色只收 0~9 的整数，null 清除', async () => {
    let s = (await api('/api/settings')).settings
    assert.equal(s.tags.colors, false)
    assert.equal(s.tags.autoSuggest, false)
    await api('/api/settings', { tags: { autoSuggest: true } })   // 后面要测自动建议
    s = (await api('/api/settings', { tags: { colorMap: { 历史: 3, 坏: 99, 也坏: 'x' } } })).settings
    assert.deepEqual(s.tags.colorMap, { 历史: 3 })
    s = (await api('/api/settings', { tags: { colorMap: { 历史: null } } })).settings
    assert.deepEqual(s.tags.colorMap, {})
  })
  await check('设置：类目配色只收合法大类和 0~9，marks 只认三个值', async () => {
    let s = (await api('/api/settings')).settings
    assert.equal(s.tags.marks, 'none')
    assert.deepEqual(s.tags.classColors, { ddc: {}, clc: {} })
    s = (await api('/api/settings', { tags: { classColors: { ddc: { 9: 3, 10: 1, x: 2, 4: 12, 5: 'a' }, clc: { K: 2, I: 0, Y: 1, KK: 3, a: 1 } } } })).settings
    assert.deepEqual(s.tags.classColors, { ddc: { 9: 3 }, clc: { K: 2, I: 0 } })
    s = (await api('/api/settings', { tags: { classColors: { ddc: { 9: null }, clc: { K: 4 } } } })).settings
    assert.deepEqual(s.tags.classColors, { ddc: {}, clc: { K: 4, I: 0 } })
    assert.equal((await api('/api/settings', { tags: { marks: 'dots' } })).settings.tags.marks, 'dots')
    assert.equal((await api('/api/settings', { tags: { marks: 'bad' } })).settings.tags.marks, 'none')
    s = (await api('/api/settings', { tags: { classColors: { clc: { K: null, I: null } }, marks: 'none' } })).settings
    assert.deepEqual(s.tags.classColors, { ddc: {}, clc: {} })
  })

  console.log('整理现有的书')
  await check('正常 JSON：生成建议、不写任何标签；不认识的书 id 忽略；重复标签去重', async () => {
    const before = (await books()).map(b => b.tags.join())
    setMode('ok')
    const r = await api('/api/tag-suggest/run', { scope: 'all', scheme: 'mine' })
    assert.equal(r.job.stage, 'running')
    await settled()
    const v = await view()
    assert.equal(v.job.stage, 'done')
    assert.equal(v.pending.length, all0.length, JSON.stringify(v.job) + prompts().map(p => p.slice(-700)).join('\n=====\n'))
    assert.deepEqual(v.pending[0].tags.map(t => t.name).slice(0, 2).sort(), v.pending[0].tags.map(t => t.name).filter(n => n === '历史' || n.startsWith('NEW')).sort())
    assert.equal(new Set(v.pending[0].tags.map(t => t.name)).size, v.pending[0].tags.length)
    assert.ok(v.pending.every(p => p.tags.every(t => t.isNew)), '演示库的标签里没有「历史」和 NEWn，建议的都该是新的')
    assert.deepEqual((await books()).map(b => b.tags.join()), before, '建议阶段不能写入标签')
    const p = prompts().at(-1)
    assert.match(p, /"name":"国学","n":3/); assert.match(p, new RegExp(all0[0].title.slice(0, 4)))
  })
  await check('提示词带书名 / 作者 / 类型 / 目录；批量分批（每批 ≤ 配置）', async () => {
    const ps = prompts()
    assert.ok(ps.every(p => (p.match(/"id":"b\d+"/g) ?? []).length <= 8))
    assert.ok(ps.length >= Math.ceil(all0.length / 8))
    assert.ok(ps.some(p => /"toc":\["/.test(p)))
    assert.ok(ps.every(p => /"type":"(小说|学习类)"/.test(p)))
  })
  await check('采纳：只增不删，用户已有的标签保留，取消勾选的不加', async () => {
    await api(`/api/books/${b1.id}/tags`, { tags: ['旧'] }, 'PUT')
    const v = await view()
    const p1 = v.pending.find(p => p.id === b1.id), p2 = v.pending.find(p => p.id === b2.id)
    const keep = p1.tags.filter(t => t.name !== '历史').map(t => t.name)
    const r = await api('/api/tag-suggest/apply', { items: [{ id: b1.id, tags: keep }, { id: b2.id, tags: ['历史', '不在建议里的标签'] }] })
    assert.ok(r.applied >= 2)
    assert.deepEqual((await tagsOf(b1.id)).slice(0, 1), ['旧'])
    assert.ok(!(await tagsOf(b1.id)).includes('历史'))
    for (const k of keep) assert.ok((await tagsOf(b1.id)).includes(k))
    const t2 = await tagsOf(b2.id)
    assert.ok(t2.includes('历史') && t2.includes('国学') && t2.includes('散文'), '原有标签保留、建议的加上')
    assert.ok(!t2.includes('不在建议里的标签'), '不在建议里的标签不能被写进去')
    const v2 = await view()
    assert.ok(!v2.pending.some(p => p.id === b1.id || p.id === b2.id))
  })
  await check('已有标签会进提示词，并在提示词里写明「优先沿用」；「历史」现在不是新的', async () => {
    setMode('ok')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[2].id], scheme: 'mine' }); await settled()
    const p = prompts().at(-1)
    assert.match(p, /"name":"历史","n":1/); assert.match(p, /"name":"旧","n":1/)
    const pend = (await view()).pending.find(x => x.id === all0[2].id)
    assert.equal(pend.tags.find(t => t.name === '历史').isNew, false)
    assert.ok(pend.tags.filter(t => t.isNew).every(t => t.name.startsWith('NEW')))
    assert.ok(pend.tags.some(t => t.name === '旧' && !t.isNew), '提示词里有「旧」时假 claude 会沿用它')
  })
  await check('中图法方式：提示词换规则，标签是「类号 类名」；方式存盘', async () => {
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[3].id], scheme: 'clc' }); await settled()
    assert.match(prompts().at(-1), /中国图书馆分类法/)
    const v = await view()
    assert.equal(v.scheme, 'clc')
    assert.ok(v.pending.find(x => x.id === all0[3].id).tags.some(t => t.name === 'K24 宋史'))
  })
  await check('忽略后不再提示：不在建议里，「还没打标签的」也跳过它，重启也一样', async () => {
    const v = await view()
    const ids = v.pending.map(p => p.id)
    assert.ok(ids.length)
    await api('/api/tag-suggest/dismiss', { all: true })
    assert.equal((await view()).pending.length, 0)
    const n = (await api('/api/tag-suggest/count')).scopes
    const untagged = (await books()).filter(b => !b.tags.length).map(b => b.id)
    assert.equal(n.untagged, untagged.filter(id => !ids.includes(id)).length)
    await sleep(800)   // store 存盘有延迟
    server.kill(); await sleep(500); server = startServer()
    await until(async () => { try { return (await api('/api/books')).books?.length } catch { return 0 } }, '服务重启')
    assert.equal((await view()).pending.length, 0)
    assert.equal((await api('/api/tag-suggest/count')).scopes.untagged, n.untagged)
  })
  await check('建议存盘：重启不丢', async () => {
    setMode('ok')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id, all0[1].id] }); await settled()
    const n = (await view()).pending.length
    assert.ok(n >= 1)
    await sleep(800)
    server.kill(); await sleep(500); server = startServer()
    await until(async () => { try { return (await api('/api/books')).books?.length } catch { return 0 } }, '服务重启')
    assert.equal((await view()).pending.length, n)
    await api('/api/tag-suggest/dismiss', { all: true })
  })
  await check('代码块包着的 JSON 也能读', async () => {
    setMode('fence')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[1].id] }); await settled()
    assert.equal((await view()).job.stage, 'done')
    assert.ok((await view()).pending.some(p => p.id === all0[1].id))
    await api('/api/tag-suggest/dismiss', { all: true })
  })
  await check('坏 JSON：给看得懂的提示、不写标签、不留建议、记进错误日志', async () => {
    setMode('bad')
    const before = (await books()).map(b => b.tags.join())
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] }); await settled()
    const v = await view()
    assert.equal(v.job.stage, 'error')
    assert.match(v.job.error, /格式/)
    assert.equal(v.pending.length, 0)
    assert.deepEqual((await books()).map(b => b.tags.join()), before)
    const errs = fs.readFileSync(path.join(dataDir, 'errors.jsonl'), 'utf8')
    assert.ok(errs.includes('tag-suggest-manual'), '错误日志里要有记录')
  })
  await check('超时：提示「超过 N 秒」、不写标签', async () => {
    setMode('timeout')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] }); await settled()
    const v = await view()
    assert.equal(v.job.stage, 'error'); assert.match(v.job.error, /超过 3 秒/)
    assert.equal(v.pending.length, 0)
  })
  await check('claude 报错（退出码 1）：提示、不写标签', async () => {
    setMode('error')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] }); await settled()
    const v = await view()
    assert.equal(v.job.stage, 'error'); assert.ok(v.job.error.length > 5)
    assert.equal(v.pending.length, 0)
  })
  await check('取消：停下来，已完成的批次保留，之后可以再开', async () => {
    setMode('slow')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] })
    await sleep(800)
    assert.equal((await api('/api/tag-suggest/cancel', {})).ok, true)
    assert.equal((await view()).job.stage, 'cancelled')
    setMode('ok')
    const r = await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] })
    assert.equal(r.job.stage, 'running'); await settled()
    assert.equal((await view()).job.stage, 'done')
    await api('/api/tag-suggest/dismiss', { all: true })
  })
  await check('同时只能跑一个任务；范围为空时说清楚', async () => {
    setMode('slow')
    await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] })
    const r = await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[1].id] })
    assert.equal(r.__status, 409)
    await api('/api/tag-suggest/cancel', {})
    const e = await api('/api/tag-suggest/run', { scope: 'selected', ids: ['nope'] })
    assert.equal(e.__status, 400)
    setMode('ok')
  })

  console.log('新加的书')
  const addBook = async name => { fs.copyFileSync(path.join(libDir, ...fs.readdirSync(libDir, { recursive: true }).filter(f => /\.epub$/i.test(f)).slice(0, 1)), path.join(libDir, name)); await api('/api/rescan', {}) }
  await check('升级前就在书库里的书不会被自动整理', async () => {
    await sleep(3000)
    assert.equal((await view()).pending.length, 0)
    assert.equal((await view()).job?.source === 'auto', false)
  })
  await check('自动建议关着：新书不动；打开后下一次照看时补上', async () => {
    await api('/api/settings', { tags: { autoSuggest: false } })
    setMode('ok')
    const n0 = prompts().length
    await addBook('新书甲.epub')
    await until(async () => (await books()).some(b => b.title && b.id && b.status.stage === 'ready' && b.addedAt > new Date(Date.now() - 60000).toISOString()), '新书解析')
    await sleep(2500)
    assert.equal(prompts().length, n0, '关着时不能请 Claude')
    assert.equal((await view()).pending.length, 0)
    await api('/api/settings', { tags: { autoSuggest: true } })
    await addBook('新书乙.epub')
    const v = await until(async () => { const v = await view(); return v.pending.length >= 2 && v }, '自动建议出现')
    assert.ok(v.pending.every(p => p.auto), '自动的建议要标出来')
    assert.ok(v.pending.every(p => p.title.length))
    assert.equal((await books()).filter(b => b.tags.length && /新书/.test(b.path)).length, 0, '自动建议也不能直接写标签')
  })
  await check('自动建议：确认才生效；忽略的不再来；已建议过的不重复请 Claude', async () => {
    const v = await view()
    const [x, y] = v.pending
    await api('/api/tag-suggest/apply', { items: [{ id: x.id, tags: [x.tags[0].name] }] })
    await api('/api/tag-suggest/dismiss', { ids: [y.id] })
    const n = prompts().length
    await api('/api/rescan', {}); await sleep(2500)
    assert.equal(prompts().length, n)
    assert.equal((await view()).pending.length, 0)
  })
  await check('自动建议失败（坏 JSON）：不写标签，同一批不死循环重试', async () => {
    setMode('bad')
    const n0 = prompts().length
    await addBook('新书丙.epub')
    await until(async () => (await view()).lastError, '失败被记下')
    await sleep(2500)
    assert.equal(prompts().length, n0 + 1, '失败后不能反复调用')
    assert.equal((await view()).pending.length, 0)
    setMode('ok')
  })

  console.log('审查后加的')
  const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
  const pids = () => fs.readdirSync(path.join(fake, 'pids')).map(Number)
  const allDead = async (what, ms = 6000) => { await until(() => pids().every(p => !alive(p)), what, ms) }
  const manual = (ids, scheme) => api('/api/tag-suggest/run', { scope: 'selected', ids, scheme })
  const readyNew = n => until(async () => (await books()).filter(b => /^新书/.test(path.basename(b.path)) && b.status.stage !== 'queued').length >= n, '新书解析')
  await api('/api/tag-suggest/dismiss', { all: true })
  const ST = () => (fs.existsSync(path.join(dataDir, 'tag-suggest.json')) ? JSON.parse(fs.readFileSync(path.join(dataDir, 'tag-suggest.json'), 'utf8')) : {})

  await check('#1 真实浏览器：勾选 / 采纳这本 / 忽略 / 全部忽略都不会跳进阅读器', async () => {
    const puppeteer = (await import('puppeteer-core')).default
    setMode('ok')
    await manual([all0[0].id, all0[1].id, all0[2].id, all0[3].id]); await settled()
    assert.ok((await view()).pending.length >= 3)
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, defaultViewport: { width: 1300, height: 900 } })
    try {
      const page = await browser.newPage()
      const errs = []
      page.on('pageerror', e => errs.push(e.message))
      await page.goto(base + '/', { waitUntil: 'networkidle2' })
      await page.click('#tagAiBtn')
      await page.waitForSelector('.tgitem')
      const stay = async (what) => { await sleep(500); assert.ok(!/reader\.html/.test(page.url()), `${what}：跳进了阅读器 ${page.url()}`) }
      // 勾选（点标签的复选框）、点建议行的空白处
      await page.click('.tgitem .chip input'); await stay('取消勾选')
      assert.ok(await page.$eval('.tgitem .chip', el => el.classList.contains('offc')))
      await page.click('.tgitem .tgbook'); await stay('点书名那行')
      // 采纳这本：标签真的写进去了
      const n0 = (await view()).pending.length
      const id1 = await page.$eval('.tgitem', el => el.dataset.tgId)
      const before = await tagsOf(id1)
      await page.click('.tgitem [data-tg=apply1]'); await stay('采纳这本')
      await until(async () => (await view()).pending.length === n0 - 1, '采纳后少一条')
      assert.ok((await tagsOf(id1)).length > before.length)
      // 忽略
      await page.waitForSelector('.tgitem [data-tg=dismiss1]')
      await page.click('.tgitem [data-tg=dismiss1]'); await stay('忽略')
      await until(async () => (await view()).pending.length === n0 - 2, '忽略后少一条')
      // 全部忽略
      await page.click('[data-tg=dismissall]'); await stay('全部忽略')
      await until(async () => (await view()).pending.length === 0, '全部忽略')
      assert.deepEqual(errs, [])
    } finally { await browser.close() }
  })

  await check('#5 失败只标记实际调用的那批；没轮到的书之后继续处理', async () => {
    await api('/api/settings', { tags: { autoSuggest: false } })
    setMode('bad')
    for (let i = 1; i <= 10; i++) fs.copyFileSync(path.join(libDir, ...fs.readdirSync(libDir, { recursive: true }).filter(f => /\.epub$/i.test(f)).slice(0, 1)), path.join(libDir, `新书批${i}.epub`))
    await api('/api/rescan', {})
    await until(async () => (await books()).filter(b => /新书批/.test(b.path) && b.status.stage !== 'queued' && b.status.stage !== 'extracting').length === 10, '10 本新书解析')
    const n0 = prompts().length
    await api('/api/settings', { tags: { autoSuggest: true } })
    await api('/api/rescan', {}); await until(async () => (await view()).lastError, '第一批失败')
    assert.equal(prompts().length, n0 + 1)
    await sleep(800)   // 存盘有延迟
    const st = ST()
    const batch = (await books()).filter(b => /新书批/.test(b.path)).map(b => b.id)
    const tried = batch.filter(id => st.tried?.[id])
    assert.equal(tried.length, 8, `只该有第一批 8 本被标记，实际 ${tried.length}`)
    setMode('ok')
    await until(async () => (await view()).pending.length >= 2, '剩下的 2 本之后继续被处理', 15000)
    const left = (await view()).pending.map(p => p.id)
    assert.equal(left.filter(id => batch.includes(id)).length, 2)
    assert.ok(left.every(id => !tried.includes(id)))
    await api('/api/tag-suggest/dismiss', { all: true })
  })

  await check('#5 回复漏掉的书：不算试过，最多再试 1 次；明确说没有建议的算试过；重复编号那条不收', async () => {
    const mk = n => { for (let i = 1; i <= n; i++) fs.copyFileSync(path.join(libDir, ...fs.readdirSync(libDir, { recursive: true }).filter(f => /\.epub$/i.test(f)).slice(0, 1)), path.join(libDir, `新书漏${Date.now()}${i}.epub`)) }
    // 手动：3 本，回复只有前两本，第二本编号写了两遍 → 只收第一本
    setMode('miss')
    await manual(all0.slice(0, 3).map(b => b.id)); await settled()
    let v = await view()
    assert.deepEqual(v.pending.map(p => p.id), [all0[0].id], '只收第一本；重复编号的第二本拒收，第三本漏了')
    assert.equal(v.job.missing, 2)
    await api('/api/tag-suggest/dismiss', { all: true })
    // 自动：新书 3 本，每次只回第一本 → 第一轮收 1，其余 2 本 retry=1；第二轮再漏 → retry=2 标记试过；之后不再请 Claude
    await api('/api/settings', { tags: { autoSuggest: false } })
    mk(3); await api('/api/rescan', {})
    await sleep(2500)
    const n0 = prompts().length
    await api('/api/settings', { tags: { autoSuggest: true } })
    await api('/api/rescan', {})
    await sleep(6000)
    const calls = prompts().length - n0
    assert.ok(calls >= 2 && calls <= 3, `漏书的重试应有限：调用了 ${calls} 次`)
    await sleep(3000)
    assert.equal(prompts().length - n0, calls, '重试用完就不再自动调用')
    await api('/api/tag-suggest/dismiss', { all: true })
    // 明确没有建议：算试过，不留建议，不重试
    setMode('none')
    mk(1); await api('/api/rescan', {})
    const n1 = prompts().length
    await until(() => prompts().length > n1, '自动调用一次')
    await sleep(4000)
    assert.equal(prompts().length - n1, 1)
    assert.equal((await view()).pending.length, 0)
    setMode('ok')
  })

  await check('#6 取消自动任务后，这批书暂停自动建议；手动整理照常', async () => {
    await api('/api/settings', { tags: { autoSuggest: false } })
    // 先让上面的新书都有个了结
    setMode('ok'); await api('/api/settings', { tags: { autoSuggest: true } }); await api('/api/rescan', {}); await sleep(3500); await settled()
    await api('/api/tag-suggest/dismiss', { all: true })
    setMode('slow')
    fs.copyFileSync(path.join(libDir, ...fs.readdirSync(libDir, { recursive: true }).filter(f => /\.epub$/i.test(f)).slice(0, 1)), path.join(libDir, '新书暂停.epub'))
    await api('/api/rescan', {})
    const j = await until(async () => { const j = (await view()).job; return j?.stage === 'running' && j.source === 'auto' && j }, '自动任务开始')
    assert.equal((await api('/api/tag-suggest/cancel', {})).ok, true)
    await sleep(1500)   // 刚被杀的假 claude 可能还没来得及记下它的提示词
    const n0 = prompts().length
    setMode('ok')
    await api('/api/rescan', {}); await sleep(3500)
    assert.equal(prompts().length, n0, '取消后不能又自动重开')
    assert.equal((await view()).pending.length, 0)
    const id = (await books()).find(b => /新书暂停/.test(b.path)).id
    await manual([id]); await settled()
    assert.ok((await view()).pending.some(p => p.id === id), '手动整理照常')
    await api('/api/tag-suggest/dismiss', { all: true })
  })

  await check('#8 取消 → 立刻重开 → 再取消：两个任务的 claude 进程树都杀干净', async () => {
    await allDead('先前遗留的假 claude 都退出', 8000)
    fs.rmSync(path.join(fake, 'pids'), { recursive: true, force: true }); fs.mkdirSync(path.join(fake, 'pids'))
    setMode('slow')
    await manual([all0[0].id]); await until(() => pids().length >= 1, 'A 起来了')
    assert.equal((await api('/api/tag-suggest/cancel', {})).ok, true)
    await manual([all0[1].id])                       // 立刻重开 B（A 还在收尾）
    await until(() => pids().length >= 2, 'B 起来了')
    assert.equal((await api('/api/tag-suggest/cancel', {})).ok, true)
    await allDead('A、B 的进程树都被杀掉')
    setMode('ok')
  })

  await check('#7 服务退出时杀掉标签任务进程树，手动任务记成被中断', async () => {
    fs.rmSync(path.join(fake, 'pids'), { recursive: true, force: true }); fs.mkdirSync(path.join(fake, 'pids'))
    setMode('slow')
    await manual([all0[0].id, all0[1].id]); await until(() => pids().length >= 1, '假 claude 起来了')
    await sleep(600)
    assert.ok(ST().inflight?.pid, '正在处理的批次要存盘 ' + JSON.stringify(ST().inflight) + JSON.stringify((await view()).job))
    await api('/api/tag-suggest/_stop', {})          // 和服务退出时做的是同一件事
    await allDead('退出时进程树被杀')
    const v = await view()
    assert.equal(v.job.stage, 'cancelled')
    assert.ok(v.interrupted?.n >= 1)
    await sleep(800)
    assert.equal(ST().inflight, undefined)
    setMode('ok')
  })

  await check('#7 崩溃（被强杀）后重启：旧 claude 进程被清掉、不重复提交、提示被中断', async () => {
    fs.rmSync(path.join(fake, 'pids'), { recursive: true, force: true }); fs.mkdirSync(path.join(fake, 'pids'))
    setMode('slow')
    await manual([all0[0].id]); await until(() => pids().length >= 1, '假 claude 起来了')
    await sleep(800)
    const n0 = prompts().length
    assert.ok(ST().inflight?.pid, '崩溃前，正在处理的批次要已经存盘')
    server.kill(); await sleep(800)
    // agy 是服务直接起的（不经 cmd），Windows 上 Node 把直接子进程放进随服务退出而关闭的作业对象，服务被强杀时它跟着没了；
    // 经 cmd 起的 claude 不在其中（孙进程静默脱离），才会成孤儿。所以这一条只对 claude 成立，agy 下照样核对重启后的清理和提示
    if (!agyMode) assert.ok(pids().some(alive), '强杀服务后，旧进程还活着（这正是要清的）')
    setMode('ok')
    server = startServer()
    await until(async () => { try { return (await api('/api/books')).books?.length } catch { return 0 } }, '服务重启')
    await allDead('重启时清掉旧进程')
    const v = await view()
    assert.equal(v.job, null)
    assert.ok(v.interrupted?.n >= 1)
    await sleep(2500)
    assert.equal(prompts().length, n0, '重启后不能自己又把那批提交一遍')
    await manual([all0[0].id]); await settled()          // 手动重来能清掉「被中断」
    assert.equal((await view()).interrupted, null)
    await api('/api/tag-suggest/dismiss', { all: true })
  })

  await check('#13 建议带版本：整理进行中忽略了，新结果不能盖掉；旧版本采纳 / 忽略不生效', async () => {
    setMode('ok')
    const A = all0[4].id
    await manual([A]); await settled()
    const v1 = (await view()).pending.find(p => p.id === A)
    assert.ok(v1.v)
    setMode('delay')
    await manual([A])
    await sleep(500)
    const r = await api('/api/tag-suggest/dismiss', { items: [{ id: A, v: v1.v }] })
    assert.equal(r.dismissed, 1)
    await settled()
    assert.ok(!(await view()).pending.some(p => p.id === A), '进行中被忽略的书，结果回来后不能又冒出来')
    await sleep(800)
    assert.ok(ST().dismissed?.[A])
    // 版本变了：旧版本的采纳 / 忽略不动新建议
    setMode('ok')
    await manual([A]); await settled()
    const v2 = (await view()).pending.find(p => p.id === A)
    assert.notEqual(v2.v, v1.v)
    const before = await tagsOf(A)
    const ap = await api('/api/tag-suggest/apply', { items: [{ id: A, v: v1.v, tags: v2.tags.map(t => t.name) }] })
    assert.equal(ap.stale, 1)
    assert.deepEqual(await tagsOf(A), before)
    const ds = await api('/api/tag-suggest/dismiss', { items: [{ id: A, v: v1.v }] })
    assert.equal(ds.stale, 1)
    assert.ok((await view()).pending.some(p => p.id === A))
    const ok2 = await api('/api/tag-suggest/apply', { items: [{ id: A, v: v2.v, tags: v2.tags.map(t => t.name) }] })
    assert.ok(ok2.applied >= 1)
  })

  console.log('整理文件夹、备注、杜威（1.4 试用后）')
  await api('/api/settings', { tags: { autoSuggest: false } })
  await api('/api/tag-suggest/dismiss', { all: true })
  setMode('ok')
  const setPlan = p => fs.writeFileSync(path.join(fake, 'folders.json'), JSON.stringify(p))
  const byTitle = async t => (await books()).find(b => b.title.includes(t) && !/新书/.test(b.path))
  const exists = rel => fs.existsSync(path.join(libDir, ...rel.split('/')))
  const run = (ids, extra = {}) => api('/api/tag-suggest/run', { scope: 'selected', ids, ...extra })
  const pend = async id => (await view()).pending.find(p => p.id === id)
  const lunyu = await byTitle('论语'), daode = await byTitle('道德经'), guwen = await byTitle('古文观止'), nahan = await byTitle('呐喊')
  const gits = (await books()).filter(b => /Git/.test(b.title) && !/新书/.test(b.path))
  assert.ok(lunyu && daode && guwen && nahan && gits.length, '演示库的书名变了')

  await check('只标签（默认）：提示词里没有文件夹的要求', async () => {
    assert.deepEqual((await view()).targets, { tags: true, folders: false })
    await run([lunyu.id]); await settled()
    const p = prompts().at(-1)
    assert.ok(!/move_to|现有文件夹/.test(p))
    assert.ok(!(await pend(lunyu.id)).folder)
    await api('/api/tag-suggest/dismiss', { all: true })
  })
  await check('至少勾一样：两样都不勾被拒（整理和存设置都是）', async () => {
    assert.equal((await run([lunyu.id], { targets: { tags: false, folders: false } })).__status, 400)
    assert.equal((await api('/api/tag-suggest/prefs', { targets: { tags: false, folders: false } })).__status, 400)
    assert.deepEqual((await view()).targets, { tags: true, folders: false })
  })
  await check('只文件夹：提示词给现有文件夹和每本书的位置；现有 / 新文件夹分清；不合法的、不用动的不收；还没动任何文件', async () => {
    setPlan({ [lunyu.title]: '文学', [nahan.title]: '小说 / 现代', [gits[0].title]: '../evil', [daode.title]: '甲/乙/丙', [guwen.title]: '文学' })
    const r = await run([lunyu.id, nahan.id, gits[0].id, daode.id, guwen.id], { targets: { tags: false, folders: true } })
    assert.equal(r.job.stage, 'running'); await settled()
    assert.equal((await view()).job.stage, 'done', JSON.stringify((await view()).job))
    const p = prompts().at(-1)
    const fl = JSON.parse(p.split('现有文件夹（JSON）：')[1].split('\n')[0])
    for (const c of ['哲学', '文学', '示例']) assert.ok(fl.includes(c), '现有文件夹要给全')
    assert.match(p, /"folder":"哲学"/)
    assert.ok(!/已有标签（JSON/.test(p) && !/"tags"/.test(p.trim().split('\n').pop()), '只整理文件夹时不要标签')
    const a = await pend(lunyu.id), b = await pend(nahan.id)
    assert.deepEqual(a.folder, { to: '文学', isNew: false, from: '哲学' }); assert.deepEqual(a.tags, [])
    assert.deepEqual(b.folder, { to: '小说/现代', isNew: true, from: '文学' })
    for (const x of [gits[0], daode, guwen]) assert.ok(!(await pend(x.id)), `${x.title} 不该有建议（不合法或不用动）`)
    assert.ok(!exists('小说') && !fs.existsSync(path.join(work, 'evil')) && !exists('甲'), '建议阶段不建文件夹')
    assert.equal((await byTitle('论语')).category, '哲学', '建议阶段不挪文件')
    await sleep(800)
    assert.deepEqual(ST().targets, { tags: false, folders: true }, '选择存盘')
  })
  await check('采纳移动：现有文件夹、新的两层文件夹都挪过去；书的 id、阅读进度、批注都不变', async () => {
    const sec = (lunyu.sectionBase ?? 0) + 1
    await api(`/api/books/${lunyu.id}/progress`, { section: sec, fraction: 0.5, label: 'x' })
    await api(`/api/books/${lunyu.id}/annotations`, { section: sec, quote: '学而时习之', note: '移动前写的批注' })
    const before = await byTitle('论语')
    const annBefore = JSON.stringify(await api(`/api/books/${lunyu.id}/annotations`))
    assert.ok(annBefore.includes('移动前写的批注'))
    const a = await pend(lunyu.id), b = await pend(nahan.id)
    const r = await api('/api/tag-suggest/apply', { items: [{ id: a.id, v: a.v, tags: [], move: true }, { id: b.id, v: b.v, tags: [], move: true }] })
    assert.equal(r.moved, 2, JSON.stringify(r)); assert.deepEqual(r.failed, [])
    assert.ok(exists('文学/' + path.basename(before.path)) && !exists('哲学/' + path.basename(before.path)))
    assert.ok(exists('小说/现代/' + path.basename(nahan.path)), '新文件夹按层建好')
    const after = (await books()).find(b => b.id === lunyu.id)
    assert.ok(after, '移动后 id 不变')
    assert.equal(after.category, '文学')
    assert.deepEqual(after.progress, before.progress)
    assert.equal(after.progress.section, sec)
    assert.equal(JSON.stringify(await api(`/api/books/${lunyu.id}/annotations`)), annBefore, '批注不变')
    assert.equal((await books()).find(b => b.id === nahan.id).category, '小说 / 现代')
    assert.equal((await books()).filter(b => b.title === before.title && !/新书/.test(b.path)).length, 1, '不能多出一本')
    assert.ok(!(await pend(lunyu.id)) && !(await pend(nahan.id)))
  })
  await check('标签和文件夹都整理：部分移动失败逐本报出，不影响别的书和已加的标签，文件夹建议留着可再试', async () => {
    // 目标文件夹里先占一个同名的（文件夹），挪道德经就会失败
    fs.mkdirSync(path.join(libDir, '文学', path.basename(daode.path)))
    setPlan({ [daode.title]: '文学', [guwen.title]: '哲学' })
    await run([daode.id, guwen.id], { targets: { tags: true, folders: true }, scheme: 'mine' }); await settled()
    assert.match(prompts().at(-1).trim().split('\n').pop(), /"tags".*"move_to"/)
    const d = await pend(daode.id), g = await pend(guwen.id)
    assert.ok(d.tags.length && d.folder?.to === '文学' && g.folder?.to === '哲学')
    const r = await api('/api/tag-suggest/apply', { items: [d, g].map(p => ({ id: p.id, v: p.v, tags: p.tags.map(t => t.name), move: true })) })
    assert.equal(r.moved, 1); assert.equal(r.failed.length, 1)
    assert.equal(r.failed[0].id, daode.id); assert.match(r.failed[0].error, /同名/)
    assert.ok(r.applied >= 2, '两本的标签都加上了')
    assert.ok((await tagsOf(daode.id)).includes('历史'))
    assert.equal((await books()).find(b => b.id === guwen.id).category, '哲学')
    assert.equal((await books()).find(b => b.id === daode.id).category, '哲学', '没挪成的书还在原处')
    const left = await pend(daode.id)
    assert.ok(left && left.folder.to === '文学' && /同名/.test(left.folder.error) && !left.tags.length, '没挪成的文件夹建议留着，带上原因')
    assert.notEqual(left.v, d.v)
    // 挪开障碍后再采纳就成了
    fs.rmdirSync(path.join(libDir, '文学', path.basename(daode.path)))
    const r2 = await api('/api/tag-suggest/apply', { items: [{ id: left.id, v: left.v, tags: [], move: true }] })
    assert.equal(r2.moved, 1)
    assert.equal((await books()).find(b => b.id === daode.id).category, '文学')
  })
  await check('不勾移动：只加标签、不挪；版本过期的移动不生效', async () => {
    setPlan({ '*': '示例' })
    await run([lunyu.id], { targets: { tags: true, folders: true } }); await settled()
    const v1 = await pend(lunyu.id)
    assert.equal(v1.folder.to, '示例')
    await run([lunyu.id]); await settled()
    const v2 = await pend(lunyu.id)
    assert.notEqual(v2.v, v1.v)
    const st = await api('/api/tag-suggest/apply', { items: [{ id: lunyu.id, v: v1.v, tags: [], move: true }] })
    assert.equal(st.stale, 1); assert.equal(st.moved, 0)
    assert.equal((await books()).find(b => b.id === lunyu.id).category, '文学')
    const r = await api('/api/tag-suggest/apply', { items: [{ id: lunyu.id, v: v2.v, tags: [v2.tags[0].name], move: false }] })
    assert.equal(r.moved, 0); assert.ok(r.applied >= 1)
    assert.equal((await books()).find(b => b.id === lunyu.id).category, '文学')
  })
  await check('备注：存盘、限 500 字，手动和自动建议的提示词里都带上', async () => {
    let v = await api('/api/tag-suggest/prefs', { note: '历史书按朝代分' + 'x'.repeat(800) })
    assert.equal(v.note.length, 500)
    v = await api('/api/tag-suggest/prefs', { note: '历史书按朝代分；小说只标体裁' })
    await run([guwen.id], { targets: { tags: true, folders: false } }); await settled()
    assert.match(prompts().at(-1), /用户的备注[^\n]*"历史书按朝代分；小说只标体裁"/)
    assert.match(prompts().at(-1), /仍必须遵守/)
    await api('/api/tag-suggest/dismiss', { all: true })
    // 自动建议：照存下的「整理什么」和备注
    await api('/api/tag-suggest/prefs', { targets: { tags: false, folders: true } })
    setPlan({ '*': '示例' })
    const n0 = prompts().length
    await api('/api/settings', { tags: { autoSuggest: true } })
    await addBook('新书文件夹.epub')
    const id = await until(async () => (await books()).find(b => /新书文件夹/.test(b.path))?.id, '新书出现')
    const p = await until(async () => { const p = await pend(id); return p && p }, '自动的文件夹建议', 15000)
    assert.ok(p.auto && p.folder?.to === '示例' && !p.tags.length)
    const ps = prompts().slice(n0)
    assert.ok(ps.some(x => /"历史书按朝代分；小说只标体裁"/.test(x) && /move_to/.test(x)))
    await api('/api/settings', { tags: { autoSuggest: false } })
    await api('/api/tag-suggest/dismiss', { all: true })
    await api('/api/tag-suggest/prefs', { note: '', targets: { tags: true, folders: false } })
  })
  await check('按杜威十大类：提示词换规则，类名用界面语言；同一类号沿用已有写法', async () => {
    await api(`/api/books/${nahan.id}/tags`, { tags: ['800 文学类'] }, 'PUT')
    await run([guwen.id, daode.id], { scheme: 'ddc' }); await settled()
    const p = prompts().at(-1)
    assert.match(p, /杜威十进分类法/); assert.match(p, /类名用简体中文写/)
    assert.match(p.trim().split('\n').pop(), /"\d{3} /)
    assert.equal((await view()).scheme, 'ddc')
    const a = await pend(guwen.id), b = await pend(daode.id)
    assert.deepEqual(a.tags.map(t => t.name), ['940 欧洲史'])
    assert.deepEqual(b.tags.map(t => t.name), ['940 欧洲史', '800 文学类'], '「940 欧洲历史」照这一批先出现的写法，「800 文学」照已有标签的写法')
    assert.equal(b.tags[1].isNew, false)
    for (const t of [...a.tags, ...b.tags]) assert.match(t.name, /^\d{3}(\.\d+)?\s+\S/)
    await api('/api/tag-suggest/dismiss', { all: true })
    await api('/api/tag-suggest/prefs', { scheme: 'mine' })
  })
  await check('真实浏览器：文件夹建议一行可以取消勾选；不勾就只加标签；两样都不勾不让', async () => {
    const puppeteer = (await import('puppeteer-core')).default
    setPlan({ '*': '示例' })
    await run([guwen.id], { targets: { tags: true, folders: true }, scheme: 'mine' }); await settled()
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, defaultViewport: { width: 1300, height: 900 } })
    try {
      const page = await browser.newPage()
      const errs = []
      page.on('pageerror', e => errs.push(e.message))
      await page.goto(base + '/', { waitUntil: 'networkidle2' })
      await page.click('#tagAiBtn')
      await page.waitForSelector('.tgitem .tgfolder input[data-tg-move]')
      assert.ok(await page.$('#tgNote'))
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('input[data-tg-target]')].map(e => e.checked)), [true, true])
      // 两样都不勾：第二个取消时被拦下
      await page.click('input[data-tg-target=tags]'); await sleep(300)
      assert.equal(await page.$('input[name=tgscheme]'), null, '不整理标签时不显示方式')
      await page.click('input[data-tg-target=folders]'); await sleep(300)
      assert.equal(await page.$eval('input[data-tg-target=folders]', e => e.checked), true)
      await page.click('input[data-tg-target=tags]'); await sleep(300)
      // 备注：输入时服务端推来变化也不丢焦点和字
      await page.click('#tgNote'); await page.keyboard.type('按朝代')
      await api('/api/tag-suggest/prefs', { scheme: 'mine' }); await sleep(600)
      await page.keyboard.type('分')
      assert.equal(await page.$eval('#tgNote', e => e.value), '按朝代分')
      await page.click('.tgtop b'); await sleep(500)   // 失焦就存
      assert.equal((await view()).note, '按朝代分')
      await page.click('.tgitem .tgfolder input[data-tg-move]')
      assert.ok(await page.$eval('.tgitem .tgfolder .chip', el => el.classList.contains('offc')))
      await page.click('.tgitem [data-tg=apply1]')
      await until(async () => !(await pend(guwen.id)), '采纳后没了')
      assert.equal((await books()).find(b => b.id === guwen.id).category, '哲学', '没勾移动就不挪')
      assert.ok(!/reader\.html/.test(page.url()))
      assert.deepEqual(errs, [])
    } finally { await browser.close() }
    await api('/api/tag-suggest/prefs', { note: '' })
  })

  if (agyMode) {
    console.log('Gemini（agy）后端')
    await check('走的是 agy：参数、工作目录、agent 文件（没有工具、没有 MCP），用完删对话；没有调用 claude', async () => {
      const sp = agyLog().filter(e => e.type === 'spawn')
      assert.ok(sp.length > 0, '没起过 agy')
      const a = sp.at(-1)
      assert.deepEqual(a.args.slice(0, 4), ['--model', 'fake-gemini', '--agent', 'moread-oneshot'])
      assert.ok(a.args.includes('stream-json'))
      assert.equal(a.cwd.toLowerCase(), ws.toLowerCase())
      assert.ok(a.agentFile, 'agent 文件要在工作目录的 .agents/agents/ 里')
      assert.match(a.agentFile, /excludeDefaultComponents: true/); assert.match(a.agentFile, /tools: \[\]/); assert.doesNotMatch(a.agentFile, /mcpServers/)
      await until(() => agyLog().some(e => e.type === 'clean' && e.args.includes(`conv-${a.pid}`)), '删掉用过的对话', 5000)
      assert.ok(!fs.existsSync(path.join(fake, 'claude-called')), '选了 Gemini 却调用了 claude')
      const v = await view()
      assert.equal(v.claude.ok, true); assert.equal(v.claude.backend, 'agy')
    })
    await check('agy 未信任 / 没登录：人话提示，不写标签', async () => {
      setMode('ok')
      fs.writeFileSync(path.join(fake, 'agy', 'untrusted'), '1')
      await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] }); await settled()
      let v = await view()
      assert.equal(v.job.stage, 'error'); assert.match(v.job.error, /信任/)
      fs.rmSync(path.join(fake, 'agy', 'untrusted'))
      fs.writeFileSync(path.join(fake, 'agy', 'auth'), '1')
      await api('/api/tag-suggest/run', { scope: 'selected', ids: [all0[0].id] }); await settled()
      v = await view()
      assert.equal(v.job.stage, 'error'); assert.match(v.job.error, /agy login/)
      fs.rmSync(path.join(fake, 'agy', 'auth'))
    })
  }

  console.log(`\n${ok} 项通过`)
} catch (e) {
  console.error('失败：', e.message)
  process.exitCode = 1
} finally {
  server.kill()
  await sleep(300)
  fs.rmSync(work, { recursive: true, force: true })
}
