// Keep the launcher independent of installed packages.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

// 新安装可以没有编号记录，旧记录打不开时不能当作空书库重建。
// 在分离后台进程前检查，日志目录本身不可用时终端也能显示出错路径。
export function prepareMacFolders(data, library) {
  const { R_OK, W_OK, X_OK } = fs.constants
  function checkDir(dir, mode) {
    fs.mkdirSync(dir, { recursive: true })
    fs.accessSync(dir, mode)
    fs.opendirSync(dir).closeSync()
  }
  try {
    checkDir(data, R_OK | W_OK | X_OK)
    for (const name of ['paths.json', 'book-ids.json']) {
      const file = path.join(data, name)
      const stat = fs.statSync(file, { throwIfNoEntry: false })
      if (!stat) continue
      if (!stat.isFile()) throw Error(file)
      fs.closeSync(fs.openSync(file, 'r'))
    }
    checkDir(path.join(data, 'books'), R_OK | W_OK | X_OK)
  } catch (err) {
    throw Error(`请检查记录目录的读写权限 / Check read and write access to the data folder (${data})\n${err.message}`, { cause: err })
  }
  try {
    checkDir(library, R_OK | X_OK)
  } catch (err) {
    throw Error(`请检查书库的读取权限 / Check read access to the library (${library})\n${err.message}`, { cause: err })
  }
}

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
