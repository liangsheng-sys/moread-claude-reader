// 小说的主动陪读任务正文（proactive.js 按书的类型选用）。学习类的正文不变。
// 小说里 Claude 是一起追书的朋友：聊人物、情节、文笔，不教学；读完一章整理人物档案、伏笔、滚动剧情摘要。
import { getSettings } from './settings.js'
import { isComic } from './comic-map.js'
import { getPlotSummary } from './fiction.js'

const unitOf = meta => meta.format === 'pdf' ? '页' : '节'

export const NO_SPOILER = '你可能从书外知道后面的情节：批注和 say 里都不能暗示后文——不说「这个人后面很重要」「记住这句话」「后面有反转」这类话，也不上网查后面的剧情，只聊读到这里为止的东西。'

const STYLE = 'style 按语义选：highlight＝写得好的句子（文笔、节奏、画面）；underline＝人物或情节的关键信息；wavy＝伏笔、与前文的呼应、耐人寻味的地方。不要整批用同一种。'
const VOICE = '批注聊的是：人物此刻的动机和心思、和前文的呼应（细节对上了、之前的悬念有了下文）、写得好的地方、读到这里的情绪。像一起追书的朋友在书边随手写的话，一两句；不讲知识点，不复述情节。'

function notesLines(bookId, meta, upto) {
  const unit = unitOf(meta)
  const prev = getPlotSummary(bookId, upto)
  return [
    `然后整理到第 ${upto} ${unit}为止的内容（只用读到这里的原文，不用书外知识；每条都标出处 section）：`,
    '1. 人物：先 list_characters。新出场的人物用 save_character 建档，老人物有新信息就增补（身份、性格、关系、经历、一两句代表性台词）；同一人的不同称呼记成别名，发现两份档案其实是同一个人就 merge_characters。配角写一两条就够。',
    '2. 伏笔 / 悬念：先 list_foreshadows。这一段埋下的（读者会好奇、可能有下文的细节和谜）用 save_foreshadow 记下；之前的伏笔在这一段有了下文，就传 foreshadow_id 标记回收、写上回收位置。没有就不记。',
    `3. 剧情摘要：用 save_plot_summary（upto: ${upto}）在上一版基础上增补到这里，不要只写这一段。${prev ? `上一版（到第 ${prev.upto} ${unit}）：\n${prev.content}` : '还没有剧情摘要，从开头写到这里。'}`,
  ]
}

/** 读完一章 / 进入新章时，小说版的任务正文（接在第一行「用户刚读完……」后面）。n 是可留的批注条数。 */
export function fictionChapterLines({ type, bookId, meta, ch, n, want, what, annotateOnly = false }) {
  const s = getSettings()
  const lines = []
  if (n > 0) lines.push(`请先 read_book_section 读这${what}，挑 ${Math.min(want.min, n)}–${n} 处真正值得的地方用 add_annotation 留批注${want.basis ? `（${want.basis}；值得写的多就往上限写，少就少写）` : ''}；不要凑数。${VOICE}${STYLE}`)
  lines.push(NO_SPOILER)
  if (annotateOnly) return lines   // 双伴读「两位都写」的后一位：只留批注
  if (s.fiction?.chapterNotes !== false) {
    if (type === 'chapter_complete') lines.push(...notesLines(bookId, meta, ch.end))
    // 进入新章时这一章用户还没读：只整理到上一章为止
    else if (ch.start > meta.sectionBase) lines.push(...notesLines(bookId, meta, Math.ceil(ch.start) - 1), `这${what}（第 ${ch.start} ${unitOf(meta)}起）用户还没读，人物、伏笔、剧情摘要里都不要写这${what}的内容。`)
  }
  if (type === 'chapter_complete') lines.push('最后可以用 say 说一句（可选）：读到这里的感受，或者一个关于人物的问题——问他怎么看，不要考他。')
  return lines
}

/** 一段阅读结束：小说的陪读摘要写读者的看法和在追的悬念，不写知识点。 */
export function fictionSessionLines({ justFinished }) {
  return [
    '请静默整理：用 save_book_summary 在上一版的基础上更新这本书的陪读摘要（小说版，不写知识点）：【读到哪】【读者对人物 / 剧情的看法】（从他的批注、划线、和你的对话里看：喜欢谁、讨厌谁、猜过什么、被哪段打动）【在追的悬念】（他关心的谜，结合 list_foreshadows 里还没回收的）【下次可以接着聊】。'
      + '剧情本身不用写（那是 save_plot_summary 的事）。保留仍然成立的旧内容，新的并进去，已经解开的悬念挪走。可以先 list_annotations（author: me）和伴读对话看看这段他写了什么、说了什么。',
    '如果有值得长期记住的事（喜欢什么样的人物和情节、阅读口味、习惯），用 save_memory 记一条。',
    justFinished ? '这一版写成「读完时」的样子：读者对全书的感受、最喜欢的人物、解开和没解开的谜。' : null,
  ].filter(Boolean)
}

/** 隔一段时间回来：用剧情摘要帮读者接上前情。 */
export function fictionWelcomeLines(bookId, meta, section) {
  const plot = getPlotSummary(bookId, section)
  return [
    plot ? `前情（剧情摘要，到第 ${isComic(meta) ? plot.upto+1 : plot.upto} ${isComic(meta) ? '页' : unitOf(meta)}）：${plot.content}` : '还没有剧情摘要，可以用 list_characters / list_foreshadows 回忆一下读到哪了。',
    '用 say 简短打个招呼，用一两句前情提要帮用户接上剧情（只到他读到的地方），可以提一个他之前在追的悬念。不要长，不要剧透。',
  ]
}

export const fictionStuckLine = '小说里多半是被这段吸引、在回味，也可能是人物关系有点乱。先 read_book_section 看这一页，然后用 say 轻轻搭一句：聊聊这段的人物或情绪，或者问他要不要帮忙理一下人物关系（list_characters）。不要长篇，不要剧透。'
