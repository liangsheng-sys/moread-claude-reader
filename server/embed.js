// 本地向量模型（transformers.js + ONNX），首次使用时自动下载。
// multilingual-e5 要求查询加 "query: "、正文加 "passage: " 前缀。
// 1.8：模型跑在常驻工作线程里（server/embed-worker.js）。onnxruntime-node 的推理是同步的，
// 一批 16 段要一两秒，放在主线程时建索引期间整个服务每次卡几秒（实测加书时第二本上传被拖住半分钟）。
// 工作线程一次只做一件事；查询（检索时要等的）插在排队的正文批次前面。
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'

// onnxruntime 在 Windows 上读不了含中文的路径，模型默认放在用户目录下的纯英文路径
export const defaultModelDir = () => path.join(os.homedir(), '.cache', 'moread-desk', 'models')

let settings = null
let worker = null
let loading = null       // 模型加载好的 Promise；失败后清空，下次再试
let loadDone = null      // 上面那个 Promise 的 { resolve, reject }
let extractorReady = false
const waiting = []       // 还没发给线程的任务 { id, texts, resolve, reject, urgent }
let busy = null          // 线程上正在做的任务
let seq = 0

export function initEmbedding(cfg) {
  settings = { ...cfg, cacheDir: cfg.modelDir ?? defaultModelDir() }
  if (/[^\x00-\x7f]/.test(settings.cacheDir)) console.warn(`[向量] 模型目录含非英文字符，Windows 上可能加载失败：${settings.cacheDir}（可在 config.json 的 embedding.modelDir 改到纯英文路径）`)
}

export const embeddingEnabled = () => !!settings?.enabled
/** 模型已经加载好（这时算查询向量只要几十毫秒；没加载好时第一次要等几秒，赶时间的检索先不用向量）。 */
export const embeddingReady = () => extractorReady
export const embeddingModel = () => settings?.model ?? null
/** 在后台加载模型，不等它。 */
export function warmEmbedding() {
  if (!embeddingEnabled() || extractorReady) return
  loadModel().catch(() => { /* 加载失败时检索照样走词法 */ })
}

function ensureWorker() {
  if (worker) return worker
  const w = new Worker(new URL('./embed-worker.js', import.meta.url), {
    workerData: { cacheDir: settings.cacheDir, remoteHost: settings.remoteHost, model: settings.model, dtype: settings.dtype ?? 'q8' },
  })
  w.on('message', m => {
    if (m.type === 'ready') { extractorReady = true; loadDone?.resolve() }
    else if (m.type === 'loadError') { loadDone?.reject(new Error(m.error)); loading = null }
    else if (busy?.id === m.id) {
      const job = busy
      busy = null
      if (m.type === 'done') job.resolve(m.vectors); else job.reject(new Error(m.error))
      pump()
    }
    idle()
  })
  // 线程没了：手上和排队的都报错，下次用时重新起一个
  const dead = e => {
    if (worker !== w) return
    worker = null; extractorReady = false
    const err = e instanceof Error ? e : new Error(`向量线程退出（${e}）`)
    loadDone?.reject(err); loading = null
    busy?.reject(err); busy = null
    for (const j of waiting.splice(0)) j.reject(err)
  }
  w.on('error', dead)
  w.on('exit', dead)
  worker = w
  return w
}

/** 没活时不让线程拖住进程退出（脚本里引用到这个模块时）。 */
function idle() { if (worker && (extractorReady || !loading) && !busy && !waiting.length) worker.unref() }

function loadModel() {
  if (!loading) {
    loading = new Promise((resolve, reject) => { loadDone = { resolve, reject } })
    loading.catch(() => {})
    const w = ensureWorker()
    w.ref()
    w.postMessage({ type: 'load' })
  }
  return loading
}

function pump() {
  if (busy || !worker || !waiting.length) return
  const i = waiting.findIndex(j => j.urgent)
  busy = waiting.splice(i >= 0 ? i : 0, 1)[0]
  worker.ref()
  worker.postMessage({ type: 'embed', id: busy.id, texts: busy.texts })
}

async function embed(texts, urgent = false) {
  await loadModel()
  return new Promise((resolve, reject) => {
    waiting.push({ id: ++seq, texts, resolve, reject, urgent })
    pump()
  })
}

export const embedQuery = async q => (await embed([`query: ${q}`], true))[0]

/**
 * 正文向量，16 段一批。opts.between：每批之前 await 一下（加书期间暂停建索引用，见 library.js 的 holdProcessing）。
 */
export async function embedPassages(texts, onProgress, opts = {}) {
  const all = []
  const batch = 16
  for (let i = 0; i < texts.length; i += batch) {
    if (opts.between) await opts.between()
    all.push(...await embed(texts.slice(i, i + batch).map(t => `passage: ${t}`)))
    onProgress?.(Math.min(i + batch, texts.length), texts.length)
  }
  return all
}
