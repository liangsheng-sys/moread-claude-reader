// 0.15 迁移：把《现代设计史》里「玻璃壶」那两条伴读消息（用户的「看这个」+ 图、Claude 的回答）
// 挪到批注 ecf069b7 的讨论末尾（replies 现在支持 images）。
// 用法：MOREAD_DATA_DIR=<数据目录> node scripts/migrate-0.15-glass-jug.mjs [--dry-run]
// 先备份 messages.json / annotations.json 为 *.pre-0.15-migrate.json；重复运行不会重复追加。
import fs from 'node:fs'
import path from 'node:path'

const dataDir = path.resolve(process.env.MOREAD_DATA_DIR || 'data')
const dry = process.argv.includes('--dry-run')
const BOOK = '10bf871cc42f', ANN = 'ecf069b7'
const AT = ['2026-11-28T10:40:50.297Z', '2026-11-28T10:41:21.118Z']

const dir = path.join(dataDir, 'books', BOOK)
const msgFile = path.join(dir, 'messages.json'), annFile = path.join(dir, 'annotations.json')
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'))
if (!fs.existsSync(msgFile) || !fs.existsSync(annFile)) { console.error(`找不到 ${dir} 下的 messages.json / annotations.json`); process.exit(1) }

const messages = read(msgFile), anns = read(annFile)
const ann = anns.find(a => a.id === ANN)
if (!ann) { console.error(`找不到批注 ${ANN}`); process.exit(1) }
ann.replies ??= []

const picked = messages.filter(m => AT.includes(m.at))
const have = at => ann.replies.some(r => r.at === at)
const todo = picked.filter(m => !have(m.at))
console.log(`数据目录：${dataDir}${dry ? '（dry-run，不写入）' : ''}`)
console.log(`messages.json 里找到 ${picked.length} 条，批注 ${ANN} 已有 ${ann.replies.length} 条回复，其中 ${AT.filter(have).length} 条已迁过`)

for (const m of [...todo].sort((a, b) => a.at.localeCompare(b.at))) {
  const r = { author: m.role === 'claude' ? 'claude' : 'me', text: m.text ?? '', at: m.at, ...(m.images?.length && { images: m.images }), ...(m.favoritedAt && { favoritedAt: m.favoritedAt }) }
  console.log(`追加回复：${r.author} ${r.at}${r.images ? ` 带 ${r.images.length} 张图` : ''}${r.favoritedAt ? '（含收藏）' : ''} ${r.text.slice(0, 20)}…`)
  ann.replies.push(r)
}
// 批注里已有的（上次迁过）就只补删 messages 里残留的
const rest = messages.filter(m => !AT.includes(m.at))
if (picked.length) console.log(`从 messages.json 删除 ${picked.length} 条`)
if (!todo.length && !picked.length) { console.log('没有要做的（已经迁移过）。'); process.exit(0) }

// 收藏：消息若被收藏过，favoritedAt 随回复一起带过去（回复上的收藏标记目前只保留，不单独显示）
if (dry) process.exit(0)

const backup = f => { const b = f.replace(/\.json$/, '.pre-0.15-migrate.json'); if (!fs.existsSync(b)) fs.copyFileSync(f, b); console.log(`备份：${b}`) }
backup(msgFile); backup(annFile)
fs.writeFileSync(annFile, JSON.stringify(anns, null, 1))
fs.writeFileSync(msgFile, JSON.stringify(rest, null, 1))
console.log('完成。')
