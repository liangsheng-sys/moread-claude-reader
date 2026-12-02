// 换书时整理伴读上下文的判定自检（server/companion-context.js）。用临时数据目录，不碰 data/。node scripts/test-companion-context.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initStore } from '../server/store.js'
import { initPersonas, writeCompanionSession } from '../server/persona.js'
import { updateSettings } from '../server/settings.js'
import * as ctx from '../server/companion-context.js'
import * as status from '../server/companion-status.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-ctx-'))
initStore(dir)
initPersonas(dir)
let now = Date.now()
Date.now = () => now
const wait = ms => { now += ms }
const beat = (book, n = 1) => { for (let i = 0; i < n; i++) { ctx.onHeartbeat(book, 30); wait(30000) } }

// 没有伴读会话：什么都不做
ctx.onHeartbeat('A', 30)
assert.equal(ctx.status('s1').pending, null)

writeCompanionSession({ sessionId: 's1' })
updateSettings({ companion: { onBookSwitch: 'new' } })

// 第一本有心跳的书就是会话的书；会话还没干过活时换书只是改记，不重启
beat('A', 2)
assert.equal(ctx._state().ctx.book, 'A')
beat('B', 5)
assert.equal(ctx.status('s1').pending, null)
assert.equal(ctx._state().ctx.book, 'B')

// 干过活之后：误点开另一本书一分钟又回来，不算换书
ctx.noteWork()
beat('C', 2)
beat('B', 1)
assert.equal(ctx.status('s1').pending, null)

// 在 C 上读满两分钟才算
beat('C', 3)
assert.equal(ctx.status('s1').pending, null)
beat('C', 1)
let s = ctx.status('s1')
assert.equal(s.pending?.mode, 'new')
assert.equal(s.pending.from, 'B')
assert.equal(s.pending.to, 'C')

// 别的会话 id 问不到
assert.equal(ctx.status('other').pending, null)

// 忙的时候不 ready，空闲后要安静 15 秒
status.markBusy([{ kind: 'ask' }])
assert.equal(ctx.status('s1').ready, false)
assert.equal(ctx.begin('s1').ok, false)
status.clearBusy()
assert.equal(ctx.status('s1').ready, false)
wait(16000)
assert.equal(ctx.status('s1').ready, true)

// 终端里正在答的一轮：Stop 之前不 ready
ctx.noteWork({ terminal: true })
wait(20000)
assert.equal(ctx.status('s1').ready, false)
ctx.noteIdle()
wait(16000)
assert.equal(ctx.status('s1').ready, true)

// begin：暂停投递、算在线；end：换成新会话、记住新书、恢复投递
const b = ctx.begin('s1')
assert.equal(b.ok, true)
assert.equal(b.to, 'C')
assert.equal(ctx.holding(), true)
assert.equal(ctx.inGrace(), true)
assert.equal(ctx.busySnapshot()?.kind, 'context')
assert.equal(ctx.begin('s1').ok, false)    // 不重复开始
beat('D', 10)                               // 重启期间的心跳不算
writeCompanionSession({ sessionId: 's2' })
ctx.end({ sessionId: 's2', book: 'C' })
assert.equal(ctx.holding(), false)
assert.equal(ctx.inGrace(), true)           // 新会话的监听还没连上
ctx.channelConnected()
assert.equal(ctx.inGrace(), false)
assert.deepEqual([ctx._state().ctx.sessionId, ctx._state().ctx.book, ctx._state().ctx.touched], ['s2', 'C', false])

// 回到原来的书清掉待处理
ctx.noteWork()
beat('A', 4)
assert.ok(ctx.status('s2').pending)
beat('C', 1)
assert.equal(ctx.status('s2').pending, null)

// 设成「不处理」：换书只改记，不置标记
updateSettings({ companion: { onBookSwitch: 'none' } })
ctx.noteWork()
beat('A', 4)
assert.equal(ctx.status('s2').pending, null)
assert.equal(ctx._state().ctx.book, 'A')

// 待处理时改成「不处理」：标记作废
updateSettings({ companion: { onBookSwitch: 'compact' } })
ctx.noteWork()
beat('B', 4)
assert.equal(ctx.status('s2').pending?.mode, 'compact')
updateSettings({ companion: { onBookSwitch: 'none' } })
assert.equal(ctx.status('s2').pending, null)

// begin 之后守护进程崩了：8 分钟后自动恢复投递
updateSettings({ companion: { onBookSwitch: 'new' } })
ctx.noteWork()
beat('A', 4)
wait(20000)
assert.equal(ctx.begin('s2').ok, true)
wait(9 * 60000)
assert.equal(ctx.holding(), false)

// 设置的取值
assert.equal(updateSettings({ companion: { compactWindow: '150000' } }).companion.compactWindow, 150000)
assert.equal(updateSettings({ companion: { compactWindow: 12345 } }).companion.compactWindow, 200000)
assert.equal(updateSettings({ companion: { onBookSwitch: 'x' } }).companion.onBookSwitch, 'none')

fs.rmSync(dir, { recursive: true, force: true })
console.log('ok')
