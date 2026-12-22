// 把阅读器发给 Claude 的消息整理成文字。伴读监听（/api/inbox/pending）和 get_questions 共用，
// 保证 Claude 不管从哪条路收到，都能看到同样的上下文：是谁的批注、上面写了什么、之前聊过什么，
// 以及用户在这一页自己写下的想法 / 练习答案。
import path from 'node:path'
import { getBook } from './library.js'
import * as store from './store.js'
import { getList, isFiction, itemLabel, READ_STATUS_LABEL, ROLES, spoilerOk } from './shelf.js'
import { formatLangItem } from './lang-ai.js'
import { attachmentFile } from './attachments.js'
import { replyLangLine } from './i18n.js'

const who = a => a === 'claude' ? '你' : '用户'
const indent = s => s.replace(/\n/g, '\n  ')

// 书单页发来的请求：附上书单现状，请 Claude 直接改书单
function formatListItem(i) {
  const l = getList(i.listId)
  if (!l) return `在书单页给你留言（书单已被删除）：${i.text}`
  const lines = [`在书单「${l.name}」（list_id=${l.id}）给你留言：`, i.text || '（没写要求，请看看这个书单，按顺序推荐接下来该读的书）']
  if (l.description) lines.push('', `书单说明：${l.description}`)
  lines.push('', l.items.length ? `现在的书单（共 ${l.items.length} 本，按顺序）：` : '书单现在是空的。')
  l.items.forEach((it, n) => lines.push(`${n + 1}. ${it.role !== 'main' ? `［${ROLES[it.role]}］` : ''}${itemLabel(it)}${it.author ? ` ${it.author}` : ''} · ${READ_STATUS_LABEL[it.status]}${it.alts?.length ? ` · 替换版本 ${it.alts.map(x => `《${x.title}》`).join('')}` : ''}${it.note ? ` · ${it.note.slice(0, 60)}` : ''}${(it.backups ?? []).map(b => `\n   备选《${b.title}》${b.note ? `：${b.note.slice(0, 60)}` : ''}`).join('')}`))
  lines.push('', '用户在书单页，不在看终端，也不在某本书里：直接用 save_reading_list 改书单（推荐的书写进 items，note 写一句为什么读、读到哪一步读它；需要调顺序就用 position），用 message 参数留一段给用户的话（显示在书单顶部）。不要用 say。终端里只回一句话。')
  return lines.join('\n')
}

function pushImages(lines, i) {
  if (!i.images?.length || !i.bookId) return
  lines.push(`（附了 ${i.images.length} 张图。先看图再回答：用 get_attachment 工具，attachment_id 取 ${i.images.map(im => im.id).join(' / ')}，book_id=${i.bookId}；也可以直接读这些文件：`)
  for (const im of i.images) { const f = attachmentFile(i.bookId, im.id); if (f) lines.push(`  ${path.resolve(f.file)}`) }
  lines.push('）')
}

// 界面不是简体中文时，末尾附一行「回复语言」（词条 / 注释 / 翻译另有「译文目标语言」，不附）
export function formatInboxItem(i) {
  if (i.kind === 'dict' || i.kind === 'gloss' || i.kind === 'translate') return formatLangItem(i)
  const text = i.kind === 'list' ? formatListItem(i) : formatReaderItem(i)
  const line = replyLangLine()
  return line ? `${text}

${line}` : text
}

function formatReaderItem(i) {
  const b = getBook(i.bookId)
  const unit = b?.meta?.format === 'pdf' ? '页' : '节'
  const where = b?.meta ? `《${b.meta.title}》${i.section != null ? `第${i.section}${unit}` : ''}` : '阅读器'
  const annotations = i.bookId ? store.listAnnotations(i.bookId) : []
  const lines = []

  if (i.kind === 'reply') {
    const a = annotations.find(x => x.id === i.annotationId)
    lines.push(`在${where}回复了${a ? (a.author === 'claude' ? '你留的' : '他自己的') : ''}批注：`)
    lines.push(`> ${(a?.quote ?? i.quote ?? '').replace(/\n/g, '\n> ')}`)
    if (a?.note) lines.push(`批注内容（${who(a.author)}写的）：${indent(a.note)}`)
    // 之前的讨论（最后一条就是这次的回复，单独列出）
    const earlier = (a?.replies ?? []).slice(0, -1).slice(-6)
    if (earlier.length) lines.push('之前的讨论：', ...earlier.map(r => `- ${who(r.author)}：${indent(r.text)}${r.images?.length ? `（附了 ${r.images.length} 张图，attachment_id：${r.images.map(im => im.id).join(' / ')}）` : ''}`))
    lines.push(`这次的回复：${i.text || (i.images?.length ? '（只发了图，没写字）' : '')}`)
    pushImages(lines, i)
  } else {
    lines.push(i.kind === 'ask' ? `在${where}选中了一段问你：` : `在${where}给你留言：`)
    if (i.quote) lines.push(`> ${i.quote.replace(/\n/g, '\n> ')}`)
    lines.push(i.text || (i.images?.length ? '（只发了图，没写字）' : '（没写问题，请讲讲这段）'))
    pushImages(lines, i)
    // 用户在这一页自己写的批注常常就是他的想法或练习答案
    const here = annotations.filter(a => a.author === 'me' && a.section === i.section && a.note)
    if (here.length) lines.push('', '用户在这一页写过的批注：', ...here.map(a => `- 「${a.quote.slice(0, 40)}」：${indent(a.note)}`))
  }

  const mine = annotations.filter(a => a.author === 'me' && (a.note || a.replies.length))
  // 小说：提醒别剧透（用户在阅读器里问的，多半就是正读到的这一段）
  if (i.bookId && isFiction(i.bookId) && !spoilerOk(i.bookId)) lines.push('', '（这是小说：像一起追书的朋友那样聊人物和情节，只聊用户读到的地方，不暗示后文。）')
  if (mine.length) lines.push('', `（用户在这本书里共有 ${mine.length} 条写了想法的批注；对答案、复习、提到「我之前写过 / 说过」时，先用 list_annotations author=me 看看。）`)
  return lines.join('\n')
}
