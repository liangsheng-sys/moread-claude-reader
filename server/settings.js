// 用户设置（设置页可改），存 data/settings.json。默认值参照 MoRead 的 CompanionAutonomySettings /
// ProactiveAnnotationLimits，但主动陪读默认开启：桌面版不额外花钱，只占用 Claude 订阅的用量。
import { load, save } from './store.js'

import { BACKENDS } from './backends.js'
export { BACKENDS }

export const DEFAULTS = {
  spoilerGuard: true,
  highlightColors: [],
  // 伴读的阅读风格（.claude/output-styles/<id>.md；'none' = 不用，和 0.7 以前一样，升级后默认保持不变）。只在「和Claude一起读」启动伴读时生效
  companionStyle: 'none',
  // 伴读角色（SillyTavern 角色卡，见 server/persona.js）：current 为角色 id；userName 替换卡里的 {{user}}；greeting 伴读开始时发开场白
  persona: { current: null, userName: '', greeting: true },
  // 阅读器顶栏在「Claude 在线」旁显示伴读会话用的模型
  // compactWindow：伴读会话按多大的上下文窗口算自动压缩（scripts/companion.mjs 设 CLAUDE_CODE_AUTO_COMPACT_WINDOW），0 = 不限（0.15 及以前：
  //   按模型的整个窗口，100 万窗口要快塞满才压缩）。只影响伴读会话
  // onBookSwitch：伴读换到另一本书时 'none' 不处理（0.15 及以前）| 'compact' 压缩上下文 | 'new' 开新会话（server/companion-context.js）
  // replyLang：Claude 对用户说话用的语言，'ui' = 跟界面语言（server/i18n.js）
  // backend（1.7）：伴读用哪个 CLI。'claude' = Claude Code（1.6 及以前）| 'agy' = Gemini（Antigravity CLI，scripts/companion-agy.mjs）
  // agyModel：backend=agy 时用的模型 id（`agy models` 列出的，GET /api/agy/models）
  // duo（1.11）：Claude 和 Gemini 同时陪读（server/duo.js、room.js），默认关。tasks 自动任务 'alternate' 按章轮流 | 'both' 两位都写（额度各一半）；
  //   crossTalk 两位都答过用户之后，最多再互相接几句（0~4）
  companion: { showModel: true, compactWindow: 200000, onBookSwitch: 'none', replyLang: 'ui', backend: 'claude', agyModel: 'gemini-4-hydrogen-medium', codexReasoningEffort: 'high', duo: { enabled: false, tasks: 'alternate', crossTalk: 2 } },
  // 界面语言：由前端（web/i18n.js）解析后报上来，服务端的提示文字和 Claude 的回复语言用它
  ui: { lang: 'zh-CN' },
  // 手机阅读（server/remote.js）：开了才启动连接程序，默认关
  // wake：阅读器关着时留一个看门程序（scripts/phone-door.mjs），手机能把阅读器打开；登录 Windows 时也启动它
  remote: { enabled: false, wake: false },
  // 世界书：按关键词把设定条目附在消息后面（终端走 hook，伴读走收件箱）
  worldInfo: { enabled: true, scanDepth: 4, budgetChars: 1500, caseSensitive: false, matchWholeWords: false },
  // 跨书记忆（1.5）：crossLinks 消息 / 新章节里出现用户在别的书里批注过、记过的概念时，附一行 [跨书联想]（server/notes-index.js；关掉 = 1.4 的行为）
  memory: { crossLinks: true },
  proactive: {
    // 读完 / 进入一章时请 Claude 留批注（MoRead「随读段评」）
    chapterAnnotations: true,
    timing: 'after',          // 'after' 读完一章后 | 'entry' 进入章节时（会允许 Claude 先读这一章）
    // 'chapter' 按章节：一章一次，条数按篇幅算（每 10 页 density 条，最多 maxPerUnit）
    // 'pages' 按页数分段：长章每 segmentPages 页一次，每次 minPerChapter~maxPerChapter 条
    annotationMode: 'chapter',
    density: 10,
    maxPerUnit: 40,
    segmentPages: 10,
    comicPages: 5,           // CBZ / CBR 独立分组。开启后伴读可主动看图。
    comicMin: 0,             // 每组建议条数，最多每页一条，日额度与普通书共享。
    comicMax: 10,
    minPerChapter: 1,
    maxPerChapter: 30,
    dailyMax: 300,              // 每日主动批注上限
    // 一段至少认真读了多久才算「读完」，快速翻过不触发。
    // 'pages' 按篇幅：每 10 页至少 minMinutesPer10Pages 分钟（EPUB 每 6000 字算 10 页）
    // 'fixed' 固定时长：不论长短都要 chapterMinMinutes 分钟（0.6.5 及以前的做法）
    minReadBasis: 'pages',
    minMinutesPer10Pages: 1,
    chapterMinMinutes: 3,
    termsOnChapter: true,     // 读完一章时顺手整理新术语
    outlineOnChapter: false,  // 读完一章时自动写章节大纲
    // 对用户自己的划线有话说时：'annotation' 回在那条划线下（0.11 起）| 'chat' 在伴读面板里说（0.10 及以前）
    remarkOnHighlights: 'annotation',
    // 其他主动行为
    stuck: true,              // 在同一页停留过久时问一句要不要帮忙
    stuckMinutes: 8,
    welcomeBack: true,        // 隔一段时间回来时打招呼并回顾上次
    welcomeGapHours: 6,
    sessionMemory: true,      // 一段阅读结束后静默更新学习摘要与长期记忆
    sessionMinMinutes: 15,
    breakReminder: false,     // 连续阅读过久提醒休息
    breakMinutes: 45,
    dailyEventMax: 200,         // 每日主动事件总上限（防止意外刷屏、占满用量）
  },
  // 「新」批注：Claude 新留的批注、在任何批注下新写的回复，书页上那条线带一圈柔光，侧栏卡片标「新」。
  // 三种消失条件可叠加，满足任一就不再算新：clearOnOpen 点开看过 | clearOnBatch 下一批主动批注来了 | clearAfter 过 clearMinutes 分钟
  newMark: { enabled: true, clearOnOpen: true, clearOnBatch: true, clearAfter: false, clearMinutes: 30 },
  // 侧栏：cardExpand 点有回复的批注卡片时在卡片里原地展开（false = 弹出面板，0.12 及以前）；
  // starAlways 收藏星标常驻（false = 鼠标移到那条消息 / 卡片上才显示，已收藏的一直显示）
  sidebar: { cardExpand: false, starAlways: false },
  // 随读段评的「一批」（同一个 taskId）：sidebarDivider 侧栏批注列表里每批第一条上方加分隔线；markOnPage 书页上这一批第一条的划线顶部加一条细线
  annotationBatch: { sidebarDivider: true, markOnPage: false },
  // showContinue：书库页顶部显示最近在读的几本（「继续阅读」卡片）
  // 书库页的书单：listOrder 'recent' 最近读过的书所在的书单在前、读完的在后 | 'manual' 按书单页的顺序（0.8 及以前）
  library: { listOrder: 'recent', hideFinishedLists: false, showContinue: true },
  // 标签（1.4）：colors 给标签配颜色（默认关，浅灰）；colorMap 用户自选的颜色 { 标签名: 0~9 }，没选的按名字自动分；
  // autoSuggest（1.8 起默认关）新加的书解析完后请 Claude 在后台建议标签（只建议，用户确认才生效，server/tag-suggest.js）
  // classColors 用户改过的类目配色 { ddc: { '0'~'9': 色 }, clc: { 'A'~'Z': 色 } }（没改的用 web/tag-color.js 里的默认配色）；
  // marks 书上的色标：'none' | 'dots'（标签彩色圆点，最多 3 个）| 'spine'（封面左侧书脊色带），不依赖 colors 开关
  tags: { colors: false, colorMap: {}, classColors: { ddc: {}, clc: {} }, marks: 'none', autoSuggest: false },
  // 一键更新：autoCheck 每天最多一次在后台 git fetch，有新版本时顶栏「设置」旁出现小圆点（只提示，不自动更新）；popup 打开书库页时 24 小时最多弹一次更新提醒
  update: { autoCheck: true, popup: true },
  // 读书提醒（server/reminders.js）：服务在跑时每天弹一条 Windows 通知。mode 'random' 在 from~to 之间每天随机一个时刻 | 'fixed' 每天 at；
  // claudeAway：超过 awayDays 天没读时，改为请 Claude（一次性 claude -p）写一条，默认关
  reminders: { enabled: true, mode: 'random', from: '09:00', to: '22:00', at: '20:00', claudeAway: false, awayDays: 3 },
  // 开机启动（是否开着看「启动」文件夹里有没有快捷方式，见 scripts/shortcuts.mjs）；open：开机时也打开阅读器
  autostart: { open: false },
  // 小说（书的类型设为小说时）：读完一章整理人物 / 伏笔 / 剧情摘要，代替术语和大纲
  fiction: {
    chapterNotes: true,
    // 「进入章节时」批注要让 Claude 先读完这一章没读的部分，小说里容易在批注里露出后面的情节，默认小说仍按「读完一章后」
    allowEntry: false,
  },
}

// 伴读会话的自动压缩窗口可选值（0 = 不限）。Claude Code 最小只认 10 万
export const COMPACT_WINDOWS = [100000, 150000, 200000, 300000, 0]

// 自选荧光笔色：[{ hex: '#rrggbb', name }]，最多 8 个
const cleanColors = list => (Array.isArray(list) ? list : [])
  .filter(c => /^#[0-9a-f]{6}$/i.test(c?.hex ?? '')).slice(0, 8)
  .map(c => ({ hex: c.hex.toLowerCase(), name: String(c.name ?? '').slice(0, 12) }))

const merge = (base, over) => {
  const out = { ...base }
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v
  }
  return out
}

let initial = {}
export const initSettings = fromConfig => { initial = fromConfig }

export const getSettings = () => merge(merge(DEFAULTS, initial), load(null, 'settings', {}))

export function updateSettings(patch) {
  const next = merge(load(null, 'settings', {}), patch)
  const p = next.proactive ?? {}
  // 与 MoRead ProactiveAnnotationLimits.normalized 同样的约束：下限不超过上限，数值落在合理范围
  const clamp = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d
  for (const [k, lo, hi] of [['density', 1, 20], ['maxPerUnit', 1, 100], ['segmentPages', 3, 60], ['comicPages', 0, 100], ['maxPerChapter', 1, 30], ['minPerChapter', 0, 30], ['dailyMax', 0, 500], ['chapterMinMinutes', 0, 120], ['minMinutesPer10Pages', 0, 30],
    ['comicMin', 0, 100], ['comicMax', 1, 100],
    ['stuckMinutes', 2, 120], ['welcomeGapHours', 1, 168], ['sessionMinMinutes', 5, 240], ['breakMinutes', 10, 240], ['dailyEventMax', 0, 300]]) {
    if (k in p) p[k] = clamp(p[k], lo, hi, DEFAULTS.proactive[k])
  }
  if ('comicMin' in p || 'comicMax' in p) {
    const { comicMin, comicMax } = getSettings().proactive
    const min = p.comicMin ?? comicMin, max = p.comicMax ?? comicMax
    // 单独编辑一端跨过另一端时，让另一端跟随。一次提交两端时优先上限。
    if (min > max) {
      if (patch.proactive?.comicMin != null && patch.proactive?.comicMax == null) p.comicMax = min
      else p.comicMin = max
    }
  }
  if ('minPerChapter' in p || 'maxPerChapter' in p) {
    const max = p.maxPerChapter ?? getSettings().proactive.maxPerChapter
    if ((p.minPerChapter ?? 0) > max) p.minPerChapter = max
  }
  if ('annotationMode' in p && !['chapter', 'pages'].includes(p.annotationMode)) p.annotationMode = DEFAULTS.proactive.annotationMode
  if ('minReadBasis' in p && !['pages', 'fixed'].includes(p.minReadBasis)) p.minReadBasis = DEFAULTS.proactive.minReadBasis
  if (next.worldInfo) {
    const w = next.worldInfo
    if ('scanDepth' in w) w.scanDepth = clamp(w.scanDepth, 1, 20, DEFAULTS.worldInfo.scanDepth)
    if ('budgetChars' in w) w.budgetChars = clamp(w.budgetChars, 100, 8000, DEFAULTS.worldInfo.budgetChars)
  }
  if (next.newMark && 'clearMinutes' in next.newMark) next.newMark.clearMinutes = clamp(next.newMark.clearMinutes, 1, 1440, DEFAULTS.newMark.clearMinutes)
  if (next.persona && 'userName' in next.persona) next.persona.userName = String(next.persona.userName ?? '').trim().slice(0, 20)
  if (next.library && 'listOrder' in next.library && !['recent', 'manual'].includes(next.library.listOrder)) next.library.listOrder = DEFAULTS.library.listOrder
  if (next.companion) {
    const c = next.companion
    if ('compactWindow' in c && !COMPACT_WINDOWS.includes(Number(c.compactWindow))) c.compactWindow = DEFAULTS.companion.compactWindow
    if ('compactWindow' in c) c.compactWindow = Number(c.compactWindow)
    if ('onBookSwitch' in c && !['none', 'compact', 'new'].includes(c.onBookSwitch)) c.onBookSwitch = DEFAULTS.companion.onBookSwitch
    if ('replyLang' in c && !['ui', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko'].includes(c.replyLang)) c.replyLang = 'ui'
    if ('hidden' in c) c.hidden = BACKENDS.filter(k => Array.isArray(c.hidden) && c.hidden.includes(k))
    for (const key of ['codexModel', 'piModel']) {
      if (key in c && !(typeof c[key] === 'string' && /^[\w][\w./:@+-]{0,149}$/.test(c[key]))) c[key] = ''
    }
    if ('codexReasoningEffort' in c && !['low', 'medium', 'high', 'xhigh'].includes(c.codexReasoningEffort)) c.codexReasoningEffort = DEFAULTS.companion.codexReasoningEffort
    if ('backend' in c && !BACKENDS.includes(c.backend)) c.backend = DEFAULTS.companion.backend
    // 模型 id 原样传给 agy 命令行：只收字母数字和 . _ -，别的（空格、引号）一律退回默认
    if ('agyModel' in c) c.agyModel = /^[\w.-]{1,80}$/.test(String(c.agyModel ?? '')) ? String(c.agyModel) : DEFAULTS.companion.agyModel
    if (c.hidden?.some(k => k === 'claude' || k === 'agy') || (['codex', 'pi'].includes(c.backend) && patch.companion?.backend)) {
      c.duo = { ...c.duo, enabled: false }
    }
    if ('duo' in c) {
      const d = c.duo && typeof c.duo === 'object' ? c.duo : {}, dd = DEFAULTS.companion.duo
      c.duo = {
        ...('enabled' in d && { enabled: d.enabled === true }),
        ...('tasks' in d && { tasks: ['alternate', 'both'].includes(d.tasks) ? d.tasks : dd.tasks }),
        ...('crossTalk' in d && { crossTalk: clamp(d.crossTalk, 0, 4, dd.crossTalk) }),
      }
    }
  }
  if (next.reminders) {
    const r = next.reminders, d = DEFAULTS.reminders
    if ('mode' in r && !['random', 'fixed'].includes(r.mode)) r.mode = d.mode
    for (const k of ['from', 'to', 'at']) if (k in r && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(r[k]))) r[k] = d[k]
    // 时段至少半小时；结束早于开始时两头对调
    const from = r.from ?? d.from, to = r.to ?? d.to
    const m = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
    if (m(to) < m(from)) { r.from = to; r.to = from }
    else if (m(to) - m(from) < 30) r.to = `${String(Math.min(23, Math.floor((m(from) + 30) / 60))).padStart(2, '0')}:${m(from) + 30 >= 24 * 60 ? '59' : String((m(from) + 30) % 60).padStart(2, '0')}`
    if ('awayDays' in r) r.awayDays = clamp(r.awayDays, 1, 60, d.awayDays)
  }
  if (next.tags && 'colorMap' in next.tags) {
    const m = {}
    for (const [k, v] of Object.entries(next.tags.colorMap ?? {})) if (Number.isInteger(v) && v >= 0 && v < 10) m[String(k).slice(0, 20)] = v
    next.tags.colorMap = m
  }
  if (next.tags && 'marks' in next.tags && !['none', 'dots', 'spine'].includes(next.tags.marks)) next.tags.marks = 'none'
  if (next.tags && 'classColors' in next.tags) {
    const cc = next.tags.classColors && typeof next.tags.classColors === 'object' ? next.tags.classColors : {}
    const ok = (src, keyRe) => { const m = {}; for (const [k, v] of Object.entries(src && typeof src === 'object' ? src : {})) if (keyRe.test(k) && Number.isInteger(v) && v >= 0 && v < 10) m[k] = v; return m }
    next.tags.classColors = { ddc: ok(cc.ddc, /^[0-9]$/), clc: ok(cc.clc, /^[ABCDEFGHIJKNOPQRSTUVXZ]$/) }
  }
  if ('highlightColors' in next) next.highlightColors = cleanColors(next.highlightColors)
  save(null, 'settings', next)
  return getSettings()
}
