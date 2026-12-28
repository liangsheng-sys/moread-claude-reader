// 桌面和手机共用。只在点名时联网，不经过手机离线补发队列。
const drafts = new Map()
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c])
const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`
const label = c => c.name + (c.id === c.backend ? '' : ' · ' + (c.backend === 'pi' ? 'Pi' : 'Codex'))
const custom = c => c && c.id !== c.backend
const request = async (url, body, signal) => {
  const r = await fetch(url, { signal, cache: 'no-store', ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  if (r.headers.get('x-cc-offline')) throw Error(T('请先连接电脑'))
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) throw Error(data?.error || T('请重新打开这条批注'))
  return data
}

export function guestButton(id) {
  return `<button class="guest-open" data-guests="${esc(id)}" type="button">＋ ${T('邀请伴读')}</button>`
}

export async function openGuests(base, id, mobile = false) {
  const url = base + '/annotations/' + encodeURIComponent(id) + '/guests'
  const box = document.createElement('dialog')
  box.className = 'guest-dialog'
  box.setAttribute('data-no-i18n', '')
  box.setAttribute('aria-label', T('邀请伴读'))
  box.innerHTML = `<header><strong>${T('邀请伴读')}</strong><button data-close aria-label="${T('关闭')}">×</button></header>
    <section></section><p role="alert"></p>`
  const $ = s => box.querySelector(s)
  const body = $('section')
  let state, selected, count = 0, pending = false, timer, poll
  const showError = err => { $('[role=alert]').textContent = err instanceof TypeError ? T('请先连接电脑') : err?.message || '' }
  const byId = key => state.cards.find(c => c.id === key)
  function selectCard(key) {
    if (selected !== key) count = 0
    selected = key
  }
  const running = () => state.job?.status === 'running'
  function display() {
    const { seats, cards, job } = state
    const choices = cards.filter(c => !seats.includes(c.id))
    if (running()) selectCard(job.cardId)
    if (!seats.includes(selected) || !byId(selected)) selectCard(seats.find(k => byId(k)))
    const card = byId(selected)
    const preview = { card, quote: state.quote, recent: count ? state.recent.slice(-count) : [] }
    const seatRows = seats.map(k => {
      const c = byId(k)
      return `<div class="guest-row"><button data-pick="${esc(k)}" aria-pressed="${selected === k}" ${!c || running() ? 'disabled' : ''}>${c ? esc(label(c)) : T('名片已移除或后端已隐藏')}</button>
        <button data-leave="${esc(k)}">${running() && job.cardId === k ? T('停止并离开') : T('离开')}</button></div>`
    }).join('')
    const join = seats.length < 2 && choices.length ? `<div class="guest-row"><select data-list aria-label="${T('选择名片')}">${choices.map(c => option(c.id, label(c), false)).join('')}</select>
      <button data-join>${T('加入讨论')}</button></div>` : ''
    body.innerHTML = `<small>${T('仅这条批注 · 最多两位，每次点名一位')}</small>
      ${seatRows}${join}
      ${!cards.length ? `<p>${T('请在电脑设置中显示 Codex 或 Pi')}</p>` : ''}
      ${!mobile && cards.length && !running() ? `<div class="guest-tools"><button data-new>＋ ${T('新建名片')}</button>
        ${custom(card) ? `<button data-edit>${T('编辑名片')}</button><button data-copy>${T('复制名片')}</button>` : ''}</div>` : ''}
      ${running() ? `<div class="guest-row"><span role="status">${T('正在等回复…')}</span><button data-stop>${T('停止')}</button></div>`
        : card ? `<hr><label>${T('发送预览')} · ${esc(card.name)} · ${esc(card.model || T('默认模型'))}
          <select data-count>
            ${option(0,T('只带选段和本次问题'),!count)}
            ${state.recent.length ? option(1,T('再带上一条文字回复'),count === 1) + option(4,T('再带最近四条文字回复'),count === 4) : ''}
          </select></label>
          <div class="guest-preview">${card.role ? `<div><small>${T('口吻与视角')}</small>${esc(card.role)}</div>` : ''}<div><small>${T('选中原文')}</small>${esc(state.quote)}</div>${preview.recent.map(r => `<div><small>${esc(r.name)}</small>${esc(r.text)}</div>`).join('')}</div>
          <textarea data-question aria-label="${T('这次想问什么？')}" rows="3" maxlength="4000" placeholder="${T('这次想问什么？')}">${esc(drafts.get(url)?.text)}</textarea>
          <small>${T('新会话，只调用一次。回答会保存在这条批注下。')}</small>
          <button class="guest-submit" data-ask>${esc(T('只问 {name}', { name: card.name }))}</button>` : ''}`
    if ($('[data-count]')) $('[data-count]').onchange = e => { count = Number(e.target.value); display() }
    if ($('[data-question]')) {
      const input = $('[data-question]')
      input.oninput = () => drafts.set(url, { text: input.value })
      $('[data-ask]').onclick = () => {
        if (pending) return
        if (!input.value.trim()) return input.focus()
        const jobId = crypto.getRandomValues(new Uint32Array(4)).join('-')
        drafts.set(url, { text: input.value, jobId })
        run({ action: 'ask', question: input.value, cardId: selected, jobId, count, preview })
      }
    }
    if (running()) {
      clearTimeout(timer)
      timer = setTimeout(() => run(), 1100)
    }
  }

  async function run(data) {
    if (pending || !box.open) return
    clearTimeout(timer)
    poll?.abort()
    const controller = data ? null : new AbortController()
    poll = controller
    pending = !!data
    showError()
    try {
      const previous = state?.job
      const result = await request(!data && previous?.status === 'running' ? url + '?wait=' + previous.id : url, data, controller?.signal)
      if (!box.open || controller?.signal.aborted) return
      if (result.waiting) {
        timer = setTimeout(() => run(), 1100)
        return
      }
      state = result
      if (data?.action === 'join') selectCard(data.cardId)
      const job = state.job
      if (job?.id && drafts.get(url)?.jobId === job.id) {
        if (job.status === 'done') {
          drafts.delete(url)
          if (previous?.status === 'running' || data?.action === 'ask') return box.close()
        } else if (job.status === 'failed') {
          showError(Error(T('没有收到回复，请检查登录和模型后重试')))
        }
      }
      display()
    } catch (e) {
      if (controller?.signal.aborted) return
      showError(e)
      if (box.open && state && running()) timer = setTimeout(() => run(), 3000)
    } finally { if (data) pending = false }
  }

  body.onclick = e => {
    if (pending) return
    const d = e.target.closest('button')?.dataset
    if (!d) return
    if (d.pick) { showError(); selectCard(d.pick); display() }
    if (d.leave) run({ action: 'leave', cardId: d.leave })
    if ('join' in d) run({ action: 'join', cardId: $('[data-list]').value })
    if ('stop' in d) run({ action: 'stop', jobId: state.job.id })
    if ('new' in d || 'edit' in d || 'copy' in d) edit('new' in d ? null : byId(selected), 'copy' in d)
  }

  function edit(card, copy) {
    showError()
    const defaults = state.cards.filter(c => !custom(c))
    const id = copy ? undefined : card?.id
    body.innerHTML = `<form>
      <label>${T('名片名称')}<input required maxlength="24" name="name" value="${esc(copy ? '' : card?.name)}"></label>
      <div class="guest-row"><select name="backend" aria-label="${T('伴读后端')}">${defaults.map(c => option(c.backend,c.name,c.backend === card?.backend)).join('')}</select>
      <input name="model" aria-label="${T('默认模型')}" maxlength="150" placeholder="${T('默认模型')}" value="${esc(card?.model)}"></div>
      <label>${T('口吻与视角')}<select data-source hidden></select><textarea rows="5" name="role" maxlength="800">${esc(card?.role)}</textarea></label>
      <small>${T('口吻会随问题发送，并在回复中保留快照。')}</small>
      <div class="guest-tools"><button type="button" data-back>${T('取消')}</button>${id ? `<button type="button" data-remove>${T('删除名片')}</button>` : ''}
      <button class="guest-submit">${T('保存')}</button></div></form>`
    const form = $('form')
    form.elements.namedItem('name').focus()
    const source = $('[data-source]')
    Promise.all([request('/api/styles'), request('/api/personas')]).then(([styles, people]) => {
      source.innerHTML = option('', T('从阅读风格或角色卡填入'), true)
        + styles.styles.map(s => option(s.id,s.label,false)).join('')
        + people.personas.map((p,i) => option('person:' + i,p.name,false)).join('')
      source.hidden = false
      source.onchange = async () => {
        const key = source.value
        const before = form.elements.role.value
        if (!key) return
        try {
          const p = people.personas[key.split(':')[1]]
          const text = p ? [p.nickname || p.name, p.description, p.personality].filter(Boolean).join('\n') : (await request('/api/styles/' + encodeURIComponent(key))).body
          if (key === source.value && form.elements.role.value === before) form.elements.role.value = text.slice(0, 800)
        } catch (e) { showError(e) }
      }
    }).catch(showError)
    $('[data-back]').onclick = () => { showError(); display() }
    async function save(remove) {
      if (pending) return
      pending = true
      try {
        const saved = await request('/api/guest-cards', { ...Object.fromEntries(new FormData(form)), id, remove })
        if (remove) await request(url, { action: 'leave', cardId: id })
        state = await request(url)
        const full = !id && state.seats.length >= 2
        if (!id && !full) {
          state = await request(url, { action: 'join', cardId: saved.id })
          selectCard(saved.id)
        }
        showError(full ? Error(T('名片已保存。请先让一位离开，再邀请新成员。')) : null)
        display()
      } catch (e) { showError(e) } finally { pending = false }
    }
    form.onsubmit = e => { e.preventDefault(); save(false) }
    if (id) $('[data-remove]').onclick = () => { if (confirm(T('删除这张名片？已写的回复会保留。'))) save(true) }
  }

  box.onkeydown = e => e.stopPropagation()
  box.onmousedown = e => e.stopPropagation()
  box.onclose = () => { poll?.abort(); clearTimeout(timer); box.remove() }
  $('[data-close]').onclick = () => box.close()
  document.body.append(box)
  box.showModal()
  await run()
}
