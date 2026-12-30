import { copyTestReader } from './test-reader-copy.mjs'
import fs from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { connectorRelease } from '../server/remote.js'

const dist = path.join(import.meta.dirname, '../remote/dist')
const windows = { file: 'ccreader-remote.exe' }
assert.equal(connectorRelease(windows, 'win32', 'x64'), windows)
assert.equal(connectorRelease(windows, 'darwin', 'x64'), null)
const checkFiles = process.argv.includes('--built')
const manifest = checkFiles ? JSON.parse(fs.readFileSync(path.join(dist, 'release.json'))) : {
  ...windows, darwin: { arm64: { file: 'ccreader-remote-darwin-arm64' }, amd64: { file: 'ccreader-remote-darwin-amd64' } },
}
assert.equal(connectorRelease(manifest, 'darwin', 'arm'), null)
assert.equal(connectorRelease(manifest, 'linux', 'x64'), null)
assert.equal(connectorRelease({ darwin: { amd64: windows } }, 'darwin', 'x64'), null)
for (const [os, arch, expected, cpu] of [
  ['win32', 'x64', 'ccreader-remote.exe'],
  ['darwin', 'x64', 'ccreader-remote-darwin-amd64', 0x01000007],
  ['darwin', 'arm64', 'ccreader-remote-darwin-arm64', 0x0100000c],
]) {
  const r = connectorRelease(manifest, os, arch)
  assert.equal(r.file, expected)
  if (checkFiles) {
    assert.ok(r.url.endsWith('/' + expected + '.gz'))
    const gz = fs.readFileSync(path.join(dist, expected + '.gz'))
    assert.equal(gz.length, r.size)
    const body = gunzipSync(gz)
    assert.equal(createHash('sha256').update(body).digest('hex'), r.sha256)
    assert.deepEqual(body, fs.readFileSync(path.join(dist, expected)))
    if (cpu) {
      assert.equal(body.readUInt32LE(0), 0xfeedfacf)
      assert.equal(body.readUInt32LE(4), cpu)
    } else assert.equal(body.toString('ascii', 0, 2), 'MZ')
  }
  console.log('OK', os, arch, expected, checkFiles ? 'binary and archive' : 'selection')
}

// Build and execute the native entry point. -h exits in the flag parser, before any network or login.
const loopback = process.argv.includes('--loopback')
if (loopback || process.argv.includes('--native')) {
  const cwd = path.resolve(import.meta.dirname, '../remote')
  const r = connectorRelease(manifest, process.platform, process.arch)
  assert.ok(r, 'Unsupported native platform')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '本机 connector '))
  try {
    const exe = path.join(dir, r.file)
    const env = { ...process.env, CGO_ENABLED: '0', GOOS: process.platform === 'win32' ? 'windows' : 'darwin',
      GOARCH: process.arch === 'x64' ? 'amd64' : 'arm64' }
    execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w', '-o', exe, '.'],
      { cwd, env, stdio: 'inherit', timeout: 600000 })
    const help = spawnSync(exe, ['-h'], { cwd: dir, encoding: 'utf8', timeout: 10000, windowsHide: true })
    assert.equal(help.status, 0, help.error?.message || help.stderr)
    for (const option of ['-dir', '-target', '-hostname']) assert.ok(help.stderr.includes(option))
    assert.deepEqual(fs.readdirSync(dir), [r.file])
    console.log('OK native connector build and offline startup', process.platform, process.arch)
    if (loopback) {
      // Compile the upstream local coordination/relay helpers in a throwaway
      // module. Keep test dependencies out of the distributed connector.
      for (const file of ['go.mod', 'go.sum']) fs.copyFileSync(path.join(cwd, file), path.join(dir, file))
      fs.copyFileSync(path.join(import.meta.dirname, 'connector_loopback_test.go'), path.join(dir, 'connector_loopback_test.go'))
      const test = path.join(dir, process.platform === 'win32' ? 'pair.test.exe' : 'pair.test')
      execFileSync('go', ['test', '-c', '-mod=mod', '-trimpath', '-o', test, '.'],
        { cwd: dir, env, stdio: 'inherit', timeout: 600000 })
      const app = path.join(dir, 'reader')
      const unlinkDeps = copyTestReader(app)
      const clean = { TEST_APP: app, TEST_CONNECTOR: exe, TEST_NODE: process.execPath }
      for (const key of ['PATH', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) {
        if (process.env[key]) clean[key] = process.env[key]
      }
      try {
        execFileSync(test, ['-test.v', '-test.timeout=140s'], { cwd: dir, env: clean, stdio: 'inherit', timeout: 160000 })
      } finally { unlinkDeps() }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
