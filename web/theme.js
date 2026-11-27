// 主题：跟随系统 / 浅色 / 米黄 / 豆沙绿 / 深色。同步脚本，放在 <head> 里，避免闪白。
// 结果写在 <html data-mode="light|sepia|green|dark">，CSS 只认这个属性。
// 米黄、豆沙绿是护眼的浅色底，除了底色字色外都按浅色处理；只有 dark 走反色那套。
(() => {
  const media = matchMedia('(prefers-color-scheme: dark)')
  const pref = () => { try { return localStorage.getItem('moread.theme') || 'system' } catch { return 'system' } }
  const apply = () => {
    let p = pref()
    if (!['system', 'light', 'sepia', 'green', 'dark'].includes(p)) p = 'system'
    const mode = p === 'system' ? (media.matches ? 'dark' : 'light') : p
    if (document.documentElement.dataset.mode !== mode) {
      document.documentElement.dataset.mode = mode
      dispatchEvent(new CustomEvent('moread-theme', { detail: mode }))
    }
  }
  window.moreadTheme = {
    get: pref,
    set: v => { try { localStorage.setItem('moread.theme', v) } catch {} apply() },
    mode: () => document.documentElement.dataset.mode,
  }
  media.addEventListener('change', apply)
  addEventListener('storage', e => e.key === 'moread.theme' && apply())
  apply()
})()

// 页面脚本出错时告诉服务端记下来（足迹页能看到、能复制给开发者）。所有页面都在 <head> 里先加载这个文件，所以放在这里。
// 每个页面最多报 5 条，同一条只报一次。
;(() => {
  let sent = 0
  const seen = new Set()
  const report = (message, where, stack) => {
    const key = `${message}|${where}`
    if (sent >= 5 || seen.has(key)) return
    seen.add(key)
    sent++
    fetch('/api/errors', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ message: String(message).slice(0, 500), where, stack: String(stack ?? '').slice(0, 1500), page: location.pathname }),
    }).catch(() => {})
  }
  const short = url => String(url ?? '').replace(location.origin, '')
  addEventListener('error', e => {
    if (!e.message) return   // 图片、脚本加载失败之类的资源错误不报
    report(e.message, `${short(e.filename)}:${e.lineno}:${e.colno}`, e.error?.stack)
  })
  addEventListener('unhandledrejection', e => {
    const r = e.reason
    report(r?.message ?? String(r), 'promise', r?.stack)
  })
})()
