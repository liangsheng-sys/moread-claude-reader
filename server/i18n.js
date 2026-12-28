// 界面语言（服务端这一半，前端见 web/i18n.js）：
// - /locales/<语言>.js：把 web/locales/<语言>.json 包成 `window.MOREAD_DICT = …`，页面同步加载
// - POST /api/ui-lang：前端报上解析出的界面语言，存在设置 ui.lang
// - T()：服务端发给浏览器看的提示文字（报错、状态）用；发给 Claude 的任务、工具说明保持中文，不用它
// - replyLangLine()：界面不是简体中文时，告诉 Claude 对用户说话用哪种语言（companion.replyLang 可单独指定）
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { LABELS, preferred } from './backends.js'
import { root } from './config.js'
import { getSettings, updateSettings } from './settings.js'

export const LANGS = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']
export const LANG_NAMES = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' }
const dir = path.join(root, 'web', 'locales')

const cache = new Map()   // lang → { mtime, dict }
function dictOf(lang) {
  if (lang === 'zh-CN') return {}
  const file = path.join(dir, `${lang}.json`)
  let mtime = 0
  try { mtime = fs.statSync(file).mtimeMs } catch { return {} }
  const hit = cache.get(lang)
  if (hit?.mtime === mtime) return hit.dict
  let dict = {}
  try { dict = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { console.error(`[i18n] ${file} 读不了：${e.message}`) }
  cache.set(lang, { mtime, dict })
  return dict
}

export const uiLang = () => (LANGS.includes(getSettings().ui?.lang) ? getSettings().ui.lang : 'zh-CN')

/** 和前端 T() 一样：简体中文原文作键，{名字} 占位，值为对象时按 vars.n 选单复数 */
export function T(s, vars, lang = uiLang()) {
  let v = lang === 'zh-CN' ? s : dictOf(lang)[s]
  if (v && typeof v === 'object') {
    let rule = 'other'
    try { rule = new Intl.PluralRules(lang).select(Number(vars?.n ?? 0)) } catch {}
    v = v[rule] ?? v.other
  }
  if (typeof v !== 'string' || !v) v = s
  return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v
}

/**
 * 指伴读的文字：伴读后端是 agy 时把译好的文字里的「Claude」换成「Gemini」（前端 TA() 的服务端版）。
 * 不换「Claude Code」和「和Claude一起读」。这里只看设置里选的后端（不在线的提示都是这种情况）。
 */
export function TA(s, vars, lang = uiLang()) {
  const base = '和Claude一起读'
  const hold = [base, T(base, null, lang)].filter(Boolean)
  let out = T(s, vars, lang)
  const name = LABELS[preferred(getSettings().companion)]
  if (!name || name === 'Claude' || !out.includes('Claude')) return out
  const keep = []
  const stash = m => { keep.push(m); return `\u0001${keep.length - 1}\u0002` }
  for (const h of hold) out = out.split(h).map((x, i) => (i ? stash(h) : '') + x).join('')
  out = out.replace(/Claude Code/g, stash).replace(/Claude/g, name)
  return out.replace(/\u0001(\d+)\u0002/g, (m, i) => keep[i])
}

/** Claude 对用户说话用的语言：companion.replyLang 为 'ui'（默认）时跟界面语言 */
export function replyLang() {
  const r = getSettings().companion?.replyLang
  return LANGS.includes(r) ? r : uiLang()
}

/** 发给 Claude 的消息末尾附的一行；简体中文时不附（和以前一样） */
export function replyLangLine() {
  const l = replyLang()
  if (l === 'zh-CN') return ''
  return `[回复语言] 用户希望你用 ${LANG_NAMES[l]}（${l}）交流：say、批注、批注回复、笔记、学习摘要等一切写给用户看的文字都用 ${LANG_NAMES[l]} 写；引用书中原文时照原文，不翻译。这里的说明是中文，但请不要用中文回复用户。`
}

export const i18nRouter = express.Router()
i18nRouter.get('/locales/:file', (req, res) => {
  const lang = String(req.params.file).replace(/\.js$/, '')
  if (!LANGS.includes(lang)) return res.status(404).end()
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(`window.MOREAD_DICT = ${JSON.stringify(dictOf(lang))};`)
})
i18nRouter.post('/api/ui-lang', (req, res) => {
  const lang = String(req.body?.lang ?? '')
  if (!LANGS.includes(lang)) return res.status(400).json({ error: 'unknown lang' })
  if (getSettings().ui?.lang !== lang) updateSettings({ ui: { lang } })
  res.json({ ok: true, lang })
})
