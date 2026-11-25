// TXT 导入：识别编码、分章、分段，转成 EPUB 用的章节列表（再交给 epub-writer 生成）。
// 参考 MoRead：分章规则集取自它的 app/src/main/assets/txtTocRule.json（与 Legado「阅读 3.0」同源），
// 打分选规则的办法来自 TxtChapterSplitter.kt、编码判断的顺序来自 TextEncodingDetector.kt、
// 书名作者推断来自 TxtMetadataDetector.kt。这里用 JS 重写，并去掉了需要跨行匹配的规则（我们逐行匹配标题）。
import iconv from 'iconv-lite'
import { escXml } from './epub-writer.js'

// ---------- 编码 ----------

// 常用字：用来在 GB18030 / Big5 / Shift_JIS 这些「怎么解都不报错」的编码里挑出解得像人话的那个
const COMMON = new Set('的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工话儿者向情部正名定女问力机给等几很业最间新什写相应关個們來時國說對學後從會這為過還開見點裡麼無將與長動這樣現經於當頭應間認種' )
const score = text => {
  const s = text.slice(0, 20000)
  let hit = 0, bad = 0
  for (const ch of s) { if (COMMON.has(ch)) hit++; else if (ch === '�') bad++ }
  return (hit - bad * 20) / Math.max(s.length, 1)
}

/** @returns {{ text: string, encoding: string }} */
export function decodeText(buf) {
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return { text: buf.subarray(3).toString('utf8'), encoding: 'UTF-8' }
  if (buf[0] === 0xFF && buf[1] === 0xFE) return { text: iconv.decode(buf.subarray(2), 'utf16le'), encoding: 'UTF-16LE' }
  if (buf[0] === 0xFE && buf[1] === 0xFF) return { text: iconv.decode(buf.subarray(2), 'utf16be'), encoding: 'UTF-16BE' }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'UTF-8' } } catch { /* 不是 UTF-8 */ }
  // 没有 BOM 的 UTF-16：英文 / 数字之间夹着大量 0 字节
  const head = buf.subarray(0, Math.min(buf.length, 4000))
  let zerosEven = 0, zerosOdd = 0
  head.forEach((b, i) => { if (b === 0) (i % 2 ? zerosOdd++ : zerosEven++) })
  if (zerosOdd > head.length * 0.2 && zerosEven === 0) return { text: iconv.decode(buf, 'utf16le'), encoding: 'UTF-16LE' }
  if (zerosEven > head.length * 0.2 && zerosOdd === 0) return { text: iconv.decode(buf, 'utf16be'), encoding: 'UTF-16BE' }
  let best = null
  for (const encoding of ['gb18030', 'big5', 'shift_jis', 'euc-kr']) {
    const text = iconv.decode(buf, encoding)
    const sc = score(text) + (encoding === 'gb18030' ? 0.001 : 0) // 分不出来时偏向 GBK 系
    if (!best || sc > best.sc) best = { text, encoding, sc }
  }
  return { text: best.text, encoding: best.encoding.toUpperCase() }
}

// ---------- 书名 / 作者（MoRead TxtMetadataDetector） ----------

const NON_AUTHOR = new Set(['完结', '全本', '精校', '校对', '修订', '出版', '网络版', '实体版', '全集', '简体', '繁体', 'txt', 'epub', 'new'])
const cleanValue = s => s.trim().replace(/^[-_—–· ]+|[-_—–· ]+$/g, '').replace(/\s{2,}/g, ' ').slice(0, 200)
const cleanAuthor = s => {
  const v = cleanValue(s).replace(/^作者[:：]/, '').replace(/著$/, '').trim().slice(0, 120)
  return !v || NON_AUTHOR.has(v.toLowerCase()) ? '' : v
}
export function detectMeta(baseName, text) {
  const head = text.slice(0, 8000).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 24)
  const grab = re => { for (const l of head) { const m = re.exec(l); if (m) return m[1] } return '' }
  const headerTitle = cleanValue(grab(/^(?:书名|标题|Title)\s*[:：]\s*(.+?)\s*$/i))
  const headerAuthor = cleanAuthor(grab(/^(?:作者|著者|作者名|Author)\s*[:：]\s*(.+?)\s*$/i))
  let title = baseName.trim(), author = ''
  let m
  if ((m = /^《([^》]+)》\s*(.+)?$/.exec(title))) { author = cleanAuthor(m[2] ?? ''); title = cleanValue(m[1]) || title }
  else if ((m = /^(.+?)\s+by\s+(.+)$/i.exec(title)) && cleanValue(m[1]) && cleanAuthor(m[2])) { author = cleanAuthor(m[2]); title = cleanValue(m[1]) }
  else if ((m = /^[[【（(]([^\]】）)]+)[\]】）)]\s*(.+)$/.exec(title)) && cleanAuthor(m[1]) && cleanValue(m[2])) { author = cleanAuthor(m[1]); title = cleanValue(m[2]) }
  else title = cleanValue(title)
  return { title: headerTitle || title || '未命名书籍', author: headerAuthor || author }
}

// ---------- 分章 ----------

const NUM = '[\\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]'
const SPECIAL = '序章|楔子|正文(?!完|结)|终章|后记|尾声|番外'
const INTRO = '(?:内容|文章)?简介|文案|前言'
// [id, 规则]：对 '\n' + 行 匹配（带 m 标志），与 Legado 规则逐字对应；id 是 MoRead 规则文件里的编号
const RULES = [
  ['-2', `^[ 　\\t]{0,4}(?:${SPECIAL}|第\\s{0,4}${NUM}+?\\s{0,4}(?:章|节(?!课)|卷|集(?![合和])|部(?![分赛游])|篇(?!张))).{0,30}$`],
  ['-4', `^[ 　\\t]{0,4}(?:${SPECIAL}|第\\s{0,4}${NUM}+?\\s{0,4}(?:章|节(?!课)|卷|集(?![合和])|部(?![分赛游])|回(?![合来事去])|场(?![和合比电是])|话|篇(?!张))).{0,30}$`],
  ['-8', `^[ 　\\t]{0,4}\\d{1,5}[:：,.， 、_—\\-].{1,30}$`],
  ['-9', `^[ 　\\t]{0,4}(?:${SPECIAL}|[零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,8}章?)[ 、_—\\-].{1,30}$`],
  ['-11', `^[ 　\\t]{0,4}正文[ 　]{1,4}.{0,20}$`],
  ['-12', `^[ 　\\t]{0,4}(?:[Cc]hapter|[Ss]ection|[Pp]art|ＰＡＲＴ|[Nn][oO][.、]|[Ee]pisode|${INTRO}|${SPECIAL})\\s{0,4}\\d{1,4}.{0,30}$`],
  ['-14', `(?<=[\\s　])[【〔〖「『〈［\\[](?:第|[Cc]hapter)${NUM}{1,10}[章节].{0,20}$`],
  ['-16', `(?<=[\\s　]{0,4})(?:[☆★✦✧].{1,30}|${INTRO}|${SPECIAL})[ 　]{0,4}$`],
  ['-17', `^[ \\t　]{0,4}(?:${INTRO}|${SPECIAL}|[卷章]${NUM}{1,8})[ 　]{0,4}.{0,30}$`],
  ['-21', `^[一-龥]{1,20}[ 　\\t]{0,4}[(（]${NUM}{1,8}[)）][ 　\\t]{0,4}$`],
  ['-22', `^[一-龥]{1,20}[ 　\\t]{0,4}${NUM}{1,8}[ 　\\t]{0,4}$`],
].map(([id, src]) => ({ id, re: new RegExp(src, 'm') }))

const MAX_TITLE = 80
const MIN_CHAPTERS = 4
const FALLBACK_SIZE = 10000

/** 一行一行找标题，返回行号列表（同一行只算一次） */
const findHeadings = (lines, re) => {
  const out = []
  lines.forEach((line, i) => {
    const t = line.trim()
    if (!t || t.length > MAX_TITLE) return
    if (re.test('\n' + line)) out.push(i)
  })
  return out
}

// MoRead 的打分：章数越多越好；太短、太长的章、平均章长偏离 8000 字都扣分
function scoreChapters(chars) {
  const n = chars.length
  const total = chars.reduce((a, b) => a + Math.max(b, 1), 0)
  const short = chars.filter(c => c < 80).length
  const huge = chars.filter(c => c > 120000).length
  return n * 100 - short / n * 2000 - huge / n * 5000 - Math.min(Math.abs(total / n - 8000) / 8000, 5) * 30
}

/**
 * @param {string[]} lines 已去掉空行以外的原样行
 * @returns {{ title: string, from: number, to: number }[]} 每章的标题和行区间 [from, to)；分不出章返回 null
 */
function splitByRules(lines) {
  let best = null
  for (const { re } of RULES) {
    const heads = findHeadings(lines, re)
    if (heads.length < 2) continue
    const chapters = []
    if (heads[0] > 0 && lines.slice(0, heads[0]).some(l => l.trim())) chapters.push({ title: '序章', from: 0, to: heads[0] })
    heads.forEach((h, k) => chapters.push({ title: lines[h].trim(), from: h + 1, to: heads[k + 1] ?? lines.length }))
    if (chapters.length < MIN_CHAPTERS) continue
    const sc = scoreChapters(chapters.map(c => lines.slice(c.from, c.to).join('').replace(/\s/g, '').length))
    if (!best || sc > best.sc) best = { chapters, sc }
  }
  return best?.chapters ?? null
}

// ---------- 分段 ----------

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。，！？；：、）」』”]/u
/** 每行一段（中文 TXT 的惯例）；如果是英文那种「空行分段、行内硬换行」的版式，就把同段的行接起来。 */
function toParagraphs(lines) {
  const nonEmpty = lines.filter(l => l.trim()).length
  const blanks = lines.length - nonEmpty
  let blocks = 0, multi = 0, run = 0
  for (const l of [...lines, '']) {
    if (l.trim()) run++
    else if (run) { blocks++; if (run > 1) multi++; run = 0 }
  }
  const hardWrapped = blocks > 3 && blanks > nonEmpty * 0.2 && multi > blocks * 0.4
  const clean = l => l.replace(/^[\s　]+|[\s　]+$/g, '')
  if (!hardWrapped) return lines.map(clean).filter(Boolean)
  const out = []
  let cur = ''
  for (const l of [...lines, '']) {
    const t = clean(l)
    if (!t) { if (cur) out.push(cur); cur = ''; continue }
    cur = !cur ? t : cur + (CJK.test(cur.at(-1)) || CJK.test(t[0]) ? '' : ' ') + t
  }
  return out
}

// XML 不允许的控制字符
const xmlSafe = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '')
const toHtml = (title, paras, withHeading) =>
  (withHeading ? `<h2>${escXml(xmlSafe(title))}</h2>` : '') + paras.map(p => `<p>${escXml(xmlSafe(p))}</p>`).join('')

/** 没有章节标记时，按 ~1 万字一节切（在段落边界上）。 */
function splitBySize(paras) {
  const out = []
  let cur = [], size = 0
  for (const p of paras) {
    cur.push(p); size += p.length
    if (size >= FALLBACK_SIZE) { out.push(cur); cur = []; size = 0 }
  }
  if (cur.length) {
    if (out.length && size < FALLBACK_SIZE * 0.3) out[out.length - 1].push(...cur) // 零头并进上一节
    else out.push(cur)
  }
  return out
}

/**
 * @param {Buffer} buf 文件内容
 * @param {string} baseName 不含扩展名的文件名
 * @returns {{ title, author, chapters: {title, html}[], encoding, split: 'rules'|'size' }}
 */
export function txtToChapters(buf, baseName) {
  const { text: raw, encoding } = decodeText(buf)
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const { title, author } = detectMeta(baseName, text)
  const lines = text.split('\n')
  const found = splitByRules(lines)
  let chapters
  let split = 'rules'
  if (found) {
    chapters = found.map(c => ({ title: c.title, paras: toParagraphs(lines.slice(c.from, c.to)) }))
      // 只有标题没有内容的「章」（目录页里的条目）保留，但并进下一章会改变编号，这里不动
      .map(c => ({ title: c.title, html: toHtml(c.title, c.paras, true) }))
  } else {
    split = 'size'
    const paras = toParagraphs(lines)
    const parts = splitBySize(paras)
    chapters = parts.length <= 1
      ? [{ title, html: toHtml(title, parts[0] ?? [], false) }]
      : parts.map((p, i) => ({ title: `第 ${i + 1} 部分`, html: toHtml(`第 ${i + 1} 部分`, p, true) }))
  }
  if (!chapters.length) chapters = [{ title, html: '<p></p>' }]
  return { title, author, chapters, encoding, split }
}
