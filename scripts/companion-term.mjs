// 伴读窗口用哪个终端（scripts/companion.mjs 和 Gemini 伴读 scripts/companion-agy.mjs 共用）。
// Win10 不能把 Windows Terminal 设为默认终端，双击 .bat 会落在旧的 conhost 里。
// config.json 的 terminal："auto"（默认）= 不在 WT 里且找得到 wt.exe 时用 wt 新窗口重跑启动脚本；"console" = 总在当前窗口。
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { root } from '../server/config.js'

export function findWt() {
  if (process.platform !== 'win32') return null
  try { return execFileSync('where', ['wt'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).split('\n').map(x => x.trim()).find(Boolean) || null } catch { return null }
}

export const wantWt = config => process.platform === 'win32' && config.terminal !== 'console' && !process.env.WT_SESSION && !process.env.MOREAD_IN_WT

/** 用 wt 新窗口重跑 scripts/companion.mjs（参数照旧）。返回 true = 已交给 wt（本进程应退出）；false = 就在当前窗口运行。 */
export async function relaunchInWt() {
  const wt = findWt()
  if (!wt) return false
  const rest = process.argv.slice(2)
  const wtArgs = ['-d', root, process.execPath, path.join(root, 'scripts', 'companion.mjs'), ...rest]
  return await new Promise(resolve => {
    let child
    try { child = spawn(wt, wtArgs, { stdio: 'ignore', env: { ...process.env, MOREAD_IN_WT: '1' } }) } catch { return resolve(false) }
    const timer = setTimeout(() => resolve(true), 8000)   // wt 一般几百毫秒内交接完；超时也当成功，免得重复开
    child.on('error', () => { clearTimeout(timer); resolve(false) })
    child.on('exit', code => { clearTimeout(timer); resolve(code === 0) })
  })
}
