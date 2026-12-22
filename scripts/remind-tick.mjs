// 读书提醒的计划任务（server/scheduler.js 注册，每 15 分钟经 scripts/hidden.vbs 隐藏运行一次）：走一轮提醒就退出。
//   - 阅读器服务开着（同一个安装）：请服务来走（POST /api/reminders/tick）。服务的数据有内存缓存，脚本不能绕过它写文件。
//     服务是 1.1 的旧版（没有这个接口）时什么都不做：旧版自己每分钟会看。
//   - 服务没开：直接读数据目录（设置、各书阅读状态、书单、学习摘要、记忆），自己弹通知。
//     只写 reminders.json；久未读消息另外写进那本书的伴读对话。和服务之间靠 reminders.lock 跨进程锁 + 状态文件保证只发一条。
// 手动清理：node scripts/remind-tick.mjs --uninstall（删掉计划任务和 ccreader:// 协议）。
// 测试：--env 由注册时生成（见 scripts/env-args.mjs）；也可直接设 MOREAD_DATA_DIR / MOREAD_PORT / MOREAD_TEST_NOTIFY 运行。
import { applyEnvArgs } from './env-args.mjs'

const { rest } = applyEnvArgs(process.argv.slice(2))
const log = (...a) => { if (process.stdout.isTTY || process.env.MOREAD_TICK_VERBOSE) console.log(...a) }

if (rest.includes('--uninstall')) {
  const sch = await import('../server/scheduler.js')
  await sch.unregisterTask()
  await sch.unregisterProtocol()
  console.log(`已删除计划任务「${sch.TASK}」和 ${sch.PROTO}:// 协议`)
  process.exit(0)
}

const launcher = await import('../server/launcher.js')
const status = await launcher.runningStatus()
// 请服务处理完就自然结束（fetch 的连接还开着时 process.exit 在 Windows 上会触发 libuv 断言）
const viaServer = status && !rest.includes('--standalone') && await launcher.sameInstall(status)
if (viaServer) {
  try {
    const r = await fetch(`${launcher.base}/api/reminders/tick`, { method: 'POST', headers: { connection: 'close' }, signal: AbortSignal.timeout(10 * 60000) })
    log(r.status === 404 ? '服务是旧版，由它自己提醒' : `服务已处理：${JSON.stringify(await r.json())}`)
  } catch (e) { log(`请服务处理失败：${e.message}`) }
} else await standalone()

// 服务没开（或端口上是别的目录启动的服务，不归它管）：自己来
async function standalone() {
  const path = (await import('node:path')).default
  const { loadConfig, root } = await import('../server/config.js')
  const store = await import('../server/store.js')
  const { initSettings, getSettings } = await import('../server/settings.js')
  const config = loadConfig()
  const dataDir = path.resolve(root, process.env.MOREAD_DATA_DIR || config.dataDir || './data')
  store.initStore(dataDir)
  initSettings({ spoilerGuard: config.spoilerGuard })
  if (!getSettings().reminders?.enabled) { log('提醒已关闭'); process.exit(0) }
  const { initErrors } = await import('../server/errors.js')
  initErrors(dataDir)
  const lib = await import('../server/library.js')
  lib.initLibrary(path.resolve(root, config.libraryDir))
  lib.loadKnownBooks()
  const { createRealEngine, setLinks } = await import('../server/reminders.js')
  const { schedulerAllowed } = await import('../server/scheduler.js')
  setLinks({ port: Number(process.env.MOREAD_PORT) || config.port, protocol: schedulerAllowed() })
  const engine = createRealEngine({
    onClaude: (msg, ctx) => {
      store.addMessage(msg.bookId, 'claude', msg.body, { section: ctx.lastBookRaw?.progress?.section, reminder: true })
      store.flushOne(msg.bookId, 'messages')
    },
  })
  const r = await engine.tick()
  log(`提醒：${r.action}${r.msg ? `（${r.msg.group}）` : ''}`)
  // 别的模块读数据时可能在缓存里补了字段（比如旧书补记读完）：不落盘，只写上面说的两样
  process.exit(0)
}
