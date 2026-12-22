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
const psq = s => `'${String(s).replace(/'/g, "''")}'`

function powershell(script, timeout = 20000) {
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
  const xml = `<toast activationType="protocol" launch="${xmlEsc(url)}"><visual><binding template="ToastGeneric">`
    + `<text>${xmlEsc(title)}</text><text>${xmlEsc(body)}</text></binding></visual></toast>`
  const key = `HKCU:\\Software\\Classes\\AppUserModelId\\${AUMID}`
  const script = [
    // 登记来源名和图标（每次都写一遍：界面语言换了，来源名跟着换）
    `New-Item -Path ${psq(key)} -Force | Out-Null`,
    `Set-ItemProperty -Path ${psq(key)} -Name DisplayName -Value ${psq(appName)}`,
    ...(iconPng && ensureIcon(iconPng) ? [`Set-ItemProperty -Path ${psq(key)} -Name IconUri -Value ${psq(iconPng)}`] : []),
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `$x.LoadXml(${psq(xml)})`,
    '$t = New-Object Windows.UI.Notifications.ToastNotification $x',
    `$t.Tag = 'moread'`,
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(${psq(AUMID)}).Show($t)`,
    `'ok'`,
  ].join('\n')
  await powershell(script)
  return { ok: true }
}
