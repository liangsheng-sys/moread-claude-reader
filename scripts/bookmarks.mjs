// node scripts/test-mobile.mjs --bookmarks [截图目录]
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function checkBookmarks({ mk, main, base, id, shot, pdf }) {
  const read = async bookId => (await (await fetch(main + '/api/books/' + bookId + '/knowledge')).json()).bookmarks
  const url = bookId => base + '/api/books/' + bookId + '/bookmarks'
  const request = (path, method, body) => fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await request(url(id), 'POST', { section: -1 })).status, 400)
  assert.equal((await request(url(id) + '/missing', 'PATCH', { name: 'x' })).status, 404)
  for (const phone of [false, true]) {
    const p = await mk(), device = phone ? 'phone' : 'desktop'
    p.setDefaultTimeout(8000)
    await p.setViewport(phone ? { width: 360, height: 780, isMobile: true, hasTouch: true } : { width: 1280, height: 800 })
    const button = phone ? '#mark' : '#bookmark'
    const pressed = on => p.waitForSelector(button + '[aria-pressed=' + on + ']')
    const toggle = async on => {
      if (phone) await p.$eval('#mark', b => b.click())
      else await p.keyboard.press('b')
      await pressed(on)
    }
    const open = async bookId => {
      await p.goto((phone ? base + '/m/' : main + '/') + 'reader.html?id=' + bookId)
      await p.waitForFunction(() => window.moreadViewer?.()?.getPosition())
      await sleep(350)
    }
    const show = async () => {
      if (phone) {
        await p.$eval('[data-key=toc]', b => b.click())
        await p.waitForSelector('.sheet[data-name=toc]')
        await sleep(300)
        await p.click('[data-seg=marks]')
      } else {
        if (await p.$('#side[hidden]')) await p.click('#toggleSide')
        await p.click('[data-tab=toc]')
        await p.click('[data-tocview=marks]')
      }
      await p.waitForSelector('.bm-row')
    }
    const count = n => p.waitForFunction(n => document.querySelectorAll('.bm-row').length === n, {}, n)
    const filter = q => p.$eval('.bm-tools input', (el, q) => { el.value = q; el.dispatchEvent(new Event('input')) }, q)
    const pos = () => p.evaluate(() => moreadViewer().getPosition())
    await open(id)
    await p.evaluate(() => moreadViewer().restore({ section: 0 }))
    await sleep(400)
    const first = await pos()
    await p.evaluate(() => moreadViewer().next())
    await sleep(400)
    const second = await pos()
    assert.equal(second.section, 0)
    assert.notEqual(first.cfi, second.cfi)
    if (phone) {
      // 人为让推送先到。正式回信到达后，列表中不应再有临时书签。
      await p.evaluate(() => {
        const real = window.fetch
        window.fetch = async (url, opts) => {
          const response = await real(url, opts)
          if (opts?.method === 'POST' && String(url).endsWith('/bookmarks')) {
            window.fetch = real
            await new Promise(r => setTimeout(r, 550))
            window.bookmarkAck = true
          }
          return response
        }
      })
    }
    await toggle(true)
    if (phone) await p.waitForFunction(() => window.bookmarkAck)
    await p.evaluate(() => moreadViewer().restore({ section: 0 }))
    await pressed(false)
    await toggle(true)
    const [a, b] = await read(id)
    assert.equal(a.cfi, second.cfi)
    assert.equal(b.cfi, first.cfi)
    assert(a.excerpt && b.excerpt)
    assert.equal((await request(url(id) + '/' + b.id, 'PATCH', { name: 'x'.repeat(121) })).status, 400)
    await show()
    await count(2)
    const top = () => p.$eval('[data-bookmark]', el => el.dataset.bookmark)
    assert.equal(await top(), b.id)
    // 旧版只有章节和标签的书签也应可见，按时间与按位置的顺序不同。
    const old = await (await request(url(id), 'POST', { section: 2, label: '旧版' })).json()
    await count(3)
    await p.select('.bm-tools select', 'new')
    assert.equal(await top(), old.id)
    await p.select('.bm-tools select', 'pos')
    assert.equal(await top(), b.id)
    await request(url(id) + '/' + old.id, 'DELETE')
    await count(2)
    const name = '复习 <b>Song</b>'
    await p.click('[data-editbm]')
    await p.type('.bm-edit input', name)
    await p.click('.bm-edit [type=submit]')
    await p.waitForSelector('.bm-row b')
    assert.equal(await p.$eval('.bm-row b', el => el.textContent), name)
    assert(await p.$eval('.bm-list', el => el.scrollWidth <= el.clientWidth))
    await shot(p, device + '-marks')
    await filter('song')
    await count(1)
    await filter('没有这一句')
    await count(0)
    await filter('甲第000段')
    await count(1)
    assert.equal(await top(), b.id)
    await filter('')
    await count(2)
    await p.click('.bm-row:last-child [data-bookmark]')
    await p.waitForFunction(cfi => moreadViewer().getPosition().cfi === cfi, {}, second.cfi)
    await sleep(400)
    await pressed(true)
    if (phone) await p.$eval('#back', b => b.click())
    else await p.click('.back-bar')
    await p.waitForFunction(cfi => moreadViewer().getPosition().cfi === cfi, {}, first.cfi)
    await sleep(350)
    await p.$eval(button, el => el.click())
    await p.waitForSelector('.bm-edit[open]')
    await p.click('.bm-edit [type=button]')
    const saved = await read(id)
    assert.deepEqual(saved, [a, { ...b, name }])
    if (phone) await show()
    await p.click('[data-delbm]')
    await p.click('.bm-edit [type=submit]')
    await count(1)
    assert.deepEqual(await read(id), [a])
    await request(url(id) + '/' + a.id, 'DELETE')
    await count(0)
    console.log('✓', device, '同章多书签、排序、名称和原文检索、返回、取消和删除')

    await open(pdf.id)
    // 手机默认整页适配，放大后同一页才有足够的纵向滚动空间。
    if (phone) {
      await p.evaluate(() => moreadViewer().setDisplay('scale', 'page-actual'))
      await sleep(350)
    }
    const scroll = async offset => {
      await p.evaluate(offset => moreadViewer().restore({ section: 1, offset }), offset)
      await sleep(600)
    }
    await scroll(.42)
    await toggle(true)
    const from = await pos()
    await scroll(.64)
    assert(Math.abs((await pos()).offset - from.offset) > .1, JSON.stringify([from, await pos()]))
    await pressed(false)
    await toggle(true)
    assert.equal((await read(pdf.id)).length, 2)
    await show()
    await p.click('[data-bookmark]')
    await sleep(600)
    assert(Math.abs((await pos()).offset - from.offset) < .01)
    for (const item of await read(pdf.id)) await request(url(pdf.id) + '/' + item.id, 'DELETE')
    console.log('✓', device, 'PDF 同页两处定位')
    await p.close()
  }
}
