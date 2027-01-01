import { icon } from '/icons.js'

// 不写进批注或发给伴读。手机离线新建的划线在补发后会换编号。
export function replyDrafts(bookId, resolve = id => id) {
  const key = 'moread.replyDrafts.' + bookId
  const map = new Map()
  try {
    for (const [id, text] of JSON.parse(sessionStorage.getItem(key) || '[]'))
      if (typeof id === 'string' && typeof text === 'string') map.set(id, text)
  } catch {}
  function save() {
    try {
      if (map.size) sessionStorage.setItem(key, JSON.stringify([...map]))
      else sessionStorage.removeItem(key)
    } catch {}
  }
  function remap() {
    for (const [id, text] of map) {
      if (!id.startsWith('tmp-')) continue
      const next = resolve(id)
      if (next === id) continue
      map.delete(id)
      if (!map.has(next)) map.set(next, text)
      save()
    }
  }
  remap()
  return {
    remap,
    get: id => map.get(id) ?? '',
    set(id, text) {
      if (text.trim()) map.set(id, text)
      else map.delete(id)
      save()
    },
  }
}

// 按原文下标截取片段。只折叠全角 ASCII，避免兼容字符展开后下标错位。
const fold = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
function matcher(q) {
  const parts = fold(q).split(/\s+/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(parts.join('\\s+'), 'iu')
}
function snippet(text, match, esc) {
  const at = match?.index ?? 0, end = at + (match?.[0].length ?? 0)
  const left = Math.max(0, at - 32), right = end + 68
  return (left ? '…' : '') + esc(text.slice(left, at)) +
    (match ? `<mark class="ann-mark">${esc(text.slice(at, end))}</mark>` : '') +
    esc(text.slice(end, right)) + (right < text.length ? '…' : '')
}

export function annotationList({ body, redraw, drafts, esc, name, fmtTime }) {
  const bar = document.createElement('div')
  bar.className = 'ann-tools'
  bar.hidden = true
  body.before(bar)
  bar.innerHTML = `<label>${icon('search', { size: 15 })}<input type="search" placeholder="${T('查找原文、批注和回复')}" aria-label="${T('查找原文、批注和回复')}"></label>
    <span aria-live="polite"></span>
    <select aria-label="${T('批注视图')}"><option value="book">${T('书中顺序')}</option><option value="recent">${T('最近回复')}</option><option value="draft">${T('回复草稿')}</option></select>`
  const input = bar.querySelector('input'), select = bar.querySelector('select')
  const hits = new Map()
  let query = ''
  function change() {
    query = input.value.trim()
    redraw()
    body.scrollTop = 0
  }
  input.oninput = e => { if (!e.isComposing) change() }
  input.oncompositionend = change
  select.onchange = change

  function filter(items) {
    bar.hidden = false
    hits.clear()
    const mode = select.value
    const re = query && matcher(query)
    const list = items.filter(a => {
      if (mode === 'recent' && !a.replies.length) return false
      if (mode === 'draft' && !drafts.get(a.id)) return false
      if (!re) return true
      const check = (field, text, label) => {
        const match = text && re.exec(fold(text))
        if (!match) return false
        hits.set(a.id, { field, text, label, match, re })
        return true
      }
      if (mode === 'draft' && check('draft', drafts.get(a.id), T('回复草稿'))) return true
      for (let i = a.replies.length - 1; i >= 0; i--) {
        const r = a.replies[i]
        if (check(i, r.text, name(r.author, r))) return true
      }
      return check('note', a.note, T('批注')) || check('quote', a.quote, T('原文'))
    })
    if (mode === 'recent') list.sort((a, b) => (b.replies.at(-1).at ?? '').localeCompare(a.replies.at(-1).at ?? ''))
    else list.sort((a, b) => a.section - b.section)
    bar.querySelector('span').textContent = T('{n} 条', { n: list.length })
    return list
  }

  function preview(a) {
    const hit = hits.get(a.id)
    const last = a.replies.at(-1)
    const draft = drafts.get(a.id)
    if (hit) return `<div class="ann-preview"><b>${esc(hit.label)}</b> · ${snippet(hit.text, hit.match, esc)}</div>`
    if (draft && select.value !== 'recent') return `<div class="ann-preview"><b>${T('回复草稿')}</b> · ${snippet(draft, null, esc)}</div>`
    if (last && select.value === 'recent') return `<div class="ann-preview"><b>${esc(name(last.author, last))}</b> · ${esc(fmtTime(last.at))}<br>${snippet(last.text || T('图片'), null, esc)}</div>`
    return ''
  }
  function target(a) {
    return hits.get(a.id) ?? (select.value === 'recent' ? { field: a.replies.length - 1 }
      : select.value === 'draft' ? { field: 'draft' } : null)
  }
  return {
    filter, preview, target,
    hide() { bar.hidden = true },
    reset() { input.value = query = ''; select.value = 'book' },
    get active() { return !!query || select.value !== 'book' },
    get empty() {
      if (query) return T('没有匹配的批注或回复')
      if (select.value === 'recent') return T('这里还没有回复')
      if (select.value === 'draft') return T('这里没有未发送的回复草稿')
      return ''
    },
  }
}

// 先选中对应的那条回复，再在渲染后的文字节点里找词，不拆开 Markdown 链接。
export function revealMatch(container, root, hit, scroll = true) {
  if (!hit || !root || (hit.field === 'draft' && container === root)) return
  const { field, re } = hit
  const row = typeof field === 'number' ? root.querySelectorAll('[data-ann-reply]')[field]
    : root.querySelector({ quote: '.quote, .q', note: '[data-ann-note]', draft: 'textarea' }[field])
  if (!row) return
  let target = row
  if (re) {
    const walker = document.createTreeWalker(row.querySelector('.md') ?? row, NodeFilter.SHOW_TEXT)
    for (let node; (node = walker.nextNode());) {
      const match = re.exec(fold(node.data))
      if (!match) continue
      const range = document.createRange()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      target = document.createElement('mark')
      target.className = 'ann-mark'
      range.surroundContents(target)
      break
    }
  }
  if (scroll) container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 28
}

// 电脑弹窗和手机详情的内容都会被推送重绘。读旧回复时留在原处，跟到末尾时从新回复的开头读。
export function threadPosition(body, button) {
  const top = body.scrollTop
  const follow = body.scrollHeight - body.clientHeight - top < 48
  const count = body.querySelectorAll('[data-ann-reply]').length
  return { top, follow, count, unread: !follow && button?.classList.contains('fresh') }
}

export function positionThread(body, head, previous, hit) {
  const rows = body.querySelectorAll('[data-ann-reply]')
  const firstNew = previous && rows[previous.count]
  if (rows.length) {
    const button = document.createElement('button')
    button.className = 'ann-latest'
    const unread = previous?.unread || (firstNew && !previous.follow)
    button.textContent = unread ? T('新消息 ↓') : T('最新 ↓')
    if (unread) button.classList.add('fresh')
    button.onclick = () => {
      revealMatch(body, body, { field: rows.length - 1 })
      button.classList.remove('fresh')
      button.textContent = T('最新 ↓')
    }
    const close = head.querySelector('[data-close-pin]')
    head.insertBefore(button, close)
  }
  revealMatch(body, body, hit, !previous)
  if (!previous) return
  if (!previous.follow) body.scrollTop = previous.top
  else if (firstNew) revealMatch(body, body, { field: previous.count })
  else body.scrollTop = body.scrollHeight
}
