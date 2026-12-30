// Loaded by test-mac-gui.mjs only in the disposable copy of the desktop pages.
;(async () => {
  const report = text => fetch(document.querySelector('script[data-observer]').dataset.observer, {
    method: 'POST', body: text, mode: 'no-cors',
  })
  const wait = async (label, check) => {
    for (let i = 0; i < 300; i++) {
      const result = await check()
      if (result) return result
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error('Timeout ' + label)
  }
  const $ = s => document.querySelector(s)
  try {
    if (location.pathname === '/') {
      await report('library')
      const files = new DataTransfer()
      files.items.add(new File(['第一章 海岸\n' + '港口的灯塔照着停泊的渔船。\n'.repeat(450)], '来信 甲.txt', { type: 'text/plain' }))
      const input = await wait('add files', () => $('#addFiles'))
      input.files = files.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      const card = await wait('book card', () => $('.book[data-id]'))
      await wait('parsed', async () => (await (await fetch('/api/books')).json()).books[0]?.sectionCount)
      await report('import')
      return $('.book[data-id]').click()
    }
    const view = await wait('text page', () => $('foliate-view')?.lastLocation?.range?.toString()?.trim() && $('foliate-view'))
    const position = () => view.lastLocation.range.toString().trim()
    const before = view.lastLocation.cfi
    await report('reader')
    $('.nav-zone.right').click()
    await wait('page turn', () => position() && view.lastLocation.cfi !== before)
    const id = new URLSearchParams(location.search).get('id')
    await wait('progress', async () => (await (await fetch('/api/books/' + id)).json()).progress?.fraction > 0)
    await report('turn')
    $('[data-tab=search]').click()
    const query = await wait('search field', () => $('#searchInput'))
    query.value = '灯塔'
    $('#searchForm').requestSubmit()
    await wait('match', () => $('.hit[data-hit] mark')?.textContent === '灯塔')
    await report('search')
  } catch (e) {
    await report('FAIL ' + e.message)
  }
})()
