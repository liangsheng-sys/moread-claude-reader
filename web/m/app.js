// 手机应用（phone/）的外壳能力：藏系统栏、音量键、把书存在手机里。在浏览器里打开时 app 为 null。
const native = window.CCApp
export const app = native ?? null
const root = document.documentElement
const listeners = new Set()
let info = { version: 0, insets: {}, saved: {} }
try { if (native) info = JSON.parse(native.info()) } catch {}
/** 存在手机里的书：id → 字节数 */
export const savedBooks = info.saved ?? {}

function insets({ t, b, kb }) {
  if (t == null) return
  root.style.setProperty('--safe-t', `${t}px`)
  root.style.setProperty('--safe-b', `${b}px`)
  root.style.setProperty('--kb', `${kb}px`)
}
if (native) { root.classList.add('app'); insets(info.insets ?? {}) }

window.onCCApp = e => {
  if (e.type === 'insets') insets(e)
  if (e.type === 'save') {
    if (e.state === 'done') savedBooks[e.id] = e.size
    if (e.state === 'removed') delete savedBooks[e.id]
  }
  for (const f of listeners) f(e)
}
export const onApp = f => { listeners.add(f); return () => listeners.delete(f) }

/** 外壳是第几版；canUpdate：外壳会自己下载安装新版（第 5 版起） */
export const appVersion = info.version ?? 0
export const canUpdate = !!native?.update
export const updateApp = () => native.update()

let hidden = false
const bars = () => native?.bars(hidden, root.dataset.mode === 'dark')
/** 藏掉 / 显示状态栏和导航栏 */
export const hideBars = on => { hidden = on; bars() }
addEventListener('moread-theme', () => setTimeout(bars))

/** 把书存到手机，存好了才返回。onProgress(已下载, 总共) */
export const saveBook = (id, onProgress) => new Promise((resolve, reject) => {
  const off = onApp(e => {
    if (e.type !== 'save' || e.id !== id) return
    if (e.state === 'progress') return onProgress?.(e.n, e.size)
    off()
    e.state === 'done' ? resolve() : reject(new Error(e.state === 'removed' ? 'removed' : e.error || 'error'))
  })
  native.save(id)
})
export const unsaveBook = id => native.unsave(id)

// 没联网也要能打开：把这本书的资料和要用到的程序文件也过一遍（外壳会顺手存下来）
const COMMON = ['/m/device-style.js', '/m/', '/m/home.js', '/m/reader.html', '/m/chat-history.js', '/m/annotation-list.js', '/m/jump-history.js', '/m/bookmarks.js', '/m/reader.js', '/m/lib.js', '/m/host.js', '/m/app.js', '/m/outbox.js', '/m/mention.js', '/m/guests.js', '/m/m.css', '/theme.js', '/i18n.js', '/model-label.js', '/style.css', '/icons.js', '/anchor.js', '/events.js', '/new-marks.js', '/tag-color.js', '/favicon.svg', '/vendor/marked/marked.esm.js', '/api/books', '/api/status', '/api/m/prefs']
const FOLIATE = ['view', 'epub', 'epubcfi', 'progress', 'overlayer', 'text-walker', 'paginator', 'fixed-layout', 'vendor/zip'].map(n => `/vendor/foliate/${n}.js`)
const PDF = ['/pdf-view.js', '/vendor/pdfjs/build/pdf.mjs', '/vendor/pdfjs/build/pdf.worker.mjs', '/vendor/pdfjs/web/pdf_viewer.mjs', '/vendor/pdfjs/web/pdf_viewer.css']
export async function keepForOffline(book) {
  const b = `/api/books/${book.id}`
  const urls = [...COMMON, ...(book.format === 'pdf' ? PDF : ['/epub-view.js', '/m/comic.js', '/m/comic-source.js', '/m/comic-layer.js', ...FOLIATE]), b, ...['annotations', 'messages', 'knowledge', 'lang'].map(k => `${b}/${k}`)]
  if (book.ocr && book.ocr.stage !== 'none') urls.push(`${b}/ocr`)
  let bad = 0
  await Promise.all([0, 1, 2, 3].map(async () => { for (let u; (u = urls.shift());) { const r = await fetch(u).catch(() => null); if (!r?.ok || r.headers.get('x-cc-offline')) bad++; else await r.arrayBuffer().catch(() => { bad++ }) } }))
  if (bad) throw new Error(T('有些资料没存下来，连上电脑后再试'))
}
