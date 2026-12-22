// 读书提醒的自检（server/reminders.js）：用假时钟、假的阅读情况、假的发送，不弹通知、不碰数据目录。
//   node scripts/test-reminders.mjs
// 覆盖：随机时刻落在时段内、错过补发 / 过了不补、关掉不弹、今天读过不弹、忽略 3 / 7 / 约 14 天的频率变化与停发、
// 读书后恢复、文案不连着重复、久未读时请 Claude（成功 / 失败退回固定文案）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-test-reminders-'))
const store = await import('../server/store.js')
store.initStore(tmp)   // T() 要读设置；指到空目录，只用默认值
const R = await import('../server/reminders.js')

let failures = 0
const test = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`) } catch (e) { failures++; console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0, 12).join('\n     ')}`) }
}

// 可复现的随机数
const seeded = seed => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const at = (day, hhmm) => new Date(`${day}T${hhmm}:00`).getTime()
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return R.dayOf(d.getTime()) }
const BASE = { enabled: true, mode: 'random', from: '09:00', to: '22:00', at: '20:00', claudeAway: false, awayDays: 3 }

/** 一个装好假依赖的引擎。ctx 可以在测试里改；sent 收集弹出的通知。 */
function rig({ settings = {}, ctx = {}, generate, seed = 7 } = {}) {
  const r = { t: at('2026-03-02', '00:00'), state: {}, sent: [], errors: [], claude: [], s: { ...BASE, ...settings } }
  r.ctx = {
    readToday: false, daysSinceRead: 1, streak: 0,
    current: { id: 'b1', title: '算法导论', url: 'http://x/reader.html?id=b1', chapter: '第 3 章', min: 120 },
    lastBook: { id: 'b1', title: '算法导论', url: 'http://x/reader.html?id=b1' }, lastBookRaw: { id: 'b1' },
    next: null, homeUrl: 'http://x/', listsUrl: 'http://x/lists.html', ...ctx,
  }
  r.engine = R.createEngine({
    now: () => r.t, settings: () => r.s, load: () => structuredClone(r.state), save: st => { r.state = structuredClone(st) },
    context: () => r.ctx, deliver: async m => { r.sent.push({ ...m, day: R.dayOf(r.t), t: r.t }) },
    generate, onClaude: m => r.claude.push(m), onError: (e, where) => r.errors.push(where), rand: seeded(seed),
  })
  /** 从当前时刻起按 step 分钟走到 until（毫秒），每步 tick 一次；走完时钟停在最后 tick 的那一刻 */
  r.run = async (until, step = 30) => {
    if (r.ticked) r.t += step * 60000
    for (;;) { await r.engine.tick(); r.ticked = true; if (r.t + step * 60000 > until) break; r.t += step * 60000 }
  }
  return r
}

await test('随机时刻落在时段内（从零点开始的一天，和中途启动的一天）', () => {
  const rand = seeded(42)
  for (let i = 0; i < 400; i++) {
    const day = addDays('2026-01-01', i)
    const s = { ...BASE, from: '08:30', to: '21:15' }
    const t = R.planDay(day, s, at(day, '00:00'), rand)
    assert.ok(t >= at(day, '08:30') && t < at(day, '21:15'), `${day} ${new Date(t)}`)
    const mid = at(day, '13:07')
    const t2 = R.planDay(day, s, mid, rand)
    assert.ok(t2 > mid && t2 < at(day, '21:15'), `中途启动 ${new Date(t2)}`)
  }
  // 抽到的时刻要有变化（不是每天同一刻）
  const set = new Set(Array.from({ length: 30 }, (_, i) => { const d = addDays('2026-01-01', i); return R.planDay(d, BASE, at(d, '00:00'), rand) - at(d, '00:00') }))
  assert.ok(set.size > 20)
})

await test('固定时刻：当天准时发一条', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '19:45' } })
  await r.run(at('2026-03-02', '23:59'), 5)
  assert.equal(r.sent.length, 1)
  assert.equal(new Date(r.sent[0].t).toTimeString().slice(0, 5), '19:45')
})

await test('关掉开关后绝不弹', async () => {
  const r = rig({ settings: { enabled: false } })
  await r.run(at('2026-03-31', '23:59'), 30)
  assert.equal(r.sent.length, 0)
  assert.equal(r.engine.status().last, null)
})

await test('今天已经读过就不弹（读在提醒时刻之前）', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
  await r.run(at('2026-03-02', '10:00'))
  r.ctx.readToday = true
  await r.run(at('2026-03-02', '23:59'))
  assert.equal(r.sent.length, 0)
  assert.equal(r.engine.status().handled, 'read')
})

await test('错过时刻：时段没结束就补一次（随机）', async () => {
  const r = rig({ seed: 3 })
  await r.engine.tick()                       // 00:00 排好今天的时刻
  const target = r.state.target
  r.t = Math.min(target + 3 * 3600e3, at('2026-03-02', '21:50'))   // 「睡」过了时刻，时段内醒来
  assert.ok(r.t > target)
  await r.engine.tick()
  assert.equal(r.sent.length, 1)
  await r.run(at('2026-03-02', '23:59'))
  assert.equal(r.sent.length, 1, '一天只补一次')
})

await test('错过时刻：时段已经结束就不补（随机）', async () => {
  const r = rig()
  await r.engine.tick()
  r.t = at('2026-03-02', '22:30')
  await r.engine.tick()
  assert.equal(r.sent.length, 0)
  assert.equal(r.engine.status().handled, 'missed')
})

await test('固定时刻：3 小时内补，过了不补', async () => {
  const a = rig({ settings: { mode: 'fixed', at: '18:00' } })
  await a.engine.tick(); a.t = at('2026-03-02', '20:40'); await a.engine.tick()
  assert.equal(a.sent.length, 1)
  const b = rig({ settings: { mode: 'fixed', at: '18:00' } })
  await b.engine.tick(); b.t = at('2026-03-02', '21:30'); await b.engine.tick()
  assert.equal(b.sent.length, 0)
})

await test('服务在时段中途才启动：从现在往后抽时刻，不会一启动就弹', async () => {
  const r = rig()
  r.t = at('2026-03-02', '15:00')
  const res = await r.engine.tick()
  assert.equal(res.action, 'wait')
  assert.ok(r.state.target > r.t)
})

await test('被忽略时退让：3 次后隔天、7 次后每周、再两次后告别并停发；读书后恢复', async () => {
  const r = rig({ seed: 11 })
  const start = '2026-03-02'
  await r.run(at(addDays(start, 59), '23:59'), 30)
  const days = r.sent.map(m => daysBetweenStart(m.day))
  function daysBetweenStart(d) { return R.daysBetween(start, d) + 1 }
  // 第 1~3 天每天；之后隔天 4 次（5、7、9、11）；之后每周 2 次（18、25）；再一周后告别（32），之后不再发
  assert.deepEqual(days, [1, 2, 3, 5, 7, 9, 11, 18, 25, 32], JSON.stringify(days))
  assert.equal(r.sent.at(-1).group, 'farewell')
  assert.ok(r.sent.slice(0, -1).every(m => m.group !== 'farewell'))
  assert.equal(r.engine.status().paused, true)
  // 第 61 天读了书：计数清零；第 62 天起每天照常提醒
  r.ctx.readToday = true
  await r.run(at(addDays(start, 60), '23:59'), 30)
  r.ctx.readToday = false
  const before = r.sent.length
  await r.run(at(addDays(start, 64), '23:59'), 30)
  assert.deepEqual(r.sent.slice(before).map(m => daysBetweenStart(m.day)), [62, 63, 64])   // 第 65 天：又连着忽略 3 次，退让为隔天
  assert.equal(r.engine.status().ignored, 3)
})

await test('提醒后当天读了，不算忽略（不会进入隔天）', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '09:00' } })
  for (let i = 0; i < 10; i++) {
    const day = addDays('2026-03-02', i)
    await r.run(at(day, '12:00'), 60)     // 9 点提醒
    r.ctx.readToday = true                // 中午读了
    await r.run(at(day, '23:59'), 60)
    r.ctx.readToday = false
  }
  assert.equal(r.sent.length, 10)
  assert.equal(r.engine.status().ignored, 0)
})

await test('文案：同一组不连着重复；变量缺了不选要它的那条', async () => {
  let recent = []
  const vars = { title: '书', chapter: null, min: null }
  let prev = null
  for (let i = 0; i < 200; i++) {
    const { id, text } = R.pickLine('reading', vars, recent, seeded(i))
    assert.notEqual(id, prev)
    assert.ok(!/\{\w+\}/.test(text), text)
    prev = id
    recent = [...recent, id].slice(-30)
  }
  for (const [g, pool] of Object.entries(R.POOLS)) assert.ok(pool.length >= 6, `${g} 至少 6 条`)
})

await test('文案：连续 20 天的提醒，相邻两条不一样', async () => {
  const r = rig({ seed: 5 })
  for (let i = 0; i < 20; i++) {
    const day = addDays('2026-03-02', i)
    await r.run(at(day, '23:59'), 60)
    r.ctx.readToday = true; await r.engine.tick(); r.ctx.readToday = false   // 每天睡前读一下，免得进入退让
  }
  assert.equal(r.sent.length, 20)
  for (let i = 1; i < r.sent.length; i++) assert.notEqual(r.sent[i].id, r.sent[i - 1].id)
})

await test('情境：好几天没读 / 连读 / 读完有下一本 / 没在读的书', () => {
  const base = { readToday: false, streak: 0, daysSinceRead: 1, current: null, lastBook: { id: 'b', title: 'T', url: 'u' }, next: null, homeUrl: 'h', listsUrl: 'l' }
  assert.equal(R.pickGroup({ ...base, daysSinceRead: 4 }), 'away')
  assert.equal(R.pickGroup({ ...base, streak: 5 }, () => 0.9), 'streak')
  assert.equal(R.pickGroup({ ...base, next: { title: 'A', next: 'B', nextBook: null } }), 'next')
  assert.equal(R.pickGroup({ ...base, current: { id: 'b', title: 'T', url: 'u' } }), 'reading')
  assert.equal(R.pickGroup(base), 'idle')
  const m = R.compose('next', { ...base, next: { title: 'A', next: 'B', nextBook: null } }, [])
  assert.equal(m.url, 'l')
  const a = R.compose('away', { ...base, daysSinceRead: 5 }, [])
  assert.equal(a.url, 'u')
  assert.ok(!/\{\w+\}/.test(a.body))
})

await test('久未读消息：超过天数时请 Claude 写，存进对话', async () => {
  const r = rig({ settings: { claudeAway: true, awayDays: 3 }, ctx: { daysSinceRead: 4 }, generate: async () => '好久不见，算法导论第 3 章还等着你。' })
  await r.run(at('2026-03-02', '23:59'))
  assert.equal(r.sent.length, 1)
  assert.equal(r.sent[0].group, 'claude')
  assert.equal(r.claude.length, 1)
  assert.equal(r.sent[0].url, 'http://x/reader.html?id=b1')
})

await test('久未读消息：没到天数时照常用固定文案；关着时不请 Claude', async () => {
  let called = 0
  const a = rig({ settings: { claudeAway: true, awayDays: 5 }, ctx: { daysSinceRead: 4 }, generate: async () => { called++; return 'x' } })
  await a.run(at('2026-03-02', '23:59'))
  const b = rig({ settings: { claudeAway: false }, ctx: { daysSinceRead: 9 }, generate: async () => { called++; return 'x' } })
  await b.run(at('2026-03-02', '23:59'))
  assert.equal(called, 0)
  assert.equal(a.sent[0].group, 'away')
})

await test('久未读消息：Claude 失败退回固定文案并记错；也计入退让', async () => {
  const r = rig({ settings: { claudeAway: true }, ctx: { daysSinceRead: 6 }, generate: async () => { throw new Error('not logged in') } })
  await r.run(at(addDays('2026-03-02', 3), '23:59'))
  // 第 1~3 天各一条，忽略满 3 次后第 4 天退让
  assert.equal(r.sent.length, 3)
  assert.ok(r.sent.every(m => m.group === 'away'))
  assert.equal(r.errors.filter(w => w === 'claude').length, 3)
  assert.equal(r.engine.status().ignored, 3)
})

await test('现在试一条：立刻弹，不计入退让', async () => {
  const r = rig()
  const m = await r.engine.test()
  assert.equal(r.sent.length, 1)
  assert.ok(m.body)
  assert.equal(r.engine.status().ignored, 0)
})

await test('四种语言的文案都有译文、占位符一致', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'locales')
  const keys = Object.values(R.POOLS).flat().map(fn => fn({}))
  for (const lang of ['zh-TW', 'en', 'ja', 'ko']) {
    const dict = JSON.parse(fs.readFileSync(path.join(dir, `${lang}.json`), 'utf8'))
    for (const k of keys) {
      const v = dict[k]
      assert.ok(v, `${lang} 缺：${k}`)
      const ph = s => [...String(typeof s === 'object' ? s.other : s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join()
      assert.equal(ph(v), ph(k), `${lang} 占位符不对：${k}`)
    }
  }
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(failures ? `\n${failures} 项没通过` : '\n全部通过')
process.exit(failures ? 1 : 0)
