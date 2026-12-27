// 「新」批注和「一批」批注的规则：电脑版（/reader.js）和手机版（/m/reader.js）共用这一份。
//
// 新不新由这几样算出来：Claude 最近一次动它的时间（留批注 / 回复）、看过的时间 seenAt（存在服务端批注上）、
// 功能上线的时刻 since（之前的都当看过）。消失条件可叠加，满足任一就不算新：点开看过、下一批主动批注来了、过了 N 分钟。
export const claudeAt = a => {
  let t = a.author === 'claude' ? a.createdAt : ''
  for (const r of a.replies) if (r.author === 'claude' && r.at > t) t = r.at
  return t
}
const BATCH_TYPE = { chapter_complete: T('读完一章'), chapter_entry: T('进入一章') }

/** list / prefs / since 都是函数，每次现取：批注会增减，设置会改 */
export function newMarks({ list, prefs, since }) {
  // 最近一批主动批注是什么时候派出的（add_annotation 带了 task_id 的才有 taskAt）
  const latestBatch = () => list().reduce((m, a) => a.taskAt && a.taskAt > m ? a.taskAt : m, '')
  function isNew(a, batch = latestBatch()) {
    const nm = prefs()
    if (!nm?.enabled) return false
    const t = claudeAt(a)
    if (!t || t <= (since() ?? '')) return false
    if (nm.clearOnOpen && a.seenAt && a.seenAt >= t) return false
    // 这一条之后又派出了新的一批：之前的不算新了（这一批自己的批注、回复都在派出之后，不受影响）
    if (nm.clearOnBatch && batch && t < batch) return false
    if (nm.clearAfter && Date.now() - Date.parse(t) > nm.clearMinutes * 60000) return false
    return true
  }
  const newIds = () => { const b = latestBatch(); return new Set(list().filter(a => isNew(a, b)).map(a => a.id)) }
  // 书页上那条线：PDF 的划线是 .mo-hl[data-id]，这里用一段样式加柔光（划线什么时候重画都跟得上）；EPUB 在 epub-view.js 画的时候问 isNewAnnotation
  const style = document.head.appendChild(document.createElement('style'))
  let key = null
  /** 新的那几条变了就更新样式，返回变没变 */
  function sync() {
    const ids = [...newIds()], k = ids.join(',')
    if (k === key) return false
    key = k
    style.textContent = ids.length ? `${ids.map(i => `.mo-hl[data-id="${i}"]`).join(',')} { box-shadow: 0 0 0 1.5px var(--new-ring), 0 0 10px 3px var(--new-glow); animation: mo-new-breathe 2.8s ease-in-out 3; }` : ''
    return true
  }
  return { isNew, newIds, sync }
}

/** 随读段评的「一批」= 同一个 taskId。每批的「第一条」= 按列表排序（章节顺序，同章按留下的先后）这一批最先出现的那条；没有 taskId 的旧批注不参与 */
export function batchFirsts(list) {
  const out = new Map()
  for (const a of [...list].sort((x, y) => x.section - y.section)) if (a.taskId && !out.has(a.taskId)) out.set(a.taskId, a)
  return out
}
export const batchLabel = a => {
  const d = a.taskAt ? new Date(a.taskAt) : null
  const when = d && !isNaN(d) ? ` · ${moreadLang.dateTime(d, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''
  return (BATCH_TYPE[a.taskType] ? TA('随读段评（{type}）', { type: BATCH_TYPE[a.taskType] }) : TB('Claude 随读', a)) + when
}
