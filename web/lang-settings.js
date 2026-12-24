import { icon } from '/icons.js'
// 设置页「读外文书」一节：词典目录与已装词典（启用 / 排序）、译文目标语言、查词与词条的开关。
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const api = (url, body) => fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json())
const root = document.getElementById('langRoot')
let d = await api('/api/lang/settings')

const sw = (key, on) => `<label class="switch"><input type="checkbox" data-lang="${key}"${on ? ' checked' : ''}><span></span></label>`
const row = (label, hint, control) => `<div class="row"><div class="label">${label}${hint ? `<small>${hint}</small>` : ''}</div>${control}</div>`
// 译文目标语言的名字：服务端给的是各语言自称（简体中文 / English / 日本語…），按界面语言显示
const targetName = (code, v) => ({ 'zh-Hans': T('简体中文'), 'zh-Hant': T('繁體中文'), en: T('English'), ja: T('日本語'), ko: T('한국어'), fr: T('Français'), de: T('Deutsch'), es: T('Español') })[code] ?? v
const fmt = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? Math.round(n / 1e6) + ' MB' : Math.round(n / 1e3) + ' KB'

function render() {
  const s = d.settings
  root.innerHTML = `<section id="s-foreign">
    <h2>${T('读外文书')}</h2>
    <div class="desc">${TA('给读英文等外文书用：选中 / 双击单词查词，生词本，Claude 帮忙写词条、词下注释和段落翻译。每本书的「学习语言」在阅读器侧栏「外语」里设置，读中文书时这些都不会出现。')}</div>
    ${row(T('译文目标语言'), T('词条、注释、翻译都用这种语言写；默认简体中文'), `<select data-lang="targetLang">${Object.entries(d.targets).map(([k, v]) => `<option value="${k}"${s.targetLang === k ? ' selected' : ''}>${esc(targetName(k, v))}</option>`).join('')}</select>`)}
    ${row(T('双击单词查词'), T('关掉后，只能选中文字再点工具条上的「查词」'), sw('dblClick', s.dblClick))}
    ${row(TA('查不到时请 Claude 写词条'), TA('本地词典没有这个词时，卡片上出现「请 Claude 写一条」；需要伴读模式在线'), sw('aiFallback', s.aiFallback))}
    ${row(TA('默认显示词下注释'), TA('Claude 给某一节挑的生词释义，显示在词的下方（仅 EPUB）；阅读器里可单独开关'), sw('glosses', s.glosses))}
    ${row(T('查过的词自动进生词本'), T('外文书里查词后自动加入，带上出处原句；生词本里标「自动」，可单独筛选。已在生词本里的不重复加'), sw('autoVocab', s.autoVocab))}
    ${row(TA('我的外语水平'), TA('写给 Claude 挑生词时参考，比如「大学英语四级」「读得懂新闻但小说吃力」'), `<input type="text" data-lang="glossLevel" value="${esc(s.glossLevel)}" style="width:240px" placeholder="${TA('留空 = 中级学习者')}">`)}
    <div class="row"><div class="label">${T('词典目录')}<small>${T('把 .mdx 词典连同同名的 .mdd、.css 放进去（可以一本词典一个文件夹）。下面是目前的位置，改位置就在这里填新路径。')}</small></div></div>
    <div class="row sub"><input type="text" id="dictDir" value="${esc(s.dictionaryDir || d.dictionaryDir)}" style="flex:1"><button class="btn" id="dictSave">${T('保存')}</button><button class="btn" id="dictOpen">${T('打开文件夹')}</button><button class="btn" id="dictRescan">${T('重新扫描')}</button></div>
    <div id="dictList">${d.dictionaries.length ? d.dictionaries.map((x, i) => `<div class="row sub dict-row${x.enabled ? '' : ' dim'}" data-dict="${x.id}" draggable="true">
        <span class="grip" title="${T('拖动排序')}">⠿</span>
        <div class="label" data-no-i18n>${esc(x.title)}<small>${esc(x.relative)} · ${fmt(x.size)}${x.resources ? ` · ${T('{n} 个资源包（图片 / 样式）', { n: x.resources })}` : ''}${x.css ? ` · ${T('带样式表')}` : ''}${x.error ? ` · <span style="color:var(--me)">${T('读不了：{error}', { error: esc(x.error) })}</span>` : ''}</small></div>
        <button class="icon-btn" data-up="${x.id}" title="${T('上移')}"${i === 0 ? ' disabled' : ''}>${icon('arrow-up', { size: 14 })}</button><button class="icon-btn" data-down="${x.id}" title="${T('下移')}"${i === d.dictionaries.length - 1 ? ' disabled' : ''}>${icon('arrow-down', { size: 14 })}</button>
        <label class="switch"><input type="checkbox" data-dictsw="${x.id}"${x.enabled ? ' checked' : ''}${x.error ? ' disabled' : ''}><span></span></label></div>`).join('') : `<div class="foot">${T('这个目录里还没有 .mdx 词典。')}</div>`}</div>
    <div class="foot">${T('拖动左边的 ⠿ 排序，靠前的先显示。词形会自动还原（英文的复数、过去式、进行时等）。词条里的脚本不会运行，样式只在词典卡片里生效。')}</div>
  </section>`
}

const save = async patch => { d = await api('/api/lang/settings', patch); render() }
root.addEventListener('change', async e => {
  const t = e.target
  if (t.dataset.lang) return save({ [t.dataset.lang]: t.type === 'checkbox' ? t.checked : t.value })
  if (t.dataset.dictsw) {
    const off = new Set(d.settings.dictDisabled)
    t.checked ? off.delete(t.dataset.dictsw) : off.add(t.dataset.dictsw)
    save({ dictDisabled: [...off] })
  }
})
root.addEventListener('click', async e => {
  const t = e.target
  if (t.id === 'dictOpen') return api('/api/lang/dicts/open', {})
  if (t.id === 'dictRescan') { d = await api('/api/lang/dicts/rescan', {}); return render() }
  if (t.id === 'dictSave') {
    // 填的就是默认目录（或留空）时存空值，以后默认目录变了也跟着走；否则存填的路径
    const v = document.getElementById('dictDir').value.trim()
    const same = (a, b) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()
    return save({ dictionaryDir: !v || same(v, d.defaultDictionaryDir) ? '' : v })
  }
  const mv = t.closest('[data-up],[data-down]')
  if (mv) {
    const ids = d.dictionaries.map(x => x.id)
    const id = mv.dataset.up ?? mv.dataset.down, i = ids.indexOf(id), j = mv.dataset.up ? i - 1 : i + 1
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    save({ dictOrder: ids })
  }
})
// 拖动排序：拖起整行，放到别的行上半部分 = 插在它前面，下半部分 = 插在它后面
let dragId = null
const clearMarks = () => root.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'))
root.addEventListener('dragstart', e => {
  const r = e.target.closest?.('.dict-row')
  if (!r) return
  dragId = r.dataset.dict
  r.classList.add('dragging')
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', dragId)
})
root.addEventListener('dragover', e => {
  const r = e.target.closest?.('.dict-row')
  if (!dragId || !r) return
  e.preventDefault()
  clearMarks()
  if (r.dataset.dict === dragId) return
  const { top, height } = r.getBoundingClientRect()
  r.classList.add(e.clientY < top + height / 2 ? 'drop-before' : 'drop-after')
})
root.addEventListener('drop', e => {
  const r = e.target.closest?.('.dict-row')
  if (!dragId || !r) return
  e.preventDefault()
  const after = r.classList.contains('drop-after'), target = r.dataset.dict
  clearMarks()
  if (target === dragId) return
  const ids = d.dictionaries.map(x => x.id).filter(x => x !== dragId)
  ids.splice(ids.indexOf(target) + (after ? 1 : 0), 0, dragId)
  dragId = null
  save({ dictOrder: ids })
})
root.addEventListener('dragend', () => { dragId = null; clearMarks(); root.querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging')) })
render()
