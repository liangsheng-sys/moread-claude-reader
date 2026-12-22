// 朗读（听书）：只用浏览器 / 系统自带的语音（Web Speech API），不接任何在线服务。
// 句子由阅读视图提供（EPUB 用 foliate 的 tts.js 切句，PDF 用文字层，见 epub-view.js / pdf-view.js 的 ttsSource），
// 这里管：播放 / 暂停、上一句 / 下一句、语速、语音、定时、挂后台不断、系统媒体键。
//
// 稳妥做法（Chrome 的 speechSynthesis 有几个老毛病）：
// - 一次只排一句（长句再切成 160 字以内的小段），onend 再排下一句，不把整章塞进队列；
// - 暂停 = 取消当前句、记住位置，继续时从这句开头重读（pause()/resume() 在 Chrome 上不可靠）；
// - 看门狗：每秒查一次，句子「说完了却没收到 onend」「15 秒左右悄悄停掉」「迟迟没开口」都当作这一句结束，接着读；
//   在线语音（localService 为 false）每 10 秒 pause()+resume() 一下，避开 15 秒自动停；
// - 播放时同时放一段静音循环音频，让浏览器把这个标签页当成「在播放媒体」（不被后台冻结），并接上系统媒体键 / 锁屏控件。
import { icon } from './icons.js'

const KEY = 'moread.tts'
const BCP = { zh: 'zh-CN', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', pt: 'pt-BR', ru: 'ru-RU' }
const MINUTE = () => Number(localStorage.getItem('moread.tts.minuteMs')) || 60000 // 测试时可以改短
const CHUNK = 160
const TIMERS = [['0', () => T('不定时')], ['15', () => T('15 分钟')], ['30', () => T('30 分钟')], ['60', () => T('60 分钟')], ['chapter', () => T('读完本章')]]

const CSS = `
.tts-bar { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); z-index: 5; display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 2px 6px; max-width: calc(100% - 110px); width: max-content; padding: 3px 10px; border: 1px solid var(--line); border-radius: 22px; background: var(--surface); color: var(--ink-2); box-shadow: var(--shadow); font-size: 12px; }
.tts-bar[hidden] { display: none; }
.tts-bar .grp { display: flex; align-items: center; gap: 2px; }
.tts-bar button { border: 0; background: none; padding: 5px 7px; border-radius: 14px; color: var(--ink-2); line-height: 1; }
.tts-bar button:hover { background: var(--line); color: var(--ink); }
.tts-bar button.play { background: var(--accent); color: #fff; padding: 7px 9px; }
.tts-bar button.play:hover { filter: brightness(1.08); background: var(--accent); }
.tts-bar button.chip { border: 1px solid var(--accent); color: var(--accent); padding: 3px 10px; font-size: 12px; }
.tts-bar button.chip:hover { background: var(--accent-soft); }
.tts-bar select { font-size: 12px; max-width: 168px; border: 1px solid var(--line); border-radius: 10px; background: var(--paper); color: var(--ink); padding: 2px 4px; }
.tts-bar input[type=range] { width: 76px; accent-color: var(--accent); }
.tts-bar .rate { min-width: 2.7em; text-align: center; font-variant-numeric: tabular-nums; color: var(--ink); cursor: pointer; }
.tts-bar .left { color: var(--accent); font-variant-numeric: tabular-nums; }
.tts-bar .sep { width: 1px; height: 18px; background: var(--line); margin: 0 2px; }
#ttsBtn.on { color: var(--accent); background: var(--accent-soft); }
main.tts-on .back-bar, main.tts-on .find-bar { bottom: 60px; }
`

/** 1 秒的静音 WAV（8kHz 8 位单声道），循环播放用 */
function silentUrl() {
  const n = 8000, buf = new Uint8Array(44 + n), dv = new DataView(buf.buffer)
  const str = (o, s) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ')
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
  dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true)
  str(36, 'data'); dv.setUint32(40, n, true); buf.fill(128, 44)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}

/** 长句切成小段：优先在标点后断开，实在没有标点就按长度硬切 */
export function splitChunks(text, max = CHUNK) {
  if (text.length <= max) return [text]
  const parts = text.split(/(?<=[，,；;：:、。！？.!?…])\s*/u).filter(Boolean)
  const out = []
  let cur = ''
  const push = s => { if (s.trim()) out.push(s.trim()) }
  for (const p of parts) {
    if (cur && (cur + p).length > max) { push(cur); cur = '' }
    if (p.length > max) {
      for (let i = 0; i < p.length; i += max) push(p.slice(i, i + max))
    } else cur += p
  }
  push(cur)
  return out
}

export async function initTts(ctx) {
  const { api, base, book, getViewer, toast, chapterEnd, onPlayChange } = ctx
  const synth = window.speechSynthesis
  const supported = !!synth && typeof SpeechSynthesisUtterance !== 'undefined'
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`)

  let cfg = { rate: 1, voices: {} }
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)) } catch {} }

  // ---- 状态 ----
  // 两种「代次」分开管：
  // - sgen（说话）：每次开口 / 取消 +1，过期的语音回调、延时开口一律丢掉；
  // - ngen（取句）：开读 / 从这里读 / 停止 +1，过期的取句结果丢掉。暂停不动它：暂停期间取回来的句子照样记成当前句，
  //   继续时读的就是它（视图那边的游标已经走到这一句了，丢掉就会错位）。
  let state = 'idle'            // idle / playing / paused
  let src = null                // 阅读视图给的句子来源
  let cur = null                // 正在读（或暂停在）的句子 { text, section }
  let sgen = 0, ngen = 0
  let fetching = 0              // 正在取句的操作数：取句途中「继续」不重读旧句，等取回来读新句
  let chain = Promise.resolve() // 动句子来源的操作排队，免得用户连点上一句 / 下一句时错位
  let live = null               // 正在说的那一小段
  let detached = false          // 用户手动翻页 / 跳转后，页面不再跟着朗读走
  let starting = 0              // 开读的准备（读语言、等语音列表）进行中：值是这次开读的令牌；停止会作废它
  let startTok = 0
  let fails = 0                 // 连续几次没发出声音（合成失败 / 迟迟不开口）
  let L = null                  // { code, bcp }
  let timer = { kind: '0', until: 0, section: null, softStop: false }
  let playMs = 0, lastTick = Date.now()
  let lastKeep = 0
  const FAIL_MAX = 3

  // 多个标签页同时朗读会抢媒体键、两个声音叠在一起：谁新开始读，就让别的标签页暂停
  const tabId = Math.random().toString(36).slice(2)
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('moread.tts') : null
  if (bc) bc.onmessage = e => { if (e.data?.type === 'playing' && e.data.tab !== tabId && state === 'playing') { pause(); toast(T('另一个页面开始朗读，这里已暂停')) } }

  /** 换状态。「在不在朗读」变化前后各通知阅读器一次：之前的时间按旧状态记，之后按新状态记（见 reader.js 的 accrue()） */
  function setState(s) {
    if (s === state) return
    const flip = (s === 'playing') !== (state === 'playing')
    if (flip) { try { onPlayChange?.() } catch {} }
    state = s
    if (flip) { try { onPlayChange?.() } catch {} }
    if (s === 'playing') { try { bc?.postMessage({ type: 'playing', tab: tabId }) } catch {} }
  }

  const mainEl = document.querySelector('main')
  const bar = document.createElement('div')
  bar.className = 'tts-bar'
  bar.hidden = true
  bar.setAttribute('data-no-i18n', '')
  mainEl.append(bar)
  const btn = document.querySelector('#ttsBtn')

  // ---- 语言与语音 ----
  async function bookLang() {
    if (L) return L
    const info = await api(`${base}/lang`).catch(() => null)
    const code = info?.effective || info?.detected || 'zh'
    L = { code, bcp: BCP[code] ?? code }
    return L
  }
  const allVoices = () => (supported ? synth.getVoices() : [])
  // 语音使用次数：每次开始朗读记一次当时用的语音（cfg.voiceUse[voiceURI] = { n, last }），旧配置没有这个字段也照常工作
  function countUse(v) {
    if (!v) return
    if (!cfg.voiceUse || typeof cfg.voiceUse !== 'object') cfg.voiceUse = {}
    const u = cfg.voiceUse[v.voiceURI]
    cfg.voiceUse[v.voiceURI] = { n: (Number(u?.n) || 0) + 1, last: Date.now() }
    save()
  }
  /** 当前语言里用过的语音：次数多的在前，次数相同按最近使用排，最多 4 个 */
  function topUsed() {
    const use = cfg.voiceUse && typeof cfg.voiceUse === 'object' ? cfg.voiceUse : {}
    const n = v => Number(use[v.voiceURI]?.n) || 0
    const last = v => Number(use[v.voiceURI]?.last) || 0
    return matching().filter(v => n(v) > 0).sort((a, b) => n(b) - n(a) || last(b) - last(a)).slice(0, 4)
  }
  const baseOf = lang => (lang ?? '').toLowerCase().replace('_', '-').split('-')[0]
  const score = (v, bcp) => (/natural|neural|online/i.test(v.name) ? 4 : 0) + (v.localService ? 2 : 0) - (/google/i.test(v.name) ? 3 : 0) + (v.lang.replace('_', '-').toLowerCase() === bcp.toLowerCase() ? 2 : 0)
  const matching = () => (L ? allVoices().filter(v => baseOf(v.lang) === L.code).sort((a, b) => score(b, L.bcp) - score(a, L.bcp)) : [])
  function chooseVoice() {
    if (!L) return null
    const saved = cfg.voices[L.code]
    const all = allVoices()
    return all.find(v => v.voiceURI === saved) ?? matching()[0] ?? null
  }

  // ---- 说话（一次一小段） ----
  function dropLive() {
    if (live) { live.done = true; live.u.onend = live.u.onerror = live.u.onstart = live.u.onboundary = null }
    live = null
  }
  /** 不说了：作废正在说的和排着要说的 */
  function hush() {
    sgen++
    dropLive()
    try { synth.cancel() } catch {}
  }
  /** 读这一句（从头读）。delay：刚取消过语音时隔一会儿再开口（Chrome 取消后立刻 speak 偶尔会吞掉） */
  function say(sent, delay = 0) {
    cur = sent
    hush()
    const my = sgen
    const go = () => { if (my === sgen && state === 'playing' && cur === sent) speakChunks(sent, my) }
    delay ? setTimeout(go, delay) : go()
  }
  function speakChunks(sent, my) {
    const chunks = splitChunks(sent.text)
    let i = 0
    const next = () => {
      if (my !== sgen || state !== 'playing') return
      if (i >= chunks.length) return advance(my)
      // 长句分成好几块时，定时每块都查：到点了就不再往下读
      if (i > 0) { const why = timeUpWhy(); if (why) return stop({ say: why }) }
      const text = chunks[i++]
      const u = new SpeechSynthesisUtterance(text)
      const v = chooseVoice()
      if (v) { u.voice = v; u.lang = v.lang } else u.lang = L?.bcp ?? 'zh-CN'
      u.rate = cfg.rate
      const l = { u, my, done: false, started: false, t: Date.now(), len: text.length, local: v ? v.localService : true, text }
      const end = () => { if (l.done || my !== sgen) return false; l.done = true; live = null; return true }
      // 说完了：只有确认开过口（onstart）才往下读；没开口就结束的当作失败
      // 好好读完了一块（开过口、没报错）才把失败计数清零：开口后紧接着报错的不算
      l.finish = () => { if (!l.started) return l.fail(); if (end()) { fails = 0; next() } }
      // 没发出声音：重读这一块，连续失败几次就暂停并提示，不会无声地一路读（翻页、触发入章段评和读完）下去
      l.fail = why => {
        if (!end()) return
        fails++
        console.warn('[朗读] 没有发出声音', why ?? '')
        if (fails >= FAIL_MAX) { pause(); toast(T('语音没有发出声音，已暂停朗读；可以换一个语音再试')); return }
        i--
        try { synth.cancel() } catch {}
        setTimeout(() => { if (my === sgen) next() }, 300)
      }
      u.onstart = () => { if (my !== sgen) return; l.started = true; l.t = Date.now() }
      u.onboundary = () => { l.t = Date.now() }
      u.onend = () => l.finish()
      u.onerror = e => {
        if (l.done || my !== sgen) return
        if (e.error === 'canceled' || e.error === 'interrupted') return
        l.fail(e.error)
      }
      live = l
      try { synth.speak(u) } catch (e) { l.fail(e) }
    }
    next()
  }

  /** 排队动句子来源：fn 拿到取句时的 ngen，结果回来时 ngen 变了（停止 / 重新开读）就丢掉 */
  const run = fn => { chain = chain.then(fn).catch(e => console.warn('[朗读]', e)); return chain }
  const fetchSent = async (f, label) => {
    fetching++
    try { return await f().catch(e => { console.warn(`[朗读] ${label}失败`, e); return null }) } finally { fetching-- }
  }
  /** 取回来的句子记成当前句；在播放就读（暂停中就等继续时读） */
  function commit(s, delay = 0) {
    cur = s
    render()
    if (state === 'playing') say(s, delay)
  }
  const chapterLimit = () => (timer.kind === 'chapter' && timer.section != null ? timer.section : Infinity)

  /** 这一句读完：取下一句（排队，过期就丢） */
  function advance(my) {
    run(async () => {
      if (my !== sgen || state !== 'playing' || !src) return
      const stopWhy = timeUpWhy()
      if (stopWhy) return stop({ say: stopWhy })
      const nav = ngen, from = src
      const s = await fetchSent(() => from.next(chapterLimit()), '取下一句')
      if (nav !== ngen || src !== from || state === 'idle') return
      if (!s) return stop({ say: from.limited?.() ? T('本章读完了，已停止朗读') : from.endWhy?.() || T('读完了'), end: true })
      if (timer.kind === 'chapter' && timer.section != null && s.section > timer.section) return stop({ say: T('本章读完了，已停止朗读') })
      commit(s)
    })
  }

  // ---- 定时 ----
  function timeUpWhy() {
    if (timer.kind === 'chapter' || timer.kind === '0') return null
    return playMs >= Number(timer.kind) * MINUTE() ? T('定时到了，已停止朗读') : null
  }
  function setTimer(kind) {
    timer = { kind, section: null }
    playMs = 0
    if (kind === 'chapter') timer.section = chapterEnd(cur?.section ?? getViewer()?.getPosition?.()?.section ?? 0)
    render()
  }
  const leftText = () => {
    if (timer.kind === 'chapter') return T('读完本章')
    if (timer.kind === '0') return ''
    const left = Math.max(0, Math.ceil((Number(timer.kind) * MINUTE() - playMs) / 1000))
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  }

  // ---- 看门狗 ----
  setInterval(() => {
    const now = Date.now()
    if (state === 'playing') playMs += now - lastTick
    lastTick = now
    if (state !== 'playing') return
    const l = live
    if (l && !l.done) {
      const age = now - l.t
      if (l.started && !synth.speaking && !synth.pending && age > 1200) { console.debug('[朗读] 看门狗：没收到 onend，接着读'); l.finish() }
      else if (synth.paused) synth.resume()
      else if (!l.started && age > 6000) { console.debug('[朗读] 看门狗：迟迟没开口'); l.fail('timeout') }
      else if (l.started && age > 8000 + l.len * 450 / cfg.rate) {
        // 说到一半没了动静：跳过这一小段
        console.debug('[朗读] 看门狗：卡住了')
        try { synth.cancel() } catch {}
        l.finish()
      } else if (!l.local && now - lastKeep > 10000 && synth.speaking) {
        // Chrome 的在线语音讲满 15 秒左右会自己停：隔一会儿 pause + resume 一下
        lastKeep = now
        synth.pause(); synth.resume()
      }
    }
    renderTimer()
  }, 1000)

  // ---- 控制 ----
  async function start() {
    if (!supported) return toast(T('这个浏览器不支持朗读'))
    if (state !== 'idle' || starting) return   // 连点两下只开一次
    const viewer = getViewer()
    if (!viewer?.ttsSource) return toast(T('这本书暂时不支持朗读'))
    const tok = starting = ++startTok
    try {
      await bookLang()
      if (!allVoices().length) await new Promise(r => { synth.addEventListener('voiceschanged', r, { once: true }); setTimeout(r, 1200) })
    } finally { if (starting === tok) starting = 0 }
    if (tok !== startTok || state !== 'idle') return   // 准备期间点了停止（或又开了一次）
    countUse(chooseVoice())
    if (!matching().length && L.code !== 'zh') toast(T('没有找到{lang}的语音，用默认语音读；可以在系统设置里添加语音包', { lang: langName(L.code) }))
    const from = src = viewer.ttsSource({ onDetach: () => { if (state === 'idle' || detached || src !== from) return; detached = true; render() }, note: toast, lang: L.code })
    setState('playing')
    detached = false
    fails = 0
    timer.softStop = false
    playMs = 0; lastTick = Date.now()
    try { synth.cancel(); synth.resume() } catch {}
    startMedia()
    if (state !== 'playing') setMedia('paused')   // 开头这一下就被暂停了（别的标签页、媒体键）
    render()
    const nav = ++ngen
    run(async () => {
      const s = await fetchSent(() => from.begin(), '开始')
      if (nav !== ngen || src !== from || state === 'idle') return
      if (!s) { toast(from.why?.() || T('这里没有可朗读的文字')); return stop({}) }
      if (timer.kind === 'chapter') timer.section = chapterEnd(s.section)
      commit(s)
    })
  }
  function pause() {
    if (state !== 'playing') return
    setState('paused')
    hush()
    setMedia('paused')
    render()
  }
  function resume() {
    if (state !== 'paused') return
    setState('playing')
    fails = 0
    lastTick = Date.now()
    setMedia('playing')
    audio?.play().catch(() => {})
    render()
    // 正在取下一句：等取回来读新的那句；否则从暂停的这句开头重读
    if (!fetching && cur) say(cur)
  }
  function stop({ say: msg } = {}) {
    startTok++   // 还在准备的开读作废
    starting = 0
    if (state === 'idle') return
    ngen++
    setState('idle')
    hush()
    src?.clear?.()
    src = null
    cur = null
    detached = false
    stopMedia()
    render()
    if (msg) toast(msg)
  }
  /** 重新读当前这句（改语速 / 换语音后）。连着改好几次只读最后一次 */
  function restartCurrent() {
    if (state !== 'playing' || !cur || fetching) return
    say(cur, 30)
  }
  function step(dir) {
    if (state === 'idle' || !src) return
    hush()
    const from = src
    run(async () => {
      const nav = ngen
      // 「读完本章」时手动点下一句也不越过本章
      const s = await fetchSent(() => (dir > 0 ? from.next(chapterLimit()) : from.prev()), dir > 0 ? '下一句' : '上一句')
      if (nav !== ngen || src !== from || state === 'idle') return
      if (dir > 0 && (s ? s.section > chapterLimit() : from.limited?.())) return stop({ say: T('本章读完了，已停止朗读') })
      if (!s) {
        toast(dir > 0 ? T('已经是最后一句了') : T('已经是第一句了'))
        // 到头了：接着读当前这句（刚才为了换句已经把它停了），不会停在「播放中」却没声音
        if (state === 'playing' && cur && !fetching) say(cur, 30)
        return
      }
      commit(s, 30)
    })
  }
  /** 手动翻页之后「从这里读」：从现在看到的页（或选中的文字）重新开始 */
  function readHere() {
    if (state === 'idle' || !src) return
    if (state === 'paused') { setState('playing'); fails = 0; setMedia('playing'); audio?.play().catch(() => {}) }
    detached = false
    src.setFollow?.(true)
    hush()
    render()
    const nav = ++ngen, from = src
    run(async () => {
      const s = await fetchSent(() => from.begin(), '从这里读')
      if (nav !== ngen || src !== from || state === 'idle') return
      if (!s) { toast(from.why?.() || T('这里没有可朗读的文字')); return pause() }
      if (timer.kind === 'chapter') timer.section = chapterEnd(s.section)
      commit(s, 30)
    })
  }
  function backToReading() {
    detached = false
    src?.setFollow?.(true)
    src?.reveal?.()
    render()
  }
  const toggle = () => { if (starting) stop({}); else if (state === 'idle') start(); else if (state === 'playing') pause(); else resume() }

  // ---- 系统媒体键 / 锁屏控件 + 静音循环音频 ----
  let audio = null
  function startMedia() {
    try {
      audio ??= Object.assign(new Audio(silentUrl()), { loop: true, volume: 0.05 })
      audio.play().catch(() => {})
      if ('mediaSession' in navigator) {
        const ms = navigator.mediaSession
        ms.metadata = new MediaMetadata({ title: book.title, artist: T('朗读'), album: T('CC伴读'), artwork: [{ src: `${base}/cover` }] })
        const h = (a, f) => { try { ms.setActionHandler(a, f) } catch {} }
        h('play', resume); h('pause', pause); h('stop', () => stop({}))
        h('previoustrack', () => step(-1)); h('nexttrack', () => step(1))
        ms.playbackState = 'playing'
      }
    } catch (e) { console.debug('[朗读] 媒体会话', e) }
  }
  function setMedia(s) {
    try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = s; if (s === 'paused') audio?.pause() } catch {}
  }
  function stopMedia() {
    try {
      audio?.pause()
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'none'
        for (const a of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack']) try { navigator.mediaSession.setActionHandler(a, null) } catch {}
        navigator.mediaSession.metadata = null
      }
    } catch {}
  }
  document.addEventListener('visibilitychange', () => {
    // 回到前台：页面跟着朗读追上来
    if (document.visibilityState === 'visible' && state !== 'idle' && !detached) src?.reveal?.()
  })
  // 离开页面：完整停止（不只是让语音闭嘴：状态、媒体键、句子来源都收掉）
  addEventListener('pagehide', () => { stop({}); try { synth?.cancel() } catch {} })

  // ---- 界面 ----
  const langName = code => ({ zh: T('中文'), en: T('英语'), ja: T('日语'), ko: T('韩语'), fr: T('法语'), de: T('德语'), es: T('西班牙语'), it: T('意大利语'), pt: T('葡萄牙语'), ru: T('俄语') })[code] ?? code
  const ib = (name, size = 16, fill = false) => icon(name, { size, fill })
  function voiceOptions() {
    const cv = chooseVoice()
    let picked = false   // 同一个语音可能在「常用」和「全部语音」里都有，只标一次 selected
    const opt = v => {
      const sel = !picked && !!cv && v.voiceURI === cv.voiceURI
      if (sel) picked = true
      return `<option value="${v.voiceURI.replace(/"/g, '&quot;')}"${sel ? ' selected' : ''}>${v.name.replace(/</g, '&lt;')}</option>`
    }
    const m = matching()
    const others = allVoices().filter(v => !m.includes(v))
    if (!allVoices().length) return `<option>${T('系统默认语音')}</option>`
    const top = topUsed()
    const common = top.length ? `<optgroup label="${T('常用')}" data-g="common">${top.map(opt).join('')}</optgroup>` : ''
    const all = m.length
      ? `<optgroup label="${T('全部语音')}" data-g="all">${m.map(opt).join('')}</optgroup>`
      : `<option value=""${cv ? '' : ' selected'}>${T('没有{lang}语音（用系统默认）', { lang: langName(L?.code) })}</option>`
    return common + all + (others.length ? `<optgroup label="${T('其他语言')}">${others.map(opt).join('')}</optgroup>` : '')
  }
  function render() {
    const on = state !== 'idle'
    bar.hidden = !on
    mainEl.classList.toggle('tts-on', on)
    btn?.classList.toggle('on', on)
    if (btn) btn.title = on ? T('朗读中（R 暂停 / 继续）') : T('朗读（R）')
    if (!on) { bar.innerHTML = ''; return }
    // 控件在朗读过程中保持不重画（拖语速条时不能被打断）：只在骨架不存在时建
    if (!bar.querySelector('.play')) buildBar()
    const play = bar.querySelector('.play')
    play.innerHTML = ib(state === 'playing' ? 'pause' : 'play', 16, true)
    play.title = state === 'playing' ? T('暂停（R）') : T('继续（R）')
    bar.querySelector('.here').hidden = !detached
    bar.querySelector('.back').hidden = !detached
    renderTimer()
  }
  function renderTimer() {
    const el = bar.querySelector('.left')
    if (el) el.textContent = timer.kind === 'chapter' ? '' : leftText()
    if (bar.querySelector('.tm') && bar.querySelector('.tm').value !== timer.kind) bar.querySelector('.tm').value = timer.kind
  }
  function buildBar() {
    bar.innerHTML = `
      <span class="grp">
        <button class="prev" title="${T('上一句')}">${ib('skip-back', 15, true)}</button>
        <button class="play"></button>
        <button class="next" title="${T('下一句')}">${ib('skip-forward', 15, true)}</button>
        <button class="stop" title="${T('停止朗读')}">${ib('square', 14, true)}</button>
      </span>
      <button class="chip here" hidden title="${T('从现在看到的这一页（或选中的文字）开始读')}">${T('从这里读')}</button>
      <button class="chip back" hidden title="${T('回到正在朗读的位置')}">${T('回到朗读处')}</button>
      <span class="sep"></span>
      <span class="grp" title="${T('语速')}"><input type="range" class="rate-in" min="0.5" max="2" step="0.05"><span class="rate" title="${T('点一下恢复 1.0×')}"></span></span>
      <select class="voice" title="${T('语音')}"></select>
      <span class="grp"><select class="tm" title="${T('定时停止')}">${TIMERS.map(([v, f]) => `<option value="${v}">${f()}</option>`).join('')}</select><span class="left"></span></span>`
    const q = s => bar.querySelector(s)
    q('.prev').onclick = () => step(-1)
    q('.next').onclick = () => step(1)
    q('.play').onclick = toggle
    q('.stop').onclick = () => stop({})
    q('.here').onclick = readHere
    q('.back').onclick = backToReading
    const rateIn = q('.rate-in'), rateLbl = q('.rate')
    const showRate = () => { rateLbl.textContent = `${Number(rateIn.value).toFixed(2).replace(/0$/, '')}×` }
    rateIn.value = cfg.rate
    showRate()
    rateIn.oninput = showRate
    rateIn.onchange = () => { cfg.rate = Number(rateIn.value); save(); showRate(); restartCurrent() }
    rateLbl.onclick = () => { rateIn.value = 1; rateIn.onchange() }
    const vs = q('.voice')
    vs.innerHTML = voiceOptions()
    vs.onchange = () => { cfg.voices[L.code] = vs.value; save(); restartCurrent() }
    q('.tm').onchange = e => setTimer(e.target.value)
    q('.tm').value = timer.kind
    // 语音列表是浏览器异步加载的：加载好后刷新下拉框
    synth.onvoiceschanged = () => { if (state !== 'idle' && bar.querySelector('.voice')) bar.querySelector('.voice').innerHTML = voiceOptions() }
  }
  // 朗读时不让按钮抢走焦点（否则空格 / 方向键会落在按钮上）
  bar.addEventListener('mousedown', e => { if (!e.target.closest('select, input')) e.preventDefault() })

  if (btn) btn.onclick = () => toggle()

  return {
    supported,
    /** 朗读中（不含暂停）：阅读时长统计据此把这段时间记作「开着没读」，见 reader.js 的 beat() */
    isPlaying: () => state === 'playing',
    active: () => state !== 'idle',
    toggle, start, stop: () => stop({}), pause, resume,
    // 测试 / 调试用
    _state: () => ({ state, cur, detached, timer, playMs, voice: chooseVoice()?.name }),
  }
}
