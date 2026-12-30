// 启动前检查依赖（三个 .bat 在启动阅读器 / 伴读之前先跑它）：Node 版本够不够、npm 依赖装没装、装的是不是 package.json 要的那一套。
// 缺了或对不上就自动 npm install，免得用户自己开终端。下载压缩包、clone 完忘了 npm install、手动 git pull 后依赖变了，都在这里补上。
// 只用 Node 内置模块（这时依赖可能还没装）。退出码非 0 = 没装好，.bat 会停下让用户看提示。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { L } from './cli-lang.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nm = path.join(root, 'node_modules')
// 装好之后记下依赖的指纹；下次指纹不同（package.json 的依赖或 lock 变了）就重装
const STAMP = path.join(nm, '.moread-deps')
// Mac 首装、升级和回退都按本机 npm 配置下载锁文件中的镜像包，不改用户的全局配置。
export const macInstallArgs = ['install', '--include=optional', '--replace-registry-host=registry.npmmirror.com', '--no-audit', '--no-fund']

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }

/** 依赖指纹：只看依赖字段和 lock 的包列表，版本号变了不算（和 server/updater.js 的判断一致） */
export function depsFingerprint() {
  const pkg = readJson(path.join(root, 'package.json')) ?? {}
  const lock = readJson(path.join(root, 'package-lock.json')) ?? {}
  const packages = { ...lock.packages }
  if (packages['']) packages[''] = { ...packages[''], version: undefined, name: undefined }
  const pick = ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides'].map(k => pkg[k])
  return createHash('sha1').update(JSON.stringify(process.platform === 'darwin' ? [pick, packages, process.platform, process.arch, process.versions.modules] : [pick, packages])).digest('hex').slice(0, 16)
}

export const writeStamp = () => { try { fs.writeFileSync(STAMP, depsFingerprint()) } catch {} }

// 更新和首次安装都应在写入依赖指纹前验证本机二进制能加载。
export function checkMacNativeDeps() {
  if (process.platform !== 'darwin') return
  const check = spawnSync(process.execPath, ['-e', "require('@napi-rs/canvas').createCanvas(1,1); require('sharp'); require('onnxruntime-node')"], { cwd: root, stdio: 'inherit' })
  if (check.status !== 0) throw Error(L('原生组件加载失败。请在此 Mac 上用 Node.js 24 运行 npm ci --include=optional。', 'Native modules failed to load. Run npm ci --include=optional on this Mac with Node.js 24.'))
}

/** 还缺哪些直接依赖（node_modules 里没有它的 package.json） */
function missingDeps() {
  const pkg = readJson(path.join(root, 'package.json')) ?? {}
  return Object.keys(pkg.dependencies ?? {}).filter(name => !fs.existsSync(path.join(nm, ...name.split('/'), 'package.json')))
}

/** 返回 'ok' | 'installed'；装不上抛错 */
export function ensureDeps({ log = console.log } = {}) {
  const mac = process.platform === 'darwin'
  const missing = missingDeps()
  let stamp = null
  try { stamp = fs.readFileSync(STAMP, 'utf8').trim() } catch {}
  if (!missing.length) {
    // 0.18 以前装的没有指纹：依赖都在就当它是对的，补上指纹，不逼所有人重装一遍
    if (!stamp && !mac) { writeStamp(); return 'ok' }
    if (stamp === depsFingerprint()) return 'ok'
  }
  log(missing.length && missing.length === Object.keys(readJson(path.join(root, 'package.json'))?.dependencies ?? {}).length
    ? L('第一次运行，正在安装 CC伴读 需要的组件（npm install，需要联网，大约一两分钟）…', 'First run: installing the components CC Reader needs (npm install, needs internet, a minute or two)…')
    : L('组件有更新，正在重新安装（npm install，需要联网，大约一两分钟）…', 'Components changed, reinstalling (npm install, needs internet, a minute or two)…'))
  if (mac) fs.accessSync(root, fs.constants.W_OK | fs.constants.X_OK)
  const r = mac
    ? spawnSync('npm', macInstallArgs, { cwd: root, stdio: 'inherit' })
    : spawnSync('npm install --no-audit --no-fund', { cwd: root, shell: true, stdio: 'inherit', windowsHide: true })
  if (r.status !== 0) throw new Error(L(`npm install 没有成功（退出码 ${r.status ?? r.error?.code}）`, `npm install failed (exit code ${r.status ?? r.error?.code})`))
  checkMacNativeDeps()
  writeStamp()
  log(L('组件装好了。', 'Components installed.'))
  return 'installed'
}

const [major] = process.versions.node.split('.').map(Number)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.platform === 'darwin' && major < 22) {
    console.error(L('Mac 请安装 Node.js 24（至少 22）。', 'On macOS install Node.js 24 (minimum 22).'))
    process.exit(1)
  }
  if (major < 18) {
    console.error(L(`CC伴读 需要 Node.js 18 或更高，这台电脑上是 ${process.versions.node}。到 https://nodejs.org 下载 LTS 版安装后再试。`, `CC Reader needs Node.js 18 or newer; this computer has ${process.versions.node}. Install the LTS version from https://nodejs.org and try again.`))
    process.exit(1)
  }
  try { ensureDeps() } catch (e) {
    console.error(`\n${e.message}`)
    if (process.platform === 'darwin') {
      console.error(L('检查项目目录写入权限、npm 和网络。详见 docs/macos.md。', 'Check folder permissions, npm and network access. See docs/macos.md.'))
      process.exit(1)
    }
    console.error(L('多半是网络问题：检查网络后重新双击即可，会接着装。还不行就把上面的输出发给开发者。', 'Most likely a network problem: check your connection and double-click again to continue. If it keeps failing, send the output above to the developer.'))
    process.exit(1)
  }
}
