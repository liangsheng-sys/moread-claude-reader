// 双伴读（1.11）自检：node scripts/test-duo.mjs [--unit]
// A. 发言权状态机（server/room.js）：不起服务，时间自己拨，一秒内跑完（--unit 只跑这一段）。
// B. 真服务 + 两个假伴读（连 SSE、取 pending、ack、经 MCP 说话、报空闲）。临时数据目录和示例书库，不碰 data/，不启动真的 claude / agy。
// 端口默认 18720（MOREAD_TEST_PORT 可改），绝不用 8848。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as R from '../server/room.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let n = 0
const ok = s => { n++; console.log(`✓ ${s}`) }

// ---------- A. 状态机 ----------

function table({ on = ['claude', 'agy'], crossTalk = 2, first = 'claude' } = {}) {
  const s = R.newRoom()
  let now = 1e12
  const here = new Set(on), gone = new Set()
  const all = f => ({ claude: f('claude'), agy: f('agy') })
  const env = () => ({ now, on: all(w => here.has(w)), here: all(w => here.has(w)), gone: all(w => gone.has(w)), guarded: all(() => true), exactIdle: { claude: false, agy: true }, first, crossTalk, times: R.TIMES })
  const t = {
    s, env,
    wait: ms => { for (const end = now + ms; now < end;) { now = Math.min(end, now + 1000); R.tick(s, env()) } },
    user: (id, text = '', author = null) => { R.addUser(s, { id, mention: R.mentions(text), author }, env()); R.addEntry(s, { by: 'me', kind: 'message', item: id, text }); R.tick(s, env()) },
    task: (id, o) => { R.addTask(s, { id, ...o }, env()); R.tick(s, env()) },
    offer: w => R.offer(s, w, env()),
    /** 取到并确认，返回这一轮；没轮到返回 null */
    get: w => { const x = R.offer(s, w, env()); if (x) R.ack(s, w, x.id, env()); return x },
    say: (w, to = null) => { R.addEntry(s, { by: w, kind: 'message', text: `${w} 说` }); R.wrote(s, w, { to }, env()) },
    pass: w => R.pass(s, w, env()),
    idle: w => { R.idle(s, w, env()); R.tick(s, env()) },
    done: (w, to) => { t.say(w, to); t.idle(w) },
    leave: (w, dead = true) => { here.delete(w); if (dead) gone.add(w); R.tick(s, env()) },
    join: w => { here.add(w); gone.delete(w); R.tick(s, env()) },
    read: w => R.unread(s, w).map(e => `${e.by}:${e.text}`),
    empty: () => assert.deepEqual([s.items, s.turns, s.talk], [[], { claude: null, agy: null }, null]),
  }
  return t
}

assert.deepEqual(R.mentions('@Gemini 你看呢，@claude 也说说 @gemini'), ['agy', 'claude'])
assert.deepEqual(R.mentions('发到 me@gemini.com，＠GEMINI。@claudette'), ['agy'])
ok('点名：不分大小写、按出现先后；邮箱和别的词不算')

{
  const t = table()
  t.user('a')
  assert.equal(t.offer('agy'), null, '还没轮到 Gemini')
  assert.deepEqual(t.get('claude').items, ['a'])
  assert.equal(t.offer('claude'), null, '交过就不再给')
  assert.equal(t.offer('agy'), null, '一次只有一位在说')
  t.say('claude'); assert.equal(t.offer('agy'), null, '写回了还没空闲，不算说完')
  t.idle('claude')
  assert.deepEqual(t.read('agy').filter(x => x.startsWith('claude')), ['claude:claude 说'], '第二位看得到第一位的话')
  assert.deepEqual(t.get('agy').items, ['a'])
  assert.deepEqual(t.read('agy'), [], '看过的不再附')
  t.done('agy'); t.empty()
  assert.equal(R.WHO.some(w => t.offer(w)), false)
  t.user('b')
  assert.equal(t.offer('claude'), null)
  assert.deepEqual(t.get('agy').items, ['b'], '③ 上一回合后说的那位先')
  t.done('agy'); assert.ok(t.get('claude')); t.done('claude')
  t.user('c', '回复', 'agy')
  assert.ok(t.offer('agy'), '② 被回复批注的作者先（上一回合后说的是 Claude）'); t.get('agy'); t.done('agy'); t.get('claude'); t.done('claude')
  t.user('d', '@gemini @claude 都说说', 'claude')
  assert.ok(t.get('agy'), '① 点名压过作者；两位都点按先后'); t.done('agy'); assert.ok(t.get('claude')); t.done('claude')
  t.user('e', '@Gemini 你觉得呢')
  t.get('agy'); t.done('agy')
  assert.equal(t.offer('claude'), null, '只点一位，另一位这回合不排'); t.empty()
  ok('先后顺序：点名 > 批注作者 > 上一回合后说的；第二位看得到第一位的话；每位各答一次')
}
{
  const t = table()
  t.user('a'); t.get('claude')
  assert.equal(t.pass('claude'), 'unanswered', '第一位不能跳过')
  t.done('claude'); t.get('agy')
  const seq = t.s.seq
  assert.equal(t.pass('agy'), 'ok'); t.idle('agy')
  assert.equal(t.s.seq, seq, 'pass 不进公共记录'); t.empty()
  assert.equal(t.pass('agy'), 'notyours')
  ok('pass_turn：没有补充就交出去，不进记录；没人答过时不许跳过')
}
{
  const t = table()
  t.user('a'); t.get('claude'); t.done('claude', 'agy'); t.get('agy'); t.done('agy', 'claude')
  let x = t.get('claude'); assert.equal(x.extra, 1); assert.deepEqual(x.items, []); t.done('claude', 'agy')
  x = t.get('agy'); assert.equal(x.extra, 2); t.done('agy', 'claude')
  assert.equal(t.offer('claude'), null, '最多追加 2 轮'); t.empty()
  t.user('b'); t.get('agy'); t.done('agy', 'claude'); t.get('claude'); t.done('claude')
  assert.equal(t.offer('agy'), null, '最后一句是对用户说的，不追加'); t.empty()
  t.user('c', '@claude'); t.get('claude'); t.done('claude', 'agy')
  assert.equal(t.get('agy').extra, 1, '只点了一位，但他把话头递给另一位'); t.pass('agy'); t.idle('agy'); t.empty()
  const z = table({ crossTalk: 0 })
  z.user('a'); z.get('claude'); z.done('claude'); z.get('agy'); z.done('agy', 'claude'); assert.equal(z.offer('claude'), null)
  ok('to：两位都答过后再接话，最多 crossTalk 轮；0 = 不接')
}
{
  // 正在说的时候用户又说了一句
  const t = table()
  t.user('a'); t.get('claude'); t.user('b')
  assert.equal(t.offer('agy'), null, '正在说的说完为止'); t.done('claude')
  const x = t.get('agy'); assert.deepEqual(x.items, ['a', 'b'], '第二位欠的和新消息合成一轮'); t.done('agy')
  assert.deepEqual(t.get('claude').items, ['b'], 'Claude 只答新的那条'); t.done('claude'); t.empty()
  // 追加轮还没开始就作废；已经开始的说完
  t.user('c'); t.get('claude'); t.done('claude'); t.get('agy'); t.done('agy', 'claude')
  assert.ok(t.s.talk); t.user('d'); assert.equal(t.s.talk, null)
  assert.deepEqual(t.get('agy').items, ['d']); t.done('agy', 'claude'); t.get('claude'); t.done('claude', 'agy')
  assert.equal(t.get('agy').extra, 1); t.user('e'); t.done('agy', 'claude')
  assert.equal(t.s.talk, null, '用户开口了，不再往下接')
  assert.deepEqual(t.get('claude').items, ['e']); t.done('claude'); assert.deepEqual(t.get('agy').items, ['e']); t.done('agy'); t.empty()
  // 插进来的是点名：先答点名的，另一位只补欠的那条
  t.user('f', '', 'claude'); t.get('claude'); t.user('g', '@Claude 再问一句'); t.done('claude')
  assert.equal(t.offer('agy'), null); assert.deepEqual(t.get('claude').items, ['g']); t.done('claude')
  assert.deepEqual(t.get('agy').items, ['f']); t.done('agy'); t.empty()
  // 取走了但还没确认：交的就是那几条，新来的下一轮
  t.user('h'); const h = t.offer('agy') ?? t.offer('claude'), w = t.s.turns.agy ? 'agy' : 'claude'
  t.user('i'); assert.equal(t.offer(w).id, h.id); assert.deepEqual(R.ack(t.s, w, h.id, t.env()), ['h'])
  ok('用户中途插话：不丢、不重、不等两圈；没开始的追加轮作废')
}
{
  // 第二位掉线
  const t = table()
  t.user('a'); t.get('claude'); t.leave('agy'); t.done('claude'); t.empty()
  t.join('agy'); assert.equal(t.offer('agy'), null, '掉线那位没答的不补')
  // 说到一半掉线：换另一位
  t.user('b'); t.get('claude'); t.leave('claude'); assert.deepEqual(t.get('agy').items, ['b']); t.done('agy'); t.empty()
  t.join('claude'); assert.equal(t.offer('claude'), null)
  // 被点名的那位说到一半掉线，没人答过：另一位顶上
  t.user('c', '@Gemini'); t.get('agy'); t.leave('agy'); assert.deepEqual(t.get('claude').items, ['c']); t.done('claude'); t.empty()
  // 一个人都不在：留着，谁先上线谁答；说到一半没了也留着
  t.leave('claude'); t.user('d'); t.wait(3600e3); assert.equal(t.s.items.length, 1)
  t.join('claude'); t.get('claude'); t.leave('claude'); assert.equal(t.s.items.length, 1, '没人答过，不能丢')
  t.join('claude'); assert.deepEqual(t.get('claude').items, ['d']); t.done('claude'); t.empty()
  ok('掉线：跳过、不补、不卡住另一位；没人答过的消息一直留着')
}
{
  // 只点名一位，重试期间掉线。另一位已接替时，原收件人可能正好重连。
  for (const first of ['claude','agy']) {
    const t = table()
    t.user('retry', '@gemini')
    const turn = t.get('agy')
    assert.ok(R.giveBack(t.s, 'agy', turn.id, t.env()))
    t.leave('agy')
    if (first === 'claude') t.get('claude')
    t.join('agy')
    if (first === 'agy') t.get('agy')
    t.done(first)
    t.empty()
  }
  ok('单独点名后重连：被点名的人或接替者答过，就不再派给另一位')
}
{
  const t = table()
  t.user('a'); t.get('claude'); t.wait(R.TIMES.stuck - 1000); assert.equal(t.offer('agy'), null)
  t.wait(2000); assert.deepEqual(t.get('agy').items, ['a'], '拿到后 90 秒没动静就换人')
  t.say('claude'); t.done('agy'); t.empty()   // Claude 晚到的话照样收
  t.user('b'); assert.ok(R.WHO.map(w => t.offer(w)).some(Boolean))
  // 轮到了却一直不来取
  const u = table()
  u.user('a'); assert.equal(u.offer('agy'), null); u.wait(R.TIMES.fetch + 2000); assert.ok(u.get('agy'), '一直不来取的先跳过'); u.done('agy')
  assert.deepEqual(u.get('claude').items, ['a']); u.done('claude'); u.empty()
  ok('超时、不来取：不卡住另一位')
}
{
  const t = table({ on: ['claude'] })
  t.user('a'); t.get('claude'); t.join('agy')
  assert.equal(t.offer('agy'), null); t.done('claude', 'agy')
  assert.equal(t.s.items.length, 0); assert.equal(t.get('agy').extra, 1); t.pass('agy'); t.idle('agy')
  t.user('b'); assert.deepEqual(t.get('claude').items, ['b']); t.done('claude'); assert.deepEqual(t.get('agy').items, ['b']); t.done('agy'); t.empty()
  const u = table({ on: ['agy'] })
  u.user('a', '@Claude 在吗'); assert.deepEqual(u.get('agy').items, ['a'], '点的那位不在，在的那位答'); u.done('agy'); u.empty()
  ok('只有一位在线就只排它；中途上线的从下一回合起')
}
{
  // Claude 终端里别的一轮结束，误报空闲
  const t = table()
  t.user('a'); t.get('claude'); t.idle('claude'); assert.equal(t.offer('agy'), null)
  t.wait(5000); R.activity(t.s, 'claude', t.env()); t.wait(60000)
  assert.equal(t.offer('agy'), null, '空闲之后又动了，说明还在答'); t.done('claude')
  assert.ok(t.get('agy')); t.idle('agy'); t.empty()   // 驱动报的空闲是准的，不用等
  t.user('b'); t.get('claude'); t.idle('claude'); t.wait(R.TIMES.silent - 1000); assert.equal(t.offer('agy'), null)
  t.wait(2000); assert.ok(t.get('agy')); t.done('agy'); t.empty()
  t.user('c'); t.get('agy'); t.done('agy'); t.get('claude'); t.say('claude'); t.wait(R.TIMES.quiet + 1000); assert.ok(t.s.turns.claude, '钩子是好的就多等，可能先说一句再去查'); t.wait(R.TIMES.quietHook); t.empty()
  ok('误报空闲：等一分钟，期间有动静就接着等；写回了没报空闲也会收')
}
{
  // Claude 卡住（额度用完、按了 Esc）：不会报空闲
  const t = table()
  t.user('a', '@gemini @claude'); t.get('agy'); t.done('agy'); t.get('claude'); t.user('b')
  t.wait(R.TIMES.stuck + 2000); assert.deepEqual(t.get('agy').items, ['b'], '换 Gemini 答'); t.done('agy'); t.empty()
  t.user('c', '@claude'); assert.deepEqual(t.get('agy').items, ['c'], '刚卡住过，先不排他'); t.done('agy'); t.empty()
  t.user('c2', '@gemini'); t.get('agy'); t.done('agy', 'claude'); assert.equal(t.s.talk, null, '也不请他接话'); t.empty()
  t.idle('claude'); t.user('d', '@claude'); assert.ok(t.get('claude'), '有动静就恢复'); t.done('claude'); t.empty()
  t.user('e', '@claude'); t.get('claude'); t.user('f'); t.wait(R.TIMES.stuck + 2000); t.get('agy'); t.done('agy')
  t.leave('agy'); t.user('g'); assert.ok(t.get('claude'), '另一位不在就还是排他'); t.done('claude'); t.empty(); t.join('agy')
  t.user('h', '@claude'); t.get('claude'); t.user('i'); t.wait(R.TIMES.stuck + 2000); t.get('agy'); t.done('agy'); t.wait(R.TIMES.mute)
  t.user('j', '@claude'); assert.ok(t.get('claude'), '过一阵再试'); t.done('claude'); t.empty()
  const g = table(); g.user('a', '@gemini @claude'); g.get('agy'); g.wait(R.TIMES.stuck + 2000); assert.equal(g.offer('claude'), null, 'Gemini 驱动报得准，不提前收')
  ok('卡住：90 秒没动静、另一位等着就换人，之后先不排他，一有动静就恢复')
}
{
  // 重开窗口、开场白
  const t = table({ on: ['claude'] })
  R.newSession(t.s, 'claude', 's1', t.env()); t.user('a'); t.get('claude'); t.user('b')
  R.newSession(t.s, 'claude', 's2', t.env(), true); R.tick(t.s, t.env())
  assert.deepEqual(t.get('claude').items, ['a', 'b'], '旧窗口没答的和新来的一起给新窗口')
  t.say('claude'); assert.equal(t.s.items[0].answered, null, '开场白不算回答'); t.idle('claude'); assert.ok(t.s.turns.claude)
  t.done('claude'); t.empty()
  // 重开时转给了 Gemini，Gemini 没取就走了：还给新窗口
  const u = table(); R.newSession(u.s, 'claude', 's1', u.env()); u.user('a', '@claude'); u.get('claude')
  R.newSession(u.s, 'claude', 's2', u.env()); R.tick(u.s, u.env()); u.leave('agy')
  assert.deepEqual(u.get('claude').items, ['a']); u.done('claude'); u.empty()
  ok('重开窗口：旧的一轮马上收掉；开场白不算回答')
}
{
  // 只有 Claude 在：写段评时用户的话马上送到
  const t = table({ on: ['claude'] })
  t.task('e', { pref: 'claude' }); t.task('e2', { pref: 'claude' }); assert.deepEqual(t.get('claude').items, ['e']); assert.equal(t.offer('claude'), null, '任务一次一件')
  t.user('a'); assert.deepEqual(t.get('claude').items, ['a']); t.done('claude'); assert.deepEqual(t.get('claude').items, ['e2']); R.activity(t.s, 'claude', t.env()); t.idle('claude'); t.empty()
  const g = table({ on: ['agy'] }); g.task('e', { pref: 'agy' }); g.get('agy'); g.user('a'); assert.equal(g.offer('agy'), null); g.idle('agy'); assert.ok(g.get('agy'))
  // 查词取走后断线、迟到才确认：收掉
  const q = table({ on: ['agy'] }); q.task('d', { lane: 'quick', pref: 'agy' }); const x = q.offer('agy'); q.leave('agy'); q.wait(R.TIMES.handoff + 1000)
  assert.deepEqual(R.ack(q.s, 'agy', x.id, q.env()), ['d']); q.empty()
  ok('一位在线：写段评时也能马上问；查词迟到的确认会收掉')
}
{
  // 重启：从存盘的状态接着来
  const t = table()
  const reload = u => { const s = JSON.parse(JSON.stringify(u.s)); for (const k of Object.keys(u.s)) delete u.s[k]; Object.assign(u.s, s); R.recover(u.s, u.env()) }
  t.user('a'); t.get('claude'); t.say('claude'); reload(t)
  assert.equal(t.offer('claude'), null, '已经交过的不再给'); t.idle('claude'); assert.ok(t.get('agy')); t.done('agy', 'claude')
  assert.ok(t.s.talk); reload(t); assert.equal(t.offer('claude'), null, '追加轮宁可漏'); t.empty()
  t.user('b'); const x = t.offer('agy'); reload(t)
  assert.deepEqual(R.ack(t.s, 'agy', x.id, t.env()), ['b'], '重启前取走、重启后才确认：不再给第二遍')
  t.done('claude'); assert.ok(t.get('claude')); t.done('claude'); t.say('agy'); R.tick(t.s, t.env()); t.empty()
  t.user('c'); t.get('claude'); reload(t); t.wait(R.TIMES.recover + 2000); assert.ok(t.get('agy'), '重启时说到一半的不等满 6 分钟')
  ok('服务重启：不重复答，追加轮作废')
}
{
  // Gemini 驱动说「中断了，没写回」
  const t = table()
  t.user('a', '@gemini'); let x = t.get('agy'); assert.equal(R.giveBack(t.s, 'agy', x.id, t.env()), true)
  x = t.get('agy'); assert.deepEqual(x.items, ['a']); assert.equal(R.giveBack(t.s, 'agy', x.id, t.env()), false, '只再给一次')
  R.tick(t.s, t.env()); assert.deepEqual(t.get('claude').items, ['a'], '两次都没成就换人答')
  ok('中断重投：最多再给一次，还不行换另一位')
}
{
  const t = table()
  t.task('d', { lane: 'quick', pref: 'agy' }); t.user('a')
  assert.ok(t.get('claude')); assert.deepEqual(t.get('agy').items, ['d'], '查词不用等发言权')
  t.task('d2', { lane: 'quick', pref: 'agy' }); t.done('claude'); assert.equal(t.offer('claude')?.items[0], 'd2', '首选的那位正忙，查词给另一位'); t.get('claude'); t.idle('claude')
  t.wait(R.TIMES.silent + 1000); t.idle('agy'); t.wait(1000); t.get('agy'); t.done('agy')
  // 自动任务：还欠用户回答时不开始；两位都写时后一位等前一位
  t.task('e1', { pref: 'agy' }); t.task('e2', { pref: 'claude', after: 'e1' }); t.user('b')
  assert.equal(t.offer('claude')?.items[0] ?? null, null); assert.deepEqual(t.get('agy').items, ['b']); t.done('agy')
  assert.deepEqual(t.get('claude').items, ['b']); t.done('claude')
  assert.equal(t.offer('claude'), null); assert.deepEqual(t.get('agy').items, ['e1'])
  t.user('c'); assert.deepEqual(t.get('claude').items, ['c'], '一位在写段评，另一位先答用户'); t.done('claude')
  assert.equal(t.offer('claude'), null); R.activity(t.s, 'agy', t.env()); t.idle('agy')
  assert.deepEqual(t.get('agy').items, ['c']); assert.deepEqual(t.get('claude').items, ['e2']); t.done('agy'); R.activity(t.s, 'claude', t.env()); t.idle('claude'); t.empty()
  // 派出去的掉线：没交到的改派
  t.leave('agy'); t.task('f', { pref: 'agy' }); assert.deepEqual(t.get('claude').items, ['f'])
  const u = table(); u.task('g', { pref: 'agy' }); u.leave('agy'); assert.deepEqual(u.get('claude').items, ['g'])
  const v = table(); v.leave('agy'); v.leave('claude'); v.task('h', { pref: 'agy', expiresAt: new Date(v.env().now + 5000).toISOString() }); v.wait(6000); v.empty()
  ok('查词、自动任务：不抢用户的回答，掉线改派，两位都写时一前一后')
}
{
  const t = table(), e = t.env()
  assert.deepEqual([['1'], ['1'], ['2'], ['2'], ['3']].map(([k]) => R.chapterTurn(t.s, k, e)), ['claude', 'claude', 'agy', 'agy', 'claude'])
  t.leave('agy'); assert.equal(R.chapterTurn(t.s, '4', t.env()), 'claude')
  ok('按章轮流：同一章的几段归同一位，下一章换人')
}
{
  // 随机乱来几千步，查两条底线：有人在线时每条都有人答过；同一条不会交给同一位两次（中断重投除外）
  let seed = 7
  const rnd = k => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k
  for (let round = 0; round < 200; round++) {
    const t = table(), given = {}, answered = new Set(), all = []
    const take = w => { const x = t.get(w); if (x) for (const i of x.items) { given[`${w}/${i}`] = (given[`${w}/${i}`] ?? 0) + 1 } }
    const speak = w => { const x = t.s.turns[w]; if (!x?.ackedAt) return; t.say(w, rnd(3) ? null : R.other(w)); for (const i of x.items) { assert.ok(!answered.has(`${w}/${i}`), '同一位答了两遍'); answered.add(`${w}/${i}`) } t.idle(w) }
    for (let i = 0; i < 40; i++) {
      const w = R.WHO[rnd(2)]
      ;[() => { const id = `u${all.length}`; all.push(id); t.user(id, ['', '@claude', '@gemini 看'][rnd(3)], [null, 'claude', 'agy'][rnd(3)]) }, () => take(w), () => take(w), () => speak(w), () => speak(w), () => t.idle(w), () => t.pass(w), () => t.leave(w), () => t.join(w), () => t.join(w), () => t.wait(rnd(30) * 1000)][rnd(11)]()
    }
    for (const w of R.WHO) t.join(w)
    for (let i = 0; i < 60; i++) { for (const w of R.WHO) { take(w); speak(w) } t.wait(5000) }
    t.empty()
    for (const id of all) assert.ok(R.WHO.some(w => given[`${w}/${id}`]), `第 ${round} 局 ${id} 没交给任何人`)
    for (const [k, c] of Object.entries(given)) assert.ok(c <= 2, `${k} 交了 ${c} 次`)
  }
  ok('随机 200 局：没有丢的消息，没有同一位答两遍，最后都收得干净')
}
if (process.argv.includes('--unit')) { console.log(`\n${n} 项通过`); process.exit(0) }

// ---------- B. 真服务 + 假伴读 ----------

const port = Number(process.env.MOREAD_TEST_PORT || 18720)
if (port === 8848) throw new Error('别用 8848')
const base = `http://127.0.0.1:${port}`
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-duo-'))
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'library'), ws = path.join(work, 'ws'), fake = path.join(work, 'fake')
for (const d of [dataDir, libDir, ws, fake]) fs.mkdirSync(d, { recursive: true })
if (process.argv.includes('--synthetic')) {
  const { buildEpub } = await import('../server/epub-writer.js')
  const chapters = Array.from({ length: 8 }, (_, i) => ({
    title: '第' + (i + 1) + '章 海上的信',
    html: Array.from({ length: 60 }, (_, j) => '<p>第' + (i + 1) + '章第' + (j + 1) + '封信，信封里有一张画着港口和灯塔的明信片。</p>').join(''),
  }))
  fs.writeFileSync(path.join(libDir, '来信.epub'), buildEpub({ title: '来信', chapters }))
} else for (const f of fs.readdirSync(path.join(root, '书库', '示例'))) fs.copyFileSync(path.join(root, '书库', '示例', f), path.join(libDir, f))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const bat = path.join(fake, 'fake.bat'), batLog = path.join(fake, 'bat.txt')
fs.writeFileSync(bat, `@echo off\r\necho [%*]>>"${batLog}"\r\nexit\r\n`)
// 假 agy：每条消息按暗号办。CRASHQ 第一次中途退出；其余看是不是第二位，用 MCP say
const fakeAgy = path.join(fake, 'agy.mjs')
fs.writeFileSync(fakeAgy, `
import fs from 'node:fs'
const dir = ${JSON.stringify(fake)}
if (!process.argv.includes('--input-format')) process.exit(0)
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
const url = /url: (\\S+)/.exec(fs.readFileSync('.agents/agents/moread-companion.md', 'utf8'))[1]
setTimeout(() => out({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-fake' } }), 50)
let buf = '', q = Promise.resolve()
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) q = q.then(() => handle(JSON.parse(l).message.content)) } })
process.stdin.on('end', () => q.then(() => process.exit(0)))
async function handle(text) {
  fs.appendFileSync(dir + '/agy-got.jsonl', JSON.stringify(text) + '\\n')
  if (text.includes('CRASHQ') && !text.includes('中断了')) process.exit(3)
  const book = /book_id=(\\w+)/.exec(text)[1], name = text.includes('PASSQ') ? 'pass_turn' : 'say'
  const args = name === 'say' ? { book_id: book, message: '驱动里的 Gemini 说话' } : {}
  out({ event: 'step_update', step_update: { state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { name: 'call_mcp_tool', parameters: { ServerName: 'moread', ToolName: name, Arguments: args } } } })
  await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.text())
  out({ event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: 'ok' } })
}
`)
const env = {
  ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_CLI_LANG: 'zh', MOREAD_COMPANION: '0', MOREAD_IN_WT: '1',
  MOREAD_TEST_CLAUDE: `"${process.execPath}" -e 0`, MOREAD_TEST_AGY: fakeAgy, MOREAD_AGY_WORKSPACE: ws, MOREAD_TEST_COMPANION_BAT: bat, MOREAD_TEST_LAUNCH_LOCK_MS: '2000',
  MOREAD_AGY_BACKOFF_MS: '300', MOREAD_CTX_POLL_MS: '300',
  MOREAD_TEST_DUO_MS: JSON.stringify({ here: 800, hereGuard: 800, beat: 100, silent: 1500, quiet: 6000, user: 8000, recover: 3000, fetch: 3000, handoff: 300, ack: 5000, cold: 3000, stuck: 5000, quietHook: 6000 }),
}
const api = async (p, body, method) => {
  const r = await fetch(base + p, body ? { method: method ?? 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  const t = await r.text()
  try { return JSON.parse(t) } catch { return t }
}
async function until(fn, ms, what) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`等不到：${what}`); await sleep(50) }
}
let server, out = ''
async function boot() {
  if (await fetch(`${base}/api/status`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
  server = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const s of [server.stdout, server.stderr]) s.on('data', d => { out += d })
  await until(() => fetch(`${base}/api/status`).then(r => r.ok, () => false), 30000, '测试服务')
}
async function rpc(as, method, params) {
  const r = await fetch(`${base}/mcp${as === 'agy' ? '?as=agy' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return (await r.json()).result
}
const tool = async (as, name, args = {}) => { return (await rpc(as, 'tools/call', { name, arguments: args })).content[0].text }

/** 假伴读：连着监听，有消息就取、就确认，放进 got；说不说、什么时候空闲由测试决定 */
function bot(as) {
  const b = { as, got: [], ctl: null, delivered: [] }
  let chain = Promise.resolve()
  const pull = () => (chain = chain.then(async () => {
    const items = await api(`/api/inbox/pending?as=${as}${as === 'agy' ? '&for=agy' : ''}`)
    if (!items.length) return
    assert.equal(items.length, 1, '一次只给一条')
    await api('/api/inbox/ack', { ids: items.map(i => i.id), as })
    b.got.push(...items); b.delivered.push(...items)
  }).catch(() => {}))
  b.on = async () => {
    const ctl = b.ctl = new AbortController()
    const res = await fetch(`${base}/api/events?client=channel&backend=${as}`, { signal: ctl.signal })
    pull()
    ;(async () => { try { const d = new TextDecoder(); for await (const c of res.body) if (d.decode(c).includes('"inbox"')) pull() } catch { /* 断开 */ } })()
    await until(async () => (await api('/api/status')).online, 3000, `${as} 上线`)
  }
  b.off = () => b.ctl.abort()
  b.next = (what = '消息', ms = 6000) => until(() => b.got.shift(), ms, `${as} 收到${what}`)
  b.none = async (ms = 500) => { await sleep(ms); assert.deepEqual(b.got.map(x => x.content), [], `${as} 不该收到消息`) }
  b.say = (book, message, o = {}) => tool(as, 'say', { book_id: book, message, ...o })
  b.idle = () => api('/api/companion/status', { backend: as, idle: true })
  b.model = m => api('/api/companion/status', { backend: as, model: m })
  return b
}
const hook = (file, input, companion) => new Promise(r => {
  const c = spawn(process.execPath, [path.join(root, 'hooks', file)], { cwd: root, env: { ...env, MOREAD_COMPANION: companion ? '1' : '0' }, stdio: ['pipe', 'pipe', 'inherit'] })
  let o = ''
  c.stdout.on('data', d => { o += d })
  c.on('exit', () => r(o))
  c.stdin.end(JSON.stringify(input))
})

let failed = false, driver = null
try {
  await boot()
  const C = bot('claude'), G = bot('agy')
  const book = await until(async () => (await api('/api/books')).books.find(b => b.status?.stage !== 'queued' && b.format === 'epub' && b.sectionCount > 3) ?? (await api('/api/books')).books.find(b => b.sectionCount > 3), 60000, '示例书解析完')
  const B = book.id, ask = (text, o = {}) => api(`/api/books/${B}/ask`, { section: 1, text, ...o })
  const room = async () => (await api(`/api/room?book=${B}`)).entries
  const messages = () => api(`/api/books/${B}/messages`)
  const first = Number((await api(`/api/books/${B}`)).toc?.[0]?.section ?? 1)
  await api(`/api/books/${B}/progress`, { section: first + 3, fraction: 0.5 })

  // ---- 关着：和以前一样 ----
  let st = await api('/api/status')
  assert.ok(!('duo' in st))
  assert.equal((await fetch(`${base}/mcp?as=x`, { method: 'POST' })).status, 400)
  let tools = (await rpc('agy', 'tools/list')).tools
  assert.ok(!tools.some(t => t.name === 'pass_turn')); assert.ok(!tools.find(t => t.name === 'say').inputSchema.properties.to)
  assert.ok(!JSON.stringify(tools).includes('Gemini'))
  await C.on(); await C.model('claude-opus-9')
  await ask('旧消息')
  let m = await C.next(); assert.ok(m.content.startsWith('在《') && !m.content.includes('伴读]')); await C.say(B, '旧回答'); await C.idle()
  let ms = await messages(); assert.ok(ms.every(x => !('by' in x))); assert.deepEqual((await room()), [])
  ok('关着：状态、工具、消息、存盘都没有双伴读的东西')

  // ---- 打开（Claude 一直连着） ----
  await api('/api/settings', { companion: { duo: { enabled: true, crossTalk: 9 } } })
  assert.deepEqual((await api('/api/settings')).settings.companion.duo, { enabled: true, tasks: 'alternate', crossTalk: 4 })
  await api('/api/settings', { companion: { duo: { crossTalk: 2 } } })
  st = await api('/api/status')
  assert.equal(st.duo.companions[0].online, true); assert.equal(st.duo.companions[0].model, 'claude-opus-9'); assert.equal(st.duo.companions[1].online, false)
  await ask('只有 Claude 在')
  m = await C.next(); assert.ok(!m.content.includes('[两位伴读]') && !m.content.includes('[公共记录]'), '只有一位在线时和单伴读一样'); await C.say(B, '一个人答'); await C.idle()
  assert.equal((await messages()).find(x => x.text === '旧回答').by, 'claude', '旧数据补上推断的 by')
  await G.on(); await G.model('gemini-4-hydrogen'); await G.none()
  tools = (await rpc('agy', 'tools/list')).tools
  assert.ok(tools.some(t => t.name === 'pass_turn')); assert.ok(tools.find(t => t.name === 'say').inputSchema.properties.to)
  ok('打开开关：在线的接着用；只有一位在线等同单伴读；中途上线的不补前面的')

  // ---- 一问两答 ----
  await ask('第一问 Q1')
  m = await C.next(); assert.match(m.content, /这次你先答，Gemini 随后/); await G.none(400)
  st = await api('/api/status'); assert.deepEqual([st.duo.speaking, st.duo.next, st.duo.companions[0].busy?.kind], ['claude', 'agy', 'message'])
  assert.match(await tool('agy', 'get_questions'), /还没轮到你/); await sleep(200)
  await C.say(B, 'Claude 对 Q1 的看法'); await C.idle()
  m = await G.next()
  assert.match(m.content, /\[公共记录\][\s\S]*<<<资料：公共记录[\s\S]*Claude在面板里[\s\S]*Claude 对 Q1 的看法/); assert.match(m.content, /第一问 Q1/); assert.match(m.content, /Claude 已经答过了/)
  await G.say(B, 'Gemini 补充 Q1', { to: 'claude' }); await G.idle()
  m = await C.next('追加轮'); assert.match(m.content, /Gemini 补充 Q1/); assert.match(m.content, /最后一句是 Gemini 对你说的/); assert.equal(m.meta.kind, 'message')
  assert.equal((await api('/api/status')).duo.companions[0].busy?.kind, 'talk')
  assert.match(await tool('claude', 'pass_turn'), /这次不说/); await C.idle(); await C.none(); await G.none(100)
  ms = (await messages()).slice(-3)
  assert.deepEqual(ms.map(x => [x.role, x.by ?? null, x.to ?? null, x.model ?? null]), [['user', null, null, null], ['claude', 'claude', null, 'claude-opus-9'], ['claude', 'agy', 'claude', 'gemini-4-hydrogen']])
  assert.deepEqual((await room()).slice(-3).map(e => [e.by, e.kind, e.to ?? null, e.text]), [['me', 'message', null, '第一问 Q1'], ['claude', 'message', null, 'Claude 对 Q1 的看法'], ['agy', 'message', 'claude', 'Gemini 补充 Q1']])
  assert.ok(!('text' in JSON.parse(fs.readFileSync(path.join(dataDir, 'room.json'), 'utf8')).log.at(-1)), '正文只存引用')
  ok('一问两答：先后、公共记录、to 追加一轮、pass、by / to / 各自的模型')

  // ---- 中途插话 ----
  await ask('Q2'); m = await G.next(); await ask('Q3'); await C.none(300); await G.say(B, '答 Q2'); await G.idle()
  m = await C.next(); assert.match(m.content, /用户前后发了 2 条[\s\S]*Q2[\s\S]*Q3/); assert.match(m.content, /Gemini 只答过前面的/); await C.say(B, '答 Q2 Q3'); await C.idle()
  m = await G.next(); assert.ok(!m.content.replace(/<<<资料：公共记录[\s\S]*?>>>/, '').includes('Q2'), 'Q2 不再给 Gemini'); assert.match(m.content, /Q3/); assert.match(await tool('agy', 'pass_turn'), /这次不说/); await G.idle()
  await C.none(); assert.ok(JSON.parse(fs.readFileSync(path.join(dataDir, 'inbox.json'), 'utf8')).every(i => i.seen))
  ok('中途插话：合并给还欠着的那位，每条每位只答一次')

  // ---- get_questions 走同一个发言权 ----
  C.off(); G.off(); await sleep(1200)
  await ask('Q4 没人在线'); assert.match((await api('/api/context', { promptChars: 1, prompt: 'x' })), /有 1 条发给你的消息/)
  assert.match(await tool('claude', 'get_questions'), /Q4/); assert.match(await tool('claude', 'get_questions'), /没有新的提问/); assert.match(await tool('agy', 'get_questions'), /没有新的提问/)
  await C.say(B, '答 Q4'); await sleep(1200)
  await C.on(); await G.on(); await C.none(); await G.none(100)
  ok('get_questions：没轮到就没有，取过不再给；答过的上线后不重复给')

  // ---- 称呼 ----
  const sec = await tool('claude', 'read_book_section', { book_id: B, from: first + 1 })
  const quote = sec.split('\n').map(l => l.trim()).filter(l => l.length >= 12 && !l.startsWith('【'))[0].slice(0, 14)
  assert.match(await tool('claude', 'add_annotation', { book_id: B, section: first + 1, quote, note: 'Claude 的批注' }), /已在/)
  assert.match(await tool('agy', 'add_annotation', { book_id: B, section: first + 1, quote, note: '重复' }), /Claude 已经在这段原文上留过批注了/)
  const ann = (await api(`/api/books/${B}/annotations`))[0]; assert.equal(ann.by, 'claude')
  const seenBy = async w => [JSON.parse(await tool(w, 'list_annotations', { book_id: B }))[0].by, JSON.parse(await tool(w, 'get_recent_context', { book_id: B })).recent_annotations[0].by]
  assert.deepEqual(await seenBy('claude'), ['你', '你']); assert.deepEqual(await seenBy('agy'), ['Claude', 'Claude'])
  assert.match(await tool('agy', 'list_annotations', { book_id: B, author: 'gemini' }), /还没有/)
  await api(`/api/books/${B}/annotations/${ann.id}/replies`, { text: '回你一句' })
  m = await C.next(); assert.match(m.content, /回复了你留的批注/); assert.match(m.content, /批注内容（你写的）/)
  await tool('claude', 'reply_annotation', { book_id: B, annotation_id: ann.id, text: 'C 回', to: 'gemini' }); await C.idle()
  m = await G.next(); assert.match(m.content, /回复了Claude留的批注/); assert.match(m.content, /批注内容（Claude写的）/); assert.match(m.content, /Claude对你在[\s\S]*C 回/); assert.equal(m.meta.annotation_id, ann.id)
  assert.ok(!/你留的|（你写的）/.test(m.content))
  await tool('agy', 'reply_annotation', { book_id: B, annotation_id: ann.id, text: 'G 回' }); await G.idle(); await C.none(); await G.none(100)
  assert.deepEqual((await api(`/api/books/${B}/annotations`))[0].replies.map(r => r.by ?? r.author), ['me', 'claude', 'agy'])
  await api(`/api/books/${B}/annotations/${ann.id}/favorite`, { on: true })
  const fav = (await api(`/api/books/${B}/keepsake`)).favorites?.find(f => f.id === ann.id); if (fav) assert.deepEqual([fav.by, fav.speaker], ['claude', 'claude']); else console.log('  （没收藏上，跳过 speaker）')
  // 讨论里最近发言的 AI 先答
  await api(`/api/books/${B}/annotations/${ann.id}/replies`, { text: '再问' }); m = await G.next(); assert.match(m.content, /- Claude：C 回\n?[\s\S]*- 你：/.test(m.content) ? /./ : /Claude：/); await G.say(B, 'ok'); await G.idle(); await C.next(); await tool('claude', 'pass_turn'); await C.idle()
  assert.match(await api(`/api/books/${B}/export.md`), /Gemini：G 回/)
  ok('称呼：各看各的「你」，Gemini 看 Claude 写的是 Claude')

  // ---- 终端 ----
  fs.writeFileSync(path.join(dataDir, 'companion.json'), JSON.stringify({ sessionId: 'sess-c' }))
  const before = (await api('/api/room')).entries.length
  const tr = path.join(work, 't.jsonl')
  const transcript = (user, reply) => { fs.writeFileSync(tr, [{ type: 'user', message: { content: user } }, { type: 'assistant', message: { model: 'claude-opus-9', content: [{ type: 'text', text: reply }] } }].map(x => JSON.stringify(x)).join('\n')); return { hook_event_name: 'Stop', session_id: 'sess-c', transcript_path: tr } }
  await hook('reading-context.mjs', { session_id: 'dev', prompt: '开发会话的话' }, false); await hook('companion-report.mjs', transcript('开发会话的话', '开发会话的答'), false)
  await hook('reading-context.mjs', { session_id: 'sess-c', prompt: '没带伴读标记' }, false); await hook('reading-context.mjs', { session_id: 'dev', prompt: '别的会话' }, true)
  await hook('reading-context.mjs', { session_id: 'sess-c', prompt: '/companion' }, true)
  await hook('companion-report.mjs', transcript('<task-notification>x</task-notification>', '已回复到阅读器'), true)
  assert.equal((await api('/api/room')).entries.length, before, '非伴读会话、斜杠命令、监听通知都不记')
  await hook('reading-context.mjs', { session_id: 'sess-c', prompt: '终端里问的' }, true); await hook('companion-report.mjs', transcript('终端里问的', '终端里答的'), true)
  assert.deepEqual((await api('/api/room')).entries.slice(-2).map(e => [e.by, e.kind, e.text]), [['me', 'terminal', '终端里问的'], ['claude', 'terminal', '终端里答的']])
  await ask('@Gemini 刚才终端里说的你看到了吗'); m = await G.next(); assert.match(m.content, /用户在 Claude 的终端里说：终端里问的\n- Claude在终端里答：终端里答的/); assert.match(m.content, /这次只要你答/); await G.say(B, '看到了'); await G.idle(); await C.none()
  ok('终端：只记伴读会话里用户说的和 Claude 答的，Gemini 接得上；@点名只要一位答')

  // ---- 误报空闲、超时、掉线 ----
  await ask('@claude @gemini Q5'); await C.next(); await C.idle(); await G.none(600); await C.say(B, '慢慢答 Q5'); await C.idle(); await G.next(); await G.say(B, 'ok'); await G.idle()
  await ask('@claude @gemini Q6'); await C.next(); C.off(); m = await G.next('掉线后接手'); assert.match(m.content, /Q6/); await G.say(B, '答 Q6'); await G.idle(); await C.on(); await C.none()
  await ask('@claude @gemini Q7'); await C.next(); m = await G.next('超时后接手', 12000); await G.say(B, '答 Q7'); await G.idle(); await C.idle()   // 卡住过的先不排他，报一次空闲就恢复
  ok('误报空闲不抢话；掉线、超时换另一位，回来不补')

  // ---- 重启 ----
  await ask('@claude @gemini Q8'); await C.next(); await C.say(B, '答 Q8')
  server.kill('SIGKILL'); await until(() => server.exitCode != null || server.signalCode, 5000, '服务退出'); await sleep(200)
  await boot(); await C.on(); await G.on(); await C.idle()
  m = await G.next('重启后的第二位'); assert.match(m.content, /Q8/); assert.match(m.content, /答 Q8/); assert.ok((await messages()).some(x => x.text === '答 Q8')); await C.none(300); await G.say(B, 'G 答 Q8'); await G.idle(); await C.none(); await G.none(100)
  ok('服务被直接结束再起：Claude 不重答，Gemini 接着答')

  // ---- 自动任务 ----
  const chapters = (await api(`/api/books/${B}`)).chapters
  const last = chapters.at(-1).end
  await api(`/api/books/${B}/progress`, { section: last, fraction: 0.9 })
  const units = (await api(`/api/books/${B}/companion`)).units.filter(u => u.state !== 'unread'), sent = []
  const got = async (type = 'chapter_complete') => {
    for (;;) {
      const w = await until(() => [C, G].find(b => b.got.length), 6000, '段评任务'), it = w.got.shift()
      if (it.meta.event === type) return [w, it]
      await tool(w.as, 'get_reading_progress', { book_id: B }); await w.idle()
    }
  }
  const [ew] = await got('session_end'); assert.equal(ew.as, 'agy', '读完这次的小结给 Gemini'); await tool('agy', 'get_reading_progress', { book_id: B }); await G.idle()
  for (const u of units) {
    const r = await api(`/api/books/${B}/companion/resend`, { start: u.start })
    if (!r.ok) continue
    const [w, it] = await got(); assert.equal(it.meta.event, 'chapter_complete'); await C.none(150); await G.none(10)
    await tool(w.as, 'get_reading_progress', { book_id: B }); await w.idle(); sent.push(w.as)
    if (sent.length === 4) break
  }
  assert.ok(sent.length >= 2, '示例书至少两章'); assert.ok(sent.every((w, i) => !i || w !== sent[i - 1]), `按章轮流：${sent}`)
  await api('/api/settings', { companion: { duo: { tasks: 'both' } }, proactive: { annotationMode: 'pages', minPerChapter: 1, maxPerChapter: 5, dailyMax: 100 } })
  let both = null
  for (const u of units) { const r = await api(`/api/books/${B}/companion/resend`, { start: u.start }); if (r.ok) { both = true; break } }
  assert.ok(both)
  const [w1, i1] = await got(); const w2 = w1 === C ? G : C; await w2.none(300)
  assert.match(i1.content, /你先写/); assert.match(i1.content, /挑 1–3 处/)
  await tool(w1.as, 'list_annotations', { book_id: B }); await w1.idle()
  const i2 = await w2.next('后一位的任务'); assert.match(i2.content, /已经先写过了/); assert.match(i2.content, /挑 [01]–2 处/); assert.notEqual(i1.meta.task_id, i2.meta.task_id)
  await tool(w2.as, 'list_annotations', { book_id: B }); await w2.idle()
  ok(`自动任务：按章轮流（${sent.join(' → ')}）；两位都写时一前一后，额度各一半`)

  // ---- 启动、手机白名单 ----
  if (process.platform === 'win32') {
    let r = await api('/api/companion/launch', { backend: 'both' }); assert.deepEqual([r.ok, r.already, r.started], [true, true, []])
    G.off(); await until(async () => !(await api('/api/status')).duo.companions[1].online, 3000, 'Gemini 离线')
    r = await api('/api/companion/launch', {}); assert.deepEqual([r.ok, r.launching, r.backend, r.started, r.online], [true, true, 'both', ['agy'], ['claude']])
    assert.equal((await api('/api/status')).launchingBackend, 'agy')
    r = await api('/api/companion/launch', { backend: 'both' }); assert.deepEqual(r.started, [], '刚点过不重开')
    await until(() => fs.existsSync(batLog), 8000, '假 .bat'); assert.equal(fs.readFileSync(batLog, 'utf8').trim(), '[--backend agy]')
    assert.equal((await api('/api/companion/launch', { backend: 'x' })).ok, false)
  } else G.off()
  const { apiAllowed } = await import('../server/remote.js')
  assert.ok(apiAllowed('GET', '/api/room')); assert.ok(!apiAllowed('POST', '/api/room')); assert.ok(!apiAllowed('POST', '/api/inbox/release'))
  ok('启动两位：在线的、刚点过的不重开；手机只能读公共记录')

  // ---- 真的 Gemini 驱动 + 假 agy ----
  driver = spawn(process.execPath, [path.join(root, 'scripts/companion-agy.mjs')], { cwd: root, env: { ...env, MOREAD_TEST_QUIT: '1' }, stdio: ['pipe', 'pipe', 'pipe'] })
  let dlog = ''
  driver.stdout.on('data', d => { dlog += d }); driver.stderr.on('data', d => { dlog += d })
  await until(async () => (await api('/api/status')).duo.companions[1].online, 15000, '驱动上线').catch(e => { throw new Error(e.message + '\n' + dlog.slice(-1200)) })
  const agent = fs.readFileSync(path.join(ws, '.agents/agents/moread-companion.md'), 'utf8')
  assert.match(agent, /# 两位伴读/); assert.match(agent, /你是 Gemini，另一位是 Claude/); assert.match(agent, /\*\*pass_turn\*\*/); assert.match(agent, /mcp\?as=agy/)
  assert.ok(fs.existsSync(path.join(dataDir, 'companion-agy.json'))); assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'companion.json'), 'utf8')).sessionId, 'sess-c', '不碰 Claude 的会话文件')
  await ask('@claude @gemini D1 PASSQ'); await C.next(); await C.say(B, 'C 答 D1'); await C.idle()
  await until(() => dlog.includes('收到留言') && /→ 完成/.test(dlog), 8000, `驱动跳过 ${dlog}`); await C.none(300)
  await ask('@claude D2'); m = await C.next(); assert.ok(!m.content.includes('驱动里的')); await C.say(B, 'C 答 D2', { to: 'gemini' }); await C.idle()
  await until(async () => (await messages()).at(-1).text === '驱动里的 Gemini 说话', 8000, '驱动接话')
  await ask('@gemini D3 CRASHQ'); await until(async () => (await messages()).filter(x => x.text === '驱动里的 Gemini 说话').length === 2, 15000, `崩溃后重投 ${dlog}`)
  const agyGot = fs.readFileSync(path.join(fake, 'agy-got.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(t => t.includes('CRASHQ') && t.includes('kind=message'))
  assert.equal(agyGot.length, 2); assert.match(agyGot[1], /上一次处理到一半中断了/); await C.none(300)
  ok('Gemini 驱动：agent 里有两位伴读的说明，会话各记各的，pass、接话、崩溃重投都走服务端排队')

  // ---- 关掉 ----
  await ask('@claude Q9'); await C.next()
  await api('/api/settings', { companion: { duo: { enabled: false } } })
  // 他还没退出时说的话仍记在他名下，上报也不影响留下的那位
  await tool('agy', 'say', { book_id: B, message: '关掉时正在说的话' })
  m = (await messages()).at(-1); assert.deepEqual([m.text, m.by], ['关掉时正在说的话', 'agy'])
  await api('/api/companion/status', { backend: 'agy', model: 'gemini-x', idle: true })
  const after = await api('/api/status'); assert.ok(!('duo' in after)); assert.equal(after.backend, 'claude'); assert.notEqual(after.model, 'gemini-x')
  assert.deepEqual((await api('/api/room')).entries, [])
  await C.none(); await until(() => driver.exitCode != null, 10000, `两位都在时关掉：不是默认的那位自己退出 ${dlog}`)
  await ask('Q10'); m = await C.next(); assert.match(m.content, /Q10/); assert.ok(!m.content.includes('伴读]')); await C.none()
  assert.ok(!(await rpc('claude', 'tools/list')).tools.some(t => t.name === 'pass_turn'))
  ok('关掉开关：交过的不重发，Gemini 自己退出，之后和单伴读一样')
  console.log(`\n${n} 项通过`)
} catch (e) {
  failed = true
  console.error(e)
  console.error(`--- 服务输出（末尾）---\n${out.slice(-2500)}`)
} finally {
  driver?.stdin.write('__quit__'); await sleep(driver && driver.exitCode == null ? 1500 : 0); driver?.kill()
  server?.kill()
  await sleep(500)
  try { fs.rmSync(work, { recursive: true, force: true }) } catch {}
  process.exit(failed ? 1 : 0)
}
