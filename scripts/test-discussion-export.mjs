import assert from 'node:assert/strict'
import { mergeNote, transcript } from '../web/discussion-export.js'
globalThis.T = (s, args) => s.replace('{n}',args?.n)
globalThis.moreadAi = { nameOf: key => ({ agy:'Gemini', claude:'Claude' })[key] }
globalThis.moreadModel = { family: () => null }

const book = { id:'abc', title:'Example', format:'cbr', path:'hiddenPath' }
const rows = [
  { role:'user', text:'file:///home/name/private.txt', quote:'sensitive quote', section:0, hidden:'background' },
  { role:'claude', text:'https://example.com\nC:\\Work Folder\\draft.md', by:'agy', section:1, images:[{id:'ignored'}] },
  { author:'claude', text:'body', participant:{ name:'Guest', config:'not included' } },
]
const out = transcript(book, rows, false)
for (const text of [out.md, out.json]) {
  assert.match(text,/Gemini/)
  assert.match(text,/Guest/)
  assert.match(text,/https:\/\/example.com/)
  assert.doesNotMatch(text,/hiddenPath|sensitive quote|private.txt|Work Folder|background|not included|ignored/)
}
assert(out.md.includes('第1页'))
assert.equal(JSON.parse(out.json).messages.length,3)
assert(transcript(book,rows,true).md.includes('sensitive quote'))
const key = book.id + '-chat'
const once = mergeNote('before\r\n',key,out.md)
assert.equal(mergeNote(once,key,out.md),once)
const other = mergeNote(once+'after','abc-else','other\n')
const changed = mergeNote(other,key,'new\n')
assert(changed.startsWith('before\r\n'))
assert(changed.includes('after') && changed.includes('other') && !changed.includes('Gemini'))
assert.throws(()=>mergeNote(once+once,key,'new'))
assert.throws(()=>mergeNote(once.slice(0,-10),key,'new'))
assert.throws(()=>mergeNote(once.replace('## Example',other),key,'new'))
console.log('PASS discussion export and managed Markdown updates')
