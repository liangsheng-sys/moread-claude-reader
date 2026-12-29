// Keep the launcher independent of installed packages.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') return [process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '""', url]]
  return [platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [url]]
}

export async function openBrowser(url) {
  const [cmd, args] = browserCommand(url)
  try {
    await promisify(execFile)(cmd, args, { windowsHide: true, windowsVerbatimArguments: true, timeout: 10000 })
  } catch (err) {
    console.warn(`Open manually / 请在浏览器打开 ${url} (${err.message})`)
  }
}
