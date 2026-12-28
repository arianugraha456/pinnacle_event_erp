// Production server: the built ERP (dist/, single-page app) plus the WhatsApp connector.
import http from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import handler from 'serve-handler'
import { startWhatsApp } from './whatsapp.js'

const port = Number(process.env.PORT ?? 3000)
const DIST = 'dist'
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' }
// file names under /assets carry a content hash: cache them for a year; index.html is always checked
const HEADERS = [
  { source: 'assets/**', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
  { source: 'tutorial/**', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
  { source: '**/*.@(png|jpg|svg|ico|webp)', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
  { source: 'index.html', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
]

const exists = (f) => { try { return statSync(f).isFile() } catch { return false } }

// .br / .gz made at build time (tools/compress.mjs)
function precompressed(req, res) {
  let url
  try { url = decodeURIComponent((req.url ?? '/').split('?')[0]) } catch { return false }
  const type = TYPES[extname(url)]
  if (!type || req.method !== 'GET' && req.method !== 'HEAD') return false
  const file = normalize(join(DIST, url))
  if (!file.startsWith(DIST + '/')) return false
  const accept = String(req.headers['accept-encoding'] ?? '')
  const enc = /\bbr\b/.test(accept) && exists(file + '.br') ? 'br' : /\bgzip\b/.test(accept) && exists(file + '.gz') ? 'gzip' : null
  if (!enc) return false
  const path = file + (enc === 'br' ? '.br' : '.gz')
  res.writeHead(200, {
    'Content-Type': type, 'Content-Encoding': enc, 'Vary': 'Accept-Encoding', 'Content-Length': statSync(path).size,
    'Cache-Control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(path).pipe(res)
  return true
}

const server = http.createServer((req, res) => {
  if (precompressed(req, res)) return
  // the app shell for every page route, compressed as well
  const url = (req.url ?? '/').split('?')[0]
  if (!extname(url)) {
    const original = req.url
    req.url = '/index.html'
    if (precompressed(req, res)) return
    req.url = original
  }
  return handler(req, res, { public: DIST, rewrites: [{ source: '**', destination: '/index.html' }], headers: HEADERS })
})
server.listen(port, () => console.log(`ERP on port ${port}`))

const wa = startWhatsApp()

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await wa.stop().catch((e) => console.error('[wa] stop:', e?.message ?? e))
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
