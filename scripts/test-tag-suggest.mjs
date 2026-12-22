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
fs.writeFileSync(path.join(fake, 'fake.mjs'), `
import fs from 'node:fs'
import path from 'node:path'
const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\\/([A-Za-z]:)/, '$1'))
if (process.argv.includes('--version')) { console.log('2.0.0 (fake)'); process.exit(0) }
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => input += d)
process.stdin.on('end', async () => {
  const mode = fs.readFileSync(path.join(dir, 'mode.txt'), 'utf8').trim()
  fs.writeFileSync(path.join(dir, 'prompts', Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.txt'), input)
  const reply = result => console.log(JSON.stringify({ type: 'result', is_error: false, result }))
  if (mode === 'timeout' || mode === 'slow') { await new Promise(r => setTimeout(r, 30000)); return }
  if (mode === 'error') { console.error('boom'); process.exit(1) }
  if (mode === 'bad') return reply('我觉得这些书都不错！')
  if (mode === 'fence') { /* 代码块包着的 JSON 也认 */ }
  const ids = [...input.matchAll(/^b(\\d+)《/gm)].map(m => m[1])
  const clc = /中图法/.test(input.split('书：')[0])
  const books = ids.map(n => ({ id: 'b' + n, tags: clc ? ['K24 宋史', 'I2 中国文学'] : ['历史', 'NEW' + n, '历史'], new: ['NEW' + n] }))
  // 已有标签里有「旧」的话，也让它出现一次，测「沿用已有标签」；再放一个别的书 id（应被忽略）
  if (/旧\\(/.test(input) && books[0]) books[0].tags.push('旧')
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
    env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_TEST_CLAUDE: path.join(fake, 'fake.cmd'), MOREAD_TEST_CLAUDE_TIMEOUT: '3', MOREAD_TEST_TAG_DELAY: '600' },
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
  await check('设置：默认关，自选色只收 0~9 的整数，null 清除', async () => {
    let s = (await api('/api/settings')).settings
    assert.equal(s.tags.colors, false)
    assert.equal(s.tags.autoSuggest, true)
    s = (await api('/api/settings', { tags: { colorMap: { 历史: 3, 坏: 99, 也坏: 'x' } } })).settings
    assert.deepEqual(s.tags.colorMap, { 历史: 3 })
    s = (await api('/api/settings', { tags: { colorMap: { 历史: null } } })).settings
    assert.deepEqual(s.tags.colorMap, {})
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
    assert.equal(v.pending.length, all0.length)
    assert.deepEqual(v.pending[0].tags.map(t => t.name).slice(0, 2).sort(), v.pending[0].tags.map(t => t.name).filter(n => n === '历史' || n.startsWith('NEW')).sort())
    assert.equal(new Set(v.pending[0].tags.map(t => t.name)).size, v.pending[0].tags.length)
    assert.ok(v.pending.every(p => p.tags.every(t => t.isNew)), '演示库的标签里没有「历史」和 NEWn，建议的都该是新的')
    assert.deepEqual((await books()).map(b => b.tags.join()), before, '建议阶段不能写入标签')
    const p = prompts().at(-1)
    assert.match(p, /已有标签.*国学\(3\)/); assert.match(p, new RegExp(all0[0].title.slice(0, 4)))
  })
  await check('提示词带书名 / 作者 / 类型 / 目录；批量分批（每批 ≤ 配置）', async () => {
    const ps = prompts()
    assert.ok(ps.every(p => (p.match(/^b\d+《/gm) ?? []).length <= 8))
    assert.ok(ps.length >= Math.ceil(all0.length / 8))
    assert.ok(ps.some(p => /目录前几条/.test(p)))
    assert.ok(ps.every(p => /类型：(小说|学习类)/.test(p)))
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
    assert.match(p, /历史\(1\)/); assert.match(p, /旧\(1\)/)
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
  console.log(`\n${ok} 项通过`)
} catch (e) {
  console.error('失败：', e.message)
  process.exitCode = 1
} finally {
  server.kill()
  await sleep(300)
  fs.rmSync(work, { recursive: true, force: true })
}
