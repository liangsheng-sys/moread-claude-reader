// 读外文书的自检：RIPEMD-128 标准向量、英文词形还原、语言检测。node scripts/test-lang.mjs
import assert from 'node:assert/strict'
import { ripemd128 } from '../server/mdict.js'
import { lookupCandidates } from '../server/lemma.js'
import { detectLanguage } from '../server/lang-settings.js'

assert.equal(ripemd128(Buffer.from('')).toString('hex'), 'cdf26213a150dc3ecb610f18f6b38b46')
assert.equal(ripemd128(Buffer.from('abc')).toString('hex'), 'c14a12199c66e4ba84636b0f69144c77')
const has = (w, base) => assert.ok(lookupCandidates(w).includes(base), `${w} → ${base}`)
for (const [w, b] of [['running', 'run'], ['stopped', 'stop'], ['studies', 'study'], ['went', 'go'], ['boxes', 'box'], ['wolves', 'wolf'], ['making', 'make'], ['children', 'child'], ['tried', 'try'], ['better', 'good'], ["don't", 'do']]) has(w, b)
assert.equal(detectLanguage('这是一个很长的中文句子，用来测试语言检测是否正确。'.repeat(10)), 'zh')
assert.equal(detectLanguage('The quick brown fox jumps over the lazy dog and keeps running. '.repeat(5)), 'en')
console.log('ok')
