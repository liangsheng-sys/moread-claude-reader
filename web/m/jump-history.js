// 只记录主动跳转。当前位置由阅读器提供，普通翻页只改变当前位置。
const limit = 50
const same = (a, b) => a?.section === b?.section && (a.cfi || b.cfi
  ? a.cfi === b.cfi
  : Math.abs((a.offset ?? 0) - (b.offset ?? 0)) < .01)

export function jumpHistory({ id, book, viewer, chapter, onJump, onReturn }) {
  const key = 'moread.jumps.' + JSON.stringify([id, book.reading?.n ?? 1, book.reading?.startedAt ?? null])
  let past = [], future = [], restoring = false, serial = 0
  const valid = row => typeof row?.title === 'string' && Number.isInteger(row.pos?.section) &&
    (!book.sectionCount || row.pos.section < book.sectionCount + Number(book.format === 'pdf')) &&
    row.pos.section >= (book.format === 'pdf' ? 1 : 0) && (row.pos.cfi == null || typeof row.pos.cfi === 'string')
  try {
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (Array.isArray(saved?.past) && Array.isArray(saved.future)) {
      past = saved.past.filter(valid).slice(-limit)
      future = past.length === limit ? [] : saved.future.filter(valid).slice(-(limit - past.length))
    }
  } catch {}
  function save() {
    try {
      if (past.length || future.length) sessionStorage.setItem(key, JSON.stringify({ past, future }))
      else sessionStorage.removeItem(key)
    } catch {} // 禁用存储时仍可在本页使用
  }
  function current() {
    const pos = viewer()?.getPosition()
    return pos && { pos, title: chapter(pos) || '' }
  }
  // 两边都把最近的位置放在末尾。跨多步时，中途经过的位置仍可逐步返回。
  const entries = () => [...past, current(), ...future.slice().reverse()]
  const can = step => step < 0 ? past.length >= -step : step > 0 && future.length >= step
  async function move(step) {
    if (restoring || !can(step)) return
    const from = current()
    if (!from) return
    const [src, dst] = step < 0 ? [past, future] : [future, past]
    const target = src.at(-Math.abs(step))
    restoring = true
    const ticket = ++serial
    try {
      await viewer().restore(target.pos)
      if (ticket !== serial) return
      dst.push(from)
      for (let n = Math.abs(step); n > 1; n--) dst.push(src.pop())
      src.pop()
      save()
      onReturn()
    } finally { restoring = false }
  }
  async function jump(fn) {
    const from = current()
    const ticket = ++serial
    const result = await fn()
    const to = viewer()?.getPosition()
    // 慢查找结束时，不覆盖后来跳转建立的记录。
    if (ticket === serial && from && to && !same(from.pos, to)) {
      if (!past.length || !same(past.at(-1).pos, from.pos)) past.push(from)
      if (past.length > limit) past.shift()
      future = []
      save()
      onJump(from)
    }
    return result
  }
  function clear() {
    ++serial
    past = []
    future = []
    save()
    onReturn()
  }
  return { jump, move, can, clear, entries, get index() { return past.length } }
}

export function locationLabel(pos, format) {
  if (format === 'pdf') return T('第{n}页', { n: pos.section })
  if (format === 'cbz' || format === 'cbr') return T('第{n}页', { n: pos.section + 1 })
  return Math.round((pos.fraction ?? 0) * 1000) / 10 + '%'
}

export function bindJumpMenu(button, history, format, icon) {
  button.onclick = () => {
    const dialog = document.createElement('dialog')
    dialog.className = 'reader-dialog jump-history'
    dialog.setAttribute('aria-labelledby', 'jumpTitle')
    dialog.dataset.noI18n = ''
    const rows = history.entries()
    const index = history.index
    dialog.innerHTML = `<div class="jump-head"><strong id="jumpTitle">${T('跳转记录')}</strong>
      <button data-close aria-label="${T('关闭')}" autofocus>${icon('x', { size: 18 })}</button></div>
      <div class="jump-list"></div>
      <div class="jump-foot"><span>${T('只保留在此标签页中')}</span><button data-clear>${T('清空跳转记录')}</button></div>`
    const list = dialog.querySelector('.jump-list')
    rows.forEach((row, i) => {
      if (!row) return
      const step = i - index
      const line = document.createElement(step ? 'button' : 'div')
      line.className = 'jump-row'
      line.dataset.step = step
      const label = document.createElement('span')
      // 同一页上多处落点，用页内百分比区分。
      const withinPage = Number.isFinite(row.pos.offset) && rows.some(other =>
        other !== row && other?.pos.section === row.pos.section && !same(other.pos, row.pos))
      label.textContent = [row.title, withinPage && T('页内 {pct}%', { pct: Math.round(row.pos.offset * 100) })].filter(Boolean).join(' · ')
      label.title = label.textContent
      const detail = document.createElement('b')
      detail.textContent = locationLabel(row.pos, format)
      const action = document.createElement('small')
      if (step) {
        action.innerHTML = step < 0 ? icon('arrow-left') + T('回退') : T('前进') + icon('arrow-right')
        line.onclick = () => { dialog.close(); history.move(step) }
      } else {
        line.setAttribute('aria-current', 'location')
        action.textContent = T('当前')
      }
      line.append(action, label, detail)
      list.append(line)
    })
    if (rows.length === 1) {
      const empty = document.createElement('p')
      empty.textContent = T('从目录、批注或查找结果跳到别处后，可以在这里回到原处。')
      list.append(empty)
    }
    const clear = dialog.querySelector('[data-clear]')
    clear.hidden = rows.length === 1
    clear.onclick = () => { history.clear(); dialog.close() }
    dialog.querySelector('[data-close]').onclick = () => dialog.close()
    dialog.onclose = () => dialog.remove()
    dialog.onclick = e => {
      if (e.target !== dialog) return
      const r = dialog.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
    }
    document.body.append(dialog)
    dialog.showModal()
    list.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' })
  }
}
