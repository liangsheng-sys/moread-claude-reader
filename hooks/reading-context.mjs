// UserPromptSubmit hook：每次用户在终端说话时，把当前阅读状态附给 Claude，并把这句话的字数记入陪伴足迹。
// 也把这句话和最近几条对话传过去匹配世界书（命中的条目以「[世界书]」附上）。
// 阅读器没开就什么也不输出，绝不阻塞对话。
import fs from 'node:fs'
import { configPort } from '../server/config.js'

const port = configPort()

let input = {}
try { input = JSON.parse(fs.readFileSync(0, 'utf8')) } catch {}
const prompt = String(input.prompt ?? '')
const promptChars = [...prompt].length

// 最近几条对话（最新的在前），取会话记录末尾一段，只要文字，不要工具调用
function recentMessages(file, n = 6) {
  try {
    const fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const len = Math.min(size, 256 * 1024)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, size - len)
    fs.closeSync(fd)
    const out = []
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      if (out.length >= n) break
      let e
      try { e = JSON.parse(line) } catch { continue }
      if ((e.type !== 'user' && e.type !== 'assistant') || e.isMeta) continue
      const c = e.message?.content
      const text = (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x?.type === 'text').map(x => x.text).join('\n') : '')
        .replace(/<(system-reminder|task-notification|command-[\w-]+|local-command-[\w-]+)>[\s\S]*?<\/\1>/g, '')   // 系统附加的内容不算对话
        .replace(/^\[(世界书|墨知伴读)\].*$/gm, '')
      if (/^\s*<[\w-]+>/.test(text)) continue
      if (text.trim()) out.push(text.slice(0, 1500))
    }
    return out
  } catch { return [] }
}

try {
  const res = await fetch(`http://127.0.0.1:${port}/api/context`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    // companion：伴读会话才带（开发会话的话绝不进双伴读的公共记录）
    body: JSON.stringify({ promptChars, ...(process.env.MOREAD_COMPANION === '1' && { companion: true }), prompt: prompt.slice(0, 4000), session_id: input.session_id, recent: input.transcript_path ? recentMessages(input.transcript_path) : [] }),
    signal: AbortSignal.timeout(1500),
  })
  if (res.ok) process.stdout.write(await res.text())
} catch { /* 阅读器未运行 */ }
