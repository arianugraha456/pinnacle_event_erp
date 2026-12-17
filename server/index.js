// Production server: the built ERP (dist/, single-page app) plus the WhatsApp connector.
import http from 'node:http'
import handler from 'serve-handler'
import { startWhatsApp } from './whatsapp.js'

const port = Number(process.env.PORT ?? 3000)
const server = http.createServer((req, res) =>
  handler(req, res, { public: 'dist', rewrites: [{ source: '**', destination: '/index.html' }] }))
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
