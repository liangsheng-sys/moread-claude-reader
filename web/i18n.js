// 界面语言。同步脚本，每个页面在 <head> 里紧跟 theme.js 加载，页面自己的脚本运行前词典就已经在了。
//
// 写法（gettext 式，简体中文原文就是键）：
//   T('书库')                                  → 当前语言的译文，没有译文时原样返回中文
//   T('已从 {from} 更新到 {to}', { from, to })  → 占位符用 {名字}，不要在 T() 里拼 ${}，否则提取不到
//   T('{n} 本书', { n })                        → 译文可以写成 { "one": "{n} book", "other": "{n} books" }，按 n 选单复数
// 页面里写死在 HTML 的文字（不是脚本拼出来的）不用改：加载完会按原文自动替换（文字节点和 title / placeholder / aria-label / alt）。
// 书的内容、用户和 Claude 写的字放在 data-no-i18n 的元素里，不参与替换。
// 词典：web/locales/<语言>.json，服务端以 /locales/<语言>.js 提供（server/i18n.js）。检查漏译：node scripts/i18n-check.mjs
// 语言选择存 localStorage（moread.lang：auto 或具体语言），auto 按浏览器语言；解析出的语言报给服务端，服务端的提示文字和 Claude 的回复语言跟着它。
;(() => {
  const SUPPORTED = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']
  const NAMES = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' }   // i18n-ignore 各语言的自称
  const match = l => {
    l = String(l ?? '').toLowerCase()
    if (l.startsWith('zh')) return /tw|hk|mo|hant/.test(l) ? 'zh-TW' : 'zh-CN'
    return ['en', 'ja', 'ko'].find(s => l.startsWith(s)) ?? null
  }
  const pref = () => { try { return localStorage.getItem('moread.lang') || 'auto' } catch { return 'auto' } }
  const resolve = p => SUPPORTED.includes(p) ? p : ((navigator.languages ?? [navigator.language]).map(match).find(Boolean) ?? 'en')
  const lang = resolve(pref())
  document.documentElement.lang = lang

  let plural
  try { plural = new Intl.PluralRules(lang) } catch { plural = { select: n => (n === 1 ? 'one' : 'other') } }
  const dict = () => window.MOREAD_DICT ?? {}

  /** 翻译。s 是简体中文原文；vars 填 {占位符}；词典里的值为对象时按 vars.n 选单复数 */
  // 同一个词在不同地方要译成不同的话时，键后面加〔语境〕：T('笔记〔划线并写批注〕')。中文界面和没有译文时去掉〔…〕显示
  const bare = s => s.replace(/〔[^〕]*〕$/, '')
  // 伴读后端换名字（1.7）：指伴读的地方在 Gemini 后端时叫「Gemini」。写 TA('…') 而不是 T('…')：原文和词典不变，译好的文字里的「Claude」运行时换掉。
  // 不换：「Claude Code」（程序本身）、「和Claude一起读」（启动器 / 文件名，各语言的译法也认）。名字存在 localStorage（moread.ai），页面一加载就能同步用；
  // 当前该用哪个，由 /api/status 的 ai 字段告诉（只取设置里的 companion.backend）（moreadAi.sync）。写死在 HTML 里的文字给元素加 data-ai。
  const aiKey = () => { try { return localStorage.getItem('moread.ai') === 'agy' ? 'agy' : 'claude' } catch { return 'claude' } }
  const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let launchRe
  const launchName = () => {
    if (launchRe) return launchRe
    const base = '和Claude一起读'
    const tl = lang === 'zh-CN' ? base : dict()[base]
    const parts = (typeof tl === 'string' && tl ? tl : base).split('Claude')
    const loose = parts.map(p => escRe(p.trim())).join('\\s*Claude\\s*')
    launchRe = new RegExp(loose + '|' + escRe(base), 'g')
    return launchRe
  }
  const swapAi = (v, key = aiKey()) => {
    if (key !== 'agy' || !v.includes('Claude')) return v
    const keep = []
    const hold = m => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0002' }
    return v.replace(launchName(), hold).replace(/Claude Code/g, hold).replace(/Claude/g, 'Gemini').replace(/\u0001(\d+)\u0002/g, (m, i) => keep[i])
  }
  const tr = (s, vars, ai) => {
    let v = lang === 'zh-CN' ? bare(s) : dict()[s]
    if (v && typeof v === 'object') v = v[plural.select(Number(vars?.n ?? 0))] ?? v.other
    if (typeof v !== 'string' || !v) v = bare(s)
    if (ai) v = swapAi(v)
    return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v
  }
  window.T = (s, vars) => tr(s, vars, false)
  window.TA = (s, vars) => tr(s, vars, true)
  window.moreadAi = {
    key: aiKey,                                          // 'claude' | 'agy'
    name: () => (aiKey() === 'agy' ? 'Gemini' : 'Claude'),
    swap: swapAi,
    // backend：'claude' | 'agy'；返回名字有没有变
    set: backend => {
      const k = backend === 'agy' ? 'agy' : 'claude'
      if (k === aiKey()) return false
      try { localStorage.setItem('moread.ai', k) } catch { return false }
      return true
    },
    // 问一次服务端现在该用哪个名字（只看设置里选的后端）；变了就重载一次页面让所有文字跟上
    sync: async () => {
      try {
        const j = await (await fetch('/api/status')).json()
        if (j?.ai && window.moreadAi.set(j.ai)) {
          const last = Number(sessionStorage.getItem('moread.aiReload') || 0)
          if (Date.now() - last > 5000) { sessionStorage.setItem('moread.aiReload', String(Date.now())); location.reload() }
        }
      } catch {}
    },
  }
  // 写死在 HTML 里、带 data-ai 的元素：文字节点和 title / placeholder 里的 Claude 换名字（要在译文换完之后做）
  window.moreadAi.static = () => {
    if (aiKey() !== 'agy') return
    for (const el of document.querySelectorAll('[data-ai]')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.currentNode; n; n = w.nextNode()) if (n.nodeType === 3) n.nodeValue = swapAi(n.nodeValue)
      for (const a of ['title', 'placeholder', 'aria-label']) if (el.hasAttribute(a)) el.setAttribute(a, swapAi(el.getAttribute(a)))
    }
  }
  document.addEventListener('DOMContentLoaded', () => { if (lang === 'zh-CN') window.moreadAi.static() })
  window.addEventListener('load', () => window.moreadAi.sync())

  window.moreadLang = {
    supported: SUPPORTED,
    names: NAMES,
    lang,                     // 当前界面语言
    locale: lang,             // 给 toLocaleString / Intl 用
    get: pref,
    set: v => { try { localStorage.setItem('moread.lang', v) } catch {} location.reload() },
    // 日期时间：和以前一样的格式，换成当前语言
    date: (d, opts = { year: 'numeric', month: 'numeric', day: 'numeric' }) => new Date(d).toLocaleDateString(lang, opts),
    time: (d, opts = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) => new Date(d).toLocaleTimeString(lang, opts),
    dateTime: (d, opts = { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) => new Date(d).toLocaleString(lang, opts),
  }

  // 告诉服务端（服务端的提示文字、Claude 回复用的语言）。只在变了时报
  try {
    if (localStorage.getItem('moread.langReported') !== lang) {
      fetch('/api/ui-lang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) })
        .then(r => { if (r.ok) localStorage.setItem('moread.langReported', lang) }).catch(() => {})
    }
  } catch {}

  if (lang === 'zh-CN') return
  // 同步加载词典（在 <head> 里，document.write 会阻塞到它加载完）
  document.write(`<script src="/locales/${lang}.js"><\/script>`)

  // 写死在 HTML 里的文字：加载完按原文替换
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt']
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE'])
  const swap = text => {
    const key = text.trim()
    if (!key || !/[㐀-鿿]/.test(key)) return null   // i18n-ignore
    const v = dict()[key]
    return typeof v === 'string' && v ? text.replace(key, v) : null
  }
  const translateStatic = root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeType === 1 && (SKIP.has(n.tagName) || n.hasAttribute('data-no-i18n')) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    })
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      if (n.nodeType === 3) { const v = swap(n.nodeValue); if (v != null) n.nodeValue = v; continue }
      // <button data-i18n="目录〔页签〕">目录</button>：用指定的键（带语境）翻这个元素的文字
      const key = n.getAttribute?.('data-i18n')
      if (key) { const v = dict()[key]; if (typeof v === 'string' && v) n.textContent = v; }
      for (const a of ATTRS) if (n.hasAttribute?.(a)) { const v = swap(n.getAttribute(a)); if (v != null) n.setAttribute(a, v) }
    }
  }
  const titleParts = () => { document.title = document.title.split(' · ').map(p => T(p)).join(' · ') }
  document.addEventListener('DOMContentLoaded', () => { titleParts(); translateStatic(document.body); window.moreadAi.static() })
  window.moreadLang.translateStatic = translateStatic
})()
