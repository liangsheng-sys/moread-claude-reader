// 双伴读：输入框里打 @ 点名（@Claude / @Gemini）。电脑版和手机版共用（放在 m/ 下是因为手机只能取这里和几个固定的文件）。
// 给 textarea / input 加 data-mention 就行；按当前成员出菜单。上下键选、回车 / Tab 选中、Esc 关；输入法组字时不理。
let group = null
export function groupNames(value) { group = value; if (field) update(field) }
// 前面是拉丁字母、数字时不算（邮箱之类）；中文后面直接打 @ 算
const AT = /(?<![A-Za-z0-9_.])[@＠]([^\s@＠]{0,24})$/
let menu = null, field = null, items = [], index = 0, from = 0, timer

const style = document.createElement('style')
style.textContent = `.mention-menu { position: fixed; z-index: 120; min-width: 132px; max-height: 38dvh; overflow: auto; padding: 4px; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); }
.mention-menu button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 4px 10px; border: 0; border-radius: 7px; background: none; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.mention-menu button[aria-selected=true] { background: var(--accent-soft); }
.mention-menu i { width: 10px; height: 10px; border-radius: 50%; background: var(--who-claude); }
.mention-menu i.by-agy { background: var(--who-agy); }
@media (pointer: coarse) { .mention-menu button { min-height: 44px; } }`
document.head.append(style)

function close() {
  clearInterval(timer)
  menu?.remove()
  menu = field = null
}
function place() {
  const r = field.getBoundingClientRect(), h = menu.offsetHeight, w = menu.offsetWidth
  menu.style.top = `${r.top - h - 4 >= 4 ? r.top - h - 4 : r.bottom + 4}px`
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`
}
function draw() {
  menu.innerHTML = items.map((n, i) => `<button type="button" role="option" aria-selected="${i === index}" data-i="${i}"><i class="${n === 'Gemini' ? 'by-agy' : ''}"></i>@${n}</button>`).join('')
}
function pick(i) {
  const el = field, text = `@${items[i]} `
  const end = el.selectionStart
  close()
  if (!el.isConnected) return
  el.value = el.value.slice(0, from) + text + el.value.slice(end).replace(/^ /, '')
  el.focus()
  el.setSelectionRange(from + text.length, from + text.length)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
function update(el) {
  const names = group
    ? [...group.base, ...group.members.filter(m => !m.paused)].map(m => m.name)
    : window.moreadAi?.duo?.() ? ['Claude', 'Gemini'] : []
  if (!names.length || el.selectionStart !== el.selectionEnd) return close()
  const m = AT.exec(el.value.slice(0, el.selectionStart))
  const found = m ? names.filter(n => n.toLowerCase().startsWith(m[1].toLowerCase())) : []
  // 名字已经打全、后面不用选了
  if (!found.length || (found.length === 1 && found[0] === m[1])) return close()
  if (field !== el) close()
  const keep = items[index]
  field = el; items = found; from = m.index
  index = Math.max(0, items.indexOf(keep))
  if (!menu) {
    menu = document.createElement('div')
    menu.className = 'mention-menu'
    menu.setAttribute('role', 'listbox')
    menu.setAttribute('data-no-i18n', '')
    // 点菜单不能让输入框丢焦点，也不能被当成「点了外面」把批注框、面板关掉
    for (const t of ['pointerdown', 'mousedown']) menu.addEventListener(t, e => { e.stopPropagation(); e.preventDefault() })
    // WebKit 触屏上阻止 pointerdown 默认行为后不一定再触发 click。轻点直接选中，滑动仍可滚动名单。
    let start
    menu.addEventListener('touchstart', e => {
      e.stopPropagation()
      start = e.touches.length === 1 ? e.touches[0] : null
    }, { passive: true })
    menu.addEventListener('touchend', e => {
      const end = e.changedTouches[0], b = e.target.closest('[data-i]')
      if (!start || !b || Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > 10) return
      e.stopPropagation()
      e.preventDefault()
      pick(Number(b.dataset.i))
    }, { passive: false })
    menu.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-i]'); if (b) pick(Number(b.dataset.i)) })
    document.body.append(menu)
    // 输入框被重画掉、面板关了：菜单跟着收
    timer = setInterval(() => { if (!field?.isConnected || !field.getClientRects().length) close(); else place() }, 200)
  }
  draw()
  place()
}
const target = e => e.target?.matches?.('[data-mention]') ? e.target : null
document.addEventListener('input', e => { const el = target(e); if (el && !e.isComposing) update(el) }, true)
document.addEventListener('compositionend', e => { const el = target(e); if (el) setTimeout(() => update(el)) }, true)
document.addEventListener('click', e => { if (target(e)) update(e.target); else if (menu && !menu.contains(e.target)) close() }, true)
document.addEventListener('focusout', e => { if (e.target === field) close() }, true)
// 挂在 window 的捕获阶段：比页面上「Esc 关掉批注框」「Ctrl+Enter 发送」这些先拿到按键
window.addEventListener('keydown', e => {
  if (!menu || e.target !== field || e.isComposing || e.keyCode === 229) return
  if (e.ctrlKey || e.metaKey || e.altKey) return void (e.key === 'Enter' && close())
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (step) { index = (index + step + items.length) % items.length; draw() }
  else if (e.key === 'Enter' || e.key === 'Tab') pick(index)
  else if (e.key === 'Escape') close()
  else {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') close()
    return
  }
  e.preventDefault()
  e.stopImmediatePropagation()
}, true)
