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
import { fenceText, cleanLine } from './fence.js'
import { isComic, validPin } from './comic-map.js'
import { callFor } from './speakers.js'


// 数据边界见 server/fence.js（只在 for=agy 时加）
export { fenceText, cleanLine }
const indent = s => s.replace(/\n/g, '\n  ')

// 书单页发来的请求：附上书单现状，请 Claude 直接改书单
function formatListItem(i, { fence = false } = {}) {
  const l = getList(i.listId)
  if (!l) return `在书单页给你留言（书单已被删除）：${fence ? `\n${fenceText('用户的话', i.text)}` : i.text}`
  // fence：书名 / 作者 / 备注这些一行的字去掉换行和边界记号；书单说明和整份书单包进资料区块
  const T1 = t => fence ? cleanLine(t) : t
  const lines = [`在书单「${T1(l.name)}」（list_id=${l.id}）给你留言：`, i.text ? (fence ? fenceText('用户的话', i.text) : i.text) : '（没写要求，请看看这个书单，按顺序推荐接下来该读的书）']
  if (l.description) lines.push('', fence ? `书单说明：\n${fenceText('书单说明', l.description)}` : `书单说明：${l.description}`)
  lines.push('', l.items.length ? `现在的书单（共 ${l.items.length} 本，按顺序）：` : '书单现在是空的。')
  const rows = l.items.map((it, n) => `${n + 1}. ${it.role !== 'main' ? `［${ROLES[it.role]}］` : ''}${T1(itemLabel(it))}${it.author ? ` ${T1(it.author)}` : ''} · ${READ_STATUS_LABEL[it.status]}${it.alts?.length ? ` · 替换版本 ${it.alts.map(x => `《${T1(x.title)}》`).join('')}` : ''}${it.note ? ` · ${T1(it.note.slice(0, 60))}` : ''}${(it.backups ?? []).map(b => `\n   备选《${T1(b.title)}》${b.note ? `：${T1(b.note.slice(0, 60))}` : ''}`).join('')}`)
  if (rows.length) lines.push(...(fence ? [fenceText('书单条目', rows.join('\n'))] : rows))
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
// viewer：给哪位看（双伴读时「你」和另一位的名字按他算）
export function formatInboxItem(i, { fence = false, viewer } = {}) {
  if (i.kind === 'dict' || i.kind === 'gloss' || i.kind === 'translate') return formatLangItem(i, { fence })
  const text = i.kind === 'list' ? formatListItem(i, { fence }) : formatReaderItem(i, { fence, viewer })
  const line = replyLangLine()
  return line ? `${text}

${line}` : text
}

function formatReaderItem(i, { fence = false, viewer } = {}) {
  const who = callFor(viewer)
  // fence：引文、用户的话、批注内容包进资料区块（见 fenceText）
  const quoted = (label, t) => fence ? fenceText(label, t) : `> ${String(t ?? '').replace(/\n/g, '\n> ')}`
  const said = (label, t) => fence ? fenceText(label, t) : t
  const T1 = t => fence ? cleanLine(t) : t
  const b = getBook(i.bookId)
  const comic = isComic(b?.meta)
  const unit = b?.meta?.format === 'pdf' || comic ? '页' : '节'
  const where = b?.meta ? `《${T1(b.meta.title)}》${i.section != null ? `第${comic ? i.section + 1 : i.section}${unit}` : ''}` : '阅读器'
  const annotations = i.bookId ? store.listAnnotations(i.bookId) : []
  const lines = []
  if (comic && Number.isInteger(i.section)) {
    lines.push(`漫画第 ${i.section + 1} 页对应 section=${i.section}，图片问题优先看用户附的局部或整页，不主动读取其他页。`)
    // 优先使用发问时的落点，防止排队期间拖动圆点后看错位置。旧消息回退到批注本身。
    const pin = i.pin ?? (i.kind === 'reply' && annotations.find(a=>a.id===i.annotationId)?.pin)
    if (validPin(pin)) lines.push(
      `用户指的是这一处。${i.images?.length ? '如附图不够清楚，再' : '请'}用 locate_comic(book_id="${i.bookId}", section=${i.section}, pin=${JSON.stringify({x:pin.x,y:pin.y})}) 查看红圈，必要时再看同页全图。只根据看得清的内容回答，看不到图就说明，不猜测。`,
      i.kind === 'reply' ? '请在这条批注下用 reply_annotation 回复，保持同一条讨论。' : '请用 say 回答这次提问。')
  }
  if (i.discussion?.length) lines.push(quoted('其他伴读最近的发言，仅供讨论', i.discussion.map(r => r.name + '：' + r.text).join('\n')))
  if (i.kind === 'reply') {
    const a = annotations.find(x => x.id === i.annotationId)
    lines.push(`在${where}回复了${a ? (a.author === 'claude' ? `${who(a)}留的` : '他自己的') : ''}批注：`)
    lines.push(quoted('批注划的原文', a?.quote ?? i.quote ?? ''))
    if (a?.note) lines.push(fence ? `批注内容（${who(a)}写的）：\n${fenceText('批注内容', a.note)}` : `批注内容（${who(a)}写的）：${indent(a.note)}`)
    // 等候投递期间可能又有客座回复。只带提问前的讨论，不把之后的回答当作前文。
    const replies = a?.replies ?? []
    const pos = i.replyAt ? replies.findIndex(r => r.author === 'me' && r.at === i.replyAt) : -1
    const earlier = replies.slice(0, pos).slice(-6)
    if (earlier.length) lines.push('之前的讨论：', ...earlier.map(r => `- ${who(r)}：${fence ? fenceText('讨论', r.text) : indent(r.text)}${r.images?.length ? `（附了 ${r.images.length} 张图，attachment_id：${r.images.map(im => im.id).join(' / ')}）` : ''}`))
    lines.push(i.text ? (fence ? `这次的回复：\n${said('用户的回复', i.text)}` : `这次的回复：${i.text}`) : `这次的回复：${i.images?.length ? '（只发了图，没写字）' : ''}`)
    pushImages(lines, i)
  } else {
    lines.push(i.kind === 'ask' ? `在${where}选中了一段问你：` : `在${where}给你留言：`)
    if (i.quote) lines.push(quoted('选中的原文', i.quote))
    lines.push(i.text ? said('用户的话', i.text) : (i.images?.length ? '（只发了图，没写字）' : '（没写问题，请讲讲这段）'))
    pushImages(lines, i)
    // 用户在这一页自己写的批注常常就是他的想法或练习答案
    const here = annotations.filter(a => a.author === 'me' && a.section === i.section && a.note)
    if (here.length) lines.push('', '用户在这一页写过的批注：', ...(fence ? [fenceText('用户在这一页的批注', here.map(a => `- 「${a.quote.slice(0, 40)}」：${a.note}`).join('\n'))] : here.map(a => `- 「${a.quote.slice(0, 40)}」：${indent(a.note)}`)))
  }

  const mine = annotations.filter(a => a.author === 'me' && (a.note || a.replies.length))
  // 小说：提醒别剧透（用户在阅读器里问的，多半就是正读到的这一段）
  if (i.bookId && isFiction(i.bookId) && !spoilerOk(i.bookId)) lines.push('', comic ? '这是漫画。结合画面聊人物和情节，只聊读到的地方，不暗示后文。' : '（这是小说：像一起追书的朋友那样聊人物和情节，只聊用户读到的地方，不暗示后文。）')
  if (mine.length) lines.push('', `（用户在这本书里共有 ${mine.length} 条写了想法的批注；对答案、复习、提到「我之前写过 / 说过」时，先用 list_annotations author=me 看看。）`)
  return lines.join('\n')
}
