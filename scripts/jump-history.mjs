// node scripts/test-mobile.mjs --jumps [截图目录]
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function checkJumps({ mk, main, base, id, shot, pdf }) {
  for (const phone of [false, true]) {
    const p = await mk()
    const name = phone ? 'phone' : 'desktop'
    p.setDefaultTimeout(7000)
    await p.setViewport(phone ? { width: 360, height: 780, isMobile: true, hasTouch: true } : { width: 1280, height: 800 })
    const url = (phone ? base + '/m/' : main + '/') + 'reader.html?id='
    const ready = () => p.waitForFunction(() => window.moreadViewer?.()?.getPosition())
    const at = section => p.waitForFunction(n => moreadViewer().getPosition()?.section === n, {}, section)
    const pos = () => p.evaluate(() => moreadViewer().getPosition())
    const menu = async () => {
      if (phone && !await p.$('#rd.menu')) {
        await p.touchscreen.tap(180, 370)
        await p.waitForSelector('#rd.menu')
        await sleep(270)
      }
      await p.click('#jumpHistory')
      await p.waitForSelector('.jump-history[open]')
      assert(await p.$eval('.jump-history', d => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().bottom <= innerHeight))
      return p.$$eval('.jump-row', rows => rows.map(r => +r.dataset.step))
    }
    const pick = async n => {
      await p.click('.jump-history [data-step="' + n + '"]')
      await p.waitForSelector('.jump-history[open]', { hidden: true })
    }
    const key = async k => {
      await p.keyboard.down('Alt')
      await p.keyboard.press(k)
      await p.keyboard.up('Alt')
    }
    await p.goto(url + id)
    await ready()
    // 两端可能接着对方的进度，先直接恢复到章首。
    await p.evaluate(() => moreadViewer().restore({ section: 0 }))
    await at(0)
    await sleep(300)
    await p.evaluate(() => moreadViewer().next())
    await sleep(500)
    const before = await pos()
    assert(before.fraction > 0)
    await p.evaluate(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc
      const a = doc.createElementNS('http://www.w3.org/1999/xhtml', 'a')
      a.href = 'c1.html'
      a.textContent = '注一'
      doc.body.append(a)
      a.click()
    })
    await at(1)
    await p.waitForSelector(phone ? '#back:not([hidden])' : '.back-bar:not([hidden])')
    console.log('✓', name, 'EPUB 书内链接')
    if (phone) {
      await p.$eval('[data-key=toc]', b => b.click())
      await p.waitForSelector('.sheet [data-i="2"]')
      await p.$eval('.sheet [data-i="2"]', b => b.click())
    } else await p.evaluate(() => moreadViewer().goTo(2))
    await at(2)
    await sleep(350)
    assert.deepEqual(await menu(), [-2, -1, 0])
    await shot(p, name + '-history')
    await pick(-2)
    await at(0)
    assert.equal((await pos()).cfi, before.cfi)
    if (phone) {
      assert.deepEqual(await menu(), [0, 1, 2])
      await pick(1)
    } else await key('ArrowRight')
    await at(1)
    await p.waitForResponse(r => r.url().endsWith('/progress') && r.ok() && JSON.parse(r.request().postData() || '{}').section === 1)
    await p.reload()
    await ready()
    await at(1)
    assert.deepEqual(await menu(), [-1, 0, 1])
    await shot(p, name + '-forward')
    await pick(1)
    await at(2)
    if (!phone) {
      await key('ArrowLeft')
      await at(1)
      await p.evaluate(() => moreadViewer().goTo(0))
      await at(0)
      assert.deepEqual(await menu(), [-2, -1, 0])
    } else await menu()
    await p.click('.jump-history [data-clear]')
    assert.deepEqual(await menu(), [0])
    console.log('✓', name, '普通翻页、跨步回退到原屏、前进、刷新和清除')

    await p.goto(url + pdf.id)
    await ready()
    await p.evaluate(() => moreadViewer().restore({ section: 1 }))
    await p.waitForSelector('.linkAnnotation a')
    await p.$eval('.linkAnnotation a', a => a.scrollIntoView({ block: 'center' }))
    await sleep(300)
    const from = await pos()
    await p.click('.linkAnnotation a')
    await at(2)
    await sleep(400)
    assert.deepEqual(await menu(), [-1, 0])
    await pick(-1)
    await at(1)
    await sleep(300)
    assert(Math.abs((await pos()).offset - from.offset) < .02)
    if (!phone) {
      await p.evaluate(() => moreadViewer().goTo(1))
      await sleep(300)
      assert.deepEqual(await menu(), [-1, 0])
      assert.equal(await p.$$eval('.jump-row span', labels => new Set(labels.map(el => el.textContent)).size), 2)
      await pick(-1)
      assert(Math.abs((await pos()).offset - from.offset) < .02)
    }
    console.log('✓', name, 'PDF 书内链接返回页内位置')
    await p.close()
  }
}
