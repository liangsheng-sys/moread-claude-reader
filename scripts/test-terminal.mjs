// Execute the generated Terminal files against an isolated dummy driver, without opening a GUI.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { macTerminalScript } from '../server/companion-terminal.js'
import { rpcCommand } from '../server/reader-rpc.js'
import { initPersonas, writeCompanionSession, readCompanionSession, clearCompanionSession } from '../server/persona.js'
import { hasAgy } from '../server/agy.js'

const win = process.platform === 'win32'
const bash = win ? path.join(process.env.ProgramFiles, 'Git/bin/bash.exe') : '/bin/bash'
const unix = p => win ? p.replaceAll('\\', '/') : p
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "读书 '$ abc "))
const cwd = unix(tmp)
const marker = "目录 ' $HOME `whoami`"
const opts = { cwd, node: unix(process.execPath), backend: 'agy', port: 19815,
  env: { PATH: '/usr/bin:/bin', MOREAD_DATA_DIR: marker, PRIVATE_VALUE: 'never export' } }
try {
  for (const backend of ['bogus', ['agy'], 'both', 'pi;exit']) assert.throws(() => macTerminalScript({ ...opts, backend }))
  for (const port of [0, 70000, '8848']) assert.throws(() => macTerminalScript({ ...opts, port }))
  fs.mkdirSync(path.join(tmp, 'scripts'))
  fs.writeFileSync(path.join(tmp, 'scripts/companion.mjs'), `
    console.log(JSON.stringify({ args: process.argv.slice(2), dir: process.cwd(), port: process.env.MOREAD_PORT, data: process.env.MOREAD_DATA_DIR }))
  `)
  await Promise.all(['claude', 'agy', 'codex', 'pi'].map(async backend => {
    const dir = fs.mkdtempSync(path.join(tmp, 'moread-'))
    const file = path.join(dir, backend + '.command')
    const source = macTerminalScript({ ...opts, backend })
    assert.ok(!source.includes('never export'))
    fs.writeFileSync(file, source, { mode: 0o700 })
    const { stdout } = await promisify(execFile)(bash, [unix(file)], { cwd: os.tmpdir(), timeout: 10000 })
    const r = JSON.parse(stdout)
    assert.equal(fs.realpathSync(r.dir), fs.realpathSync(tmp))
    assert.deepEqual(r.args, ['--backend', backend])
    assert.equal(r.port, '19815')
    assert.equal(r.data, marker)
    assert.ok(!fs.existsSync(dir))
  }))
  if (!win) {
    process.env.PATH = tmp
    for (const k of ['agy', 'codex', 'pi']) {
      const bin = path.join(tmp, k)
      fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o600 })
      if (k === 'agy') assert.ok(!hasAgy())
      else assert.throws(() => rpcCommand(k))
      fs.chmodSync(bin, 0o700)
      if (k === 'agy') assert.ok(hasAgy())
      else assert.deepEqual(rpcCommand(k), [bin])
    }
  }
  // A short sharing violation must not take down the driver. Permanent errors leave the last session intact.
  initPersonas(tmp)
  const rename = fs.renameSync
  let blocked = win ? 2 : 0
  try {
    fs.renameSync = (...args) => {
      if (blocked > 0) { blocked--; throw Object.assign(new Error('busy'), { code: 'EBUSY' }) }
      return rename(...args)
    }
    writeCompanionSession({ sessionId: 'original' }, 'agy')
    assert.equal(blocked, 0)
    blocked = 20
    assert.throws(() => writeCompanionSession({ sessionId: 'new' }, 'agy'), { code: 'EBUSY' })
    assert.equal(readCompanionSession('agy').sessionId, 'original')
    assert.ok(!fs.readdirSync(tmp).some(name => name.endsWith('.tmp')))
  } finally { fs.renameSync = rename }
  clearCompanionSession('original', 'agy')
  assert.equal(readCompanionSession('agy'), null)
  console.log('OK terminal scripts, argument boundaries, concurrent launch, session writes and cleanup')
} finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) }
