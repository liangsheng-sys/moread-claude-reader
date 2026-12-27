// 服务端推送（/api/events）：一个页面只开一条 EventSource，各模块用 onServerEvent 订阅。
// 浏览器对同一主机的 HTTP/1.1 连接最多 6 条，每个模块各开一条的话，开两本书就可能把连接占满，别的请求卡住。
const listeners = new Set()
let es = null, lost = false
/** 订阅服务端事件：fn(解析好的事件对象)。返回取消订阅的函数。 */
export function onServerEvent(fn) {
  listeners.add(fn)
  if (!es) connect()
  return () => listeners.delete(fn)
}
function connect() {
  es = new EventSource('/api/events')
  // 断过又接上（不管是浏览器自己重连的还是下面重开的）：页面要补取这段时间错过的
  es.onopen = () => { if (lost) { lost = false; dispatchEvent(new Event('events-back')) } }
  // 断线浏览器会自己重连；收到错误回应（手机上：电脑开着、阅读器没开）就不再试了，得自己重开
  es.onerror = () => { lost = true; if (es.readyState === EventSource.CLOSED) setTimeout(connect, 3000) }
  es.onmessage = ev => {
    let e
    try { e = JSON.parse(ev.data) } catch { return }
    for (const f of listeners) { try { const r = f(e); if (r?.catch) r.catch(err => console.error(err)) } catch (err) { console.error(err) } }
  }
}
