// 每本书的多人讨论按实际处理顺序记下原消息的位置，不再保存一份正文或角色资料。
// 发言可来自聊天或批注。临时客座不参与；删除的批注无法再取回。
import { createHash } from 'node:crypto'
import * as store from './store.js'
import { authorKey, LABELS } from './backends.js'

const clip = (s, n) => s?.length > n ? s.slice(0, n - 1) + '…' : s || ''
const speaker = r => r.participant?.name || LABELS[authorKey(r)]
const isReader = r => ['me','user'].includes(r.author ?? r.role)
export const isAnswer = r => !r.guestTurn && (r.author ?? r.role) === 'claude' && r.text
export const line = r => ({ name: speaker(r), text: clip(r.text, 3000) })
const ref = (r, index, annotationId) => ({ index, at: r.at, ...(annotationId ? { annotationId } : { id: r.id }) })

function source(bookId) {
  const messages = store.listMessages(bookId)
  const notes = new Map(store.listAnnotations(bookId).map(a => [a.id, a]))
  function read(p, short = false) {
    const note = notes.get(p.annotationId)
    const r = (p.annotationId ? note?.replies : messages)?.[p.index]
    if (!r || r.guestTurn || r.at !== p.at || (p.id && r.id !== p.id)) return null
    const reader = isReader(r)
    const quote = reader && clip(note?.quote || r.quote, short ? 120 : 500)
    const text = clip(r.text, short ? 320 : 1500)
    if (!quote && !text) return null
    return { ...(reader ? { reader: true } : { name: speaker(r) }), text, ...(quote && { quote }) }
  }
  return { messages, notes, read }
}

const fingerprint = entry => createHash('sha256').update(JSON.stringify(entry)).digest('hex')
// 加入前预览。仅限当前这本书，按原记录时间取最近发言，不隐式补读之前的整本书。
export function recentDiscussion(bookId, limit = 12) {
  const { messages, notes, read } = source(bookId)
  const refs = []
  function tail(list, ann) {
    for (let n = 0, i = list.length - 1; i >= 0 && n < limit; i--) {
      const r = list[i]
      if (r.guestTurn || !(r.text || r.quote)) continue
      refs.push(ref(r, i, ann))
      n++
    }
  }
  tail(messages)
  for (const a of notes.values()) tail(a.replies ?? [], a.id)
  refs.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : b.index - a.index)
  const selected = refs.slice(0, limit).reverse()
  const preview = selected.map(p => read(p, true))
  return { preview, primer: { bookId, refs: selected.map((p, i) => ({ ...p, digest: fingerprint(preview[i]) })) } }
}

const load = bookId => store.load(bookId, 'discussion', { seq: 0, turns: [] })

export function beginTurn(bookId, annotationId, audience, question, index) {
  const state = load(bookId)
  const turn = { seq: ++state.seq, audience, lines: [ref(question, index, annotationId)] }
  state.turns.push(turn)
  if (state.turns.length > 100) state.turns.shift()
  store.save(bookId, 'discussion', state)
  return turn
}

export function recordAnswer(bookId, turn, r, index) {
  if (!isAnswer(r)) return
  turn.lines.push(ref(r, index, turn.lines[0].annotationId))
  store.save(bookId, 'discussion', load(bookId))
}

// 游标只对当前客户端会话有效。重启、换书、失败重建时，用在场期间的最近讨论恢复。
// 无状态的单次客户端每次都需要最近的记录。追加接话时，上一批已读内容不重发。
export function contextFor(bookId, member, turn, replies) {
  const { read } = source(bookId)
  const cursor = member.cursor
  const previous = []
  let remaining = 12000
  for (const t of load(bookId).turns.slice().reverse()) {
    if (t.seq >= turn.seq || !t.audience.includes(member.id)) continue
    if (t.seq < (cursor?.seq || 0) || previous.length >= 8 || remaining <= 0) break
    const start = t.seq === cursor?.seq ? cursor.offset : 0
    const lines = []
    for (let i = t.lines.length - 1; i >= start && remaining > 0; i--) {
      const entry = read(t.lines[i])
      if (!entry) continue
      if (entry.quote) {
        entry.quote = clip(entry.quote, remaining)
        remaining -= entry.quote.length
      }
      entry.text = remaining ? clip(entry.text, remaining) : ''
      remaining -= entry.text.length
      lines.unshift(entry)
    }
    if (lines.length) previous.unshift(lines)
  }
  const primer = !cursor && previous.length < 8 && member.primer?.bookId === bookId ? member.primer.refs.map(p => {
    const entry = read(p, true)
    return entry && fingerprint(entry) === p.digest ? entry : null
  }).filter(Boolean) : []
  const offset = cursor?.seq === turn.seq ? cursor.offset - 1 : 0
  return { ...(primer.length && { primer }), previous, replies: replies.slice(offset).slice(-8) }
}
