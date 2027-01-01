// node scripts/test-jump-history.mjs
import assert from 'node:assert/strict'
import { jumpHistory } from '../web/m/jump-history.js'

const store = new Map()
Object.defineProperty(globalThis, 'sessionStorage', { value: {
  getItem: k => store.get(k), setItem: (k,v) => store.set(k, v), removeItem: k => store.delete(k),
}, configurable: true })
let pos = { section: 0 }
const viewer = { getPosition: () => pos, restore: p => { pos = p } }
const open = (id = 'a', n = 1) => jumpHistory({
  id, book: { format: 'epub', reading: { n } }, viewer: () => viewer,
  chapter: p => String(p.section), onJump() {}, onReturn() {},
})
let h = open()
const jump = section => h.jump(() => { pos = { section } })
for (let i = 1; i <= 58; i++) await jump(i)
assert.equal(h.index, 50)
assert(!h.can(-51))
await h.move(-50)
assert.equal(pos.section, 8)
assert(!open('b').can(1))
assert(!open('a', 2).can(1))
h = open()
assert(h.can(50))
await h.move(23)
assert.equal(pos.section, 31)
await jump(31)
assert(h.can(27))
await assert.rejects(h.jump(async () => { throw Error('missing chapter') }))
assert(h.can(27))
pos = { section: 31, cfi: 'chapter-midpoint' }
await h.move(-1)
await h.move(1)
assert.equal(pos.cfi, 'chapter-midpoint')
await jump(5)
assert(!h.can(1))
await h.move(-1)
assert.equal(pos.cfi, 'chapter-midpoint')
let release
const pending = h.jump(() => new Promise(resolve => { release = resolve }))
h.clear()
release()
await pending
assert.equal(h.entries().length, 1)
assert.equal(store.size, 0)
Object.defineProperty(globalThis, 'sessionStorage', { get() { throw Error('blocked') } })
h = open()
await jump(2)
await h.move(-1)
assert.equal(pos.cfi, 'chapter-midpoint')
console.log('PASS 50 条上限、按书和遍次隔离、跨步前进回退、原地跳转、失败与清空、存储不可用')
