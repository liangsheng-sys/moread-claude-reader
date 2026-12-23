// 标签颜色、请 Claude 整理标签的自检（server/tag-suggest.js、web/tag-color.js）。起一个测试服务，用假 claude，不真的调用；不碰 data/。
//   node scripts/test-tag-suggest.mjs [演示目录]      演示目录由 scripts/make-demo.mjs 生成；省略则临时生成一份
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
let demo = process.argv[2]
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
  const ids = [...(input.split('书（JSON）：')[1] ?? '').split('\\n')[0].matchAll(/"id":"b(\\d+)"/g)].map(m => m[1])
  const clc = /中图法/.test(input.split('书（JSON）：')[0])
  let books = ids.map(n => ({ id: 'b' + n, tags: clc ? ['K24 宋史', 'I2 中国文学'] : ['历史', 'NEW' + n, '历史'], new: ['NEW' + n] }))
  if (/"name":"旧"/.test(input) && books[0]) books[0].tags.push('旧')
  if (mode === 'miss') books = [books[0], books[1] && { ...books[1] }, books[1] && { ...books[1], tags: ['重复'] }].filter(Boolean)   // 只回前两本，第二本的编号写了两遍
  if (mode === 'none') books = books.map(b => ({ id: b.id, tags: [] }))
  books.push({ id: 'b999', tags: ['不存在的书'] })
  const text = JSON.stringify({ books })
  reply(mode === 'fence' ? '好的：\\n\`\`\`json\\n' + text + '\\n\`\`\`' : text)
})
`)
fs.writeFileSync(path.join(fake, 'fake.cmd'), '@node "%~dp0fake.mjs" %*\r\n')
const setMode = m => fs.writeFileSync(path.join(fake, 'mode.txt'), m)
const prompts = () => fs.readdirSync(path.join(fake, 'prompts')).sort().map(f => fs.readFileSync(path.join(fake, 'prompts', f), 'utf8'))

if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
let log = ''
const startServer = () => {
  const s = spawn(process.execPath, [path.join(root, 'server/index.js')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_TEST_CLAUDE: path.join(fake, 'fake.cmd'), MOREAD_TEST_CLAUDE_TIMEOUT: '3', MOREAD_TEST_TAG_DELAY: '600', MOREAD_TEST_TAG_BACKOFF: '1500' },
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
    assert.equal(s.tags.autoSuggest, true)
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
    assert.ok(pids().some(alive), '强杀服务后，旧进程还活着（这正是要清的）')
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

  console.log(`\n${ok} 项通过`)
} catch (e) {
  console.error('失败：', e.message)
  process.exitCode = 1
} finally {
  server.kill()
  await sleep(300)
  fs.rmSync(work, { recursive: true, force: true })
}
