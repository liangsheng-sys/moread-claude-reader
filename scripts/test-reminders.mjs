// 读书提醒的自检（server/reminders.js）：用假时钟、假的阅读情况、假的发送，不弹通知、不碰数据目录。
//   node scripts/test-reminders.mjs
// 覆盖：随机时刻落在时段内、错过补发 / 过了不补、关掉不弹、今天读过不弹、忽略 3 / 7 / 约 14 天的频率变化与停发、
// 读书后恢复、文案不连着重复、久未读时请 Claude（成功 / 失败退回固定文案）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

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
  r.quarantined = 0
  r.online = false
  r.engine = R.createEngine({
    now: () => r.t, settings: () => r.s,
    load: () => { if (r.state instanceof Error) throw r.state; return r.state == null ? null : structuredClone(r.state) },
    save: st => { r.state = structuredClone(st) }, quarantine: () => { r.quarantined++ },
    context: () => r.ctx, companionOnline: () => r.online,
    deliver: async m => { if (r.deliverHook) await r.deliverHook(m); r.sent.push({ ...m, day: R.dayOf(r.t), t: r.t }) },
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

// ================= 1.1 审查的 12 条问题，每条一个复现用例 =================
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ps = script => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from("$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\n" + script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true }).trim()
/** PowerShell 自己的语法解析：返回错误条数 */
const parseErrors = script => {
  const b64 = Buffer.from(script, 'utf8').toString('base64')
  return Number(ps(`$s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))\n$e = $null; $t = $null\n[void][System.Management.Automation.Language.Parser]::ParseInput($s, [ref]$t, [ref]$e)\n$e.Count`))
}
const NASTY = `书’名 "引号" \`反引号\` $env:PATH & <标签> 中文 空格 'single' ‘弯’ “双弯” ; Remove-Item x`

await test('#1 翻书几秒不算读过：跨书累计满 60 秒才算（统计页同一标准）', () => {
  const day = '2026-03-02'
  assert.equal(R.readingSummary([{ readingLog: { [day]: 8 } }], day).readToday, false, '离开页面补报的 8 秒')
  assert.equal(R.readingSummary([{ readingLog: { [day]: 59 } }], day).readToday, false)
  assert.equal(R.readingSummary([{ readingLog: { [day]: 30 } }, { readingLog: { [day]: 40 } }], day).readToday, true, '两本书合计 70 秒')
  // 几秒的「阅读日」也不算最近一次阅读、不续连读
  const s = R.readingSummary([{ readingLog: { '2026-02-27': 600, '2026-03-01': 5 } }], day)
  assert.equal(s.lastDay, '2026-02-27')
  assert.equal(s.streak, 0)
  // 引擎里：几秒不取消当天提醒、不清零忽略次数
  return (async () => {
    const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
    r.state = { log: [{ at: at('2026-03-01', '20:00'), day: '2026-03-01', group: 'reading', id: 'reading:0' }], recent: [] }
    r.ctx = { ...r.ctx, ...R.readingSummary([{ readingLog: { [day]: 8 } }], day) }
    await r.run(at(day, '23:59'), 30)
    assert.equal(r.sent.length, 1)
    assert.equal(r.engine.status().ignored, 2)
  })()
})

await test('#2 阅读器页面只开一条 /api/events 连接', () => {
  const src = f => fs.readFileSync(path.join(root, 'web', f), 'utf8')
  for (const f of ['reader.js', 'lang.js', 'launch.js']) assert.ok(!/new EventSource\(/.test(src(f)), `${f} 还自己开了 EventSource`)
  assert.equal((src('events.js').match(/new EventSource\(/g) ?? []).length, 1)
  assert.ok(/onServerEvent/.test(src('reader.js')) && /onServerEvent/.test(src('lang.js')) && /onServerEvent/.test(src('launch.js')))
  assert.ok(!/new EventSource\(/.test(src('index.html')), '书库页（也加载 launch.js）共用一条')
})

await test('#3 伴读在线时不另调 Claude，用普通提醒', async () => {
  let called = 0
  const r = rig({ settings: { claudeAway: true }, ctx: { daysSinceRead: 5 }, generate: async () => { called++; return 'x' } })
  r.online = true
  await r.run(at('2026-03-02', '23:59'))
  assert.equal(called, 0)
  assert.equal(r.sent.length, 1)
  assert.equal(r.sent[0].group, 'away')
})

await test('#4 当天错过后改提醒时间：按新时刻再提醒；已发过的不重发', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '15:00' } })
  r.t = at('2026-03-02', '20:00')
  assert.equal((await r.engine.tick()).action, 'missed')
  r.s = { ...r.s, at: '21:00' }
  r.engine.replan()
  assert.equal((await r.engine.tick()).action, 'wait')
  r.t = at('2026-03-02', '21:00')
  assert.equal((await r.engine.tick()).action, 'sent')
  r.s = { ...r.s, at: '22:00' }
  r.engine.replan()
  r.t = at('2026-03-02', '22:00')
  assert.equal((await r.engine.tick()).action, 'done')
  assert.equal(r.sent.length, 1)
  // 随机模式改时段同理
  const q = rig({ settings: { from: '09:00', to: '12:00' } })
  q.t = at('2026-03-02', '15:00')
  assert.equal((await q.engine.tick()).action, 'missed')
  q.s = { ...q.s, to: '23:00' }
  await q.run(at('2026-03-02', '23:00'), 10)
  assert.equal(q.sent.length, 1)
})

await test('#5 通知脚本：书名里的 ’ " ` $ & < 中文 空格 不会截断或注入（PowerShell 语法解析 + 解码回原样）', async () => {
  const N = await import('../server/notify.js')
  const payload = { title: `《${NASTY}》`, body: NASTY, url: `http://127.0.0.1:18861/reader.html?id=a'b"c&d`, appName: `CC伴读 ’$x`, icon: `C:\\Temp\\a’b $c\\icon.png` }
  assert.equal(parseErrors(N.toastScript(payload)), 0)
  const got = JSON.parse(ps(N.toastScript(payload, { dry: true })))
  assert.equal(got.appName, payload.appName)
  assert.equal(got.icon, payload.icon)
  assert.ok(got.xml.includes(NASTY.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')))
})

await test('#5 快捷方式脚本：路径里的 ’ ` $ & 中文 空格 不会截断或注入；真建一次', async () => {
  const S = await import('./shortcuts.mjs')
  const dir = path.join(tmp, `开机 ’a‘ \`b $c & d 'e'`)
  const list = [{ lnk: path.join(dir, 'x’y $z.lnk'), target: 'C:\\Windows\\System32\\wscript.exe', args: `"${dir}\\autostart.vbs" /open`, workdir: dir, desc: NASTY, icon: '' }]
  assert.equal(parseErrors(S.shortcutScript(list)), 0)
  const got = JSON.parse(ps(S.shortcutScript(list, { dry: true })))
  assert.deepEqual(got[0], list[0])
  process.env.MOREAD_SHORTCUT_DIR = dir
  try {
    assert.equal((await S.setStartup({ enabled: true, lang: 'zh-CN' })).enabled, true)
    const lnk = path.join(dir, 'startup', 'CC伴读.lnk')
    assert.ok(fs.existsSync(lnk))
    assert.equal((await S.setStartup({ enabled: false })).enabled, false)
    assert.ok(!fs.existsSync(lnk))
  } finally { delete process.env.MOREAD_SHORTCUT_DIR }
})

await test('#6 手动「标记读完」也问下一本；读不到一分钟时书库小结照样出现', async () => {
  const src = fs.readFileSync(path.join(root, 'web', 'reader.js'), 'utf8')
  const click = src.slice(src.indexOf("$('#finished').onclick"), src.indexOf('function celebrateFinished'))
  assert.ok(/celebrateFinished\(\)/.test(click), '手动标记读完要调 celebrateFinished')
  const auto = src.slice(src.indexOf('if (r.finished) {'), src.indexOf('if (r.finished) {') + 300)
  assert.ok(/celebrateFinished\(\)/.test(auto))
  // 书库小结：今天读完、这一段只读了 20 秒（或根本没读秒）
  const lib = path.join(tmp, 'lib')
  fs.mkdirSync(lib, { recursive: true })
  fs.writeFileSync(path.join(lib, '测试书.txt'), '第一章\n' + '这是正文。'.repeat(200))
  const L = await import('../server/library.js')
  const K = await import('../server/keepsake.js')
  L.initLibrary(lib); L.scan()
  const b = L.listBooks()[0]
  assert.ok(b, '书库里应有测试书')
  const st = store.getState(b.id)
  st.finished = { at: new Date().toISOString(), by: 'me' }
  st.lastRun = { start: Date.now() - 30000, lastBeat: Date.now() - 10000, active: 20, from: 1, to: 1 }
  store.save(b.id, 'state', st)
  const s1 = K.latestSessionSummary()
  assert.ok(s1 && s1.finishedNow && s1.isToday, JSON.stringify(s1))
  assert.equal(s1.minutes, 0)
  delete st.lastRun
  store.save(b.id, 'state', st)
  const s2 = K.latestSessionSummary()
  assert.ok(s2 && s2.finishedNow, '没有阅读段也要出小结')
  // 不是今天读完、又没读够一分钟：不出
  st.finished = { at: '2020-01-01T00:00:00Z', by: 'me' }
  store.save(b.id, 'state', st)
  assert.equal(K.latestSessionSummary(), null)
})

await test('#7 停发后读了书、服务没轮询到就退出：重启后从阅读记录恢复', async () => {
  const r = rig({ seed: 11 })
  const start = '2026-03-02'
  await r.run(at(addDays(start, 40), '23:59'), 60)
  assert.equal(r.engine.status().paused, true)
  const n = r.sent.length
  // 第 42 天白天读了 10 分钟，但这一天服务没开；第 43 天重启的服务只能看到阅读记录
  const states = [{ readingLog: { [addDays(start, 41)]: 600 }, lastActiveAt: new Date(at(addDays(start, 41), '10:30')).toISOString() }]
  r.t = at(addDays(start, 42), '00:00')
  r.ctx = { ...r.ctx, ...R.readingSummary(states, addDays(start, 42)), daysSinceRead: 1 }
  assert.equal(r.ctx.lastReadAt, at(addDays(start, 41), '10:30'))
  await r.run(at(addDays(start, 42), '23:59'), 60)
  assert.equal(r.sent.length, n + 1, '恢复后当天照常提醒')
  assert.equal(r.engine.status().paused, false)
})

await test('#8 等 Claude 期间关了提醒 / 开始读书 / 过了截止 / 跨日：都不再发', async () => {
  const slow = (r, during) => async () => { during(r); return '好久不见' }
  const cases = [
    ['关了提醒', r => { r.s = { ...r.s, enabled: false } }, 'off'],
    ['开始读书', r => { r.ctx = { ...r.ctx, readToday: true } }, 'read'],
    ['过了截止', r => { r.t = at('2026-03-02', '23:30') }, 'missed'],
    ['跨日', r => { r.t = at('2026-03-03', '00:10') }, 'expired'],
  ]
  for (const [name, during, want] of cases) {
    const r = rig({ settings: { claudeAway: true, mode: 'fixed', at: '20:00' }, ctx: { daysSinceRead: 5 } })
    r.engine = R.createEngine({
      now: () => r.t, settings: () => r.s, load: () => structuredClone(r.state), save: st => { r.state = structuredClone(st) },
      context: () => r.ctx, deliver: async m => { r.sent.push(m) }, generate: slow(r, during), onError: () => {}, rand: seeded(1),
    })
    r.t = at('2026-03-02', '20:00')
    const res = await r.engine.tick()
    assert.equal(r.sent.length, 0, name)
    assert.equal(res.action, want, name)
  }
  // 关掉后又打开、同一天还在截止前：可以再来（「占位」已释放）
  const r = rig({ settings: { claudeAway: true, mode: 'fixed', at: '20:00' }, ctx: { daysSinceRead: 5 } })
  let first = true
  r.engine = R.createEngine({
    now: () => r.t, settings: () => r.s, load: () => structuredClone(r.state), save: st => { r.state = structuredClone(st) },
    context: () => r.ctx, deliver: async m => { r.sent.push(m) }, generate: async () => { if (first) { first = false; r.s = { ...r.s, enabled: false } } return 'x' }, onError: () => {}, rand: seeded(1),
  })
  r.t = at('2026-03-02', '20:00'); await r.engine.tick()
  r.s = { ...r.s, enabled: true }; r.t = at('2026-03-02', '20:30'); await r.engine.tick()
  assert.equal(r.sent.length, 1)
})

await test('#9 固定 23:59 的提醒能发出去（轮询落在整分之后几十秒）', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '23:59' } })
  r.t += 37000   // 服务每分钟轮询一次，落点一般不在整分上
  await r.run(at('2026-03-02', '23:59') + 59000, 1)
  assert.equal(r.sent.length, 1)
  const q = rig({ settings: { from: '22:00', to: '23:59' } })
  q.t += 37000
  await q.run(at('2026-03-02', '23:59') + 59000, 1)
  assert.equal(q.sent.length, 1)
})

await test('#10 试发和正式提醒同时进行：正式记录不被覆盖，不重复提醒', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
  let release
  const gate = new Promise(res => { release = res })
  let n = 0
  r.deliverHook = async () => { if (n++ === 0) await gate }   // 第一条（正式提醒）弹得慢
  r.t = at('2026-03-02', '20:00')
  const ticking = r.engine.tick()
  await new Promise(res => setTimeout(res, 10))
  const testing = r.engine.test()                              // 正式那条还没弹完，用户点了「试一条」
  await testing
  release()
  await ticking
  assert.equal(r.state.log.length, 1)
  assert.equal(r.state.recent.length, 2)
  // 反过来：试发弹得慢，正式提醒先记下，试发回来不能把记录冲掉
  const q = rig({ settings: { mode: 'fixed', at: '20:00' } })
  let rel2
  const gate2 = new Promise(res => { rel2 = res })
  let m = 0
  q.deliverHook = async () => { if (m++ === 0) await gate2 }
  q.t = at('2026-03-02', '20:00')
  const t2 = q.engine.test()
  await new Promise(res => setTimeout(res, 10))
  await q.engine.tick()
  rel2(); await t2
  assert.equal(q.state.log.length, 1)
  q.t = at('2026-03-02', '20:30')
  await q.engine.tick()
  assert.equal(q.sent.length, 2, '一条试发 + 一条正式，不重复')
})

await test('#11 状态文件损坏：先隔离重建，不带坏数据投递、不重复弹', async () => {
  for (const bad of [{ log: null }, { log: [null] }, { recent: 'x' }, [], 'oops', new SyntaxError('Unexpected token')]) {
    const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
    r.state = bad
    r.t = at('2026-03-02', '20:00')
    await r.engine.tick()
    r.t = at('2026-03-02', '20:01')
    await r.engine.tick()
    assert.equal(r.sent.length, 1, JSON.stringify(String(bad)))
    assert.equal(r.quarantined, 1)
    assert.ok(R.validState(r.state))
  }
  // 真实文件：坏 JSON 改名隔离
  const dir = path.join(tmp, 'state')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'reminders.json')
  fs.writeFileSync(file, '{"log": nul')
  const sf = R.stateFile(file)
  const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
  r.engine = R.createEngine({ ...sf, now: () => r.t, settings: () => r.s, context: () => r.ctx, deliver: async m => { r.sent.push(m) }, onError: () => {}, rand: seeded(1) })
  r.t = at('2026-03-02', '20:00'); await r.engine.tick()
  r.t = at('2026-03-02', '20:01'); await r.engine.tick()
  assert.equal(r.sent.length, 1)
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('reminders.json.broken-')))
  assert.ok(R.validState(JSON.parse(fs.readFileSync(file, 'utf8'))))
})

await test('#12 claude 退出码非 0：哪怕输出像正常 JSON 也不当消息', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-fakeclaude-'))
  fs.writeFileSync(path.join(dir, 'fake.mjs'), `process.stdin.resume(); process.stdin.on('end', () => { console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Invalid API key · Please run /login' })); process.exit(Number(process.env.FAKE_CODE || 0)) })`)
  fs.writeFileSync(path.join(dir, 'fake.cmd'), '@node "%~dp0fake.mjs" %*\r\n')
  process.env.MOREAD_TEST_CLAUDE = path.join(dir, 'fake.cmd')
  const ctx = { daysSinceRead: 4, lastBookRaw: { id: 'nobook', title: '书', progress: null } }
  try {
    process.env.FAKE_CODE = '1'
    await assert.rejects(R.generateAway(ctx), /退出码 1/)
    process.env.FAKE_CODE = '0'
    assert.equal(await R.generateAway(ctx), 'Invalid API key · Please run /login')   // 退出码 0 时才当正常回复（对照）
  } finally { delete process.env.MOREAD_TEST_CLAUDE; delete process.env.FAKE_CODE; fs.rmSync(dir, { recursive: true, force: true }) }
})


// ================= 复核后的 3 条 =================
await test('#6b 昨天读了 10 分钟、今天直接手动标记读完：书库小结照样出现', async () => {
  const L = await import('../server/library.js')
  const K = await import('../server/keepsake.js')
  const b = L.listBooks()[0]
  const st = store.getState(b.id)
  const y = Date.now() - 864e5
  st.lastRun = { start: y - 600000, lastBeat: y, active: 600, from: 1, to: 1 }
  st.finished = { at: new Date().toISOString(), by: 'me' }
  store.save(b.id, 'state', st)
  const s = K.latestSessionSummary()
  assert.ok(s && s.finishedNow && s.isToday, JSON.stringify(s))
})

await test('#8b 「发送中」占用：服务在等 Claude 时重启，过了时限可以重来；没过时限不重复', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
  r.state = { log: [], recent: [], day: '2026-03-02', planKey: 'fixed 20:00', target: at('2026-03-02', '20:00'), deadline: at('2026-03-02', '23:00'), handledDay: '2026-03-02', handled: 'sending', sendingAt: at('2026-03-02', '20:00') }
  r.t = at('2026-03-02', '20:02')
  assert.equal((await r.engine.tick()).action, 'done', '占用还没过期')
  r.t = at('2026-03-02', '20:10')
  assert.equal((await r.engine.tick()).action, 'sent', '过期（默认 5 分钟）后重来')
  assert.equal(r.sent.length, 1)
})

await test('#8c 等 Claude 期间把提醒改晚：回来后没到新时刻就不发，到了再发', async () => {
  const r = rig({ settings: { claudeAway: true, mode: 'fixed', at: '20:00' }, ctx: { daysSinceRead: 5 } })
  let first = true
  r.engine = R.createEngine({
    now: () => r.t, settings: () => r.s, load: () => structuredClone(r.state), save: st => { r.state = structuredClone(st) },
    context: () => r.ctx, deliver: async m => { r.sent.push(m) },
    generate: async () => { if (first) { first = false; r.s = { ...r.s, at: '21:00' }; r.t += 60000 } return '好久不见' }, onError: () => {}, rand: seeded(1),
  })
  r.t = at('2026-03-02', '20:00')
  assert.equal((await r.engine.tick()).action, 'wait')
  assert.equal(r.sent.length, 0)
  r.t = at('2026-03-02', '21:00')
  assert.equal((await r.engine.tick()).action, 'sent')
  assert.equal(r.sent.length, 1)
})

await test('#11b 状态文件暂时读不了（被占用等）：这一轮跳过，不投递、不重建', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '20:00' } })
  r.state = Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY', transient: true })
  r.t = at('2026-03-02', '20:00')
  await assert.rejects(r.engine.tick(), /EBUSY/)
  assert.equal(r.sent.length, 0)
  assert.equal(r.quarantined, 0)
  assert.ok(r.state instanceof Error, '没有用空状态覆盖')
  // 真实文件：读的时候不是「不存在」而是别的错误（这里用同名文件夹造 EISDIR）
  const dir = path.join(tmp, 'busy')
  const file = path.join(dir, 'reminders.json')
  fs.mkdirSync(file, { recursive: true })
  const sf = R.stateFile(file)
  assert.throws(() => sf.load(), e => e.transient === true)
  const q = rig({ settings: { mode: 'fixed', at: '20:00' } })
  q.engine = R.createEngine({ ...sf, now: () => q.t, settings: () => q.s, context: () => q.ctx, deliver: async m => { q.sent.push(m) }, onError: () => {}, rand: seeded(1) })
  q.t = at('2026-03-02', '20:00')
  await assert.rejects(q.engine.tick())
  assert.equal(q.sent.length, 0)
  assert.ok(fs.statSync(file).isDirectory() && fs.readdirSync(dir).length === 1, '没被改名、没重建')
  // 不存在才当空状态；写入用带进程号和随机后缀的临时文件，写完不留临时文件
  const f2 = path.join(dir, 'ok.json')
  const sf2 = R.stateFile(f2)
  assert.equal(sf2.load(), null)
  sf2.save({ log: [], recent: [] }); sf2.save({ log: [], recent: ['a'] })
  assert.deepEqual(sf2.load(), { log: [], recent: ['a'] })
  assert.ok(!fs.readdirSync(dir).some(f => f.endsWith('.tmp')))
  assert.ok(/process\.pid/.test(fs.readFileSync(path.join(root, 'server', 'reminders.js'), 'utf8')))
})

await test('#10b 试发和正式提醒同时：不会选到同一条文案', async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = rig({ settings: { mode: 'fixed', at: '20:00' }, seed })
    let release
    const gate = new Promise(res => { release = res })
    let n = 0
    r.deliverHook = async () => { if (n++ === 0) await gate }
    r.t = at('2026-03-02', '20:00')
    const ticking = r.engine.tick()
    await new Promise(res => setTimeout(res, 5))
    await r.engine.test()
    release(); await ticking
    assert.equal(r.sent.length, 2)
    assert.notEqual(r.sent[0].id, r.sent[1].id, `seed ${seed}`)
  }
})

// ================= 第三轮 =================
await test('#11c 至多一次：先记下「已投递」再弹；记不下就不弹，弹失败也不重发', async () => {
  // 记录一直写不进去（EBUSY）：不弹
  const a = rig({ settings: { mode: 'fixed', at: '20:00' } })
  let failSaves = 0
  a.engine = R.createEngine({
    now: () => a.t, settings: () => a.s, load: () => structuredClone(a.state),
    save: st => { if (st.handled === 'sent' && failSaves-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); a.state = structuredClone(st) },
    context: () => a.ctx, deliver: async m => { a.sent.push(m) }, onError: () => {}, rand: seeded(1),
  })
  failSaves = 3
  a.t = at('2026-03-02', '20:00')
  assert.equal((await a.engine.tick()).action, 'error')
  assert.equal(a.sent.length, 0, '记不下就不弹')
  // 写失败两次、第三次成功：弹一次
  failSaves = 2
  a.t = at('2026-03-02', '20:10')   // 上一轮的「发送中」占用已过期
  assert.equal((await a.engine.tick()).action, 'sent')
  assert.equal(a.sent.length, 1)
  // 弹失败：不回滚，重启（新的引擎实例）、过了占用时限也不再弹
  const b = rig({ settings: { mode: 'fixed', at: '20:00' } })
  b.deliverHook = async () => { throw new Error('toast failed') }
  b.t = at('2026-03-02', '20:00')
  assert.equal((await b.engine.tick()).action, 'error')
  assert.equal(b.state.handled, 'sent')
  const b2 = R.createEngine({ now: () => b.t, settings: () => b.s, load: () => structuredClone(b.state), save: st => { b.state = structuredClone(st) }, context: () => b.ctx, deliver: async m => { b.sent.push(m) }, onError: () => {}, rand: seeded(2) })
  b.t = at('2026-03-02', '21:30')
  assert.equal((await b2.tick()).action, 'done')
  assert.equal(b.sent.length, 0)
})

await test('#6c 「今天读完」小结只看读完时间：23:59 读、00:01 标完照样出；上午标完下午又读，时长按今天实际阅读', async () => {
  const L = await import('../server/library.js')
  const K = await import('../server/keepsake.js')
  const b = L.listBooks()[0]
  const st = store.getState(b.id)
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0)
  const m0 = midnight.getTime()
  const today = R.dayOf(Date.now())
  // 昨天 23:50~23:59 读了 9 分钟，今天 00:01 标记读完，今天没读秒
  st.readingLog = { [R.dayOf(m0 - 60000)]: 540 }
  st.lastRun = { start: m0 - 600000, lastBeat: m0 - 60000, active: 540, from: 3, to: 5 }
  st.finished = { at: new Date(m0 + 60000).toISOString(), by: 'me' }
  store.save(b.id, 'state', st)
  let s = K.latestSessionSummary()
  assert.ok(s && s.finishedNow && s.isToday, JSON.stringify(s))
  assert.equal(s.minutes, 0, '今天没读，不写时长')
  // 00:02 标完，之后今天又读了 10 分钟：时长按今天这本书的实际阅读
  st.finished = { at: new Date(m0 + 120000).toISOString(), by: 'me' }
  st.readingLog = { [today]: 600 }
  st.lastRun = { start: Date.now() - 600000, lastBeat: Date.now(), active: 600, from: 6, to: 8 }
  store.save(b.id, 'state', st)
  s = K.latestSessionSummary()
  assert.ok(s && s.finishedNow && s.isToday)
  assert.equal(s.minutes, 10)
})

await test('弹失败不计入退让：连着 12 天弹不出来，之后能弹了照常每天提醒、不进入停发', async () => {
  const r = rig({ settings: { mode: 'fixed', at: '19:00' } })
  r.deliverHook = async () => { throw new Error('toast failed') }
  await r.run(at('2026-03-13', '23:59'), 60)
  assert.equal(r.sent.length, 0)
  assert.equal(R.dayOf(r.t), '2026-03-13')
  assert.ok(r.state.log.length >= 10 && r.state.log.every(e => e.failed), '失败的都标了 failed')
  r.deliverHook = null
  await r.run(at('2026-03-14', '23:59'), 60)
  assert.equal(r.sent.length, 1, '第二天照常弹')
  assert.notEqual(r.sent[0].group, 'farewell')
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(failures ? `\n${failures} 项没通过` : '\n全部通过')
process.exit(failures ? 1 : 0)
