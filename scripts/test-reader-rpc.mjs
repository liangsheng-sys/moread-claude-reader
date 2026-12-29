// Both RPC protocols with a real reader, synthetic books and no paid calls.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { readerMcp } from '../server/reader-rpc.js'
const file = fileURLToPath(import.meta.url)
const root = path.dirname(path.dirname(file))

async function mock(k) {
  const send = obj => console.log(JSON.stringify(obj))
  if (process.env.MOREAD_TEST_GUEST_LOG && k === 'pi') assert.ok(process.argv.includes('--no-tools'))
  let n = 0
  for await (const line of createInterface({ input: process.stdin })) {
    const r = JSON.parse(line)
    const ok = data => send(k === 'pi' ? { type:'response', success:true, id:r.id, data } : { id:r.id, result:data })
    if (process.env.MOREAD_TEST_SIGNED_OUT === k) {
      assert.notEqual(path.resolve(process.cwd()), root)
      if (k === 'codex') send({id:r.id,error:{code:-1,message:'Login required'}})
      else ok({model:null})
      continue
    }
    if (r.method === 'initialize') ok({})
    if (r.method === 'thread/start') {
      assert.ok(r.params.isolatedDynamicTools && r.params.ephemeral)
      assert.deepEqual(r.params.environments, [])
      if (process.env.MOREAD_TEST_GUEST_LOG) assert.deepEqual(r.params.dynamicTools, [])
      ok({ thread:{ id:'test' }, model:'fixture-gpt' })
    }
    if (r.type === 'get_state') ok({model:{ id:'fixture-pi' }})
    if (r.method === 'turn/start' || r.type === 'prompt') {
      ok({})
      const prompt = r.message ?? r.params.input[0].text
      if (process.env.MOREAD_TEST_GUEST_LOG) {
        const data = JSON.parse(prompt)
        assert.equal(n, 0)
        fs.appendFileSync(process.env.MOREAD_TEST_GUEST_LOG, JSON.stringify({ k, ...data }) + '\n')
        if (data.question === 'slow') await wait(900)
        if (data.question === 'fail') process.exit(2)
      }
      const book_id = /book_id=([^\s\]]+)/.exec(prompt)?.[1]
      if (book_id) assert.ok(prompt.includes('<<<资料'))
      n++
      const text = book_id ? 'answer-' + n : process.env.MOREAD_TEST_GUEST_LOG && k === 'codex'
        ? '信封完好，也可能是拆开后又封上了。' : 'fixture-' + k
      if (k === 'codex') {
        if (n === 1 && book_id) {
          send({id:'tool', method:'item/tool/call', params:{threadId:'test', tool:'say', arguments:{ book_id, message:text }}})
          continue
        }
        send({method:'item/completed',params:{threadId:'test',item:{type:'agentMessage',text}}})
        send({method:'turn/completed',params:{threadId:'test',turn:{status:'completed'}}})
      } else {
        if (book_id && n === 1) {
          const { url, tools } = JSON.parse(fs.readFileSync(process.env.MOREAD_PI_TOOLS))
          assert.ok(tools.some(t=>t.name==='say'))
          const result = await readerMcp(url,'say',{book_id,message:text})
          assert.ok(!result.isError)
          send({type:'tool_execution_end',toolName:'say',isError:false})
        }
        send({type:'agent_end'})
        send({type:'message_end',message:{role:'assistant',content:[{type:'text',text}]}})
        send({type:'agent_settled'})
      }
    }
    if (r.id === 'tool') {
      assert.equal(r.result.success,true,JSON.stringify(r.result))
      send({method:'item/completed',params:{threadId:'test',item:{type:'agentMessage',text:'do not duplicate'}}})
      send({method:'turn/completed',params:{threadId:'test',turn:{status:'completed'}}})
    }
  }
}
if (['codex','pi'].includes(process.argv[2])) { await mock(process.argv[2]); process.exit(0) }

const live = process.argv.includes('--live') // opt-in, billable. Only sends the short fictional test case.
const port = Number(process.env.MOREAD_TEST_PORT || 18748)
assert(port > 1024 && port !== 8848)
const base = 'http://127.0.0.1:' + port
assert.equal(await fetch(base).then(()=>true,()=>false),false,'test port already in use')
const work = fs.mkdtempSync(path.join(os.tmpdir(),'moread-driver-test-'))
const library = path.join(work,'library')
fs.mkdirSync(library)
fs.writeFileSync(path.join(library,'fixture.txt'),'第一章 初见\n阳光落在书桌上，桌上有一封没有拆开的信。\n'.repeat(6))
if (!live) fs.writeFileSync(path.join(library,'other.txt'),'第一章 山谷\n空谷回音。'.repeat(12))
const env = {...process.env,MOREAD_PORT:String(port),MOREAD_DATA_DIR:path.join(work,'data'),MOREAD_LIBRARY_DIR:library,
  MOREAD_IN_WT:'1', MOREAD_CTX_POLL_MS:'100', MOREAD_TEST_CODEX:file, MOREAD_TEST_PI:file,
  MOREAD_RPC_TIMEOUT_MS:'5000', MOREAD_TEST_NOTIFY:path.join(work,'notify')}
if (live) { delete env.MOREAD_TEST_CODEX; delete env.MOREAD_TEST_PI; env.MOREAD_RPC_TIMEOUT_MS = '100000' }
const api = async (url,body) => {
  const r = await fetch(base + '/api/' + url, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
  const result = await r.json()
  if (!r.ok) throw Error(url+': '+JSON.stringify(result))
  return result
}
let log=''
function run(...args) {
  const p = spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  for (const stream of [p.stdout,p.stderr]) stream.on('data',b=>{ log=(log+b).slice(-2200) })
  return p
}
async function until(test,label) {
  for (let i=0;i<(live ? 920 : 200);i++) {
    if (driver?.exitCode) throw Error('driver failed: '+log)
    const ok = await test()
    if (ok) return ok
    await wait(120)
  }
  throw Error(label+' timed out\n'+log)
}
const server=run('server/index.js')
let driver
try {
  const book=await until(async()=> (await api('books').catch(()=>null))?.books.find(b=>(live || b.meta?.title==='fixture' || b.title==='fixture') && ['ready','embedding'].includes(b.status?.stage)),'books')
  if (!live) {
    for (const k of ['codex','pi']) {
      env.MOREAD_TEST_SIGNED_OUT=k
      const denied=run('scripts/companion.mjs','--backend',k)
      delete env.MOREAD_TEST_SIGNED_OUT
      let output=''
      denied.stderr.on('data',chunk=>{ output+=chunk })
      try {
        await until(()=>denied.exitCode != null,k+' login required')
        assert.notEqual(denied.exitCode,0)
        assert.match(output,k==='codex' ? /Login required/ : /No model available/)
        assert.equal((await api('status')).online,false)
        assert.ok(!fs.existsSync(path.join(work,'data','companion.json')))
      } finally { if (denied.exitCode == null) denied.kill() }
      console.log(k+' ✓ denied login, no online status or saved session')
    }
  }
  const id='books/'+book.id
  await api(id+'/progress',{section:0, fraction:0.9, inFrom:0, inTo:1, activeSeconds:1})
  const original = (await api('settings')).settings
  assert.deepEqual((await api('status')).backends,['claude','agy','codex','pi'])
  await api('settings',{proactive:{chapterAnnotations:false, sessionMemory:false},companion:{hidden:['agy','invalid']}})
  assert.deepEqual((await api('status')).backends,['claude','codex','pi'])
  for (const k of ['codex','pi']) {
    await api('settings',{companion:{backend:k,onBookSwitch:'new',duo:{enabled:false}}})
    driver=run('scripts/companion.mjs','--backend',k)
    await until(async()=> (await api('status')).backend===k,k+' online')
    const session=()=>JSON.parse(fs.readFileSync(path.join(work,'data','companion.json'))).sessionId
    await until(()=>fs.existsSync(path.join(work,'data','companion.json')),'session')
    const initialId=session()
    await api(id+'/progress',{section:0,activeSeconds:1})
    const before=(await api(id+'/messages')).length
    await api(id+'/ask',{section:0,quote:'阳光落在书桌上',text:live?'第0节书桌上有什么？用 read_book_section 核实后，调用 say 回答，只说一件物品。':'Q1'})
    await until(async()=> (await api(id+'/messages')).length>=before+2,k+' chat')
    const ann=await api(id+'/annotations',{section:0,quote:'桌上有一封没有拆开的信'})
    await api(id+'/annotations/'+ann.id+'/replies',{text:live?'这封信拆开过吗？只用一个短句回复这条批注。':'Q2'})
    const reply=await until(async()=> (await api(id+'/annotations')).find(x=>x.id===ann.id)?.replies[1],k+' thread')
    if(live) assert.match(reply.text,/没|未|否|不曾/)
    else assert.equal(reply.text,'answer-2')
    assert.equal(reply.by,k)
    const msgs=await api(id+'/messages')
    assert.equal(msgs.length,before+2)
    assert.equal(msgs.at(-1).by,k)
    if(live) assert.match(msgs.at(-1).text,/信/)
    else assert.equal(msgs.at(-1).text,'answer-1')
    await until(async()=>!(await api('status')).busy,'idle')
    if (!live) {
      const other=(await api('books')).books.find(b=>b.id!==book.id)
      await api('books/'+other.id+'/progress',{section:0, activeSeconds:120})
      await until(()=>session()!==initialId,k+' fresh session')
      await until(async()=>!(await api('status')).busy,'idle after switch')
      const next='books/'+other.id
      await api(next+'/ask',{section:0,quote:'空谷回音',text:'Q3'})
      const fresh=await until(async()=> (await api(next+'/messages')).find(x=>x.by===k),k+' new book')
      assert.equal(fresh.text,'answer-1')
      await until(async()=>!(await api('status')).busy,'idle in new book')
      console.log(k+' ✓ new session on book change')
    }
    assert.ok((await api('companion/stop',{})).ok)
    await until(async()=>driver.exitCode===0 && !(await api('status')).online,'stop')
    console.log(k+' ✓ chat, no duplicate, follow-up under annotation, authorship, stop')
  }
  const md = await (await fetch(base + '/api/' + id + '/export.md')).text()
  for (const author of ['Codex','Pi']) {
    assert.ok(md.includes('**'+author+'**'),md)
    assert.ok(md.includes('- '+author+'：'),md)
  }
  assert.equal(original.companion.backend,'claude')
  for (const k of ['codex','pi']) {
    process.env['MOREAD_TEST_'+k.toUpperCase()] = file
    const { runOneShot } = await import('../server/oneshot.js')
    const r = await runOneShot({backend:k, rpcModel:'fixture', prompt:'fixture', timeoutMs:5000}).done
    assert.equal(r.res.result,'fixture-'+k)
    console.log(k+' ✓ isolated one-shot')
  }
  const prefs = 'tag-suggest/prefs'
  assert.equal((await api(prefs,{backend:'codex'})).defaultBackend,'codex')
  assert.equal((await api('settings')).settings.companion.backend,'pi')
  await api('settings',{companion:{hidden:['codex']}})
  assert.equal((await api('tag-suggest')).defaultBackend,null)
  await assert.rejects(api(prefs,{backend:'codex'}))
  assert.equal((await api(prefs,{backend:null})).defaultBackend,'pi')
  console.log('✓ independent library preference and hidden backend')
  await api('settings',{companion:{hidden:['claude','agy','codex','pi']}})
  assert.deepEqual((await api('host')).backends,[])
  assert.equal((await fetch(base+'/api/companion/launch',{method:'POST'})).status,400)
  const store=await import('../server/store.js')
  const {exportBookMarkdown}=await import('../server/export.js')
  store.initStore(path.join(work,'export'))
  store.setReadOnly(true)
  store.save('fixture','messages',[{role:'claude',by:'agy',text:'old'}, {role:'claude',model:'gemini-helium-high',text:'legacy'}])
  for (const enabled of [true,false]) {
    store.save(null,'settings',{companion:{duo:{enabled}}})
    const md=exportBookMarkdown({id:'fixture',meta:{title:'fixture',format:'pdf'}})
    assert.equal(md.split('**Gemini**').length-1,2)
  }
  console.log('✓ all hidden, stable attribution across mode switches')
} catch(e) {
  console.error(log)
  throw e
} finally {
  driver?.kill()
  server.kill()
  await wait(500)
  fs.rmSync(work,{force:true,recursive:true,maxRetries:4})
}
