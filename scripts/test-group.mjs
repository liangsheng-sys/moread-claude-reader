// Local reader, mock CLI protocols, temporary books, two independent Pi profiles.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { readerMcp } from '../server/reader-rpc.js'

const file = fileURLToPath(import.meta.url)
const root = path.dirname(path.dirname(file))
const mock = process.argv[2]
const send = o => console.log(JSON.stringify(o))

async function emulate() {
  const pi = mock === 'pi'
  let seq = 0
  if (mock === 'claude') {
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    send({ result:'Claude-' + JSON.parse(text.split('\n').at(-1)).previous.length })
    return
  }
  for await (const line of createInterface({input:process.stdin})) {
    const r = JSON.parse(line)
    if (r.event === 'user') {
      send({event:'result', result:{ status:'SUCCESS', response:'Gemini-' + JSON.parse(r.message.content.split('\n').at(-1)).previous.length }})
      break
    }
    const ok = data => send(pi ? {type:'response',id:r.id,success:true,data} : {id:r.id,result:data})
    if (r.method === 'initialize') ok({})
    if (r.method === 'thread/start') ok({thread:{id:'test'}, model:'codex-test'})
    if (r.type === 'get_state') ok({model:{id:'test-pi'}})
    if (r.method === 'turn/start' || r.type === 'prompt') {
      ok({})
      const input = JSON.parse(pi ? r.message : r.params.input[0].text)
      const n = ++seq
      fs.appendFileSync(process.env.MOREAD_TEST_CALLS, JSON.stringify({
        ...input, n, pid:process.pid, dir: pi && process.env.PI_CODING_AGENT_DIR,
        model:pi && process.argv[process.argv.indexOf('--model') + 1],
      }) + '\n')
      if (input.name === 'A' && input.question === 'slow') await wait(900)
      if (input.name === 'B' && input.question === 'fail') process.exit(2)
      const text = input.name + '-' + n + (input.question === 'loop' ? '\n@' + (input.name === 'B' ? 'A' : 'B') : '')
      if (pi) {
        send({type:'message_end',message:{role:'assistant',content:[{type:'text',text}]}})
        send({type:'agent_settled'})
      } else {
        send({method:'item/completed',params:{threadId:'test',item:{type:'agentMessage',text}}})
        send({method:'turn/completed',params:{threadId:'test',turn:{status:'completed'}}})
      }
    }
  }
}
if (process.env.MOREAD_TEST_CALLS && mock) { await emulate(); process.exit(0) }

const port = 18754, origin = 'http://127.0.0.1:' + port
assert.equal(await fetch(origin).then(()=>true,()=>false), false)
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'moread-group-'))
const library = path.join(dir,'bookshelf'), calls = path.join(dir,'calls')
const profiles = { One:path.join(dir,'one'), Two:path.join(dir,'two') }
for (const d of [library, ...Object.values(profiles)]) fs.mkdirSync(d)
for (const t of ['letter','city']) fs.writeFileSync(path.join(library, t+'.txt'), '第一章\n' + t.repeat(120))
fs.writeFileSync(calls,'')
fs.writeFileSync(path.join(dir,'settings.json'), JSON.stringify({ reminders:{enabled:false}, proactive:{chapterAnnotations:false}, update:{autoCheck:false} }))
const fakeClaude = path.join(dir, process.platform === 'win32' ? 'claude.cmd' : 'claude')
fs.writeFileSync(fakeClaude, process.platform === 'win32'
  ? '@echo off\r\nchcp 65001 >nul\r\n"' + process.execPath + '" "' + file + '" claude %*\r\n'
  : '#!/bin/sh\nexec "' + process.execPath + '" "' + file + '" claude "$@"\n',{mode:0o700})
const env = { ...process.env, MOREAD_DATA_DIR:dir, MOREAD_LIBRARY_DIR:library, MOREAD_PORT:String(port), MOREAD_TEST_CALLS:calls,
  MOREAD_TEST_PI:file, MOREAD_TEST_CODEX:file, MOREAD_TEST_PI_PROFILES:JSON.stringify(profiles),
  MOREAD_TEST_CLAUDE:fakeClaude, MOREAD_TEST_AGY:file, MOREAD_AGY_WORKSPACE:dir }
const start = () => spawn(process.execPath,['server/index.js'],{cwd:root, env, windowsHide:true, stdio:['ignore','ignore','inherit']})
let server = start()
const api = async (url,body,code=200) => {
  const r = await fetch(origin+'/api/'+url,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
  const data = await r.json()
  assert.equal(r.status,code,JSON.stringify(data))
  return data
}
async function until(fn) {
  for (let n=0;n<240;n++) {
    const v = await fn()
    if (v) return v
    await wait(90)
  }
  throw Error('Timeout: '+fn+' '+JSON.stringify((await api('group')).members))
}
const rows = () => fs.readFileSync(calls,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s))
const join = async id => (await api('group',{action:'join',card:(await api('group')).cards.find(c=>c.id===id)})).members.at(-1)
const leave = m => api('group',{action:'leave',id:m.id})
const channel = async backend => {
  const ctl = new AbortController()
  const r = await fetch(origin+'/api/events?client=channel&backend='+backend,{signal:ctl.signal})
  assert.ok(r.ok)
  void r.body.pipeTo(new WritableStream()).catch(() => {})
  return ctl
}
let chrome, claude, gemini
try {
  const books = await until(async()=> (await api('books').catch(()=>null))?.books.filter(b=>b.sectionCount).length===2 && (await api('books')).books)
  const b = 'books/' + books[0].id
  const ask = text => api(b+'/ask',{text,section:0,quote:'A letter'})
  const replies = async () => (await api(b+'/messages')).filter(m=>m.participant)
  const count = n => until(async()=> (await replies()).length===n)
  for (const [name, profile] of [['A','One'],['B','Two']]) {
    await api('guest-cards',{name,backend:'pi',profile,model:'provider/model',role:name+' style'})
  }
  const [a,bb] = (await api('group')).cards.filter(c=>c.profile)
  await api('group',{action:'join',card:{...a,profile:'Two'}},409)
  const A = await join(a.id)
  await ask('first')
  await count(1)
  let B = await join(bb.id)
  await ask('second')
  await count(3)
  const [first, second, third] = rows()
  assert.equal(first.pid,second.pid)
  assert.notEqual(first.pid,third.pid)
  assert.equal(first.dir,profiles.One)
  assert.equal(third.dir,profiles.Two)
  assert.equal(third.model,'provider/model')
  assert.equal(third.n,1)
  assert.deepEqual(second.previous,[])
  assert.deepEqual(third.previous,[])
  assert.equal(third.primer,undefined)
  assert.deepEqual(third.replies,[{name:'A',text:'A-2'}])
  await ask('@B only')
  await count(4)
  assert.equal(rows().at(-1).name,'B')
  assert.deepEqual(await api('inbox/pending'),[])
  await ask('loop')
  await count(8)
  assert.deepEqual(rows().at(-4).previous, [
    [{name:'B',text:'B-1'}],
    [{reader:true,text:'@B only',quote:'A letter'},{name:'B',text:'B-2'}],
  ])
  assert.deepEqual(rows().at(-3).previous,[])
  assert.deepEqual(rows().at(-2).previous,[])
  assert.deepEqual(rows().at(-2).replies,[{name:'B',text:'B-3\n@A'}])
  assert.deepEqual(rows().slice(-4).map(r=>r.name),['A','B','A','B'])
  console.log('✓ independent Pi profiles, retained sessions, join, targeted reply and bounded cross-talk')
  await ask('slow')
  await until(()=>rows().at(-1)?.question==='slow')
  await leave(A)
  const C = await join('codex')
  await count(9)
  await wait(1000)
  assert.equal((await replies()).length,9)
  assert.equal((await replies()).at(-1).participant.name,'B')
  await ask('fail')
  await count(10)
  assert.equal((await replies()).at(-1).participant.name,'Codex')
  assert.deepEqual(rows().at(-1).previous,[])
  const ann = await api(b+'/annotations',{quote:'note',section:0})
  await api(b+'/annotations/'+ann.id+'/replies',{text:'retry'})
  const thread = await until(async()=> {
    const [x] = await api(b+'/annotations')
    return x.replies.length===3 && x.replies
  })
  assert.deepEqual(thread.slice(1).map(r=>r.participant.name),['B','Codex'])
  assert.equal(rows().at(-2).previous.at(-1).at(-1).text,'Codex-1')
  assert.equal(rows().at(-2).previous.flat().some(x=>x.text==='first'),false)
  await api('books/'+books[1].id+'/ask',{text:'another book',section:0})
  await until(()=>rows().at(-1).name==='Codex' && rows().at(-1).question==='another book')
  assert.deepEqual(rows().slice(-2).map(r=>r.n),[1,1])
  assert.deepEqual(rows().slice(-2).map(r=>r.previous),[[],[]])
  console.log('✓ leave during turn, newcomer waits, failure isolated, continuing annotations and book isolation')
  await leave(B)
  await leave(C)
  await ask('@A gone')
  assert.deepEqual(await api('inbox/pending'),[])
  const G = await join('agy'), CL = await join('claude')
  await api(b+'/ask',{text:'offline message',section:0,audience:[{id:B.id,name:'B'}]})
  await ask('first history')
  await count(12)
  await ask('second history')
  await count(14)
  assert.deepEqual((await replies()).slice(-4).map(m=>m.text),['Gemini-0','Claude-0','Gemini-1','Claude-1'])
  await leave(G)
  await leave(CL)
  console.log('✓ standalone Gemini + Claude with per-member discussion history')

  claude = await channel('claude')
  B = await join(bb.id)
  async function answer(who) {
    const [item] = await until(async()=>{ const items = await api('inbox/pending?as='+who); return items.length && items })
    await api('inbox/ack',{ids:[item.id],as:who})
    const r = await readerMcp(origin+'/mcp?as='+who,'say',{book_id:books[0].id,message:'base '+who})
    assert.ok(!r.isError,JSON.stringify(r))
    await api('companion/status',{backend:who,idle:true})
  }
  await ask('solo plus')
  await answer('claude')
  await count(15)
  assert.equal(rows().at(-1).replies[0].text,'base claude')
  await api('settings',{companion:{duo:{enabled:true}}})
  gemini = await channel('agy')
  await ask('duo plus')
  for (let n=0;n<2;n++) {
    const who = await until(async()=> (await api('inbox/pending?as=claude')).length ? 'claude' : (await api('inbox/pending?as=agy')).length ? 'agy' : null)
    await answer(who)
  }
  await count(16)
  assert.equal(rows().at(-1).replies.length,2)
  await ask('@B only again')
  await count(17)
  assert.deepEqual(await api('inbox/pending?as=claude'),[])
  assert.deepEqual(await api('inbox/pending?as=agy'),[])
  console.log('✓ joining a running single and dual table, reading both answers, @ bypasses original companions')

  const {default:puppeteer} = await import('puppeteer-core')
  chrome = await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  const p = await chrome.newPage()
  const errors = []
  p.on('pageerror', e=>errors.push(e.message))
  p.setDefaultTimeout(9000)
  await p.setViewport({width:1300,height:880})
  await p.goto(origin+'/reader.html?tab=chat&id='+books[0].id)
  await p.waitForFunction(()=>document.querySelector('[data-group]').textContent.includes('B'))
  const click = selector => p.locator(selector).click()
  await p.waitForSelector('#presence .dot-status')
  await click('[data-group]')
  await p.waitForSelector('[data-choose]')
  await p.select('[data-choose]',a.id)
  await click('[data-add-member]')
  await p.waitForFunction(()=>document.querySelectorAll('[data-remove-member]').length===2)
  await click('.guest-dialog [data-close]')
  await p.waitForFunction(()=>document.querySelector('[data-group]').textContent.includes('A'))
  await click('#chatInput')
  await p.type('#chatInput','@')
  assert.deepEqual(await p.$$eval('.mention-menu button',els=>els.map(e=>e.textContent)),['@Claude','@Gemini','@B','@A'])
  await click('.mention-menu button:last-child')
  assert.equal(await p.$eval('#chatInput',e=>e.value),'@A ')
  await p.type('#chatInput','hello')
  await click('#chatSend')
  await count(18)
  await p.waitForFunction(()=>document.querySelector('#panel').innerText.includes('A-1'))
  assert.equal(rows().at(-1).question,'@A hello')
  assert.equal(rows().at(-1).n,1)
  await click('[data-group]')
  await click('[data-remove-member="'+B.id+'"]')
  await until(async()=> (await api('group')).members.length===1)
  await p.waitForFunction(()=>document.querySelectorAll('[data-remove-member]').length===1)
  await click('.guest-dialog [data-new]')
  await p.type('.guest-dialog [name=name]','Third')
  await p.select('.guest-dialog [name=backend]','pi')
  await p.waitForSelector('.guest-dialog [name=profile] option[value=One]')
  await p.select('.guest-dialog [name=profile]','One')
  await p.type('.guest-dialog [name=model]','provider/model')
  await click('.guest-dialog form .guest-submit')
  await p.waitForSelector('[data-add-member]')
  await click('[data-add-member]')
  await until(async()=> (await api('group')).members.length===2)
  await ask('@Third new profile')
  await count(19)
  assert.equal(rows().at(-1).dir,profiles.One)
  assert.equal(rows().at(-1).name,'Third')
  assert.equal(rows().at(-1).primer,undefined)
  const url = 'group?book='+books[0].id
  const old = (await api(url)).members.find(m=>m.card.name==='Third')
  const previous = (await api(url)).recent
  assert.equal(previous.at(-1).text,'Third-1')
  await ask('@A check')
  await count(20)
  assert.equal(rows().at(-1).previous.at(-1).at(-1).text,'Third-1')
  await api(url,{action:'join',card:bb,replace:old.id,preview:previous},409)
  assert.ok((await api(url)).members.some(m=>m.id===old.id))
  await click('.guest-dialog [data-close]')
  await click('[data-group]')
  await p.waitForSelector('[data-choose]')
  await p.select('[data-choose]',bb.id)
  await p.select('[data-replace]',old.id)
  const excerpts = (await api(url)).recent
  assert.equal(await p.$$eval('[data-excerpts] > div',els=>els.length),excerpts.length)
  await p.select('[data-catchup]','4')
  assert.equal(await p.$$eval('[data-excerpts] > div',els=>els.length),4)
  await p.select('[data-catchup]','0')
  assert.equal(await p.$eval('[data-excerpts]',el=>el.hidden),true)
  await p.select('[data-catchup]',String(excerpts.length))
  await click('[data-add-member]')
  await until(async()=> (await api(url)).members.some(m=>m.card.name==='B'))
  assert.deepEqual((await api(url)).members.map(m=>m.card.name),['A','B'])
  await ask('@B take over')
  await count(21)
  assert.equal(rows().at(-1).dir,profiles.Two)
  assert.deepEqual(rows().at(-1).primer,excerpts)
  assert.deepEqual(rows().at(-1).previous,[])
  await ask('@B continue')
  await count(22)
  assert.equal(rows().at(-1).primer,undefined)
  assert.deepEqual(rows().at(-1).previous,[])
  console.log('✓ shared missed turns, explicit handoff, stale preview refused, primer only once')
  assert.deepEqual(errors,[])
  console.log('✓ desktop persistent invite, mention menu, submit, leave and Pi profile editor')
  await chrome.close()
  chrome = null
  claude.abort()
  gemini.abort()
  const exited = new Promise(resolve=>server.once('exit',resolve))
  await api('shutdown',{})
  await exited
  server = start()
  await until(async()=> (await api('books').catch(()=>null))?.books.length===2)
  await ask('@B after restart')
  await count(23)
  const restored = rows().at(-1)
  assert.equal(restored.n,1)
  assert.deepEqual(restored.primer,excerpts)
  assert.deepEqual(restored.previous.flat().map(x=>x.text),['@B take over','B-1','@B continue','B-2'])
  await ask('@B once more')
  await count(24)
  assert.deepEqual(rows().at(-1).previous,[])
  assert.equal(rows().at(-1).primer,undefined)
  console.log('✓ roster, book and participant scope restored after restart, no repeated context')
} catch (err) {
  if (chrome) console.error(await (await chrome.pages()).at(-1).evaluate(()=>document.body.innerText.slice(-780)))
  throw err
} finally {
  claude?.abort()
  gemini?.abort()
  await chrome?.close()
  server.kill()
  await wait(700)
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
