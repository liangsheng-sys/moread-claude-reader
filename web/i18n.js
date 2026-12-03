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
  window.T = (s, vars) => {
    let v = lang === 'zh-CN' ? bare(s) : dict()[s]
    if (v && typeof v === 'object') v = v[plural.select(Number(vars?.n ?? 0))] ?? v.other
    if (typeof v !== 'string' || !v) v = bare(s)
    return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v
  }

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
  document.addEventListener('DOMContentLoaded', () => { titleParts(); translateStatic(document.body) })
  window.moreadLang.translateStatic = translateStatic
})()
