// 桌面 / 开始菜单快捷方式：「CC伴读」（启动阅读器）、「和Claude一起读」，开始菜单里另有「更新 CC伴读」。
// 用法：node scripts/shortcuts.mjs [--desktop] [--startmenu] [--lang <语言代码>]（都不写 = 两处都建，名字按语言）。一行安装（scripts/install.ps1）和设置页按钮都调它。
// 只用 Node 内置模块；.lnk 由 PowerShell 的 WScript.Shell 生成，脚本走 -EncodedCommand，中文路径不会被代码页弄乱。
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ICON = path.join(root, 'web', 'icon.ico')

// 快捷方式名跟界面语言走（界面里提到它们时用的是同样的名字，见 web/locales）。.bat 文件名不变。
// WindowStyle：1 普通，7 最小化（启动阅读器那个黑窗口只闪三秒，最小化不打扰）
const NAMES = {
  'zh-CN': { reader: 'CC伴读', companion: '和Claude一起读', update: '更新 CC伴读', menu: 'CC伴读' },
  'zh-TW': { reader: 'CC伴讀', companion: '和Claude一起讀', update: '更新 CC伴讀', menu: 'CC伴讀' },
  en: { reader: 'CC Reader', companion: 'Read with Claude', update: 'Update CC Reader', menu: 'CC Reader' },
  ja: { reader: 'CC Reader', companion: 'Claude と一緒に読む', update: 'CC Reader を更新', menu: 'CC Reader' },
  ko: { reader: 'CC Reader', companion: 'Claude와 함께 읽기', update: 'CC Reader 업데이트', menu: 'CC Reader' },
}
const DESC = {
  'zh-CN': ['打开 CC伴读 阅读器', '启动 Claude Code 伴读', '检查并安装 CC伴读 的新版本'],
  'zh-TW': ['開啟 CC伴讀 閱讀器', '啟動 Claude Code 伴讀', '檢查並安裝 CC伴讀 的新版本'],
  en: ['Open the CC Reader', 'Start reading with Claude Code', 'Check for and install CC Reader updates'],
  ja: ['CC Reader を開く', 'Claude Code と一緒に読む', 'CC Reader の新しいバージョンを確認してインストール'],
  ko: ['CC Reader 열기', 'Claude Code와 함께 읽기 시작', 'CC Reader 새 버전 확인 및 설치'],
}
/** 语言代码（zh-CN、zh-Hant-TW、en-US、ja-JP…）→ 支持的界面语言，和 web/i18n.js 的规则一样 */
export function pickLang(l) {
  l = String(l ?? '').toLowerCase()
  if (l.startsWith('zh')) return /tw|hk|mo|hant/.test(l) ? 'zh-TW' : 'zh-CN'
  return ['en', 'ja', 'ko'].find(s => l.startsWith(s)) ?? 'en'
}
const items = lang => {
  const n = NAMES[lang] ?? NAMES.en, d = DESC[lang] ?? DESC.en
  return [
    { key: 'reader', name: n.reader, target: '启动阅读器.bat', style: 7, desc: d[0], where: ['desktop', 'startmenu'] },
    { key: 'companion', name: n.companion, target: '和Claude一起读.bat', style: 1, desc: d[1], where: ['desktop', 'startmenu'] },
    { key: 'update', name: n.update, target: '更新.bat', style: 1, desc: d[2], where: ['startmenu'] },
  ]
}

/**
 * 建快捷方式的 PowerShell 脚本：路径、名字这些动态数据 JSON → Base64 传进去、在脚本里解码，不拼进 PowerShell 字符串
 * （PowerShell 把 ’ ‘ “ ” 也当引号，文件夹名里有它们时单纯转义 ' 挡不住）。
 * list：[{ lnk, target, args?, workdir, style?, desc, icon? }]。dry：只打印解码出来的数据（自检用）。
 */
export function shortcutScript(list, { dry = false } = {}) {
  const data = Buffer.from(JSON.stringify(list), 'utf8').toString('base64')
  return [
    `$list = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`,
    ...(dry ? ['ConvertTo-Json -InputObject @($list) -Compress', 'return'] : []),
    '$sh = New-Object -ComObject WScript.Shell',
    'foreach ($it in @($list)) {',
    '  New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($it.lnk)) | Out-Null',
    '  $s = $sh.CreateShortcut($it.lnk)',
    '  $s.TargetPath = $it.target',
    '  if ($it.args) { $s.Arguments = $it.args }',
    '  $s.WorkingDirectory = $it.workdir',
    '  if ($it.style) { $s.WindowStyle = [int]$it.style }',
    '  $s.Description = $it.desc',
    '  if ($it.icon) { $s.IconLocation = $it.icon }',
    '  $s.Save()',
    '}',
  ].join('\n')
}
const iconLoc = () => fs.existsSync(ICON) ? ICON + ',0' : ''

export function powershell(script) {
  const encoded = Buffer.from('[Console]::OutputEncoding = [Text.Encoding]::UTF8\n' + script, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => {
      if (err) { err.message = String(stderr || err.message).trim(); return reject(err) }
      resolve(String(stdout).trim())
    })
  })
}

// 桌面可能被 OneDrive 重定向，问系统要真实位置
let folders = null
async function specialFolders() {
  if (process.platform !== 'win32') throw new Error('快捷方式只支持 Windows')
  // 测试用：MOREAD_SHORTCUT_DIR 把「桌面」「开始菜单」换成这个目录下的两个子目录，不碰真的桌面
  const t = process.env.MOREAD_SHORTCUT_DIR
  if (t) return { desktop: path.join(t, 'desktop'), programs: path.join(t, 'startmenu'), startup: path.join(t, 'startup') }
  folders ??= JSON.parse(await powershell(`@{ desktop = [Environment]::GetFolderPath('Desktop'); programs = [Environment]::GetFolderPath('Programs'); startup = [Environment]::GetFolderPath('Startup') } | ConvertTo-Json -Compress`))
  return folders
}
// 开始菜单里的文件夹也按语言起名
const dirOf = (f, where, lang) => where === 'desktop' ? f.desktop : path.join(f.programs, (NAMES[lang] ?? NAMES.en).menu)

// 换了语言重建时，删掉别的语言名字的旧快捷方式（只删我们自己建的那几个名字），开始菜单里空了的旧文件夹也删掉
function removeOtherLangs(f, lang) {
  for (const [l, n] of Object.entries(NAMES)) {
    if (l === lang) continue
    for (const it of items(l)) {
      for (const where of it.where) {
        const dir = dirOf(f, where, l)
        const own = items(lang).find(x => x.key === it.key)
        if (dir === dirOf(f, where, lang) && own.name === it.name) continue
        try { fs.rmSync(path.join(dir, `${it.name}.lnk`), { force: true }) } catch {}
      }
    }
    const menu = dirOf(f, 'startmenu', l)
    if (menu !== dirOf(f, 'startmenu', lang)) { try { if (!fs.readdirSync(menu).length) fs.rmdirSync(menu) } catch {} }
  }
}

const lnkPath = (dir, item) => path.join(dir, `${item.name}.lnk`)

/** 现状：{ desktop: bool, startmenu: bool }（这种语言名字的快捷方式都在 = true） */
export async function shortcutStatus(lang = 'zh-CN') {
  const f = await specialFolders()
  const has = where => items(lang).filter(i => i.where.includes(where)).every(i => fs.existsSync(lnkPath(dirOf(f, where, lang), i)))
  return { desktop: has('desktop'), startmenu: has('startmenu') }
}

/** 建（或覆盖重建，比如程序文件夹挪了位置）快捷方式；返回建好的 .lnk 路径 */
export async function createShortcuts({ desktop = true, startmenu = true, lang = 'zh-CN' } = {}) {
  const f = await specialFolders()
  removeOtherLangs(f, lang)
  const list = []
  for (const where of ['desktop', 'startmenu']) {
    if (!(where === 'desktop' ? desktop : startmenu)) continue
    const dir = dirOf(f, where, lang)
    for (const item of items(lang).filter(i => i.where.includes(where))) {
      list.push({ lnk: lnkPath(dir, item), target: path.join(root, item.target), workdir: root, style: item.style, desc: item.desc, icon: iconLoc() })
    }
  }
  if (list.length) await powershell(shortcutScript(list))
  return list.map(x => x.lnk)
}

// ---------- 开机启动 ----------
// 「启动」文件夹里放一个快捷方式：wscript 跑 scripts/autostart.vbs，它用隐藏窗口运行 node scripts/autostart.mjs，
// 静默拉起阅读器服务（不开浏览器、没有黑窗口）；带 /open 时服务起来后也打开阅读器。
// 快捷方式名和桌面上的「CC伴读」一样（按语言），换语言、关掉时把所有语言名字的都删掉。
const startupNames = () => [...new Set(Object.values(NAMES).map(n => n.reader))]
const WSCRIPT = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe')

/** { enabled }：「启动」文件夹里有没有我们的快捷方式 */
export async function startupStatus() {
  const f = await specialFolders()
  return { enabled: startupNames().some(n => fs.existsSync(path.join(f.startup, `${n}.lnk`))) }
}

/** 打开 / 关掉开机启动。open：开机时也打开阅读器 */
export async function setStartup({ enabled, open = false, lang = 'zh-CN' }) {
  const f = await specialFolders()
  for (const n of startupNames()) { try { fs.rmSync(path.join(f.startup, `${n}.lnk`), { force: true }) } catch {} }
  if (!enabled) return startupStatus()
  const name = (NAMES[lang] ?? NAMES.en).reader
  const lnk = path.join(f.startup, `${name}.lnk`)
  const vbs = path.join(root, 'scripts', 'autostart.vbs')
  await powershell(shortcutScript([{ lnk, target: WSCRIPT, args: `"${vbs}"${open ? ' /open' : ''}`, workdir: root, desc: (DESC[lang] ?? DESC.en)[0], icon: iconLoc() }]))
  return startupStatus()
}

// 手机阅读的看门程序（scripts/phone-door.mjs）：登录时静默运行，阅读器没开时手机能把它打开
const DOOR = { 'zh-CN': ['CC伴读 手机唤醒', '阅读器没开时，让手机能打开它'], 'zh-TW': ['CC伴讀 手機喚醒', '閱讀器沒開時，讓手機能開啟它'], en: ['CC Reader phone wake-up', 'Lets your phone open the reader when it is closed'], ja: ['CC Reader スマホ起動', 'リーダーが閉じているとき、スマホから開けるようにします'], ko: ['CC Reader 휴대폰 깨우기', '리더가 닫혀 있을 때 휴대폰에서 열 수 있게 합니다'] }
export async function setDoorStartup({ enabled, lang = 'zh-CN' }) {
  // 测试环境不碰真的「启动」文件夹
  if (process.platform !== 'win32' || (process.env.MOREAD_DATA_DIR && !process.env.MOREAD_SHORTCUT_DIR)) return
  const f = await specialFolders()
  for (const [n] of Object.values(DOOR)) { try { fs.rmSync(path.join(f.startup, `${n}.lnk`), { force: true }) } catch {} }
  if (!enabled) return
  const [name, desc] = DOOR[lang] ?? DOOR.en
  await powershell(shortcutScript([{ lnk: path.join(f.startup, `${name}.lnk`), target: WSCRIPT, args: `"${path.join(root, 'scripts', 'hidden.vbs')}" "phone-door"`, workdir: root, desc, icon: iconLoc() }]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const both = !args.includes('--desktop') && !args.includes('--startmenu')
  // --lang <语言代码>：安装脚本传系统界面语言（如 zh-CN、en-US）；不传按 zh-CN
  const li = args.indexOf('--lang')
  const lang = pickLang(li >= 0 ? args[li + 1] : 'zh-CN')
  try {
    const made = await createShortcuts({ desktop: both || args.includes('--desktop'), startmenu: both || args.includes('--startmenu'), lang })
    for (const m of made) console.log(`已创建快捷方式：${m}`)
  } catch (e) {
    console.error(`创建快捷方式失败：${e.message}`)
    process.exitCode = 1
  }
}
