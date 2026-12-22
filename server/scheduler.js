// 读书提醒不依赖阅读器运行（1.2）：
//   - Windows 任务计划程序里注册当前用户的任务「CCReader Reminders」，每 15 分钟经隐藏窗口（scripts/hidden.vbs）
//     运行 scripts/remind-tick.mjs 一次：服务在跑就请服务提醒，没跑就自己读数据目录提醒，然后退出。
//     睡眠时错过的会在醒来后补跑（StartWhenAvailable），用电池时也跑。不需要管理员。
//   - 注册 URL 协议 ccreader://（HKCU\Software\Classes）：通知点击打开 ccreader://open?book=<id>，
//     由 scripts/open-book.mjs 先确保服务在跑，再用浏览器打开那本书。服务没开着也能点开。
// 关掉提醒时任务和协议都删掉；`node scripts/remind-tick.mjs --uninstall` 也能手动清干净。
// 动态数据（路径、任务名）一律 JSON → Base64 传进固定的 PowerShell 脚本里解码，不拼字符串。
// 测试环境（设了 MOREAD_DATA_DIR / MOREAD_PORT）默认不注册，免得盖掉真的任务；要测就同时给 MOREAD_REMIND_TASK 和 MOREAD_PROTOCOL。
import path from 'node:path'
import { root } from './config.js'
import { powershell } from './notify.js'
import { encodeEnv } from '../scripts/env-args.mjs'

export const TASK = process.env.MOREAD_REMIND_TASK || 'CCReader Reminders'
export const PROTO = /^[a-z][a-z0-9+.-]{1,30}$/.test(process.env.MOREAD_PROTOCOL ?? '') ? process.env.MOREAD_PROTOCOL : 'ccreader'
export const INTERVAL_MIN = 15
const WSCRIPT = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe')
const HIDDEN = path.join(root, 'scripts', 'hidden.vbs')

const testEnv = () => !!(process.env.MOREAD_DATA_DIR || process.env.MOREAD_PORT)
/** 能不能用计划任务 + 协议：Windows；测试环境要显式给任务名和协议名 */
export const schedulerAllowed = () => process.platform === 'win32' && (!testEnv() || !!(process.env.MOREAD_REMIND_TASK && process.env.MOREAD_PROTOCOL))

/**
 * 当前进程用的端口、数据目录、书库（测试时）和任务名、协议名，原样带给任务和协议启动的脚本，否则它们会去用默认的 data / 8848。
 * 打成一个 Base64 参数 `--env <…>`（路径里的中文、空格都不用转义）；正式安装是 `--env e30=`（{}）。
 * 始终带上：协议地址里若被塞进引号和假参数，参数个数就对不上，scripts/open-book.mjs 会拒绝。
 */
export function envArgs() {
  const env = {}
  if (process.env.MOREAD_PORT) env.port = String(Number(process.env.MOREAD_PORT))
  if (process.env.MOREAD_DATA_DIR) env.data = path.resolve(root, process.env.MOREAD_DATA_DIR)
  if (process.env.MOREAD_LIBRARY_DIR) env.library = path.resolve(root, process.env.MOREAD_LIBRARY_DIR)
  if (process.env.MOREAD_REMIND_TASK) env.task = TASK
  if (process.env.MOREAD_PROTOCOL) env.protocol = PROTO
  return ['--env', encodeEnv(env)]
}
const quoteArgs = list => list.map(a => `"${a}"`).join(' ')

/** ccreader://open?book=<id> | ?page=lists | （空）→ 要打开的页面路径；不合格返回 null（只接受书 id 的字符集） */
const PAGES = Object.freeze(Object.assign(Object.create(null), { lists: '/lists.html', library: '/' }))
export function parseOpenUrl(url) {
  const m = /^([a-z][a-z0-9+.-]*):\/\/open\/?(?:\?(book|page)=([A-Za-z0-9_-]{1,64}))?\/?$/.exec(String(url ?? ''))
  if (!m || m[1] !== PROTO) return null
  if (!m[2]) return '/'
  if (m[2] === 'book') return `/reader.html?id=${m[3]}`
  // 显式白名单：不能用普通对象查表（?page=constructor 会取到继承属性）
  return Object.hasOwn(PAGES, m[3]) ? PAGES[m[3]] : null
}
export const openUrl = ({ book, page } = {}) => `${PROTO}://open${book ? `?book=${book}` : page ? `?page=${page}` : ''}`

// 出错就停（非终止错误也算），脚本只在最后核验通过时输出 ok；调用方见不到 ok 就当失败
const run = async (data, body) => expectOk(await powershell([
  "$ErrorActionPreference = 'Stop'",
  `$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(JSON.stringify(data), 'utf8').toString('base64')}')) | ConvertFrom-Json`,
  ...body,
].join('\n'), 60000))
export function expectOk(out) {
  if (String(out).trim().split(/\r?\n/).pop() !== 'ok') throw new Error(`PowerShell 没有确认成功：${String(out).slice(0, 200)}`)
  return out
}

/** 计划任务的 PowerShell 脚本（自检里用 dry 只解码打印） */
export function taskScript(data, { dry = false } = {}) {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(JSON.stringify(data), 'utf8').toString('base64')}')) | ConvertFrom-Json`,
    ...(dry ? ['$d | ConvertTo-Json -Compress', 'return'] : []),
    '$a = New-ScheduledTaskAction -Execute $d.exe -Argument $d.args -WorkingDirectory $d.cwd',
    '$t = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $d.minutes)',
    // 不设 Duration = 无限重复
    "$t.Repetition.Duration = ''",
    '$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew',
    'Register-ScheduledTask -TaskName $d.name -Action $a -Trigger $t -Settings $s -Description $d.desc -Force | Out-Null',
    // 核验：任务真的在、动作是我们的
    '$g = Get-ScheduledTask -TaskName $d.name',
    "if ($g.Actions[0].Execute -ne $d.exe -or $g.Actions[0].Arguments -ne $d.args) { throw 'task action mismatch' }",
    "'ok'",
  ].join('\n')
}

export async function registerTask() {
  expectOk(await powershell(taskScript({
    name: TASK, exe: WSCRIPT, cwd: root, minutes: INTERVAL_MIN,
    args: quoteArgs([HIDDEN, 'remind-tick', ...envArgs()]),
    desc: 'CC Reader: daily reading reminder (runs a short script every 15 minutes)',
  }), 60000))
}
export async function taskExists() {
  return (await run({ name: TASK }, ["if (Get-ScheduledTask -TaskName $d.name -ErrorAction SilentlyContinue) { 'yes' } else { 'no' }", "'ok'"])).startsWith('yes')
}
export async function unregisterTask() {
  await run({ name: TASK }, [
    'if (Get-ScheduledTask -TaskName $d.name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $d.name -Confirm:$false }',
    "if (Get-ScheduledTask -TaskName $d.name -ErrorAction SilentlyContinue) { throw 'task still there' }",
    "'ok'",
  ])
}

/** 注册 URL 协议：点 ccreader://… 时隐藏运行 scripts/open-book.mjs */
export async function registerProtocol() {
  const command = `"${WSCRIPT}" "${HIDDEN}" open-book "%1" ${quoteArgs(envArgs())}`
  await run({ key: `HKCU:\\Software\\Classes\\${PROTO}`, label: 'URL:CC Reader', command }, [
    'New-Item -Path $d.key -Force | Out-Null',
    "Set-ItemProperty -Path $d.key -Name '(default)' -Value $d.label",
    "Set-ItemProperty -Path $d.key -Name 'URL Protocol' -Value ''",
    "$c = $d.key + '\\shell\\open\\command'",
    'New-Item -Path $c -Force | Out-Null',
    "Set-ItemProperty -Path $c -Name '(default)' -Value $d.command",
    // 核验：读回来和写进去的一样
    "if ((Get-ItemProperty -Path $c).'(default)' -ne $d.command -or $null -eq (Get-ItemProperty -Path $d.key).'URL Protocol') { throw 'protocol not registered' }",
    "'ok'",
  ])
}
export async function unregisterProtocol() {
  await run({ key: `HKCU:\\Software\\Classes\\${PROTO}` }, ['if (Test-Path $d.key) { Remove-Item -Path $d.key -Recurse -Force }', "if (Test-Path $d.key) { throw 'protocol still there' }", "'ok'"])
}

// ---------- 跟着「读书提醒」开关走 ----------
// 打开：注册（-Force 覆盖，安装目录挪过也会改对；1.1 升级上来的、任务被删了的，服务启动时补上）；关掉：删掉任务和协议。
// 多次调用排队执行，最后一次说了算。
let state = { task: false, protocol: false, error: null }
let chain = Promise.resolve()
export const schedulerState = () => ({ allowed: schedulerAllowed(), ...state })
export function syncScheduler(enabled) {
  const run = chain.catch(() => {}).then(async () => {
    if (!schedulerAllowed()) return
    try {
      if (enabled) {
        await Promise.all([registerTask(), registerProtocol()])
        state = { task: true, protocol: true, error: null }
      } else {
        await Promise.all([unregisterTask(), unregisterProtocol()])
        state = { task: false, protocol: false, error: null }
      }
    } catch (e) {
      state = { ...state, error: e.message }
      throw e
    }
  })
  chain = run
  return run
}
