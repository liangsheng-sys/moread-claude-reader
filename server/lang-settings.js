// 外语阅读的设置与每本书的学习语言。语言代码：en ja ko fr de es it pt ru，zh 表示中文（母语书），'' 表示不打扰。
// 参照 MoRead 的 LearningLanguage / TranslationTarget；译文目标语言是全局设置，学习语言是每本书的设置。
import * as store from './store.js'
import { loadBook } from './library.js'

export const LANGUAGES = {
  en: '英语', ja: '日语', ko: '韩语', fr: '法语', de: '德语', es: '西班牙语', it: '意大利语', pt: '葡萄牙语', ru: '俄语',
}
// 译文目标语言：提示词里用的名字（用目标语言自己写，避免 Claude 误会）
export const TARGETS = { 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', en: 'English', ja: '日本語', ko: '한국어', fr: 'Français', de: 'Deutsch', es: 'Español' }

const DEFAULTS = {
  targetLang: 'zh-Hans',
  dictionaryDir: '',       // 空 = 用 config.json 的 dictionaryDir
  dictOrder: [],           // 词典 id，靠前的先显示
  dictDisabled: [],
  dblClick: true,          // 双击外文单词查词
  aiFallback: true,        // 本地词典查不到时，允许请 Claude 写词条
  glosses: true,           // 默认是否在词下显示 Claude 给的注释
  autoVocab: false,        // 查过的词自动加入生词本（带出处原句，标「自动」）；默认关
  glossLevel: '',          // 读者水平的人话描述，写进请求里（如「大学英语四级」）
}

export const getLang = () => ({ ...DEFAULTS, ...store.load(null, 'lang', {}) })
export function updateLang(patch) {
  const next = { ...store.load(null, 'lang', {}) }
  for (const k of Object.keys(DEFAULTS)) {
    if (!(k in patch)) continue
    const v = patch[k]
    if (k === 'targetLang') { if (v in TARGETS) next[k] = v }
    else if (k === 'dictOrder' || k === 'dictDisabled') next[k] = Array.isArray(v) ? v.map(String) : []
    else if (typeof DEFAULTS[k] === 'boolean') next[k] = !!v
    else next[k] = String(v ?? '').slice(0, 500)
  }
  store.save(null, 'lang', next)
  return getLang()
}
export const targetName = (code = getLang().targetLang) => TARGETS[code] ?? TARGETS['zh-Hans']

// ---------- 书的语言：先按 Unicode 文字区块数字符，拉丁字母的书再数各语言最常见的虚词 ----------

const SCRIPTS = [ // [语言, 判断函数]；日文同时含汉字，先看假名
  ['ja', c => (c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff)],
  ['ko', c => (c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f)],
  ['zh', c => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)],
  ['ru', c => c >= 0x0400 && c <= 0x052f],
  ['latin', c => /\p{Script=Latin}/u.test(String.fromCodePoint(c))],
]
// 每种语言十来个高频虚词：拉丁字母的书里数它们出现的次数，比看重音字母稳（英文书里夹几个法文人名也不会误判）
const FUNCTION_WORDS = {
  en: 'the and of to is was that with for his her it you not are but this have',
  de: 'der die und das ist nicht ein eine sich mit auf dem den zu ich',
  fr: 'le la les et est une des que dans pour pas qui sur du au il',
  es: 'el los las que del por una para con como pero más se lo es',
  pt: 'não uma com para os das dos ao mais como mas foi pelo pela é',
  it: 'il che della non una per sono gli nel alla anche come più è di',
}
const FW = Object.fromEntries(Object.entries(FUNCTION_WORDS).map(([k, v]) => [k, new Set(v.split(' '))]))

export function detectLanguage(text) {
  const sample = String(text).slice(0, 30000)
  const counts = Object.fromEntries(SCRIPTS.map(([k]) => [k, 0]))
  for (const ch of sample) {
    const c = ch.codePointAt(0)
    if (c < 0x41) continue
    const hit = SCRIPTS.find(([, test]) => test(c))
    if (hit) counts[hit[0]]++
  }
  if (counts.ja >= 20 && counts.ja * 5 > counts.zh) return 'ja'
  const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  if (n < 40) return ''
  if (top !== 'latin') return top
  const tally = Object.fromEntries(Object.keys(FW).map(k => [k, 0]))
  for (const w of sample.toLowerCase().match(/\p{L}+/gu) ?? []) for (const k in FW) if (FW[k].has(w)) tally[k]++
  const [lang, score] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]
  return score >= 3 ? lang : 'en'
}

const baseOf = code => code.split('-')[0]

/** 这本书的语言设置：{ detected, setting('auto' | code | ''), effective } */
export function bookLanguage(bookId) {
  const saved = store.load(bookId, 'lang', {})
  let detected = saved.detected
  if (detected == null) {
    try {
      const sections = loadBook(bookId)?.sections
      if (sections?.length) {
        // 取中段，避开版权页 / 目录
        const mid = Math.floor(sections.length / 3)
        const text = sections.slice(mid, mid + 12).map(s => s.text ?? '').join('\n') || sections.map(s => s.text ?? '').join('\n')
        detected = detectLanguage(text)
        store.save(bookId, 'lang', { ...saved, detected })
      }
    } catch { /* 还在解析 */ }
  }
  detected ??= ''
  const setting = saved.language ?? 'auto'
  // 自动：外文书才算学习语言；书的语言和译文目标语言相同（比如目标是 English 的人读英文书）就不打扰
  const auto = detected && detected !== 'zh' && detected !== baseOf(getLang().targetLang) ? detected : ''
  const effective = setting === 'auto' ? auto : setting
  return { detected, setting, effective: effective in LANGUAGES ? effective : '' }
}

export function setBookLanguage(bookId, language) {
  const saved = store.load(bookId, 'lang', {})
  const v = language === 'auto' || language === '' || language in LANGUAGES ? language : 'auto'
  store.save(bookId, 'lang', { ...saved, language: v })
  return bookLanguage(bookId)
}
