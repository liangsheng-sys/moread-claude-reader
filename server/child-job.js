// 把重活（pdf.js 解析、向量推理）放进常驻子进程，一次做一件（1.8）。
// 为什么是子进程、不是 worker_threads：这两样都带原生模块（@napi-rs/canvas、onnxruntime、sharp），
// 放在线程里实测偶尔让整个服务崩掉（0xC0000005，没找到确切是哪个模块）；子进程崩了只影响手上这一件，自动重来一次。
import { fork } from 'node:child_process'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const children = new Set()
process.on('exit', () => { for (const c of children) try { c.kill() } catch {} })

/**
 * file：子进程入口（server/ 下的文件名，用 serveJobs 接活）。idleMs：闲这么久就让子进程退出、释放内存（不给就一直留着）。
 * onDeath：子进程意外没了时通知一声。返回 run(任务, { urgent, timeoutMs }) → Promise；urgent 插在排队的前面；
 * timeoutMs 从真正开始做算起，到时杀掉子进程、这件按失败算（不重来），后面排队的照常做。
 */
export function childJobs(file, { idleMs = 0, onDeath } = {}) {
  const waiting = []
  let child = null, busy = null, idleTimer = null, seq = 0

  function start() {
    const c = fork(fileURLToPath(new URL(file, import.meta.url)), [], { serialization: 'advanced', windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
    children.add(c)
    // 让出 CPU：建索引会吃满所有核，优先级低一档，翻页和别的程序不受影响
    try { os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
    c.on('message', m => {
      if (!busy || busy.id !== m.id) return
      const job = busy
      busy = null
      clearTimeout(job.timer)
      if (m.error !== undefined) job.reject(new Error(m.error)); else job.resolve(m.ok)
      pump()
    })
    let gone = false
    const dead = why => {
      if (gone) return
      gone = true
      children.delete(c)
      if (child !== c) return
      child = null
      onDeath?.()
      const job = busy
      busy = null
      clearTimeout(job?.timer)
      if (job?.timedOut) job.reject(new Error('后台处理超时，已停止'))   // i18n-ignore
      else if (job && !job.retried) { job.retried = true; waiting.unshift(job) }
      else job?.reject(new Error(`后台进程意外退出（${why}）`))   // i18n-ignore
      pump()
    }
    c.on('error', e => dead(e.message))
    c.on('exit', (code, signal) => dead(code ?? signal))
    return c
  }

  function pump() {
    clearTimeout(idleTimer)
    if (busy) return
    if (!waiting.length) {
      // 没活时不拖住进程退出（脚本里引用到时）
      if (child) { child.unref(); child.channel?.unref() }
      if (child && idleMs) {
        idleTimer = setTimeout(() => { const c = child; child = null; c?.kill() }, idleMs)
        idleTimer.unref()
      }
      return
    }
    const i = waiting.findIndex(j => j.urgent)
    busy = waiting.splice(i >= 0 ? i : 0, 1)[0]
    try { child ??= start() } catch (e) {
      const failed = busy
      busy = null
      failed?.reject(e)
      pump()
      return
    }
    child.ref(); child.channel?.ref()
    const c = child, job = busy
    if (job.timeoutMs) job.timer = setTimeout(() => { job.timedOut = true; c.kill('SIGKILL') }, job.timeoutMs)
    child.send({ id: busy.id, job: busy.job }, () => { /* 发不出去 = 子进程没了，由 exit 处理 */ })
  }

  return (job, { urgent = false, timeoutMs = 0 } = {}) => new Promise((resolve, reject) => {
    waiting.push({ id: ++seq, job, resolve, reject, urgent, timeoutMs })
    pump()
  })
}

/** 子进程那一半：handler(任务) 的返回值（或报错）发回去。服务没了（连接断开）就退出。 */
export function serveJobs(handler) {
  process.on('disconnect', () => process.exit(0))
  process.on('message', async ({ id, job }) => {
    let m
    try { m = { id, ok: await handler(job) } } catch (e) { m = { id, error: e?.message ?? String(e) } }
    process.send(m)
  })
}
