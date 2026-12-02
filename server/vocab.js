// 生词本：全局一份（data/vocab.json），按语言区分；每个词记释义、出处原句、书和位置、加入时间、掌握状态。
// 字段参照 MoRead 的 VocabularyWord（word / definition / context / bookId / learned / gloss / phonetic / language）。
import * as store from './store.js'
import { T } from './i18n.js'

export const vocabKey = w => String(w ?? '').normalize('NFC').replace(/[’‘]/g, "'").trim().toLowerCase()
const all = () => store.load(null, 'vocab', [])
const changed = (bookId, extra = {}) => store.events.emit('change', { type: 'lang', what: 'vocab', bookId: bookId ?? null, ...extra })

export function listVocab({ language, bookId, mastered, q, source } = {}) {
  const needle = q ? vocabKey(q) : ''
  return all().filter(v =>
    (!language || v.language === language) && (!bookId || v.bookId === bookId) &&
    (mastered == null || !!v.mastered === mastered) &&
    (!source || (source === 'auto' ? v.source === 'auto' : v.source !== 'auto')) &&
    (!needle || v.key.includes(needle) || (v.gloss ?? '').includes(q) || (v.definition ?? '').includes(q)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export const findVocab = (language, word) => all().find(v => v.language === language && v.key === vocabKey(word)) ?? null

/** 加入生词本；同一语言的同一个词再加一次只更新释义 / 出处，不重复 */
export function addVocab({ word, language, gloss, phonetic, definition, context, bookId, bookTitle, section, cfi, source }) {
  const key = vocabKey(word)
  if (!key || !language) throw new Error(T('缺少单词或语言'))
  const list = all()
  let item = list.find(v => v.language === language && v.key === key)
  if (item) {
    if (gloss) item.gloss = gloss
    if (phonetic) item.phonetic = phonetic
    if (definition) item.definition = definition
    if (context && !item.context) Object.assign(item, { context, bookId, bookTitle, section, cfi })
    // 自动加入的词，用户之后手动加（或 Claude 加）就算正式收藏，不再带「自动」标记
    if (source && source !== 'auto' && item.source === 'auto') item.source = source
    item.count = (item.count ?? 1) + 1
    item.lastAt = store.now()
    if (item.mastered) Object.assign(item, { mastered: false, masteredAt: null }) // 又查到了，说明还没掌握牢
  } else {
    item = {
      id: store.newId(), word: String(word).trim(), key, language, gloss: gloss ?? '', phonetic: phonetic ?? '', definition: definition ?? '',
      context: context ?? '', bookId: bookId ?? null, bookTitle: bookTitle ?? '', section: section ?? null, cfi: cfi ?? null,
      source: source ?? 'manual', createdAt: store.now(), lastAt: store.now(), count: 1, mastered: false, masteredAt: null,
    }
    list.push(item)
  }
  store.save(null, 'vocab', list)
  changed(item.bookId, { word: item.word })
  return item
}

export function updateVocab(id, patch) {
  const list = all()
  const item = list.find(v => v.id === id)
  if (!item) return null
  for (const k of ['gloss', 'phonetic', 'definition', 'context']) if (typeof patch[k] === 'string') item[k] = patch[k]
  if ('mastered' in patch) { item.mastered = !!patch.mastered; item.masteredAt = patch.mastered ? store.now() : null }
  store.save(null, 'vocab', list)
  changed(item.bookId, { word: item.word })
  return item
}

export function deleteVocab(id) {
  const list = all()
  const i = list.findIndex(v => v.id === id)
  if (i < 0) return false
  const [item] = list.splice(i, 1)
  store.save(null, 'vocab', list)
  changed(item.bookId, { word: item.word })
  return true
}

/** 一本书里已收藏的词（阅读器给词加下划线 / 标「已在生词本」用） */
export const bookWords = bookId => all().filter(v => v.bookId === bookId).map(v => v.key)
