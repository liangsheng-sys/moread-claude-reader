// 打开书库页时的「有新版本」提醒卡片：不挡操作，右下角一张小卡片。
// 24 小时最多一次、「这个版本不再提醒」都记在服务端（server/updater.js 的 claimPopup / dismissPopup），多个标签只有一个能领到。
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const sleep = ms => new Promise(r => setTimeout(r, ms))

const css = document.createElement('style')
css.textContent = `.upd-pop { position: fixed; right: 20px; bottom: 20px; z-index: 95; width: min(360px, calc(100vw - 32px)); box-sizing: border-box; background: var(--surface, #fff); color: var(--ink); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow, 0 6px 24px rgba(0,0,0,.18)); padding: 14px 16px 12px; font-size: 13px; line-height: 1.55; animation: upd-pop-in .25s ease-out; }
@keyframes upd-pop-in { from { opacity: 0; transform: translateY(10px); } }
.upd-pop .hd { display: flex; align-items: baseline; gap: 8px; padding-right: 22px; }
.upd-pop .hd b { font: 600 15px var(--serif, inherit); }
.upd-pop .hd .cur { color: var(--ink-3); font-size: 12px; }
.upd-pop .x { position: absolute; top: 6px; right: 6px; border: 0; background: none; color: var(--ink-3); font-size: 18px; line-height: 1; padding: 4px 8px; border-radius: 6px; cursor: pointer; }
.upd-pop .x:hover { background: var(--line); color: var(--ink); }
.upd-pop .notes { margin: 8px 0 4px; max-height: 84px; overflow: hidden; position: relative; color: var(--ink-2); }
.upd-pop .notes.open { max-height: 260px; overflow: auto; }
.upd-pop .notes:not(.open).more::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 28px; background: linear-gradient(transparent, var(--surface, #fff)); pointer-events: none; }
.upd-pop .notes h3 { font: 600 12px var(--serif, inherit); margin: 6px 0 2px; color: var(--ink); }
.upd-pop .notes h3:first-child { margin-top: 0; }
.upd-pop .notes ul { padding-left: 18px; margin: 2px 0; }
.upd-pop .notes p { margin: 3px 0; }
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
  const notes = (p.notes.length ? p.notes.map(n => `<h3>${esc(n.title)}</h3>${n.html}`).join('') : `<ul>${p.commits.map(c => `<li>${esc(c)}</li>`).join('')}</ul>`)
  card.innerHTML = `<button class="x" data-a="later" title="${esc(T('稍后'))}" aria-label="${esc(T('稍后'))}">×</button>
    <div class="hd"><b>${T('发现新版本 {v}', { v: esc(p.remoteVersion) })}</b><span class="cur">${T('当前 {v}', { v: esc(p.version) })}</span></div>
    ${notes ? `<div class="notes" data-no-i18n>${notes}</div><button class="toggle" data-a="toggle" hidden>${T('展开全部')}</button>` : ''}
    ${st.msg ? `<div class="msg${st.err ? ' err' : ''}">${st.msg}</div>` : ''}
    <div class="acts"><button class="btn primary" data-a="now"${st.busy ? ' disabled' : ''}>${st.busy ? T('正在更新…') : T('现在更新')}</button>${st.busy ? '' : `<button class="btn" data-a="later">${T('稍后')}</button><button class="skip" data-a="skip">${T('这个版本不再提醒')}</button>`}</div>`
  document.body.append(card)
  const box = card.querySelector('.notes'), tg = card.querySelector('.toggle')
  if (box && tg && box.scrollHeight > box.clientHeight + 4) { box.classList.add('more'); tg.hidden = false }
  if (st.open && box) { box.classList.add('open'); if (tg) tg.textContent = T('收起') }
  card.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a
    if (!a || st.busy) return
    if (a === 'later') return close()
    if (a === 'skip') { fetch('/api/update/popup/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: p.remoteVersion }) }).catch(() => {}); return close() }
    if (a === 'toggle') { const open = box.classList.toggle('open'); box.classList.toggle('more', !open && box.scrollHeight > box.clientHeight + 4); tg.textContent = open ? T('收起') : T('展开全部'); return }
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
  render(p, { err: true, msg: T('等了很久还没更新完。可以看看程序文件夹里的 data/update.log，或者双击「更新.bat」再试。') })
}

try {
  const p = await (await fetch('/api/update/popup/claim', { method: 'POST' })).json()
  if (p.show) render(p)
} catch {}
