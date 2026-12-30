// 双击启动：拉起阅读器服务并打开浏览器。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { withLock } from '../server/file-lock.js'
import { openBrowser } from '../server/desktop.js'
import { ensureServer, stopServer, base, dataDir, root } from '../server/launcher.js'

// Finder 里两个入口可能同时打开。安装依赖和等待服务可用必须在同一把锁内。
async function prepareAndStart() {
  fs.mkdirSync(dataDir, { recursive: true })
  const lock = path.join(dataDir, 'launch.lock')
  const deadline = Date.now() + 10 * 60_000
  while (Date.now() < deadline) {
    const result = await withLock(lock, async () => {
      execFileSync(process.execPath, [path.join(root, 'scripts', 'ensure-deps.mjs')], { stdio: 'inherit' })
      return ensureServer({ requireSameInstall: true })
    }, { staleMs: Infinity })
    if (result?.action !== 'locked') return result
    await sleep(250)
  }
  throw Error('等待另一个启动窗口超时 / Timed out waiting for another launcher')
}

try {
  if (process.argv.includes('--stop')) {
    if (!await stopServer()) throw Error(`无法停止 ${base}，请核对目录和端口 / Check the folder and port`)
    console.log(`已停止 / Stopped ${base}`)
  } else {
    const ready = process.argv.includes('--prepare') ? await prepareAndStart() : await ensureServer({ requireSameInstall: true })
    if (!ready) throw Error('启动失败 / Startup failed')
    if (!process.argv.includes('--no-open')) await openBrowser(`${base}/`)
    console.log(`CC伴读已在运行 / Running at ${base}`)
  }
} catch (e) {
  console.error(`${e.message}\n日志 / Log: ${dataDir}/server.log`)
  if (e.code === 'EACCES' || e.code === 'EPERM') console.error('请检查终端对上述路径的访问权限 / Check Terminal access to the path above')
  process.exitCode = 1
}
