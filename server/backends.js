// 后端与发言人分开管理。1.11 双伴读仍只调度 Claude + Gemini。
export const LABELS = Object.freeze({ claude: 'Claude', agy: 'Gemini', codex: 'Codex', pi: 'Pi' })
export const BACKENDS = Object.keys(LABELS)
export const isBridge = k => k === 'codex' || k === 'pi'
export const shown = cfg => BACKENDS.filter(k => !cfg?.hidden?.includes(k))
export function preferred(cfg) {
  const list = shown(cfg)
  return list.includes(cfg?.backend) ? cfg.backend : list[0] ?? null
}

// 导出时按写入当时的记录认人，不能跟着今天在线的后端变。
export function authorKey(item) {
  if (BACKENDS.includes(item?.by)) return item.by
  if (/gemini|gemma/i.test(item?.model)) return 'agy'
  if (/^(?:gpt-|o[134](?:-|$)|codex)/i.test(item?.model)) return 'codex'
  return 'claude'
}
