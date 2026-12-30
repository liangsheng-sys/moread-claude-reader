// Local JSONL drivers. No shell parsing, project instructions, or development tools.
// A driver owns exactly one conversation. One-shot callers close it after one answer.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isBridge, LABELS } from './backends.js'

const jsBins = {
  codex: ['@openai/codex/bin/codex.js'],
  pi: ['@earendil-works/pi-coding-agent/dist/bundle/cli.js', '@mariozechner/pi-coding-agent/dist/cli.js'],
}
export function rpcCommand(k) {
  if (!isBridge(k)) throw Error('Unknown backend')
  const test = process.env['MOREAD_TEST_' + k.toUpperCase()]
  if (test) return [process.execPath, test, k]
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    const home = dir.replace(/^"|"$/g, '')
    const exe = path.join(home, process.platform === 'win32' ? k + '.exe' : k)
    try {
      fs.accessSync(exe, fs.constants.X_OK)
      if (fs.statSync(exe).isFile()) return [path.resolve(exe)]
    } catch {}
    if (process.platform !== 'win32') continue
    for (const js of jsBins[k]) {
      const file = path.join(home, 'node_modules', js)
      if (fs.existsSync(file)) return [process.execPath, file]
    }
  }
  throw Error('找不到 ' + LABELS[k] + ' CLI / CLI not found')
}

export async function readerMcp(url, name, args) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {} }), signal: AbortSignal.timeout(45000),
  })
  if (!r.ok) throw Error('Reader HTTP ' + r.status)
  const data = await r.json()
  if (!data.result) throw Error(data.error?.message ?? 'No reader result')
  return data.result
}

const extension = fileURLToPath(new URL('../scripts/pi-reader.mjs', import.meta.url))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
export function startRpc(k, { model, effort, piDir, instructions, tools = [], url, onChild, timeoutMs = 300000 } = {}) {
  const codex = k === 'codex'
  const [cmd, ...args] = rpcCommand(k)
  if (k === 'pi' && piDir && (!path.isAbsolute(piDir) || !fs.statSync(piDir).isDirectory())) throw Error('Invalid Pi profile')
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-rpc-'))
  const env = { ...process.env }
  delete env.CODEX_THREAD_ID
  delete env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE
  if (codex) args.push('app-server', '--listen', 'stdio://')
  else {
    if (piDir) env.PI_CODING_AGENT_DIR = piDir
    args.push('--mode', 'rpc', '--no-session', '--no-extensions', '--no-mcp', '--no-context-files',
      '--no-skills', '--no-prompt-templates', '--no-builtin-tools', '--no-themes')
    if (model) args.push('--model', model)
    // The prompt and tool schemas may exceed the Windows command-line limit.
    const file = path.join(cwd, 'system.md')
    fs.writeFileSync(file, instructions)
    args.push('--system-prompt', file)
    if (tools.length) {
      env.MOREAD_PI_TOOLS = path.join(cwd, 'tools.json')
      fs.writeFileSync(env.MOREAD_PI_TOOLS, JSON.stringify({ url, tools }))
      args.push('-e', extension)
    } else args.push('--no-tools')
  }
  const cleanup = () => {
    try { fs.rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }) } catch { console.warn('Could not remove temporary RPC directory') }
  }
  let child
  try { child = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ['pipe','pipe','pipe'] }) }
  catch (err) { cleanup(); throw err }
  onChild?.(child)
  const calls = new Map(), allowed = new Set(tools.map(t => t.name))
  let seq = 0, turn, threadId, failure, stderr = '', closed = false
  const send = msg => child.stdin.write(JSON.stringify(msg) + '\n')
  const fail = error => {
    failure ??= error
    for (const c of calls.values()) c.reject(error)
    calls.clear()
    turn?.reject(error)
  }
  const ended = new Promise(resolve => {
    child.once('error', fail)
    child.once('close', code => {
      fail(Error(LABELS[k] + ' exited (' + code + '): ' + stderr.slice(-280)))
      cleanup()
      resolve()
    })
  })
  child.stdin.on('error', fail)
  child.stderr.on('data', b => { stderr = (stderr + b).slice(-1000) })
  function request(method, params = {}) {
    if (failure) return Promise.reject(failure)
    const id = String(++seq)
    return new Promise((resolve, reject) => {
      calls.set(id, { resolve, reject })
      send(codex ? { id, method, params } : { id, type: method, ...params })
    })
  }
  function deadline(p, ms) {
    let timer
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(Error(LABELS[k] + ' timeout'), { timedOut: true })), ms)
    })
    return Promise.race([p, expired]).finally(() => clearTimeout(timer))
  }
  async function toolCall({ id, params: p }) {
    let result
    try {
      if (!turn || p.threadId !== threadId || !allowed.has(p.tool)) throw Error('Tool unavailable')
      const r = await readerMcp(url, p.tool, p.arguments)
      if (!r.isError) turn?.written.add(p.tool)
      result = { success: !r.isError, contentItems: r.content.map(c => c.type === 'image'
        ? { type: 'inputImage', imageUrl: 'data:' + c.mimeType + ';base64,' + c.data }
        : { type: 'inputText', text: c.text || '' }) }
    } catch (err) { result = { success: false, contentItems: [{ type: 'inputText', text: err.message }] } }
    if (!closed) send({ id, result })
  }
  function receive(row) {
    const { id, method, params: p, type } = row
    if (codex && method && id != null) {
      if (method === 'item/tool/call') return void toolCall(row)
      send({ id, error: { code: -32601, message: 'Unsupported request' } })
      return
    }
    if (calls.has(id) && (codex || type === 'response')) {
      const c = calls.get(id)
      calls.delete(id)
      if (row.error || row.success === false) c.reject(Error(row.error?.message ?? row.error ?? 'Request failed'))
      else c.resolve(codex ? row.result : row.data)
      return
    }
    if (!turn) return
    if (codex) {
      if (p?.threadId !== threadId) return
      if (method === 'item/completed' && p.item.type === 'agentMessage') turn.text = p.item.text
      if (method === 'turn/completed') {
        if (p.turn.status === 'completed') turn.resolve()
        else turn.reject(Error(p.turn.error?.message || p.turn.status))
      }
    } else {
      if (type === 'tool_execution_end' && !row.isError) turn.written.add(row.toolName)
      if (type === 'message_end' && row.message?.role === 'assistant') {
        const m = row.message
        turn.error = m.errorMessage || (['error','aborted'].includes(m.stopReason) ? m.stopReason : '')
        turn.text = (m.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n')
      }
      if (type === 'agent_settled') turn.error ? turn.reject(Error(turn.error)) : turn.resolve()
    }
  }
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    if (!line.trim()) return
    try { receive(JSON.parse(line)) } catch (err) { fail(err) }
  })
  async function begin() {
    if (codex) {
      await request('initialize', { clientInfo: { name: 'moread', title: 'CC Reader', version: '1.14.0' }, capabilities: { experimentalApi: true } })
      send({ method: 'initialized' })
      const data = await request('thread/start', {
        ephemeral: true, isolatedDynamicTools: true, environments: [],
        ...(model && { model }), baseInstructions: instructions, developerInstructions: 'Use only the tools supplied by CC Reader for the current reading task.',
        dynamicTools: tools.map(({name, description, inputSchema}) => ({ type: 'function', name, description, inputSchema })),
      })
      threadId = data.thread.id
      return data.model
    }
    const state = await request('get_state')
    if (!state?.model) throw Error('Pi 没有可用模型，请先登录 / No model available')
    return state.model.id
  }
  async function ask(prompt, images = []) {
    if (turn) throw Error('Busy')
    if (failure) throw failure
    const result = new Promise((resolve, reject) => {
      turn = { text: '', written: new Set(), resolve, reject }
    })
    const start = codex
      ? request('turn/start', { threadId, ...(effort && { effort }), input: [{ type: 'text', text: prompt, text_elements: [] }, ...images.map(i => ({ type: 'image', url: 'data:' + i.mimeType + ';base64,' + i.data }))] })
      : request('prompt', { message: prompt, ...(images.length && { images }) }).then(r => {
        if (r?.disposition === 'handled') throw Error('Pi handled prompt without a reply')
      })
    try {
      await deadline(Promise.all([start, result]), timeoutMs)
      return { text: turn.text, written: turn.written }
    } finally { turn = null }
  }
  async function close() {
    if (closed) return
    closed = true
    child.stdin.end()
    await Promise.race([ended, delay(1200)])
    if (child.exitCode == null && !child.signalCode && child.pid) {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {})
      else {
        child.kill('SIGTERM')
        await Promise.race([ended, delay(1200)])
        if (child.exitCode == null && !child.signalCode) child.kill('SIGKILL')
      }
    }
  }
  return { begin: () => deadline(begin(), Math.min(timeoutMs, 60000)), ask, close, child }
}
