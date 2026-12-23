// 「和Claude一起读 / 和Gemini一起读」启动按钮（书库页、阅读器顶栏共用）：只在 Windows 上、伴读不在线时显示；
// 点了由服务端在新的终端窗口里运行 和Claude一起读.bat。伴读上线后（/api/events 的 status 事件）按钮自动消失。
// 按钮上的字跟设置里的默认后端走（TA 把按钮名换成默认项）；按钮右边的小角标（split button）点开可以「这一次」改用另一个后端，不改设置。
// 伴读在线时按钮整个不显示；万一点的瞬间伴读刚好上线了（服务端回 reason: 'online'），提示先关掉再换。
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
.launch-menu { position: fixed; z-index: 1000; min-width: 190px; max-width: min(320px, calc(100vw - 16px)); background: var(--panel, var(--bg, #fff)); color: var(--ink, #222); border: 1px solid var(--line, rgba(128,128,128,.35)); border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.18); padding: 4px; font-size: 13px; }
.launch-menu button { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: inherit; font: inherit; padding: 7px 10px; border-radius: 7px; cursor: pointer; }
.launch-menu button:hover:not(:disabled) { background: var(--accent-soft, rgba(200,134,10,.12)); }
.launch-menu button:disabled { opacity: .5; cursor: not-allowed; }
.launch-menu .hint { font-size: 11px; opacity: .65; padding: 2px 10px 5px; }
@media (max-width: 760px) { .launch-split { display: none !important; } }`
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
  const other = () => (moreadAi.defKey() === 'agy' ? 'claude' : 'agy')
  const show = () => {
    const launching = Date.now() < waiting || st?.launching
    wrap.hidden = !st || !st.canLaunch || st.online
    btn.disabled = !!launching
    caret.disabled = !!launching
    btn.textContent = launching ? TA('正在启动…') : TA('和Claude一起读')
    btn.title = launching ? TA('已经在新窗口里启动了，等它连上就好') : TA('伴读还没启动：点一下会打开一个终端窗口，Claude 在里面陪你读')
    caret.title = launching ? btn.title : other() === 'agy' ? T('改用 Gemini 开始（这一次）') : T('改用 Claude 开始（这一次）')
    caret.setAttribute('aria-label', caret.title)
    if (wrap.hidden) closeMenu()
  }
  const refresh = async () => {
    try { st = await (await fetch('/api/status')).json() } catch { return }
    if (st.online) waiting = 0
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
      const r = await fetch('/api/agy/models')
      agyOk = r.ok ? !((await r.json())?.installed === false) : true   // 接口不存在 / 出错时不拦
    } catch { agyOk = true }
    return agyOk
  }
  const openMenu = async () => {
    if (menu) return closeMenu()
    const o = other()
    menu = document.createElement('div')
    menu.className = 'launch-menu'
    menu.setAttribute('role', 'menu')
    const item = document.createElement('button')
    item.type = 'button'
    item.setAttribute('role', 'menuitem')
    item.textContent = o === 'agy' ? T('改用 Gemini 开始（这一次）') : T('改用 Claude 开始（这一次）')
    menu.append(item)
    const hint = document.createElement('div')
    hint.className = 'hint'
    hint.textContent = T('只这一次，不改设置里的默认项')
    menu.append(hint)
    document.body.append(menu)
    const r = caret.getBoundingClientRect(), mr = menu.getBoundingClientRect()
    menu.style.top = r.bottom + 6 + 'px'
    menu.style.left = Math.max(8, Math.min(r.right - mr.width, innerWidth - mr.width - 8)) + 'px'
    item.addEventListener('click', () => { closeMenu(); launch(o) })
    if (o === 'agy' && !(await checkAgy())) {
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
  btn.addEventListener('click', () => launch())
  refresh()
  onServerEvent(e => { if (e.type === 'status') refresh() })
}
