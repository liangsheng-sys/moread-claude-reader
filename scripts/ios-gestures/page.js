// Test copy only. Observe Safari's own selection, never create a selection for the gesture test.
;(async () => {
  const $ = s => document.querySelector(s)
  const signal = (action, point) => fetch('/__gesture', {
    method: 'POST', body: JSON.stringify({ action, ...point }), keepalive: true,
  })
  const wait = async (label, check, attempts = 400) => {
    for (let i = 0; i < attempts; i++) {
      const v = await check()
      if (v) return v
      await new Promise(r => setTimeout(r, 150))
    }
    throw Error('Timeout ' + label)
  }
  const view = () => $('foliate-view')?.renderer?.getContents()[0]?.doc
  const point = (x, y) => ({ x, y, width: innerWidth, height: innerHeight })
  const stable = () => new Promise(r => setTimeout(r, 1000))
  try {
    await wait('book', () => $('#wait')?.hidden && view()?.body?.innerText.includes('信封'))
    await signal('rotate')
    await wait('rotate', () => innerWidth > innerHeight, 2400)
    await stable()
    const bounds = $('#rd').getBoundingClientRect()
    const inset = name => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-' + name))
    if (document.documentElement.scrollWidth > innerWidth || bounds.left < inset('l') || bounds.right > innerWidth - inset('r'))
      throw Error('Landscape unsafe')
    await signal('landscape', { left: bounds.left, right: innerWidth - bounds.right })
    await wait('portrait', () => innerWidth < innerHeight)
    await stable()
    const hidden = new Promise(resolve => {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          navigator.sendBeacon('/__gesture', JSON.stringify({ action: 'hidden' }))
          resolve()
        }
      }, { once: true })
    })
    await signal('portrait')
    await hidden
    await wait('foreground', () => !document.hidden)
    await stable()
    const doc = view()
    const frame = doc.defaultView.frameElement.getBoundingClientRect()
    const walker = doc.createTreeWalker(doc.body, 4)
    let word
    for (let n; (n = walker.nextNode());) {
      const i = n.nodeValue.indexOf('信封')
      if (i < 0) continue
      const range = doc.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + 2)
      const rect = range.getBoundingClientRect()
      const x = frame.left + rect.left + rect.width / 2
      const y = frame.top + rect.top + rect.height / 2
      if (x > 0 && x < innerWidth && y > innerHeight * 0.35 && y < innerHeight * 0.6) {
        word = point(x, y)
        break
      }
    }
    if (!word) throw Error('No visible word')
    await signal('press', word)
    const btn = await wait('native selection', () => !doc.getSelection().isCollapsed && $('#sel:not([hidden]) [data-color]'))
    const r = btn.getBoundingClientRect()
    await signal('highlight', point(r.left + r.width / 2, r.top + r.height / 2))
    const id = new URLSearchParams(location.search).get('id')
    await wait('saved highlight', async () => {
      const list = await (await fetch('/api/books/' + id + '/annotations')).json()
      return list.length === 2 && list.some(a => !a.note && a.quote.trim())
    })
    await signal('done')
  } catch (e) {
    await signal('FAIL ' + e.message)
  }
})()
