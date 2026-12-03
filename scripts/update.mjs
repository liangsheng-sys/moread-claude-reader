// 一键更新（git clone 的安装）。两种用法：
//   双击「更新.bat」：联网检查 → 列出新版本的更新日志 → 按回车更新。阅读器打不开时也能用。
//   node scripts/update.mjs --apply：设置页「更新」按钮在后台调用，不问，直接更新（输出写 data/update.log）。
// 具体步骤、失败时怎么退回见 server/updater.js。只用 Node 内置模块。终端提示按系统语言说中文或英文（scripts/cli-lang.mjs）。
import readline from 'node:readline/promises'
import { apply, check } from '../server/updater.js'
import { L, zh } from './cli-lang.mjs'

const stamp = () => new Date().toLocaleTimeString(zh ? 'zh-CN' : 'en-GB', { hour12: false })
const log = line => console.log(`[${stamp()}] ${line}`)

// 不能更新的原因：updater 给的是中文，英文系统按 reasonCode 换成英文
const EN_REASON = {
  download: () => 'This copy was not installed with git clone, so it cannot update itself. Download the new version from GitHub and unzip it over this folder (your books, notes and settings in data, 书库 and config.local.json are kept).',
  nogit: () => 'git was not found. Install Git for Windows (https://git-scm.com) and try again.',
  detached: () => 'Not on any branch (detached HEAD), so no automatic update.',
  noUpstream: v => `Branch ${v?.branch} has no remote branch to update from.`,
  ahead: v => `You have ${v?.n} local commit(s) that diverge from GitHub. One-click update only fast-forwards; merge with git pull yourself.`,
  dirty: v => `You changed these files and an update could overwrite them: ${v?.files}${v?.more ? ` and ${v.more - 8} more` : ''}. Move your changes away (git stash) or undo them first.`,
}
const reasonOf = (code, vars, cn) => (zh || !EN_REASON[code] ? cn : EN_REASON[code](vars))

if (process.argv.includes('--apply')) {
  const r = await apply({ log })
  process.exitCode = r.ok ? 0 : 1
} else {
  console.log(L('CC伴读 · 检查更新\n', 'CC Reader · check for updates\n'))
  const info = await check()
  console.log(L(`当前版本：${info.version}`, `Current version: ${info.version}`))
  if (info.fetchError) console.log(L(`联网检查失败：${info.fetchError}`, `Could not reach GitHub: ${info.fetchError}`) + (info.kind === 'git' ? L('\n（下面按上次取到的信息判断）', '\n(Using what was fetched last time.)') : ''))
  if (!info.available) {
    console.log(info.reason ? reasonOf(info.reasonCode, info.reasonVars, info.reason)
      : info.ahead ? L(`已是最新（本地比 GitHub 上还新 ${info.ahead} 个提交）`, `Up to date (your copy is ${info.ahead} commit(s) ahead of GitHub).`)
      : L('已经是最新版本。', 'Already up to date.'))
    if (info.kind === 'download') console.log(L(`\n下载地址：${info.repoUrl}`, `\nDownload: ${info.repoUrl}`))
  } else {
    console.log(L(`GitHub 上的新版本：${info.remoteVersion}\n`, `New version on GitHub: ${info.remoteVersion}\n`))
    if (info.notes.length) {
      if (!zh) console.log('Release notes (in Chinese; see CHANGELOG.md on GitHub):\n')
      for (const n of info.notes) {
        console.log(`== ${n.title} ==`)
        // 终端里把 Markdown 的加粗、代码标记去掉，好读一些
        console.log(n.body.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1') + '\n')
      }
    } else {
      console.log(L('新的改动：', 'New changes:'))
      for (const c of info.commits) console.log(`  · ${c}`)
      console.log()
    }
    if (!info.canUpdate) {
      console.log(L('没法一键更新：', 'Cannot update automatically: ') + reasonOf(info.reasonCode, info.reasonVars, info.reason))
      process.exitCode = 1
    } else {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
      await rl.question(L('按回车开始更新（大约一分钟，阅读器会短暂断开；书、批注、设置都不受影响）。不想更新就直接关掉这个窗口。',
        'Press Enter to update (about a minute; the reader disconnects briefly; your books, notes and settings are not affected). Close this window to cancel.'))
      rl.close()
      const r = await apply({ log })
      console.log()
      if (r.ok) {
        console.log(L(`更新完成：${r.from} → ${r.to}。浏览器里的阅读器刷新一下就是新版本。`, `Updated: ${r.from} → ${r.to}. Reload the reader in your browser to use the new version.`))
        console.log(L('伴读窗口开着的话，关掉后重新双击「和Claude一起读」，Claude 才会用上新版本的说明和工具。', 'If the companion window is open, close it and start "Read with Claude" again so Claude picks up the new version.'))
      } else {
        console.log(L(`没有更新成功：${r.error}`, `The update did not succeed: ${reasonOf(r.errorCode, r.errorVars, r.error)}`))
        if (r.rolledBack) console.log(L(`已经退回原来的版本 ${r.from}，可以照常使用。`, `Rolled back to ${r.from}; everything works as before.`))
        console.log(L('需要帮忙的话，把 data/update.log 和上面的输出发给开发者。', 'If you need help, send data/update.log and the output above to the developer.'))
        process.exitCode = 1
      }
    }
  }
}
