// Copy only program files into a new temporary directory. Exclude local settings,
// the user's books, reading history, account data and Git metadata.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export function copyTestReader(tmp, { linkDeps = true } = {}) {
  const root = path.resolve(import.meta.dirname, '..')
  const deps = path.join(tmp, 'node_modules')
  const names = execFileSync('git', ['ls-files', '-z', '--', 'server', 'scripts', 'web', 'vendor', 'package.json', 'package-lock.json', 'config.json', '*.command'],
    { cwd: root, encoding: 'utf8' })
  for (const f of names.split('\0').filter(Boolean)) {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true })
    fs.copyFileSync(path.join(root, f), path.join(tmp, f))
  }
  // A Terminal login shell may have a different Node ABI and reinstall dependencies.
  if (!linkDeps) return () => {}
  fs.symlinkSync(path.join(root, 'node_modules'), deps, process.platform === 'win32' ? 'junction' : 'dir')
  return () => fs.unlinkSync(deps)
}
