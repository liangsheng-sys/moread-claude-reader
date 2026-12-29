// 打开书库页时的「有新版本」提醒卡片：不挡操作，右下角一张小卡片。
// 24 小时最多一次、「这个版本不再提醒」都记在服务端（server/updater.js 的 claimPopup / dismissPopup），多个标签只有一个能领到。
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
// CHANGELOG 每版是「英文段 --- 中文段」：中文界面取中文段，其他取英文段；没有 --- 就整段用
const pick = body => { const parts = String(body).split(/^\s*---\s*$/m).map(x => x.trim()); return parts.length < 2 ? parts[0] : /^zh/i.test(moreadLang.locale) ? parts[parts.length - 1] : parts[0] }
const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
const plain = t => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
// 一条要点：折叠时只要加粗标题或首句，展开时要完整的一条
const brief = t => { const m = t.match(/^\*\*(.+?)\*\*/); if (m) return m[1].replace(/[.。：:\s]+$/, ''); const s = plain(t).match(/^.*?[。.!?！？](?=\s|$)/); return s ? s[0] : plain(t) }
// 折叠时最多显示整行数，不切半行；其余点「展开全部」
const COLLAPSED_LINES = 5
function entries(p) {
  const out = []
  for (const n of p.notes) {
    out.push({ h: n.title })
    for (const line of pick(n.body).split('\n')) {
      const m = line.match(/^\s*[-*]\s+(.*)$/)
      if (m) out.push({ li: m[1] })
    }
  }
  if (!p.notes.length) for (const c of p.commits) out.push({ li: c })
  return out
}
const listHtml = (es, full) => es.map(e => e.h != null ? `<h3>${esc(e.h)}</h3>` : `<ul><li>${full ? inline(e.li) : esc(brief(e.li))}</li></ul>`).join('').replace(/<\/ul><ul>/g, '')
const sleep = ms => new Promise(r => setTimeout(r, ms))

const css = document.createElement('style')
css.textContent = `.upd-pop { position: fixed; right: 20px; bottom: 20px; z-index: 95; width: min(360px, calc(100vw - 32px)); box-sizing: border-box; background: var(--surface, #fff); color: var(--ink); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow, 0 6px 24px rgba(0,0,0,.18)); padding: 14px 16px 12px; font-size: 13px; line-height: 1.55; animation: upd-pop-in .25s ease-out; }
@keyframes upd-pop-in { from { opacity: 0; transform: translateY(10px); } }
.upd-pop .hd { display: flex; align-items: baseline; gap: 8px; padding-right: 22px; }
.upd-pop .hd b { font: 600 15px var(--serif, inherit); }
.upd-pop .hd .cur { color: var(--ink-3); font-size: 12px; }
.upd-pop .x { position: absolute; top: 6px; right: 6px; border: 0; background: none; color: var(--ink-3); font-size: 18px; line-height: 1; padding: 4px 8px; border-radius: 6px; cursor: pointer; }
.upd-pop .x:hover { background: var(--line); color: var(--ink); }
.upd-pop .notes { margin: 8px 0 4px; color: var(--ink-2); }
.upd-pop .notes.open { max-height: 260px; overflow: auto; }
.upd-pop .notes h3 { font: 600 12px var(--serif, inherit); margin: 6px 0 2px; color: var(--ink); }
.upd-pop .notes h3:first-child { margin-top: 0; }
.upd-pop .notes ul { padding-left: 18px; margin: 2px 0; }
.upd-pop .notes li { margin: 1px 0; }
.upd-pop .notes:not(.open) ul { padding-left: 4px; }
.upd-pop .notes:not(.open) li { list-style-position: inside; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.upd-pop .notes p { margin: 3px 0; }
.upd-pop .notes code { font-size: .92em; }
.upd-pop .toggle { border: 0; background: none; color: var(--accent); padding: 0; font-size: 12px; cursor: pointer; }
.upd-pop .acts { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.upd-pop .acts .skip { margin-left: auto; border: 0; background: none; color: var(--ink-3); font-size: 12px; padding: 4px 2px; cursor: pointer; text-decoration: underline; }
.upd-pop .acts .skip:hover { color: var(--ink); }
.upd-pop .msg { margin: 8px 0 0; padding: 7px 10px; border-radius: 8px; background: var(--accent-soft); }
.upd-pop .msg.err { background: color-mix(in srgb, #e03131 12%, transparent); }`
document.head.append(css)

let card = null
const close = () => { card?.remove(); card = null }

function render(p, st = {}) {
  card?.remove()
  card = document.createElement('div')
  card.className = 'upd-pop'
  card.setAttribute('role', 'status')
  const es = entries(p), more = es.length > COLLAPSED_LINES
  const notes = listHtml(es.slice(0, st.open ? es.length : COLLAPSED_LINES), !!st.open)
  card.innerHTML = `<button class="x" data-a="later" title="${esc(T('稍后'))}" aria-label="${esc(T('稍后'))}">×</button>
    <div class="hd"><b>${T('发现新版本 {v}', { v: esc(p.remoteVersion) })}</b><span class="cur">${T('当前 {v}', { v: esc(p.version) })}</span></div>
    ${notes ? `<div class="notes" data-no-i18n>${notes}</div>${more ? `<button class="toggle" data-a="toggle">${st.open ? T('收起') : T('展开全部')}</button>` : ''}` : ''}
    ${st.msg ? `<div class="msg${st.err ? ' err' : ''}">${st.msg}</div>` : ''}
    <div class="acts"><button class="btn primary" data-a="now"${st.busy ? ' disabled' : ''}>${st.busy ? T('正在更新…') : T('现在更新')}</button>${st.busy ? '' : `<button class="btn" data-a="later">${T('稍后')}</button><button class="skip" data-a="skip">${T('这个版本不再提醒')}</button>`}</div>`
  document.body.append(card)
  if (st.open) card.querySelector('.notes')?.classList.add('open')
  card.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a
    if (!a || st.busy) return
    if (a === 'later') return close()
    if (a === 'skip') { fetch('/api/update/popup/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: p.remoteVersion }) }).catch(() => {}); return close() }
    if (a === 'toggle') return render(p, { ...st, open: !st.open })
    if (a === 'now') apply(p)
  }
}

// 和设置页「更新」按钮同一个接口、同样的等待逻辑：服务停掉换代码再拉起，好了刷新页面
async function apply(p) {
  const startedAt = Date.now()
  const res = await fetch('/api/update/apply', { method: 'POST' }).catch(() => null)
  const body = await res?.json().catch(() => ({})) ?? {}
  if (!res?.ok) return render(p, { err: true, msg: esc(body.error ?? '') })
  render(p, { busy: true, msg: T('正在从 {from} 更新到 {to}…阅读器会短暂断开，好了这一页会自动刷新。', { from: esc(body.from), to: esc(body.to) }) })
  for (let n = 0; n < 600; n++) {
    await sleep(1500)
    try {
      const { lastResult } = await (await fetch('/api/update', { cache: 'no-store' })).json()
      if (lastResult?.finishedAt > startedAt) {
        if (lastResult.ok) return location.reload()
        return render(p, { err: true, msg: T('更新到 {to} 没有成功：{error}', { to: esc(lastResult.to), error: esc(lastResult.error) }) + (lastResult.rolledBack ? T('<br>已经退回原来的版本 {from}，可以照常使用。', { from: esc(lastResult.from) }) : '') })
      }
    } catch {}   // 服务正停着
  }
  render(p, { err: true, msg: T('更新尚未完成。请查看 data/update.log，或在程序目录运行 node scripts/update.mjs。') })
}

try {
  const p = await (await fetch('/api/update/popup/claim', { method: 'POST' })).json()
  if (p.show) render(p)
} catch {}
