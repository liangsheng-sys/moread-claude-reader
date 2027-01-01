// 电脑侧栏和手机面板共用。搜索整本书的对话，渲染时只展开命中附近的消息。
import { icon } from '/icons.js'

const batch = 60
const plain = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const index = new WeakMap()
function searchable(m) {
  if (!index.has(m)) index.set(m, plain([m.text, m.quote, m.persona?.name, m.participant?.name].join(' ')))
  return index.get(m)
}

// 只在渲染好的正文和引文的文字节点中标记，避免改写链接、图片和 Markdown 标签。
function markMatch(hit, term) {
  const walker = document.createTreeWalker(hit, NodeFilter.SHOW_TEXT)
  for (let node; (node = walker.nextNode());) {
    if (!node.parentElement.closest('.md, .quote, .q, .who, .bub-who')) continue
    const at = node.data.toLowerCase().indexOf(term)
    if (at < 0 || at + term.length > node.length) continue
    const range = document.createRange()
    range.setStart(node, at)
    range.setEnd(node, at + term.length)
    const mark = document.createElement('mark')
    mark.className = 'chat-match'
    range.surroundContents(mark)
    return mark
  }
}

export function chatHistory(body, messages, redraw) {
  const bar = document.createElement('div')
  bar.className = 'chat-tools'
  bar.hidden = true
  body.before(bar)
  bar.innerHTML = `<label>${icon('search', { size: 15 })}<input type="search" placeholder="${T('查找对话和引文')}" aria-label="${T('查找对话和引文')}"></label>
    <span aria-live="polite"></span>
    <button data-prev aria-label="${T('上一条匹配')}">${icon('chevron-up')}</button>
    <button data-next aria-label="${T('下一条匹配')}">${icon('chevron-down')}</button>
    <button data-latest></button>`
  const input = bar.querySelector('input'), count = bar.querySelector('span')
  const prev = bar.querySelector('[data-prev]'), next = bar.querySelector('[data-next]')
  const latest = bar.querySelector('[data-latest]')
  let start = 0, end = null, selected, lastId, unread = false
  let query = '', hits = [], mounted = false, savedTop = 0, following = true
  let previousHtml, move
  const nearEnd = () => end == null && body.scrollHeight - body.scrollTop - body.clientHeight < 48
  const row = i => body.querySelector(`[data-chat-row="${i}"]`)
  const offset = el => el.getBoundingClientRect().top - body.getBoundingClientRect().top

  function controls() {
    const n = hits.findIndex(i => messages()[i]?.id === selected)
    count.textContent = query ? (hits.length ? `${n+1}/${hits.length}` : T('无匹配')) : ''
    prev.hidden = next.hidden = hits.length < 2
    latest.hidden = following && !query && !unread
    latest.classList.toggle('fresh', unread)
    latest.textContent = unread ? T('新消息 ↓') : T('最新 ↓')
  }
  function remember() {
    if (!mounted || !body.clientHeight) return
    savedTop = body.scrollTop
    const wasFollowing = following
    following = nearEnd() && !query
    if (following) unread = false
    if (following !== wasFollowing) controls()
  }
  body.addEventListener('scroll', remember, { passive: true })
  // 侧栏在专注模式下可能从一开始就是折叠的，展开后才有可用高度。
  new ResizeObserver(() => {
    if (mounted && following && body.clientHeight) body.scrollTop = body.scrollHeight
  }).observe(body)
  function choose(i) {
    const list = messages()
    selected = list[i].id
    start = Math.max(0, Math.min(i - batch / 2, list.length - batch))
    end = start + batch < list.length ? start + batch : null
    move = { target: i }
    redraw()
  }
  function step(dir) {
    if (!hits.length) return
    const n = hits.findIndex(i => messages()[i]?.id === selected)
    choose(hits[(n + dir + hits.length) % hits.length])
  }
  function search() {
    const q = plain(input.value)
    if (q === query) return
    query = q
    hits = query ? find(messages()) : []
    if (hits.length) choose(hits.at(-1))
    else { selected = undefined; redraw() }
  }
  function find(list) {
    const matches = []
    list.forEach((m, i) => { if (searchable(m).includes(query)) matches.push(i) })
    return matches
  }
  input.oninput = e => { if (!e.isComposing) search() }
  input.oncompositionend = search
  input.onkeydown = e => {
    if (e.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
    if (e.key === 'Escape') { e.stopPropagation(); input.value = ''; search() }
  }
  prev.onclick = () => step(-1)
  next.onclick = () => step(1)
  function toLatest() {
    input.value = query = ''
    hits = []; selected = undefined
    following = true; unread = false
    move = { bottom: true }
    if (mounted) redraw()
  }
  latest.onclick = toLatest
  body.addEventListener('click', e => {
    const button = e.target.closest('[data-chat-more]')
    if (!mounted || !button) return
    const older = button.dataset.chatMore === 'before'
    const anchor = older ? start : end - 1
    move = { anchor, y: offset(row(anchor)) }
    if (older) start = Math.max(0, start - batch)
    else end = end + batch < messages().length ? end + batch : null
    redraw()
  })
  function hide() {
    remember()
    bar.hidden = true
    mounted = false
    previousHtml = undefined
  }
  function render(makeHtml) {
    const list = messages()
    const arrived = lastId != null && lastId !== list.at(-1)?.id
    if (mounted && !move && body.clientHeight) {
      savedTop = body.scrollTop
      following = nearEnd() && !query
    }
    if (start >= list.length || move?.bottom || (!mounted && following)) {
      start = Math.max(0, list.length - batch)
      end = null
    }
    if (end != null && end >= list.length) end = null
    if (query && move?.target == null) {
      hits = find(list)
      if (!hits.some(i => list[i].id === selected)) selected = list[hits.at(-1)]?.id
    }
    if (arrived && !following) unread = true
    const firstNew = arrived && mounted && following ? list.findIndex(m => m.id === lastId) + 1 : 0
    lastId = list.at(-1)?.id
    mounted = true
    bar.hidden = false
    const html = (start ? `<button class="chat-more" data-chat-more="before">${T('查看更早的消息')}</button>` : '') +
      makeHtml(list.slice(start, end ?? undefined), start, end == null) +
      (end != null ? `<button class="chat-more" data-chat-more="after">${T('查看后面的消息')}</button>` : '')
    if (html !== previousHtml) body.innerHTML = html
    previousHtml = html
    const old = body.querySelector('.chat-hit')
    const hit = selected && row(list.findIndex(m => m.id === selected))
    if (old !== hit || move?.target != null) {
      const mark = old?.querySelector('.chat-match')
      if (mark) {
        const parent = mark.parentNode
        mark.replaceWith(mark.textContent)
        parent.normalize()
      }
      old?.classList.remove('chat-hit')
      if (hit) {
        hit.classList.add('chat-hit')
        markMatch(hit, query)
      }
    }
    if (move?.target != null && hit) {
      const focus = hit.offsetHeight > body.clientHeight ? hit.querySelector('.chat-match') ?? hit : hit
      body.scrollTop += offset(focus) - Math.max(8, (body.clientHeight - focus.offsetHeight) / 2)
    } else if (move?.anchor != null) {
      body.scrollTop += offset(row(move.anchor)) - move.y
    } else if (following) {
      // 长回复从第一行开始读，不把开头卷出屏幕。
      const first = firstNew && row(firstNew)
      if (first) body.scrollTop += offset(first) - 12
      else body.scrollTop = body.scrollHeight
    } else body.scrollTop = savedTop
    move = null
    remember()
    controls()
  }
  return { render, hide, toLatest }
}

// 只留在本标签页，刷新后还能继续写。存储被禁用时退回内存。
export function chatDraft(bookId) {
  const key = 'moread.chatDraft.' + bookId
  let value = { text: '', cite: null }
  try {
    const data = JSON.parse(sessionStorage.getItem(key))
    if (typeof data?.text === 'string') value = data
  } catch {}
  return {
    get: () => value,
    save(text, cite = null) {
      value = { text, cite }
      try {
        if (text || cite) sessionStorage.setItem(key, JSON.stringify(value))
        else sessionStorage.removeItem(key)
      } catch {}
    },
  }
}

export function sourceLinks(m, i, where, esc, comic) {
  if (!Number.isInteger(m.section)) return ''
  const page = `<button class="chat-source" data-chat-source="${i}" ${comic ? 'data-comic-msg="' + esc(m.id) + '"' : ''}>${esc(where(m.section))} ↗</button>`
  const follow = m.quote ? ` · <button class="chat-source" data-follow="${i}">${T('继续追问')}</button>` : ''
  return ' · ' + page + follow
}

export function openSource(viewer, m, comic) {
  if (comic) return viewer.goToAnn(m)
  return viewer.locate(m.section, m.quote, undefined, m.cfi)
}
