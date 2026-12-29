// Purely local context checks. All messages and storage are synthetic.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as store from '../server/store.js'
import { beginTurn, recordAnswer, recentDiscussion, contextFor } from '../server/discussion.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'moread-discussion-'))
store.initStore(tmp)
try {
  const id = 'red'
  const ann = store.addAnnotation(id, { quote: 'quotation' })
  const q = store.replyAnnotation(id, ann.id, 'me', 'about the note').replies[0]
  const turn = beginTurn(id, ann.id, ['A','B'], q, 0)
  const a = store.replyAnnotation(id, ann.id, 'claude', 'answer', {
    participant:{name:'A', role:'private role', profile:'private profile'},
  }).replies[1]
  recordAnswer(id, turn, a, 1)
  ann.replies.push({ author:'me', text:'private question', guestTurn:'temp' },
    { author:'claude', text:'private reply', guestTurn:'temp' })
  const {preview,primer} = recentDiscussion(id)
  assert.deepEqual(preview,[{reader:true,text:'about the note',quote:'quotation'}, {name:'A',text:'answer'}])
  const next = {seq:2}
  assert.deepEqual(contextFor(id,{id:'C'},next,[]).previous,[])
  assert.deepEqual(contextFor(id,{id:'C',primer},next,[]).primer,preview)
  assert.deepEqual(contextFor(id,{id:'B'},next,[]).previous,[preview])
  assert.equal(contextFor('blue',{id:'C',primer},next,[]).primer,undefined)
  q.text = 'changed after preview'
  assert.deepEqual(contextFor(id,{id:'C',primer},next,[]).primer,[preview[1]])
  store.deleteAnnotation(id,ann.id)
  assert.equal(contextFor(id,{id:'C',primer},next,[]).primer,undefined)
  assert.deepEqual(contextFor(id,{id:'B'},next,[]).previous,[])
  console.log('✓ no guest turns, private card fields, changed preview text, deleted notes or cross-book context')

  for (let i=0;i<110;i++) {
    const r = store.addMessage(id,'user','Q'+i)
    beginTurn(id,null,['A'],r,i)
  }
  const history = () => contextFor(id,{id:'A'},{seq:999},[]).previous
  assert.equal(history().length,8)
  assert.equal(history()[0][0].text,'Q102')
  assert.equal(history().at(-1)[0].text,'Q109')
  assert.equal(recentDiscussion(id,4).preview[0].text,'Q106')
  assert.deepEqual(recentDiscussion(id).preview.slice(-4),recentDiscussion(id,4).preview)
  for (let i=0;i<10;i++) {
    const r = store.addMessage(id,'user','x'.repeat(3000),{quote:'y'.repeat(800)})
    beginTurn(id,null,['A'],r,110+i)
  }
  const chars = history().flat().reduce((n,r)=>n+r.text.length+(r.quote?.length || 0),0)
  assert.equal(chars,12000)
  store.flushAll()
  const refs = fs.readFileSync(path.join(store.bookDir(id),'discussion.json'),'utf8')
  assert.equal(JSON.parse(refs).turns.length,100)
  assert.doesNotMatch(refs,/Q109|xxxx|yyyy|private/)
  console.log('✓ most recent turns in order, eight-round and 12,000-character limits, references only on disk')
} finally {
  store.flushAll()
  fs.rmSync(tmp,{recursive:true,force:true})
}
