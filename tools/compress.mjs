// After `vite build`: write .br and .gz next to each text asset so the server sends them ready-compressed.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const TEXT = /\.(js|css|html|svg|json|txt|webmanifest)$/
let before = 0, after = 0
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const f = join(dir, name)
    if (statSync(f).isDirectory()) { walk(f); continue }
    if (!TEXT.test(name)) continue
    const buf = readFileSync(f)
    if (buf.length < 1024) continue
    const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    writeFileSync(f + '.br', br)
    writeFileSync(f + '.gz', gzipSync(buf, { level: 9 }))
    before += buf.length; after += br.length
  }
}
walk('dist')
console.log(`compressed ${(before / 1024).toFixed(0)} KB of text to ${(after / 1024).toFixed(0)} KB (brotli)`)
