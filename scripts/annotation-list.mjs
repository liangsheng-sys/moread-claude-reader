// node scripts/test-mobile.mjs --annotations [截图目录]
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function checkAnnotations({ mk, main, base, B, id, shot }) {
  const post = async (url, body) => {
    const res = await fetch(main + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert(res.ok, url)
    return res.json()
  }
  const add = (section, quote, note) => post(B + '/annotations', { section, quote, note, style: 'highlight', color: 'yellow' })
  const reply = (a, text) => post(B + '/annotations/' + a.id + '/replies', { text })
  const a = await add(1, '乙第020段开头', '地方怎么筹集这笔经费？')
  const b = await add(0, '甲第003段开头', '从州县的角度再读一次。')
  await add(2, '丙第005段开头', '比较前后两节')
  await reply(b, '两处都提到了地方。')
  for (let i = 0; i < 12; i++) await reply(a, '再看一处记载。'.repeat(6))
  await reply(a, '沿着这条线索往回找。'.repeat(28) + '先看**转运使**怎样分配，再看州县怎样使用。ＡＢＣ [1] <img>')
  for (let i = 0; i < 14; i++) await reply(a, '这个例子能说明什么？'.repeat(5))
  const path = B + '/annotations/' + a.id + '/replies'
  for (const phone of [false, true]) {
    const p = await mk()
    p.setDefaultTimeout(9000)
    await p.setViewport(phone ? { width: 375, height: 812, isMobile: true, hasTouch: true } : { width: 1280, height: 800 })
    let attempts = 0
    await p.setRequestInterception(true)
    p.on('request', async r => {
      if (new URL(r.url()).pathname === path && r.method() === 'POST') {
        attempts++
        if (attempts === 1) return r.respond({ status: 400, contentType: 'application/json', body: '{}' })
        await sleep(400)
      }
      r.continue()
    })
    const field = '.ann-tools input', order = '.ann-tools select'
    const thread = phone ? '.sheet[data-name=one] .sheet-body' : '#popover:not([hidden])'
    const editor = phone ? '.sheet .ask textarea' : '#replyInput'
    const send = phone ? '.sheet .send' : '#popover [data-reply]'
    const open = async () => {
      await p.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation)
      await p.$eval(phone ? '[data-key=ann]' : '[data-tab=ann]', e => e.click())
      await p.waitForSelector(field, { visible: true })
      await sleep(300)
    }
    const search = value => p.$eval(field, (el, value) => {
      el.value = value
      el.dispatchEvent(new Event('input'))
    }, value)
    const ids = () => p.$$eval('[data-ann]', rows => rows.map(r => r.dataset.ann))
    const value = () => p.$eval(editor, el => el.value)
    await p.goto((phone ? base + '/m/' : main + '/') + 'reader.html?id=' + id)
    await open()
    assert.equal((await ids())[0], b.id)
    await p.select(order, 'recent')
    assert.deepEqual(await ids(), [a.id, b.id])
    await p.select(order, 'book')
    for (const [q, expected] of [['丙第005', 1], ['筹集', 1], ['地方', 2], ['abc [1]', 1], ['不存在', 0]])
      { await search(q); assert.equal((await ids()).length, expected, q) }
    await search('')
    await p.type(field, '转运使')
    assert.deepEqual(await ids(), [a.id])
    assert.equal(await p.$eval('.ann-preview mark', e => e.textContent), '转运使')
    assert(!await p.$('.ann-preview img'))
    assert(await p.$eval('.ann-tools', e => e.scrollWidth <= e.clientWidth))
    await shot(p, phone ? 'phone-list' : 'desktop-list')
    await p.click('[data-ann]')
    await p.waitForSelector(thread + ' mark.ann-mark')
    await sleep(400)
    assert(await p.$eval(thread, el => {
      const m = el.querySelector('mark.ann-mark')?.getBoundingClientRect(), r = el.getBoundingClientRect()
      return m && m.top >= r.top && m.bottom <= r.bottom
    }), '打开后命中的回复可见')
    await shot(p, phone ? 'phone-reply' : 'desktop-reply')
    const scroll = phone ? thread : thread + ' .thread-body'
    const y = await p.$eval(scroll, e => e.scrollTop)
    await reply(a, '刚发来的另一条回复')
    await p.waitForSelector('.ann-latest.fresh')
    assert(Math.abs(await p.$eval(scroll, e => e.scrollTop) - y) < 2)
    await p.click('.ann-latest')
    assert(await p.$eval(scroll, el => el.scrollHeight - el.scrollTop - el.clientHeight < 10))
    if (phone) {
      await p.click('.ann-back')
      assert.equal(await p.$eval(field, e => e.value), '转运使')
      await p.click('[data-ann]')
    }
    await p.waitForSelector(editor, { visible: true })
    await p.type(editor, '再问一句')
    await p.reload()
    await open()
    await p.select(order, 'draft')
    assert.deepEqual(await ids(), [a.id])
    await p.click('[data-ann]')
    await p.waitForSelector(editor, { visible: true })
    assert.equal(await value(), '再问一句')
    if (phone) await sleep(350)
    await p.click(send)
    await sleep(350)
    assert.equal(await value(), '再问一句')
    await p.$eval(send, el => { el.click(); el.click() })
    await p.type(editor, '，编辑中')
    await sleep(950)
    assert.equal(attempts, 2)
    assert.equal(await value(), '再问一句，编辑中')
    await p.click(send)
    await p.waitForFunction(sel => document.querySelector(sel).value === '', {}, editor)
    await p.reload()
    await open()
    await p.select(order, 'draft')
    assert.deepEqual(await ids(), [])
    if (!phone) {
      await post('/api/settings', { sidebar: { cardExpand: true } })
      await p.reload()
      await open()
      await search('转运使')
      await p.click('[data-ann]')
      await p.waitForSelector('.card-expand .ann-mark')
      await p.click('[data-cardreply]')
      await p.type('[data-replyfor]', '卡片想法')
      await p.click('[data-cardmore]')
      await p.waitForSelector(editor, { visible: true })
      assert.equal(await value(), '卡片想法')
      await p.click('[data-close-pin]')
      await p.click('[data-cardcancel]')
      await search('')
      await p.select(order, 'draft')
      assert.deepEqual(await ids(), [])
    }
    await p.close()
    console.log('✓', phone ? '手机' : '电脑', '原文、批注和长回复查找、排序、定位、草稿恢复、重试和发送中继续写')
  }
}
