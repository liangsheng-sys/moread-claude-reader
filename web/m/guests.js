// 桌面和手机共用。只在点名时联网，不经过手机离线补发队列。
import { groupNames } from './mention.js'
const drafts = new Map()
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c])
const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`
const label = c => [c.name, c.id !== c.backend && ({ claude: 'Claude', agy: 'Gemini', codex: 'Codex', pi: 'Pi' })[c.backend], c.profile].filter(Boolean).join(' · ')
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

export function groupAudience(status) {
  return (status.group?.members || []).map(({ id, name, paused }) => ({ id, name, paused }))
}

export function groupButton(button, status, mobile, base) {
  groupNames(status.group)
  if (!button) return
  const added = status.group?.members ?? []
  button.textContent = added.length ? added.map(m => m.name + (m.paused ? ' ‖' : m.error ? ' !' : m.busy ? ' …' : '')).join(' · ') + ' ＋'
    : '＋ ' + T('加入伴读')
  button.title = T('加入伴读')
  button.onclick = () => openGuests(base, null, mobile)
}

export async function openGuests(base, id, mobile = false, group = !id) {
  const url = group ? '/api/group?book=' + base.split('/').at(-1) : base + '/annotations/' + encodeURIComponent(id) + '/guests'
  const box = document.createElement('dialog')
  box.className = 'guest-dialog'
  box.setAttribute('data-no-i18n', '')
  box.setAttribute('aria-label', T('邀请伴读'))
  box.innerHTML = `<header><strong>${T('邀请伴读')}</strong><button data-close aria-label="${T('关闭')}">×</button></header>
    <section></section><p role="alert"></p>`
  const $ = s => box.querySelector(s)
  const body = $('section')
  if (id) {
    body.insertAdjacentHTML('beforebegin', `<div class="guest-row"><button data-mode="once" aria-pressed="${!group}">${T('临时问一句')}</button><button data-mode="group" aria-pressed="${group}">${T('加入伴读')}</button></div>`)
    for (const b of box.querySelectorAll('[data-mode]')) b.onclick = () => {
      if ((b.dataset.mode === 'group') === group || pending) return
      box.close()
      openGuests(base, id, mobile, !group)
    }
  }
  let state, selected, count = 0, pending = false, timer, poll
  const showError = err => { $('[role=alert]').textContent = err instanceof TypeError ? T('请先连接电脑') : err?.message || '' }
  const byId = key => state.cards.find(c => c.id === key)
  function selectCard(key) {
    if (selected !== key) count = 0
    selected = key
  }
  const running = () => state.job?.status === 'running'
  function displayGroup() {
    const { members, cards, base } = state
    groupNames(members.length ? { base, members: members.map(m => ({ name:m.card.name, paused:m.paused })) } : null)
    const choices = cards.filter(c => !members.some(m => m.card.id === c.id || m.card.name === c.name) && !base.some(b => b.name === c.name))
    if (!choices.some(c => c.id === selected)) selected = choices[0]?.id
    const c = byId(selected)
    const recent = state.recent || []
    const sizes = [...new Set([Math.min(4, recent.length), recent.length])]
    const others = members.filter(m => m.card.backend === 'pi' && !m.busy)
    const row = (text, key, attr) => `<div class="guest-row"><span>${esc(text)}</span><button ${attr}="${esc(key)}">${T('离开')}</button></div>`
    body.innerHTML = `<small>${T('持续参与各本书的新对话和批注，直到离开。可用 @ 点名。')}</small>
      ${base.map(b => row(b.name, b.backend, 'data-stop-base')).join('')}
      ${members.map(m => row([label(m.card), m.card.model, m.paused ? T('已暂停') : m.error ? T('上次未答复，下次提问时重试') : m.busy && T('正在等回复…')].filter(Boolean).join(' · '), m.id, 'data-remove-member')).join('')}
      <hr>
      ${c ? `<select data-choose aria-label="${T('选择名片')}">${choices.map(v => option(v.id,label(v),v.id === c.id)).join('')}</select>
        <div class="guest-preview">${esc([c.model || T('默认模型'), c.role].filter(Boolean).join('\n'))}</div>` : ''}
      ${mobile || !cards.length ? '' : `<div class="guest-tools"><button data-new>＋ ${T('新建名片')}</button>${custom(c) ? `<button data-edit>${T('编辑名片')}</button><button data-copy>${T('复制名片')}</button>` : ''}</div>`}
      ${c?.backend === 'pi' && others.length ? `<select data-replace aria-label="${T('Pi 套餐')}">
        ${option('',T('保留现有成员'),true)}${others.map(m => option(m.id,T('接替 {name}', {name:m.card.name}),false)).join('')}</select>` : ''}
      ${c && recent.length ? `<select data-catchup aria-label="${T('发送预览')}">
        ${option(0,T('从下一问开始，不带旧发言'),true)}${sizes.map(n => option(n,T('补看本书最近 {n} 条发言摘录',{n}),false)).join('')}</select>
        <div data-excerpts class="guest-preview" hidden></div>` : ''}
      <small>${T('在场成员会补看讨论，@ 只决定谁回答。各自使用额度，换书时分开记录。')}</small>
      ${c ? '<button class="guest-submit" data-add-member></button>' : ''}`
    if (!c) return
    $('[data-choose]').onchange = e => { selected = e.target.value; displayGroup() }
    const replacement = $('[data-replace]')
    const catchup = $('[data-catchup]')
    const update = () => {
      const former = others.find(m => m.id === replacement?.value)
      $('[data-add-member]').textContent = former
        ? T('让 {name} 接替 {old}', { name: c.name, old: former.card.name })
        : T('让 {name} 加入伴读', { name: c.name })
      if (!catchup) return
      const area = $('[data-excerpts]')
      area.hidden = !Number(catchup.value)
      area.innerHTML = area.hidden ? '' : recent.slice(-Number(catchup.value)).map(r =>
        `<div><small>${esc(r.reader ? T('我') : r.name)}</small>${r.quote ? esc('「' + r.quote + '」') + '<br>' : ''}${esc(r.text)}</div>`).join('')
    }
    if (replacement) replacement.onchange = () => {
      if (catchup) catchup.value = replacement.value ? recent.length : 0
      update()
    }
    if (catchup) catchup.onchange = update
    update()
  }
  function display() {
    if (group) return displayGroup()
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
    if ('addMember' in d) {
      const n = Number($('[data-catchup]')?.value)
      return run({ action: 'join', card: byId(selected), replace: $('[data-replace]')?.value,
        ...(n && { preview: state.recent.slice(-n) }) })
    }
    if (d.removeMember) return run({ action: 'leave', id: d.removeMember })
    if (d.stopBase && confirm(T('关闭这位正在运行的伴读？'))) return run({ action: 'stop-base', id: d.stopBase })
    if (d.pick) { showError(); selectCard(d.pick); display() }
    if (d.leave) run({ action: 'leave', cardId: d.leave })
    if ('join' in d) run({ action: 'join', cardId: $('[data-list]').value })
    if ('stop' in d) run({ action: 'stop', jobId: state.job.id })
    if ('new' in d || 'edit' in d || 'copy' in d) edit('new' in d ? null : byId(selected), 'copy' in d)
  }

  function edit(card, copy) {
    showError()
    const defaults = state.cards.filter(c => !custom(c))
    if (!defaults.length) return showError(Error(T('请在设置中启用伴读后端')))
    const id = copy ? undefined : card?.id
    body.innerHTML = `<form>
      <label>${T('名片名称')}<input required maxlength="24" name="name" value="${esc(copy ? '' : card?.name)}"></label>
      <div class="guest-row"><select name="backend" aria-label="${T('伴读后端')}">${defaults.map(c => option(c.backend,c.name,c.backend === card?.backend)).join('')}</select>
      <input name="model" aria-label="${T('默认模型')}" maxlength="150" placeholder="${T('默认模型')}" value="${esc(card?.model)}"></div>
      <label data-profile hidden>${T('Pi 套餐')}<select name="profile"></select></label>
      <label>${T('口吻与视角')}<select data-source hidden></select><textarea rows="5" name="role" maxlength="800">${esc(card?.role)}</textarea></label>
      <small>${T('口吻会随问题发送，并在回复中保留快照。')}</small>
      <div class="guest-tools"><button type="button" data-back>${T('取消')}</button>${id ? `<button type="button" data-remove>${T('删除名片')}</button>` : ''}
      <button class="guest-submit">${T('保存')}</button></div></form>`
    const form = $('form')
    form.elements.namedItem('name').focus()
    const source = $('[data-source]')
    const profile = form.elements.namedItem('profile')
    if (card?.profile) profile.innerHTML = option(card.profile, card.profile, true)
    const backend = form.elements.namedItem('backend')
    const updateProfile = () => {
      profile.disabled = backend.value !== 'pi'
      form.querySelector('[data-profile]').hidden = profile.disabled || !profile.options.length
      form.elements.namedItem('model').placeholder = profile.disabled ? T('默认模型') : 'provider/model'
    }
    backend.onchange = updateProfile
    updateProfile()
    request('/api/pi-profiles').then(profiles => {
      if (profiles.length) profile.innerHTML = option('', T('默认'), !card?.profile) + profiles.map(p => option(p,p,p === card?.profile)).join('')
      updateProfile()
    }).catch(showError)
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
        if (group) {
          state = await request(url)
          selected = saved.id
          showError()
          display()
          return
        }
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
