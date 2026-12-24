// 各页面共用的顶部导航：<nav class="topnav" id="topnav"></nav>
const LINKS = [['/', T('书库')], ['/lists.html', T('书单')], ['/review.html', T('回顾')], ['/vocab.html', T('生词本')], ['/favorites.html', T('收藏')], ['/stats.html', T('足迹')], ['/settings.html', T('设置')]]
const el = document.getElementById('topnav')
if (el) {
  const here = location.pathname === '/index.html' ? '/' : location.pathname
  el.innerHTML = LINKS.map(([href, label]) => `<a href="${href}"${href === here ? ' class="on"' : ''}>${label}</a>`).join('')
}

// 有新版本时「设置」旁出现小圆点（服务端每天最多联网检查一次，见 server/updater.js）
async function updateBadge() {
  const a = el?.querySelector('a[href^="/settings.html"]')
  if (!a) return
  try {
    const { available, version } = await (await fetch('/api/update/badge')).json()
    a.querySelector('.upd-dot')?.remove()
    if (!available) return
    a.insertAdjacentHTML('beforeend', '<span class="upd-dot" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-left:4px;vertical-align:super"></span>')
    a.title = T('有新版本 {version}，到设置页底部更新', { version })
    if (location.pathname !== '/settings.html') a.href = '/settings.html#update'
  } catch {}
}
updateBadge()
document.addEventListener('moread:update-badge', updateBadge)

import('/add-status.js')   // 加书进度（书库页以外的页面）
