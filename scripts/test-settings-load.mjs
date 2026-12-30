// Delay auxiliary calls while the actual settings and library pages are interactive.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { root } from '../server/config.js'

const port = Number(process.env.MOREAD_TEST_PORT || 18749)
const base = 'http://127.0.0.1:'+port
assert(port !== 8848 && port > 1024)
assert.equal(await fetch(base).then(()=>true,()=>false),false)
const work=fs.mkdtempSync(path.join(os.tmpdir(),'cc-settings-'))
const library=path.join(work,'bookshelf')
fs.mkdirSync(library)
fs.writeFileSync(path.join(work,'settings.json'),JSON.stringify({
  companion:{backend:'agy',agyModel:'custom-installed-model'},
}))
const child=spawn(process.execPath,['server/index.js'],{
  windowsHide:true,cwd:root,stdio:'ignore',
  env:{...process.env,MOREAD_DATA_DIR:work,MOREAD_LIBRARY_DIR:library,MOREAD_PORT:String(port),MOREAD_TEST_AGY:process.execPath},
})
let browser
try {
  for (let n=0;n<120;n++) {
    if (await fetch(base+'/api/settings').then(r=>r.ok,()=>false)) break
    await wait(150)
  }
  browser=await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.evaluateOnNewDocument(()=>{
    localStorage.setItem('moread.lang','zh-CN')
    localStorage.setItem('moread.ai','agy')
    localStorage.setItem('moread.aiDef','agy')
  })
  const hold=new Map()
  let online=false, stops=0, mac=false
  await page.setRequestInterception(true)
  const json=(r,x)=>r.respond({status:200,contentType:'application/json',body:JSON.stringify(x)})
  page.on('request',async r=>{
    const p=new URL(r.url()).pathname
    if (mac && p==='/api/settings' && r.method()==='GET') return json(r,{...await (await fetch(base+p)).json(),platform:'darwin',phoneConnector:false})
    if (['/api/agy/models','/api/memories','/api/styles'].includes(p)) { hold.set(p,r); return }
    if (p==='/api/status' && online) return json(r,{canLaunch:true,online:true,ai:'codex',backend:'codex',defaultBackend:'agy'})
    if (p==='/api/companion/stop') { stops++; online=false; return json(r,{ok:true}) }
    return r.continue()
  })
  const start=Date.now()
  await page.goto(base+'/settings.html#s-companion',{waitUntil:'domcontentloaded'})
  const backend='[data-path="companion.backend"]', field='[data-path="companion.codexModel"]'
  await page.waitForSelector(backend,{timeout:6000})
  assert.ok(await page.$('[data-path="remote.enabled"]'))
  assert.deepEqual(await page.$$eval(backend+' option',els=>els.map(e=>e.value)),['claude','agy','codex','pi'])
  await page.waitForSelector('[data-path="companion.agyModel"]')
  const first=Date.now()-start
  const daily = '[data-path="proactive.dailyEventMax"]'
  assert.equal(await page.$$(daily).then(nodes=>nodes.length),1)
  const defaults=await page.evaluate(()=>({density:document.querySelector('[data-path="proactive.density"]').value,max:document.querySelector('[data-path="proactive.maxPerUnit"]').value,segment:document.querySelector('[data-path="proactive.segmentPages"]').value,daily:document.querySelector('[data-path="proactive.dailyMax"]').value,events:document.querySelector('[data-path="proactive.dailyEventMax"]').value}))
  assert.deepEqual(defaults,{density:'10',max:'40',segment:'10',daily:'300',events:'200'})
  assert.deepEqual(await page.$$eval('#s-proactive [data-path]',nodes=>nodes.slice(0,3).map(n=>n.dataset.path)),
    ['proactive.dailyMax','proactive.dailyEventMax','proactive.chapterAnnotations'])
  for (const width of [390,1280]) {
    await page.setViewport({width,height:900})
    const rows=await page.$$eval('.daily-limits .row',nodes=>nodes.map(n=>({top:n.offsetTop,overflow:n.scrollWidth-n.clientWidth})))
    assert.equal(rows.length,2)
    assert(rows.every(row=>row.overflow<=1))
    assert.equal(rows[0].top===rows[1].top,width===1280)
  }
  const changed=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST')
  await page.$eval(daily,el=>{el.value='9';el.dispatchEvent(new Event('change',{bubbles:true}))})
  assert.equal((await (await changed).json()).quota.eventMax,9)
  await page.waitForFunction(s=>document.querySelector(s)?.defaultValue==='9',{},daily)
  const setting='[data-path="companion.showModel"]'
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST')
  await page.$eval(setting,el=>el.click())
  await saved
  await page.waitForFunction(selector=>!document.querySelector(selector).checked,{},setting)
  await page.type(field,'gpt-demo')
  assert.equal(hold.size,3)
  await wait(10000)
  await json(hold.get('/api/agy/models'),{installed:true,models:[{id:'late-model'}]})
  await json(hold.get('/api/memories'),{memories:[],deleted:[],coreMax:8})
  await json(hold.get('/api/styles'),{styles:[],none:'none'})
  await page.waitForSelector('option[value="late-model"]')
  assert.ok(await page.$eval(field,el=>document.activeElement===el && el.value==='gpt-demo'))
  assert.equal(await page.$eval('[data-path="companion.agyModel"]',el=>el.value),'custom-installed-model')
  const api=async()=> (await (await fetch(base+'/api/settings')).json()).settings.companion
  assert.equal((await api()).showModel,false)
  console.log('✓ interactive in '+first+' ms, saved during 10s delay, model list preserved focus and edits')
  await page.keyboard.press('Tab')
  await page.waitForFunction(async()=> (await (await fetch('/api/settings')).json()).settings.companion.codexModel==='gpt-demo')
  const pinned=await fetch(base+'/api/tag-suggest/prefs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({backend:'pi'})})
  assert.equal((await pinned.json()).defaultBackend,'pi')
  await fetch(base+'/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({companion:{hidden:['pi']}})})
  await page.goto(base+'/',{waitUntil:'domcontentloaded'})
  await page.waitForSelector('.launch-caret',{visible:true})
  await page.click('.launch-caret')
  const menu=await page.$$eval('.launch-menu button',els=>els.map(e=>e.textContent).join('/'))
  assert.ok(menu.includes('Codex')&&!menu.includes('Pi'),menu)
  await page.keyboard.press('Escape')
  await page.click('#tagAiBtn')
  await page.waitForSelector('#tgResetBackend')
  assert.equal(await page.$eval('#tgPin',el=>el.checked),false)
  const updatePrefs=async selector=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/tag-suggest/prefs'),{timeout:8000}),
      page.$eval(selector,el=>el.click()),
    ])
    return response.json()
  }
  assert.equal((await updatePrefs('#tgResetBackend')).pinned,false)
  await page.waitForFunction(()=>!document.querySelector('#tgResetBackend'))
  await page.select('#tgBackend','codex')
  assert.equal((await updatePrefs('#tgPin')).defaultBackend,'codex')
  assert.equal((await api()).backend,'agy')
  console.log('✓ paused library preference reset and new choice without changing companion')
  online=true
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('.companion-stop',{visible:true})
  await page.click('.companion-stop')
  await page.waitForSelector('.launch-caret',{visible:true})
  assert.equal(stops,1)
  assert.deepEqual(errors,[])
  console.log('✓ backend visibility, desktop stop and return to launcher')
  mac=true
  await page.goto(base+'/settings.html',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.querySelector('#s-remind')?.textContent.includes('访达'))
  assert.match(await page.$eval('#s-phone',el=>el.textContent),/连接程序尚未发布/)
  assert.equal(await page.$('[data-path="remote.enabled"],[data-path="remote.wake"],[data-autostart],[data-path="reminders.enabled"]'), null)
  await page.goto(base+'/',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.querySelector('#libPath')?.textContent.trim())
  await page.click('#addBtn')
  await page.waitForSelector('#addPick')
  const [chooser]=await Promise.all([page.waitForFileChooser({timeout:5000}),page.click('#addPick')])
  const book=path.join(work,'添加 新书.txt')
  fs.writeFileSync(book,'第一章 海岸\n远处的灯塔亮了。'.repeat(12))
  await chooser.accept([book])
  await page.waitForSelector('#selBtn',{visible:true,timeout:15000})
  assert.equal(fs.readFileSync(path.join(library,path.basename(book)),'utf8'),fs.readFileSync(book,'utf8'))
  await page.click('#addClose')
  await page.click('#selBtn')
  await page.waitForSelector('[data-bulk="move"]')
  assert.equal(await page.$('[data-bulk="trash"]'), null)
  await page.click('[data-bulk="exit"]')
  assert.deepEqual(errors,[])
  console.log('✓ simulated macOS settings, bulk controls and browser file picker')
  await page.click('#openLook')
  const dialog = '#deviceStyle'
  const size = dialog+' .fontRows > div:nth-child(2) select:nth-of-type(2)'
  await page.waitForSelector(size)
  await page.select(size,'24')
  await page.select(dialog+' [data-key=width]','400')
  await page.click(dialog+' [data-key=left]')
  await page.click(dialog+' [data-save]')
  await page.waitForSelector(dialog,{hidden:true})
  const look = device => page.evaluate(d=>JSON.parse(localStorage.getItem('moread.look.'+d)),device)
  assert.equal((await look('desktop')).book.size,'24')
  await page.setViewport({width:390,height:800})
  await page.goto(base+'/m/')
  await page.click('#openLook')
  await page.waitForSelector(size)
  assert.equal(await page.$eval(size,e=>e.value),'')
  await page.select(size,'18')
  await page.select(dialog+' [data-key=tap]','35')
  await page.click(dialog+' [data-save]')
  await page.waitForSelector(dialog,{hidden:true})
  assert.equal((await look('phone')).tap,'35')
  await page.setViewport({width:1280,height:900})
  await page.goto(base+'/')
  await page.click('#openLook')
  await page.waitForSelector(size)
  assert.equal(await page.$eval(size,e=>e.value),'24')
  await page.click(dialog+' [data-default]')
  assert.equal(await page.$eval(size,e=>e.value),'')
  await page.click(dialog+' [data-cancel]')
  await page.waitForSelector(dialog,{hidden:true})
  await page.click('#openLook')
  assert.equal(await page.$eval(size,e=>e.value),'24')
  await page.click(dialog+' [data-default]')
  await page.click(dialog+' [data-save]')
  assert.deepEqual(await look('desktop'),{})
  assert.equal((await look('phone')).book.size,'18')
  assert.deepEqual(errors,[])
  console.log('✓ device-specific fonts, sidebar, phone tap zones, cancel and reset')
} catch (err) {
  console.error(err)
  throw err
} finally {
  await browser?.close()
  child.kill()
  await wait(400)
  fs.rmSync(work,{recursive:true,force:true,maxRetries:4})
}
