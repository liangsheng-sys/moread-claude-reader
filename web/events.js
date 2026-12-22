// 服务端推送（/api/events）：一个页面只开一条 EventSource，各模块用 onServerEvent 订阅。
// 浏览器对同一主机的 HTTP/1.1 连接最多 6 条，每个模块各开一条的话，开两本书就可能把连接占满，别的请求卡住。
const listeners = new Set()
let es = null
/** 订阅服务端事件：fn(解析好的事件对象)。返回取消订阅的函数。 */
export function onServerEvent(fn) {
  listeners.add(fn)
  if (!es) {
    es = new EventSource('/api/events')
    es.onmessage = ev => {
      let e
      try { e = JSON.parse(ev.data) } catch { return }
      for (const f of listeners) { try { const r = f(e); if (r?.catch) r.catch(err => console.error(err)) } catch (err) { console.error(err) } }
    }
  }
  return () => listeners.delete(fn)
}
