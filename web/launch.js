// 书库与阅读器共用启动、切换和关闭控件。只关闭阅读器托管的伴读。
import { onServerEvent } from '/events.js'

const btn = document.querySelector('[data-launch]')
if (btn) {
  const style = document.createElement('style')
  style.textContent = `.launch-split { display: inline-flex; align-items: stretch; flex-shrink: 0; }
.launch-split[hidden] { display: none !important; }
.launch-btn { border: 1px solid var(--accent, #c8860a); background: transparent; color: var(--accent, #c8860a); border-radius: 999px; font-size: 12px; padding: 3px 11px; cursor: pointer; white-space: nowrap; font-family: inherit; }
.launch-btn:hover:not(:disabled) { background: var(--accent-soft, rgba(200,134,10,.12)); }
.launch-btn:disabled { opacity: .6; cursor: default; }
.launch-split .launch-btn:not(:last-child) { border-radius: 999px 0 0 999px; border-right-width: 0; }
.launch-caret { border: 1px solid var(--accent, #c8860a); background: transparent; color: var(--accent, #c8860a); border-radius: 0 999px 999px 0; font-size: 10px; padding: 0 7px 0 5px; cursor: pointer; font-family: inherit; line-height: 1; border-left-color: color-mix(in srgb, var(--accent, #c8860a) 40%, transparent); }
.launch-caret:hover:not(:disabled) { background: var(--accent-soft, rgba(200,134,10,.12)); }
.launch-caret:disabled { opacity: .6; cursor: default; }
.launch-caret[hidden] { display: none; }
.launch-split .launch-btn:has(+ .launch-caret[hidden]) { border-radius: 999px; border-right-width: 1px; }
.launch-menu { position: fixed; z-index: 1000; min-width: 190px; max-width: min(320px, calc(100vw - 16px)); background: var(--panel, var(--bg, #fff)); color: var(--ink, #222); border: 1px solid var(--line, rgba(128,128,128,.35)); border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.18); padding: 4px; font-size: 13px; }
.launch-menu button { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: inherit; font: inherit; padding: 7px 10px; border-radius: 7px; cursor: pointer; }
.launch-menu button:hover:not(:disabled) { background: var(--accent-soft, rgba(200,134,10,.12)); }
.launch-menu button:disabled { opacity: .5; cursor: not-allowed; }
.launch-menu .hint { font-size: 11px; opacity: .65; padding: 2px 10px 5px; }
@media (max-width: 760px) { .launch-split, .companion-stop { display: none !important; } }`
  document.head.append(style)

  const wrap = document.createElement('span')
  wrap.className = 'launch-split'
  wrap.hidden = true
  btn.before(wrap)
  wrap.append(btn)
  btn.hidden = false
  const caret = document.createElement('button')
  caret.type = 'button'
  caret.className = 'launch-caret'
  caret.textContent = '▾'
  caret.setAttribute('aria-haspopup', 'menu')
  wrap.append(caret)

  let st = null, waiting = 0, tid, menu = null, agyOk = null
  // 双伴读：还没在线的那几位。两位都没在线 = 一起启动；只缺一位 = 按钮变成叫 ta 来
  const duo = () => !!st?.duo?.enabled
  const missing = () => (st?.duo?.companions ?? []).filter(c => !c.online)
  const lone = () => duo() && missing().length === 1 && (st.duo.companions.length > 1) ? moreadAi.nameOf(missing()[0].backend) : null
  const stop = document.createElement('button')
  stop.className = 'launch-btn companion-stop'
  stop.hidden = true
  wrap.after(stop)
  let stopping = false
  const closeText = () => duo() && !missing().length ? T('关闭全部伴读') : T('关闭伴读')
  stop.addEventListener('click', async () => {
    if (stopping) return
    stopping = true
    show()
    try {
      const res = await fetch('/api/companion/stop', { method: 'POST' })
      const r = await res.json()
      if (!r.ok) alert(r.error || T('没有关掉伴读'))
    } catch { alert(T('没有关掉伴读')) }
    finally { stopping = false; await refresh(); show() }
  })
  const show = () => {
    const launching = Date.now() < waiting || st?.launching
    stop.hidden = !st?.online || !st?.canLaunch
    stop.disabled = stopping || (duo() && !!launching)
    stop.textContent = stopping ? T('正在关掉…') : closeText()
    wrap.hidden = !st || !st.canLaunch || st.backends?.length === 0 || (duo() ? !missing().length : st.online)
    caret.hidden = !!lone() || !choices().length
    btn.disabled = stopping || !!launching
    caret.disabled = !!launching
    btn.textContent = launching ? TA('正在启动…') : TA('和Claude一起读')
    btn.title = launching ? TA('已经在新窗口里启动了，等它连上就好') : TA('伴读还没启动：点一下会打开一个终端窗口，Claude 在里面陪你读')
    caret.title = launching ? btn.title : T('这一次让谁陪读')
    caret.setAttribute('aria-label', caret.title)
    if (!launching && lone()) {
      btn.textContent = T('叫 {name} 来', { name: lone() })
      btn.title = T('{name} 还没在线：点一下会打开它的终端窗口', { name: lone() })
    }
    if (duo() && !launching) { caret.title = T('只叫一位来（这一次）'); caret.setAttribute('aria-label', caret.title) }
    if (wrap.hidden) closeMenu()
  }
  const refresh = async () => {
    try { st = await (await fetch('/api/status')).json() } catch { return }
    if (duo() ? !missing().length : st.online) waiting = 0
    if (menu) closeMenu()
    moreadAi.apply(st)
    show()
  }
  const launch = async backend => {
    waiting = Date.now() + 20000
    show()
    clearTimeout(tid); tid = setTimeout(refresh, 21000)
    try {
      const r = await (await fetch('/api/companion/launch', backend ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backend }) } : { method: 'POST' })).json()
      if (!r.ok) { waiting = 0; alert(r.reason === 'online' ? T('先关掉正在运行的伴读再换') : (r.error || T('没能启动'))) }
    } catch { waiting = 0 }
    refresh()
  }
  function closeMenu() { menu?.remove(); menu = null }
  const checkAgy = async () => {
    if (agyOk != null) return agyOk
    try {
      const r = await fetch('/api/agy/models?check=1')
      agyOk = r.ok ? !((await r.json())?.installed === false) : true   // 接口不存在 / 出错时不拦
    } catch { agyOk = true }
    return agyOk
  }
  // 菜单里的项：[后端, 按钮上的字]。平时只有「换另一个」；双伴读时是「只开某一位」
  const choices = () => duo() ? [['claude', T('只开 {name}（这一次）', { name: 'Claude' })], ['agy', T('只开 {name}（这一次）', { name: 'Gemini' })]]
    : (st?.backends ?? ['claude', 'agy']).filter(k => k !== moreadAi.defKey()).map(k => [k, T('改用 {name} 开始（这一次）', { name: moreadAi.nameOf(k) })])
  const openMenu = async () => {
    if (menu) return closeMenu()
    menu = document.createElement('div')
    menu.className = 'launch-menu'
    menu.setAttribute('role', 'menu')
    const list = choices().map(([k, label]) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.setAttribute('role', 'menuitem')
      item.textContent = label
      item.addEventListener('click', () => { closeMenu(); launch(k) })
      menu.append(item)
      return [k, item]
    })
    const hint = document.createElement('div')
    hint.className = 'hint'
    hint.textContent = T('只这一次，不改设置里的默认项')
    menu.append(hint)
    document.body.append(menu)
    const r = caret.getBoundingClientRect(), mr = menu.getBoundingClientRect()
    menu.style.top = r.bottom + 6 + 'px'
    menu.style.left = Math.max(8, Math.min(r.right - mr.width, innerWidth - mr.width - 8)) + 'px'
    const item = list.find(([k]) => k === 'agy')?.[1]
    if (item && !(await checkAgy())) {
      item.disabled = true
      item.title = T('没找到 agy（Antigravity CLI）：请先安装，再在终端运行 agy login 登录。')
      hint.textContent = item.title
    }
  }
  caret.addEventListener('click', e => { e.stopPropagation(); openMenu() })
  document.addEventListener('click', e => { if (menu && !menu.contains(e.target)) closeMenu() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu() })
  // 窗口大小变了（菜单是按按钮位置摆的）就收起；截图测试要保留菜单可设 window.__moreadKeepMenu
  window.addEventListener('resize', () => { if (!window.__moreadKeepMenu) closeMenu() })
  window.addEventListener('moread:ai', () => { closeMenu(); show() })
  btn.addEventListener('click', () => launch(lone() ? 'both' : undefined))
  refresh()
  onServerEvent(e => { if (e.type === 'status') refresh() })
}
