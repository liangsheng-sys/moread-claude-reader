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
  // 两个名字：moread.ai＝此刻在线的伴读（离线时＝设置里的默认项），决定「Claude 在线」「问 Claude」这类；moread.aiDef＝设置里的默认项，
  // 决定启动按钮「和Claude一起读 / 和Gemini一起读」（TA 里提到这个按钮的地方也跟它走）。不换：「Claude Code」（程序本身），
  // 以及用 T() 写的、指 .bat 文件和快捷方式名的「和Claude一起读」（T 从不换名）。当前该用哪个，由 /api/status 的 ai / defaultBackend 告诉（moreadAi.apply / sync）。
  // 写死在 HTML 里的文字给元素加 data-ai。名字中途变了（用户这次快捷换了另一个伴读）：页面不重载，静态文字就地重换，并发 moread:ai 事件让页面重画常驻元素；只有设置页（MOREAD_AI_RELOAD）会重载。
  const names = { claude: 'Claude', agy: 'Gemini', codex: 'Codex', pi: 'Pi' }
  const backendOf = v => Object.hasOwn(names, v) ? v : 'claude'
  const rd = k => { try { return backendOf(localStorage.getItem(k)) } catch { return 'claude' } }
  const aiKey = () => rd('moread.ai')
  const defKey = () => { try { return localStorage.getItem('moread.aiDef') ? rd('moread.aiDef') : aiKey() } catch { return 'claude' } }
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
  const swapAi = (v, key = aiKey(), dkey = defKey()) => {
    if (!v.includes('Claude') || (key === 'claude' && dkey === 'claude')) return v
    const keep = []
    const hold = (m, kept) => { keep.push(kept ? m : m.replace('Claude', names[dkey])); return '\u0001' + (keep.length - 1) + '\u0002' }
    return v.replace(launchName(), m => hold(m, dkey === 'claude')).replace(/Claude Code/g, m => hold(m, true))
      .replace(/Claude/g, names[key]).replace(/\u0001(\d+)\u0002/g, (m, i) => keep[i])
  }
  // ---------- 双伴读（1.11）：Claude 和 Gemini 同时在场（/api/status 的 duo.enabled） ----------
  // 泛指伴读的话（TA）不能再换成某一个名字：默认把「Claude」换成「伴读」（外语换成 AI）；换了读不通的整句另写一句；
  // 说的就是终端里的 Claude 的那几句保留原样。指某一条内容是谁写的，用 moreadAi.who / TB，按那一条的 by
  const duoOn = () => { try { return localStorage.getItem('moread.duo') === '1' } catch { return false } }
  const markDuo = () => duoOn() ? document.documentElement.setAttribute('data-duo', '') : document.documentElement.removeAttribute('data-duo')
  markDuo()
  const DUO_WORD = { 'zh-CN': '伴读', 'zh-TW': '伴讀' }[lang] ?? 'AI'   // i18n-ignore
  const terminal = () => T('两位都不在线：下次在终端说话时 Claude 才会看到')
  const DUO_TEXT = {
    'Claude 不在伴读模式：下次在终端说话时才会看到': terminal,   // i18n-ignore 这里是键
    '伴读还没启动：点一下会打开一个终端窗口，Claude 在里面陪你读': () => T('伴读还没启动：点一下会打开两个终端窗口，Claude 和 Gemini 各占一个'),   // i18n-ignore
    '和 Claude 说点什么…（Ctrl+Enter 发送；可粘贴图片）': () => T('和两位说点什么…（@ 点名；Ctrl+Enter 发送）'),   // i18n-ignore
    '和 Claude 说点什么…': () => T('和两位说点什么…（@ 点名）'),   // i18n-ignore
    '这里是你和 Claude 的伴读对话。<br>选中文字点「问 Claude」，或在下面直接留言。': () => T('这里是你和两位伴读的对话。<br>选中文字提问，或在下面直接留言。'),   // i18n-ignore
    '伴读时 Claude 的回答、批注、笔记用这种语言写；书里的原文照原样引用。改了之后下一条消息就生效': () => T('两位的回答、批注、笔记用这种语言写；书里的原文照原样引用。改了之后下一条消息就生效'),   // i18n-ignore
    '仅伴读模式下生效，会占用 Claude 订阅用量。': () => T('仅伴读模式下生效，两边各用各的订阅用量。'),   // i18n-ignore
    '不用角色卡，就是 Claude': () => T('不用角色卡'),   // i18n-ignore
    '就是 Claude 自己，语气由阅读风格决定。': () => T('不用角色卡，语气由阅读风格决定。'),   // i18n-ignore
    '阅读器顶栏「Claude 在线」旁边显示这次伴读用的模型，比如「Opus 5.5」': () => T('阅读器顶栏伴读名字旁边显示它用的模型，比如「Opus 5.5」'),   // i18n-ignore
    '伴读开得越久，Claude 记着的对话越长，越占用量，也容易扯回早先的话题。到这个长度就把前面的对话压缩成摘要接着聊。token 是 Claude 算长度的单位，一个汉字约 1~2 个': () => T('对话开得越久，记着的内容越长，越占用量，也容易扯回早先的话题。到这个长度就压缩成摘要接着聊，两位各算各的。token 是算长度的单位，一个汉字约 1~2 个'),   // i18n-ignore
  }
  const DUO_KEEP = new Set([   // i18n-ignore 这几句说的是终端里的 Claude
    '已发给 Claude，回终端说一声就行', '已留言，下次在终端说话时 Claude 会看到', '已留言（{n} 条），下次在终端说话时 Claude 会看到',   // i18n-ignore
    '已留言：Claude 不在线，下次在终端说话时会看到。', '已留言：Claude 不在线，下次在终端说话时会看到', 'Claude 不在线，已留言，下次在终端说话时会看到。',   // i18n-ignore
  ])
  /** 译好的文字里的「Claude」换成 word；「Claude Code」和启动按钮名另算 */
  const rename = (v, word) => {
    if (!v.includes('Claude')) return v
    const keep = []
    const hold = m => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0002' }
    let out = v.replace(launchName(), () => hold(T('和 Claude、Gemini 一起读'))).replace(/Claude Code/g, hold).replace(/Claude/g, '\u0003')
    // 中文里换成中文词时，原来名字两边的空格去掉（「和 Claude 说」→「和伴读说」）
    if (lang.startsWith('zh') && /[^\x00-\x7f]/.test(word)) out = out.replace(/(?<![A-Za-z0-9]) ?\u0003 ?(?![A-Za-z0-9])/g, '\u0003')
    return out.replace(/\u0003/g, word).replace(/\u0001(\d+)\u0002/g, (m, i) => keep[i])
  }
  const fill = (v, vars) => vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v

  const tr = (s, vars, ai) => {   // ai: false 不换 | true 按此刻的伴读换 | 'def' 按设置里的默认项换（一次性功能：整理书库、标签建议、OCR 整理、久未读一句话）
    let v = lang === 'zh-CN' ? bare(s) : dict()[s]
    if (v && typeof v === 'object') v = v[plural.select(Number(vars?.n ?? 0))] ?? v.other
    if (typeof v !== 'string' || !v) v = bare(s)
    if (ai === 'def') v = swapAi(v, defKey(), defKey())
    else if (ai && duoOn()) { if (Object.hasOwn(DUO_TEXT, s)) v = DUO_TEXT[s](); else if (!DUO_KEEP.has(s)) v = rename(v, DUO_WORD) }
    else if (ai) v = swapAi(v)
    return fill(v, vars)
  }
  window.T = (s, vars) => tr(s, vars, false)
  window.TA = (s, vars) => tr(s, vars, true)
  window.TD = (s, vars) => tr(s, vars, 'def')
  // 说的是某一条内容的作者（「Claude 在第 3 页留了批注」）：双伴读时换成那一位的名字，否则同 TA
  window.TB = (s, x, vars) => duoOn() || x?.by ? fill(rename(tr(s, undefined, false), window.moreadAi.who(x)), vars) : tr(s, vars, true)
  const store = (k, backend) => {
    const v = backendOf(backend)
    try { if (localStorage.getItem(k) === v) return false; localStorage.setItem(k, v) } catch { return false }
    return true
  }
  // 写死在 HTML 里、带 data-ai 的元素：文字节点和 title / placeholder 里的 Claude 换名字（要在译文换完之后做）。原文记下来，名字再变时从原文重换
  const orig = new WeakMap()
  const origAttr = new WeakMap()
  const staticSwap = v => duoOn() ? rename(v, DUO_WORD) : swapAi(v)
  const staticAi = () => {
    for (const el of document.querySelectorAll('[data-ai]')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.currentNode; n; n = w.nextNode()) {
        if (n.nodeType !== 3) continue
        const o = orig.has(n) ? orig.get(n) : n.nodeValue
        const v = staticSwap(o)
        if (v !== n.nodeValue) { if (!orig.has(n)) orig.set(n, o); n.nodeValue = v }
      }
      for (const a of ['title', 'placeholder', 'aria-label']) {
        if (!el.hasAttribute(a)) continue
        const m = origAttr.get(el) ?? {}
        const o = a in m ? m[a] : el.getAttribute(a)
        const v = staticSwap(o)
        if (v !== el.getAttribute(a)) { m[a] = o; origAttr.set(el, m); el.setAttribute(a, v) }
      }
    }
  }
  window.moreadAi = {
    key: aiKey,                                          // 'claude' | 'agy'：此刻的伴读
    defKey,                                              // 设置里的默认项
    name: () => names[aiKey()],
    defName: () => names[defKey()],
    swap: swapAi,
    static: staticAi,
    // backend：'claude' | 'agy'；返回名字有没有变
    set: backend => store('moread.ai', backend),
    setDefault: backend => store('moread.aiDef', backend),
    duo: duoOn,
    setDuo: on => {
      if (duoOn() === !!on) return false
      try { on ? localStorage.setItem('moread.duo', '1') : localStorage.removeItem('moread.duo') } catch { return false }
      markDuo()
      return true
    },
    // 一条批注 / 回复 / 消息是谁写的：'claude' | 'agy'。by 优先；旧数据按模型推断，推不出算 claude
    speaker: x => Object.hasOwn(names, x?.by) ? x.by : /^gemini/i.test(x?.model ?? '') ? 'agy' : 'claude',
    nameOf: k => k === 'gemini' ? 'Gemini' : names[backendOf(k)],
    // 这一条上写的名字。单伴读时和以前一样：认得出模型用它的家族，否则跟当前后端
    who: x => {
      if (x?.participant?.name) return x.participant.name
      if (x?.by || duoOn()) return window.moreadAi.nameOf(window.moreadAi.speaker(x))
      return window.moreadModel?.family(x?.model) ?? window.moreadAi.name()
    },
    cls: x => duoOn() ? ' by-' + window.moreadAi.speaker(x) : '',
    // 批注里的客座始终显示当时的名字。双伴读另标明「对 Gemini 说」。
    nameTag: (x, label) => duoOn() || x?.participant ? `<b class="who-name by-${window.moreadAi.speaker(x)}">${label ?? window.moreadAi.who(x)}</b>` : '',
    toTag: x => {
      if (!duoOn() || !x?.to || x.to === 'user') return ''
      const to = x.to === 'claude' ? 'claude' : 'agy'
      return to === window.moreadAi.speaker(x) ? '' : `<span class="to-tag">${T('对 {name} 说', { name: window.moreadAi.nameOf(to) })}</span>`
    },
    // 收到一份 /api/status：名字（ai）和默认项（defaultBackend）变了就就地更新（设置页除外，重载一次）；返回有没有变
    apply: st => {
      if (!st) return false
      const a = st.ai ? store('moread.ai', st.ai) : false
      const d = store('moread.aiDef', st.defaultBackend ?? st.ai ?? aiKey())
      const c = window.moreadAi.setDuo(st.duo?.enabled)
      if (!a && !d && !c) return false
      if (window.MOREAD_AI_RELOAD) {
        const last = Number(sessionStorage.getItem('moread.aiReload') || 0)
        if (Date.now() - last > 5000) { sessionStorage.setItem('moread.aiReload', String(Date.now())); location.reload() }
        return true
      }
      staticAi()
      window.dispatchEvent(new CustomEvent('moread:ai', { detail: { ai: aiKey(), def: defKey() } }))
      return true
    },
    sync: async () => {
      try { window.moreadAi.apply(await (await fetch('/api/status')).json()) } catch {}
    },
  }
  document.addEventListener('DOMContentLoaded', () => { if (lang === 'zh-CN') staticAi() })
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
  document.addEventListener('DOMContentLoaded', () => { titleParts(); translateStatic(document.body); staticAi() })
  window.moreadLang.translateStatic = translateStatic
})()
