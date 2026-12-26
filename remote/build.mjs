// 编译连接程序：node remote/build.mjs <版本号>
// 产出 remote/ccreader-remote.exe、dist/（要传到 GitHub Release 的文件）和 release.json（阅读器按它下载并核对）。
// 发布：把 dist/ 里的两个文件传到标签 connector-<版本号> 的 Release（不要标成 Latest），再提交 release.json。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const here = import.meta.dirname, version = Number(process.argv[2])
if (!Number.isInteger(version) || version < 1) throw new Error('用法：node remote/build.mjs <版本号>')
const file = 'ccreader-remote.exe', exe = path.join(here, file), dist = path.join(here, 'dist')
const env = { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0', GOPROXY: process.env.GOPROXY || 'https://goproxy.cn,direct' }
execFileSync('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w', '-o', exe, '.'], { cwd: here, env, stdio: 'inherit' })
fs.mkdirSync(dist, { recursive: true })
const body = fs.readFileSync(exe), gz = zlib.gzipSync(body, { level: 9 }), asset = `${file}.gz`
fs.writeFileSync(path.join(dist, asset), gz)

// 用到的开源库的许可证，跟着程序一起发
const deps = execFileSync('go', ['list', '-deps', '-f', '{{with .Module}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}', '.'], { cwd: here, env, maxBuffer: 64 << 20 }).toString().split('\n')
const text = [...new Set(deps)].map(l => l.split('\t')).filter(([, v, d]) => v && d).sort().map(([p, v, d]) => {
  const names = fs.readdirSync(d).filter(n => /^(LICEN[CS]E|COPYING|NOTICE|PATENTS)/i.test(n) && fs.statSync(path.join(d, n)).isFile())
  if (!names.length) console.warn('没找到许可证：', p)
  return `==== ${p} ${v} ====\n\n${names.map(n => fs.readFileSync(path.join(d, n), 'utf8')).join('\n')}`
}).join('\n\n')
const goRoot = execFileSync('go', ['env', 'GOROOT']).toString().trim()
fs.writeFileSync(path.join(dist, 'THIRD_PARTY_LICENSES.txt'), `==== Go ====\n\n${fs.readFileSync(path.join(goRoot, 'LICENSE'), 'utf8')}\n\n${text}`)

fs.writeFileSync(path.join(here, 'release.json'), JSON.stringify({ version, file, url: `https://github.com/liangsheng-sys/moread-claude-reader/releases/download/connector-${version}/${asset}`, size: gz.length, sha256: createHash('sha256').update(body).digest('hex') }, null, 2) + '\n')
console.log(`${(body.length / 1e6).toFixed(1)} MB → ${(gz.length / 1e6).toFixed(1)} MB`)
