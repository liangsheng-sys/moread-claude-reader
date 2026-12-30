// 书的 id 分配自检（server/library.js 的 scan / newId / movedFrom / moveBookFile / recoverMove）。
// 每个「服务生命周期」是一个子进程（--life），在里面按顺序扫描、改文件，所以「重启后的第一次扫描」是真的第一次。
// 全在临时目录里做，不碰 data/ 和真实书库。   node scripts/test-book-ids.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

// ---------- 子进程：一次服务生命周期 ----------
if (process.argv[2] === '--life') {
  const [dataDir, libDir, opsJson] = process.argv.slice(3)
  const ops = JSON.parse(opsJson)
  const store = await import('../server/store.js')
  const lib = await import('../server/library.js')
  store.initStore(dataDir)
  lib.initLibrary(libDir)
  const abs = rel => path.join(libDir, ...rel.split('/'))
  const ids = () => Object.fromEntries(lib.listBooks().map(b => [path.relative(libDir, b.path).split(path.sep).join('/'), b.id]))
  const out = []
  for (const op of ops) {
    if (op.do === 'scan') lib.scan()
    else if (op.do === 'write') { fs.mkdirSync(path.dirname(abs(op.rel)), { recursive: true }); fs.writeFileSync(abs(op.rel), op.text) }
    else if (op.do === 'rm') fs.rmSync(abs(op.rel))
    else if (op.do === 'rename') fs.renameSync(abs(op.from), abs(op.to))
    else if (op.do === 'move') {
      const id = ids()[op.rel]
      // 1.4 起解析排队 / 解析中的书不让挪：等这本解析完（txt 很快）
      for (let t = 0; t < 200 && ['queued', 'extracting'].includes(lib.listBooks().find(b => b.id === id)?.status?.stage); t++) await new Promise(r => setTimeout(r, 50))
      fs.mkdirSync(abs(op.dir), { recursive: true })
      out.push(lib.moveBookFile(id, abs(op.dir)))
    } else if (op.do === 'ids') out.push(ids())
  }
  store.flushAll()
  process.stdout.write('\n@@RESULT@@' + JSON.stringify(out))
  process.exit(0)
}

// ---------- 主进程 ----------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-ids-'))
let ok = 0
const check = async (name, fn) => { await fn(); ok++; console.log(`  ✓ ${name}`) }
let n = 0
/** 一个新的数据目录 + 书库 */
const fresh = () => { const d = path.join(work, `c${++n}`); fs.mkdirSync(path.join(d, 'data'), { recursive: true }); fs.mkdirSync(path.join(d, 'lib'), { recursive: true }); return { data: path.join(d, 'data'), lib: path.join(d, 'lib') } }
/** 起一次服务（子进程），按顺序做 ops，返回每个 ids / move 的结果 */
const life = (env, ...ops) => JSON.parse(execFileSync(process.execPath, [self, '--life', env.data, env.lib, JSON.stringify(ops)], { encoding: 'utf8' }).split('@@RESULT@@').pop())   // 结果前面可能有书库的日志行
/** 起一次服务，在移动书时「挪完文件就崩溃」（MOREAD_TEST_MOVE_CRASH） */
const crashLife = (env, ...ops) => { try { execFileSync(process.execPath, [self, '--life', env.data, env.lib, JSON.stringify(ops)], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, MOREAD_TEST_MOVE_CRASH: '1' } }); assert.fail('应该崩溃') } catch (e) { assert.equal(e.status, 3, String(e.stderr)) } }
const JF = env => path.join(env.data, 'move-journal.json')
const badJournals = env => fs.readdirSync(env.data).filter(f => f.startsWith('move-journal.bad-'))
const S = { do: 'scan' }, IDS = { do: 'ids' }
const W = (rel, text) => ({ do: 'write', rel, text }), RM = rel => ({ do: 'rm', rel })
const paths = env => JSON.parse(fs.readFileSync(path.join(env.data, 'paths.json'), 'utf8'))
const pathId = rel => createHash('sha1').update(rel).digest('hex').slice(0, 12)

try {
  console.log('a 只改文件名大小写')
  await check('Foo.txt 改成 foo.txt：运行中、重启后 id 都不变，记录的键跟着改', async () => {
    const env = fresh()
    const [a, b] = life(env, W('Foo.txt', '一本书'), S, IDS, { do: 'rename', from: 'Foo.txt', to: 'foo.txt' }, S, IDS)
    if (!fs.existsSync(path.join(env.lib, 'Foo.txt'))) return
    assert.equal(b['foo.txt'], a['Foo.txt'])
    const [c] = life(env, S, IDS)
    assert.equal(c['foo.txt'], a['Foo.txt'])
    assert.deepEqual(Object.keys(paths(env)), ['foo.txt'])
  })
  await check('服务停着时改了大小写：重启后 id 不变', async () => {
    const env = fresh()
    const [a] = life(env, W('Bar.txt', '另一本书'), S, IDS)
    fs.renameSync(path.join(env.lib, 'Bar.txt'), path.join(env.lib, 'BAR.txt'))
    const [b] = life(env, S, IDS)
    if (fs.existsSync(path.join(env.lib, 'Bar.txt'))) assert.equal(b['BAR.txt'], a['Bar.txt'])
  })

  await check('区分大小写的卷允许同名不同大小写的两本书', async () => {
    const env = fresh()
    const [a, b] = life(env, W('Case.txt', 'abc'), S, IDS, W('CASE.txt', 'def'), S, IDS)
    if (fs.readdirSync(env.lib).length === 2) {
      assert.equal(b['Case.txt'], a['Case.txt'])
      assert.notEqual(b['CASE.txt'], a['Case.txt'])
    }
  })
  console.log('b 用过的 id 不再发')
  await check('同一路径反复删了再加大小不同的书：每本 id 都不同，重启后也不和以前的重', async () => {
    const env = fresh()
    const r = life(env,
      W('X.txt', '1'), S, IDS, RM('X.txt'), S,
      W('X.txt', '22'), S, IDS, RM('X.txt'), S,
      W('X.txt', '333'), S, IDS, RM('X.txt'), S,
      W('X.txt', '4444'), S, IDS, RM('X.txt'), S)
    const got = r.map(x => x['X.txt'])
    assert.equal(new Set(got).size, 4, JSON.stringify(got))
    const [last] = life(env, S, W('X.txt', '55555'), S, IDS)
    assert.ok(!got.includes(last['X.txt']), '重启后的新书也不能复用')
    assert.ok(JSON.parse(fs.readFileSync(path.join(env.data, 'book-ids.json'), 'utf8')).length >= 5)
  })
  await check('data/books 下已有的目录（别的书的记录）不发给新书', async () => {
    const env = fresh()
    life(env, S)   // 第一次扫描先过去
    fs.mkdirSync(path.join(env.data, 'books', pathId('Y.txt')), { recursive: true })
    const [a] = life(env, S, W('Y.txt', '新书'), S, IDS)
    assert.notEqual(a['Y.txt'], pathId('Y.txt'))
  })

  console.log('c 「首次扫描」只指服务启动后的第一次')
  await check('删光书库最后一本、再加同名异大小的书：新 id', async () => {
    const env = fresh()
    const [a, b] = life(env, W('only.txt', '第一本'), S, IDS, RM('only.txt'), S, W('only.txt', '完全不同的第二本'), S, IDS)
    assert.notEqual(b['only.txt'], a['only.txt'])
  })
  await check('老数据（paths.json 之前）：有数据目录、没有记录的书，启动后第一次扫描沿用路径算出的 id', async () => {
    const env = fresh()
    fs.writeFileSync(path.join(env.lib, 'old.txt'), '老书')
    fs.mkdirSync(path.join(env.data, 'books', pathId('old.txt')), { recursive: true })
    const [a] = life(env, S, IDS)
    assert.equal(a['old.txt'], pathId('old.txt'))
  })
  await check('e 服务停着时同路径换成别的书：沿用旧 id（1.0 起的行为，保持不变）', async () => {
    const env = fresh()
    const [a] = life(env, W('Z.txt', '原来的书'), S, IDS)
    fs.writeFileSync(path.join(env.lib, 'Z.txt'), '服务停着时换进来的另一本，长度不同')
    const [b] = life(env, S, IDS)
    assert.equal(b['Z.txt'], a['Z.txt'])
  })

  console.log('d 移动的可恢复日志')
  const setup = env => {
    // a/书.txt 是要挪的书；b/书.txt、c/书.txt 曾经有过同名同大小的书（都已删掉，记录还在）：
    // 没有日志的话，挪到 b/ 后会被当成 b/ 那本旧书（目标处有历史记录），movedFrom 也有多个候选认不出来
    const T = '同一本书的内容'
    const [ids] = life(env, W('a/书.txt', T), W('b/书.txt', T), W('c/书.txt', T), S, IDS, RM('b/书.txt'), RM('c/书.txt'), S)
    return ids
  }
  await check('正常移动：映射立即落盘，日志删掉，重启后 id 不变', async () => {
    const env = fresh()
    const ids = setup(env)
    const [m, after] = life(env, S, { do: 'move', rel: 'a/书.txt', dir: 'b' }, S, IDS)
    assert.ok(m.ok, JSON.stringify(m))
    assert.equal(after['b/书.txt'], ids['a/书.txt'])
    assert.ok(!fs.existsSync(path.join(env.data, 'move-journal.json')))
    assert.equal(paths(env)['b/书.txt'].id, ids['a/书.txt'])
    const [r] = life(env, S, IDS)
    assert.equal(r['b/书.txt'], ids['a/书.txt'])
  })
  await check('挪完文件、映射落盘前崩溃：重启时按日志补完，沿用原 id（目标处有旧记录、多个候选）', async () => {
    const env = fresh()
    const ids = setup(env)
    // 模拟：日志写了、文件挪了，paths.json 还是旧的
    fs.writeFileSync(path.join(env.data, 'move-journal.json'), JSON.stringify({ id: ids['a/书.txt'], from: 'a/书.txt', to: 'b/书.txt', size: Buffer.byteLength('同一本书的内容'), at: new Date().toISOString() }))
    fs.renameSync(path.join(env.lib, 'a', '书.txt'), path.join(env.lib, 'b', '书.txt'))
    assert.notEqual(paths(env)['b/书.txt'].id, ids['a/书.txt'], '前提：目标处有别的旧记录')
    const [r] = life(env, S, IDS)
    assert.equal(r['b/书.txt'], ids['a/书.txt'])
    assert.ok(!fs.existsSync(path.join(env.data, 'move-journal.json')))
    assert.ok(!Object.entries(paths(env)).some(([k, v]) => k !== 'b/书.txt' && v.id === ids['a/书.txt']), '原 id 只留一条记录')
  })
  await check('写了日志、文件还没挪就崩溃：回滚，id 不变，日志删掉', async () => {
    const env = fresh()
    const ids = setup(env)
    fs.writeFileSync(path.join(env.data, 'move-journal.json'), JSON.stringify({ id: ids['a/书.txt'], from: 'a/书.txt', to: 'b/书.txt', size: Buffer.byteLength('同一本书的内容'), at: new Date().toISOString() }))
    const [r] = life(env, S, IDS)
    assert.equal(r['a/书.txt'], ids['a/书.txt'])
    assert.ok(!fs.existsSync(path.join(env.data, 'move-journal.json')))
  })

  await check('真的在挪完文件后崩溃：重启按日志补完，原 id 不变；日志丢了也不会顶着目标处旧书的 id', async () => {
    for (const lose of [false, 'missing', 'garbage']) {
      const env = fresh()
      const ids = setup(env)
      crashLife(env, S, { do: 'move', rel: 'a/书.txt', dir: 'b' })
      assert.ok(fs.existsSync(path.join(env.lib, 'b', '书.txt')) && fs.existsSync(JF(env)), '前提：文件已挪、日志还在')
      if (lose === 'missing') fs.rmSync(JF(env))
      if (lose === 'garbage') fs.writeFileSync(JF(env), '{"id": 坏')
      const [r] = life(env, S, IDS)
      const got = r['b/书.txt']
      if (!lose) assert.equal(got, ids['a/书.txt'])
      assert.notEqual(got, ids['b/书.txt'], `${lose}：不能用目标处旧书的 id`)
      assert.notEqual(got, ids['c/书.txt'], `${lose}：不能用别的旧书的 id`)
      assert.ok(!fs.existsSync(JF(env)))
      assert.equal(badJournals(env).length, lose === 'garbage' ? 1 : 0, '损坏的日志改名隔离')
    }
  })
  await check('日志和现状对不上（id 不在 paths、目标大小不同、路径出了书库、结构不对）：隔离日志，映射一点不动', async () => {
    const T2 = '同一本书的内容'
    const bads = [
      ids => ({ id: 'ffffffffffff', from: 'a/书.txt', to: 'b/书.txt', size: Buffer.byteLength(T2) }),
      ids => ({ id: ids['a/书.txt'], from: 'a/书.txt', to: 'b/书.txt', size: 1 }),
      ids => ({ id: ids['a/书.txt'], from: 'a/书.txt', to: '../外面/书.txt', size: Buffer.byteLength(T2) }),
      ids => ({ id: ids['a/书.txt'], from: 'a/书.txt', to: 'b/书.txt' }),
      ids => [ids['a/书.txt']],
      ids => ({ id: ids['c/书.txt'], from: 'a/书.txt', to: 'b/书.txt', size: Buffer.byteLength(T2) }),   // id 有效，但原路径的记录不是这本书
    ]
    for (const bad of bads) {
      const env = fresh()
      const ids = setup(env)
      // 目标处放了另一本书（d 的内容），源文件不在：日志如果被信任，就会把 a 的 id 安到这本书上
      fs.renameSync(path.join(env.lib, 'a', '书.txt'), path.join(env.lib, 'b', '书.txt'))
      const p0 = paths(env)
      fs.writeFileSync(JF(env), JSON.stringify(bad(ids)))
      life(env, { do: 'ids' })   // 只启动、不扫描：映射不该被日志改动
      const [r] = life(env, S, IDS)
      assert.equal(badJournals(env).length, 1, JSON.stringify(bad(ids)))
      assert.ok(!fs.existsSync(JF(env)))
      if (bad(ids).size === 1) assert.notEqual(r['b/书.txt'], ids['a/书.txt'], '大小对不上时不信日志')
      for (const [k, v] of Object.entries(p0)) if (k !== 'b/书.txt' && k !== 'a/书.txt') assert.equal(paths(env)[k]?.id, v.id)
    }
  })
  await check('恢复后、删日志前又崩溃：日志再来一遍，结果一样', async () => {
    const env = fresh()
    const ids = setup(env)
    const j = JSON.stringify({ id: ids['a/书.txt'], from: 'a/书.txt', to: 'b/书.txt', size: Buffer.byteLength('同一本书的内容') })
    fs.writeFileSync(JF(env), j)
    fs.renameSync(path.join(env.lib, 'a', '书.txt'), path.join(env.lib, 'b', '书.txt'))
    const [r1] = life(env, S, IDS)
    fs.writeFileSync(JF(env), j)   // 映射已落盘，日志还没删
    const [r2] = life(env, S, IDS)
    assert.equal(r1['b/书.txt'], ids['a/书.txt'])
    assert.deepEqual(r2, r1)
    assert.equal(badJournals(env).length, 0)
  })

  console.log('book-ids.json 损坏')
  await check('book-ids.json 是 {} / 字符串 / 混了别的值 / 读不出：照常启动，id 不变，记录重建', async () => {
    for (const junk of ['{}', '"x"', '[1, null, "abc"]', '{坏', 'null']) {
      const env = fresh()
      const [ids] = life(env, W('一.txt', '一'), W('a/二.txt', '二'), S, IDS)
      fs.writeFileSync(path.join(env.data, 'book-ids.json'), junk)
      const [r] = life(env, S, IDS)
      assert.deepEqual(r, ids, junk)
      const rec = JSON.parse(fs.readFileSync(path.join(env.data, 'book-ids.json'), 'utf8'))
      assert.ok(Array.isArray(rec) && Object.values(ids).every(id => rec.includes(id)), junk)
      const [r2] = life(env, W('三.txt', '三'), S, IDS)
      assert.ok(!Object.values(ids).includes(r2['三.txt']))
    }
  })

  console.log(`\n全部通过（${ok} 项）`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
}
