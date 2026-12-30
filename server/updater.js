// 一键更新（只支持 git clone 的安装）：查 GitHub 上有没有新版本、列出新版的更新日志、快进到新版本。
// 只用 Node 内置模块：更新把依赖装坏、服务起不来时，「更新.bat」（scripts/update.mjs）仍然能跑、能退回去。
//
// 检查：git fetch 之后比较本地分支和它的远程分支（一般是 origin/main），远程 package.json 的版本号、CHANGELOG 里新出的几节。
// 更新（apply，在独立进程里跑，服务自己不能边跑边换掉自己）：
//   写更新锁 → 停服务 → git merge --ff-only → 依赖变了才 npm install → 去锁、用新代码拉起服务
//   任何一步失败、或新代码起不来：git reset --keep 回到更新前（依赖也装回去），用旧代码拉起服务。结果写 data/update-result.json。
// 只做快进：本地改过被跟踪的文件、有自己的提交、不在分支上时不更新，说明原因。data/、书库、config.local.json 都不入库，不受影响。
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { root } from './config.js'
import { dataDir, ensureServer, stopServer, alive, updateLock } from './launcher.js'
import { checkMacNativeDeps, macInstallArgs, writeStamp } from '../scripts/ensure-deps.mjs'
import { L } from '../scripts/cli-lang.mjs'

export const REPO_URL = 'https://github.com/liangsheng-sys/moread-claude-reader'
const CHECK_FILE = path.join(dataDir, 'update-check.json')
const RESULT_FILE = path.join(dataDir, 'update-result.json')
const POPUP_FILE = path.join(dataDir, 'update-popup.json')   // { lastShownAt, dismissedVersion }：打开书库页时的更新提醒
export const LOG_FILE = path.join(dataDir, 'update.log')
// npm install 可能顺手改写的文件：不算「用户改过」，更新前还原
const GENERATED = ['package-lock.json']

// Windows 里阅读器有时由桌面快捷方式启动，PATH 没带上 Git 的目录。
// 优先使用明确配置，再检查常见安装位置，最后回退到 PATH 中的 git。
const gitExecutable = (() => {
  if (process.env.MOREAD_GIT && fs.existsSync(process.env.MOREAD_GIT)) return process.env.MOREAD_GIT
  if (process.platform !== 'win32') return 'git'
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA, process.env.USERPROFILE]
  const candidates = [
    path.join(roots[0] ?? '', 'Git', 'cmd', 'git.exe'),
    path.join(roots[1] ?? '', 'Git', 'cmd', 'git.exe'),
    path.join(roots[2] ?? '', 'Programs', 'Git', 'cmd', 'git.exe'),
    path.join(roots[3] ?? '', 'scoop', 'shims', 'git.exe'),
  ]
  return candidates.find(fs.existsSync) ?? 'git'
})()

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)) }

function git(args, { timeout = 20000, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile(gitExecutable, ['-c', 'core.quotepath=false', ...args], { cwd: root, timeout, windowsHide: true, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (!err) return resolve(raw ? String(stdout) : String(stdout).trim())
      const msg = String(stderr ?? '').trim()
      if (msg) err.message = msg
      reject(err)
    })
  })
}

const versionOf = text => { try { return JSON.parse(text).version ?? null } catch { return null } }
export const localVersion = () => versionOf(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

/** 比较 主.功能.修复；a > b 返回正数 */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

/** CHANGELOG.md 里比 since 新的几节：[{ version, title, body }]，新的在前 */
export function changelogSince(text, since) {
  const out = []
  for (const part of String(text ?? '').split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n')
    const title = (nl < 0 ? part : part.slice(0, nl)).trim()
    const version = title.match(/^v?(\d+\.\d+\.\d+)/)?.[1]
    if (!version || (since && compareVersions(version, since) <= 0)) continue
    out.push({ version, title, body: (nl < 0 ? '' : part.slice(nl + 1)).trim() })
  }
  return out
}

/**
 * 看看能不能更新（不联网，比的是上次 fetch 拿到的远程分支）。
 * 返回 { version, kind: 'git'|'download'|'nogit', branch, upstream, ahead, behind, dirty, remoteVersion, notes, commits, available, canUpdate, reason }
 */
export async function inspect() {
  const version = localVersion()
  const base = { version, repoUrl: REPO_URL, available: false, canUpdate: false }
  if (!fs.existsSync(path.join(root, '.git'))) {
    return { ...base, kind: 'download', reasonCode: 'download', reason: '这份 CC伴读 不是用 git clone 装的，没法一键更新。到 GitHub 下载新版本，解压后覆盖到这个文件夹即可（书、批注、设置都在 data、书库 文件夹和 config.local.json 里，不会被覆盖）。' }
  }
  try { await git(['--version']) } catch (e) {
    if (e.code !== 'ENOENT') return { ...base, kind: 'git-error', reasonCode: 'gitError', reason: `找到了 Git，但系统暂时不能启动它（${e.code ?? '未知错误'}）。请关闭占用阅读器的安全软件后重开。` }
    return { ...base, kind: 'nogit', reasonCode: 'nogit', reason: '没找到 git 命令。装好 Git（https://git-scm.com）后重开阅读器再试。' }
  }
  const info = { ...base, kind: 'git' }
  info.branch = await git(['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')
  if (!info.branch) return { ...info, reasonCode: 'detached', reason: '当前没有停在任何分支上（detached HEAD），不自动更新。' }
  info.upstream = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).catch(() => '')
  if (!info.upstream && info.branch.startsWith('local/')) {
    const hasMain = await git(['show-ref', '--verify', '--quiet', 'refs/remotes/origin/main']).then(() => true, () => false)
    if (hasMain) info.upstream = 'origin/main'
  }
  if (!info.upstream) return { ...info, reasonCode: 'noUpstream', reasonVars: { branch: info.branch }, reason: `分支 ${info.branch} 没有对应的远程分支，不知道去哪儿取新版本。` }
  const upstream = info.upstream
  const [ahead, behind] = (await git(['rev-list', '--left-right', '--count', `HEAD...${upstream}`])).split(/\s+/).map(Number)
  Object.assign(info, { ahead, behind })
  info.dirty = (await git(['status', '--porcelain', '--untracked-files=no'], { raw: true })).split('\n').filter(Boolean)
    .map(l => l.slice(3).replace(/^"|"$/g, '')).filter(f => !GENERATED.includes(f))
  if (!behind && !ahead) return { ...info, upToDate: true }
  info.remoteVersion = versionOf(await git(['show', `${upstream}:package.json`]).catch(() => '')) ?? version
  info.notes = changelogSince(await git(['show', `${upstream}:CHANGELOG.md`]).catch(() => ''), version)
  // 远程有新提交但还没发新版本号（或 CHANGELOG 没写）：列出提交说明
  info.commits = (await git(['log', '--format=%s', '-n', '30', `HEAD..${upstream}`]).catch(() => '')).split('\n').filter(Boolean)
  info.available = true
  if (ahead) return { ...info, reasonCode: 'ahead', reasonVars: { n: ahead }, reason: `你在本地做过 ${ahead} 个提交，和 GitHub 上的新版本分叉了，一键更新只做快进，不帮你合并。请自己用 git pull 合并。` }
  if (info.dirty.length) return { ...info, reasonCode: 'dirty', reasonVars: { files: info.dirty.slice(0, 8).join('、'), more: info.dirty.length > 8 ? info.dirty.length : 0 }, reason: `你改过这些文件，更新可能冲掉你的改动：${info.dirty.slice(0, 8).join('、')}${info.dirty.length > 8 ? ` 等 ${info.dirty.length} 个` : ''}。先把改动挪走（git stash）或撤销后再更新。` }
  return { ...info, canUpdate: true }
}

/** 联网检查：git fetch 之后 inspect。结果（含检查时间、联网失败的原因）存在 data/update-check.json */
export async function check() {
  let fetchError = null
  if (fs.existsSync(path.join(root, '.git'))) {
    try { await git(['fetch', '--quiet', '--no-tags'], { timeout: 60000 }) } catch (e) { fetchError = e.killed ? '连接 GitHub 超时' : String(e.message).split('\n').slice(-1)[0] }
  }
  const saved = { checkedAt: Date.now(), fetchError }
  writeJson(CHECK_FILE, saved)
  return { ...await inspect(), ...saved }
}

export const lastCheck = () => readJson(CHECK_FILE, {})
export const lastResult = () => readJson(RESULT_FILE, null)

// ---------- 更新（在 scripts/update.mjs 的独立进程里跑） ----------

function npmInstall(log) {
  // 测试时用 MOREAD_TEST_NPM 换掉 npm（例如 "node -e 0"）
  const cmd = process.env.MOREAD_TEST_NPM || (process.platform === 'darwin'
    ? 'npm ' + macInstallArgs.join(' ') : 'npm install --no-audit --no-fund')
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { cwd: root, shell: true, windowsHide: true })
    const timer = setTimeout(() => child.kill(), 15 * 60e3)
    const pipe = d => String(d).split(/\r?\n/).filter(l => l.trim()).forEach(l => log('  ' + l))
    child.stdout.on('data', pipe)
    child.stderr.on('data', pipe)
    child.on('error', e => { clearTimeout(timer); reject(e) })
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Object.assign(new Error(`npm install 失败（退出码 ${code}）`), { i18n: ['npmFail', { code }] })) })
  })
}

// 依赖有没有变：只比 package.json 的依赖字段和 package-lock 的包列表。每次发版都会改版本号，那不用重装
async function depsSignature(rev) {
  const show = f => git(['show', `${rev}:${f}`]).then(JSON.parse).catch(() => ({}))
  const [pkg, lock] = await Promise.all([show('package.json'), show('package-lock.json')])
  const packages = { ...lock.packages }
  if (packages['']) packages[''] = { ...packages[''], version: undefined, name: undefined }
  const pick = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides'].map(k => pkg[k])
  return JSON.stringify([pick, packages])
}
const depsChanged = async (from, to) => await depsSignature(from) !== await depsSignature(to)

/**
 * 更新到远程分支的最新版本。log(line) 输出进度。返回写进 update-result.json 的结果：
 * { ok, from, to, startedAt, finishedAt, rolledBack, error, serverStarted }
 */
export async function apply({ log = console.log } = {}) {
  const info = await inspect()
  const result = { ok: false, from: info.version, to: info.remoteVersion ?? info.version, startedAt: Date.now(), rolledBack: false, error: null, serverStarted: false }
  const finish = () => { result.finishedAt = Date.now(); writeJson(RESULT_FILE, result); return result }
  if (!info.canUpdate) { result.error = info.reason ?? '已经是最新版本'; result.errorCode = info.reasonCode ?? 'upToDate'; result.errorVars = info.reasonVars; return finish() }

  writeJson(updateLock, { pid: process.pid, startedAt: result.startedAt, from: result.from, to: result.to })
  const prev = await git(['rev-parse', 'HEAD'])
  let npmRan = false
  const rollback = async (why, i18n) => {
    log(L(`更新没有成功：${why}`, `Update failed: ${why}`))
    log(L('正在退回更新前的版本…', 'Rolling back to the previous version…'))
    result.error = why
    result.errorCode = i18n?.[0]; result.errorVars = i18n?.[1]   // 给界面翻译用（server/index.js 的 updateText）
    try {
      await git(['reset', '--keep', prev])
      if (npmRan) { log(L('把依赖也装回更新前的样子…', 'Restoring the previous dependencies…')); await npmInstall(log); checkMacNativeDeps(); writeStamp() }
      result.rolledBack = true
      log(L(`已退回 ${result.from}`, `Rolled back to ${result.from}`))
    } catch (e) {
      log(L(`退回失败：${e.message}`, `Rollback failed: ${e.message}`))
      result.error += `；退回也失败了：${e.message}`
      result.rollbackError = e.message
    }
  }

  try {
    log(L('停止阅读器服务…', 'Stopping the reader service…'))
    const wasRunning = await alive()
    if (!await stopServer()) throw Object.assign(new Error('阅读器服务停不下来（或者这个端口上跑的是另一个目录里的 CC伴读）'), { i18n: ['stopFail'] })
    for (const f of GENERATED) await git(['checkout', '--', f]).catch(() => {})
    log(L(`取新版本 ${result.to}…`, `Fetching version ${result.to}…`))
    await git(['merge', '--ff-only', '--quiet', '@{u}'], { timeout: 120000 })
    if (await depsChanged(prev, 'HEAD')) {
      log(L('依赖有变化，正在安装（需要联网，可能要一两分钟）…', 'Dependencies changed, installing (needs internet, a minute or two)…'))
      npmRan = true
      await npmInstall(log); checkMacNativeDeps(); writeStamp()
    }
    result.ok = true
    result.wasRunning = wasRunning
  } catch (e) {
    await rollback(e.message, e.i18n)
  }

  fs.rmSync(updateLock, { force: true })
  log(result.ok ? L('用新版本启动阅读器服务…', 'Starting the reader service on the new version…') : L('重新启动阅读器服务…', 'Restarting the reader service…'))
  result.serverStarted = await ensureServer({ ignoreUpdateLock: true })
  if (result.ok && !result.serverStarted) {
    // 新代码起不来：退回旧版本再起
    result.ok = false
    writeJson(updateLock, { pid: process.pid, startedAt: Date.now(), from: result.to, to: result.from })
    await stopServer()
    await rollback('新版本的阅读器服务启动不了（详情见 data/server.log）', ['startFail'])
    fs.rmSync(updateLock, { force: true })
    result.serverStarted = await ensureServer({ ignoreUpdateLock: true })
  }
  if (result.ok) log(L(`已更新到 ${result.to}`, `Updated to ${result.to}`))
  return finish()
}

// ---------- 服务端：后台定时检查、触发更新 ----------

// 离上次不到 ms。取绝对值：系统时间往回调过、记下的时间在很远的未来时，不至于一直等到那一天
const within = (at, ms) => Math.abs(Date.now() - (at ?? 0)) < ms

let cache = null   // { at, info }：书库页等每个页面都会问一句「有没有新版本」，git 命令别每次都跑
export async function cachedInspect() {
  if (cache && Date.now() - cache.at < 5 * 60e3) return cache.info
  const info = await inspect().catch(e => ({ version: localVersion(), available: false, canUpdate: false, reason: e.message }))
  cache = { at: Date.now(), info }
  return info
}
export const forget = () => { cache = null }

// ---------- 打开书库页时的更新提醒（24 小时最多一次，状态存服务端，多个标签 / 浏览器共用） ----------
const popupInterval = () => Number(process.env.MOREAD_POPUP_INTERVAL_MS) || 24 * 3600e3
let checking = null
/** 上次联网检查超过 22 小时就查一次（同时来的多个请求共用一次） */
export function checkIfStale() {
  if (within(lastCheck().checkedAt, 22 * 3600e3)) return Promise.resolve()
  return checking ??= check().then(() => forget(), () => {}).finally(() => { checking = null })
}
/**
 * 领取这次提醒：条件都满足时记下「刚提醒过」并返回要弹的内容，否则返回 null。
 * 判断到写盘之间没有 await，Node 单线程下同时来的请求只有一个能领到。
 */
export async function claimPopup() {
  await checkIfStale()
  const info = await cachedInspect()
  if (info.kind !== 'git' || !info.available || !info.canUpdate || !info.remoteVersion || compareVersions(info.remoteVersion, info.version) <= 0) return null
  const st = readJson(POPUP_FILE, {})
  if (within(st.lastShownAt, popupInterval())) return null
  if (st.dismissedVersion && compareVersions(info.remoteVersion, st.dismissedVersion) <= 0) return null
  writeJson(POPUP_FILE, { ...st, lastShownAt: Date.now() })
  return { version: info.version, remoteVersion: info.remoteVersion, notes: info.notes ?? [], commits: info.commits ?? [] }
}
/** 「这个版本不再提醒」：只有出现更新的版本才再提醒 */
export function dismissPopup(version) {
  const st = readJson(POPUP_FILE, {})
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) return false
  if (!st.dismissedVersion || compareVersions(version, st.dismissedVersion) > 0) writeJson(POPUP_FILE, { ...st, dismissedVersion: version })
  return true
}

/** 每天最多联网检查一次（enabled() 为假时不查）。服务启动一分钟后第一次看要不要查。 */
export function startAutoCheck(enabled) {
  const tick = async () => {
    if (!enabled()) return
    if (within(lastCheck().checkedAt, 22 * 3600e3)) return
    try { await check(); forget() } catch {}
  }
  setTimeout(tick, 60e3).unref()
  setInterval(tick, 3600e3).unref()
}

/** 另开一个进程做更新（它会把这个服务停掉，再用新代码拉起）。 */
export function launchApply() {
  fs.mkdirSync(dataDir, { recursive: true })
  const out = fs.openSync(LOG_FILE, 'w')
  const child = spawn(process.execPath, [path.join(root, 'scripts/update.mjs'), '--apply'], { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true, env: process.env })
  child.unref()
}
