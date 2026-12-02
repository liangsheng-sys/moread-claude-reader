// 一键更新（git clone 的安装）。两种用法：
//   双击「更新.bat」：联网检查 → 列出新版本的更新日志 → 按回车更新。阅读器打不开时也能用。
//   node scripts/update.mjs --apply：设置页「更新」按钮在后台调用，不问，直接更新（输出写 data/update.log）。
// 具体步骤、失败时怎么退回见 server/updater.js。只用 Node 内置模块。
import readline from 'node:readline/promises'
import { apply, check } from '../server/updater.js'

const stamp = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })
const log = line => console.log(`[${stamp()}] ${line}`)

if (process.argv.includes('--apply')) {
  const r = await apply({ log })
  process.exitCode = r.ok ? 0 : 1
} else {
  console.log('CC伴读 · 检查更新\n')
  const info = await check()
  console.log(`当前版本：${info.version}`)
  if (info.fetchError) console.log(`联网检查失败：${info.fetchError}${info.kind === 'git' ? '\n（下面按上次取到的信息判断）' : ''}`)
  if (!info.available) {
    console.log(info.reason ?? (info.ahead ? `已是最新（本地比 GitHub 上还新 ${info.ahead} 个提交）` : '已经是最新版本。'))
    if (info.kind === 'download') console.log(`\n下载地址：${info.repoUrl}`)
  } else {
    console.log(`GitHub 上的新版本：${info.remoteVersion}\n`)
    if (info.notes.length) {
      for (const n of info.notes) {
        console.log(`== ${n.title} ==`)
        // 终端里把 Markdown 的加粗、代码标记去掉，好读一些
        console.log(n.body.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1') + '\n')
      }
    } else {
      console.log('新的改动：')
      for (const c of info.commits) console.log(`  · ${c}`)
      console.log()
    }
    if (!info.canUpdate) {
      console.log(`没法一键更新：${info.reason}`)
      process.exitCode = 1
    } else {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
      await rl.question('按回车开始更新（大约一分钟，阅读器会短暂断开；书、批注、设置都不受影响）。不想更新就直接关掉这个窗口。')
      rl.close()
      const r = await apply({ log })
      console.log()
      if (r.ok) {
        console.log(`更新完成：${r.from} → ${r.to}。浏览器里的阅读器刷新一下就是新版本。`)
        console.log('伴读窗口开着的话，关掉后重新双击「和Claude一起读」，Claude 才会用上新版本的说明和工具。')
      } else {
        console.log(`没有更新成功：${r.error}`)
        if (r.rolledBack) console.log(`已经退回原来的版本 ${r.from}，可以照常使用。`)
        console.log('需要帮忙的话，把 data/update.log 和上面的输出发给开发者。')
        process.exitCode = 1
      }
    }
  }
}
