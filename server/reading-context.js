// 「用户此刻的阅读上下文」那几行 [墨知伴读]：正在读哪本书第几页、选中的文字、有没有未读消息、世界书、跨书联想。
// 两处共用（1.7 从 index.js 的 /api/context 抽出来）：
// - Claude 伴读：hooks/reading-context.mjs（UserPromptSubmit）→ POST /api/context，用户在终端说一句附一次；
// - Gemini 伴读：scripts/companion-agy.mjs 每条消息交给 agy 前 → GET /api/context?for=agy，拼在消息前面。
//   收件箱消息本身已带世界书、跨书联想和回复语言（/api/inbox/pending），所以 agy 这边只要前两行，不提示「调用 get_questions」。
import * as store from './store.js'
import { getBook, summary, currentBookId } from './library.js'
import { worldInfoFor, isCompanionSession } from './persona-api.js'
import { crossLinks } from './notes-index.js'
import { replyLangLine } from './i18n.js'
import { cleanLine, fenceText } from './inbox.js'
import { duoOn } from './speakers.js'
import { waitingFor } from './duo.js'

const unitOf = b => b?.meta?.format === 'pdf' ? '页' : '节'
const SELECTION_FRESH_MS = 30 * 60000

/**
 * @param {object} o
 * @param {string} [o.prompt] 终端里这句话（有它才匹配世界书和跨书联想）
 * @param {string[]} [o.recent] 最近几条对话（最新的在前），参与世界书匹配
 * @param {string} [o.sessionId] 终端会话 id（判断是不是伴读会话，决定带不带角色卡内嵌世界书）
 * @param {boolean} [o.inboxHint=true] 有未读消息时提示「调用 get_questions」（agy 驱动自己投递，不要）
 * @param {boolean} [o.langLine=true] 末尾附「回复语言」一行（agy 驱动收到的消息里已经有了）
 * @param {boolean} [o.fence=false] 书名、选中的文字按资料处理（Gemini 伴读，见 server/inbox.js 的 fenceText）
 * @returns {{ lines: string[], bookId: string|null, reading: boolean }}
 */
export function readingContext({ prompt = null, recent = [], sessionId = null, inboxHint = true, langLine = true, fence = false } = {}) {
  const id = currentBookId()
  const lines = []
  let reading = false
  const sel = store.load(null, 'global', {}).selection
  const selText = id && sel?.bookId === id && Date.now() - Date.parse(sel.at) < SELECTION_FRESH_MS ? sel.text : ''
  if (id) {
    const b = getBook(id)
    const s = summary(b)
    const p = s.progress
    const state = store.getState(id)
    reading = Date.now() - Date.parse(state.lastActiveAt ?? p?.updatedAt ?? 0) < 30 * 60000
    if (b.meta && p) {
      const where = `第${p.section}${unitOf(b)}/共${s.sectionCount}${unitOf(b)}`
      const minutesAgo = Math.round((Date.now() - Date.parse(p.updatedAt)) / 60000)
      const chapter = p.tocLabel ?? b.meta.toc.filter(t => t.section != null && t.section <= p.section).pop()?.title
      // 小说要让伴读一眼看到：聊法不同、防剧透更严
      const kind = s.kind === 'fiction' ? `小说${s.spoilerOk ? '（用户不怕剧透）' : '（别剧透：只聊读到的地方）'}` : ''
      lines.push(`[墨知伴读] 用户正在读${kind}《${fence ? cleanLine(s.title) : s.title}》${where}（${Math.round((p.fraction ?? 0) * 100)}%）${chapter ? ` · ${fence ? cleanLine(chapter) : chapter}` : ''} · ${minutesAgo <= 1 ? '刚刚还在读' : `${minutesAgo} 分钟前`} · book_id=${id}`)
    }
    if (selText) lines.push(fence ? `[墨知伴读] 选中的文字（第${sel.section}${unitOf(b)}）：\n${fenceText('选中的文字', sel.text.slice(0, 300))}` : `[墨知伴读] 选中的文字（第${sel.section}${unitOf(b)}）：「${sel.text.slice(0, 300)}」`)
  }
  if (inboxHint) {
    const n = duoOn() ? waitingFor('claude') : store.pendingInbox({ questionsOnly: true }).length
    if (n) lines.push(`[墨知伴读] 阅读器里有 ${n} 条发给你的消息，调用 get_questions 查看。`)
  }
  // 世界书：扫描这句话 + 选中的文字 + 最近几条对话（hook 从会话记录里取）
  if (prompt) {
    const wi = worldInfoFor([String(prompt), selText, ...recent], { companion: isCompanionSession(sessionId) })
    if (wi) lines.push(wi)
    // 跨书联想：这句话（和选中的文字）里提到的概念，用户在别的书里批注过 / 记过（server/notes-index.js）
    const cl = crossLinks([String(prompt), selText], { bookId: id })
    if (cl) lines.push(cl)
  }
  if (langLine && lines.length && replyLangLine()) lines.push(replyLangLine())
  return { lines, bookId: id, reading }
}
