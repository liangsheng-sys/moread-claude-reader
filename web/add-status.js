// 别的页面顶栏的加书进度（1.8）：书库页以外，有加书任务在跑时，导航旁出现「加书 2/5」，点了回书库页看详情。
// 只在打开页面时有任务才订阅推送（不给每个页面平白多开一条 EventSource）。
import { onServerEvent } from '/events.js'

const ACTIVE = new Set(['queued', 'copying', 'uploading'])
let pill = null, hideTimer = null

function show(items) {
  const nav = document.getElementById('topnav')
  if (!nav) return
  const active = items.filter(it => ACTIVE.has(it.state))
  if (!pill) {
    pill = document.createElement('a')
    pill.href = '/#add'
    pill.className = 'add-pill'
    pill.style.cssText = 'font-size:12px;color:var(--ink-2);background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin-left:8px;white-space:nowrap;text-decoration:none'
    nav.after(pill)
  }
  clearTimeout(hideTimer)
  if (active.length) {
    const total = items.length, done = total - active.length
    const cur = active.find(it => it.state !== 'queued')
    const p = cur?.size ? ` · ${Math.min(100, Math.floor(cur.done / cur.size * 100))}%` : ''
    pill.textContent = T('加书 {done}/{total}', { done, total }) + p
    pill.title = T('正在把书加进书库，点这里看详情')
  } else {
    const failed = items.filter(it => it.state === 'failed').length
    pill.textContent = failed ? T('加书完成，{n} 本没加成', { n: failed }) : T('加书完成')
    hideTimer = setTimeout(() => { pill?.remove(); pill = null }, 8000)
  }
}

if (!['/', '/index.html'].includes(location.pathname)) {
  fetch('/api/library/add').then(r => r.ok ? r.json() : null).then(j => {
    if (!j?.active) return
    show(j.items)
    onServerEvent(e => { if (e.type === 'add') show(e.items) })
  }).catch(() => {})
}
