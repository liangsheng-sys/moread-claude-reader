// 计划任务 / URL 协议启动的脚本用：命令行末尾的 `--env <Base64 JSON>` 带着测试用的端口、数据目录、书库、任务名、协议名
// （server/scheduler.js 注册时按当时进程的环境变量生成；正式安装是 {}）。在这里设回环境变量。
// 不 import 任何东西：要在 import launcher / config / scheduler（它们在载入时读环境变量）之前调用。
const KEYS = { port: 'MOREAD_PORT', data: 'MOREAD_DATA_DIR', library: 'MOREAD_LIBRARY_DIR', task: 'MOREAD_REMIND_TASK', protocol: 'MOREAD_PROTOCOL' }

export const encodeEnv = obj => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')

/** 返回 { rest, env }：rest 是 --env 之前的参数；env 为 null 表示没给 / 解不开 */
export function applyEnvArgs(argv) {
  const i = argv.indexOf('--env')
  if (i < 0) return { rest: argv, env: null }
  let env = null
  try { env = JSON.parse(Buffer.from(String(argv[i + 1] ?? ''), 'base64').toString('utf8')) } catch {}
  if (!env || typeof env !== 'object' || Array.isArray(env)) return { rest: argv.slice(0, i), env: null }
  for (const [k, name] of Object.entries(KEYS)) if (typeof env[k] === 'string' && env[k]) process.env[name] = env[k]
  return { rest: argv.slice(0, i), env, tail: argv.slice(i + 2) }
}
