// 「和Claude一起读」启动按钮（书库页、阅读器顶栏共用）：只在 Windows 上、伴读不在线时显示；
// 点了由服务端在新的终端窗口里运行 和Claude一起读.bat。伴读上线后（/api/events 的 status 事件）按钮自动消失。
const btn = document.querySelector('[data-launch]')
if (btn) {
  const style = document.createElement('style')
  style.textContent = `.launch-btn { border: 1px solid var(--accent, #c8860a); background: transparent; color: var(--accent, #c8860a); border-radius: 999px; font-size: 12px; padding: 3px 11px; cursor: pointer; white-space: nowrap; font-family: inherit; }
.launch-btn:hover:not(:disabled) { background: var(--accent-soft, rgba(200,134,10,.12)); }
.launch-btn:disabled { opacity: .6; cursor: default; }
@media (max-width: 760px) { .launch-btn { display: none !important; } }`
  document.head.append(style)
  let st = null, waiting = 0, tid
  const show = () => {
    const launching = Date.now() < waiting || st?.launching
    btn.hidden = !st || !st.canLaunch || st.online
    btn.disabled = !!launching
    btn.textContent = launching ? T('正在启动…') : T('和Claude一起读')
    btn.title = launching ? T('已经在新窗口里启动了，等它连上就好') : T('伴读还没启动：点一下会打开一个终端窗口，Claude 在里面陪你读')
  }
  const refresh = async () => {
    try { st = await (await fetch('/api/status')).json() } catch { return }
    if (st.online) waiting = 0
    show()
  }
  btn.addEventListener('click', async () => {
    waiting = Date.now() + 20000
    show()
    clearTimeout(tid); tid = setTimeout(refresh, 21000)
    try {
      const r = await (await fetch('/api/companion/launch', { method: 'POST' })).json()
      if (!r.ok) { waiting = 0; alert(r.error || T('没能启动')) }
    } catch { waiting = 0 }
    refresh()
  })
  refresh()
  try { new EventSource('/api/events').addEventListener('message', ev => { try { if (JSON.parse(ev.data).type === 'status') refresh() } catch {} }) } catch {}
}
