// 只读检查：升级后已有书的 id 一个都不能变。用真实数据的「副本」起一个测试服务（只读真实书库），
// 对照副本原来的 paths.json：书库里每个文件的 id 都要和原来一样；书库前后一个文件都不能变（不写、不挪、不删）。
//   node scripts/check-book-ids.mjs <data 副本目录> <书库目录>      端口 18863（MOREAD_TEST_PORT 可改），绝不用 8848
// 副本自己去复制（别把真实 data/ 传进来：服务会往数据目录里写）。不注册计划任务（设了 MOREAD_DATA_DIR 默认不注册），
// 通知、claude 都换成测试替身，不会真弹、真调。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [dataDir, libDir] = process.argv.slice(2).map(p => p && path.resolve(p))
if (!dataDir || !libDir) { console.error('用法：node scripts/check-book-ids.mjs <data 副本目录> <书库目录>'); process.exit(2) }
if (path.resolve(dataDir) === path.resolve(root, 'data')) { console.error('别传真实的 data/，先复制一份'); process.exit(2) }
const port = Number(process.env.MOREAD_TEST_PORT || 18863)
if (port === 8848) throw new Error('别用 8848')
if (await fetch(`http://127.0.0.1:${port}/api/books`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`)

const BOOK_EXT = /\.(pdf|epub|txt|md|markdown|mobi|azw3|azw|fb2|fbz|cbz)$/i
const snapshot = () => {
  const out = {}
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else { const s = fs.statSync(f); out[path.relative(libDir, f).split(path.sep).join('/')] = `${s.size}:${s.mtimeMs}` } } }
  walk(libDir)
  return out
}
const before = snapshot()
const paths0 = JSON.parse(fs.readFileSync(path.join(dataDir, 'paths.json'), 'utf8'))
const scratch = path.join(dataDir, '..', 'check-book-ids')
fs.mkdirSync(scratch, { recursive: true })
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOREAD_DATA_DIR: dataDir, MOREAD_LIBRARY_DIR: libDir, MOREAD_PORT: String(port), MOREAD_TEST_NOTIFY: path.join(scratch, 'notify.log'), MOREAD_TEST_CLAUDE: path.join(scratch, 'no-claude.cmd') },
})
let log = ''
server.stdout.on('data', d => { log += d })
server.stderr.on('data', d => { log += d })
let fail = 0
try {
  let books
  for (let i = 0; ; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/books`); if (r.ok) { books = (await r.json()).books; break } } catch {}
    if (i > 150) throw new Error('测试服务没起来：\n' + log)
    await new Promise(r => setTimeout(r, 200))
  }
  const files = Object.keys(before).filter(r => BOOK_EXT.test(r))
  const byPath = new Map(books.map(b => [path.relative(libDir, b.path).split(path.sep).join('/'), b.id]))
  const lower = r => process.platform === 'win32' ? r.toLowerCase() : r
  const old = new Map(Object.entries(paths0).map(([r, v]) => [lower(r), v.id]))
  let same = 0
  for (const r of files) {
    const want = old.get(lower(r)), got = byPath.get(r)
    if (!want) { console.log(`  ？ ${r}：原 paths.json 里没有（新书），现在 id=${got}`); continue }
    if (want !== got) { fail++; console.log(`  ✗ ${r}：原 id ${want}，现在 ${got}`) } else same++
  }
  console.log(`书库里 ${files.length} 个书文件，${same} 本 id 和原来一致，${fail} 本不一致`)
  if (books.length !== files.length) { fail++; console.log(`  ✗ 服务认出 ${books.length} 本，书库里有 ${files.length} 个书文件`) }
} catch (e) { fail++; console.error(e) } finally { server.kill() }
await new Promise(r => setTimeout(r, 500))
const after = snapshot()
const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k])
if (changed.length) { fail++; console.log('  ✗ 书库被改动了：', changed.slice(0, 10)) } else console.log('书库前后完全一致（没有写入、移动、删除）')
console.log(fail ? `\n有 ${fail} 处问题` : '\n全部一致')
process.exitCode = fail ? 1 : 0
