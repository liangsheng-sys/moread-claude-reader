// 本机文字识别组件的检测与一键安装（Python + rapidocr / onnxruntime / pypdfium2）。
// 阅读器打开扫描版 PDF、组件不全时，给一个按钮装好，然后接着识别。
//   GET  /api/ocr/setup          → { python, missing, ready, installing }
//   POST /api/ocr/setup/install  → 启动后台安装（没有 Python 先用 winget 装，再 pip install）
// 装完后服务进程的 PATH 不会刷新，所以把找到的 python.exe 记在 data/ocr-python.json，server/ocr.js 用 resolvePython() 取。
// 测试：MOREAD_TEST_OCR_SETUP 指向（或直接写）一个 JSON：
//   { python: [["node","fake-python.mjs"]], winget: ["node","fake-winget.mjs"], found: [["node","fake-python.mjs"]] }
//   python 换掉检测用的候选命令；winget 换掉安装 Python 的命令；found 是「装完 Python 后」才找得到的命令。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import express from 'express'
import { bookDir } from './store.js'
import { loadConfig, root } from './config.js'
import { recordError } from './errors.js'
import { T } from './i18n.js'

export const ocrSetupRouter = express.Router()

const PACKAGES = [['rapidocr', 'rapidocr'], ['onnxruntime', 'onnxruntime'], ['pypdfium2', 'pypdfium2']]   // [pip 名, import 名]
const PIP_ARGS = ['-m', 'pip', 'install', '--disable-pip-version-check', ...PACKAGES.map(p => p[0])]
const rememberFile = () => path.join(bookDir(''), '..', 'ocr-python.json')

function testHook() {
  const v = process.env.MOREAD_TEST_OCR_SETUP
  if (!v) return null
  try { return JSON.parse(v.trim().startsWith('{') ? v : fs.readFileSync(v, 'utf8')) } catch { return null }
}

function remembered() {
  try { const c = JSON.parse(fs.readFileSync(rememberFile(), 'utf8')).cmd; return Array.isArray(c) && c.length ? c : null } catch { return null }
}
function remember(cmd) {
  try { fs.writeFileSync(rememberFile(), JSON.stringify({ cmd, at: new Date().toISOString() })) } catch {}
}

/** 识别用的 Python 命令 { cmd, args }：config 里写了 ocr.python 用它，其次是之前装好记下的路径，最后 `python`。 */
export function resolvePython(cfgPython) {
  const c = cfgPython || loadConfig().ocr?.python
  if (c) return { cmd: c, args: [] }
  const r = remembered()
  if (r && (r.length > 1 || fs.existsSync(r[0]))) return { cmd: r[0], args: r.slice(1) }
  return { cmd: process.platform === 'darwin' ? 'python3' : 'python', args: [] }
}

function run(cmdArr, args, { timeout = 15000 } = {}) {
  return new Promise(resolve => {
    execFile(cmdArr[0], [...cmdArr.slice(1), ...args], { cwd: root, timeout, windowsHide: true, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, out: String(stdout ?? ''), err: String(stderr ?? '') }))
  })
}

const PROBE = 'import sys;print(sys.version.split()[0]);print(sys.executable)'
/** 试一个候选命令：能跑出 Python 版本才算有。Windows 商店的占位 python.exe（退出码 9009 / 无输出）当没有。 */
async function probe(cmd) {
  const r = await run(cmd, ['-c', PROBE])
  if (!r.ok) return null
  const [version, exe] = r.out.trim().split(/\r?\n/)
  if (!/^3\.\d+/.test(version ?? '')) return null
  return { cmd, version, exe }
}

function candidates() {
  const hook = testHook()
  const list = []
  if (hook?.python) { const r = remembered(); return r ? [...hook.python, r] : hook.python }
  const cfg = loadConfig().ocr?.python
  // 实际识别优先使用显式配置，不要用另一个环境的包误报已就绪。
  if (cfg) return [[cfg]]
  const r = remembered()
  if (r) list.push(r)
  if (process.platform === 'darwin') { if (!list.length) list.push(['python3']) }
  else list.push(['python'], ['py', '-3'])
  return list
}

async function findPython(list = candidates()) {
  for (const c of list) { const p = await probe(c); if (p) return p }
  return null
}

async function missingPackages(py) {
  const code = `import importlib.util as u;print(' '.join(p for p,m in ${JSON.stringify(PACKAGES)} if u.find_spec(m) is None))`
  const r = await run(py.cmd, ['-c', code], { timeout: 30000 })
  if (!r.ok) return PACKAGES.map(p => p[0])
  return r.out.trim().split(/\s+/).filter(Boolean)
}

// ---------- 检测（缓存，别每次请求都起进程） ----------
let cache = null, pending = null
const CACHE_MS = 60000
function detect(force = false) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value)
  pending ??= (async () => {
    const py = await findPython()
    const missing = py ? await missingPackages(py) : PACKAGES.map(p => p[0])
    cache = { at: Date.now(), value: { py, missing } }
    return cache.value
  })().finally(() => { pending = null })
  return pending
}

// ---------- 安装 ----------
let job = null   // { stage, lines, startedAt, error?, finished? }
const log = line => { job.lines = [...job.lines, line].slice(-6) }

function runLogged(cmd, args) {
  return new Promise(resolve => {
    let child
    try { child = spawn(cmd[0], [...cmd.slice(1), ...args], { cwd: root, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }) }
    catch (e) { return resolve({ code: -1, error: e }) }
    let tail = ''
    const feed = d => {
      const parts = (tail + d).split(/[\r\n]+/)
      tail = parts.pop()
      for (const l of parts) if (l.trim() && !/^[\s\-\\|/█▒▏]+$/.test(l)) log(l.trim().slice(0, 200))
    }
    child.stdout.on('data', feed)
    child.stderr.on('data', feed)
    child.on('error', error => resolve({ code: -1, error }))
    child.on('close', code => { if (tail.trim()) log(tail.trim().slice(0, 200)); resolve({ code }) })
  })
}

/** winget 装完 Python 后，在常见位置 / py 启动器 / 注册表里找 python.exe。 */
async function locateInstalled() {
  const hook = testHook()
  if (hook?.found) return findPython(hook.found)
  const list = []
  const base = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Python')
  try {
    for (const d of fs.readdirSync(base).filter(n => /^Python3\d+/i.test(n)).sort().reverse()) list.push([path.join(base, d, 'python.exe')])
  } catch {}
  list.push(['py', '-3'])
  for (const pf of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Python', 'Launcher', 'py.exe'), 'C:\\Windows\\py.exe'].filter(Boolean)) list.push([pf, '-3'])
  const reg = await run(['reg', 'query', 'HKCU\\Software\\Python\\PythonCore', '/s', '/v', 'ExecutablePath'], { timeout: 8000 })
  for (const m of reg.out.matchAll(/ExecutablePath\s+REG_SZ\s+(.+)/g)) list.push([m[1].trim()])
  return findPython(list.filter(c => c.length > 1 || fs.existsSync(c[0])))
}

const MANUAL = 'pip install rapidocr onnxruntime pypdfium2'
async function install() {
  try {
    job.stage = 'check'
    let py = await findPython()
    if (!py) {
      const configured = loadConfig().ocr?.python
      if (configured) throw new Error(T('找不到 Python（{cmd}）', { cmd: configured }))
      job.stage = 'python'
      log(T('没有找到 Python，先用 winget 安装 Python 3.12'))
      const hook = testHook()
      const winget = hook?.winget ?? ['winget']
      const r = await runLogged(winget, ['install', '-e', '--id', 'Python.Python.3.12', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements'])
      if (r.error?.code === 'ENOENT') throw new Error(T('这台电脑没有 winget，没法自动装 Python。请到 https://www.python.org/downloads/ 下载安装（安装时勾选 Add python.exe to PATH），再回来点安装'))
      job.stage = 'locate'
      py = await locateInstalled()
      if (!py) throw new Error(r.code ? T('安装 Python 没成功（winget 退出码 {code}）。可以到 https://www.python.org/downloads/ 手动安装', { code: r.code }) : T('装完了但没找到 python.exe，请重启阅读器再试，或手动安装 Python'))
    }
    remember(py.cmd)
    job.python = py.version
    job.stage = 'pip'
    log(T('Python {version}，开始下载识别组件', { version: py.version }))
    const r = await runLogged(py.cmd, PIP_ARGS)
    if (r.error || r.code !== 0) throw new Error(r.code ? T('pip 安装没成功（退出码 {code}），可以在命令行手动运行：{manual}', { code: r.code, manual: MANUAL }) : T('pip 安装没成功，可以在命令行手动运行：{manual}', { manual: MANUAL }))
    job.stage = 'verify'
    cache = null
    const after = await detect(true)
    if (after.missing.length) throw new Error(T('装完仍缺 {missing}，可以在命令行手动运行：{manual}', { missing: after.missing.join(T('、')), manual: MANUAL }))
    job.stage = 'done'
    log(T('识别组件已就绪'))
  } catch (e) {
    job.stage = 'failed'
    job.error = e.message
    recordError('ocr-setup', e)
  }
  job.finished = Date.now()
  cache = null
}

const jobView = () => job && { stage: job.stage, lines: job.lines, error: job.error, python: job.python, finished: !!job.finished }

ocrSetupRouter.get('/api/ocr/setup', async (req, res) => {
  const { py, missing } = await detect(req.query.fresh === '1' && !(job && !job.finished))
  const running = job && !job.finished
  res.json({
    python: py ? { cmd: py.cmd.join(' '), version: py.version } : null,
    missing,
    ready: !!py && !missing.length,
    manualOnly: process.platform === 'darwin',
    manual: process.platform === 'darwin' ? 'python3 -m venv .venv && .venv/bin/python -m pip install --prefer-binary ' + PACKAGES.map(([name]) => name).join(' ') : MANUAL,
    installing: running || (job && Date.now() - job.finished < 10 * 60000) ? jobView() : null,
  })
})

ocrSetupRouter.post('/api/ocr/setup/install', (req, res) => {
  if (process.platform === 'darwin') return res.status(400).json({ error: T('请在终端安装 OCR 组件，再设置 ocr.python。') })
  if (job && !job.finished) return res.json({ installing: jobView() })
  job = { stage: 'check', lines: [], startedAt: Date.now() }
  install()
  res.json({ installing: jobView() })
})
