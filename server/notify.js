// Windows 原生通知（toast）：读书提醒（server/reminders.js）用。
// 不引入依赖：Windows PowerShell 5.1 自带 WinRT 投影，直接用 Windows.UI.Notifications 弹出。
//   - 通知来源名：在 HKCU\Software\Classes\AppUserModelId\<AUMID> 写 DisplayName / IconUri（没有开始菜单快捷方式的
//     桌面程序也能这样登记，Windows Community Toolkit 的 DesktopNotificationManagerCompat 就是这么做的），通知上显示「CC伴读」和图标；
//   - 点击：activationType="protocol"，launch 写阅读器的 http 地址，Windows 用默认浏览器打开，不需要常驻进程接收回调。
// 没选 node-notifier / SnoreToast：要多带一个 exe（LGPL），来源名同样要靠快捷方式或注册表。
// 测试：MOREAD_TEST_NOTIFY=<文件> 时不弹，把要弹的内容追加到这个文件（一行一条 JSON）。
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { root } from './config.js'

export const AUMID = 'CCReader.Moread'
const ICON = path.join(root, 'web', 'icon.ico')

const xmlEsc = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c])

export function powershell(script, timeout = 20000) {
  const encoded = Buffer.from('[Console]::OutputEncoding = [Text.Encoding]::UTF8\n' + script, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, timeout }, (err, stdout, stderr) => {
      if (err) { err.message = String(stderr || err.message).trim(); return reject(err) }
      resolve(String(stdout).trim())
    })
  })
}

/** 从 web/icon.ico 里取出最大的一帧（这个 ico 每帧都是 PNG）存成 iconPng；返回有没有图标可用。 */
function ensureIcon(iconPng) {
  if (fs.existsSync(iconPng)) return true
  try {
    const b = fs.readFileSync(ICON)
    let best = null
    for (let i = 0; i < b.readUInt16LE(4); i++) {
      const o = 6 + 16 * i
      const w = b[o] || 256, size = b.readUInt32LE(o + 8), off = b.readUInt32LE(o + 12)
      if (b.readUInt32BE(off) === 0x89504e47 && (!best || w > best.w)) best = { w, data: b.subarray(off, off + size) }
    }
    if (!best) return false
    fs.mkdirSync(path.dirname(iconPng), { recursive: true })
    fs.writeFileSync(iconPng, best.data)
    return true
  } catch { return false }
}

/** 通知能不能弹：只支持 Windows（10 及以上）。 */
export const notifySupported = () => process.platform === 'win32' || !!process.env.MOREAD_TEST_NOTIFY

/**
 * 弹一条通知。{ title, body, url, appName, iconPng }：url 是点击后打开的地址；appName 是通知上显示的来源名；
 * iconPng 是来源图标（PNG，放在数据目录里，第一次用时从 web/icon.ico 转出来）。
 */
export async function showToast({ title, body, url, appName = 'CC伴读', iconPng }) {
  const test = process.env.MOREAD_TEST_NOTIFY
  if (test) {
    fs.appendFileSync(test, JSON.stringify({ at: new Date().toISOString(), title, body, url, appName }) + '\n')
    return { ok: true, test: true }
  }
  if (process.platform !== 'win32') throw new Error('notifications are only supported on Windows')
  await powershell(toastScript({ title, body, url, appName, icon: iconPng && ensureIcon(iconPng) ? iconPng : '' }))
  return { ok: true }
}

/**
 * 弹通知的 PowerShell 脚本。书名、路径这些动态数据一律 JSON → UTF-8 → Base64 放进脚本，在脚本里解码，
 * 不拼进 PowerShell 字符串（PowerShell 把 ’ ‘ “ ” 也当引号，单纯把 ' 写成 '' 挡不住）。
 * dry：只解码、把收到的数据原样打印出来（自检用，不弹）。
 */
export function toastScript({ title, body, url, appName, icon = '' }, { dry = false } = {}) {
  const xml = `<toast activationType="protocol" launch="${xmlEsc(url)}"><visual><binding template="ToastGeneric">`
    + `<text>${xmlEsc(title)}</text><text>${xmlEsc(body)}</text></binding></visual></toast>`
  const data = Buffer.from(JSON.stringify({ xml, appName, icon, aumid: AUMID }), 'utf8').toString('base64')
  return [
    `$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`,
    ...(dry ? ['$d | ConvertTo-Json -Compress', 'return'] : []),
    // 登记来源名和图标（每次都写一遍：界面语言换了，来源名跟着换）
    "$key = 'HKCU:\\Software\\Classes\\AppUserModelId\\' + $d.aumid",
    'New-Item -Path $key -Force | Out-Null',
    'Set-ItemProperty -Path $key -Name DisplayName -Value $d.appName',
    'if ($d.icon) { Set-ItemProperty -Path $key -Name IconUri -Value $d.icon }',
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
    '$x.LoadXml($d.xml)',
    '$t = New-Object Windows.UI.Notifications.ToastNotification $x',
    "$t.Tag = 'moread'",
    '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($d.aumid).Show($t)',
    "'ok'",
  ].join('\n')
}
