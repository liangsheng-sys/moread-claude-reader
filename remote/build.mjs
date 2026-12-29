// 编译连接程序：node remote/build.mjs <版本号>
// 三个平台的压缩包和共同许可证放在 dist/。--check 只在 dist/ 内试构建，不改发布清单。
// 正式构建后，先发布 connector-<版本号> 的三个 .gz 和许可证，再提交 release.json。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const here = import.meta.dirname, version = Number(process.argv[2])
if (!Number.isInteger(version) || version < 1) throw new Error('用法：node remote/build.mjs <版本号>')
const dist = path.join(here, 'dist')
const out = process.argv.includes('--check') ? dist : here
fs.mkdirSync(dist, { recursive: true })
const deps = []
const release = { version }
for (const [GOOS, GOARCH] of [['windows', 'amd64'], ['darwin', 'arm64'], ['darwin', 'amd64']]) {
  const file = GOOS === 'windows' ? 'ccreader-remote.exe' : 'ccreader-remote-darwin-' + GOARCH
  const exe = path.join(out, file)
  const env = { ...process.env, GOOS, GOARCH, CGO_ENABLED: '0' }
  console.log('Building', file)
  execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w', '-o', exe, '.'], { cwd: here, env, stdio: 'inherit' })
  const body = fs.readFileSync(exe), gz = zlib.gzipSync(body, { level: 9 }), asset = file + '.gz'
  fs.writeFileSync(path.join(dist, asset), gz)
  const url = `https://github.com/liangsheng-sys/moread-claude-reader/releases/download/connector-${version}/${asset}`
  const record = { file, url, size: gz.length, sha256: createHash('sha256').update(body).digest('hex') }
  if (GOOS === 'windows') Object.assign(release, record) // 旧版客户端读取顶层字段
  else (release.darwin ??= {})[GOARCH] = record
  deps.push(...execFileSync('go', ['list', '-deps', '-f', '{{with .Module}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}', '.'], { cwd: here, env, maxBuffer: 64 << 20 }).toString().split('\n'))
}

// 合并三个目标用到的开源库许可证。
const text = [...new Set(deps)].map(l => l.split('\t')).filter(([, v, d]) => v && d).sort().map(([p, v, d]) => {
  const names = fs.readdirSync(d).filter(n => /^(LICEN[CS]E|COPYING|NOTICE|PATENTS)/i.test(n) && fs.statSync(path.join(d, n)).isFile())
  if (!names.length) console.warn('没找到许可证：', p)
  return `==== ${p} ${v} ====\n\n${names.map(n => fs.readFileSync(path.join(d, n), 'utf8')).join('\n')}`
}).join('\n\n')
const goRoot = execFileSync('go', ['env', 'GOROOT'], { cwd: here }).toString().trim()
fs.writeFileSync(path.join(dist, 'THIRD_PARTY_LICENSES.txt'), `==== Go ====\n\n${fs.readFileSync(path.join(goRoot, 'LICENSE'), 'utf8')}\n\n${text}`)

fs.writeFileSync(path.join(out, 'release.json'), JSON.stringify(release, null, 2) + '\n')
