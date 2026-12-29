// node scripts/test-comic.mjs [可选的本地 CBR 文件]。只在临时书库和数据目录中运行。
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { zipSync } from 'fflate'
import puppeteer from 'puppeteer-core'
import { comicImages } from '../server/comic.js'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'comic-check-'))
const lib = path.join(tmp,'lib')
fs.mkdirSync(lib)
const port = 19392, url = 'http://127.0.0.1:' + port
const server = spawn(process.execPath,['server/index.js'],{stdio:'inherit',windowsHide:true,env:{...process.env,MOREAD_PORT:String(port),MOREAD_LIBRARY_DIR:lib,MOREAD_DATA_DIR:path.join(tmp,'data'),MOREAD_TEST_ADD_GRACE:'20'}})
let browser
try {
  browser = await puppeteer.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', e => { console.error(e); errors.push(e.message) })
  await p.setViewport({width:1450,height:900})
  const png = await p.evaluate(() => Array.from({length:10},(_,i)=>{
    const c=document.createElement('canvas');c.width=450;c.height=780
    const ctx=c.getContext('2d');ctx.fillStyle='#abcdef';ctx.fillRect(0,0,450,780)
    ctx.font='72px sans-serif';ctx.fillStyle='#112233';ctx.fillText(String(i+1),90,140)
    return c.toDataURL().split(',')[1]
  }))
  const input = process.argv[2]
  const file = path.join(tmp,'test.cbz')
  const data = Object.fromEntries(png.map((b,i)=>[(i+1)+'.png',Buffer.from(b,'base64')]).reverse())
  for(const invalid of [{'../1.png':data['1.png']},{'1.zip':data['1.png']},{'foo.txt':new Uint8Array()},{'bad.jpg':new Uint8Array(10)}]) {
    fs.writeFileSync(file,zipSync(invalid))
    await assert.rejects(comicImages(file))
  }
  fs.writeFileSync(file,zipSync(data))
  const images = await comicImages(file)
  for(let i=0;i<10;i++) assert(images[i].data.equals(data[(i+1)+'.png']))
  for(let i=0;i<100;i++){ if(await fetch(url+'/api/books').catch(()=>null)) break;await sleep(150) }
  const upload = body => fetch(url+'/api/library/upload?name=test.'+(input?'cbr':'cbz'),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body})
  const bad = await upload(Buffer.from('bad'))
  assert(!bad.ok)
  assert.deepEqual(fs.readdirSync(lib),[])
  const result = await upload(fs.readFileSync(input||file))
  assert(result.ok,await result.text())
  let book
  for(let i=0;i<150&&!book;i++){await sleep(250);book=(await (await fetch(url+'/api/books')).json()).books.find(b=>b.sectionCount)}
  assert(book)
  assert((await fetch(url+'/api/books/'+book.id+'/cover')).ok)
  console.log('PASS import',book.format,book.sectionCount)
  const go = async mobile => {
    await p.goto(url+(mobile?'/m':'')+'/reader.html?id='+book.id)
    if (mobile) {
      await p.waitForFunction(()=>window.moreadViewer || document.querySelector('#wait .primary-m'))
      if (await p.$('#wait .primary-m')) await p.click('#wait .primary-m')
    }
    await p.waitForFunction(()=>window.moreadViewer?.()?.visible().every(im=>im.naturalWidth))
  }
  const pos = () => p.evaluate(()=>moreadViewer().getPosition().section)
  await go(false)
  assert.equal(await pos(),0)
  await p.click('#display')
  await p.click('[data-key=layout][data-value=double]')
  await p.click('[data-key=direction][data-value=rtl]')
  await p.keyboard.press('Escape')
  assert.equal(await p.$$eval('#stage img',a=>a.length),1)
  await p.keyboard.press('ArrowLeft')
  assert.equal(await pos(),1)
  assert.equal(await p.evaluate(()=>moreadViewer().getPosition().spreadStart),1)
  await p.waitForFunction(()=>moreadViewer().visible().every(im=>im.naturalWidth))
  assert(await p.evaluate(()=>{const [a,b]=moreadViewer().visible();return a.x>b.x}))
  await p.click('#comicAsk')
  await p.waitForSelector('#panelPick img')
  await p.click('#panelPick [data-page="2"]')
  await p.waitForFunction(()=>document.querySelector('#panelPick img').naturalWidth)
  const r = await (await p.$('#panelPick img')).boundingBox()
  await p.mouse.move(r.x+30,r.y+30);await p.mouse.down();await p.mouse.move(r.x+120,r.y+120,{steps:4});await p.mouse.up()
  const crop = await p.evaluate(()=>{const im=document.querySelector('#panelPick img');return {w:im.width,h:im.height,source:im.naturalWidth,mark:im.nextElementSibling.style.width}})
  console.log(crop)
  assert(crop.mark)
  await p.click('#panelPick [data-use]')
  await p.waitForSelector('#chatStrip .th:not(.busy)')
  const width = await p.evaluate(()=>document.querySelector('#chatStrip img').naturalWidth)
  console.log('cropped width',width)
  assert(Math.abs(width - 90*crop.source/crop.w) <= 3)
  assert.deepEqual(await (await fetch(url+'/api/books/'+book.id+'/messages')).json(),[])
  await p.type('#chatInput','Which page?')
  await p.click('#chatSend')
  await p.waitForFunction(()=>document.querySelector('#chatStrip').hidden)
  const inbox = await (await fetch(url+'/api/inbox/pending?as=claude')).json()
  const ask = inbox.find(i => i.content.includes('Which page?'))
  assert(ask.content.includes('section=2') && ask.content.includes('第3页'))
  await p.click('#where')
  await p.waitForSelector('.jump-box input')
  await p.keyboard.type('5');await p.keyboard.press('Enter')
  assert.equal(await pos(),4)
  await sleep(1900);await go(false)
  assert.equal(await pos(),4)
  console.log('PASS spread, RTL, crop preview and resume')
  await p.setViewport({width:390,height:800,isMobile:true,hasTouch:true})
  await go(true)
  assert.equal(await pos(),4)
  await p.evaluate(()=>moreadViewer().goToFraction(1))
  await sleep(500)
  assert.equal(await pos(),book.sectionCount-1)
  assert(await p.evaluate(()=>document.querySelectorAll('#stage img[src]').length < 8))
  await p.evaluate(()=>moreadViewer().goTo(0))
  await sleep(350)
  assert.equal(await pos(),0)
  assert.deepEqual(errors,[])
  console.log('PASS mobile scroll and shared page')
  if (!input) {
    await p.goto('about:blank')
    const channel = await fetch(url+'/api/events?client=channel')
    const post = async (route, body) => {
      const res = await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(body)})
      assert(res.ok,route)
      return res.json()
    }
    const progress = (section, spreadStart) => post('/api/books/'+book.id+'/progress',{section,spreadStart,secEnd:true})
    const tasks = async () => (await (await fetch(url+'/api/inbox/pending?as=claude')).json()).filter(x=>x.meta.event==='chapter_complete')
    const call = async (name,args) => (await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{book_id:book.id,...args}}})).result
    await progress(0)
    await progress(1,1)
    assert.equal((await tasks()).length,0)
    await post('/api/settings',{proactive:{timing:'entry',sessionMemory:false}})
    await p.goto(url+'/settings.html#s-proactive')
    const interval = '[data-path="proactive.comicPages"]'
    await p.waitForSelector(interval)
    assert.equal(await p.$eval(interval,el=>el.value),'0')
    const saved = p.waitForResponse(r=>r.url()===url+'/api/settings' && r.request().method()==='POST')
    await p.$eval(interval,el=>{el.value='3';el.dispatchEvent(new Event('change',{bubbles:true}))})
    assert.equal((await (await saved).json()).settings.proactive.comicPages,3)
    await progress(0)
    await progress(2,0) // 非相邻的双页数据只计当前页
    assert.equal((await tasks()).length,0)
    await progress(1,1)
    const [task] = await tasks()
    assert.match(task.content,/第1–3页/)
    assert.match(task.content,/get_image/)
    const page = await call('get_image',{section:2})
    assert.equal(page.content[0].type,'image',page.content[0].text)
    assert.equal((await call('get_image',{section:9})).isError,true)
    const note = (section,quote) => call('add_annotation',{task_id:task.meta.task_id,section,quote,note:'读图测试'})
    assert((await note(2,'第2页')).isError)
    assert((await note(3,'第4页')).isError)
    const added = await note(2,'第3页')
    assert(!added.isError,added.content[0].text)
    assert((await note(2,'第3页')).isError)
    await progress(1,1)
    assert.equal((await tasks()).length,1)
    await progress(3,3)
    await progress(5,5)
    assert.equal((await tasks()).length,2)
    await progress(7,7)
    await progress(9)
    const all = await tasks()
    assert.equal(all.length,4)
    assert.match(all.at(-1).content,/第10页/)
    await progress(2)
    await channel.body.cancel()
    await p.setViewport({width:1450,height:900,isMobile:false,hasTouch:false})
    await go(false)
    await p.waitForSelector('.comic-notes button')
    await p.click('.comic-notes button')
    await p.waitForFunction(()=>document.body.innerText.includes('读图测试'))
    await p.setViewport({width:390,height:800,isMobile:true,hasTouch:true})
    await go(true)
    await p.waitForSelector('.comic-notes button',{timeout:5000})
    await p.click('.comic-notes button')
    await p.waitForFunction(()=>document.body.innerText.includes('读图测试'),{timeout:5000})
    assert.deepEqual(errors,[])
    console.log('PASS comic interval, image, page note, spread, reread and short last group')
  }
}finally{
  await browser?.close()
  server.kill()
  if (!server.exitCode) await sleep(750)
  fs.rmSync(tmp,{force:true,recursive:true,maxRetries:3})
}
