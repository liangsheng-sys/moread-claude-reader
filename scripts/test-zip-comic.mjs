import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { BOOK_EXT } from '../server/library.js'
import { convertToEpub, needsConvert } from '../server/convert.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-comic-'))
try {
  // 1×1 PNG，足以验证普通 ZIP 漫画的识别和转换链路。
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const file = path.join(dir, 'house-of-x.zip')
  fs.writeFileSync(file, zipSync({ '001.png': png, '002.png': png }))
  assert(BOOK_EXT.test(file))
  assert.equal(needsConvert(file), true)
  const out = await convertToEpub(file)
  assert.equal(out.format, 'cbz')
  assert(out.epub.length > 100)
  console.log('PASS ZIP comic accepted and converted as CBZ')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
