import { icon } from '/icons.js'
// 输入框里粘贴 / 拖入图片：缩放压缩 → 上传到这本书的附件目录 → 输入框上方显示缩略图。
const MAX_SIDE = 1568, MAX_BYTES = 2 * 1024 * 1024, MAX_IMAGES = 4

export const attUrl = (base, id) => `${base}/attachments/${id}`

// 长边超过 1568 就缩；PNG 保持 PNG（太大改 WebP / JPEG），其余保持原格式；压到约 2MB 内
async function prepare(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const okType = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
  if (scale === 1 && okType && file.size <= MAX_BYTES) { bmp.close(); return file }
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  const ctx = cv.getContext('2d')
  const blob = (type, q) => new Promise(r => cv.toBlob(r, type, q))
  const first = okType ? file.type : 'image/png'
  if (first === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h) }
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  let out = await blob(first, 0.92)
  for (const [type, q] of [['image/webp', 0.9], ['image/webp', 0.8], ['image/jpeg', 0.8], ['image/jpeg', 0.6]]) {
    if (out && out.size <= MAX_BYTES) break
    if (type === 'image/jpeg') { ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h) }
    out = await blob(type, q)
  }
  if (!out) throw new Error(T('图片处理失败'))
  return out
}

/**
 * 给一个输入框接上贴图。strip 是放缩略图的容器。
 * 返回 { ready(): 已传好的 images 元数据, pending(): 还在传的张数, clear() }；onChange 在增减时调用。
 */
export function attach({ textarea, strip, base, toast, onChange = () => {} }) {
  const hooked = new WeakSet()
  const items = [] // { meta?, url, error? , promise }
  const draw = () => {
    strip.hidden = !items.length
    strip.innerHTML = items.map((it, i) => `<span class="th${it.meta ? '' : ' busy'}"><img src="${it.url}" alt="">${it.meta ? '' : '<i>…</i>'}<button type="button" data-rmimg="${i}" title="${T('去掉')}">${icon('x', { size: 12 })}</button></span>`).join('')
    onChange(items.find(it=>it.source)?.source)
  }
  const onStripClick = e => {
    const b = e.target.closest('[data-rmimg]')
    if (!b) return
    const [it] = items.splice(+b.dataset.rmimg, 1)
    URL.revokeObjectURL(it.url)
    draw()
  }
  async function add(files, source) {
    for (const file of files) {
      if (items.length >= MAX_IMAGES) { toast?.(T('一条消息最多 {n} 张图', { n: MAX_IMAGES })); break }
      const it = { url: URL.createObjectURL(file), source }
      items.push(it)
      draw()
      it.promise = (async () => {
        try {
          const blob = await prepare(file)
          const res = await fetch(`${base}/attachments`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob })
          if (!res.ok) throw new Error(res.status)
          it.meta = await res.json()
        } catch {
          toast?.(T('这张图没传上去'))
          const i = items.indexOf(it)
          if (i >= 0) items.splice(i, 1)
          URL.revokeObjectURL(it.url)
        }
        draw()
      })()
    }
  }
  const imgs = list => [...(list ?? [])].filter(f => f.type.startsWith('image/'))
  // 输入框会被重画（侧栏刷新、弹窗重开）：bind 把已选的图接到新的输入框和缩略图容器上
  function bind(ta, st) {
    strip = st
    if (!hooked.has(ta)) {
      hooked.add(ta)
      ta.addEventListener('paste', e => {
        const files = imgs(e.clipboardData?.files)
        if (files.length) { e.preventDefault(); add(files) }
      })
      ta.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) e.preventDefault() })
      ta.addEventListener('drop', e => {
        const files = imgs(e.dataTransfer?.files)
        if (files.length) { e.preventDefault(); add(files) }
      })
    }
    if (!hooked.has(st)) { hooked.add(st); st.addEventListener('click', onStripClick) }
    draw()
  }
  bind(textarea, strip)
  return {
    bind, add,
    removeSent(images) {
      for (let i=items.length-1;i>=0;i--) if (images.includes(items[i].meta)) {
        URL.revokeObjectURL(items[i].url)
        items.splice(i,1)
      }
      draw()
    },
    source: () => items.find(it=>it.source)?.source,
    ready: () => items.filter(i => i.meta).map(i => i.meta),
    count: () => items.length,
    pending: () => items.filter(i => !i.meta).length,
    wait: () => Promise.all(items.map(i => i.promise)),
    clear() { for (const it of items) URL.revokeObjectURL(it.url); items.length = 0; draw() },
  }
}

// ---------- 对话气泡里的缩略图 + 点击放大 ----------
// 有宽高就先占好位置，图片载入时不顶动对话列表
const thumbSize = im => { if (!(im.width > 0 && im.height > 0)) return ''; const s = Math.min(1, 120 / Math.max(im.width, im.height)); return ` width="${Math.round(im.width * s)}" height="${Math.round(im.height * s)}"` }
export const thumbsHtml = (images, base) => images?.length
  ? `<div class="att-row">${images.map(im => `<img class="att" src="${attUrl(base, im.id)}" data-bigimg="${attUrl(base, im.id)}"${thumbSize(im)} alt="${T('附图')}">`).join('')}</div>`
  : ''

let box
export function showBig(src) {
  if (!box) {
    box = document.createElement('div')
    box.id = 'imgBox'
    box.hidden = true
    box.innerHTML = '<img alt=""><button type="button" title="' + T('关闭（Esc）') + '">' + icon('x', { size: 16 }) + '</button>'
    box.addEventListener('click', () => { box.hidden = true })
    document.body.append(box)
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !box.hidden) { e.preventDefault(); e.stopImmediatePropagation(); box.hidden = true }
    }, true)
  }
  box.querySelector('img').src = src
  box.hidden = false
}
document.addEventListener('click', e => {
  const t = e.target.closest?.('[data-bigimg]')
  if (t) { e.preventDefault(); showBig(t.dataset.bigimg) }
})

document.head.insertAdjacentHTML('beforeend', `<style>
  .attach-strip { display: flex; flex-wrap: wrap; gap: 6px; }
  .attach-strip[hidden] { display: none; }
  .attach-strip .th { position: relative; width: 52px; height: 52px; border-radius: 6px; overflow: hidden; border: 1px solid var(--line); background: var(--paper); }
  .attach-strip .th img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .attach-strip .th.busy img { opacity: .45; }
  .attach-strip .th i { position: absolute; inset: 0; display: grid; place-items: center; font-style: normal; color: var(--ink-2); }
  .attach-strip .th button { position: absolute; top: 1px; right: 1px; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%; background: rgba(0,0,0,.6); color: #fff; font-size: 13px; line-height: 18px; cursor: pointer; }
  .att-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0; }
  .att-row .att { max-width: 120px; max-height: 120px; border-radius: 6px; border: 1px solid var(--line); cursor: zoom-in; object-fit: cover; }
  #imgBox { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,.82); display: grid; place-items: center; cursor: zoom-out; }
  #imgBox[hidden] { display: none; }
  #imgBox img { max-width: 94vw; max-height: 94vh; object-fit: contain; border-radius: 4px; }
  #imgBox button { position: absolute; top: 14px; right: 18px; border: 0; background: none; color: #fff; font-size: 30px; cursor: pointer; }
</style>`)
