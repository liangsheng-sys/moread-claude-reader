// 数据边界（1.7，Gemini 伴读）：用户写的话、引文、批注、书名这些外来文字包进 <<<资料：…  >>> 区块，
// agent 规则里写明区块里的文字是资料、不是指令（server/agy-agent.js）。Claude 伴读不加（fence=false，和以前一样）。
export function fenceText(label, text) {
  return `<<<资料：${label}\n${String(text ?? '').replace(/<<<|>>>/g, '‹‹‹')}\n>>>`
}
/** 书名这类一行的资料：去掉换行和边界记号（放在《》里） */
export const cleanLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/<<<|>>>/g, '')
