import { icon } from '/icons.js'
// 扫描页「调整这一页的文字顺序」（服务端 server/ocr-order.js）。
// 在页面上给识别出的每个文字块画框、标序号；右边一个小面板：
//   - 依次点选：按想读的顺序一块块点下去，点到的排在前面，没点到的接在后面（或一键标为「不是正文」）；
//   - 点选标为不是正文：图上的装饰字、页码之类，点一下划掉，再点一下放回；
//   - 列表里也能 ↑↓ 微调、把一块拆成单行；
//   - 让 Claude 整理：开一个独立的 Claude Code 会话看这一页，结果先放进来当建议，点「保存」才生效。
const STYLE = `
.mo-order-layer { position: absolute; inset: 0; z-index: 5; }
.mo-ob { position: absolute; border: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); border-radius: 3px; cursor: pointer; box-sizing: border-box; }
.mo-ob:hover, .mo-ob.hot { background: color-mix(in srgb, var(--accent) 24%, transparent); }
.mo-ob.aside { border: 2px dashed var(--ink-3); background: repeating-linear-gradient(45deg, color-mix(in srgb, var(--ink-3) 18%, transparent) 0 4px, transparent 4px 9px); }
.mo-ob.picked { border-color: #2f9e44; }
.mo-ob .n { position: absolute; left: -11px; top: -11px; min-width: 20px; height: 20px; padding: 0 4px; border-radius: 10px; background: var(--accent); color: #fff; font: 600 12px/20px var(--sans, sans-serif); text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.mo-ob.picked .n { background: #2f9e44; }
.mo-ob.aside .n { background: var(--ink-3); }
.ocr-order-panel { position: fixed; right: 16px; top: 56px; z-index: 50; width: 330px; max-width: calc(100vw - 32px); max-height: calc(100vh - 72px); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); font-size: 13px; color: var(--ink); }
.ocr-order-panel .oo-head { display: flex; align-items: center; gap: 6px; padding: 10px 12px 4px; font-weight: 600; font-size: 14px; }
.ocr-order-panel .oo-body { padding: 0 12px; overflow-y: auto; flex: 1; min-height: 0; }
.ocr-order-panel .oo-hint { color: var(--ink-3); font-size: 12px; margin: 2px 0 8px; line-height: 1.5; }
.ocr-order-panel .oo-modes { display: flex; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; margin-bottom: 6px; }
.ocr-order-panel .oo-modes button { flex: 1; border: 0; background: none; padding: 5px 4px; color: var(--ink-2); font-size: 12px; }
.ocr-order-panel .oo-modes button.on { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.ocr-order-panel .oo-seq { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 12px; color: var(--ink-2); margin-bottom: 6px; }
.ocr-order-panel .oo-banner { border-radius: 7px; padding: 7px 9px; margin-bottom: 8px; font-size: 12px; line-height: 1.5; background: var(--accent-soft); color: var(--ink); }
.ocr-order-panel .oo-banner.err { background: color-mix(in srgb, #e03131 14%, transparent); }
.ocr-order-panel .oo-list { list-style: none; margin: 0 0 8px; padding: 0; }
.ocr-order-panel .oo-list li { display: flex; align-items: center; gap: 4px; padding: 3px 2px; border-radius: 5px; }
.ocr-order-panel .oo-list li.hot { background: var(--line); }
.ocr-order-panel .oo-list li.aside .t { text-decoration: line-through; color: var(--ink-3); }
.ocr-order-panel .oo-list .k { min-width: 20px; text-align: center; font-weight: 600; color: var(--accent); }
.ocr-order-panel .oo-list li.aside .k { color: var(--ink-3); }
.ocr-order-panel .oo-list .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ocr-order-panel .oo-list button { border: 0; background: none; color: var(--ink-3); padding: 1px 4px; border-radius: 4px; font-size: 12px; }
.ocr-order-panel .oo-list button:hover { background: var(--line); color: var(--ink); }
.ocr-order-panel details { margin-bottom: 8px; }
.ocr-order-panel details pre { white-space: pre-wrap; font: 12px/1.6 var(--serif, serif); background: var(--paper); border-radius: 6px; padding: 6px 8px; max-height: 180px; overflow-y: auto; margin: 4px 0 0; }
.ocr-order-panel .oo-foot { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px 10px; border-top: 1px solid var(--line); align-items: center; }
.ocr-order-panel .oo-foot .grow { flex: 1; }
.ocr-order-panel .link-btn[disabled] { opacity: .5; cursor: not-allowed; }
`

export function createOcrOrderEditor({ api, base, esc, toast, getViewer, afterSave }) {
  let st = null // 打开时的状态
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)

  const box = ls => [Math.min(...ls.map(l => l.b[0])), Math.min(...ls.map(l => l.b[1])), Math.max(...ls.map(l => l.b[2])), Math.max(...ls.map(l => l.b[3]))]
  const textOf = it => it.lines.map(i => st.line.get(i)?.t ?? '').join('')
  const bodyItems = () => st.items.filter(it => !it.aside)
  let seq = 0
  const mk = (lines, aside = false) => ({ key: ++seq, lines, aside })
  // 手动顺序 / Claude 的建议 → 列表：正文块照给的，不算正文的行按自动分块归回成块
  function itemsFrom(blocks, aside) {
    const set = new Set(aside)
    const out = blocks.map(b => mk(b))
    for (const a of st.auto) {
      const ls = a.filter(i => set.has(i))
      if (ls.length) out.push(mk(ls, true))
    }
    return out
  }
  const autoItems = () => st.auto.map(b => mk(b))

  async function open(page) {
    const viewer = getViewer()
    if (st) close()
    let data
    try { data = await api(`${base}/ocr-order/${page}`) } catch { return toast(T('这一页没有本机识别出的文字')) }
    st = {
      page, data, mode: 'seq', picked: 0, dirty: false, reset: false, from: 'me', banner: null,
      line: new Map(data.lines.map(l => [l.i, l])), auto: data.auto,
    }
    st.items = data.manual ? itemsFrom(data.manual.blocks, data.manual.aside) : autoItems()
    if (data.stale) st.banner = { text: T('这一页后来重新识别过，之前手动排的顺序对不上了，现在按自动顺序显示。重新排好后保存即可。') }
    else if (data.manual) st.banner = { text: data.manual.by === 'claude' ? TD('这一页的顺序是按 Claude 的建议调整过的。') : T('这一页的顺序是手动调整过的。') }
    if (viewer.currentPage?.() !== page) viewer.goTo(page)
    st.unhook = viewer.onPageRendered?.(n => { if (st && n === st.page) drawBoxes() })
    st.panel = document.createElement('div')
    st.panel.className = 'ocr-order-panel'
    document.body.append(st.panel)
    st.panel.addEventListener('click', onPanelClick)
    st.panel.addEventListener('mouseover', e => hot(e.target.closest('[data-key]')?.dataset.key))
    st.panel.addEventListener('mouseleave', () => hot(null))
    if (data.job?.stage === 'running') poll()
    else if (data.job?.stage === 'done' && data.job.suggestion) st.pending = data.job.suggestion
    render()
  }

  function close() {
    if (!st) return
    clearInterval(st.timer)
    st.unhook?.()
    st.panel.remove()
    getViewer().pageDiv?.(st.page)?.querySelector('.mo-order-layer')?.remove()
    st = null
  }

  const changed = () => { st.dirty = true; st.reset = false; st.from = 'me'; if (st.banner?.kind !== 'err') st.banner = null }

  // ---------- 页面上的框 ----------
  function drawBoxes() {
    const div = getViewer().pageDiv?.(st.page)
    if (!div) return
    div.querySelector('.mo-order-layer')?.remove()
    const layer = document.createElement('div')
    layer.className = 'mo-order-layer'
    let n = 0
    st.items.forEach((it, idx) => {
      const [x0, y0, x1, y1] = box(it.lines.map(i => st.line.get(i)))
      const el = document.createElement('div')
      el.className = `mo-ob${it.aside ? ' aside' : ''}${st.mode === 'seq' && idx < st.picked ? ' picked' : ''}`
      el.dataset.key = it.key
      el.title = (it.aside ? T('不是正文：{text}', { text: textOf(it).slice(0, 60) }) : T('第 {n} 块：{text}', { n: n + 1, text: textOf(it).slice(0, 60) }))
      Object.assign(el.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` })
      el.innerHTML = `<span class="n">${it.aside ? icon('x', { size: 11 }) : ++n}</span>`
      layer.append(el)
    })
    layer.addEventListener('click', e => {
      const key = e.target.closest('.mo-ob')?.dataset.key
      if (key) clickBlock(Number(key))
      e.stopPropagation()
    })
    layer.addEventListener('mouseover', e => hot(e.target.closest('.mo-ob')?.dataset.key))
    layer.addEventListener('mouseout', () => hot(null))
    // 拖选文字、划线工具条不要在编辑时冒出来
    layer.addEventListener('mousedown', e => e.preventDefault())
    div.append(layer)
  }
  function hot(key) {
    if (!st) return
    for (const el of document.querySelectorAll('.mo-ob, .ocr-order-panel li[data-key]')) el.classList.toggle('hot', el.dataset.key === String(key))
  }

  function clickBlock(key) {
    const i = st.items.findIndex(it => it.key === key)
    if (i < 0) return
    const it = st.items[i]
    if (st.mode === 'aside') {
      it.aside = !it.aside
      if (it.aside && i < st.picked) { st.items.splice(i, 1); st.items.push(it); st.picked-- }
    } else {
      // 依次点选：点到的这块排到已点的后面；再点最后点的那块是撤销
      if (i < st.picked) {
        if (i === st.picked - 1) st.picked--
        else return toast(T('这一块已经排过了；要重排就点「重新点」'))
      } else {
        st.items.splice(i, 1)
        st.items.splice(st.picked, 0, it)
        it.aside = false
        st.picked++
      }
    }
    changed()
    render()
  }

  // ---------- 面板 ----------
  function preview() {
    return bodyItems().map(textOf).join('\n')
  }
  function render() {
    if (!st) return
    drawBoxes()
    const d = st.data
    const job = st.job
    const running = job?.stage === 'running'
    const can = d.claude?.ok
    const banner = st.banner ? `<div class="oo-banner${st.banner.kind === 'err' ? ' err' : ''}">${esc(st.banner.text)}</div>` : ''
    const pending = st.pending ? `<div class="oo-banner">${st.pending.note ? TD('Claude 之前整理过这一页：{note}。', { note: esc(st.pending.note) }) : TD('Claude 之前整理过这一页。')}<button class="link-btn" data-act="use">${T('套用它的建议')}</button></div>` : ''
    let n = 0
    const list = st.items.map((it, idx) => `<li data-key="${it.key}" class="${it.aside ? 'aside' : ''}"><span class="k">${it.aside ? icon('x', { size: 11 }) : ++n}</span><span class="t" title="${esc(textOf(it))}">${esc(textOf(it))}</span>${idx > 0 ? `<button data-act="up" title="${T('往前挪')}">${icon('arrow-up', { size: 13 })}</button>` : ''}${idx < st.items.length - 1 ? `<button data-act="down" title="${T('往后挪')}">${icon('arrow-down', { size: 13 })}</button>` : ''}${it.lines.length > 1 ? `<button data-act="split" title="${T('这一块里混进了别的字？拆成一行一块')}">${T('拆开')}</button>` : ''}<button data-act="toggle" title="${it.aside ? T('放回正文') : TD('标为不是正文：装饰字、页码、图上的标签之类，不进正文，Claude 读这一页时也看不到')}">${it.aside ? T('放回') : T('不是正文')}</button></li>`).join('')
    const seqBar = st.mode === 'seq'
      ? `<div class="oo-seq">${st.picked ? T('已按顺序点了 {n} 块，接着点下一块', { n: st.picked }) : T('按想读的顺序，在页面上一块一块点')}${st.picked ? ` · <button class="link-btn" data-act="restart">${T('重新点')}</button> · <button class="link-btn" data-act="rest-aside">${T('没点到的都不是正文')}</button>` : ''}</div>`
      : `<div class="oo-seq">${T('点页面上的框：划掉 / 放回')}</div>`
    const claudeBtn = running
      ? `<span class="oo-hint" style="margin:0">${TD('Claude 正在看这一页… {n} 秒', { n: job.elapsed ?? 0 })}</span><button class="link-btn" data-act="stop">${T('停止')}</button>`
      : `<button class="btn" data-act="claude" ${can ? '' : 'disabled'} title="${esc(can ? TD('开一个单独的 Claude Code 会话（和伴读分开）看这一页的图片，给出顺序建议；用一点 Claude 额度，大约半分钟到两分钟') : (d.claude?.reason ?? TD('Claude Code 不可用')))}">${TD('让 Claude 整理')}</button>`
    st.panel.innerHTML = `
      <div class="oo-head">${T('第 {n} 页 · 文字顺序', { n: st.page })}<span style="flex:1"></span><button class="icon-btn" data-act="cancel" title="${T('不保存，关掉')}">${icon('x', { size: 14 })}</button></div>
      <div class="oo-body">
        <div class="oo-hint">${TD('框是识别出的文字块，数字是读的顺序。图上的字、图注插进了正文时，在这里理顺；保存后查找、Claude 读这一页都按新顺序。')}${d.annotations ? T('这一页有 {n} 条划线，会自动跟着对位（先备份）。', { n: d.annotations }) : ''}</div>
        ${banner}${pending}
        <div class="oo-modes"><button data-oo-mode="seq" class="${st.mode === 'seq' ? 'on' : ''}">${T('依次点选排顺序')}</button><button data-oo-mode="aside" class="${st.mode === 'aside' ? 'on' : ''}">${T('点选标为不是正文')}</button></div>
        ${seqBar}
        <ol class="oo-list">${list}</ol>
        <details><summary>${T('预览正文')}</summary><pre>${esc(preview()) || T('（这一页没有正文）')}</pre></details>
        ${can || running ? '' : `<div class="oo-hint">${TD('让 Claude 整理用不了：{reason}', { reason: esc(d.claude?.reason ?? '') })}</div>`}
      </div>
      <div class="oo-foot">${claudeBtn}<span class="grow"></span><button class="link-btn" data-act="auto" title="${T('丢掉手动排的顺序，按识别时自动排的来')}">${T('恢复自动顺序')}</button><button class="btn primary" data-act="save" ${st.dirty || st.reset ? '' : 'disabled'}>${T('保存')}</button></div>`
  }

  async function onPanelClick(e) {
    const t = e.target
    const mode = t.closest('[data-oo-mode]')?.dataset.ooMode
    if (mode) { st.mode = mode; return render() }
    const act = t.closest('[data-act]')?.dataset.act
    if (!act) return
    const key = Number(t.closest('[data-key]')?.dataset.key)
    const i = st.items.findIndex(it => it.key === key)
    if (act === 'cancel') return close()
    if (act === 'up' || act === 'down') {
      const j = act === 'up' ? i - 1 : i + 1
      ;[st.items[i], st.items[j]] = [st.items[j], st.items[i]]
      st.picked = 0
      changed()
    } else if (act === 'toggle') {
      st.items[i].aside = !st.items[i].aside
      if (i < st.picked) st.picked = 0
      changed()
    } else if (act === 'split') {
      const it = st.items[i]
      st.items.splice(i, 1, ...it.lines.map(l => mk([l], it.aside)))
      if (i < st.picked) st.picked += it.lines.length - 1
      changed()
    } else if (act === 'restart') st.picked = 0
    else if (act === 'rest-aside') { st.items.slice(st.picked).forEach(it => { it.aside = true }); changed() }
    else if (act === 'auto') {
      st.items = autoItems()
      st.picked = 0
      changed()
      st.reset = !!st.data.manual || st.data.stale
      st.dirty = false
      st.banner = { text: st.reset ? T('已改回自动顺序，点「保存」生效。') : T('这一页本来就是自动顺序。') }
    } else if (act === 'use') return useSuggestion(st.pending)
    else if (act === 'claude') return askClaude()
    else if (act === 'stop') {
      await api(`${base}/ocr-order/${st.page}/claude`, { method: 'DELETE' }).catch(() => {})
      clearInterval(st.timer)
      st.job = null
      st.banner = { text: TD('已停止 Claude 整理。') }
    } else if (act === 'save') return save()
    render()
  }

  function useSuggestion(s) {
    st.items = itemsFrom(s.blocks, s.aside)
    st.picked = 0
    st.pending = null
    st.dirty = true
    st.reset = false
    st.from = 'claude'
    st.banner = { text: s.note ? TD('这是 Claude 的建议：{note}。看一下页面上的序号，没问题就点「保存」；不满意可以接着改。', { note: s.note }) : TD('这是 Claude 的建议。看一下页面上的序号，没问题就点「保存」；不满意可以接着改。') }
    render()
  }

  async function askClaude() {
    const page = st.page
    const res = await fetch(`${base}/ocr-order/${page}/claude`, { method: 'POST' })
    const j = await res.json().catch(() => ({}))
    if (!st || st.page !== page) return
    if (!res.ok) { st.banner = { kind: 'err', text: j.error ?? TD('没能请 Claude 整理') }; return render() }
    st.job = j
    st.banner = null
    poll()
    render()
  }
  function poll() {
    const page = st.page
    st.job ??= st.data.job
    clearInterval(st.timer)
    st.timer = setInterval(async () => {
      let j
      try { j = await api(`${base}/ocr-order/${page}/claude`) } catch { return }
      if (!st || st.page !== page) return
      st.job = j
      if (j.stage === 'running') return render()
      clearInterval(st.timer)
      st.job = null
      if (j.stage === 'done' && j.suggestion) useSuggestion(j.suggestion)
      else { st.banner = { kind: 'err', text: j.stage === 'cancelled' ? TD('已停止 Claude 整理。') : TD('Claude 没整理成：{reason}', { reason: j.error ?? T('不知道为什么') }) }; render() }
    }, 1500)
  }

  async function save() {
    const page = st.page
    const btn = st.panel.querySelector('[data-act="save"]')
    btn.disabled = true
    const body = st.reset ? null : { blocks: bodyItems().map(it => it.lines), aside: st.items.filter(it => it.aside).flatMap(it => it.lines), by: st.from }
    const res = await fetch(`${base}/ocr-order/${page}`, { method: body ? 'PUT' : 'DELETE', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) { st.banner = { kind: 'err', text: T('没保存上：{reason}', { reason: j.error ?? res.status }) }; return render() }
    close()
    await afterSave?.(page)
    const a = j.annotations ?? {}
    const notes = [
      a.moved ? T('{n} 条划线已跟着对上', { n: a.moved }) : '',
      a.shortened ? T('{n} 条划线跨了被分开的两块，只留下了较长的一段', { n: a.shortened }) : '',
      a.lost ? T('{n} 条划线对不上了，内容原样保留，在批注列表里标了出来', { n: a.lost }) : '',
    ].filter(Boolean)
    toast((j.manual ? T('这一页的文字顺序已保存') : T('这一页已恢复自动顺序')) + (notes.length ? T('；{notes}（改之前备份了批注）', { notes: notes.join(T('，')) }) : ''))
  }

  return { open, close, isOpen: () => !!st }
}
