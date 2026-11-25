// 网页导入自测：本地假网站 + 收藏夹样例 +（加 --real 时）真实网页。
// 用法：node scripts/test-web-import.mjs [--real]
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import iconv from 'iconv-lite'
import { initStore } from '../server/store.js'
import { initLibrary, getLibraryDir } from '../server/library.js'
import { startImport, parseBookmarks, extractUrls, normalizeUrl } from '../server/web-import.js'
import { extractBook } from '../server/extract.js'
import { fetchBytes, isBlockedIp } from '../server/web-fetch.js'
import { toXhtml } from '../server/web-extract.js'

// 本地假站在 127.0.0.1：测试默认放行回环地址（仅供测试，正式使用默认拒绝）；拒绝回环的用例里会临时去掉。
process.env.MOREAD_WEBIMPORT_ALLOW_LOOPBACK = '1'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webimp-'))
initStore(path.join(tmp, 'data'))
initLibrary(path.join(tmp, 'lib'))

let bad = 0
const check = (name, ok, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`) }

const png0 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC', 'base64')
const png = Buffer.concat([png0, Buffer.alloc(200)])
const para = n => `<p>${'这是一段用来测试的正文，包含足够多的文字。'.repeat(n)}</p>`
const page = (title, body, head = '') => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><nav>菜单 登录</nav><article><h1>${title}</h1>${body}</article><script>alert(1)</script></body></html>`

const hits = []
const bigPng = Buffer.concat([png0, Buffer.alloc(Math.round(4.9 * 1024 * 1024))])
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  hits.push(u.pathname)
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body) }
  switch (u.pathname) {
    case '/article': return send(200, 'text/html; charset=utf-8', page('测试文章 & <标题>', `${para(8)}<img src="pic.png" alt="一张图"><img src="missing.png" alt="坏图"><img src="data:image/png;base64,${png.toString('base64')}" alt="内嵌"><p>相对链接 <a href="/other">另一页</a><br>换行<form><input></form></p>${para(5)}`, '<meta name="author" content="张三">'))
    case '/to-lan': res.writeHead(302, { location: 'http://192.168.1.1/admin' }); return res.end()
    case '/to-meta': res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }); return res.end()
    case '/loop': res.writeHead(302, { location: '/loop' }); return res.end()
    case '/secret': return send(200, 'text/plain', 'secret')
    case '/a%zz.pdf': return send(200, 'application/pdf', Buffer.from('%PDF-1.4\n%fake\n'))
    case '/bigimgs': return send(200, 'text/html; charset=utf-8', page('很多大图', para(10) + Array.from({ length: 8 }, (_, i) => `<img src="big${i}.png" alt="大图${i}">`).join('')))
    case '/pic.png': return send(200, 'image/png', png)
    case '/gbk': return send(200, 'text/html; charset=gbk', iconv.encode(page('国标编码文章', para(10)).replace('charset="utf-8"', 'charset="gbk"'), 'gbk'))
    case '/gbk-meta': return send(200, 'text/html', iconv.encode(page('只写在meta里的GBK', para(10)).replace('charset="utf-8"', 'charset="gb2312"'), 'gbk'))
    case '/403': return send(403, 'text/html', 'forbidden')
    case '/404': return send(404, 'text/html', 'nope')
    case '/login': return send(200, 'text/html; charset=utf-8', '<html><head><title>请登录</title></head><body><h1>登录</h1><form><input name=u><input type=password></form></body></html>')
    case '/redir': res.writeHead(302, { location: '/article?utm_source=x' }); return res.end()
    case '/slow': return setTimeout(() => send(200, 'text/html', 'late'), 60000)
    case '/json': return send(200, 'application/json', '{}')
    case '/empty': return send(200, 'text/html; charset=utf-8', '<html><body><div>hi</div></body></html>')
    case '/doc.pdf': return send(200, 'application/pdf', Buffer.from('%PDF-1.4\n%fake\n'))
    default: if (/^\/big\d\.png$/.test(u.pathname)) return send(200, 'image/png', bigPng)
      return send(404, 'text/plain', 'x')
  }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const B = `http://127.0.0.1:${server.address().port}`

// ---- 纯函数 ----
check('normalizeUrl 去片段和跟踪参数', normalizeUrl('HTTPS://Example.com/a?utm_source=1&id=2#top') === 'https://example.com/a?id=2')
const ex = extractUrls('看这个 https://a.com/x(y)，还有（https://b.com/p?q=1）。以及 ftp://no.com 和 https://a.com/x(y)#frag')
check('extractUrls', ex.length === 2 && ex[0] === 'https://a.com/x(y)' && ex[1] === 'https://b.com/p?q=1', JSON.stringify(ex))

// ---- 收藏夹 ----
const bm = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8"><TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
<DL><p>
<DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">书签栏</H3>
<DL><p>
<DT><A HREF="https://example.com/1" ADD_DATE="1700000001">第一篇 &amp; 测试</A>
<DT><H3>技术</H3>
<DL><p>
<DT><A HREF="https://example.com/2" ADD_DATE="1700000002">第二篇</A>
<DT><A HREF="javascript:alert(1)">bookmarklet</A>
<DT><A HREF="place:sort=8">place</A>
<DT><H3>深层</H3><DL><p><DT><A HREF="http://example.com/3">三</A></DL><p>
</DL><p>
</DL><p>
<DT><A HREF="https://example.com/root">根目录链接</A>
</DL><p>`
const parsed = parseBookmarks(bm)
const byPath = Object.fromEntries(parsed.folders.map(f => [f.path.join('/'), f.links]))
check('收藏夹：嵌套文件夹', byPath['书签栏']?.length === 1 && byPath['书签栏/技术']?.length === 1 && byPath['书签栏/技术/深层']?.length === 1 && byPath['']?.length === 1, JSON.stringify(parsed.folders.map(f => [f.path, f.links.length])))
check('收藏夹：跳过 javascript/place、解码实体、日期', byPath['书签栏'][0].title === '第一篇 & 测试' && byPath['书签栏'][0].addDate?.startsWith('2023-11-14'))

// ---- 导入 ----
const lib = getLibraryDir()
const run = async (urls, opt = {}) => (await startImport(urls, { rescan: false, ...opt }).promise).items
const one = async (p, opt) => (await run([B + p], opt))[0]

let r = await one('/article')
check('正常文章', r.status === 'ok' && r.title.includes('测试文章'), JSON.stringify(r))
if (r.status === 'ok') {
  const file = path.join(lib, r.file)
  const book = await extractBook(file)
  const txt = JSON.stringify(book)
  check('EPUB 能被项目解析并读出正文', txt.includes('用来测试的正文') && txt.includes('来源'), `format=${book.meta?.format}`)
  const { unzipSync } = await import('fflate')
  const z = unzipSync(new Uint8Array(fs.readFileSync(file)))
  const names = Object.keys(z)
  const xhtml = Buffer.from(z['OEBPS/c0.xhtml']).toString('utf8')
  check('图片：相对路径 + data: 打包，坏图保留 alt', names.filter(n => n.startsWith('OEBPS/img/')).length === 2 && xhtml.includes('坏图') && !xhtml.includes('missing.png'))
  check('脚本 / 表单 / 导航被去掉，XML 合法', !/<script|<form|<input|菜单/.test(xhtml) && !/<br>/.test(xhtml) && xhtml.includes('<br/>'))
  check('相对链接转绝对', xhtml.includes(`href="${B}/other"`))
  check('作者来自 meta', Buffer.from(z['OEBPS/content.opf']).toString('utf8').includes('<dc:creator>张三</dc:creator>'))
  // XML 严格解析
  const { parseHTML } = await import('linkedom')
  const doc = new (await import('linkedom')).DOMParser().parseFromString(xhtml, 'text/xml')
  check('XHTML 能按 XML 解析', !doc.querySelector?.('parsererror'))
}
r = await one('/article')
check('重复导入跳过', r.status === 'skipped' && /已经导入过/.test(r.reason), JSON.stringify(r))
r = await one('/article', { force: true })
check('force 重新导入（文件名加序号）', r.status === 'ok' && /\(2\)/.test(r.file), r.file)
r = await one('/redir')
check('重定向到已导入页面则跳过', r.status === 'skipped', JSON.stringify(r))
r = await one('/gbk')
check('GBK（HTTP 头）', r.status === 'ok' && r.title === '国标编码文章', JSON.stringify(r))
r = await one('/gbk-meta')
check('GBK（meta charset）', r.status === 'ok' && r.title === '只写在meta里的GBK', JSON.stringify(r))
r = await one('/403'); check('403 → 登录/拦截', r.status === 'failed' && /登录|拦截/.test(r.reason), r.reason)
r = await one('/404'); check('404 → 不存在', r.status === 'failed' && /不存在/.test(r.reason), r.reason)
r = await one('/login'); check('登录页', r.status === 'failed' && /登录|拦截/.test(r.reason), r.reason)
r = await one('/empty'); check('极短页面', r.status === 'failed', r.reason)
r = await one('/json'); check('非网页', r.status === 'failed' && /不是网页/.test(r.reason), r.reason)
r = await one('/doc.pdf'); check('PDF 直接存入书库', r.status === 'ok' && r.file.endsWith('.pdf') && fs.existsSync(path.join(lib, r.file)), JSON.stringify(r))
r = await run(['http://127.0.0.1:1/x']); check('连不上', r[0].status === 'failed', r[0].reason)
const t0 = Date.now()
// 超时：把 /slow 交给 20 秒超时（真实等待）
r = await one('/slow'); check('超时', r.status === 'failed' && /等了/.test(r.reason) && Date.now() - t0 < 25000, `${Date.now() - t0}ms ${r.reason}`)

// ---- 内网 / 本机地址限制 ----
r = await one('/to-lan'); check('重定向到局域网地址被拒', r.status === 'failed' && /不导入本机或局域网地址/.test(r.reason), r.reason)
r = await one('/to-meta'); check('重定向到 169.254 被拒', r.status === 'failed' && /不导入本机或局域网地址/.test(r.reason), r.reason)
r = await one('/loop'); check('重定向死循环有上限', r.status === 'failed' && /跳转次数太多/.test(r.reason), r.reason)
r = await run(['http://192.168.1.1/']); check('直接粘贴局域网网址被拒（人话原因）', r[0].status === 'failed' && r[0].reason === '不导入本机或局域网地址', r[0].reason)
r = await run(['http://10.0.0.5/', 'http://[fd00::1]/', 'http://[::ffff:192.168.0.1]/', 'http://0.0.0.0/', 'http://100.64.1.1/'])
check('其他内网写法也被拒', r.every(x => x.status === 'failed' && /不导入本机或局域网地址/.test(x.reason)), JSON.stringify(r.map(x => x.reason)))
r = await one('/a%zz.pdf'); check('PDF 文件名里有坏的 % 编码不抛错', r.status === 'ok' && r.file.endsWith('.pdf'), JSON.stringify(r))
check('isBlockedIp：公网放行', ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'].every(ip => !isBlockedIp(ip)))
{ // 去掉放行开关：默认行为下回环地址一律拒绝，且假站收不到任何请求
  delete process.env.MOREAD_WEBIMPORT_ALLOW_LOOPBACK
  check('默认拒绝回环写法', ['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.1.2.3', '::ffff:7f00:1'].every(isBlockedIp))
  hits.length = 0
  const port = server.address().port
  for (const u of [`http://127.0.0.1:${port}/secret`, `http://localhost:${port}/secret`, `http://[::1]:${port}/secret`]) {
    const e = await fetchBytes(u).then(() => null, err => err)
    check(`默认拒绝 ${u.replace(/:\d+/, '')}`, e?.kind === 'blocked' && e.message === '不导入本机或局域网地址', e?.message)
  }
  const tx = await toXhtml(`<p>正文</p><img src="http://127.0.0.1:${port}/secret" alt="内网图"><img src="http://localhost:${port}/secret">`, 'http://example.com/')
  check('正文图片指向 127.0.0.1 不会被请求，只留 alt', tx.images.length === 0 && tx.html.includes('内网图') && !tx.html.includes('<img'), tx.html)
  check('假站没有收到任何内网请求', hits.length === 0, hits.join(','))
  process.env.MOREAD_WEBIMPORT_ALLOW_LOOPBACK = '1'
}
r = await one('/bigimgs')
check('单篇图片总量上限（30MB），超出的只留 alt', r.status === 'ok' && r.images >= 5 && r.images <= 6 && r.imagesFailed >= 2, JSON.stringify(r))

const names = fs.readdirSync(path.join(lib, '网页'))
check('没有残留 .part 文件', !names.some(n => n.endsWith('.part')), names.join(', '))
check('web-imports.json 已记录', Object.keys((await import('../server/store.js')).load(null, 'web-imports', {})).length > 3)

server.close()

// ---- 真实网页 ----
if (process.argv.includes('--real')) {
  const real = ['https://zh.wikipedia.org/wiki/EPUB', 'https://en.wikipedia.org/wiki/Readability', 'https://paulgraham.com/read.html']
  for (const it of await run(real)) {
    console.log(it.status, it.url, it.title ?? '', it.reason ?? '', it.images ?? '')
    if (it.status === 'ok') {
      const b = await extractBook(path.join(lib, it.file))
      console.log('   ', it.file, '→', (JSON.stringify(b).length / 1000).toFixed(0) + 'K 字符', it.imagesFailed ? `（${it.imagesFailed} 张图失败）` : '')
    }
  }
}
console.log(bad ? `\n${bad} 项失败` : '\n全部通过', `（临时目录 ${tmp}）`)
process.exit(bad ? 1 : 0)
