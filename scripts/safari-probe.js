// Loaded only by test-safari.mjs on its disposable loopback origin.
// Exercise the real mobile pages in Safari. DOM actions don't simulate native gestures.
;(async () => {
  const step = async label => {
    const r = await fetch('/__probe', { method: 'POST', body: label })
    if (!r.ok) throw Error('Could not report ' + label)
    return r.text()
  }
  const get = async url => (await fetch(url, { cache: 'no-store' })).json()
  const wait = async (label, predicate) => {
    for (let i = 0; i < 200; i++) {
      const v = await predicate()
      if (v) return v
      await new Promise(r => setTimeout(r, 125))
    }
    throw Error('Timeout: ' + label)
  }
  const $ = selector => document.querySelector(selector)
  try {
    const { books } = await get('/api/books')
    const txt = books.find(b => b.format === 'txt')
    const pdf = books.find(b => b.format === 'pdf')
    const id = new URLSearchParams(location.search).get('id')
    const base = '/api/books/' + txt.id
    if (!id) {
      const card = await wait('library card', () => $('.bk[href*="' + txt.id + '"]'))
      if (document.documentElement.scrollWidth > innerWidth) throw Error('Library overflows')
      if (await step('library') === 'home')
        await wait('initial home module', () => document.documentElement.dataset.build === 'original')
      return card.click()
    }
    await wait('reader', () => $('#wait')?.hidden && window.moreadViewer?.())
    if (document.documentElement.scrollWidth > innerWidth) throw Error('Reader overflows')
    if (id === pdf.id) {
      await wait('PDF render', () => $('.pdfViewer .page canvas')?.width > 0 && $('#loc').textContent.includes('1 / 1'))
      // Keep the same Safari tab and browser state when moving to the native gesture test.
      const next = await step('pdf')
      if (next === 'home') location.href = '/m/'
      if (next === 'gestures') location.href = '/m/reader.html?id=' + txt.id + '&native=1'
      return
    }
    const view = await wait('EPUB text', () => $('foliate-view')?.lastLocation?.range?.toString()?.trim() && $('foliate-view'))
    if (sessionStorage.getItem('restore')) {
      await wait('restored position', () => parseInt($('#pct').textContent) > 0)
      await step('restored')
      location.href = '/m/reader.html?id=' + pdf.id
      return
    }
    await step('epub')
    const doc = view.renderer.getContents()[0].doc
    const walk = doc.createTreeWalker(doc.body, 4)
    for (let n; (n = walk.nextNode());) {
      const i = n.nodeValue.indexOf('信封上写着')
      if (i === -1) continue
      const range = doc.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + 9)
      doc.getSelection().removeAllRanges()
      doc.getSelection().addRange(range)
      break
    }
    const note = await wait('selection', () => $('#sel:not([hidden]) [data-act=note]'))
    note.click()
    const editor = await wait('note editor', () => $('.sheet .ask textarea'))
    editor.value = '昨天的日期'
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    $('.sheet .send').click()
    await wait('annotation saved', async () => (await get(base + '/annotations'))[0]?.note === editor.value)
    await step('annotation')
    await wait('dismiss note', () => $('#sheetWrap').hidden)
    // Safari can report a non-zero fraction for the opening page after a
    // selection. Wait for a distinct, committed page with room to turn back.
    const viewer = window.moreadViewer()
    await viewer.goToFraction(0.65)
    const later = await wait('progress saved', async () => {
      const p = (await get(base)).progress
      return p?.fraction > 0.4 && p.cfi && p.cfi === viewer.getPosition()?.cfi && p
    })
    await step('progress')
    // Return 503 for queued phone writes. Both a bookmark and an older page
    // must be handled in one reconnect without hiding the position choice.
    await step('disconnect')
    $('#mark').click()
    await wait('queued bookmark', () => JSON.parse(localStorage.getItem('m.outbox') || '[]').some(o => o.kind === 'bm+' && o.tried))
    if ((await get(base + '/knowledge')).bookmarks.length) throw Error('Unexpected bookmark')
    window.moreadKey(-1)
    await wait('previous page visible', () => viewer.getPosition()?.fraction < later.fraction)
    await wait('queued page', () => JSON.parse(localStorage.getItem('m.outbox') || '[]')
      .some(o => o.kind === 'pos' && o.body.fraction < later.fraction))
    // A desktop save has no phone ID or outbox operation number.
    const { section, fraction, cfi, label } = later
    const desktop = await fetch(base + '/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section, fraction, cfi, label, tocLabel: 'Desktop' }) })
    if (!(await desktop.json()).at) throw Error('Desktop position not saved')
    await step('reconnect')
    dispatchEvent(new Event('online'))
    await wait('bookmark replay', async () => (await get(base + '/knowledge')).bookmarks.length === 1)
    await step('bookmark')
    await wait('position replay', () => !JSON.parse(localStorage.getItem('m.outbox') || '[]').length)
    const jump = $('.m-toast button')
    if (!jump || !jump.parentElement.textContent.includes('Desktop')) throw Error('No jump after replay')
    if ((await get(base)).progress.cfi !== cfi) throw Error('Overwrote desktop page')
    jump.click()
    await wait('matching CFI', async () => {
      const p = (await get(base)).progress
      return p.by && p.cfi === cfi && window.moreadViewer().getPosition().cfi === cfi
    })
    await step('jump')
    sessionStorage.setItem('restore', 'yes')
    location.reload()
  } catch (e) {
    const pending = JSON.parse(localStorage.getItem('m.outbox') || '[]')
      .map(o => [o.kind, o.body?.fraction, o.tried])
    await step('FAIL ' + e.message + ' position=' + window.moreadViewer?.()?.getPosition()?.fraction +
      ' queue=' + JSON.stringify(pending))
  }
})()
