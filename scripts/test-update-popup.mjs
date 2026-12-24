// 「打开书库页时弹更新提醒」自检（server/updater.js 的 claimPopup / dismissPopup，接口 /api/update/popup/*）。
//   node scripts/test-update-popup.mjs
// 不碰真实数据、不联网：用一个裸仓库当假的 GitHub，clone 一份测试安装（代码取自当前工作区），换端口跑服务。
// 24 小时 / 22 小时的时间推移靠改 data 里的 update-popup.json / update-check.json 的时间戳。端口默认 18882（MOREAD_TEST_PORT 可改），绝不用 8848。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.MOREAD_TEST_PORT || 18882)
if (port === 8848) throw new Error('别用 8848')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-updpop-'))
const remote = path.join(work, 'remote.git'), seed = path.join(work, 'seed'), install = path.join(work, 'install')
const dataDir = path.join(work, 'data'), libDir = path.join(work, 'lib')
fs.mkdirSync(dataDir); fs.mkdirSync(libDir)
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const H = 3600e3

// ---- 假远程：当前代码 + 版本 9.0.0 ----
git(work, 'init', '--bare', '-b', 'main', remote)
fs.mkdirSync(seed)
for (const f of git(src, 'ls-files', '-z').split('\0').filter(Boolean)) {
  if (!fs.existsSync(path.join(src, f))) continue
  fs.mkdirSync(path.dirname(path.join(seed, f)), { recursive: true })
  fs.copyFileSync(path.join(src, f), path.join(seed, f))
}
const changelog = []
const release = (v, items) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(seed, 'package.json'), 'utf8')); pkg.version = v
  fs.writeFileSync(path.join(seed, 'package.json'), JSON.stringify(pkg, null, 2))
  changelog.unshift(`## ${v} - 2030-01-01\n\n${items.map(i => `- ${i}`).join('\n')}\n`)
  fs.writeFileSync(path.join(seed, 'CHANGELOG.md'), '# Changelog\n\n' + changelog.join('\n'))
  git(seed, 'add', '-A'); git(seed, 'commit', '-m', `release ${v}`); git(seed, 'push', '-q', 'origin', 'HEAD:main')
}
git(seed, 'init', '-b', 'main'); git(seed, 'remote', 'add', 'origin', remote)
release('9.0.0', ['初版'])
git(work, 'clone', '-q', remote, install)
// 测试安装要用依赖：junction 到工作区上层的 node_modules（结束时先 rmdir 断开 junction，再删目录）
let nm = null
for (let d = src; d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, 'node_modules'))) { nm = path.join(d, 'node_modules'); break }
if (!nm) throw new Error('找不到 node_modules')
fs.symlinkSync(nm, path.join(install, 'node_modules'), 'junction')

if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)
let log = ''
const server = spawn(process.execPath, [path.join(install, 'server/index.js')], { cwd: install, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port) } })
server.stdout.on('data', d => { log += d }); server.stderr.on('data', d => { log += d })
const base = `http://127.0.0.1:${port}`
const post = async (url, body = {}) => (await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
const claim = () => post('/api/update/popup/claim')
const popupFile = path.join(dataDir, 'update-popup.json'), checkFile = path.join(dataDir, 'update-check.json')
const patchJson = (f, fn) => { const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fn(j); fs.writeFileSync(f, JSON.stringify(j)) }
const ago = (f, key, ms) => patchJson(f, j => { j[key] = Date.now() - ms })
const age24 = () => ago(popupFile, 'lastShownAt', 25 * H)          // 提醒过了 25 小时
const stale = () => ago(checkFile, 'checkedAt', 23 * H)            // 上次检查是 23 小时前（过了 22 小时的节流）
let pass = 0
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name) } catch (e) { console.log('FAIL  ' + name + '\n      ' + e.message); fails.push(name) } }
const fails = []

try {
  for (let i = 0; i < 100 && !await fetch(base + '/api/books').then(r => r.ok, () => false); i++) await new Promise(r => setTimeout(r, 200))

  await t('已是最新版本：不弹', async () => { assert.equal((await claim()).show, false) })

  release('9.1.0', ['新增 A', '修复 B']); stale()
  await t('有新版本（上次检查已过期 → 触发检查）：弹，带版本号和要点', async () => {
    const r = await claim()
    assert.equal(r.show, true); assert.equal(r.remoteVersion, '9.1.0'); assert.equal(r.version, '9.0.0')
    assert.deepEqual(r.notes.map(n => n.version), ['9.1.0']); assert.match(r.notes[0].body, /新增 A/)
  })
  await t('24 小时内第二次打开：不弹', async () => { assert.equal((await claim()).show, false) })

  release('9.2.0', ['新增 C']); release('9.2.1', ['修复 D'])
  await t('24 小时内又出了新版本：仍不弹（即使检查过期）', async () => { stale(); assert.equal((await claim()).show, false) })
  await t('24 小时后：弹一次，多个版本合并成一次，显示最新版本号', async () => {
    age24(); stale()
    const r = await claim()
    assert.equal(r.show, true); assert.equal(r.remoteVersion, '9.2.1')
    assert.deepEqual(r.notes.map(n => n.version), ['9.2.1', '9.2.0', '9.1.0'])
    assert.equal((await claim()).show, false)
  })

  await t('「这个版本不再提醒」：同版本不再弹，更新的版本才弹', async () => {
    assert.equal((await post('/api/update/popup/dismiss', { version: '9.2.1' })).ok, true)
    age24(); assert.equal((await claim()).show, false)
    release('9.3.0', ['新增 E']); stale()
    const r = await claim()
    assert.equal(r.show, true); assert.equal(r.remoteVersion, '9.3.0')
    assert.deepEqual(r.notes.map(n => n.version), ['9.3.0', '9.2.1', '9.2.0', '9.1.0'])
  })
  await t('不再提醒记的版本只升不降；非法版本号被拒绝', async () => {
    await post('/api/update/popup/dismiss', { version: '9.0.5' })
    assert.equal(JSON.parse(fs.readFileSync(popupFile, 'utf8')).dismissedVersion, '9.2.1')
    assert.equal((await post('/api/update/popup/dismiss', { version: 'x' })).ok, false)
  })

  await t('设置里关掉「打开时弹出更新提醒」：不弹；重新打开又弹', async () => {
    await post('/api/settings', { update: { popup: false } })
    age24(); assert.equal((await claim()).show, false)
    await post('/api/settings', { update: { popup: true } })
    assert.equal((await claim()).show, true)
  })
  await t('关掉自动检查：不弹（提醒开着也不弹）', async () => {
    await post('/api/settings', { update: { autoCheck: false } })
    age24(); assert.equal((await claim()).show, false)
    await post('/api/settings', { update: { autoCheck: true } })
  })

  await t('系统时间往回调过（记下的时间在未来）：照样能弹', async () => {
    ago(popupFile, 'lastShownAt', -30 * 24 * H); ago(checkFile, 'checkedAt', -30 * 24 * H)
    assert.equal((await claim()).show, true)
  })

  await t('两个以上标签同时打开：只有一个领到', async () => {
    age24()
    const rs = await Promise.all(Array.from({ length: 8 }, claim))
    assert.equal(rs.filter(r => r.show).length, 1)
    assert.equal((await claim()).show, false)
  })
  await t('检查过期时并发也只触发一次联网检查、只领一次', async () => {
    release('9.4.0', ['新增 F']); age24(); stale()
    const rs = await Promise.all(Array.from({ length: 6 }, claim))
    assert.equal(rs.filter(r => r.show).length, 1)
    assert.equal(rs.find(r => r.show).remoteVersion, '9.4.0')
  })

  await t('正在加书时点「现在更新」：拦下，不重启服务', async () => {
    const { request } = await import('node:http')
    const up = request(base + '/api/library/upload?name=slow.txt&category=', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': 1000 } })
    up.on('error', () => {}); up.write('x')
    for (let i = 0; i < 50 && !(await fetch(base + '/api/library/add').then(r => r.json())).active; i++) await new Promise(r => setTimeout(r, 50))
    const r = await fetch(base + '/api/update/apply', { method: 'POST' })
    const body = await r.json()
    up.destroy()
    assert.equal(r.status, 409); assert.match(body.error, /正在加书|still being added/)
  })

  await t('开发仓库（本地有自己的提交、和远程分叉）：不弹', async () => {
    fs.appendFileSync(path.join(install, 'dev.txt'), 'x'); git(install, 'add', 'dev.txt'); git(install, 'commit', '-m', 'dev')
    release('9.5.0', ['新增 G']); age24(); stale()
    assert.equal((await claim()).show, false)
  })
  await t('开发仓库（本地比远程新、远程没有更新）：不弹', async () => {
    git(install, 'reset', '--hard', '-q', 'origin/main'); git(install, 'push', '-q', '-f', 'origin', 'HEAD:main')   // 先对齐
    const pkgFile = path.join(install, 'package.json'), pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')); pkg.version = '99.0.0'
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2)); git(install, 'commit', '-qam', 'dev bump')
    age24(); stale()
    assert.equal((await claim()).show, false)
  })
} finally {
  server.kill()
  await new Promise(r => setTimeout(r, 500))
  // 先只删 junction 本身（不递归）；删不掉就绝不递归删目录——递归删会顺着 junction 删掉真正的 node_modules
  const link = path.join(install, 'node_modules')
  try { fs.unlinkSync(link) } catch { try { fs.rmdirSync(link) } catch {} }
  let linkGone = false
  try { fs.lstatSync(link) } catch { linkGone = true }
  if (linkGone) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  else console.warn(`没能断开 ${link}，为安全起见没有删除测试目录 ${work}，请手动处理`)
}
console.log(fails.length ? `\n${fails.length} 项失败\n${log.slice(-1500)}` : `\n全部通过（${pass} 项）`)
process.exit(fails.length ? 1 : 0)
