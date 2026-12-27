// 伴读会话上报：当前用的模型、这一轮是否结束。伴读由 scripts/companion.mjs 启动，会带环境变量 MOREAD_COMPANION=1；
// 开发会话没有这个变量，什么都不做（否则开发会话的模型会盖掉伴读的显示）。
// 用在 SessionStart（input.model，可能没有）、PostModelSwitch（to_model）、Stop（读对话记录末尾最后一条助手消息的 model，并告诉阅读器这一轮结束）。
// 要快、出错静默：只读文件末尾 64KB，请求超时 1 秒。
import fs from 'node:fs'
import { configPort } from '../server/config.js'

if (process.env.MOREAD_COMPANION !== '1') process.exit(0)

function lastModel(file) {
  const fd = fs.openSync(file, 'r')
  try {
    // 末尾 64KB 里没有助手消息（最后一轮全是超长工具结果）就再往前翻，最多读 2MB
    for (let size = 64 * 1024; size <= 2 * 1024 * 1024; size *= 8) {
      const len = fs.fstatSync(fd).size
      const start = Math.max(0, len - size)
      const buf = Buffer.alloc(len - start)
      fs.readSync(fd, buf, 0, buf.length, start)
      const lines = buf.toString('utf8').split('\n')
      if (start > 0) lines.shift()   // 第一行可能被截断
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"model"')) continue
        try {
          const m = JSON.parse(lines[i])
          if (m.type === 'assistant' && typeof m.message?.model === 'string' && !m.message.model.startsWith('<')) return m.message.model
        } catch { /* 跳过 */ }
      }
      if (start === 0) break
    }
  } finally { fs.closeSync(fd) }
  return null
}

/** 这一轮如果是用户在终端里问的，返回答的文字（双伴读时 Gemini 才接得上，服务端只在双伴读开着时记）。阅读器送来的消息触发的一轮返回空 */
function terminalReply(file) {
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n')
  const out = []
  for (let i = lines.length - 1; i >= 0; i--) {
    let e
    try { e = JSON.parse(lines[i]) } catch { continue }
    const c = e.message?.content
    if (e.type === 'assistant' && Array.isArray(c)) out.unshift(...c.filter(x => x.type === 'text').map(x => x.text))
    if (e.type !== 'user' || e.isMeta || (Array.isArray(c) && c.every(x => x.type === 'tool_result'))) continue
    const text = (typeof c === 'string' ? c : (c ?? []).filter(x => x.type === 'text').map(x => x.text).join('\n')).trim()
    return /^[</]/.test(text) ? '' : out.join('\n').trim().slice(0, 3000)
  }
  return ''
}

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  const body = {}
  const event = input.hook_event_name
  if (event === 'SessionStart' && input.model) body.model = input.model
  else if (event === 'PostModelSwitch' && input.to_model) body.model = input.to_model
  else if (event === 'Stop') {
    body.idle = true
    if (input.transcript_path) { const m = lastModel(input.transcript_path); if (m) body.model = m }
    try { const r = input.transcript_path ? terminalReply(input.transcript_path) : ''; if (r) { body.reply = r; body.session_id = input.session_id } } catch { /* 读不了就不带 */ }
  }
  const base = `http://127.0.0.1:${configPort()}`
  const jobs = []
  if (Object.keys(body).length) {
    body.backend = 'claude'   // 1.7：在线的伴读是 Claude（Gemini 伴读由 scripts/companion-agy.mjs 上报 agy）
    jobs.push(fetch(`${base}/api/companion/status`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(500),
    }).catch(() => {}))
  }
  // 会话开始：载入核心记忆（全局的 + 当前在读这本的）。阅读器没开就什么都不输出
  let core = ''
  if (event === 'SessionStart') {
    jobs.push((async () => {
      try {
        const r = await fetch(`${base}/api/memories/core`, { signal: AbortSignal.timeout(500) })
        if (!r.ok) return
        const list = (await r.json()).memories ?? []
        if (list.length) core = `[墨知伴读] 核心记忆：${list.map(m => m.content.replace(/\s+/g, ' ')).join(' ｜ ')}`
      } catch { /* 阅读器未运行 */ }
    })())
  }
  await Promise.all(jobs)
  if (core) process.stdout.write(core + '\n')
} catch { /* 静默 */ }
