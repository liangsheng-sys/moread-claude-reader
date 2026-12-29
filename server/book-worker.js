// 解析 / 转换书的子进程（1.8，由 library.js 经 child-job.js 启动）。
// pdf.js 解析一本上千页的 PDF 要十几秒纯计算，以前在服务里做，期间整个服务每次几秒不响应。
import fs from 'node:fs'
import { serveJobs } from './child-job.js'
import { initStore, setReadOnly } from './store.js'
import { extractBook } from './extract.js'
import { comicImages } from './comic.js'
import { convertToEpub } from './convert.js'

setReadOnly(true)   // 只为报错文字读界面语言，绝不写数据
serveJobs(async ({ op, file, out, dataDir }) => {
  initStore(dataDir)
  if (op === 'checkComic') return (await comicImages(file)).length
  if (op === 'extract') return extractBook(file)
  // 转换结果可能很大（漫画）：直接写到 out，不经进程间传
  const { epub, format } = await convertToEpub(file)
  fs.writeFileSync(out, epub)
  return { format }
})
