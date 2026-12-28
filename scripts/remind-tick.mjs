// 读书提醒的计划任务（server/scheduler.js 注册，每 15 分钟经 scripts/hidden.vbs 隐藏运行一次）：走一轮提醒就退出。
//   - 阅读器服务开着（同一个安装）：请服务来走（POST /api/reminders/tick）。服务的数据有内存缓存，脚本不能绕过它写文件。
//     服务是 1.1 的旧版（没有这个接口）时什么都不做：旧版自己每分钟会看。
//   - 服务没开：直接读数据目录（设置、各书阅读状态、书单、学习摘要、记忆），自己弹通知。数据一律只读（store 只读模式），
//     只写 reminders.json；久未读消息另外追加进那本书的对话：写之前重读文件，此时服务若已起来就交给服务存。
//     和服务之间靠 reminders.lock 跨进程锁 + 状态文件保证只发一条。
// 手动清理：node scripts/remind-tick.mjs --uninstall（删掉计划任务和 ccreader:// 协议）。
// 测试：--env 由注册时生成（见 scripts/env-args.mjs）；也可直接设 MOREAD_DATA_DIR / MOREAD_PORT / MOREAD_TEST_NOTIFY 运行。
import http from 'node:http'
import { randomBytes } from 'node:crypto'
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
/** 不留连接的小请求（fetch 留着 keep-alive 连接时 process.exit 在 Windows 上会触发 libuv 断言）。
 *  连不上返回 null；端口明确没人监听（ECONNREFUSED）时 null 上带不了信息，另返回 { refused: true } */
function call(method, p, body, timeoutMs = 3000) {
  return new Promise(resolve => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null
    const req = http.request(`${launcher.base}${p}`, { method, agent: false, timeout: timeoutMs, headers: { connection: 'close', ...(data && { 'content-type': 'application/json', 'content-length': data.length }) } }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', d => { text += d }).on('end', () => { let json = null; try { json = JSON.parse(text) } catch {} resolve({ status: res.statusCode, json }) })
    })
    req.on('timeout', () => req.destroy()).on('error', e => resolve(e.code === 'ECONNREFUSED' ? { refused: true } : null))
    req.end(data)
  })
}
const serverStatus = async () => { const r = await call('GET', '/api/status'); return r?.status === 200 && r.json ? r.json : null }
const probe = () => call('GET', '/api/status')

const status = await serverStatus()
if (status && !rest.includes('--standalone') && await launcher.sameInstall(status)) {
  const r = await call('POST', '/api/reminders/tick', null, 10 * 60000)
  log(!r ? '请服务处理失败' : r.status === 404 ? '服务是旧版，由它自己提醒' : `服务已处理：${JSON.stringify(r.json)}`)
  process.exit(0)
}

// 服务没开（或端口上是别的目录启动的服务，不归它管）：自己来
const fs = (await import('node:fs')).default
const path = (await import('node:path')).default
const { loadConfig, root } = await import('../server/config.js')
const store = await import('../server/store.js')
store.setReadOnly(true)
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
const { schedulerAllowed, INTERVAL_MIN } = await import('../server/scheduler.js')
setLinks({ port: Number(process.env.MOREAD_PORT) || config.port, protocol: schedulerAllowed() })

/**
 * 久未读消息存进对话：
 *   - 服务在跑（同一安装）：交给服务存（POST /api/reminders/message）；
 *   - 端口明确没人监听：重读对话文件、追加这一条、先写临时文件再改名；
 *   - 说不准（探测超时、服务忙、端口上是别的服务、POST 没成功）：不碰对话文件，追加进 data/pending-messages.json，
 *     服务启动时和运行中每分钟合并进对话（server/reminders.js mergePendingMessages），免得被服务的内存缓存盖掉。
 */
async function saveAway(msg, ctx) {
  const section = ctx.lastBookRaw?.progress?.section
  // 每条消息生成时定下唯一 id：POST、待合并文件、直接写都带它，服务按 id 去重（POST 成功但回应丢了、追加和认领交错时都不会重复）
  const id = `rem-${new Date().toISOString().slice(0, 10)}-${randomBytes(6).toString('hex')}`
  const item = { id, bookId: msg.bookId, role: 'claude', text: msg.body, at: store.now(), ...(ctx.generatedBy && { by: ctx.generatedBy }), ...(section != null && { section }), reminder: true }
  const p = await probe()
  if (p?.status === 200 && p.json && await launcher.sameInstall(p.json)) {
    const r = await call('POST', '/api/reminders/message', { id, bookId: msg.bookId, text: msg.body, at: item.at, by: item.by, section })
    if (r?.status === 200) return
  } else if (p?.refused) {
    const { bookId, ...rest } = item
    return appendJson(path.join(store.bookDir(bookId), 'messages.json'), rest, true)
  }
  appendJson(store.dataFile('pending-messages.json'), item)
  log('服务状态说不准，消息先放进 pending-messages.json')
}
function appendJson(file, entry, dedupe = false) {
  let list = []
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (!Array.isArray(list)) throw new Error(`${path.basename(file)} 不是列表`)
  if (dedupe && list.some(m => m?.id === entry.id)) return
  list.push(entry)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1))
  fs.renameSync(tmp, file)
}

// 计划任务 15 分钟才跑一次：下一次会落在截止之后时，时刻前这一轮就提前发（多留 1 分钟余量，任务偶尔晚几秒）
const engine = createRealEngine({ onClaude: saveAway, earlyWindow: (INTERVAL_MIN + 1) * 60000 })
const r = await engine.tick()
log(`提醒：${r.action}${r.msg ? `（${r.msg.group}）` : ''}`)
process.exit(0)
