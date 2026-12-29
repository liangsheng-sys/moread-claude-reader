// 双击启动：拉起阅读器服务并打开浏览器。
import { openBrowser } from '../server/desktop.js'
import { ensureServer, stopServer, base, dataDir } from '../server/launcher.js'

try {
  if (process.argv.includes('--stop')) {
    if (!await stopServer()) throw Error(`无法停止 ${base}，请核对目录和端口 / Check the folder and port`)
    console.log(`已停止 / Stopped ${base}`)
  } else {
    if (!await ensureServer({ requireSameInstall: true })) throw Error('启动失败 / Startup failed')
    if (!process.argv.includes('--no-open')) await openBrowser(`${base}/`)
    console.log(`CC伴读已在运行 / Running at ${base}`)
  }
} catch (e) {
  console.error(`${e.message}\n日志 / Log: ${dataDir}/server.log`)
  process.exitCode = 1
}
