// 界面翻译检查（web/i18n.js、server/i18n.js 的配套工具）。
//   node scripts/i18n-check.mjs                 总览：要翻译的原文有多少条，各语言缺几条、占位符对不上几条，前端还有几行中文没包 T()
//   node scripts/i18n-check.mjs --unwrapped [文件…]  列出还没包 T() 的中文（默认查 web/ 下全部；可以只查给出的文件，server/*.js 要显式给出）
//   node scripts/i18n-check.mjs --missing <语言>     列出这个语言缺的原文（每行一条 JSON 字符串）
//   node scripts/i18n-check.mjs --write             把缺的原文补进各语言词典（值为空串，等翻译），删掉代码里已经不用的
//   node scripts/i18n-check.mjs --keys              打印全部原文（JSON 数组）
// 原文的来源：T('…') / T("…") / T(`…`) 调用（web/*.js、web/*.html 的脚本、server/*.js），以及 HTML 里写死的中文文字和 title / placeholder / aria-label / alt。
// 某行中文是故意不翻的（比如发给 Claude 的话、只在日志里），行尾加注释 i18n-ignore；整个文件不翻，文件开头加 // i18n-ignore-file。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'node-html-parser'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LANGS = ['zh-TW', 'en', 'ja', 'ko']
const CJK = /[㐀-鿿]/
const rel = f => path.relative(root, f).replace(/\\/g, '/')
const list = (d, re) => fs.readdirSync(path.join(root, d)).filter(f => re.test(f)).map(f => path.join(root, d, f))
const webFiles = [...list('web', /\.(js|html)$/), ...list('web/m', /\.(js|html)$/)]
const serverFiles = [...list('server', /\.js$/), path.join(root, 'scripts', 'phone-door.mjs')]

// T('…') 调用：返回 { key, bad } 列表（bad = 模板字符串里有 ${}，提取不到）
const CALL = /(?<![\w$.])T[ADB]?\(\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g
const unescape = (s, q) => q === '`' ? s.replace(/\\`/g, '`').replace(/\\\\/g, '\\') : (() => { try { return JSON.parse('"' + s.replace(/\\'/g, "'").replace(/"/g, '\\"') + '"') } catch { return s } })()
function calls(code) {
  const out = []
  for (const m of code.matchAll(CALL)) out.push({ key: unescape(m[2], m[1]), bad: m[1] === '`' && m[2].includes('${'), index: m.index })
  return out
}

// HTML 页面：写死的文字和属性 + <script> 里的代码
function htmlParts(text) {
  const doc = parse(text, { comment: false, blockTextElements: { script: true, style: true, pre: true, textarea: true } })
  const keys = []
  const walk = n => {
    if (n.nodeType === 1) {
      if (['script', 'style', 'textarea', 'code', 'pre'].includes(n.rawTagName?.toLowerCase()) || n.hasAttribute?.('data-no-i18n')) return
      const ctxKey = n.getAttribute?.('data-i18n')
      if (ctxKey) { keys.push(ctxKey); return }   // 带语境的键，元素里的文字不再单独收
      for (const a of ['title', 'placeholder', 'aria-label', 'alt']) { const v = n.getAttribute?.(a)?.trim(); if (v && CJK.test(v) && !v.includes('${')) keys.push(v) }
    } else if (n.nodeType === 3) {
      const v = n.rawText.trim()
      if (v && CJK.test(v) && !v.includes('${')) keys.push(v.replace(/&nbsp;/g, ' '))
    }
    for (const c of n.childNodes ?? []) walk(c)
  }
  const title = doc.querySelector('title')?.text
  if (title) for (const p of title.split(' · ')) if (CJK.test(p)) keys.push(p.trim())
  const body = doc.querySelector('body')
  if (body) walk(body)
  const scripts = doc.querySelectorAll('script').map(s => s.rawText).join('\n')
  return { keys, scripts }
}

// 没包 T() 的中文：去掉注释和 T() 调用之后，这一行还有中文就算
function stripComments(line) {
  return line.replace(/\/\*.*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/, '$1')
}
function unwrapped(code, file, startLine = 1) {
  if (/^\s*\/\/ i18n-ignore-file/.test(code)) return []
  const out = []
  let inBlock = false
  code.split(/\r?\n/).forEach((raw, i) => {
    let line = raw
    if (inBlock) { const e = line.indexOf('*/'); if (e < 0) return; line = line.slice(e + 2); inBlock = false }
    const b = line.indexOf('/*'); if (b >= 0 && line.indexOf('*/', b) < 0) { line = line.slice(0, b); inBlock = true }
    if (/i18n-ignore/.test(raw)) return
    line = stripComments(line).replace(CALL, '')
    // CSS 里的中文字体名不算
    line = line.replace(/"[^"]*(?:SC|TC|宋|黑|楷)[^"]*"/g, '')
    if (CJK.test(line)) out.push(`${rel(file)}:${startLine + i}: ${raw.trim().slice(0, 140)}`)
  })
  return out
}

function collect() {
  const keys = new Map()   // key → [位置]
  const bad = [], unwrappedWeb = []
  // 只有中文标点的键（《{title}》、：、、）也要收：各语言写法不同
  const add = (k, where) => { if (!k || !(CJK.test(k) || /[　-〿＀-￯]/.test(k))) return; if (!keys.has(k)) keys.set(k, []); keys.get(k).push(where) }
  for (const f of [...webFiles, ...serverFiles]) {
    const text = fs.readFileSync(f, 'utf8')
    let code = text, scriptsOffset = 1
    if (f.endsWith('.html')) {
      const { keys: ks, scripts } = htmlParts(text)
      for (const k of ks) add(k, rel(f))
      code = scripts
      scriptsOffset = null
    }
    for (const c of calls(code)) {
      if (c.bad) bad.push(`${rel(f)}: T(\`…\${}…\`) 里不能拼变量，改用 {占位符}：${c.key.slice(0, 60)}`)
      else add(c.key, rel(f))
    }
    if (webFiles.includes(f)) unwrappedWeb.push(...unwrapped(code, f, scriptsOffset ?? 1).map(l => scriptsOffset == null ? l.replace(/:(\d+):/, ':脚本第$1行:') : l))
  }
  // 自带阅读风格的名字和说明（服务端 /api/styles 按界面语言翻译显示）
  for (const f of list('.claude/output-styles', /^(?!.*\.local\.md$).*\.md$/)) {
    const fm = fs.readFileSync(f, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ""
    const name = fm.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^CC伴读·/, '')
    const desc = fm.match(/^description:\s*(.+)$/m)?.[1].trim()
    add(name, rel(f)); add(desc, rel(f))
  }
  return { keys, bad, unwrappedWeb }
}

// 占位符集合（单复数对象各形式取并集：one 里可以不写 {n}）
const placeholders = s => [...new Set([...String(typeof s === "object" ? Object.values(s ?? {}).join(" ") : s ?? "").matchAll(/{(w+)}/g)].map(m => m[1]))].sort().join(",")
const dictFile = l => path.join(root, 'web', 'locales', `${l}.json`)
const readDict = l => { try { return JSON.parse(fs.readFileSync(dictFile(l), 'utf8')) } catch { return {} } }
const empty = v => v == null || v === '' || (typeof v === 'object' && !Object.values(v).some(Boolean))

const args = process.argv.slice(2)
const { keys, bad, unwrappedWeb } = collect()

if (args[0] === '--keys') { console.log(JSON.stringify([...keys.keys()], null, 1)); process.exit(0) }
if (args[0] === '--unwrapped') {
  const files = args.slice(1).map(f => path.resolve(root, f))
  const lines = files.length
    ? files.flatMap(f => { const t = fs.readFileSync(f, 'utf8'); return f.endsWith('.html') ? unwrapped(htmlParts(t).scripts, f).map(l => l.replace(/:(\d+):/, ':脚本第$1行:')) : unwrapped(t, f) })
    : unwrappedWeb
  console.log(lines.join('\n') || '（没有）')
  console.log(`\n共 ${lines.length} 行`)
  process.exit(0)
}
if (args[0] === '--missing') {
  const d = readDict(args[1])
  for (const k of keys.keys()) if (empty(d[k])) console.log(JSON.stringify(k))
  process.exit(0)
}
if (args[0] === '--write') {
  for (const l of LANGS) {
    const d = readDict(l), out = {}
    for (const k of [...keys.keys()].sort()) out[k] = d[k] ?? ''
    fs.writeFileSync(dictFile(l), JSON.stringify(out, null, 2) + '\n')
    console.log(`${l}: ${Object.keys(out).length} 条（删掉不用的 ${Object.keys(d).filter(k => !(k in out)).length} 条）`)
  }
  process.exit(0)
}

console.log(`要翻译的原文：${keys.size} 条`)
for (const l of LANGS) {
  const d = readDict(l)
  const missing = [...keys.keys()].filter(k => empty(d[k]))
  const ph = [...keys.keys()].filter(k => !empty(d[k]) && placeholders(k) !== placeholders(d[k]))
  const unused = Object.keys(d).filter(k => !keys.has(k))
  console.log(`  ${l}: 缺 ${missing.length} 条，占位符对不上 ${ph.length} 条，用不到 ${unused.length} 条`)
  for (const k of ph.slice(0, 10)) console.log(`    占位符：${k.slice(0, 60)} → ${JSON.stringify(d[k]).slice(0, 80)}`)
}
console.log(`前端还没包 T() 的中文：${unwrappedWeb.length} 行（--unwrapped 查看）`)
for (const b of bad) console.log(`  ${b}`)
if (bad.length) process.exitCode = 1
