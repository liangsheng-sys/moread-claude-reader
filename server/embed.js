// 本地向量模型（transformers.js + ONNX），首次使用时自动下载。
// multilingual-e5 要求查询加 "query: "、正文加 "passage: " 前缀。
// 1.8：模型跑在常驻子进程里（server/embed-worker.js，见 child-job.js）。onnxruntime-node 的推理是同步的，
// 一批 16 段要两三秒，以前在服务里算，建索引期间整个服务每次卡几秒。
// 子进程一次算一批；查询（检索时要等的）插在排队的正文前面。
import os from 'node:os'
import path from 'node:path'
import { childJobs } from './child-job.js'

// onnxruntime 在 Windows 上读不了含中文的路径，模型默认放在用户目录下的纯英文路径
export const defaultModelDir = () => path.join(os.homedir(), '.cache', 'moread-desk', 'models')

let settings = null
let extractorReady = false
const run = childJobs('embed-worker.js', { onDeath: () => { extractorReady = false } })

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
  job(null).catch(() => { /* 加载失败时检索照样走词法 */ })
}

async function job(texts, urgent = false) {
  const { cacheDir, remoteHost, model, dtype = 'q8' } = settings
  const out = await run({ settings: { cacheDir, remoteHost, model, dtype }, texts }, { urgent, timeoutMs: extractorReady ? 5 * 60_000 : 60 * 60_000 })   // 第一次可能要下载模型，给足时间
  extractorReady = true
  return out
}

export const embedQuery = async q => (await job([`query: ${q}`], true))[0]

/**
 * 正文向量，16 段一批。opts.between：每批之前 await 一下（加书期间暂停建索引用，见 library.js 的 holdProcessing）。
 */
export async function embedPassages(texts, onProgress, opts = {}) {
  const all = []
  const batch = 16
  for (let i = 0; i < texts.length; i += batch) {
    if (opts.between) await opts.between()
    all.push(...await job(texts.slice(i, i + batch).map(t => `passage: ${t}`)))
    onProgress?.(Math.min(i + batch, texts.length), texts.length)
  }
  return all
}
