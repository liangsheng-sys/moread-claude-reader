// 打包手机应用（不用 Gradle）：node phone/build.mjs [输出.apk]
// 需要 JDK 17、安卓平台文件（android.jar）和 build-tools；位置用 CC_ANDROID_HOME（里面有 jdk/ 和 sdk/）指定。
// 签名钥匙在 CC_ANDROID_HOME/ccreader.keystore：第一次自动生成。以后更新必须用同一把，丢了手机上就得先卸载再装。不要放进仓库。
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const here = import.meta.dirname
const home = process.env.CC_ANDROID_HOME || 'E:/Programs/android'
const out = path.resolve(process.argv[2] || path.join(here, 'ccreader.apk'))
const exe = process.platform === 'win32' ? '.exe' : ''
const dirs = fs.readdirSync(path.join(home, 'sdk')).map(d => path.join(home, 'sdk', d))
const androidJar = dirs.map(d => path.join(d, 'android.jar')).find(f => fs.existsSync(f))
const bt = dirs.find(d => fs.existsSync(path.join(d, `aapt2${exe}`)))
if (!androidJar || !bt) throw new Error(`${home}/sdk 里没有 android.jar 或 aapt2`)
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], timeout: 600000 })
const java = (name, args) => run(path.join(home, 'jdk/bin', name + exe), args)
const jar = (name, args) => java('java', ['-cp', path.join(bt, 'lib', `${name}.jar`), ...args])
const tool = (name, args) => run(path.join(bt, name + exe), args)
const walk = d => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name))
// 不用 fs.cpSync：Node 24 在中文路径下会直接闪退，什么都不报
const copyDir = (from, to) => { for (const f of walk(from)) { const d = path.join(to, path.relative(from, f)); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(f, d) } }

const version = Number(/VERSION = (\d+)/.exec(fs.readFileSync(path.join(here, 'src/app/ccreader/phone/MainActivity.java'), 'utf8'))[1])
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccreader-apk-'))
const t = f => path.join(tmp, f)
try {
  const pdfjs = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  for (const d of ['cmaps', 'standard_fonts']) copyDir(path.join(pdfjs, d), path.join(t('assets'), 'vendor/pdfjs', d))
  fs.mkdirSync(t('gen')); fs.mkdirSync(t('classes'))
  // 资源先拷到临时目录：aapt2 在 Windows 上不一定认中文路径
  copyDir(path.join(here, 'res'), t('res'))
  fs.copyFileSync(path.join(here, 'AndroidManifest.xml'), t('AndroidManifest.xml'))
  tool('aapt2', ['compile', '--dir', t('res'), '-o', t('res.zip')])
  tool('aapt2', ['link', '-o', t('a.apk'), '-I', androidJar, '--manifest', t('AndroidManifest.xml'), '-A', t('assets'), '--java', t('gen'),
    '--min-sdk-version', '30', '--target-sdk-version', '34', '--version-code', String(version), '--version-name', `1.${version}`, t('res.zip')])
  java('javac', ['-encoding', 'UTF-8', '-nowarn', '-source', '11', '-target', '11', '-classpath', androidJar, '-d', t('classes'), ...walk(path.join(here, 'src')), ...walk(t('gen'))])
  jar('d8', ['com.android.tools.r8.D8', '--release', '--min-api', '30', '--lib', androidJar, '--output', tmp, ...walk(t('classes'))])
  java('jar', ['uf', t('a.apk'), '-C', tmp, 'classes.dex'])
  tool('zipalign', ['-f', '-p', '4', t('a.apk'), t('b.apk')])

  const ks = path.join(home, 'ccreader.keystore'), pw = path.join(home, 'ccreader.keystore.pass')
  if (!fs.existsSync(ks)) {
    fs.writeFileSync(pw, randomBytes(18).toString('hex'))
    java('keytool', ['-genkeypair', '-keystore', ks, '-storepass:file', pw, '-alias', 'ccreader', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '18250', '-dname', 'CN=CCReader'])
  }
  jar('apksigner', ['com.android.apksigner.ApkSignerTool', 'sign', '--ks', ks, '--ks-pass', `file:${pw}`, '--ks-key-alias', 'ccreader', '--v4-signing-enabled', 'false', '--out', t('c.apk'), t('b.apk')])
  console.log(jar('apksigner', ['com.android.apksigner.ApkSignerTool', 'verify', '--verbose', t('c.apk')]).toString().split('\n').slice(0, 4).join('\n').trim())
  fs.copyFileSync(t('c.apk'), out)
  // 随仓库分发：阅读器靠它知道附带的是第几版（server/remote.js）
  if (!process.argv[2]) fs.writeFileSync(path.join(here, 'ccreader.json'), JSON.stringify({ version, sha256: createHash('sha256').update(fs.readFileSync(out)).digest('hex') }) + '\n')
  console.log(out, `${(fs.statSync(out).size / 1e6).toFixed(1)} MB`)
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }
