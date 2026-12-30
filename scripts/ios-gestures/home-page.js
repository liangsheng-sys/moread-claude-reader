// Test-only instrumentation. Safari and its installed web app need not share storage.
;(async () => {
  const signal = (action, details) => fetch('/__gesture', {
    method: 'POST', body: JSON.stringify({ action, ...details }),
  })
  const wait = async (label, predicate) => {
    for (let i = 0; i < 240; ++i) {
      const value = await predicate()
      if (value) return value
      await new Promise(r => setTimeout(r, 150))
    }
    throw Error('Timeout ' + label)
  }
  try {
    const { rehearsal, action, id, cfi } = await (await fetch('/__gesture')).json()
    const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
    const base = '/api/books/' + id
    const get = async url => (await fetch(url, { cache: 'no-store' })).json()
    if (location.pathname === '/m/') {
      const card = await wait('book card', () => document.querySelector('.bk[href*="' + id + '"]'))
      await wait('updated home module', () => document.documentElement.dataset.build === 'updated')
      if (action === 'starting') {
        await signal('share', { standalone, version: 'updated' })
        return
      }
      if (action !== 'share') return
      if (!standalone && !rehearsal) return // Safari may also restore its tab.
      await wait('visible library', () => !document.hidden)
      const saved = (await get(base)).progress
      if (!cfi || saved.cfi !== cfi) throw Error('Safari progress missing')
      await signal('library', { standalone, version: 'updated' })
      card.click()
      return
    }
    if (!standalone && !rehearsal) throw Error('Reader left standalone window')
    if (new URLSearchParams(location.search).get('id') !== id) throw Error('Different book')
    const view = await wait('reader', () => {
      const v = document.querySelector('foliate-view')
      return v?.lastLocation?.range?.toString().trim() && window.moreadViewer?.() && v
    })
    // The web app can fit more lines than Safari. Check that the previously
    // saved start point is inside the visible page after repagination.
    await wait('saved text on screen', () => {
      const visible = view.lastLocation.range
      const saved = view.resolveCFI(cfi).anchor(visible.startContainer.ownerDocument)
      return visible.comparePoint(saved.startContainer, saved.startOffset) === 0
    })
    if ((await get(base + '/annotations')).length !== 1 ||
        (await get(base + '/knowledge')).bookmarks.length !== 1) throw Error('Missing notes or bookmarks')
    const opened = window.moreadViewer().getPosition()
    await window.moreadViewer().goToFraction(0)
    const progress = await wait('new progress', async () => {
      const p = (await get(base)).progress
      return p?.cfi && p.cfi !== cfi && p.cfi !== opened.cfi && p.fraction < opened.fraction && p.cfi === window.moreadViewer().getPosition()?.cfi && p
    })
    await signal('done', { standalone, fraction: progress.fraction })
  } catch (e) {
    await signal('FAIL ' + e.message)
  }
})()
