// 导出一本书的全部记录为 Markdown（MoRead 的 ConversationTranscript / ReviewExporter 的合体）。
import * as store from './store.js'
import * as knowledge from './knowledge.js'
import { getBookSummary } from './memory.js'
import { T } from './i18n.js'
import { duoOn, NAMES, speakerOf } from './speakers.js'

const who = x => (x.author ?? x.role) !== 'claude' ? T('我') : duoOn() ? NAMES[speakerOf(x)] : 'Claude'
const quote = s => s.split('\n').map(l => `> ${l}`).join('\n')
const date = iso => iso?.slice(0, 16).replace('T', ' ') ?? ''

export function exportBookMarkdown(book) {
  const { meta } = book
  const where = s => meta.format === 'pdf' ? T('第{n}页', { n: s }) : T('第{n}节', { n: s })
  const out = [`# ${meta.title}`, meta.author ? `*${meta.author}*` : '', T('导出于 {date} · CC伴读', { date: date(new Date().toISOString()) }), '']

  const summary = getBookSummary(book.id)
  if (summary) out.push('## ' + T('学习进度摘要'), '', summary.content, '')

  const outlines = Object.values(knowledge.listOutlines(book.id)).sort((a, b) => a.start - b.start)
  if (outlines.length) {
    out.push('## ' + T('章节大纲'), '')
    for (const o of outlines) {
      out.push(`### ${o.title}`, '')
      for (const p of o.points) out.push(`- ${p.text}${p.quote ? `\n  > ${p.quote}（${where(p.section ?? o.start)}）` : ''}`)
      out.push('')
    }
  }

  const terms = knowledge.listTerms(book.id)
  if (terms.length) {
    out.push('## ' + T('术语表'), '')
    for (const t of [...terms].sort((a, b) => (a.section ?? 0) - (b.section ?? 0))) {
      out.push(`- **${t.term}**${t.aliases.length ? `（${t.aliases.join(T('、'))}）` : ''}：${t.definition}${t.section != null ? `　*${where(t.section)}*` : ''}`)
    }
    out.push('')
  }

  const anns = [...store.listAnnotations(book.id)].sort((a, b) => a.section - b.section)
  if (anns.length) {
    out.push('## ' + T('划线与批注'), '')
    for (const a of anns) {
      out.push(`**${where(a.section)}** · ${who(a)}`, '', quote(a.quote), '')
      if (a.note) out.push(a.note, '')
      for (const r of a.replies) out.push(`- ${who(r)}${T('：')}${r.text.replace(/\n/g, ' ')}${r.images?.length ? T('（附 {n} 张图）', { n: r.images.length }) : ''}`)
      if (a.replies.length) out.push('')
    }
  }

  const notes = store.listNotes(book.id)
  if (notes.length) {
    out.push('## ' + T('读书笔记'), '')
    for (const n of notes) out.push(`### ${n.title || T('无题')}`, `*${who(n)} · ${date(n.updatedAt)}*`, '', n.content, '')
  }

  const msgs = store.listMessages(book.id)
  if (msgs.length) {
    out.push('## ' + T('伴读对话'), '')
    for (const m of msgs) {
      out.push(`**${who(m)}** · ${date(m.at)}${m.section != null ? ` · ${where(m.section)}` : ''}`, '')
      if (m.quote) out.push(quote(m.quote), '')
      out.push(m.text, '')
    }
  }
  return out.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n')
}
