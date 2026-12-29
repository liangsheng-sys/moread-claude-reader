import { icon } from '/icons.js'
import { onServerEvent } from '/events.js'
// 读外文书：查词卡片、加入生词本、词下注释、段落翻译、「外语」侧栏。reader.js 只负责把选区和事件交给这里。
// 这本书没有学习语言（读母语书）时 active() 为 false，选区工具条上不出现任何外语按钮，双击也不查词。

const CSS = `
#dictcard { position: fixed; z-index: 60; width: min(420px, 94vw); max-height: 72vh; display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); }
#dictcard .dc-head { display: flex; align-items: baseline; gap: 8px; padding: 10px 14px 4px; }
#dictcard .dc-word { font: 600 18px var(--serif); }
#dictcard .dc-ph { color: var(--ink-3); font-size: 12px; }
#dictcard .dc-note { color: var(--ink-3); font-size: 12px; }
#dictcard .dc-x { margin-left: auto; }
#dictcard .dc-tabs { display: flex; gap: 4px; padding: 2px 12px 6px; overflow-x: auto; scrollbar-width: thin; }  /* 词典多时横向滚动，不占掉半张卡片 */
#dictcard .dc-tabs .chip { flex: none; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#dictcard .dc-body { flex: 1; min-height: 60px; overflow-y: auto; padding: 0 12px 8px; }
#dictcard iframe { width: 100%; border: 1px solid var(--line); border-radius: 8px; background: #fff; display: block; }
#dictcard .dc-ai { font-size: 13px; line-height: 1.7; }
#dictcard .dc-ai .gl { display: inline-block; background: var(--accent-soft); color: var(--accent); border-radius: 8px; padding: 0 8px; margin-bottom: 4px; font-weight: 600; }
#dictcard .dc-empty { color: var(--ink-2); font-size: 13px; padding: 6px 2px; line-height: 1.7; }
#dictcard .dc-foot { display: flex; gap: 6px; align-items: center; padding: 8px 12px 10px; border-top: 1px solid var(--line); flex-wrap: wrap; }
#dictcard .dc-foot input { width: 130px; padding: 4px 8px; font-size: 12px; }
#dictcard .dc-foot .grow { flex: 1; }
#dictcard .btn.on { color: var(--ok); border-color: var(--ok); }
.lang-sec { margin-bottom: 16px; }
.lang-sec h4 { margin: 0 0 6px; font: 600 13px var(--sans); color: var(--ink-2); }
.lang-row { display: flex; gap: 8px; align-items: center; margin: 6px 0; font-size: 13px; flex-wrap: wrap; }
.lang-row select { font: inherit; color: inherit; background: var(--paper); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
.lang-gl { display: flex; gap: 8px; padding: 3px 6px; border-radius: 6px; cursor: pointer; font-size: 13px; }
.lang-gl:hover { background: var(--paper); }
.lang-gl b { font-weight: 600; }
.lang-gl span { color: var(--ink-2); }
.lang-tr { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 6px 0; font-size: 13px; }
.lang-tr .src { color: var(--ink-3); font-size: 12px; border-left: 3px solid var(--line); padding-left: 8px; margin-bottom: 4px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.lang-tr.hid .out { display: none; }
.lang-tr .acts { display: flex; gap: 8px; margin-top: 4px; }
`

export async function initLang(ctx) {
  const { api, base, id, isPdf, S, toast, place, esc, md, getViewer, renderPanel } = ctx
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`)
  const card = document.createElement('div')
  card.id = 'dictcard'
  card.hidden = true
  document.body.append(card)

  const L = {
    info: await api(`${base}/lang`).catch(() => ({ effective: '', languages: {}, settings: {} })),
    glosses: await api(`${base}/glosses`).catch(() => ({})),
    translations: await api(`${base}/translations`).catch(() => []),
    waiting: new Map(), // 请求中的东西 -> 提示
  }
  const stored = k => { try { return localStorage.getItem(k) } catch { return null } }
  let glossOn = stored('moread.glosses') != null ? stored('moread.glosses') === '1' : L.info.settings?.glosses !== false
  const active = () => !!L.info.effective
  // 语言名按界面语言显示（服务端给的是中文名）
  const langLabel = (code, v) => ({ en: T('英语'), ja: T('日语'), ko: T('韩语'), fr: T('法语'), de: T('德语'), es: T('西班牙语'), it: T('意大利语'), pt: T('葡萄牙语'), ru: T('俄语') })[code] ?? v ?? code
  const targetLabel = (code, v) => ({ 'zh-Hans': T('简体中文'), 'zh-Hant': T('繁體中文'), en: T('English'), ja: T('日本語'), ko: T('한국어'), fr: T('Français'), de: T('Deutsch'), es: T('Español') })[code] ?? v ?? code
  const langName = () => langLabel(L.info.effective, L.info.languages?.[L.info.effective] ?? '')

  const applyGlosses = () => getViewer()?.setGlosses?.(active() && glossOn)

  // ---------- 取词 / 原句 ----------

  const WORD_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’\-]*$/u
  const cleanWord = t => t.normalize('NFC').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  const lookable = text => {
    const w = cleanWord(text)
    return w.length > 0 && w.length <= 80 && !/\n/.test(text.trim()) && w.split(/\s+/).length <= 6 && /\p{L}/u.test(w)
  }
  // 句子边界：英文 .!? 后跟空格，中日文 。！？
  function sentenceOf(context, text) {
    if (!context) return text
    const at = context.indexOf(text)
    if (at < 0) return context.slice(0, 240)
    let s = at, e = at + text.length
    const isEnd = i => /[.!?。！？…]/.test(context[i]) && (i + 1 >= context.length || /[\s"”’')）」』]/.test(context[i + 1]) || /[。！？]/.test(context[i]))
    while (s > 0 && !isEnd(s - 1)) s--
    while (e < context.length && !isEnd(e)) e++
    return context.slice(s, Math.min(e + 1, context.length)).trim().slice(0, 400)
  }

  // ---------- 查词卡片 ----------

  let cur = null // { word, sel, sentence, data, tab, ai }
  const hideCard = () => { card.hidden = true; cur = null }

  async function lookup(sel, wordOverride) {
    if (!active()) return
    const word = cleanWord(wordOverride ?? sel.text)
    if (!word) return
    cur = { word, sel, sentence: sentenceOf(sel.context, sel.text), tab: 0, data: null, status: '' }
    renderCard()
    place(card, sel.rect)
    await load()
  }

  async function load(dictId) {
    const c = cur
    if (!c) return
    try {
      c.data = await api(`/api/lang/lookup?word=${encodeURIComponent(c.word)}&book=${id}${dictId ? `&dict=${dictId}` : ''}`)
    } catch { c.data = { results: [], error: true } }
    if (cur !== c) return
    c.tab = 0
    if (!dictId) await autoAdd(c)
    if (cur !== c) return
    renderCard()
    place(card, c.sel.rect)
  }

  // 设置里打开「查过的词自动进生词本」时：查到了词条（本地词典或 Claude 写的）就加进去。
  // 已在生词本的不重复加；用户在这张卡上手动移除过就不再自动加；查不到的词（多半是拼错）不加。
  async function autoAdd(c) {
    const d = c.data
    if (!c.data?.autoVocab || c.noAuto || !d || d.vocab || d.error) return
    if (!d.results?.length && !d.ai) return
    const first = d.results?.[0]
    try {
      d.vocab = await api('/api/vocab', { method: 'POST', body: {
        word: first?.lemma ? first.matched : c.word, language: L.info.effective, gloss: d.ai?.gloss ?? '',
        phonetic: d.ai?.phonetic, definition: d.ai?.definition, context: c.sentence, bookId: id, section: c.sel.section, cfi: c.sel.cfi, source: 'auto',
      } })
    } catch { /* 自动加词失败不打扰查词 */ }
  }

  function renderCard() {
    const c = cur
    if (!c) return
    const d = c.data
    const res = d?.results ?? []
    const ai = d?.ai
    const inVocab = d?.vocab
    const tabs = [...res.map((r, i) => ({ i, label: r.title })), ...(ai ? [{ i: res.length, label: TA('Claude 词条') }] : [])]
    const showAi = ai && c.tab === res.length
    const hit = res[c.tab]
    let body
    if (!d) body = `<div class="dc-empty">${T('查询中…')}</div>`
    else if (showAi) body = `<div class="dc-ai" data-no-i18n>${ai.gloss ? `<span class="gl">${esc(ai.gloss)}</span>` : ''}${ai.phonetic ? ` <span class="dc-ph">${esc(ai.phonetic)}</span>` : ''}<div class="md">${md(ai.definition)}</div></div>`
    else if (hit) body = `<iframe sandbox="allow-same-origin" title="${T('词条')}"></iframe>`
    else {
      const why = !d.dictionaries ? T('还没有装词典：把 .mdx（连同 .mdd、.css）放进词典目录就行，设置页能看到路径。') : T('已装的词典里没有这个词。')
      const sug = d.suggestions?.length ? `<div>${T('相近的词：{words}', { words: d.suggestions.map(s => `<a href="#" data-sug="${esc(s)}" data-no-i18n>${esc(s)}</a>`).join(T('、')) })}</div>` : ''
      const ask = d.aiFallback === false ? '' : c.status === 'pending' ? `<div>${TA('已请 Claude 写词条，写好后这里会自动显示…')}</div>` : c.status ? `<div>${esc(c.status)}</div>${c.canForce ? `<button class="btn" data-dc="force">${TA('仍然留言给 Claude')}</button>` : ''}` : `<button class="btn primary" data-dc="ai">${TA('请 Claude 写一条')}</button>`
      body = `<div class="dc-empty">${why}${sug}<div style="margin-top:8px">${ask}</div></div>`
    }
    const lemma = hit?.lemma ? `<span class="dc-note">${T('（按「{word}」查到）', { word: esc(hit.matched) })}</span>` : ''
    card.innerHTML = `<div class="dc-head"><span class="dc-word" data-no-i18n>${esc(c.word)}</span>${showAi && ai.phonetic ? '' : ''}${lemma}<button class="icon-btn dc-x" data-dc="close" title="${T('关闭')}">${icon('x', { size: 14 })}</button></div>
      ${tabs.length > 1 ? `<div class="dc-tabs" data-no-i18n>${tabs.map(t => `<button class="chip${t.i === c.tab ? ' on' : ''}" data-dctab="${t.i}" title="${esc(t.label)}">${esc(t.label)}</button>`).join('')}</div>` : ''}
      <div class="dc-body">${body}</div>
      <div class="dc-foot"><input type="text" id="dcGloss" placeholder="${T('释义（可选）')}" value="${esc(inVocab?.gloss ?? ai?.gloss ?? '')}">
        <button class="btn${inVocab ? ' on' : ''}" data-dc="vocab">${inVocab ? (inVocab.mastered ? T('已掌握') : T('已在生词本')) + ' ' + icon('check', { size: 14 }) : icon('star', { size: 14 }) + ' ' + T('加入生词本')}</button>
        <span class="grow"></span><button class="btn" data-dc="ask">${TA('问 Claude')}</button></div>`
    if (hit && !showAi) mountEntry(card.querySelector('iframe'), hit)
  }

  // 词条放进沙箱 iframe（服务端已去掉脚本）：样式和书的页面互不影响，词条里的 entry:// 链接由这里接管
  function mountEntry(frame, hit) {
    frame.srcdoc = hit.doc
    frame.onload = () => {
      const doc = frame.contentDocument
      if (!doc) return
      const fit = () => { frame.style.height = `${Math.min(doc.documentElement.scrollHeight + 2, innerHeight * 0.5)}px` }
      fit()
      new ResizeObserver(fit).observe(doc.documentElement)
      doc.addEventListener('click', e => {
        const a = e.target.closest?.('a')
        if (!a) return
        const href = a.getAttribute('href') ?? ''
        if (href.startsWith('#')) return
        e.preventDefault()
        if (/^(entry|bword):\/\//i.test(href)) {
          const w = decodeURIComponent(href.replace(/^[a-z]+:\/\//i, '').replace(/#.*$/, '').replace(/\/$/, ''))
          if (cur && w) { cur.word = w; cur.data = null; renderCard(); load(hit.dictId) }
        } else if (/^sound:\/\//i.test(href)) {
          new Audio(`/api/dict/${hit.dictId}/res/${href.replace(/^sound:\/\//i, '').replace(/^\/+/, '')}`).play().catch(() => {})
        } else if (/\.(mp3|wav|ogg|spx)(\?|$)/i.test(href)) {
          new Audio(new URL(href, doc.baseURI).href).play().catch(() => {})
        } else if (/^https?:/i.test(href)) window.open(href, '_blank', 'noopener')
      })
    }
  }

  card.addEventListener('mousedown', e => { if (!e.target.closest('input')) e.stopPropagation() })
  card.addEventListener('click', async e => {
    const c = cur
    if (!c) return
    const tab = e.target.closest('[data-dctab]')
    if (tab) { c.tab = Number(tab.dataset.dctab); return renderCard() }
    const sug = e.target.closest('[data-sug]')
    if (sug) { e.preventDefault(); c.word = sug.dataset.sug; c.data = null; renderCard(); return load() }
    const act = e.target.closest('[data-dc]')?.dataset.dc
    if (act === 'close') return hideCard()
    if (act === 'ai' || act === 'force') {
      const r = await api('/api/lang/ai-entry', { method: 'POST', body: { bookId: id, word: c.word, language: L.info.effective, context: c.sentence, section: c.sel.section, force: act === 'force' } })
      c.canForce = false
      if (r.entry) { c.data.ai = r.entry; c.tab = (c.data.results?.length ?? 0) }
      else if (r.offline) { c.status = r.message; c.canForce = true }
      else if (r.disabled) c.status = r.message
      else c.status = r.queued ? TA('已留言：Claude 不在线，下次在终端说话时会看到。') : 'pending'
      return renderCard()
    }
    if (act === 'vocab') {
      const d = c.data
      if (d?.vocab) { await api(`/api/vocab/${d.vocab.id}`, { method: 'DELETE' }); d.vocab = null; c.noAuto = true; toast(T('已从生词本移除')) }
      else {
        const first = d?.results?.[0]
        d.vocab = await api('/api/vocab', { method: 'POST', body: {
          word: first?.lemma ? first.matched : c.word, language: L.info.effective, gloss: card.querySelector('#dcGloss')?.value.trim() ?? '',
          phonetic: d?.ai?.phonetic, definition: d?.ai?.definition, context: c.sentence, bookId: id, section: c.sel.section, cfi: c.sel.cfi,
        } })
        toast(T('已加入生词本'))
      }
      return renderCard()
    }
    if (act === 'ask') {
      await api(`${base}/ask`, { method: 'POST', body: { section: c.sel.section, quote: c.sentence, text: `这句里的「${c.word}」是什么意思？请结合这句话讲讲。` } })   // i18n-ignore 发给 Claude 的提问
      toast(S.status.online ? TA('已发给 Claude') : TA('已发给 Claude，回终端说一声就行'))
      hideCard()
    }
  })
  document.addEventListener('mousedown', e => { if (!card.hidden && !card.contains(e.target)) hideCard() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCard() })

  // ---------- 翻译 ----------

  async function translate(sel) {
    const r = await api(`${base}/translate`, { method: 'POST', body: { section: sel.section, text: sel.text } })
    if (r.translation) { toast(T('译文在侧栏「外语」里')); await refreshTranslations(); return showTranslation(r.translation, sel) }
    if (r.offline) return toast(r.message)
    toast(r.queued ? TA('已留言：Claude 不在线，下次在终端说话时会看到') : TA('已请 Claude 翻译，译文会出现在侧栏「外语」里'))
    L.translations = await api(`${base}/translations`).catch(() => L.translations)
    L.pendingTr = sel.text.slice(0, 60)
  }
  function showTranslation(t, sel) {
    if (!sel) return
    hideCard()
    cur = null
    card.innerHTML = `<div class="dc-head"><span class="dc-word" style="font-size:14px">${T('译文')}</span><button class="icon-btn dc-x" data-dc="close" title="${T('关闭')}">${icon('x', { size: 14 })}</button></div><div class="dc-body"><div class="dc-ai md" data-no-i18n>${md(t.translation)}</div></div>`
    card.hidden = false
    place(card, sel.rect)
  }
  async function refreshTranslations() { L.translations = await api(`${base}/translations`).catch(() => L.translations) }

  // ---------- 外部入口 ----------

  const sel_ok = sel => active() && sel?.text && lookable(sel.text)
  const buttons = sel => {
    if (!active() || !sel?.text) return ''
    return (sel_ok(sel) ? '<button class="icon-btn" data-act="dict">' + T('查词') + '</button>' : '') +
      (sel.text.trim().split(/\s+/).length > 1 || !sel_ok(sel) ? '<button class="icon-btn" data-act="translate">' + T('翻译') + '</button>' : '')
  }
  const act = (name, sel) => {
    if (name === 'dict') { lookup(sel); return true }
    if (name === 'translate') { translate(sel); return true }
    return false
  }
  const onDblClick = sel => {
    if (!active() || L.info.settings?.dblClick === false || !lookable(sel.text) || sel.text.trim().split(/\s+/).length > 3) return
    lookup(sel)
  }
  const onGlossClick = (word, rect, context) => lookup({ text: word, rect, context, section: S.pos?.section }, word)

  // ---------- 侧栏「外语」 ----------

  const sectionNow = () => S.pos?.section

  function renderLangPanel(panel) {
    const info = L.info
    const sec = sectionNow()
    const langs = Object.entries(info.languages ?? {})
    const detectedName = info.detected ? (info.detected === 'zh' ? T('中文') : langLabel(info.detected, info.languages?.[info.detected])) : T('无法判断')
    const cur = info.setting
    const pageGl = L.glosses[sec]?.items ?? []
    const trs = L.translations
    panel.innerHTML = `
      <div class="lang-sec"><h4>${T('这本书的学习语言')}</h4>
        <div class="lang-row"><select id="lgBook"><option value="auto"${cur === 'auto' ? ' selected' : ''}>${T('自动（检测到：{name}）', { name: esc(detectedName) })}</option><option value=""${cur === '' ? ' selected' : ''}>${T('无（不打扰）')}</option>${langs.map(([k, v]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${esc(langLabel(k, v))}</option>`).join('')}</select></div>
        <div class="hint">${active() ? T('现在：{lang}。选中单词点「查词」或双击查词；词条和注释用「{target}」。', { lang: esc(langName()), target: esc(targetLabel(info.target, info.targets?.[info.target])) }) : T('现在没有学习语言：读母语书时外语功能都不会出现。')}</div>
      </div>
      ${active() ? `
      <div class="lang-sec"><h4>${T('词下注释')}</h4>
        ${isPdf ? `<div class="hint">${T('PDF 的版面是固定的，没法在词下面加小字；下面列出本页的注释，点一下查词。')}</div>` : `<div class="lang-row"><label><input type="checkbox" id="lgGloss"${glossOn ? ' checked' : ''}> ${T('在词下方显示注释')}</label></div>`}
        <div class="lang-row"><button class="btn" id="lgAsk">${isPdf ? TA('请 Claude 给这一页挑生词') : TA('请 Claude 给这一节挑生词')}</button>${pageGl.length ? `<button class="link-btn" id="lgClear">${TA('清除本页注释')}</button>` : ''}</div>
        <div id="lgStatus" class="hint">${L.waiting.get('gloss') ?? ''}</div>
        ${pageGl.length ? pageGl.map(g => `<div class="lang-gl" data-no-i18n data-glword="${esc(g.word)}"><b>${esc(g.word)}</b><span>${esc(g.gloss)}</span></div>`).join('') : `<div class="hint">${isPdf ? T('第 {n} 页还没有注释。', { n: sec ?? '?' }) : T('第 {n} 节还没有注释。', { n: sec ?? '?' })}</div>`}
      </div>
      <div class="lang-sec"><h4>${T('译文')}</h4>
        <div class="hint">${T('选中一段文字，点工具条上的「翻译」。')}</div>
        ${L.pendingTr ? `<div class="hint">${TA('等待 Claude 翻译：{text}…', { text: '<span data-no-i18n>' + esc(L.pendingTr) + '</span>' })}</div>` : ''}
        ${trs.length ? [...trs].reverse().map(t => `<div class="lang-tr${t.hidden ? ' hid' : ''}" data-no-i18n><div class="src" data-trloc="${t.id}">${esc(t.text)}</div><div class="out md">${md(t.translation)}</div><div class="acts"><button class="link-btn" data-trhide="${t.id}">${t.hidden ? T('显示') : T('隐藏')}</button><button class="link-btn" data-trdel="${t.id}">${T('删除')}</button></div></div>`).join('') : ''}
      </div>
      <div class="lang-sec"><a class="link-btn" href="/vocab.html">${T('打开生词本')} ${icon('arrow-right', { size: 13 })}</a></div>` : ''}`
  }

  function bindLangPanel(panel) {
    panel.onchange = async e => {
      if (e.target.id === 'lgBook') {
        L.info = { ...L.info, ...(await api(`${base}/lang`, { method: 'PUT', body: { language: e.target.value } })) }
        applyGlosses(); renderPanel()
      }
      if (e.target.id === 'lgGloss') {
        glossOn = e.target.checked
        try { localStorage.setItem('moread.glosses', glossOn ? '1' : '0') } catch {}
        applyGlosses()
      }
    }
    panel.onclick = async e => {
      const t = e.target
      if (t.id === 'lgAsk') {
        const r = await api(`${base}/glosses/request`, { method: 'POST', body: { section: sectionNow() } })
        L.waiting.set('gloss', r.offline ? r.message : r.queued ? TA('Claude 不在线，已留言，下次在终端说话时会看到。') : TA('已请 Claude 挑词，稍等…'))
        return renderPanel()
      }
      if (t.id === 'lgClear') { await api(`${base}/glosses/${sectionNow()}`, { method: 'DELETE' }); return }
      const gw = t.closest('[data-glword]')
      if (gw) return lookup({ text: gw.dataset.glword, rect: gw.getBoundingClientRect(), context: '', section: sectionNow() }, gw.dataset.glword)
      const hide = t.closest('[data-trhide]')
      if (hide) { const tr = L.translations.find(x => x.id === hide.dataset.trhide); await api(`${base}/translations/${tr.id}`, { method: 'PATCH', body: { hidden: !tr.hidden } }); return }
      const del = t.closest('[data-trdel]')
      if (del) { await api(`${base}/translations/${del.dataset.trdel}`, { method: 'DELETE' }); return }
      const loc = t.closest('[data-trloc]')
      if (loc) { const tr = L.translations.find(x => x.id === loc.dataset.trloc); if (tr?.section != null) getViewer().locate(tr.section, tr.text.slice(0, 80)) }
    }
  }

  // ---------- 服务端推送 ----------

  onServerEvent(async e => {
    if (e.type !== 'lang') return
    if (e.what === 'dict' && cur && (e.bookId === id || !e.bookId)) {
      const was = cur
      const d = await api(`/api/lang/lookup?word=${encodeURIComponent(was.word)}&book=${id}`).catch(() => null)
      if (d && cur === was) { was.data = d; await autoAdd(was); was.status = ''; was.tab = d.results.length && !d.ai ? 0 : d.results.length; renderCard(); place(card, was.sel.rect); toast(TA('Claude 写好了词条')) }
    } else if (e.what === 'gloss' && e.bookId === id) {
      L.glosses = await api(`${base}/glosses`).catch(() => L.glosses)
      L.waiting.delete('gloss')
      applyGlosses()
      if (S.tab === 'lang') renderPanel()
      toast(isPdf ? TA('Claude 给这一页加了词下注释') : TA('Claude 给这一节加了词下注释'))
    } else if (e.what === 'translation' && e.bookId === id) {
      await refreshTranslations()
      L.pendingTr = null
      if (S.tab === 'lang') renderPanel()
      const t = L.translations.at(-1)
      if (t && !t.hidden && Date.now() - Date.parse(t.at) < 5000) toast(TA('Claude 翻译好了，在侧栏「外语」里'))
    } else if (e.what === 'vocab' && cur?.data) {
      // 生词本变化（可能来自 Claude 或另一个窗口）
      const d = await api(`/api/lang/lookup?word=${encodeURIComponent(cur.word)}&book=${id}`).catch(() => null)
      if (d && cur) { cur.data.vocab = d.vocab; renderCard() }
    }
  })

  applyGlosses()

  return {
    async refreshLanguage() {
      const info = await api(`${base}/lang`).catch(()=>null)
      if (!info || info.effective === L.info.effective) return
      L.info = info
      if (S.tab === 'lang') renderPanel()
    },
    active, buttons, act, onDblClick, onGlossClick, hideCard, renderLangPanel, bindLangPanel, applyGlosses,
    glossData: () => L.glosses, reload: async () => { L.glosses = await api(`${base}/glosses`).catch(() => ({})) },
  }
}
