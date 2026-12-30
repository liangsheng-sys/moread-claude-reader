// 双伴读（1.11）的发言权和公共记录，纯状态机：不读设置、不碰磁盘、不看钟。
// 状态 s 是一个普通对象（server/duo.js 存进 data/room.json），时间、谁在线从 env 传进来，所以能不起服务就自检（scripts/test-duo.mjs）。
//
// 记账的单位是「谁还欠哪条消息一个回答」（item.debt），不是「第几轮」：
//   wait 还没交给他 → given 交给他了（ack 过）→ done 写回了 | pass 没有补充 | skip 掉线，不补 | late 到时间没写回，不再等
// 交过一次就不会再回到 wait（唯一例外：确认他没写回就断了，而且没有别人能答），所以同一条不会被同一位答两遍；
// 一条消息在有人答过之前不会被划掉，所以不会丢。
//
// env = { now, on: {claude, agy}, here: {…}, gone: {…}, guarded: {…}, exactIdle: {…}, first, crossTalk, times }
//   on 监听连着、能取消息；here 算「在桌上」（刚断开一会儿也算，Claude 的监听每半小时要重连一次）；gone 进程确实不在了
export const WHO = ['claude', 'agy']
export const other = w => w === 'claude' ? 'agy' : 'claude'
export const TIMES = {
  silent: 60000,          // 报了空闲却没写回：可能是 Claude 终端里别的一轮结束，等这么久（实测三成提问，Claude 20 秒后才第一次动工具）
  stuck: 90000,           // 拿到消息后一直没动静（额度用完、按了 Esc、停在权限确认，都不会报空闲）而另一位正等着：这么久就换人
  mute: 10 * 60000,       // 上面这种之后，多久之内先不排他（他一有动静就恢复）
  fresh: 2 * 60000,       // 新会话的开场白只在这段时间里认
  quiet: 45000,           // 写回了但没等到空闲上报（没带钩子的会话）：这么久没动静就算说完
  quietHook: 150000,      // 这个会话报过空闲，说明钩子是好的：多等一会儿，他可能先说一句「我查查」再去查
  quietTask: 3 * 60000,   // 自动任务同上
  user: 6 * 60000, task: 15 * 60000,
  recover: 90000,         // 服务重启时正说到一半的那位，最多再等这么久
  fetch: 20000,           // 轮到他却不来取
  handoff: 3000,          // 取走了、还没确认就断开：等这么久再收回
  ack: 90000,             // 取走了却没确认
  cold: 60000,            // 上面两种情况之后，多久之内先不排他
  talk: 60000,            // 点了名但对方不在：过时就算了
}
const MAX_LOG = 500, MAX_CLOSED = 300

export const newRoom = () => ({
  v: 1, seq: 0, log: [], seen: { claude: 0, agy: 0 }, sessions: {},
  items: [], turns: { claude: null, agy: null }, turnNo: 0, talk: null, released: [], closed: [],
  lastFirst: null, lastLast: null, chapter: null,
})

// ---------- 公共记录 ----------

export function addEntry(s, e) {
  const entry = { seq: ++s.seq, ...e }
  s.log.push(entry)
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG)
  return entry
}

/** 这位还没看过的记录。hide：正要作为消息交给他（或以后会交给他）的条目，不在记录里重复 */
export function unread(s, who, upto = s.seq) {
  const hide = new Set([...s.items.filter(i => i.lane === 'user' && (i.debt[who] === 'wait' || i.debt[who] === 'given')).map(i => i.id), ...(s.turns[who]?.items ?? [])])
  // 终端里的对话本来就发生在 Claude 那边，不用再告诉他
  return s.log.filter(e => e.seq > (s.seen[who] ?? 0) && e.seq <= upto && e.by !== who && !hide.has(e.item) && !(e.kind === 'terminal' && who === 'claude'))
}

/** 新会话会先调 get_recent_context 接前情：之前的记录不用再补。greets：有角色，会先说开场白 */
export function newSession(s, who, sessionId, env, greets = false) {
  if (!sessionId || s.sessions[who] === sessionId) return false
  if (s.turns[who] && s.sessions[who]) end(s, who, s.turns[who].ackedAt ? 'lost' : 'offline', env)   // 旧窗口已经没了，它手里那一轮不会再有下文
  s.sessions[who] = sessionId
  s.seen[who] = s.seq
  s.fresh = { ...s.fresh, [who]: greets ? env.now : null }
  s.hooked = { ...s.hooked, [who]: false }
  unmute(s, who)
  return true
}

// ---------- 点名 ----------

const MENTION = /(?<![\w.])[@＠]\s?(claude|gemini)(?![a-z0-9_-]|\.[a-z])/gi
export function mentions(text) {
  const out = []
  for (const m of String(text ?? '').matchAll(MENTION)) { const w = m[1].toLowerCase() === 'gemini' ? 'agy' : 'claude'; if (!out.includes(w)) out.push(w) }
  return out
}

// ---------- 收到的事 ----------

/** 用户的一条 ask / message / reply。author：被回复的批注讨论里最近发言的 AI */
export function addUser(s, { id, mention = [], author = null }, env) {
  s.items.push({ id, lane: 'user', at: env.now, mention, author, order: null, debt: {}, tries: {}, answered: null })
  s.talk = null   // 还没开始的追加轮作废
}

/** 只派给一位的事。lane：quick 用户在等（查词、书单），task 自动任务。after：两位都写段评时的后一位，等前一位（这个 id）写完再开始；他不在就不写了，不给别人 */
export function addTask(s, { id, lane = 'task', pref, after = null, expiresAt = null }, env) {
  s.items.push({ id, lane, at: env.now, pref: pref ?? env.first, to: null, after, expiresAt, debt: {}, tries: {} })
}

const waiting = (it, w) => it.debt[w] === 'wait'
const open = (it, w) => it.debt[w] === 'wait' || it.debt[w] === 'given'
const userItems = s => s.items.filter(i => i.lane === 'user')
const find = (s, id) => s.items.find(i => i.id === id)
const muted = (s, w, env) => (s.mute?.[w] ?? 0) > env.now
const unmute = (s, w) => { if (s.mute) delete s.mute[w] }
/** 排不排他：在桌上，而且不是「刚卡住过、另一位又好好的」 */
export const seated = (s, w, env) => env.here[w] && !(muted(s, w, env) && env.here[other(w)] && !muted(s, other(w), env))
/** 桌上只有他、正在做自动任务：用户的话照样马上送到（和一位陪读时一样）。Gemini 驱动一次只做一件，等它做完 */
const yields = (s, w, env) => s.turns[w]?.lane === 'task' && !!s.turns[w].ackedAt && !env.here[other(w)] && !env.exactIdle[w]
const usable = (s, w, env) => env.on[w] && (!s.turns[w] || yields(s, w, env)) && !((s.cold?.[w] ?? 0) > env.now)

function orderOf(s, it, env) {
  const present = WHO.filter(w => seated(s, w, env))
  if (!present.length) return null
  const named = it.mention.filter(w => seated(s, w, env))
  if (named.length) return named
  const first = it.author && seated(s, it.author, env) ? it.author : s.lastLast ?? env.first
  return [first, other(first)].filter(w => seated(s, w, env))
}

function close(s, it) {
  s.items.splice(s.items.indexOf(it), 1)
  s.closed.push(it.id)
  if (s.closed.length > MAX_CLOSED) s.closed.splice(0, s.closed.length - MAX_CLOSED)
}

/** 排好每条该谁答；没人答过的换人；都了结的收掉 */
function settle(s, env) {
  for (const it of [...s.items]) {
    if (it.lane === 'user') {
      if (!it.order) {
        it.order = orderOf(s, it, env)
        if (!it.order) continue
        for (const w of it.order) it.debt[w] = 'wait'
      }
      const live = WHO.filter(w => it.debt[w] === 'given' || (waiting(it, w) && seated(s, w, env)))
      if (live.length) continue
      const spare = WHO.find(w => seated(s, w, env) && !it.debt[w])
      if (!it.answered && spare) { it.debt[spare] = 'wait'; it.order.push(spare); continue }
      // 等着的那位走了，在桌上的这位是半路断过、没答成的：再给他一次，别让这条一直等着
      const back = !it.answered && !it.revived && WHO.find(w => seated(s, w, env) && it.debt[w] === 'skip')
      if (back) { it.revived = true; it.tries[back] = 1; it.debt[back] = 'wait'; continue }
      if (!it.answered && WHO.some(w => waiting(it, w))) continue   // 一个人都不在：留着等
      for (const w of WHO) if (waiting(it, w)) it.debt[w] = 'skip'
      close(s, it)
    } else {
      if (it.to && it.debt[it.to] === 'given') continue
      if (it.expiresAt && Date.parse(it.expiresAt) <= env.now && !s.turns[it.to]?.items.includes(it.id)) { close(s, it); continue }
      if (s.turns[it.to]?.items.includes(it.id)) continue
      const p = it.pref, o = other(p)
      if (it.after && !seated(s, p, env)) { close(s, it); continue }
      let to = seated(s, p, env) ? p : seated(s, o, env) ? o : null
      // 查词这类用户在等着：首选的那位正忙就给另一位
      if (it.lane === 'quick' && to === p && s.turns[p] && usable(s, o, env)) to = o
      if (to !== it.to) { it.to = to; it.debt = to ? { [to]: 'wait' } : {} }
    }
  }
}

// ---------- 轮到谁 ----------

const holder = s => WHO.find(w => s.turns[w]?.lane === 'user') ?? null

/** 用户这边下一个该谁说（不看是不是有人正在说） */
function nextUser(s, env) {
  const list = userItems(s).filter(i => i.order)
  // 用户点了名、或回在谁的批注下：这一条还没人接过，就先轮到那位
  for (const it of list) {
    if (it.mention.length || it.author) {
      const w = it.order[0]
      if (WHO.every(x => it.debt[x] !== 'given') && !it.answered && waiting(it, w) && usable(s, w, env)) return w
    }
  }
  // 否则按先来后到：上一条还欠着回答的那位，连同后面新来的一起答
  for (const it of list) { const w = it.order.find(x => waiting(it, x) && usable(s, x, env)); if (w) return w }
  return null
}
const talkReady = (s, env) => s.talk && !muted(s, s.talk.to, env) && !userItems(s).some(i => WHO.some(w => waiting(i, w) && env.here[w])) && usable(s, s.talk.to, env)

/** 现在能交给这位什么。没有返回 null。只看不改 */
export function peek(s, who, env) {
  const t = s.turns[who]
  if (t && !t.ackedAt) return t
  if (t && !yields(s, who, env)) return null
  if (!env.on[who]) return null
  if (!holder(s)) {
    const w = nextUser(s, env)
    if (w === who) return { lane: 'user', items: userItems(s).filter(i => i.order && waiting(i, who)).map(i => i.id) }
    if (!w && talkReady(s, env) && s.talk.to === who) return { lane: 'user', items: [], extra: s.talk.n, from: s.talk.from, ref: s.talk.ref }
  }
  const mine = lane => s.items.find(i => i.lane === lane && i.to === who && waiting(i, who) && !(i.after && find(s, i.after)))
  const quick = mine('quick')
  if (quick) return { lane: 'quick', items: [quick.id] }
  // 自动任务可能要写好几分钟：还欠用户回答时先不开始
  if (t || userItems(s).some(i => waiting(i, who)) || s.talk?.to === who) return null
  const task = mine('task')
  return task ? { lane: 'task', items: [task.id] } : null
}

/** 这位来取消息：轮到他就记下交给他的是哪几条（在他确认之前，再来取还是这几条） */
export function offer(s, who, env, { tasks = true } = {}) {
  if (s.cold) delete s.cold[who]
  settle(s, env)
  const p = peek(s, who, env)
  if (!p || (!tasks && p.lane === 'task')) return null
  if (!p.id && s.turns[who]) end(s, who, 'ok', env)   // 任务做到一半来了用户的话
  const t = p.id ? p : (s.turns[who] = { id: `t${++s.turnNo}-${env.now.toString(36)}`, at: env.now, ...p })
  if (t.extra && s.talk?.to === who) s.talk = null
  if (s.want?.who === who) s.want = null
  t.fetchedAt ??= env.now
  t.upto = t.lane === 'quick' ? null : s.seq
  return t
}

/** 交到了。返回这次算数的条目 id */
export function ack(s, who, id, env) {
  const t = s.turns[who]
  if (t?.id === id && !t.ackedAt) {
    t.ackedAt = t.actAt = env.now
    t.deadline = env.now + (t.lane === 'task' ? env.times.task : env.times.user)
    for (const i of t.items) { const it = find(s, i); if (it) it.debt[who] = 'given' }
    if (t.upto != null) s.seen[who] = Math.max(s.seen[who] ?? 0, t.upto)
    return t.items
  }
  // 收回之后才确认（取走后断了一下）：东西其实已经到他手里，不能再给他一遍
  const r = s.released.find(x => x.id === id && x.who === who)
  if (!r) return []
  s.released.splice(s.released.indexOf(r), 1)
  if (r.upto != null) s.seen[who] = Math.max(s.seen[who] ?? 0, r.upto)
  return r.items.filter(i => {
    const it = find(s, i)
    if (!it) return false
    if (it.lane !== 'user') {   // 只派给一位的事：另一位还没拿走就算他的，收掉
      if (WHO.some(w => it.debt[w] === 'given' || s.turns[w]?.items.includes(i))) return false
      close(s, it)
      return true
    }
    if (!waiting(it, who)) return false
    it.debt[who] = 'late'
    return true
  })
}

/** 他调了阅读器的工具：还在干活 */
export function activity(s, who, env) {
  unmute(s, who)
  const t = s.turns[who]
  if (!t?.ackedAt) return
  t.actAt = env.now
  t.acted = true
  t.idleAt = null
}

/** 写回了（say / reply_annotation）。to：对谁说的 */
export function wrote(s, who, { to = null, ref = null } = {}, env) {
  // 新会话里第一句是开场白，不是在答刚送到的那条
  const hello = s.fresh?.[who] && env.now - s.fresh[who] < env.times.fresh && !ref?.annotationId && !to
  if (s.fresh) s.fresh[who] = null
  if (hello) return activity(s, who, env)
  const early = s.turns[who]
  if (early && !early.ackedAt && env.exactIdle[who]) ack(s, who, early.id, env)   // 写回比确认先到：东西显然已经在他手里了
  activity(s, who, env)
  const mark = it => {
    if (!it.answered) { it.answered = who; s.lastFirst = who }
    // 单独点名时，掉线后补位的人和原收件人只需一人答复。仍未派出的那份就此结束。
    if (it.mention.length === 1 && waiting(it, other(who))) it.debt[other(who)] = 'skip'
    s.lastLast = who
  }
  const t = s.turns[who]
  if (t?.ackedAt && t.lane === 'user') {
    Object.assign(t, { wrote: true, to: to === other(who) ? to : null, ref })
    for (const i of t.items) { const it = find(s, i); if (it) mark(it) }
    if (t.extra) s.lastLast = who
  } else for (const it of userItems(s)) if (it.debt[who] === 'late') { it.debt[who] = 'done'; mark(it) }
}

/** 没有补充。还没有人回答过用户时不能跳过。返回 'ok' | 'notyours' | 'unanswered' */
export function pass(s, who, env) {
  const t = s.turns[who]
  activity(s, who, env)
  if (!t?.ackedAt || t.lane !== 'user') return 'notyours'
  if (t.items.some(i => { const it = find(s, i); return it && !it.answered })) return 'unanswered'
  t.passed = true
  return 'ok'
}

/** 报告空闲：这一轮的模型调用结束了 */
export function idle(s, who, env) {
  unmute(s, who)
  s.hooked = { ...s.hooked, [who]: true }
  if (s.fresh) s.fresh[who] = null   // 开场那一轮结束了
  const t = s.turns[who]
  if (t?.ackedAt) t.idleAt = env.now
}

/** 交出去之后中断了、确认没写回，请求再来一次（Gemini 驱动用）。返回会不会再给他 */
export function giveBack(s, who, id, env) {
  const t = s.turns[who]
  if (!t || t.id !== id) return false
  const again = !t.wrote && !t.passed && t.items.some(i => { const it = find(s, i); return it && !it.tries[who] })
  end(s, who, 'retry', env)
  return again
}

function end(s, who, why, env) {
  const t = s.turns[who]
  s.turns[who] = null
  if (!t.ackedAt) {   // 还没交到：原样放回
    s.released.push({ id: t.id, who, items: t.items, upto: t.upto })
    if (s.released.length > 20) s.released.shift()
    if (t.extra) s.talk = null
    return
  }
  s.talk = null
  for (const i of t.items) {
    const it = find(s, i)
    if (!it || it.debt[who] !== 'given') continue
    if (it.lane !== 'user') {
      if (why === 'retry' && !it.tries[who]) { it.tries[who] = 1; it.debt[who] = 'wait' } else close(s, it)
      continue
    }
    if (t.wrote) { it.debt[who] = 'done'; continue }
    if (t.passed) { it.debt[who] = 'pass'; continue }
    const covered = it.answered || open(it, other(who)) || (env.here[other(who)] && !it.debt[other(who)])
    const redo = !it.tries[who] && (why === 'retry' || (why === 'lost' && env.guarded[who] && !covered))
    if (redo) { it.tries[who] = 1; it.debt[who] = 'wait' }
    else it.debt[who] = why === 'lost' ? 'skip' : 'late'
  }
  // 两位都答过之后，最后一句是对另一位说的：再给他一轮
  const owed = userItems(s).some(i => !i.order || WHO.some(w => waiting(i, w) && env.here[w]))   // 用户这边还有没答完的：不往下接
  if (t.lane === 'user' && t.wrote && t.to && !muted(s, t.to, env) && !owed && (t.extra ?? 0) < env.crossTalk) s.talk = { to: t.to, from: who, n: (t.extra ?? 0) + 1, ref: t.ref, at: env.now }
}

/** 卡住了：收回，过一阵再排他 */
function stall(s, w, env) {
  end(s, w, 'timeout', env)
  s.mute = { ...s.mute, [w]: env.now + env.times.mute }
}

/** 时间到了该做的事：收掉说完的、超时的、断线的，重新排。每次有动静之后、以及每秒调一次 */
export function tick(s, env) {
  const T = env.times
  for (const w of WHO) {
    const t = s.turns[w]
    if (!t) continue
    if (!t.ackedAt) {
      if (!env.on[w] && env.now - t.fetchedAt >= T.handoff) end(s, w, 'offline', env)
      else if (env.now - t.fetchedAt > T.ack) { end(s, w, 'offline', env); (s.cold ??= {})[w] = env.now + T.cold }
      continue
    }
    const said = t.lane === 'user' ? t.wrote || t.passed : t.acted
    if (t.idleAt && (said || env.exactIdle[w])) end(s, w, 'ok', env)
    else if (t.idleAt && env.now - t.idleAt >= T.silent) end(s, w, 'silent', env)
    else if (said && env.now - t.actAt >= (t.lane === 'user' ? s.hooked?.[w] ? T.quietHook : T.quiet : T.quietTask)) end(s, w, 'ok', env)
    else if (t.lane === 'user' && !said && !env.exactIdle[w] && env.now - t.actAt >= T.stuck && env.on[other(w)] && !muted(s, other(w), env)
      && userItems(s).some(i => !i.debt[other(w)] || waiting(i, other(w)))) stall(s, w, env)
    else if (env.now >= t.deadline) t.acted || t.wrote ? end(s, w, 'timeout', env) : stall(s, w, env)
    else if (env.gone[w]) end(s, w, 'lost', env)
  }
  if (s.talk && env.now - s.talk.at > T.talk && !env.on[s.talk.to]) s.talk = null
  settle(s, env)
  // 轮到他了却一直不来取（比如正在发开场白）：先让另一位说
  const w = holder(s) ? null : nextUser(s, env) ?? (talkReady(s, env) ? s.talk.to : null)
  if (!w) s.want = null
  else if (s.want?.who !== w) s.want = { who: w, since: env.now }
  else if (env.now - s.want.since > T.fetch) { (s.cold ??= {})[w] = env.now + T.cold; s.want = null; if (s.talk?.to === w) s.talk = null }
}

/** 服务重启：没交到的放回去，追加轮作废，正在说的那位等不了那么久 */
export function recover(s, env) {
  for (const w of WHO) {
    const t = s.turns[w]
    if (!t) continue
    if (!t.ackedAt) end(s, w, 'offline', env)
    else t.deadline = Math.min(t.deadline, env.now + env.times.recover)
  }
  s.talk = s.want = null
  s.cold = {}
}

/** 正在对用户说的那位、接下来的那位 */
export function floor(s, env) {
  const h = WHO.find(w => s.turns[w]?.lane === 'user' && s.turns[w].ackedAt) ?? null
  let next = null
  for (const it of userItems(s)) { next = (it.order ?? []).find(w => waiting(it, w) && env.here[w] && w !== h); if (next) break }
  return { speaking: h, next: next ?? s.talk?.to ?? null }
}

/** 这一条在收件箱里算不算「该收的人都收过了」 */
export const delivered = it => it.lane === 'user' ? !!it.order && !WHO.some(w => waiting(it, w)) : !!it.to && it.debt[it.to] === 'given'

// ---------- 自动任务派给谁 ----------

/** 按章轮流：同一章的几段归同一位，下一章换人。只有一位在就是他 */
export function chapterTurn(s, key, env) {
  const here = WHO.filter(w => env.here[w])
  const last = s.chapter
  let who = !last ? env.first : last.key === key ? last.who : other(last.who)
  if (here.length && !here.includes(who)) who = other(who)
  s.chapter = { key, who }
  return who
}
