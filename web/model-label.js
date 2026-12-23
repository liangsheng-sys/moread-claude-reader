// 模型 id → 给人看的名字（1.7）。经典脚本，挂在 window.moreadModel：
//   label('claude-opus-5-5')            → 'Claude Opus 5.5'
//   label('gemini-4-hydrogen-medium')   → 'Gemini Hydrogen (Medium)'
//   short('claude-opus-5-5')            → 'Opus 5.5'（顶栏「Claude 在线 · Opus 5.5」用，和以前一样）
//   family(id)                          → 'Claude' | 'Gemini' | null
//   author(id)                          → 批注 / 回复 / 消息上伴读的名字：认得出模型就用它的家族，否则跟当前后端（旧数据没有 model）
// 认不出的 id 原样显示（太长就截断）。
;(() => {
  const MAXLEN = 28
  const cut = s => (s.length > MAXLEN ? s.slice(0, MAXLEN - 1) + '…' : s)
  const cap = s => s[0].toUpperCase() + s.slice(1)
  const LEVEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh' }

  // → { family, name } | null；name 是不带家族的部分
  function parse(id) {
    const s = String(id ?? '').trim().replace(/\[.*?\]$/, '').replace(/-\d{8}$/, '')
    if (!s) return null
    let m = s.match(/^claude-(opus|sonnet|haiku)-(\d+(?:-\d+)?)$/) ?? s.match(/^claude-(\d+(?:-\d+)?)-(opus|sonnet|haiku)$/)
    if (m) {
      const [fam, ver] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]]
      return { family: 'Claude', name: `${cap(fam)} ${ver.replace('-', '.')}` }
    }
    m = s.match(/^gemini-(?:\d+(?:\.\d+)?-)?([a-z]+)-(low|medium|high|xhigh)$/)
    if (m) return { family: 'Gemini', name: `${cap(m[1])} (${LEVEL[m[2]]})` }
    return null
  }
  const family = id => parse(id)?.family ?? (/^claude/i.test(String(id ?? '')) ? 'Claude' : /^gemini/i.test(String(id ?? '')) ? 'Gemini' : null)
  window.moreadModel = {
    parse,
    family,
    label: id => { const p = parse(id); return p ? `${p.family} ${p.name}` : cut(String(id ?? '')) },
    short: id => { const p = parse(id); return p ? p.name : cut(String(id ?? '')) },
    author: id => family(id) ?? window.moreadAi?.name?.() ?? 'Claude',
  }
})()
