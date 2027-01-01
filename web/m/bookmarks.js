// 两端共用。EPUB 按屏首 CFI，PDF 按视口中线，漫画按页内滚动位置。
function compareCfi(a, b, viewer) {
  if (a === b || (!a && !b)) return 0
  if (!a || !b) return a ? 1 : -1
  try { return viewer.compareStarts(a, b) } catch { return String(a).localeCompare(String(b)) }
}

export function bookmarkAt(list, pos, viewer) {
  if (!pos) return
  let closest, distance = .01 // 允许恢复滚动位置时的像素取整误差
  for (const b of list) {
    if (b.section !== pos.section) continue
    if (pos.cfi || b.cfi) {
      if (compareCfi(b.cfi, pos.cfi, viewer) === 0) return b
      continue
    }
    // 老版页书签没有 offset。保留在列表中，不能在这一页任意位置误删。
    if (pos.offset != null && b.offset == null) continue
    const d = Math.abs((b.offset ?? 0) - (pos.offset ?? 0))
    if (d < distance) { closest = b; distance = d }
  }
  return closest
}

export function bookmarks({ list, viewer, position, where, esc, icon, fmtTime, jump, write, changed, toast, empty, resolveId = id => id }) {
  const indexOf = id => {
    const real = resolveId(id)
    return list().findIndex(b => b.id === id || b.id === real)
  }
  const current = () => bookmarkAt(list(), viewer()?.getPosition(), viewer())
  const label = b => [b.label || where(b.section), b.offset != null && T('页内 {pct}%', { pct: Math.round(b.offset * 100) })].filter(Boolean).join(' · ')
  let busy = false
  async function save(method, id, body) {
    if (busy) return false
    busy = true
    try {
      const item = await write(method, id, body)
      // 推送可能先于写请求的回信，始终按编号更新最新的列表。
      const all = list()
      if (method === 'POST') {
        if (!all.some(b => b.id === item.id)) all.push(item)
        toast(T('已加书签'), T('编辑'), () => {
          const saved = list()[indexOf(item.id)]
          if (saved) edit(saved)
          else toast(T('书签不存在'))
        })
      } else {
        const i = indexOf(id)
        if (method === 'DELETE') {
          if (i >= 0) all.splice(i, 1)
          toast(T('已移除书签'))
        } else {
          if (i >= 0) all[i].name = body.name
          toast(T('已保存'))
        }
      }
      changed()
      return true
    } catch { toast(T('保存失败')); return false }
    finally { busy = false }
  }

  function toggle() {
    const v = viewer(), pos = v?.getPosition()
    if (!pos || busy) return
    const b = bookmarkAt(list(), pos, v)
    if (b) return b.name ? edit(b, true) : save('DELETE', b.id)
    const { section, cfi, offset } = pos
    const excerpt = [...(v.bookmarkExcerpt?.() ?? '')].slice(0, 120).join('')
    return save('POST', null, { section, cfi, offset, excerpt, label: position(section) })
  }

  function edit(b, removing = false) {
    const dialog = document.createElement('dialog')
    dialog.className = 'reader-dialog bm-edit'
    dialog.setAttribute('aria-labelledby', 'bm-title')
    dialog.innerHTML = `<form>
      <strong id="bm-title">${removing ? T('删除这枚书签？') : T('书签名称')}</strong>
      <div data-no-i18n>${esc(label(b))}</div>
      ${removing ? `<b data-no-i18n>${esc(b.name || b.excerpt)}</b>`
        : `<input type="text" maxlength="120" aria-labelledby="bm-title" placeholder="${esc(T('留空使用原位置'))}" autofocus>`}
      <div class="bm-actions"><button type="button" class="btn">${T('取消')}</button>
      <button class="btn primary" type="submit">${removing ? T('确定删除') : T('保存')}</button></div>
      <span role="alert"></span>
    </form>`
    const input = dialog.querySelector('input')
    if (input) input.value = b.name ?? ''
    const cancel = dialog.querySelector('button')
    cancel.onclick = () => dialog.close()
    dialog.oncancel = e => { if (cancel.disabled) e.preventDefault() }
    dialog.onclose = () => dialog.remove()
    dialog.querySelector('form').onsubmit = async e => {
      e.preventDefault()
      const button = dialog.querySelector('[type=submit]')
      if (button.disabled) return
      cancel.disabled = button.disabled = true
      if (input) input.readOnly = true
      const ok = removing ? await save('DELETE', b.id) : await save('PATCH', b.id, { name: input.value.trim() })
      if (ok) dialog.close()
      else {
        cancel.disabled = button.disabled = false
        if (input) input.readOnly = false
        dialog.querySelector('[role=alert]').textContent = T('保存失败')
      }
    }
    document.body.append(dialog)
    dialog.showModal()
    input?.select()
  }

  const root = document.createElement('div')
  root.className = 'bm-list'
  root.innerHTML = `<div class="bm-tools">
    <input type="search" aria-label="${T('查找书签')}" placeholder="${T('查找书签')}">
    <select aria-label="${T('排序')}"><option value="pos">${T('按位置')}</option><option value="new">${T('最近添加')}</option></select>
    </div><div class="bm-rows" data-no-i18n></div>`
  const input = root.querySelector('input'), sort = root.querySelector('select'), rows = root.lastElementChild
  const byPosition = (a, b) => a.section - b.section || compareCfi(a.cfi, b.cfi, viewer()) || (a.offset ?? 0) - (b.offset ?? 0)
  const byDate = (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  function refresh() {
    if (!root.isConnected) return
    const q = input.value.trim().toLowerCase()
    const shown = list().filter(b => !q || [b.name, label(b), b.excerpt].some(s => String(s ?? '').toLowerCase().includes(q)))
    shown.sort(sort.value === 'new' ? byDate : byPosition)
    root.firstElementChild.hidden = !list().length && !input.value
    rows.innerHTML = shown.map(b => `<div class="bm-row">
      <button data-bookmark="${esc(b.id)}">
        ${b.name ? `<b>${esc(b.name)}</b>` : ''}
        <span>${esc(label(b))}</span>
        ${b.excerpt ? `<span class="bm-excerpt">${esc(b.excerpt)}</span>` : ''}
        <small>${esc(fmtTime(b.createdAt ?? b.at))}</small>
      </button>
      <button data-editbm="${esc(b.id)}" title="${T('编辑')}" aria-label="${T('编辑')}">${icon('pencil', { size: 16 })}</button>
      <button data-delbm="${esc(b.id)}" title="${T('删除')}" aria-label="${T('删除')}">${icon('trash-2', { size: 16 })}</button>
    </div>`).join('') || `<div class="bm-empty">${list().length ? T('没有找到') : empty}</div>`
  }
  input.oninput = sort.onchange = refresh
  rows.onclick = e => {
    const d = e.target.closest('button')?.dataset
    if (!d) return
    e.stopPropagation()
    const b = list().find(x => x.id === (d.bookmark || d.editbm || d.delbm))
    if (!b) return
    if (d.bookmark) jump(() => viewer().restore(b))
    else edit(b, !!d.delbm)
  }
  return { toggle, current, refresh, mount(el) { el.replaceChildren(root); refresh() } }
}
