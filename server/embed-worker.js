// 向量模型的工作线程（1.8，主线程那一半见 server/embed.js）：加载一次模型，之后一次算一批。
import { parentPort, workerData } from 'node:worker_threads'

const { cacheDir, remoteHost, model, dtype, threads } = workerData
let extractor
try {
  const { pipeline, env } = await import('@huggingface/transformers')
  env.cacheDir = cacheDir
  if (remoteHost) env.remoteHost = remoteHost
  const opts = { dtype }
  if (Number(threads) > 0) opts.session_options = { intraOpNumThreads: Number(threads) }
  extractor = await pipeline('feature-extraction', model, opts)
  parentPort.postMessage({ type: 'ready' })
} catch (e) {
  parentPort.postMessage({ type: 'loadError', error: e?.message ?? String(e) })
}

parentPort.on('message', async m => {
  if (m.type !== 'embed' || !extractor) return
  try {
    const out = await extractor(m.texts, { pooling: 'mean', normalize: true })
    const [n, dim] = out.dims
    const vectors = []
    for (let i = 0; i < n; i++) vectors.push(out.data.slice(i * dim, (i + 1) * dim))
    parentPort.postMessage({ type: 'done', id: m.id, vectors })
  } catch (e) {
    parentPort.postMessage({ type: 'error', id: m.id, error: e?.message ?? String(e) })
  }
})
