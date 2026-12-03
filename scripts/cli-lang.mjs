// 终端提示用中文还是英文（安装、更新、自动装依赖这些黑窗口里的话）：系统语言是中文就说中文，否则英文。
// 只用 Node 内置模块。测试时可用 MOREAD_CLI_LANG=en / zh 指定。
const locale = process.env.MOREAD_CLI_LANG || (() => { try { return Intl.DateTimeFormat().resolvedOptions().locale } catch { return 'zh' } })()
export const zh = /^zh/i.test(locale)
export const L = (cn, en) => (zh ? cn : en)
