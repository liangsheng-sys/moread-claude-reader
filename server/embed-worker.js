// 向量模型的子进程（1.8，由 embed.js 经 child-job.js 启动）：第一次用时加载模型，之后一次算一批。
import { serveJobs } from './child-job.js'

let loading = null
function load({ cacheDir, remoteHost, model, dtype }) {
  loading ??= (async () => {
    const { pipeline, env } = await import('@huggingface/transformers')
    env.cacheDir = cacheDir
    if (remoteHost) env.remoteHost = remoteHost
    return pipeline('feature-extraction', model, { dtype })
  })()
  loading.catch(() => { loading = null })   // 比如第一次用时没联网：下次再试
  return loading
}

serveJobs(async ({ settings, texts }) => {
  const extractor = await load(settings)
  if (!texts) return true
  const out = await extractor(texts, { pooling: 'mean', normalize: true })
  const [n, dim] = out.dims
  const vectors = []
  for (let i = 0; i < n; i++) vectors.push(out.data.slice(i * dim, (i + 1) * dim))
  return vectors
})
