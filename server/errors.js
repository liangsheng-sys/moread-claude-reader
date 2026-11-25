// 报错记录：服务端各处出的错（接口、MCP 工具、书的解析 / 识别 / 向量索引、主动陪读派发）和阅读器页面里的脚本错误，
// 都追加到 data/errors.jsonl，只留最近 500 条 / 1MB。用户在「足迹」页能看到，并能一键复制成可贴进 issue 的文字
// （去掉书名、用户名、路径，不含书的内容、批注和对话）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MAX_LINES = 500
const MAX_BYTES = 1024 * 1024
let file = null

export function initErrors(dataDir) {
  file = path.join(dataDir, 'errors.jsonl')
}

const recent = new Map()   // 同一处同一条消息 10 秒内只记一次（防止循环里刷屏）

/** 记一条报错。source：http / mcp / library / embed / ocr / proactive / process / web；extra 里放位置等短字段。 */
export function recordError(source, err, extra = {}) {
  if (!file) return
  try {
    const message = String(err?.message ?? err ?? '').slice(0, 1000) || '（没有消息）'
    const sig = `${source}|${extra.where ?? ''}|${message}`
    const t = Date.now()
    if (t - (recent.get(sig) ?? 0) < 10000) return
    recent.set(sig, t)
    if (recent.size > 200) recent.clear()
    const stack = typeof err?.stack === 'string' ? err.stack.split('\n').slice(1, 7).map(l => l.trim()).join('\n') : (extra.stack ?? '')
    const { stack: _, ...rest } = extra
    const entry = { at: new Date().toISOString(), source, message, ...rest, stack: String(stack).slice(0, 1500) }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify(entry) + '\n')
    trim()
  } catch { /* 记错本身出错时不能再抛 */ }
}

function trim() {
  const size = fs.statSync(file).size
  if (size < MAX_BYTES && (size < 200 * 1024 || readLines().length <= MAX_LINES)) return
  const keep = readLines().slice(-Math.floor(MAX_LINES * 0.8))
  while (keep.length && Buffer.byteLength(keep.join('\n')) > MAX_BYTES * 0.8) keep.shift()
  fs.writeFileSync(file, keep.join('\n') + '\n')
}

const readLines = () => {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) } catch { return [] }
}

/** 最近的报错，新的在前。 */
export function listErrors(limit = 50) {
  return readLines().slice(-limit).reverse().map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}

// ---------- 复制给开发者 ----------

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 去掉隐私：书名 / 书的文件名换成 bookId，本机路径、用户名换成占位符。 */
// 本机路径的开头：盘符、/Users、/home、~、或已经换成占位符的目录
const PATH_HEAD = String.raw`(?:(?<![A-Za-z])[A-Za-z]:[\\/]|/(?:Users|home)/|~[\\/]|<(?:书库|data|app)>[\\/])`
// 路径里常有空格和括号：带扩展名的一直吃到这一行最后一个「.扩展名」（宁可多遮，也不漏出文件名）
const PATH_WITH_EXT = new RegExp(PATH_HEAD + String.raw`[^\n"'<>|*?\x60]*\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?)?`, 'g')
// 没有扩展名的（目录）：遇到引号、括号或行尾为止
const PATH_NO_EXT = new RegExp(PATH_HEAD + String.raw`[^\n"'<>|*?()\x60]*`, 'g')

/** 一段本机路径只留：依赖库 node_modules 之后的部分，或者「占位符 + 扩展名 + 行列号」。 */
function redactPath(m) {
  const i = m.search(/node_modules[\\/]/)
  if (i >= 0) return m.slice(i)
  const pos = m.match(/:\d+(:\d+)?$/)?.[0] ?? ''
  const head = m.match(/^<(书库|data|app)>/)?.[0]
  // 程序自己的源码路径不涉及隐私，留着方便定位（书库、data 目录比程序目录长，会先被换掉）
  if (head === '<app>') return m
  return `${head ? head + '/…' : '<path>'}${path.extname(m.slice(0, m.length - pos.length))}${pos}`
}

export function makeRedactor({ books = [], dirs = [] } = {}) {
  const pairs = []
  for (const b of books) {
    const tag = `[book:${b.id}]`
    for (const s of [b.title, b.rel, b.rel && path.basename(b.rel), b.rel && path.basename(b.rel, path.extname(b.rel)), b.file]) {
      if (s && String(s).trim().length >= 2) pairs.push([String(s), tag])
    }
  }
  for (const [dir, tag] of dirs) if (dir) { pairs.push([dir, tag]); pairs.push([dir.replace(/\\/g, '/'), tag]) }
  const home = os.homedir()
  pairs.push([home, '~'], [home.replace(/\\/g, '/'), '~'])
  // 长的先换，免得短的把长的切碎
  pairs.sort((a, b) => b[0].length - a[0].length)
  const user = os.userInfo().username
  return s => {
    // 堆栈里的 file:/// 地址是转义过的，先还原成普通路径再替换
    let out = String(s ?? '').replace(/file:\/\/\/([^\s)'"]+)/g, (m, p) => { try { return decodeURIComponent(p) } catch { return p } })
    for (const [from, to] of pairs) out = out.replace(new RegExp(escRe(from), 'gi'), to)
    out = out.replace(PATH_WITH_EXT, redactPath).replace(PATH_NO_EXT, m => /^<(书库|data|app)>[\\/]?$/.test(m) ? m : redactPath(m))
    // 用户名放在路径之后换：先换会在路径中间插进「<」，把路径截断，后半段就漏出来了
    if (user && user.length >= 3) out = out.replace(new RegExp(`\\b${escRe(user)}\\b`, 'gi'), '<user>')
    return out
  }
}

export function errorReport({ version, build, redact, limit = 15, extra = [] }) {
  const errs = listErrors(limit)
  const lines = [
    '### CC伴读 报错信息',
    '',
    `- 版本：${version}（build ${build}）`,
    `- 系统：${os.type()} ${os.release()} ${os.arch()}`,
    `- Node：${process.version}`,
    ...extra.map(e => `- ${e}`),
    `- 最近 ${errs.length} 条报错（新的在前）：`,
    '',
    '```',
  ]
  if (!errs.length) lines.push('（没有记录到报错）')
  for (const e of errs) {
    const where = [e.source, e.where, e.tool && `tool=${e.tool}`, e.bookId && `book=${e.bookId}`].filter(Boolean).join(' · ')
    lines.push(`[${e.at}] ${where}`)
    lines.push(`  ${redact(e.message)}`)
    if (e.stack) lines.push(...redact(e.stack).split('\n').slice(0, 4).map(l => `    ${l}`))
  }
  lines.push('```', '', '（不含书的内容、批注和对话；书名已换成编号，路径和用户名已隐去。）')
  return lines.join('\n')
}
