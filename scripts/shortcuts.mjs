// 桌面 / 开始菜单快捷方式：「CC伴读」（启动阅读器）、「和Claude一起读」，开始菜单里另有「更新 CC伴读」。
// 用法：node scripts/shortcuts.mjs [--desktop] [--startmenu]（都不写 = 两处都建）。一行安装（scripts/install.ps1）和设置页按钮都调它。
// 只用 Node 内置模块；.lnk 由 PowerShell 的 WScript.Shell 生成，脚本走 -EncodedCommand，中文路径不会被代码页弄乱。
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ICON = path.join(root, 'web', 'icon.ico')
const MENU_DIR = 'CC伴读'

// WindowStyle：1 普通，7 最小化（启动阅读器那个黑窗口只闪三秒，最小化不打扰）
const ITEMS = [
  { name: 'CC伴读', target: '启动阅读器.bat', style: 7, desc: '打开 CC伴读 阅读器', where: ['desktop', 'startmenu'] },
  { name: '和Claude一起读', target: '和Claude一起读.bat', style: 1, desc: '启动 Claude Code 伴读', where: ['desktop', 'startmenu'] },
  { name: '更新 CC伴读', target: '更新.bat', style: 1, desc: '检查并安装 CC伴读 的新版本', where: ['startmenu'] },
]

const q = s => `'${String(s).replace(/'/g, "''")}'`

function powershell(script) {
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
  if (t) return { desktop: path.join(t, 'desktop'), startmenu: path.join(t, 'startmenu', MENU_DIR) }
  folders ??= JSON.parse(await powershell(`@{ desktop = [Environment]::GetFolderPath('Desktop'); startmenu = Join-Path ([Environment]::GetFolderPath('Programs')) ${q(MENU_DIR)} } | ConvertTo-Json -Compress`))
  return folders
}

const lnkPath = (dir, item) => path.join(dir, `${item.name}.lnk`)

/** 现状：{ desktop: bool, startmenu: bool }（该处的快捷方式都在 = true） */
export async function shortcutStatus() {
  const f = await specialFolders()
  const has = where => ITEMS.filter(i => i.where.includes(where)).every(i => fs.existsSync(lnkPath(f[where], i)))
  return { desktop: has('desktop'), startmenu: has('startmenu') }
}

/** 建（或覆盖重建，比如程序文件夹挪了位置）快捷方式；返回建好的 .lnk 路径 */
export async function createShortcuts({ desktop = true, startmenu = true } = {}) {
  const f = await specialFolders()
  const made = []
  const lines = ['$sh = New-Object -ComObject WScript.Shell']
  for (const where of ['desktop', 'startmenu']) {
    if (!(where === 'desktop' ? desktop : startmenu)) continue
    lines.push(`New-Item -ItemType Directory -Force -Path ${q(f[where])} | Out-Null`)
    for (const item of ITEMS.filter(i => i.where.includes(where))) {
      const lnk = lnkPath(f[where], item)
      lines.push(`$s = $sh.CreateShortcut(${q(lnk)})`, `$s.TargetPath = ${q(path.join(root, item.target))}`, `$s.WorkingDirectory = ${q(root)}`,
        `$s.WindowStyle = ${item.style}`, `$s.Description = ${q(item.desc)}`, ...(fs.existsSync(ICON) ? [`$s.IconLocation = ${q(ICON + ',0')}`] : []), '$s.Save()')
      made.push(lnk)
    }
  }
  if (made.length) await powershell(lines.join('\n'))
  return made
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const both = !args.includes('--desktop') && !args.includes('--startmenu')
  try {
    const made = await createShortcuts({ desktop: both || args.includes('--desktop'), startmenu: both || args.includes('--startmenu') })
    for (const m of made) console.log(`已创建快捷方式：${m}`)
  } catch (e) {
    console.error(`创建快捷方式失败：${e.message}`)
    process.exitCode = 1
  }
}
