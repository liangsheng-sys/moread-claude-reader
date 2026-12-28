// 书库页「请 Claude 整理标签」：整理面板（整理什么 / 方式 / 备注 / 范围 / 进度 / 待确认的建议）和「有新书的标签建议」提示条。
// 整理什么：标签、文件夹（至少一个）；文件夹建议采纳时由服务端挪文件（和批量移动同一套），挪不成的逐本报出来。
// 服务端在 server/tag-suggest.js：一律先建议、用户确认才写入；新加的书由服务端后台自动建议。
import { onServerEvent } from '/events.js'
import { icon } from '/icons.js'
import { tagCls } from '/tag-color.js'

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const api = (url, body) => fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || T('操作失败')); return j })
const SEEN = 'moread.tagNoticeSeen'

let ctx = null, view = null, counts = { all: 0, untagged: 0 }
let pickBackend = null
let open = false, scope = 'untagged', scheme = 'mine', err = '', busy = false
let targets = { tags: true, folders: false }, note = ''
const MAX_NOTE = 500
const off = new Set()   // 取消勾选的 `${书 id}|${标签}`
const offMove = new Set()   // 取消勾选移动的书 id
let lastJob = null

export function initTagAi(c) {
  ctx = c
  refresh()
  onServerEvent(e => { if (e.type === 'tag-suggest') refresh() })
  ctx.panel.addEventListener('click', onClick)
  ctx.notice.addEventListener('click', e => {
    if (e.target.closest('[data-tn-open]')) { e.preventDefault(); return openTagAi() }
    if (e.target.closest('[data-tn-x]')) { try { localStorage.setItem(SEEN, sig()) } catch {} draw() }
  })
}
const sig = () => (view?.pending ?? []).map(p => p.id).sort().join(',')

export async function refresh() {
  try {
    view = await api('/api/tag-suggest')
    if (open) counts = (await api('/api/tag-suggest/count')).scopes
    if (view.scheme) scheme = view.scheme
    if (view.targets) targets = { ...view.targets }
    if (typeof view.note === 'string' && document.activeElement?.id !== 'tgNote') note = view.note
    // 刚跑完：用一句话告诉用户
    const j = view.job
    if (j && lastJob?.stage === 'running' && j.stage !== 'running' && j.source === 'manual' && j.stage === 'done') ctx.toast(j.got ? (j.targets?.folders ? T('Claude 给 {n} 本书提了整理建议，请确认', { n: j.got }) : T('Claude 给 {n} 本书提了标签建议，请确认', { n: j.got })).replaceAll('Claude', moreadAi.nameOf(j.backend)) : T('这次没有新的标签建议'))
    lastJob = j
  } catch {}
  draw()
}

export async function openTagAi({ scope: s } = {}) {
  pickBackend = null
  open = true
  err = ''
  counts = (await api('/api/tag-suggest/count').catch(() => ({ scopes: counts }))).scopes
  const n = ctx.selection().length
  scope = s === 'selected' && n ? 'selected' : counts.untagged ? 'untagged' : 'all'
  draw()
  ctx.panel.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
export const isOpen = () => open
export function selectionChanged() { if (open) draw() }

function draw() {
  if (!ctx) return
  const pend = view?.pending ?? []
  // 提示条：面板没开、有待确认的建议、且这一批还没关过
  let seen = ''
  try { seen = localStorage.getItem(SEEN) || '' } catch {}
  ctx.notice.innerHTML = !open && pend.length && seen !== sig()
    ? `<div class="recap tagnotice"><div>${pend.some(p => p.folder) ? T('有 {n} 本书的整理建议待确认', { n: pend.length }) : T('有 {n} 本书的标签建议待确认', { n: pend.length })} · <a href="#" data-tn-open>${T('看看')}</a></div><button class="x" data-tn-x title="${T('先不看')}" aria-label="${T('先不看')}">${icon('x', { size: 15 })}</button></div>` : ''
  ctx.panel.hidden = !open
  if (!open) return
  const job = view?.job, running = job?.stage === 'running'
  const sel = ctx.selection().length
  const opt = (name, val, label, n, dis) => `<label class="tgopt${dis ? ' dis' : ''}"><input type="radio" name="${name}" value="${val}"${(name === 'tgscope' ? scope : scheme) === val ? ' checked' : ''}${dis || running ? ' disabled' : ''}> ${label}${n != null ? ` <span class="muted">${n}</span>` : ''}</label>`
  const options = view?.backends ?? [moreadAi.defKey()]
  const chosen = (running && view.job.backend) || (options.includes(pickBackend) ? pickBackend : view?.defaultBackend ?? options[0])
  const claudeBad = !options.length || (view?.claude && !view.claude.ok && chosen === view.defaultBackend)
  const taskText = (s, vars) => T(s, vars).replaceAll('Claude', moreadAi.nameOf(chosen))
  const picker = options.length > 1 || (options.length && view?.pinned) ? `<select id="tgBackend" aria-label="${T('这一次让谁陪读')}"${running || busy ? ' disabled' : ''}>${options.map(k => `<option value="${k}"${k === chosen ? ' selected' : ''}>${moreadAi.nameOf(k)}</option>`).join('')}</select>` : ''
  const paused = view?.pinned && !view.defaultBackend ? `<div class="tgrow">${T('原先选的后端已隐藏，自动建议已暂停。')}<button class="btn" id="tgResetBackend"${running || busy ? ' disabled' : ''}>${T('跟随伴读设置')}</button></div>` : ''
  const pin = picker ? `<label><input type="checkbox" id="tgPin"${view?.pinned && chosen === view.defaultBackend ? ' checked' : ''}${running || busy ? ' disabled' : ''}> ${T('设为整理书库的默认后端（含自动建议）')}</label>` : ''
  const interrupted = !running && view?.interrupted ? T('上次整理被中断了（还有 {n} 本没整理），可以重新开始。', { n: view.interrupted.n }) : ''
  const lastErr = interrupted || err || (job?.stage === 'error' ? job.error : '') || (!running && view?.lastError?.source === 'auto' ? view.lastError.message : '')
  const chk = (key, label) => `<label class="tgopt"><input type="checkbox" data-tg-target="${key}"${targets[key] ? ' checked' : ''}${running ? ' disabled' : ''}> ${label}</label>`
  const schemeHint = scheme === 'clc' ? T('标签写成「K24 宋史」这样的类号 + 类名，只到二级类目，不求严谨') : scheme === 'ddc' ? T('标签写成「940 欧洲史」这样的三位类号 + 类名，到十大类或百位一级') : T('优先沿用你已有的标签，不造近义词')
  const ctl = `<div class="tgrow"><span class="tglabel">${T('整理')}</span>${chk('tags', T('标签'))}${chk('folders', T('文件夹〔整理什么〕'))}${targets.folders ? `<span class="muted tghint">${taskText('Claude 会优先用现有的文件夹，确实没合适的才提新文件夹；挪不挪由你确认，挪过去的书阅读进度和批注都不变')}</span>` : ''}</div>
    ${targets.tags ? `<div class="tgrow"><span class="tglabel">${T('方式')}</span>${opt('tgscheme', 'mine', T('我的标签'))}${opt('tgscheme', 'clc', T('按中图法'))}${opt('tgscheme', 'ddc', T('按杜威十大类'))}<span class="muted tghint">${schemeHint}</span></div>` : ''}
    <div class="tgrow tgnoterow"><span class="tglabel">${taskText('备注〔给 Claude 的〕')}</span><textarea id="tgNote" maxlength="${MAX_NOTE}" rows="2" placeholder="${taskText('给 Claude 的备注，例如：历史书按朝代分；小说只标体裁')}"${running ? ' disabled' : ''}>${esc(note)}</textarea></div>
    <div class="tgrow"><span class="tglabel">${T('范围')}</span>${opt('tgscope', 'untagged', T('还没打标签的'), counts.untagged)}${opt('tgscope', 'all', T('全部'), counts.all)}${opt('tgscope', 'selected', T('当前选中的'), sel, !sel)}</div>
    <div class="tgrow">${picker}${pin}<button class="btn primary" data-tg="run"${running || busy || claudeBad ? ' disabled' : ''}>${T('开始整理')}</button><span class="muted tghint">${taskText('Claude 会看到书名、作者、书的类型、所在的分类文件夹、目录前几条和你已有的标签，不读正文；整理完先给你看建议，你确认了才会加上。')}</span></div>`
  const folderRow = p => {
    if (!p.folder) return ''
    const f = p.folder, on = !offMove.has(p.id)
    return `<div class="tgfolder"><label class="chip sug${on ? '' : ' offc'}"><input type="checkbox" data-tg-move${on ? ' checked' : ''}> ${icon('folder', { size: 13 })} <span data-no-i18n>${esc(f.from || T('书库根目录'))}</span> → <span data-no-i18n>${esc(f.to)}</span>${f.isNew ? ` <i class="tgnew" title="${T('书库里还没有这个文件夹，采纳时新建')}">${T('新')}</i>` : ''}</label>${f.error ? ` <span class="tgferr">${T('上次没挪成：{reason}', { reason: esc(f.error) })}</span>` : ''}</div>`
  }
  const prog = running ? `<div class="tgrow"><progress max="${job.total}" value="${job.done}"></progress><span>${T('正在整理 {done}/{total} 本…', { done: job.done, total: job.total })}</span><button class="btn" data-tg="cancel">${T('取消')}</button></div>` : ''
  const list = pend.length ? `<div class="tghead"><b>${T('待确认的建议（{n} 本）', { n: pend.length })}</b><span style="flex:1"></span><button class="btn primary" data-tg="apply">${T('采纳勾选的')}</button><button class="btn" data-tg="dismissall">${T('全部忽略')}</button></div>
    <div class="tglist">${pend.map(p => `<div class="tgitem" data-tg-id="${p.id}" data-tg-v="${esc(p.v)}"><div class="tgbook" data-no-i18n><span class="tgt">${esc(p.title)}</span>${p.author ? ` <span class="muted">${esc(p.author)}</span>` : ''}${p.existing.length ? ` <span class="muted">${p.existing.map(t => '#' + esc(t)).join(' ')}</span>` : ''}</div>
      ${folderRow(p)}<div class="tgtags">${p.tags.map(t => `<label class="chip sug${off.has(p.id + '|' + t.name) ? ' offc' : ''}${tagCls(t.name)}"><input type="checkbox" data-tg-tag="${esc(t.name)}"${off.has(p.id + '|' + t.name) ? '' : ' checked'}> <span data-no-i18n>${esc(t.name)}</span>${t.isNew ? ` <i class="tgnew" title="${T('书库里还没有这个标签')}">${T('新')}</i>` : ''}</label>`).join('')}<button class="btn tgi" data-tg="apply1">${T('采纳这本')}</button><button class="btn tgi" data-tg="dismiss1">${T('忽略')}</button></div></div>`).join('')}</div>` : ''
  const ae = document.activeElement, focusNote = ae?.id === 'tgNote' && ctx.panel.contains(ae), caret = focusNote ? [ae.selectionStart, ae.selectionEnd] : null
  ctx.panel.innerHTML = `<div class="tgtop"><b>${taskText('请 Claude 整理书库')}</b><span style="flex:1"></span><button class="x" data-tg="close" title="${T('关闭')}" aria-label="${T('关闭')}">${icon('x', { size: 15 })}</button></div>
    ${claudeBad ? `<div class="tgerr">${esc(view?.claude?.reason || T('请在设置中启用伴读后端'))}</div>` : ''}${lastErr ? `<div class="tgerr">${esc(lastErr)}</div>` : ''}
    ${paused}${ctl}${prog}${list}`
  ctx.panel.querySelector('#tgResetBackend')?.addEventListener('click', async e => {
    e.target.disabled = true
    pickBackend = null
    await savePrefs({ backend: null })
    draw()
  })
  ctx.panel.querySelector('#tgPin')?.addEventListener('change', async e => {
    e.target.disabled = true
    await savePrefs({ backend: e.target.checked ? chosen : null })
    draw()
  })
  ctx.panel.querySelector('#tgBackend')?.addEventListener('change', e => { pickBackend = e.target.value; draw() })
  const ta = ctx.panel.querySelector('#tgNote')
  ta?.addEventListener('input', () => { note = ta.value })
  ta?.addEventListener('change', () => savePrefs({ note: ta.value }))
  if (focusNote && ta) { ta.focus(); ta.setSelectionRange(...caret) }
}

async function savePrefs(p) {
  try { view = await api('/api/tag-suggest/prefs', p) } catch (x) { err = x.message; draw() }
}

async function onClick(e) {
  const t = e.target.closest('[data-tg]')
  const radio = e.target.closest('input[type=radio]')
  if (radio) { if (radio.name === 'tgscope') scope = radio.value; else { scheme = radio.value; savePrefs({ scheme }) } return draw() }
  const tg = e.target.closest('input[data-tg-target]')
  if (tg) {
    const next = { ...targets, [tg.dataset.tgTarget]: tg.checked }
    if (!next.tags && !next.folders) { tg.checked = true; err = T('至少勾一样：标签或文件夹'); return draw() }
    targets = next; err = ''
    draw()
    return savePrefs({ targets })
  }
  const mv = e.target.closest('input[data-tg-move]')
  if (mv) { const id = mv.closest('.tgitem').dataset.tgId; mv.checked ? offMove.delete(id) : offMove.add(id); return mv.closest('.chip').classList.toggle('offc', !mv.checked) }
  const cb = e.target.closest('input[data-tg-tag]')
  if (cb) { const k = cb.closest('.tgitem').dataset.tgId + '|' + cb.dataset.tgTag; cb.checked ? off.delete(k) : off.add(k); return cb.closest('.chip').classList.toggle('offc', !cb.checked) }
  if (!t) return
  const act = t.dataset.tg
  const item = t.closest('.tgitem')?.dataset.tgId
  try {
    busy = true
    if (act === 'close') { open = false; return draw() }
    if (act === 'cancel') await api('/api/tag-suggest/cancel', {})
    else if (act === 'run') {
      err = ''
      note = ctx.panel.querySelector('#tgNote')?.value ?? note
      view = await api('/api/tag-suggest/run', { backend: ctx.panel.querySelector('#tgBackend')?.value ?? view?.defaultBackend, scope, scheme, targets, note, ids: scope === 'selected' ? ctx.selection() : undefined })
      lastJob = view.job
    } else if (act === 'apply' || act === 'apply1') {
      const items = (view.pending).filter(p => !item || p.id === item).map(p => ({ id: p.id, v: p.v, tags: p.tags.map(x => x.name).filter(n => !off.has(p.id + '|' + n)), move: !!p.folder && !offMove.has(p.id) }))
      const r = await api('/api/tag-suggest/apply', { items })
      view = r
      for (const it of items) offMove.delete(it.id)
      const said = [r.applied ? T('已给 {books} 本书加上 {n} 个标签', { books: r.books, n: r.applied }) : '', r.moved ? T('挪了 {n} 本书', { n: r.moved }) : ''].filter(Boolean).join(T('；'))
      const fails = r.failed ?? []
      ctx.toast(r.stale ? T('有 {n} 本书的建议刚刚换了新的，请看过再采纳', { n: r.stale }) : fails.length ? T('{n} 本书没挪成，原因写在建议里', { n: fails.length }) : said || T('没有加标签'))
      if (fails.length) err = T('{n} 本书没挪成，原因写在建议里', { n: fails.length }) + T('：') + fails.map(f => `${f.title}（${f.error}）`).join(T('；'))
      await ctx.applied()
    } else if (act === 'dismissall') view = await api('/api/tag-suggest/dismiss', { items: view.pending.map(p => ({ id: p.id, v: p.v })) })
    else if (act === 'dismiss1') view = await api('/api/tag-suggest/dismiss', { items: view.pending.filter(p => p.id === item).map(p => ({ id: p.id, v: p.v })) })
  } catch (x) { err = x.message } finally { busy = false }
  if (act !== 'close') counts = (await api('/api/tag-suggest/count').catch(() => ({ scopes: counts }))).scopes
  draw()
}

export const tagAiCss = `
.tagnotice { margin: 14px 0 14px; }
.tagnotice a { color: var(--accent); }
#tagai { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; margin: 0 0 16px; }
#tagai[hidden] { display: none; }
#tagai .tgtop { display: flex; align-items: center; margin-bottom: 8px; }
#tagai .x { border: 0; background: none; color: var(--ink-3); cursor: pointer; padding: 2px 6px; }
#tagai .tgrow { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin: 8px 0; font-size: 13px; }
#tagai .tglabel { color: var(--ink-3); font-size: 12px; min-width: 32px; }
#tagai .tgopt { cursor: pointer; }
#tagai .tgopt.dis { opacity: .5; cursor: default; }
#tagai .tghint { font-size: 12px; }
#tagai .tgerr { background: color-mix(in srgb, #e03131 12%, transparent); border-radius: 8px; padding: 6px 10px; font-size: 13px; margin: 6px 0; }
#tagai .tghead { display: flex; align-items: center; gap: 8px; margin: 16px 0 6px; padding-top: 12px; border-top: 1px solid var(--line); flex-wrap: wrap; }
#tagai .tglist { max-height: 46vh; overflow: auto; }
#tagai .tgitem { padding: 7px 0; border-top: 1px solid var(--line); }
#tagai .tgitem:first-child { border-top: 0; }
#tagai .tgbook { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#tagai .tgt { font-weight: 600; }
#tagai .tgtags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
#tagai .chip.sug { border-style: dashed; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
#tagai .chip.sug input { margin: 0; }
#tagai .chip.offc { opacity: .45; text-decoration: line-through; }
#tagai .tgnew { font-style: normal; font-size: 10px; border-radius: 8px; padding: 0 5px; background: var(--accent); color: #fff; }
#tagai .btn.tgi { font-size: 12px; padding: 1px 10px; }
#tagai .tgfolder { margin-top: 4px; font-size: 12px; }
#tagai .tgfolder .chip { gap: 4px; }
#tagai .tgferr { color: #e03131; font-size: 12px; }
#tagai .tgnoterow { align-items: flex-start; }
#tagai #tgNote { flex: 1; min-width: 240px; max-width: 640px; font: inherit; font-size: 13px; color: inherit; background: var(--paper); border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; resize: vertical; }
#tagai progress { width: 160px; height: 8px; }
`
