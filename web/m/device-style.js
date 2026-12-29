// 桌面和手机的外观只存当前浏览器，不随书籍进度同步。
const mobile = location.pathname.startsWith('/m/')
const storage = 'moread.look.' + (mobile ? 'phone' : 'desktop')
let prefs = {}
try { prefs = JSON.parse(localStorage.getItem(storage)) || {} } catch {}
const areas = [
  ['all', T('全局'), 'body'],
  ['book', T('正文'), null],
  ['ui', T('书架与菜单'), '.book .t,.bk .t,.cont .t,.topnav,.topnav a,.wrap button,header button,.tabs button,.tabs-m button,.keys button,#displayMenu button,.sheet .seg button'],
  ['toc', T('目录〔页签〕'), '.toc-item,.li[data-i],.li[data-bm]'],
  ['ann', T('批注'), '.card[data-ann],.card[data-ann] .md,.quote,.reply .md,.li[data-ann],.q,.talk .md,#popover .md'],
  ['chat', T('伴读对话'), '.msg .md,.bub,.bub .md,#chatInput,.ask textarea'],
  ['code', T('代码'), '.md code,.md pre'],
]
const fonts = { serif:'serif', sans:'system-ui, sans-serif', mono:'ui-monospace, monospace', kai:'KaiTi, STKaiti, serif', song:'SimSun, "Songti SC", serif' }
const options = [['',T('跟随全局')],['serif',T('衬线')],['sans',T('无衬线')],['mono',T('等宽')],['kai',T('楷体')],['song',T('宋体')]]
export const setting = k => prefs[k]
export function fontStyle(k) {
  const item = prefs[k] || {}, global = prefs.all || {}
  const font = item.font || global.font
  const size = Number(item.size || global.size)
  const custom = String((item.font ? item.custom : global.custom) || '').trim()
  const family = font === 'local' && custom && /^[\p{L}\p{N} ._-]{1,64}$/u.test(custom) ? '"' + custom + '", system-ui, sans-serif'
    : Object.hasOwn(fonts,font) ? fonts[font] : ''
  return { family, size: size >= 11 && size <= 36 ? size : 0 }
}
const sheet = document.createElement('style')
document.head.append(sheet)
function apply() {
  let css = ''
  for (const [k,,targets] of areas) {
    const { family, size } = fontStyle(k)
    if (targets && (family || size)) css += targets + '{' + (family ? 'font-family:' + family + '!important;' : '') + (size ? 'font-size:' + size + 'px!important;' : '') + '}'
  }
  if (!mobile) {
    css += '@media(min-width:860px){'
    if (+prefs.width >= 280 && +prefs.width <= 560) css += '#side{width:min(50vw,' + Number(prefs.width) + 'px)}'
    if (prefs.left) css += 'body:has(#side:not([hidden])){grid-template-columns:auto 1fr}body:has(#side:not([hidden])) main{grid-column:2;grid-row:2}#side{grid-column:1;grid-row:2;border-left:0;border-right:1px solid var(--line)}'
    css += '}'
  }
  if (prefs.pdf && +prefs.pdf >= 0 && +prefs.pdf <= 32) css += '#stage .pdf-container{inset:0 '+Number(prefs.pdf)+'px}'
  sheet.textContent = css
  dispatchEvent(new Event('moread-device-style'))
}
apply()
export function openDeviceStyle() {
  const before = JSON.parse(JSON.stringify(prefs))
  const d = document.createElement('dialog')
  d.id = 'deviceStyle'; d.className = 'reader-dialog'
  d.innerHTML = `<strong>${T('字体与布局')}</strong><p class="muted">${mobile ? T('仅保存在这部手机上') : T('仅保存在这台电脑上')}</p>
    <div class="fontRows"></div><p>${T('PDF 页边距')} <select data-key="pdf"></select></p>
    ${mobile ? `<p>${T('翻页热区')} <select data-key="tap"></select></p><p><label><input type="checkbox" data-key="reverse"> ${T('左侧点按翻到下一页')}</label></p>`
    : `<p>${T('侧栏宽度')} <select data-key="width"></select> <label><input type="checkbox" data-key="left"> ${T('侧栏靠左')}</label></p>
      <p>${T('双栏间距')} <select data-key="gap"></select></p>`}
    <div class="fontActions"><button class="btn" data-default>${T('恢复默认')}</button><button class="btn" data-cancel>${T('取消')}</button><button class="btn primary" data-save>${T('保存')}</button></div>`
  const $ = s => d.querySelector(s)
  const pick = (sel,list,value) => {
    sel.replaceChildren(...list.map(([v,t]) => new Option(t,v)))
    sel.value = value ?? ''
  }
  function draw() {
    $('.fontRows').replaceChildren()
    for (const [k,label] of areas) {
      const row = document.createElement('div')
      row.innerHTML = '<span></span><select></select><select></select><input hidden maxlength="64">'
      const [title,font,size,input] = row.children
      title.textContent = label
      font.ariaLabel = label + ' · ' + T('字体')
      size.ariaLabel = label + ' · ' + T('字号')
      const first = k === 'all' ? T('默认') : T('跟随全局')
      pick(font,[['',first],...options.slice(1),['local',T('本机字体')]],prefs[k]?.font)
      pick(size,[['',first],...[12,13,14,15,16,17,18,19,20,22,24,26,28,30,32].map(n=>[String(n),n+' px'])],prefs[k]?.size)
      input.placeholder = T('输入已安装的字体名')
      input.value = prefs[k]?.custom || ''
      const preview = () => {
        input.hidden = font.value !== 'local'
        const f = fontStyle(k)
        title.style.fontFamily = f.family
        title.style.fontSize = f.size ? f.size+'px' : ''
      }
      font.onchange = size.onchange = input.oninput = () => {
        prefs[k] = { font:font.value, size:size.value, custom:input.value }
        preview(); apply()
        if (k === 'all' && document.activeElement !== input) draw()
      }
      preview()
      $('.fontRows').append(row)
    }
    for (const sel of d.querySelectorAll('[data-key]')) {
      const k = sel.dataset.key
      if (sel.type === 'checkbox') sel.checked = !!prefs[k]
      else {
        const values = { width:[280,320,360,400,460,520], gap:[3,6,9,12], tap:[20,25,30,35,40], pdf:[0,8,16,24,32] }
        pick(sel,[['',T('默认')],...values[k].map(n=>[String(n),n+(['gap','tap'].includes(k)?'%':' px')])],prefs[k])
      }
      sel.onchange = () => { prefs[k] = sel.type === 'checkbox' ? sel.checked : sel.value; apply() }
    }
  }
  $('[data-default]').onclick = () => { prefs = {}; draw(); apply() }
  $('[data-cancel]').onclick = () => d.close()
  $('[data-save]').onclick = () => {
    try { localStorage.setItem(storage, JSON.stringify(prefs)) } catch { return alert(T('保存失败')) }
    d.close('save')
  }
  d.onclose = () => { if (d.returnValue !== 'save') { prefs = before; apply() }; d.remove() }
  draw()
  document.body.append(d)
  d.showModal()
}
document.querySelector('#openLook')?.addEventListener('click',openDeviceStyle)
