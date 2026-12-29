// 只投影选中讨论的可见字段，正文用 textContent 预览。
const clean = s => String(s ?? '').replace(/(?:file:\/\/\/|\b[a-z]:[\\/]|\\\\[^\\]+\\|\/(?:Users|home|tmp|var|mnt|Volumes)\/)[^\n，。；））」】"<>]+/gi,'[…]')
const mdText = s => s.replaceAll('<','&lt;').replaceAll('![','!\\[')
const speaker = m => (m.author ?? m.role) !== 'claude' ? T('我')
  : clean(m.participant?.name || m.persona?.name || (m.by ? moreadAi.nameOf(m.by) : moreadModel.family(m.model)) || T('伴读'))

export function transcript(book, rows, quotes) {
  const messages = rows.map(m => ({
    speaker: speaker(m), at: m.at || m.createdAt, section: m.section,
    text: clean(m.text ?? m.note), ...(quotes && m.quote && { quote: clean(m.quote) }),
    ...(m.images?.length && { images: m.images.length }),
  }))
  const title = clean(book.title)
  const location = s => s == null ? '' : book.format === 'pdf' ? T('第{n}页', { n:s })
    : ['cbz','cbr'].includes(book.format) ? T('第{n}页', { n:s + 1 })
      : clean(book.toc?.filter(t => t.section != null && t.section <= s).at(-1)?.title) || T('第{n}节', { n:s })
  const md = ['## ' + mdText(title), ...messages.flatMap(m => [
    ['**' + mdText(m.speaker) + '**', mdText(location(m.section)), m.at?.slice(0,16).replace('T',' ')].filter(Boolean).join(' · '),
    m.quote && '> ' + mdText(m.quote).replaceAll('\n','\n> '), mdText(m.text),
    m.images && T('（附 {n} 张图）', { n:m.images }),
  ])].filter(Boolean).join('\n\n') + '\n'
  return { md, json:JSON.stringify({ title, format:book.format, messages },null,2) }
}

// 只更新标记之间的区域，边界有缺失或重复时拒绝改写。
export function mergeNote(original, key, md) {
  const start = '<!-- moread ' + key + ' -->', end = '<!-- /moread ' + key + ' -->'
  const nl = original.includes('\r\n') ? '\r\n' : '\n'
  const block = start + nl + md.replace(/\r?\n/g,nl) + end
  const a = original.indexOf(start), b = original.indexOf(end)
  if (a === -1 && b === -1) return original + (original ? nl + nl : '') + block + nl
  if (a < 0 || b < a || /<!-- \/?moread /.test(original.slice(a + start.length, b)) || original.lastIndexOf(start) !== a || original.lastIndexOf(end) !== b) throw Error(T('笔记标记不完整，已取消写入'))
  return original.slice(0,a) + block + original.slice(b + end.length)
}

export function openDiscussionExport(book, messages, annotations, initial = 'chat') {
  const d = document.createElement('dialog')
  d.className = 'reader-dialog'
  d.id = 'exportDiscussion'
  d.innerHTML = `<form method="dialog"><button class="btn" style="float:right">${T('关闭')}</button><strong>${T('导出讨论')}</strong></form>
    <p><select data-source data-no-i18n></select> <button class="btn" data-all>${T('全选')}</button> <button class="btn" data-none>${T('清空选择')}</button></p>
    <div class="export-rows" data-no-i18n></div>
    <p><label><input type="checkbox" data-quote> ${T('附上所选原文')}</label>
    <select data-type><option value="md">Markdown</option><option value="json">JSON</option></select></p>
    <pre data-no-i18n></pre><p class="muted">${T('仅导出预览内容，图片只记数量。请核对是否包含私人信息。')}</p>
    <button class="btn primary" data-download>${T('保存文件')}</button> <button class="btn" data-note>Obsidian · ${T('更新本地笔记')}</button>
    <p role="status"></p>`
  const $ = s => d.querySelector(s)
  const select = $('[data-source]'), box = $('.export-rows'), preview = $('pre'), type = $('[data-type]'), note = $('[data-note]'), status = $('[role=status]')
  const sources = new Map([['chat', messages.filter(m => ['user','claude'].includes(m.role))]])
  select.add(new Option(T('伴读对话'), 'chat'))
  for (const a of annotations.filter(a => a.replies?.length || a.note)) {
    const rows = a.replies.map(r => ({ ...r, section:a.section, quote:a.quote }))
    if (a.note) rows.unshift(a)
    sources.set(a.id,rows)
    select.add(new Option(T('批注') + ' · ' + (a.quote || a.note || a.id).slice(0,32),a.id))
  }
  select.value = sources.has(initial) ? initial : 'chat'
  let groups
  function draw() {
    status.textContent = ''
    const rows = groups.flatMap((g,i) => box.children[i].firstChild.checked ? g : [])
    preview.textContent = rows.length ? transcript(book,rows,$('[data-quote]').checked)[type.value] : ''
    $('[data-download]').disabled = note.disabled = !rows.length
    note.hidden = !window.showSaveFilePicker || type.value !== 'md'
  }
  function choose() {
    groups = []
    for (const m of sources.get(select.value)) {
      if (!groups.length || (m.role ?? m.author) !== 'claude') groups.push([])
      groups.at(-1).push(m)
    }
    box.replaceChildren(...groups.map((g,i) => {
      const l = document.createElement('label'), c = document.createElement('input')
      c.type = 'checkbox'; c.checked = select.value !== 'chat' || i === groups.length - 1
      l.append(c, ' ' + speaker(g[0]) + ' · ' + (g[0].text || g[0].note || g[0].quote || T('附图')).slice(0,70))
      return l
    }))
    if (!groups.length) box.textContent = T('还没有可导出的讨论')
    draw()
  }
  select.onchange = choose
  box.onchange = type.onchange = $('[data-quote]').onchange = draw
  for (const name of ['all','none']) $('[data-'+name+']').onclick = () => {
    for (const c of box.querySelectorAll('input')) c.checked = name === 'all'
    draw()
  }
  $('[data-download]').onclick = () => {
    const a = document.createElement('a')
    a.download = clean(book.title).replace(/[\\/:*?"<>|]/g,'_').slice(0,80) + '.' + type.value
    a.href = URL.createObjectURL(new Blob([preview.textContent],{type:'text/plain;charset=utf-8'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  note.onclick = async () => {
    const key = book.id + '-' + select.value, text = preview.textContent
    try {
      const handle = await window.showSaveFilePicker({suggestedName:'CC-' + key + '.md',types:[{description:'Markdown',accept:{'text/markdown':['.md']}}]})
      if (!/\.md$/i.test(handle.name)) throw Error(T('请选择 Markdown 文件'))
      const file = await handle.getFile()
      const raw = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
      const updated = mergeNote(raw,key,text)
      if (updated === raw) { status.textContent = T('笔记已是最新'); return }
      if (!confirm(T('将预览写入「{file}」。已有的本讨论标记区会被替换，区外手写文字保留。', {file:file.name}))) return
      const out = await handle.createWritable()
      try {
        const latest = await handle.getFile()
        if (latest.lastModified !== file.lastModified || latest.size !== file.size || new TextDecoder('utf-8',{ignoreBOM:true}).decode(await latest.arrayBuffer()) !== raw) throw Error(T('笔记有新修改，请重新选择'))
        await out.write(updated)
        await out.close()
        status.textContent = T('已保存')
      } catch(e) { await out.abort().catch(()=>{}); throw e }
    } catch(e) { if (e.name !== 'AbortError') status.textContent = e.message }
  }
  d.onclose = () => d.remove()
  document.body.append(d)
  choose()
  d.showModal()
}
