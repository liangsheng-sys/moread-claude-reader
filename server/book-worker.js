// 在工作线程里解析 / 转换书（1.8）。
// pdf.js 解析一本上千页的 PDF 要十几秒纯计算，放在主线程会让整个服务（翻页、加书、设置页）十几秒不响应。
// 主线程那一半是 runBookJob()；这个文件被当作 Worker 的入口时执行下面的 if 块。
// 线程常驻、一次做一件：pdf.js 在 Node 里会加载 @napi-rs/canvas（原生模块），带着它的线程退出时
// 实测偶尔让整个进程崩掉（0xC0000005），所以不做完就退，线程只在自己出错死掉时才重开。
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { dataFile, initStore, setReadOnly } from './store.js'

let worker = null
let busy = null
const waiting = []
let seq = 0

function ensureWorker() {
  if (worker) return worker
  const w = new Worker(new URL(import.meta.url), { workerData: { bookWorker: true, dataDir: dataFile('') } })
  w.unref()
  w.on('message', m => {
    const job = busy
    busy = null
    if (job?.id === m.id) {
      if (m.error) job.reject(Object.assign(new Error(m.error), { workerStack: m.stack }))
      else job.resolve(m.ok)
    }
    pump()
  })
  const dead = e => {
    if (worker !== w) return
    worker = null
    const job = busy
    busy = null
    job?.reject(e instanceof Error ? e : new Error(`解析线程意外退出（${e}）`))
    pump()
  }
  w.on('error', dead)
  w.on('exit', dead)
  worker = w
  return w
}

function pump() {
  if (busy || !waiting.length) return
  busy = waiting.shift()
  ensureWorker().postMessage({ id: busy.id, op: busy.op, file: busy.file })
}

/** 在解析线程里做一件事：op = 'extract' | 'convert'。 */
export function runBookJob(op, file) {
  return new Promise((resolve, reject) => {
    waiting.push({ id: ++seq, op, file, resolve, reject })
    pump()
  })
}

if (!isMainThread && workerData?.bookWorker) {
  // 报错文字（T()）要读界面语言：同一个数据目录，只读，绝不写盘
  initStore(workerData.dataDir)
  setReadOnly(true)
  const { extractBook } = await import('./extract.js')
  const { convertToEpub } = await import('./convert.js')
  parentPort.on('message', async ({ id, op, file }) => {
    try {
      if (op === 'extract') parentPort.postMessage({ id, ok: await extractBook(file) })
      else if (op === 'convert') {
        const out = await convertToEpub(file)
        parentPort.postMessage({ id, ok: out })
      } else throw new Error(`unknown op ${op}`)
    } catch (e) {
      parentPort.postMessage({ id, error: e?.message ?? String(e), stack: e?.stack })
    }
  })
}
