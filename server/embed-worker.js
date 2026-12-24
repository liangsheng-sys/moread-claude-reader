// 向量模型的工作线程（1.8，主线程那一半见 server/embed.js）：收到 load 时加载模型，之后一次算一批。
// 加载失败（比如第一次用时没联网）线程不退出，等下一次 load 再试。
import { parentPort, workerData } from 'node:worker_threads'

const { cacheDir, remoteHost, model, dtype } = workerData
let extractor

async function load() {
  try {
    const { pipeline, env } = await import('@huggingface/transformers')
    env.cacheDir = cacheDir
    if (remoteHost) env.remoteHost = remoteHost
    extractor ??= await pipeline('feature-extraction', model, { dtype })
    parentPort.postMessage({ type: 'ready' })
  } catch (e) {
    parentPort.postMessage({ type: 'loadError', error: e?.message ?? String(e) })
  }
}

async function embed({ id, texts }) {
  try {
    const out = await extractor(texts, { pooling: 'mean', normalize: true })
    const [n, dim] = out.dims
    const vectors = []
    for (let i = 0; i < n; i++) vectors.push(out.data.slice(i * dim, (i + 1) * dim))
    parentPort.postMessage({ type: 'done', id, vectors })
  } catch (e) {
    parentPort.postMessage({ type: 'error', id, error: e?.message ?? String(e) })
  }
}

parentPort.on('message', m => { m.type === 'load' ? load() : embed(m) })
