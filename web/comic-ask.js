// 只有确认后才把选中的整页或局部加入本机草稿。沿用普通附图的压缩、预览和发送流程。
export function choosePanel(pages, section, toast, attach) {
  if (!pages.length || !pages.every(im => im.naturalWidth)) return toast(T('图片还在载入，请稍后再试'))
  const dialog = document.createElement('dialog')
  dialog.id = 'panelPick'
  dialog.style.cssText = 'border:1px solid var(--line);border-radius:14px;color:var(--ink);background:var(--surface);text-align:center;max-width:94vw'
  dialog.innerHTML = `<div style="display:flex;gap:8px;align-items:center;justify-content:center">
    ${pages.map(im => `<button class="btn" data-page="${im.dataset.page}">${T('第{n}页', {n: Number(im.dataset.page) + 1})}</button>`).join('')}
    <span>${T('拖动框选一格，或直接附上整页')}</span></div>
    <div style="position:relative;width:fit-content;margin:12px auto;line-height:0">
      <img draggable="false" style="max-width:80vw;max-height:67vh;cursor:crosshair;touch-action:none">
      <div hidden style="position:absolute;pointer-events:none;border:2px solid white;outline:2px solid var(--accent);background:#4080ff22"></div>
    </div><button class="btn" data-close>${T('取消')}</button> <button class="btn" data-reset>${T('重选')}</button>
    <button class="btn primary" data-use></button>`
  const img = dialog.querySelector('img'), mark = img.nextElementSibling, use = dialog.querySelector('[data-use]')
  let start, crop, page
  const reset = () => { start = crop = null; mark.hidden = true; use.textContent = T('附上整页') }
  function choose(n) {
    reset()
    page = n
    img.src = pages.find(p => Number(p.dataset.page) === n).src
    for (const b of dialog.querySelectorAll('button[data-page]')) b.classList.toggle('primary', Number(b.dataset.page) === n)
  }
  const point = e => {
    const r = img.getBoundingClientRect()
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]
  }
  img.onpointerdown = e => { reset(); img.setPointerCapture(e.pointerId); start = point(e) }
  img.onpointermove = e => {
    if (!start) return
    const [x,y] = point(e), l = Math.min(x,start[0]), t = Math.min(y,start[1]), w = Math.abs(x-start[0]), h = Math.abs(y-start[1])
    if (w * img.width < 4 || h * img.height < 4) {
      crop = null; mark.hidden = true; use.textContent = T('附上整页')
      return
    }
    crop = [l,t,w,h]
    mark.hidden = false
    Object.assign(mark.style, { left:l*100+'%', top:t*100+'%', width:w*100+'%', height:h*100+'%' })
    use.textContent = T('附上框选区域')
  }
  img.onpointerup = img.onpointercancel = () => { start = null }
  dialog.onclose = () => dialog.remove()
  dialog.onclick = e => {
    if (e.target.dataset.page != null) choose(+e.target.dataset.page)
    if (e.target.hasAttribute('data-close')) dialog.close()
    if (e.target.hasAttribute('data-reset')) reset()
  }
  use.onclick = () => {
    if (!img.naturalWidth || use.disabled) return
    const [x,y,w,h] = (crop || [0,0,1,1]).map((v,i) => v * (i % 2 ? img.naturalHeight : img.naturalWidth))
    const canvas = document.createElement('canvas'), scale = Math.min(1, 1568 / Math.max(w,h))
    canvas.width = Math.max(1,Math.round(w*scale)); canvas.height = Math.max(1,Math.round(h*scale))
    canvas.getContext('2d').drawImage(img,x,y,w,h,0,0,canvas.width,canvas.height)
    use.disabled = true
    const n = page
    const pin = crop ? {x:crop[0]+crop[2]/2, y:crop[1]+crop[3]/2} : null
    canvas.toBlob(blob => {
      if (!dialog.open) return
      dialog.close()
      if (blob) attach(blob, n, pin)
      else toast(T('图片处理失败'))
    }, 'image/png')
  }
  document.body.append(dialog)
  choose(section)
  dialog.showModal()
}
