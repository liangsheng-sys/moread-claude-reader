// TXT 导入：识别编码、书名作者、分章，输出给 convert.js 转成 EPUB。
//
// 本文件是自己实现的，没有参考任何其它实现的代码（包括 MoRead、Legado 等同类项目）。
// 思路全部来自一般性常识：BOM / UTF-8 合法性 / 常用字统计来判断编码；
// 中文小说常见的标题写法（第N章、卷名、序章…）和英文的 Chapter N 写成逐行规则，
// 靠行长、前后文、编号连续性、各章篇幅是否合理来排除正文里偶然出现的同样字样。
import iconv from 'iconv-lite'
import { escXml } from './epub-writer.js'

// ============================ 编码 ============================

// 一批很常用的汉字（简体 + 繁体），用来给「解出来像不像正常文字」打分
const COMMON = new Set([...(
  '的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工话儿者向情部正名定女问力机给等几很业最间新什写应位因马相'
  + '的一是不了人我在有他這中大來上國個到說們為子和你地出道也時年得就那要下以生會自著去之過家學對可她裡裏後小麼心多天而能好都然沒日於起還發成事只作當想看文無開手十用主行方又如前所本見經頭面公同三已老從動兩長知民樣現分將外但身些與高意進把法此實回二理美點月明其種聲全工話兒者向情部正名定女問力機給等幾很業最間新什寫應位因馬相'
  + '他她它们您吗呢吧啊呀哦嗯么啥哪谁怎样什么为什么因为所以如果但是可是然后已经还是只是不是就是没有不会不能可以应该知道觉得时候东西事情看见听说起来出来过来回去进去这样那样一个'
)])

const hasNul = b => { for (let i = 0; i < Math.min(b.length, 4000); i++) if (b[i] === 0) return true; return false }

function validUtf8(buf) {
  // 末尾可能被截断一个字符，容忍最多 3 字节
  for (let cut = 0; cut <= 3 && cut < buf.length; cut++) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, buf.length - cut)); return true } catch { /* 再少一字节试试 */ }
  }
  return false
}

/** 解出来有多像正常文字：越高越像。按字符统计，不依赖长度。 */
function scoreText(s) {
  let cjk = 0, common = 0, bad = 0, kana = 0, other = 0, n = 0
  for (const ch of s) {
    n++
    const c = ch.codePointAt(0)
    if (c === 0xfffd) bad += 4
    else if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 0x7f && c < 0xa0)) bad += 3
    else if (c >= 0xe000 && c <= 0xf8ff) bad += 2   // 私用区：错解 Big5 / GBK 的典型产物
    else if (c >= 0x4e00 && c <= 0x9fff) { cjk++; if (COMMON.has(ch)) common++ }
    else if ((c >= 0x3040 && c <= 0x30ff)) kana++
    else if (c >= 0xff61 && c <= 0xff9f) bad += 1   // 半角片假名：多半是 GBK 被当成 Shift_JIS
    else if (c > 0x7f && !(c >= 0x2000 && c <= 0x206f) && !(c >= 0x3000 && c <= 0x303f) && !(c >= 0xff00 && c <= 0xffef)) other++
  }
  if (!n) return -1e9
  // 常用字占比是主要信号；假名只有在汉字也解得通时才加分
  const cjkQuality = cjk ? common / cjk : 0
  return (common + (cjkQuality > 0.35 ? kana * 0.8 : 0) - bad * 3 - other * 0.5 - (cjk - common) * 0.35) / n
}

const CANDIDATES = [['GB18030', 'gb18030'], ['BIG5', 'big5'], ['SHIFT_JIS', 'shift_jis'], ['EUC-JP', 'euc-jp'], ['EUC-KR', 'euc-kr']]

export function decodeText(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf)
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString('utf8'), encoding: 'UTF-8' }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2).toString('utf16le'), encoding: 'UTF-16LE' }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: iconv.decode(buf.subarray(2), 'utf-16be'), encoding: 'UTF-16BE' }
  // 没有 BOM 的 UTF-16：ASCII 字符的高字节是 0，零字节集中在奇数位或偶数位
  if (buf.length >= 4 && hasNul(buf)) {
    let even = 0, odd = 0
    const lim = Math.min(buf.length, 4000)
    for (let i = 0; i < lim; i++) if (buf[i] === 0) { if (i % 2) odd++; else even++ }
    const total = even + odd
    if (total > lim / 8 && (even > total * 0.85 || odd > total * 0.85)) {
      return odd > even ? { text: buf.toString('utf16le'), encoding: 'UTF-16LE' } : { text: iconv.decode(buf, 'utf-16be'), encoding: 'UTF-16BE' }
    }
  }
  if (validUtf8(buf)) return { text: buf.toString('utf8'), encoding: 'UTF-8' }

  // 取开头一段（在行尾处截断，避免切在双字节中间）来比较，大文件不必整篇试
  let end = Math.min(buf.length, 300000)
  if (end < buf.length) { const nl = buf.lastIndexOf(10, end); if (nl > end / 2) end = nl + 1 }
  const sample = buf.subarray(0, end)
  let best = null
  for (const [name, codec] of CANDIDATES) {
    const sc = scoreText(iconv.decode(sample, codec))
    // GB18030 排第一，分数接近时优先它（国内 TXT 绝大多数是 GBK）
    if (!best || sc > best.sc + 0.01) best = { name, codec, sc }
  }
  // 几乎全是 ASCII、中日韩候选也解不出像样的字：当作西欧单字节编码
  let high = 0
  for (let i = 0; i < sample.length; i++) if (sample[i] >= 0x80) high++
  if (best.sc < 0.15 && high < sample.length * 0.1) return { text: iconv.decode(buf, 'win1252'), encoding: 'WINDOWS-1252' }
  return { text: iconv.decode(buf, best.codec), encoding: best.name }
}

// ============================ 书名 / 作者 ============================

const NOISE_WORDS = '全本|全集|全文|全书|完整版|完整|精校版|精校|校对版|校对|精排版|精排|完结版|完结|完本|终结|未删减版|未删减|无删减|不删减|修订版|修订|增补版|增订版|插图版|珍藏版|典藏版|最新版|畅销版|电子书|手打|下载|免费|TXT|txt|Txt|EPUB|epub|MOBI|mobi|小说|附番外|含番外|附外传'
const NOISE_RE = new RegExp(`(?:${NOISE_WORDS})`, 'g')
const BRACKETS = /[（(\[【〔［][^）)\]】〕］]*[）)\]】〕］]/g

function cleanName(s) {
  s = s.replace(/https?:\/\/\S+|www\.[\w.-]+\.\w+/gi, ' ')
  // 括号里全是噪声词、数字、章数范围的整个去掉；别的括号（可能是作者 / 副标题）先留着
  s = s.replace(BRACKETS, m => {
    const inner = m.slice(1, -1).replace(NOISE_RE, '').replace(/[\d\s\-~～至到章回节卷+＋.、,，_]|[上中下]部?|[A-Za-z]{0,2}/g, '')
    return inner ? m : ' '
  })
  return s.replace(NOISE_RE, ' ').replace(/[_]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^[\s_\-—–·:：,，、.]+|[\s_\-—–·:：,，、]+$/g, '')
}

const cleanAuthor = a => {
  a = (a ?? '').replace(NOISE_RE, ' ').replace(/^[\s:：]+/, '').replace(/\s*(?:著|编著|编|撰|作品集|作品|出品|译|主编|\bby\b)\s*$/i, '').replace(/[》」』】）)]+$/, '').replace(/^[《「『【（(]+/, '').trim()
  if (!a || a.length > 30 || /[。！？，；,;!?《》<>]/.test(a) || /^(?:不详|佚名|未知|unknown|n\/a)$/i.test(a)) return ''
  return a
}
const cleanTitle = t => {
  t = (t ?? '').replace(/^[\s:：]+/, '').replace(/^[《「『【]+|[》」』】]+$/g, '').replace(/\s+/g, ' ').trim()
  return t.length > 80 ? '' : t
}

/** 从文件名推断（可能得到 title / author / 两者都有） */
function metaFromName(base) {
  let s = base.trim()
  // 《书名》作者 / 作者《书名》
  const q = s.match(/^(.*?)《([^》]+)》(.*)$/)
  if (q) {
    const t = cleanTitle(q[2])
    let a = cleanName(q[1] + ' ' + q[3]).replace(/^(?:作者|作\s*者|by)\s*[:：]?\s*|\s*(?:作者|by)\s*[:：]?\s*/gi, ' ').trim()
    return { title: t, author: cleanAuthor(a), structured: true }
  }
  s = cleanName(s)
  s = s.replace(/^\s*[\[【（(][^\]】）)]*[\]】）)]\s*(?=\S)/, '')    // 开头的分类标签「[玄幻]」
  let tail = ''
  s = s.replace(/\s*[（(【\[]([^）)】\]]{1,12})[）)】\]]\s*$/, (m0, a) => { if (/^[一-鿿·]{2,4}$/.test(a)) tail = a; return '' })   // 结尾「（作者）」
  if (tail) { const r = metaFromName(s); return r.author ? r : { ...r, author: cleanAuthor(tail) } }
  let m = s.match(/^(.+?)\s*[\s_\-—–·:：]?\s*(?:作\s*者|作者)\s*[:：_\-]?\s*(.+)$/)
  if (m) return { title: cleanTitle(cleanName(m[1])), author: cleanAuthor(m[2]), structured: true }
  m = s.match(/^(.+?)\s+by\s+(.+)$/i) ?? s.match(/^(.+?)\s*[_－\-—–]\s*by\s+(.+)$/i)
  if (m) return { title: cleanTitle(m[1]), author: cleanAuthor(m[2]), structured: true }
  m = s.match(/^(.+?)\s*(?:_|\s+[-—–－]\s+|—|－)\s*(.+)$/)
  if (m) return { title: cleanTitle(m[1]), author: cleanAuthor(m[2]), structured: true, ambiguous: true }
  m = s.match(/^(.+?)\s+([一-鿿·]{2,4})$/)    // 「书名 作者」只有一个空格，需要正文佐证才采信
  if (m && m[1].length >= 2) return { title: cleanTitle(m[1]), author: '', guess: cleanAuthor(m[2]), whole: cleanTitle(s) }
  return { title: cleanTitle(s), author: '' }
}

/** 从正文开头的「书名：」「作者：」「Title:」「Author:」「by X」行推断 */
function metaFromText(text) {
  const lines = text.slice(0, 6000).split(/\r?\n/, 60)
  let title = '', author = ''
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/^[\s　]+|[\s　]+$/g, '')
    if (!l || l.length > 100) continue
    let m
    if (!title && (m = l.match(/^(?:书\s*名|書\s*名|作品名称|小说名称?|Title)\s*[:：]\s*(.+)$/i))) title = cleanTitle(m[1])
    if (!author && (m = l.match(/(?:^|[\s　])(?:作\s*者|Author|著\s*者)\s*[:：]\s*([^\s　].*)$/i))) author = cleanAuthor(m[1])
    if (!author && i < 25 && (m = l.match(/^by\s+([A-Z][^.,;:]{1,40})$/i))) author = cleanAuthor(m[1])
    if (!author && i < 25 && (m = l.match(/^([一-鿿·]{2,6})\s*著$/))) author = cleanAuthor(m[1])
    if (!title && i < 6 && (m = l.match(/^《([^》]{1,40})》\s*(?:作者[:：]\s*\S+)?$/))) title = cleanTitle(m[1])
  }
  return { title, author }
}

export function detectMeta(baseName, text = '') {
  const f = metaFromName(String(baseName ?? ''))
  const t = metaFromText(String(text ?? ''))
  let title = f.title, author = f.author
  if (f.ambiguous && t.title && t.title !== f.title) {
    if (t.title === f.author) { title = f.author; author = f.title } else { title = t.title; author = t.author || '' }
  } else if (f.ambiguous && t.author) {
    // 「A_B」到底哪个是书名：看正文里的作者行
    if (t.author === f.author) { /* 正文印证了 A=书名 */ } else if (t.author === f.title) { title = f.author; author = f.title }
  }
  if (!author && f.guess && t.author && t.author === f.guess) { title = f.title; author = f.guess }
  else if (!author && f.guess && !t.author) title = f.whole
  // 文件名只是个无结构的名字（如 pride.txt）时，正文里明写的书名更可信
  if (t.title && (!f.structured || !title)) { if (!f.structured && title && t.title.toLowerCase() !== title.toLowerCase()) title = t.title; else if (!title) title = t.title }
  if (!author) author = t.author
  if (!title) title = f.whole ?? ''
  return { title: title || '未命名书籍', author: author || '' }
}

// ============================ 分章 ============================

const CN_NUM = '零〇一二三四五六七八九十百千万两壹贰貳叁參肆伍陆陸柒捌玖拾佰仟廿卅'
const NUM = `(?:[0-9０-９]+|[${CN_NUM}]+)`
const TERM = /[。！？…”」』）)!?.．"'’—~～:：]$/
const SEP = /^[\s　:：.．、,，\-－—–·_|｜]/
const CN_UNITS = ['章', '回', '节', '節', '话', '話', '折', '集', '篇', '幕', '部', '卷']
const CONTAINER = new Set(['卷', '部', '篇'])
const SPECIAL_CN = /^(序章|序言|序幕|序|引子|楔子|前言|自序|代序|后序|後序|序曲|终章|終章|尾声|尾聲|后记|後記|跋|后话|大结局|完结感言|番外篇?|外传|外傳|附录|附錄|作者的话|内容简介|內容簡介|简介)(?:[\s　:：.．、\-－—·]*(.{0,30}))?$/
const SPECIAL_EN = /^(prologue|epilogue|preface|introduction|foreword|afterword|appendix|author'?s note)\b[\s.:—-]*(.{0,40})$/i
const EN_WORDS = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[- ]\\w+)?|thirty(?:[- ]\\w+)?|forty(?:[- ]\\w+)?|fifty(?:[- ]\\w+)?|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|the\\s+\\w+)'
const EN_CH = new RegExp(`^(chapter|chap\\.?)\\s+(\\d{1,4}|[ivxlcdm]{1,8}|${EN_WORDS})(?=$|[\\s.:,—–\\-)])[\\s.:,—–\\-)]*(.*)$`, 'i')
const EN_PART = new RegExp(`^(part|book|volume|vol\\.?|act)\\s+(\\d{1,3}|[ivxlcdm]{1,8}|${EN_WORDS})(?=$|[\\s.:,—–\\-)])[\\s.:,—–\\-)]*(.*)$`, 'i')

const width = s => { let w = 0; for (const ch of s) w += ch.charCodeAt(0) > 0x2e7f ? 2 : 1; return w }
const trimLine = l => l.replace(/^[\s　]+|[\s　]+$/g, '')
const isIndented = l => /^(?:[　\t]| {2,})/.test(l)
const isCjk = s => /[㐀-鿿]/.test(s)

const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 壹: 1, 贰: 2, 貳: 2, 叁: 3, 參: 3, 肆: 4, 伍: 5, 陆: 6, 陸: 6, 柒: 7, 捌: 8, 玖: 9 }
const CN_UNIT = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000, 廿: 20, 卅: 30 }
function numValue(s) {
  s = s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  if (/^\d+$/.test(s)) return +s
  if (/^[IVXLCDM]+$/i.test(s)) {
    const v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
    let t = 0
    const u = s.toUpperCase()
    for (let i = 0; i < u.length; i++) { const a = v[u[i]], b = v[u[i + 1]] ?? 0; t += a < b ? -a : a }
    return t
  }
  let total = 0, cur = 0, sec = 0
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = cur * 10 + CN_DIGIT[ch]
    else if (ch === '万') { sec = (sec + cur) * 10000; total += sec; sec = 0; cur = 0 }
    else if (ch in CN_UNIT) { const u = CN_UNIT[ch]; if (u >= 20) { sec += u; cur = 0 } else { sec += (cur || 1) * u; cur = 0 } }
  }
  return total + sec + cur
}

/**
 * 每行最多产生一个候选：{ set, title, bare, num, weak }
 * set 是规则组名；同一组里的候选互相印证（数量、篇幅）。
 */
function classifyLine(lines, i) {
  const raw = lines[i]
  const t = trimLine(raw)
  if (!t || t.length > 70) return null
  const prev = i > 0 ? lines[i - 1] : ''
  const prevBlank = i === 0 || !prev.trim()
  const prevTerm = prevBlank || TERM.test(trimLine(prev))
  let m

  // —— 中文：第N章 / 回 / 节 / 卷 ……
  if ((m = t.match(new RegExp(`^第\\s*(${NUM})\\s*(${CN_UNITS.join('|')})(?![的了里中之])(.*)$`)))) {
    const rest = m[3]
    const sep = SEP.test(rest)
    const body = rest.replace(/^[\s　:：.．、,，\-－—–·_|｜]+/, '').trim()
    if (/^[，。！？；,;!?]/.test(rest) || /[。！？]/.test(body) && !/[”」』]$/.test(body)) return null
    if (rest && !sep && (!prevTerm || /[，、；“”「」]/.test(rest) || rest.length > 25)) return null   // 「第三章说过……」之类的正文句子
    if (!prevBlank && !prevTerm && width(t) > 56) return null
    if (width(t) > 90) return null
    return { set: 'cn' + m[2], title: t.replace(/[\s　]+/g, ' '), bare: !body, num: numValue(m[1]) }
  }
  if ((m = t.match(new RegExp(`^卷\\s*(${NUM})(?=$|[\\s\\u3000:：.．、\\-－—])\\s*(.*)$`))) && prevTerm) {
    return { set: 'cn卷', title: t.replace(/[\s　]+/g, ' '), bare: !m[2], num: numValue(m[1]) }
  }
  if ((m = t.match(SPECIAL_CN)) && prevTerm && !/[。，！？；]/.test(t) && width(t) <= 40) {
    return { set: 'special', title: t.replace(/[\s　]+/g, ' '), bare: !m[2], num: 0 }
  }

  // —— 英文
  if (t.length <= 80 && prevBlank) {
    if ((m = t.match(EN_CH)) && !/[a-z]{3,}\s+[a-z]{3,}\s+[a-z]{3,}.*[a-z]\.$/.test(m[3])) {
      return { set: 'enChapter', title: t.replace(/\s*\]\s*$/, '').replace(/\s+/g, ' '), bare: !m[3].replace(/[\]\s]/g, ''), num: numValue(/^\d+$|^[ivxlcdm]+$/i.test(m[2]) ? m[2] : '0') }
    }
    if ((m = t.match(EN_PART)) && width(m[3]) < 60 && !/[a-z]{3,}\s+[a-z]{3,}\s+[a-z]{3,}.*\.$/.test(m[3])) {
      return { set: 'enPart', title: t.replace(/\s+/g, ' '), bare: !m[3].trim(), num: 0 }
    }
    if ((m = t.match(SPECIAL_EN)) && t.length <= 60) return { set: 'special', title: t.replace(/\s+/g, ' '), bare: !m[2], num: 0 }
  }

  // —— 弱规则：纯数字、「一、」、罗马数字加标题。必须前后文干净，且编号要连续
  const nextBlank = i + 1 >= lines.length || !lines[i + 1].trim()
  if (t.length <= 40 && prevTerm) {
    if ((m = t.match(/^(\d{1,4})\s*$/)) && prevBlank && nextBlank) return { set: 'wDigit', title: m[1], bare: false, num: +m[1], weak: true, bareNum: true }
    if ((m = t.match(/^(\d{1,4})\s*[.、．)）]\s*(\S.{0,30})$/)) && !/[。！？]$/.test(t)) return { set: 'wDigit', title: t, bare: false, num: +m[1], weak: true }
    if ((m = t.match(new RegExp(`^[（(]?([${CN_NUM}]{1,6})[)）]?\\s*[、.．]\\s*(.{0,30})$`))) && !/[。！？，]$/.test(t)) {
      return { set: 'wCn', title: t.replace(/[、.．]\s*$/, ''), bare: false, num: numValue(m[1]), weak: true }
    }
    if ((m = t.match(new RegExp(`^[（(]?([${CN_NUM}]{1,6})[)）]?\\s*$`))) && prevBlank && nextBlank) return { set: 'wCn', title: m[1], bare: false, num: numValue(m[1]), weak: true, bareNum: true }
  }
  if (prevBlank && nextBlank && t.length <= 70 && (m = t.match(/^([IVXLC]{1,8})\.\s+(\S.{0,60})$/)) && !/[a-z]{3,}\s+[a-z]{3,}\s+[a-z]{3,}.*[a-z]\.$/.test(t)) {
    return { set: 'wRoman', title: t, bare: false, num: numValue(m[1]), weak: true }
  }
  if (prevBlank && nextBlank && (m = t.match(/^([IVXLC]{1,8})\.?$/))) return { set: 'wRoman', title: m[1], bare: false, num: numValue(m[1]), weak: true, bareNum: true }
  return null
}

/** 弱规则的编号必须从 1 起连续，不连续的剔除 */
function filterSequence(cands) {
  // 有带标题的候选（「II. THE RED-HEADED LEAGUE」）时只用它们，单独的「II.」多半是正文里的小节号
  const titled = cands.filter(c => !c.bareNum)
  if (titled.length >= 3) cands = titled
  const out = []
  let expect = 1
  for (const c of cands) {
    if (c.num === expect) { out.push(c); expect++ } else if (c.num === 1) { out.push(c); expect = 2 }   // 目录之后编号重新从 1 开始
  }
  return out
}

const nonWs = lines => { let n = 0; for (const l of lines) n += l.replace(/\s/g, '').length; return n }

/** 在 lines 里选出分章点。返回 [{ line, title, bare, kind }] 或 null */
function findHeadings(lines) {
  const byLine = []
  const sets = new Map()
  for (let i = 0; i < lines.length; i++) {
    const c = classifyLine(lines, i)
    if (!c) continue
    c.line = i
    byLine.push(c)
    if (!sets.has(c.set)) sets.set(c.set, [])
    sets.get(c.set).push(c)
  }
  if (!byLine.length) return null
  const specials = sets.get('special') ?? []

  const trial = (main, extras) => {
    let heads = [...main, ...extras].sort((a, b) => a.line - b.line)
    heads = dropToc(lines, heads)
    const mainSet = new Set(main)
    const mainLeft = heads.filter(h => mainSet.has(h)).length
    if (mainLeft < 3) return null
    const sizes = segmentSizes(lines, heads)
    const total = sizes.reduce((a, b) => a + b, 0) || 1
    const nz = sizes.filter(x => x > 0).sort((a, b) => a - b)
    if (Math.max(...sizes) / total > 0.92) return null          // 篇幅过于悬殊：多半是正文里的偶然匹配
    const median = nz[nz.length >> 1] ?? 0
    return { heads, n: mainLeft, median, weak: !!main[0]?.weak }
  }

  const results = []
  for (const [name, list] of sets) {
    if (name === 'special') continue
    const weak = list[0].weak
    const main = weak ? filterSequence(list) : list
    if (main.length < 3) continue
    // 容器（卷 / 部 / Part）作为大标题一起收进来，条件是它自己不是主规则
    const extras = [...specials]
    for (const [n2, l2] of sets) if (n2 !== name && !weak && (n2 === 'enPart' || (n2.startsWith('cn') && CONTAINER.has(n2.slice(2)))) && !(name.startsWith('cn') && CONTAINER.has(name.slice(2)) && n2.startsWith('cn'))) extras.push(...l2)
    const r = trial(main, weak ? [] : extras)
    if (r && r.median >= (weak ? 120 : 30)) results.push({ name, ...r })
  }
  if (!results.length) return null
  const strong = results.filter(r => !r.weak)
  const pool = strong.length ? strong : results
  // 章数最多的胜出；同数时偏好前面列出的（顺序即发现顺序）
  pool.sort((a, b) => b.n - a.n)
  return pool[0].heads
}

/** 目录页：连续 ≥3 个标题之间几乎没有正文，说明是目录而不是真标题，把它们还给正文 */
function dropToc(lines, heads) {
  const empty = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1].line : lines.length
    return nonWs(lines.slice(h.line + 1, end).filter(l => !isRule(l))) <= 8
  })
  const out = []
  for (let k = 0; k < heads.length;) {
    if (empty[k] && k + 1 <= heads.length) {
      let j = k
      while (j < heads.length && empty[j]) j++
      // 区间 [k, j) 都是空的，heads[j]（若有）是它们后面第一个有正文的
      if (j - k >= 3) { k = j; continue }   // 目录：整段丢掉
    }
    out.push(heads[k]); k++
  }
  return out
}

function segmentSizes(lines, heads) {
  const sizes = []
  for (let k = 0; k < heads.length; k++) {
    const end = k + 1 < heads.length ? heads[k + 1].line : lines.length
    sizes.push(nonWs(lines.slice(heads[k].line + 1, end)))
  }
  return sizes
}

const isRule = l => /^\s*[-=_*~·.]{5,}\s*$/.test(l)

// ============================ 段落 ============================

/** 看整篇的排版风格：空行分段？硬换行？每行一段？ */
function layoutOf(lines) {
  const body = lines.filter(l => l.trim())
  const blanks = lines.length - body.length
  const widths = body.map(l => width(trimLine(l))).sort((a, b) => a - b)
  const mx = widths.length ? widths[Math.floor(widths.length * 0.9)] : 0
  const nearMax = body.filter(l => width(trimLine(l)) >= mx - 4).length
  const wrapped = mx >= 24 && mx <= 160 && nearMax / Math.max(1, body.length) >= 0.4
  return { blankDoc: blanks / Math.max(1, body.length) >= 0.25, wrapped, mx }
}

function joinPieces(a, b) {
  // 两边都是 ASCII 单词字符才补空格；中文接缝不补
  return (/[\x21-\x7e]$/.test(a) && /^[\x21-\x7e]/.test(b)) || /[a-z,.;:!?'"”’)]$/i.test(a) && /^[A-Za-z0-9“‘("']/.test(b) ? a + ' ' + b : a + b
}

function toParagraphs(lines, lay) {
  const paras = []
  let cur = null, prevRaw = null
  const flush = () => { if (cur !== null) { const p = cur.replace(/[ \t　]+/g, ' ').trim(); if (p) paras.push(p) } cur = null }
  for (const raw of lines) {
    if (!raw.trim()) { flush(); prevRaw = null; continue }
    if (isRule(raw)) { flush(); prevRaw = null; continue }
    const t = trimLine(raw)
    if (cur === null) { cur = t; prevRaw = raw; continue }
    let brk
    if (isIndented(raw)) brk = true
    else if (lay.wrapped) {
      const w = width(trimLine(prevRaw))
      brk = lay.blankDoc ? w < lay.mx * 0.6 && TERM.test(trimLine(prevRaw)) : w < lay.mx - 6 && TERM.test(trimLine(prevRaw))
    } else brk = !lay.blankDoc    // 没有硬换行：不空行文档里每行一段；空行文档里块内的行视为同一段
    if (brk) { flush(); cur = t } else cur = joinPieces(cur, t)
    prevRaw = raw
  }
  flush()
  // 过长的段（整篇一行）按句子拆开
  const out = []
  for (const p of paras) {
    if (p.length <= 3000) { out.push(p); continue }
    const sents = p.match(/[^。！？!?]*[。！？!?]+[”」』）)"']*|[^。！？!?]+$/g) ?? [p]
    let acc = ''
    for (const s of sents) { if (acc && acc.length + s.length > 800) { out.push(acc); acc = '' } acc += s }
    if (acc) out.push(acc)
  }
  return out
}

const xmlSafe = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '')
const para = p => `<p>${escXml(xmlSafe(p))}</p>`
const cleanHeadTitle = s => xmlSafe(s).replace(/\s+/g, ' ').trim().slice(0, 80)

/** 一段文字的「字数」：汉字算一个，英文单词算两个，用来估篇幅 */
const units = s => { const cjk = (s.match(/[㐀-鿿]/g) ?? []).length; const words = (s.replace(/[㐀-鿿]/g, ' ').match(/[A-Za-z0-9À-ɏ]+/g) ?? []).length; return cjk + words * 2 }

// ============================ 入口 ============================

const SIZE_TARGET = 10000

export function txtToChapters(buf, baseName) {
  const { text: raw, encoding } = decodeText(buf)
  const meta = detectMeta(baseName, raw)
  let text = raw.replace(/\r\n?/g, '\n').replace(/^﻿/, '')
  // 古腾堡的公版书带一大段版权说明，只留正文
  const gs = text.match(/^\*{3} ?START OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*\n/m)
  if (gs) { text = text.slice(gs.index + gs[0].length); const ge = text.search(/^\*{3} ?END OF (?:THE|THIS) PROJECT GUTENBERG/m); if (ge >= 0) text = text.slice(0, ge) }
  text = text.replace(/\[Illustration[^\]\n]*(?:\n[^\]\n]+){0,4}\]/g, '')   // 古腾堡英文本里的插图占位
  const lines = text.split('\n').map(l => l.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''))
  const lay = layoutOf(lines)
  const cjkDoc = isCjk(text.slice(0, 20000))

  const heads = findHeadings(lines)
  if (heads) {
    // 编号单独成行、标题在下一行的（「第三回」＋ 下一行回目）：把标题并进来
    const consumed = new Set()
    for (const h of heads) {
      if (!h.bare) continue
      for (let j = h.line + 1; j < Math.min(lines.length, h.line + 7); j++) {
        const t = trimLine(lines[j])
        if (!t || isRule(lines[j])) continue
        const isHead = heads.some(x => x.line === j)
        const okLen = cjkDoc ? t.length <= 30 && !/[。！？“]/.test(t) : t.length <= 60 && t.split(/\s+/).length <= 10
        if (!isHead && okLen) { h.title += ' ' + t.replace(/[\s　]+/g, ' '); consumed.add(j) }
        break
      }
    }
    const segs = []
    for (let k = 0; k < heads.length; k++) {
      const end = k + 1 < heads.length ? heads[k + 1].line : lines.length
      segs.push({ title: heads[k].title, lines: lines.slice(heads[k].line + 1, end).filter((_, off) => !consumed.has(heads[k].line + 1 + off)) })
    }
    // 空章（卷名后面紧跟章名）：卷名并进下一章的标题
    const merged = []
    let pending = ''
    for (const s of segs) {
      const body = nonWs(s.lines.filter(l => !isRule(l)))
      if (body <= 8) { pending = pending ? `${pending} · ${s.title}` : s.title; continue }
      merged.push({ title: pending ? `${pending} · ${s.title}` : s.title, lines: s.lines })
      pending = ''
    }
    const chapters = []
    const pre = lines.slice(0, heads[0].line)
    if (nonWs(pre.filter(l => !isRule(l))) >= 60) chapters.push({ title: cjkDoc ? '序章' : 'Preface', lines: pre })
    chapters.push(...merged)
    const out = chapters.map(c => ({ title: cleanHeadTitle(c.title), paras: toParagraphs(c.lines, lay) })).filter(c => c.paras.length)
    if (out.length >= 3) {
      return {
        ...meta, encoding, split: 'rules',
        chapters: out.map(c => ({ title: c.title, html: `<h2>${escXml(c.title)}</h2>` + c.paras.map(para).join('') })),
      }
    }
  }

  // 分不出章：按字数在段落边界切
  const paras = toParagraphs(lines, lay)
  const chunks = []
  let cur = [], size = 0
  for (const p of paras) {
    const u = units(p)
    if (cur.length && size + u > SIZE_TARGET * 1.2 || (size >= SIZE_TARGET)) { chunks.push(cur); cur = []; size = 0 }
    cur.push(p); size += u
  }
  if (cur.length) chunks.push(cur)
  // 最后一块太碎就并回前一块
  if (chunks.length > 1 && units(chunks.at(-1).join('')) < SIZE_TARGET * 0.15) chunks[chunks.length - 2].push(...chunks.pop())
  const chapters = chunks.map((c, i) => ({ title: chunks.length === 1 ? meta.title : `第 ${i + 1} 部分`, html: c.map(para).join('') }))
  if (!chapters.length) chapters.push({ title: meta.title, html: '<p></p>' })
  return { ...meta, encoding, split: 'size', chapters }
}
