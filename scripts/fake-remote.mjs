// 测试用的假连接程序（代替 remote/ 里的 Tailscale 版）：在 MOREAD_FAKE_REMOTE_PORT 上开一个本机端口，带上口令转给手机入口。
import http from 'node:http'
const target = new URL(process.argv[process.argv.indexOf('-target') + 1])
const port = Number(process.env.MOREAD_FAKE_REMOTE_PORT)
process.stdin.resume().on('end', () => process.exit(0)).on('error', () => process.exit(0))
http.createServer((req, res) => {
  const out = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, 'x-ccreader-remote': process.env.CCREADER_REMOTE_TOKEN } }, r => { res.writeHead(r.statusCode, r.headers); res.flushHeaders(); r.pipe(res) })
  out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
  res.on('close', () => out.destroy())
  req.pipe(out)
}).listen(port, '127.0.0.1', () => console.log(JSON.stringify({ type: 'ready', ips: [`127.0.0.1:${port}`], dns: `127.0.0.1:${port}` })))
