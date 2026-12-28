// Synthetic data, local reader, fake CLIs. Never contacts a model.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { root } from '../server/config.js'
import { apiAllowed } from '../server/remote.js'
import { randomUUID } from 'node:crypto'

const port = 18752
const base = 'http://127.0.0.1:' + port
assert.equal(await fetch(base).then(() => true, () => false), false)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-guest-'))
const lib = path.join(work, 'bookshelf'), file = path.join(root, 'scripts/test-reader-rpc.mjs'), log = path.join(work, 'calls')
fs.mkdirSync(lib)
const quote = '信封完好，他却说昨天就拆开了。'
fs.writeFileSync(path.join(lib, 'letter.txt'), '第一章 初见\n' + quote.repeat(25))
fs.writeFileSync(path.join(work, 'settings.json'), JSON.stringify({ proactive: { chapterAnnotations: false }, reminders: { enabled: false } }))
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env,
    MOREAD_DATA_DIR: work, MOREAD_LIBRARY_DIR: lib, MOREAD_PORT: String(port),
    MOREAD_TEST_CODEX: file, MOREAD_TEST_PI: file, MOREAD_TEST_GUEST_LOG: log },
})
async function api(url, body, status = 200) {
  const r = await fetch(base + '/api/' + url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  const data = await r.json()
  assert.equal(r.status, status, JSON.stringify(data))
  return data
}
async function until(fn) {
  for (let n = 0; n < 200; n++) {
    const x = await fn()
    if (x) return x
    await wait(100)
  }
  throw Error('Timed out: ' + fn)
}
let browser
try {
  const book = await until(async () => (await api('books').catch(() => null))?.books.find(b => ['ready','embedding'].includes(b.status?.stage)))
  const b = 'books/' + book.id, anns = b + '/annotations'
  const { id } = await api(anns, { section: 0, quote, note: 'private note' })
  const current = async () => (await api(anns)).find(a => a.id === id)
  const url = anns + '/' + id + '/guests'
  assert.equal(apiAllowed('POST', '/api/' + url), true)
  assert.equal(apiAllowed('POST', '/api/guest-cards'), false)
  const enter = cardId => api(url, { action:'join', cardId })
  const leave = cardId => api(url, { action:'leave', cardId })
  const ask = async (cardId, question, count = 0) => {
    const s = await api(url)
    return { action: 'ask', cardId, question, count, jobId: randomUUID(),
      preview: { card: s.cards.find(c => c.id === cardId), quote, recent: count ? s.recent.slice(-count) : [] } }
  }
  const finish = async status => until(async () => (await api(url)).job?.status === status)
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(x => JSON.parse(x))
  await enter('codex')
  await enter('pi')
  const first = await ask('codex','找出矛盾')
  await api(url, first)
  await api(url, first)
  await finish('done')
  await api(url, await ask('pi','独立判断'))
  await finish('done')
  await api(url, await ask('codex','你同意吗',1))
  await finish('done')
  assert.equal(calls().length,3)
  assert.deepEqual(calls().map(x => x.recent), [[], [], [{ name:'Pi', text:'fixture-pi' }]])
  assert.ok(!JSON.stringify(calls()).includes('private note'))
  assert.deepEqual((await current()).replies.filter(r => r.by).map(r => r.by), ['codex','pi','codex'])
  assert.deepEqual(await api('inbox/pending'), [])
  console.log('✓ two seats, preview scope, duplicate request, no inbox delivery')
  const card = await api('guest-cards', { backend:'codex', model:'same-model', name:'小满', role:'核对时间' })
  await api(url, {action:'join',cardId:card.id}, 409)
  await leave('pi')
  await enter(card.id)
  await api(url, await ask(card.id, 'slow'))
  await api(url, await ask('codex','busy'),409)
  await until(() => calls().length === 4)
  await leave(card.id)
  await wait(1150)
  assert.equal((await current()).replies.length,6)
  await enter(card.id)
  await api(url, await ask(card.id,'fail'))
  await finish('failed')
  assert.equal((await current()).replies.length,6)
  await api(url, await ask(card.id,'重试',4))
  await finish('done')
  const old = await ask(card.id,'stale')
  await api('guest-cards',{...card, name:'阿澄'})
  await api(url,old,409)
  await api('settings',{companion:{hidden:['codex']}})
  assert.ok(!(await api(url)).cards.some(c => c.id === card.id))
  await api(url,old,409)
  const reply = (await current()).replies.at(-1)
  assert.equal(reply.participant.name,'小满')
  assert.equal(reply.participant.role,'核对时间')
  assert.equal(reply.model,'fixture-gpt')
  assert.equal(calls().at(-1).recent.length,4)
  assert.ok((await (await fetch(base + '/api/' + b + '/export.md')).text()).includes('小满'))
  await api('settings',{companion:{hidden:[]}})
  console.log('✓ busy, leave, no late answer, retry, stale and hidden cards, snapshot export')

  browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless:true})
  const errors = []
  for (const mobile of [false,true]) {
    const p = await browser.newPage()
    p.setDefaultTimeout(10000)
    p.on('pageerror', e => errors.push(e.message))
    await p.setViewport(mobile ? {width:360,height:740,isMobile:true,hasTouch:true} : {width:1360,height:880})
    await p.evaluateOnNewDocument(() => localStorage.setItem('moread.lang','zh-CN'))
    await p.goto(base + (mobile ? '/m' : '') + '/reader.html?id=' + book.id)
    // Marking an annotation as seen can replace the card just before the click.
    const click = s => p.locator(s).click()
    if (mobile) {
      await p.waitForFunction(() => document.querySelector('#wait').hidden)
      await p.evaluate(() => document.querySelector('#rd').classList.add('menu'))
      await wait(400)
      await click('[data-key=ann]')
      await click('.sheet .li[data-ann]')
    } else {
      await click('#tabs [data-tab=ann]')
      await click('#panel [data-expandall]')
    }
    await click('[data-guests]')
    await p.waitForSelector('[data-count]')
    if (mobile) await click('[data-pick][aria-pressed=false]')
    await p.select('[data-count]', '4')
    await click('[data-pick="' + card.id + '"]')
    assert.equal(await p.$eval('[data-count]', el => el.value), '0')
    if (!mobile) {
      await click('[data-copy]')
      await p.type('.guest-dialog [name=name]', '小满')
      await p.$eval('.guest-dialog [name=role]', el => { el.value = '找出其他可能的解释' })
      await click('.guest-dialog form .guest-submit')
      await click('[data-leave=codex]')
      await p.waitForSelector('[data-list]')
      await p.select('[data-list]', (await api(url)).cards.find(c => c.name === '小满').id)
      await click('[data-join]')
      await p.waitForFunction(() => document.querySelector('[data-ask]')?.textContent.includes('小满'))
    } else assert.equal(await p.$('[data-new]'), null)
    if (!mobile) {
      await p.type('[data-question]', 'slow')
      await click('[data-ask]')
      await click('[data-stop]')
      await p.waitForSelector('[data-question]')
      assert.equal(await p.$eval('[data-question]', el => el.value), 'slow')
      await p.$eval('[data-question]', el => { el.value = ''; el.dispatchEvent(new Event('input')) })
    }
    await p.select('[data-count]','1')
    const question = mobile ? '信里还有什么时间线索？' : '他还有可能说了实话吗？'
    await p.type('[data-question]',question)
    assert.ok(await p.$eval('.guest-dialog',e => e.scrollWidth <= e.clientWidth))
    if (process.argv[2]) await (await p.$('.guest-dialog')).screenshot({path:path.join(process.argv[2],mobile ? 'guest-mobile.png' : 'guest-desktop.png')})
    await click('[data-ask]')
    await p.waitForSelector('.guest-dialog',{hidden:true})
    await p.waitForFunction((m,q) => document.querySelector(m ? '.sheet' : '#panel').innerText.includes(q),{},mobile,question)
    assert.equal(calls().at(-1).name,mobile ? '阿澄' : '小满')
    assert.equal(calls().at(-1).role,mobile ? '核对时间' : '找出其他可能的解释')
    console.log('✓',mobile ? 'mobile 360px' : 'desktop', 'invite, preview, submit and live reply')
    if (!mobile) {
      await click('[data-cardmore]')
      await click('#popover [data-guests]')
      await click('[data-close]')
      assert.ok(await p.$eval('#popover', el => !el.hidden))
    }
    await p.close()
  }
  assert.deepEqual(errors,[])
  await api(anns + '/' + id + '/replies', { text: 'ordinary early question' })
  await api(url, await ask(card.id, 'later-guest-question'))
  await finish('done')
  const pending = JSON.stringify(await api('inbox/pending'))
  assert.ok(pending.includes('ordinary early question') && !pending.includes('later-guest-question'))
  console.log('✓ delayed regular reply excludes subsequent guest turns')
} finally {
  await browser?.close()
  server.kill()
  await wait(500)
  fs.rmSync(work,{force:true,recursive:true,maxRetries:4})
}
