// 阅读器里的「人物」面板（只有小说才显示）：人物档案、伏笔、剧情摘要，都只显示到读者读过的位置（服务端已截好）。
// 另外：顶栏「Aa」里切换书的类型；像小说又没设过类型时，轻轻问一句。
export const ROLE = { protagonist: T('主角'), major: T('主要人物'), supporting: T('配角') }

/**
 * ctx: { base, book, api, esc, md, where, locate(section, quote), request(text), toast, toastAction, rerender() }
 */
const CSS = `
  .fx-scope { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; font-size: 12px; color: var(--ink-3); margin-bottom: 10px; }
  .fx-scope label { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; color: var(--ink-2); cursor: pointer; white-space: nowrap; }
  .fx-at { font-size: 11px; color: var(--ink-3); cursor: pointer; white-space: nowrap; margin-left: 4px; }
  .fx-at:hover { color: var(--accent); text-decoration: underline; }
  .fx-person .head .tag { margin-right: 0; }
  .fx-person.open { cursor: default; border-color: var(--ink-3); }
  .fx-dossier { margin-top: 8px; border-top: 1px dashed var(--line); padding-top: 6px; font-size: 13px; line-height: 1.6; }
  .fx-row { display: flex; gap: 8px; align-items: baseline; }
  .fx-row b { flex: none; color: var(--ink-3); font-weight: 400; font-size: 12px; width: 2.6em; }
  .fx-row span:not(.fx-at) { flex: 1; }
  .fx-bio { margin: 6px 0; color: var(--ink-2); }
  .fx-h { font-size: 12px; color: var(--ink-3); margin: 8px 0 2px; }
  .fx-li { margin: 2px 0; }
  .fx-traits { display: flex; flex-wrap: wrap; gap: 4px; }
  .fx-traits .chip { cursor: pointer; }
  .fx-actions { display: flex; align-items: center; margin-top: 8px; }
  .fx-actions a.link-btn { text-decoration: none; }
  .fx-del { color: var(--ink-3); }
  .fx-res { margin-top: 6px; font-size: 13px; color: var(--ink-2); }
  .tag.fx-done { background: color-mix(in srgb, var(--ok) 15%, transparent); color: var(--ok); }
`

export function createFiction(ctx) {
  const { base, book, api, esc, md, where } = ctx
  if (!document.getElementById('fiction-css')) document.head.insertAdjacentHTML('beforeend', `<style id="fiction-css">${CSS}</style>`)
  const S = { data: null, view: 'people', open: null }
  try { S.view = localStorage.getItem('moread.fictionView') || 'people' } catch {}

  async function refresh() {
    S.data = await api(`${base}/fiction`).catch(() => S.data)
  }

  const at = s => `<span class="fx-at" data-locate="${s}">${esc(where(s))}</span>`
  const one = (label, f) => f ? `<div class="fx-row"><b>${label}</b><span data-no-i18n>${esc(f.text)}</span>${at(f.section)}</div>` : ''

  function dossier(c) {
    const card = `${base}/characters/${c.id}/card.json`
    return `<div class="fx-dossier" data-no-i18n>
      ${one(T('身份'), c.identity)}${one(T('性别'), c.gender)}${one(T('年龄'), c.age)}${one(T('外貌'), c.appearance)}
      ${c.bio ? `<div class="fx-bio">${esc(c.bio.text)} ${at(c.bio.section)}</div>` : ''}
      ${c.traits.length ? `<div class="fx-h">${T('性格')}</div><div class="fx-traits">${c.traits.map(t => `<span class="chip" title="${esc(t.detail ?? '')}" data-locate="${t.section}">${esc(t.text)}</span>`).join('')}</div>` : ''}
      ${c.relations.length ? `<div class="fx-h">${T('关系')}</div>${c.relations.map(r => `<div class="fx-li">${esc(r.target)} · <b>${esc(r.text)}</b>${r.detail ? `${T('：')}${esc(r.detail)}` : ''} ${at(r.section)}</div>`).join('')}` : ''}
      ${c.events.length ? `<div class="fx-h">${T('经历')}</div>${c.events.map(e => `<div class="fx-li">${esc(e.text)} ${at(e.section)}</div>`).join('')}` : ''}
      ${c.quotes.length ? `<div class="fx-h">${T('台词')}</div>${c.quotes.map(q => `<div class="quote full" data-locate="${q.section}" data-quote="${esc(q.text)}" style="cursor:pointer">${esc(q.text)}</div>`).join('')}` : ''}
      ${c.arc ? `<div class="fx-h">${T('变化')}</div><div class="fx-li">${esc(c.arc.text)} ${at(c.arc.section)}</div>` : ''}
      ${c.notes.length ? `<div class="fx-h">${T('其他')}</div>${c.notes.map(n => `<div class="fx-li">${esc(n.text)} ${at(n.section)}</div>`).join('')}` : ''}
      <div class="fx-actions"><a class="link-btn" href="${card}" download title="${T('SillyTavern 角色卡（V2 JSON），只含你读到的部分')}">${T('导出角色卡')}</a><button class="link-btn" data-persona="${c.id}" title="${T('用这个人物的口吻陪你读（只含你读到的部分），在「伴读角色」页设为当前后，下次启动伴读生效')}">${T('设为伴读角色')}</button><span style="flex:1"></span><button class="link-btn fx-del" data-delchar="${c.id}" title="${T('删掉这份档案')}">${T('删除')}</button></div>
    </div>`
  }

  function renderPeople(list) {
    if (!list.length) return `<div class="empty">${TA('还没有人物档案。<br>读完一章时 Claude 会整理出场的人物。')}</div><button class="link-btn" data-fxreq="people">${TA('请 Claude 整理目前读过部分的人物')}</button>`
    return list.map(c => `<div class="card fx-person${S.open === c.id ? ' open' : ''}" data-no-i18n data-person="${c.id}">
      <div class="head"><b style="color:var(--ink);font-size:14px">${esc(c.name)}</b>${c.role ? `<span class="tag">${ROLE[c.role] ?? esc(c.role)}</span>` : ''}${c.aliases.length ? `<span>${esc(c.aliases.join(' / '))}</span>` : ''}<span style="flex:1"></span><span>${esc(where(c.firstSection))}</span></div>
      ${c.tagline || (c.identity && S.open !== c.id) ? `<div>${esc((c.tagline ?? c.identity).text)}</div>` : ''}
      ${S.open === c.id ? dossier(c) : ''}
    </div>`).join('') + `<button class="link-btn" data-fxreq="people">${TA('请 Claude 补充人物档案')}</button>`
  }

  function renderForeshadows(list) {
    if (!list.length) return `<div class="empty">${TA('还没有记下伏笔。<br>读到让人好奇的细节、没解开的谜，Claude 会记在这里，<br>回收的时候标出来。')}</div>`
    const open = list.filter(f => f.status === 'open'), done = list.filter(f => f.status === 'resolved')
    const item = f => `<div class="card" style="cursor:default" data-no-i18n><div class="head"><span class="tag${f.status === 'resolved' ? ' fx-done' : ''}">${f.status === 'resolved' ? T('已回收') : T('未回收')}</span><span style="flex:1"></span>${at(f.section)}<button class="icon-btn" data-delfs="${f.id}" title="${T('删除')}" style="padding:0 4px">×</button></div>
      <div>${esc(f.text)}</div>${f.quote ? `<div class="quote" data-locate="${f.section}" data-quote="${esc(f.quote)}" style="cursor:pointer">${esc(f.quote)}</div>` : ''}
      ${f.resolution ? `<div class="fx-res">→ ${esc(f.resolution.text)} ${at(f.resolution.section)}</div>` : ''}</div>`
    return open.map(item).join('') + (done.length ? `<div class="hint" style="margin:12px 0 6px">${T('已回收 {n}', { n: done.length })}</div>${done.map(item).join('')}` : '')
  }

  function renderSummary(s) {
    if (!s) return `<div class="empty">${TA('还没有剧情摘要。<br>Claude 每读完一章会在上一版基础上续写。')}</div><button class="link-btn" data-fxreq="summary">${TA('请 Claude 写到目前为止的剧情摘要')}</button>`
    return `<div class="card summary" style="cursor:default"><div class="head"><b style="color:var(--ink)">${TA('剧情摘要')}</b><span style="flex:1"></span><span>${TA('到{where}为止', { where: esc(where(s.upto)) })}</span></div><div class="md" data-no-i18n>${md(s.content)}</div></div><button class="link-btn" data-fxreq="summary">${TA('请 Claude 更新剧情摘要')}</button>`
  }

  function render(panel) {
    const d = S.data
    if (!d) { panel.innerHTML = `<div class="empty">${T('加载中…')}</div>`; refresh().then(ctx.rerender); return }
    const views = [['people', d.characters.length ? T('人物 {n}', { n: d.characters.length }) : T('人物')], ['foreshadows', d.foreshadows.length ? T('伏笔 {n}', { n: d.foreshadows.length }) : T('伏笔')], ['summary', T('剧情')]]
    const scope = d.spoilerOk ? TA('「我不怕剧透」已打开：显示 Claude 记下的全部内容。') : d.upto == null ? '' : TA('只显示到你读到的地方（{where}），后面的不会提前出现。', { where: esc(where(d.upto)) })
    panel.innerHTML = `<div class="chips">${views.map(([k, l]) => `<button class="chip${S.view === k ? ' on' : ''}" data-fxview="${k}">${l}</button>`).join('')}</div>`
      + `<div class="fx-scope">${scope}<label title="${TA('打开后：Claude 读后面的内容不用先问你，这里也显示全部资料')}"><input type="checkbox" data-spoiler${d.spoilerOk ? ' checked' : ''}> ${TA('我不怕剧透')}</label></div>`
      + (S.view === 'foreshadows' ? renderForeshadows(d.foreshadows) : S.view === 'summary' ? renderSummary(d.summary) : renderPeople(d.characters))
  }

  const REQ = {
    people: '请整理我目前读过部分的人物档案（list_characters 看已有的，save_character 增补，同一人的不同称呼记成别名）。只写我读到的地方，别剧透。',   // i18n-ignore 发给 Claude
    summary: '请把剧情摘要更新到我目前读到的位置（save_plot_summary，在上一版基础上增补）。只写我读到的地方。',   // i18n-ignore 发给 Claude
  }

  /** 面板里的点击；处理了返回 true。 */
  async function onClick(e) {
    const t = e.target
    const v = t.closest('[data-fxview]')
    if (v) { S.view = v.dataset.fxview; try { localStorage.setItem('moread.fictionView', S.view) } catch {} ctx.rerender(); return true }
    const sp = t.closest('[data-spoiler]')
    if (sp) {
      if (sp.checked && !confirmSpoiler()) { sp.checked = false; return true }
      await api(`${base}/spoiler`, { method: 'PUT', body: { on: sp.checked } })
      await refresh(); ctx.rerender(); return true
    }
    if (t.closest('a[download]')) return true
    const req = t.closest('[data-fxreq]')
    if (req) { ctx.request(REQ[req.dataset.fxreq]); return true }
    const pc = t.closest('[data-persona]')
    if (pc) {
      const r = await api(`${base}/characters/${pc.dataset.persona}/persona`, { method: 'POST' })
      if (r?.id) ctx.toastAction(T('已把「{name}」加进伴读角色', { name: r.name }), T('去设为当前'), () => { location.href = '/personas.html' })
      return true
    }
    const dc = t.closest('[data-delchar]')
    if (dc) { await api(`${base}/characters/${dc.dataset.delchar}`, { method: 'DELETE' }); return true }
    const df = t.closest('[data-delfs]')
    if (df) { await api(`${base}/foreshadows/${df.dataset.delfs}`, { method: 'DELETE' }); return true }
    if (t.closest('[data-locate]')) return false   // 交给阅读器跳转
    const p = t.closest('[data-person]')
    if (p) { S.open = S.open === p.dataset.person ? null : p.dataset.person; ctx.rerender(); return true }
    return false
  }

  // 打开前确认一次（阅读器里没有原生 confirm 样式，用一个轻提示代替会被误点，这里用浏览器自带的）
  const confirmSpoiler = () => window.confirm(TA('打开「我不怕剧透」后：\n· Claude 读这本书后面的内容不用先问你；\n· 人物、伏笔、剧情面板显示 Claude 记下的全部内容。\n\n确定吗？'))

  return { refresh, render, onClick, get view() { return S.view } }
}

/** 「Aa」菜单里的一组：这本书是学习类还是小说。 */
export const kindGroup = (kind, comic) => comic
  ? { key: 'bookKind', title:T('类型'), inline:true, value:kind, options:[['study', T('学习类')], ['fiction', T('漫画')]] }
  : ({ key: 'bookKind', value: kind, options: [['study', T('这本书是：学习类')], ['fiction', T('这本书是：小说')]] })

/** 切换类型后重新载入页面：侧栏、陪读任务都随类型变。 */
export async function setKind(api, base, kind) {
  await api(`${base}/kind`, { method: 'PUT', body: { kind } })
  location.reload()
}

/** 像小说又没设过类型：问一次（每本书只问一次，点「不是」记成学习类）。 */
export function suggestKind({ book, api, base, toastAction }) {
  if (book.kind === 'fiction' || book.kindHint !== 'fiction') return
  const key = `moread.kindAsked.${book.id}`
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1') } catch {}
  setTimeout(() => toastAction(TA('这本书看起来是小说。设为小说后，Claude 会整理人物、伏笔和剧情，防剧透也更严。'), TA('设为小说'), () => setKind(api, base, 'fiction')), 1500)
}
