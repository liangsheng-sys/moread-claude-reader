import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BACKENDS, LABELS } from './backends.js'
import { root, configPort } from './config.js'

export const canLaunch = ['win32', 'darwin'].includes(process.platform)
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"

// Finder launches a fresh login shell. Only pass the launch context, never a dump of process.env.
export function macTerminalScript({ cwd, node, backend, port, env }) {
  if (!BACKENDS.includes(backend) || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid companion launch')
  const lines = [
    '#!/bin/bash',
    'set -e',
    '/bin/rm -f "$0"',
    '/bin/rmdir "$(/usr/bin/dirname "$0")" || true',
    'cd ' + quote(cwd),
    'export MOREAD_PORT=' + port,
    'export PATH=' + quote(env.PATH || '/usr/bin:/bin'),
  ]
  for (const key of ['MOREAD_DATA_DIR', 'MOREAD_LIBRARY_DIR', 'MOREAD_REMOTE_DIR', 'MOREAD_AGY_WORKSPACE', 'MOREAD_NO_EMBEDDING',
    'MOREAD_TEST_CLAUDE', 'MOREAD_TEST_AGY', 'MOREAD_TEST_CODEX', 'MOREAD_TEST_PI']) {
    if (env[key]) lines.push('export ' + key + '=' + quote(env[key]))
  }
  lines.push('exec ' + quote(node) + ' scripts/companion.mjs --backend ' + backend)
  return lines.join('\n') + '\n'
}

function macTerminal(backend, onFail) {
  const script = macTerminalScript({ cwd: root, node: process.execPath, backend, port: configPort(), env: process.env })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moread-'))
  const file = path.join(dir, LABELS[backend] + '.command')
  const cleanup = () => {
    try { fs.unlinkSync(file) } catch {}
    try { fs.rmdirSync(dir) } catch {}
  }
  try {
    fs.writeFileSync(file, script, { mode: 0o700, flag: 'wx' })
    const opener = spawn('/usr/bin/open', ['-a', 'Terminal', file], { stdio: 'ignore' })
    opener.once('error', e => { cleanup(); onFail(e) })
    opener.once('exit', code => { if (code !== 0) { cleanup(); onFail(Error('Terminal exit ' + code)) } })
    // Terminal may never start the script if the user dismisses a prompt.
    setTimeout(cleanup, 120000).unref()
  } catch (e) { cleanup(); throw e }
}

export function launchTerminal(want, asked, onFail, env = process.env) {
  if (!BACKENDS.includes(want) || (asked != null && asked !== want)) throw Error('Invalid companion backend')
  if (process.platform === 'darwin') return macTerminal(want, onFail)
  if (process.platform !== 'win32') throw Error('Terminal launch unavailable')
  const bat = process.env.MOREAD_TEST_COMPANION_BAT || path.join(root, '和Claude一起读.bat')
  if (!fs.existsSync(bat)) throw Object.assign(Error('Missing launcher'), { code: 'ENOENT' })
  const title = 'CC伴读 · 和' + LABELS[want] + '一起读'
  const extra = asked ? ` --backend ${asked}` : ''
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', `start "${title}" /d "${root}" cmd /d /c ""${bat}"${extra}"`], { cwd: root, detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env })
  child.on('error', onFail)
  child.unref()
}
