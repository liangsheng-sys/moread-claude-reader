// 解析浏览器导出的收藏夹（Netscape Bookmark 格式：Chrome / Edge / Firefox / Safari 通用）。
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const unent = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    try { return String.fromCodePoint(cp) } catch { return m }
  }
  return ENT[e.toLowerCase()] ?? m
})
const attr = (s, name) => {
  const m = new RegExp(String.raw`\b${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'i').exec(s)
  return m ? unent(m[1] ?? m[2] ?? m[3]) : null
}
const plain = s => unent(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

/** @returns {{ folders: { path: string[], links: { title: string, url: string, addDate: string | null }[] }[] }} */
export function parseBookmarks(html) {
  const re = /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b([^>]*)>([\s\S]*?)<\/a>|<dl\b|<\/dl>/gi
  const stack = []        // 每层 <DL> 对应的文件夹名（顶层无名的 DL 记 null）
  let pending = null      // 刚读到、等着下一个 <DL> 的文件夹名
  const folders = new Map()
  let m
  while ((m = re.exec(html))) {
    const tag = m[0].slice(0, 3).toLowerCase()
    if (tag === '<h3') pending = plain(m[1]) || '未命名文件夹'
    else if (tag === '<dl') { stack.push(pending); pending = null }
    else if (tag === '</d') stack.pop()
    else {
      const href = attr(m[2], 'href')?.trim()
      if (!href || !/^https?:\/\//i.test(href)) continue
      try { new URL(href) } catch { continue }
      const path = stack.filter(Boolean)
      const key = JSON.stringify(path)
      if (!folders.has(key)) folders.set(key, { path, links: [] })
      const t = Number(attr(m[2], 'add_date'))
      folders.get(key).links.push({
        title: plain(m[3]) || href,
        url: href,
        addDate: t > 0 ? new Date((t > 1e12 ? t / 1000 : t) * 1000).toISOString() : null,
      })
    }
  }
  return { folders: [...folders.values()] }
}
