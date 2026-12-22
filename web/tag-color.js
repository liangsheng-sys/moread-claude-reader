// 标签颜色（1.4）：设置「标签颜色」打开后，每个标签按名字稳定地分到 10 种预设色之一，用户可以给某个标签改选。
// 关掉时 tagCls() 返回空串，页面和以前一模一样（浅灰）。颜色的 CSS 在这里注入，四种主题（浅色 / 米黄 / 豆沙绿 / 深色）各一套，
// 文字对比度都在 4.5:1 以上（scripts/test-tag-suggest.mjs 里算过）。
export const TAG_COLORS = 10
// 色相：红 橙 黄褐 绿 青 蓝 靛 紫 粉 石墨（最后一个饱和度低）
export const HUES = [4, 26, 42, 140, 175, 210, 238, 275, 328, 215]
// 每套主题：[底色 L, 底色 S, 字色 L, 字色 S]（最后一个色相的 S 另算）
export const TONES = { light: [91, 60, 26, 62], sepia: [88, 50, 24, 62], green: [90, 42, 20, 62], dark: [27, 32, 80, 70] }

/** 名字 → 0~9，FNV-1a，同名永远同色。 */
export function autoIndex(name) {
  let h = 0x811c9dc5
  for (const c of String(name)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
  return h % TAG_COLORS
}
export const colorIndex = (name, map = {}) => Number.isInteger(map?.[name]) && map[name] >= 0 && map[name] < TAG_COLORS ? map[name] : autoIndex(name)

export function colors(mode, i) {
  const [bl, bs, fl, fs] = TONES[mode] ?? TONES.light
  const gray = i === TAG_COLORS - 1
  return { bg: `hsl(${HUES[i]} ${gray ? 14 : bs}% ${bl}%)`, fg: `hsl(${HUES[i]} ${gray ? 18 : fs}% ${fl}%)` }
}

export function css() {
  let out = '.tg { border-radius: 9px; padding: 0 7px; margin-right: 3px; white-space: nowrap; }\n.chip.tg { border-color: transparent; }\n'
  for (const mode of Object.keys(TONES)) {
    for (let i = 0; i < TAG_COLORS; i++) {
      const { bg, fg } = colors(mode, i)
      const sel = `html[data-mode="${mode}"] .tc${i}`
      out += `${sel} { background: ${bg}; color: ${fg}; }\n${sel}.on { background: ${fg}; color: ${bg}; }\n`
    }
  }
  return out
}

let prefs = { on: false, map: {} }
/** 页面拿到 /api/settings 之后调用。 */
export function setTagPrefs(tags) {
  prefs = { on: !!tags?.colors, map: tags?.colorMap ?? {} }
  if (prefs.on && !document.getElementById('tagColorCss')) {
    const el = document.createElement('style')
    el.id = 'tagColorCss'
    el.textContent = css()
    document.head.append(el)
  }
}
export const tagColorsOn = () => prefs.on
/** 标签元素要加的 class（颜色关着就是空串）。 */
export const tagCls = name => prefs.on ? ` tg tc${colorIndex(name, prefs.map)}` : ''
export const tagPrefs = () => prefs

/**
 * 给标签选色的面板内容：每个标签一行，10 个色块 + 「自动」。onPick(name, index | null)。
 * 书库页和设置页共用。
 */
export function colorEditor(el, tags, onPick, esc, T) {
  const names = [T('红'), T('橙'), T('黄'), T('绿'), T('青'), T('蓝'), T('靛'), T('紫'), T('粉'), T('石墨')]
  const row = name => {
    const cur = colorIndex(name, prefs.map), own = Number.isInteger(prefs.map[name])
    return `<div class="tcrow"><span class="tg tc${cur}" data-no-i18n>#${esc(name)}</span><span class="tcsw">${Array.from({ length: TAG_COLORS }, (_, i) =>
      `<button class="tcdot tc${i} on${own && cur === i ? ' pick' : ''}" data-tcpick="${i}" data-tcname="${esc(name)}" title="${names[i]}" aria-label="${names[i]}"></button>`).join('')}<button class="tcauto${own ? '' : ' pick'}" data-tcpick="auto" data-tcname="${esc(name)}">${T('自动')}</button></span></div>`
  }
  el.innerHTML = tags.length ? tags.map(row).join('') : `<span class="hint">${T('还没有标签')}</span>`
  el.onclick = e => {
    const b = e.target.closest('[data-tcpick]')
    if (!b) return
    onPick(b.dataset.tcname, b.dataset.tcpick === 'auto' ? null : Number(b.dataset.tcpick))
  }
}
export const editorCss = `
.tcrow { display: flex; align-items: center; gap: 10px; padding: 3px 0; flex-wrap: wrap; }
.tcrow > .tg { min-width: 90px; font-size: 12px; line-height: 20px; }
.tcsw { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.tcdot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid transparent; padding: 0; cursor: pointer; }
.tcdot.pick { border-color: var(--ink); }
.tcauto { font-size: 11px; border: 1px solid var(--line); background: none; border-radius: 10px; padding: 0 8px; color: var(--ink-2); cursor: pointer; }
.tcauto.pick { border-color: var(--ink); color: var(--ink); }
`
