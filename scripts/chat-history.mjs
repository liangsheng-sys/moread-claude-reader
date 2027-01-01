// node scripts/test-mobile.mjs --chat [截图目录]。复用手机自检的临时书和服务。
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function checkHistory({ mk, main, base, B, id, shot, pdf }) {
  const post = (url, body) => fetch(main + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  }).then(r => r.json())
  const say = message => post('/mcp', {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'say', arguments: { book_id: id, message } },
  })
  const quote = '乙第020段开头'
  const list = Array.from({ length: 135 }, (_, i) => ({
    id: 'old-' + i, at: new Date().toISOString(), role: i % 2 ? 'user' : 'claude',
    section: 1, text: i === 131 ? '再看乙第020段的制度。' : i === 3 ? '当时有哪些变化？' : '第' + i + '条讨论。' + '这里提到地方的行政制度。'.repeat(3),
    ...(i === 3 && { quote }),
  }))
  for (const phone of [false, true]) {
    const p = await mk()
    p.setDefaultTimeout(9000)
    await p.setViewport(phone ? { width: 375, height: 812, isMobile: true, hasTouch: true } : { width: 1280, height: 800 })
    let attempts = 0
    await p.setRequestInterception(true)
    p.on('request', r => {
      const path = new URL(r.url()).pathname
      if (path === B + '/messages') return r.respond({ contentType: 'application/json', body: JSON.stringify(list) })
      if (path === B + '/ask') {
        attempts++
        if (!phone && attempts === 1) return r.respond({ status: 503, body: '{}' })
      }
      r.continue()
    })
    const chat = phone ? '.sheet-body' : '#panel'
    const input = phone ? '.sheet .ask textarea' : '#chatInput'
    const cite = phone ? '.cite' : '.chat-cite'
    const send = phone ? '.sheet .send' : '#chatSend'
    const search = '.chat-tools input'
    const open = async () => {
      await p.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation)
      if (phone) await p.$eval('[data-key=chat]', b => b.click())
      await p.waitForSelector('.chat-tools:not([hidden]) input')
      await sleep(300)
    }
    await p.goto((phone ? base + '/m/' : main + '/') + 'reader.html?id=' + id + '&tab=chat')
    await open()
    assert.equal(await p.$$eval('[data-chat-row]', a => a.length), 60)
    await p.click('[data-chat-more=before]')
    assert.equal(await p.$$eval('[data-chat-row]', a => a.length), 120)
    await p.type(search, '乙第020')
    assert.equal(await p.$eval('.chat-tools span', e => e.textContent), '2/2')
    await p.click('[data-prev]')
    assert.equal(await p.$eval('.chat-hit', e => e.dataset.chatRow), '3')
    assert.equal(await p.$eval('.chat-match', el => el.textContent), '乙第020')
    assert(await p.$('[data-chat-row="4"]'))
    assert(await p.$eval('.chat-tools', e => e.scrollWidth <= e.clientWidth))
    const top = () => p.$eval(chat, el => el.scrollTop)
    const y = await top()
    await say('新的回答')
    await p.waitForSelector('[data-latest].fresh')
    assert(Math.abs(await top() - y) < 2)
    await shot(p, phone ? 'mobile' : 'desktop')
    await p.click('.chat-hit [data-follow]')
    await p.type(input, '和前一章有关吗？')
    await p.reload()
    await open()
    assert.equal(await p.$eval(input, e => e.value), '和前一章有关吗？')
    assert((await p.$eval(cite, e => e.textContent)).includes(quote))
    if (!phone) {
      await p.click(send)
      await p.waitForSelector('#chatSend:enabled')
      assert.equal(await p.$eval(input, e => e.value), '和前一章有关吗？')
    }
    await p.$eval(send, b => { b.click(); b.click() })
    await p.waitForFunction(sel => document.querySelector(sel).value === '', {}, input)
    assert.equal(attempts, phone ? 1 : 2)
    const last = (await (await fetch(main + B + '/messages')).json()).at(-1)
    assert.equal(last.quote, quote)
    assert.equal(last.section, 1)
    assert.equal(last.text, '和前一章有关吗？')
    assert.equal(await p.$eval(cite, e => e.hidden), true)
    await say('长回答开头。' + '这里提供另一种解释。'.repeat(260))
    await p.waitForFunction(() => Array.from(document.querySelectorAll('[data-chat-row]')).at(-1).textContent.includes('长回答开头'))
    const delta = await p.$eval(chat, el => el.querySelector('[data-chat-row]:last-of-type').getBoundingClientRect().top - el.getBoundingClientRect().top)
    assert(Math.abs(delta) < 30, '长回复从开头显示 ' + delta)
    await p.click('[data-latest]')
    assert(await p.$eval(chat, el => el.scrollHeight - el.clientHeight - el.scrollTop < 3))
    await p.type(search, '乙第020段开头')
    await p.click('.chat-hit button[data-chat-source]')
    await p.waitForFunction(() => document.querySelector('foliate-view').lastLocation.range.toString().includes('乙第020'))
    // 同一节每段都有这句话，定位到第 23 段，避免误跳到第一段。
    const cfi = await p.evaluate(() => {
      const view = document.querySelector('foliate-view')
      const doc = view.renderer.getContents().find(c => c.index === 1).doc
      const node = doc.querySelectorAll('p')[23].firstChild
      const range = doc.createRange()
      const i = node.data.indexOf('宋代的制度')
      range.setStart(node, i); range.setEnd(node, i + 5)
      return view.getCFI(1, range)
    })
    list.push({ id: 'repeated', role: 'user', quote: '宋代的制度', section: 1, cfi, at: new Date().toISOString() })
    await p.reload()
    await open()
    await p.click('[data-chat-row="135"] button[data-chat-source]')
    await p.waitForFunction(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents().find(c => c.index === 1)?.doc
      return doc?.getSelection().anchorNode?.parentElement?.textContent.startsWith('乙第023')
    })
    list.pop()
    await p.close()
    console.log('✓', phone ? '手机' : '桌面', '查找旧引文、保留上下文、草稿恢复、追问、长回复、回到原文')
  }
  const p = await mk()
  await post('/api/books/' + pdf.id + '/ask', { text: 'Where?', quote: 'Lighthouse', section: 1 })
  await p.goto(base + '/m/reader.html?id=' + pdf.id)
  await p.waitForSelector('.pdfViewer .page canvas')
  await p.$eval('[data-key=chat]', b => b.click())
  await p.waitForSelector('.msg-m button[data-chat-source]')
  await p.$eval('.msg-m button[data-chat-source]', b => b.click())
  await p.waitForFunction(() => document.getSelection().toString() === 'Lighthouse', {timeout: 5000})
  await p.close()
  console.log('✓ 手机 PDF 从对话返回并选中原文')
}
