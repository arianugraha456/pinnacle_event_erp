// WhatsApp connector, running inside the ERP web server (like WhatsApp Web: a linked device).
// The Owner presses "Hubungkan" in the ERP (menu WhatsApp), the QR appears there, they scan it
// with the phone, done. Text chats are stored in the ERP; replies typed in the ERP are sent here.
//
// Needs these environment variables (Railway):
//   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY  the same values the ERP page is built with
//   WA_CONNECTOR_TOKEN                                 secret; its sha256 is in private.wa_connector
// Without the token the site runs as usual and WhatsApp shows "offline" in the ERP.
// The WhatsApp login is kept in the database (private.wa_auth), so a redeploy needs no new scan.
import { PostgrestClient } from '@supabase/postgrest-js'
import makeWASocket, {
  Browsers, BufferJSON, DisconnectReason, fetchLatestWaWebVersion, initAuthCreds, isJidBroadcast, isJidGroup,
  isJidNewsletter, isLidUser, isPnUser, jidNormalizedUser, normalizeMessageContent, proto,
} from 'baileys'
import QRCode from 'qrcode'
import { randomUUID } from 'node:crypto'

const log = (...a) => console.log('[wa]', ...a)
const quiet = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return quiet } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function startWhatsApp({ agent } = {}) { // agent: optional proxy for the WhatsApp connection
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY
  const token = process.env.WA_CONNECTOR_TOKEN
  if (!url || !key || !token) {
    log('not started: WA_CONNECTOR_TOKEN / Supabase variables are not set')
    return { stop: async () => {} }
  }
  const db = new PostgrestClient(`${url.replace(/\/$/, '')}/rest/v1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
  const rpc = async (fn, args = {}) => {
    const { data, error } = await db.rpc(fn, { p_token: token, ...args })
    if (error) throw new Error(`${fn}: ${error.message}`)
    return data
  }
  const c = new Connector(rpc, agent)
  c.run()
  return { stop: () => c.stop() }
}

// ---------- WhatsApp login kept in the database ----------
const encode = (v) => JSON.parse(JSON.stringify(v, BufferJSON.replacer))
const decode = (v) => JSON.parse(JSON.stringify(v), BufferJSON.reviver)

export class DbAuth {
  constructor(rpc) { this.rpc = rpc; this.mem = new Map(); this.set = new Map(); this.del = new Set(); this.timer = null; this.busy = null }

  async load() {
    const rows = await this.rpc('wa_auth_load')
    this.mem = new Map(Object.entries(rows ?? {}).map(([k, v]) => [k, decode(v)]))
    this.creds = this.mem.get('creds') ?? initAuthCreds()
  }

  get linked() { return Boolean(this.creds?.me?.id) }

  put(k, v) {
    if (v === null || v === undefined) { this.mem.delete(k); this.set.delete(k); this.del.add(k) }
    else { this.mem.set(k, v); this.del.delete(k); this.set.set(k, encode(v)) }
    this.timer ??= setTimeout(() => { this.timer = null; this.flush().catch((e) => log(e.message)) }, 1500)
  }

  saveCreds = () => this.put('creds', this.creds)

  async flush() {
    while (this.busy) await this.busy
    if (!this.set.size && !this.del.size) return
    const set = this.set, del = this.del
    this.set = new Map(); this.del = new Set()
    this.busy = this.rpc('wa_auth_save', { p_set: Object.fromEntries(set), p_del: [...del] })
      .catch((e) => { // put back what was not overwritten since, try again later
        for (const [k, v] of set) if (!this.set.has(k) && !this.del.has(k)) this.set.set(k, v)
        for (const k of del) if (!this.set.has(k) && !this.del.has(k)) this.del.add(k)
        this.timer ??= setTimeout(() => { this.timer = null; this.flush().catch(() => {}) }, 5000)
        throw e
      })
      .finally(() => { this.busy = null })
    await this.busy
  }

  async clear() {
    clearTimeout(this.timer); this.timer = null
    while (this.busy) await this.busy.catch(() => {})
    this.mem.clear(); this.set.clear(); this.del.clear()
    this.creds = initAuthCreds()
    await this.rpc('wa_auth_save', { p_clear: true })
  }

  get state() {
    const self = this
    return {
      creds: this.creds,
      keys: {
        get(type, ids) {
          const out = {}
          for (const id of ids) {
            let v = self.mem.get(`${type}|${id}`)
            if (v && type === 'app-state-sync-key') v = proto.Message.AppStateSyncKeyData.fromObject(v)
            if (v !== undefined && v !== null) out[id] = v
          }
          return out
        },
        set(data) { for (const type in data) for (const id in data[type]) self.put(`${type}|${id}`, data[type][id]) },
        async *listIds(type) { for (const k of [...self.mem.keys()]) if (k.startsWith(`${type}|`)) yield k.slice(type.length + 1) },
      },
    }
  }
}

// ---------- messages ----------
function textOf(message) {
  const m = normalizeMessageContent(message)
  if (!m) return null
  if (m.conversation) return m.conversation
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text
  if (m.imageMessage) return '[Gambar]' + (m.imageMessage.caption ? ' ' + m.imageMessage.caption : '')
  if (m.videoMessage) return '[Video]' + (m.videoMessage.caption ? ' ' + m.videoMessage.caption : '')
  if (m.documentMessage) return '[Dokumen] ' + (m.documentMessage.fileName ?? '')
  if (m.audioMessage) return '[Pesan suara]'
  if (m.stickerMessage) return '[Stiker]'
  if (m.locationMessage) return '[Lokasi]'
  if (m.contactMessage) return '[Kontak] ' + (m.contactMessage.displayName ?? '')
  return null // reactions, edits, protocol messages: not shown
}

// one chat per person: prefer the phone-number id over the private "lid" id
function chatOf(k) {
  const jid = jidNormalizedUser(k.remoteJid)
  const alt = k.remoteJidAlt ? jidNormalizedUser(k.remoteJidAlt) : null
  const pnJid = isPnUser(jid) ? jid : alt && isPnUser(alt) ? alt : null
  return { jid: pnJid ?? jid, phone: pnJid ? pnJid.split('@')[0] : null }
}

// ---------- connector ----------
class Connector {
  constructor(rpc, agent) {
    this.rpc = rpc; this.agent = agent
    this.instance = randomUUID()
    this.auth = new DbAuth(rpc)
    this.holder = false
    this.status = 'offline'; this.qr = null; this.phone = null
    this.sock = null; this.wantConnect = false; this.stopping = false
    this.sentIds = new Set(); this.sending = false; this.tick = 0
  }

  async run() {
    // wait for our turn: during a redeploy the old server keeps WhatsApp until it shuts down
    while (!this.stopping) {
      try {
        if (await this.rpc('wa_claim', { p_instance: this.instance })) break
      } catch (e) { log(e.message) }
      await sleep(5000)
    }
    if (this.stopping) return
    this.holder = true
    for (;;) {
      try { await this.auth.load(); break } catch (e) { log(e.message); await sleep(5000) }
    }
    log(this.auth.linked ? 'linked device found, connecting' : 'not linked yet, waiting for "Hubungkan" in the ERP')
    this.status = this.auth.linked ? 'starting' : 'logged_out'
    if (this.auth.linked) this.connect()
    this.beat = setInterval(() => this.heartbeat(), 5000)
    this.outbox = setInterval(() => this.sendQueued(), 3000)
    this.heartbeat()
  }

  async heartbeat() {
    if (this.stopping) return
    try {
      if (++this.tick % 3 === 0 && !(await this.rpc('wa_claim', { p_instance: this.instance }))) {
        log('another server took over WhatsApp'); return this.stop(false)
      }
      const cmd = await this.rpc('wa_heartbeat', { p_status: this.status, p_qr: this.qr, p_phone: this.phone })
      if (cmd === 'logout' && this.sock) { log('logout requested from the ERP'); await this.sock.logout().catch(() => {}) }
      if (cmd === 'connect' && !this.sock) { this.status = 'starting'; this.connect() }
    } catch (e) { log(e.message) }
  }

  setStatus(s, qr = null) { this.status = s; this.qr = qr; this.heartbeat() }

  async connect() {
    if (this.stopping || this.sock) return
    const latest = await fetchLatestWaWebVersion().catch(() => null)
    const sock = makeWASocket({
      ...(latest?.version ? { version: latest.version } : {}),
      ...(this.agent ? { agent: this.agent } : {}),
      auth: this.auth.state, logger: quiet, browser: Browsers.windows('Pinnacle ERP'),
      markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
    })
    this.sock = sock
    sock.ev.on('creds.update', this.auth.saveCreds)
    sock.ev.on('messages.upsert', async ({ messages }) => { for (const m of messages) await this.store(m) })
    sock.ev.on('connection.update', async (u) => {
      if (u.qr) this.setStatus('qr', await QRCode.toDataURL(u.qr, { margin: 1, width: 280 }))
      if (u.connection === 'open') {
        this.phone = jidNormalizedUser(sock.user?.id).split('@')[0]
        log('connected')
        this.setStatus('online')
      }
      if (u.connection !== 'close' || this.sock !== sock) return
      this.sock = null
      if (this.stopping) return
      const code = u.lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut) {
        log('logged out')
        await this.auth.clear().catch((e) => log(e.message))
        this.phone = null
        return this.setStatus('logged_out')
      }
      if (!this.auth.linked) { // QR not scanned in time (or WhatsApp unreachable): wait for the next "Hubungkan"
        log(`not linked (${code ?? '-'}: ${u.lastDisconnect?.error?.message ?? 'no detail'}), waiting for "Hubungkan"`)
        return this.setStatus('logged_out')
      }
      const wait = code === DisconnectReason.connectionReplaced ? 30_000 : 3000
      log(`connection closed (${code ?? '-'}), reconnecting in ${wait / 1000}s`)
      this.status = 'starting'; this.qr = null
      setTimeout(() => this.connect(), wait)
    })
  }

  async store(msg) {
    const k = msg.key
    if (!k?.remoteJid || isJidGroup(k.remoteJid) || isJidBroadcast(k.remoteJid) || isJidNewsletter(k.remoteJid)) return
    if (!isPnUser(k.remoteJid) && !isLidUser(k.remoteJid)) return
    if (k.fromMe && this.sentIds.has(k.id)) return
    const body = textOf(msg.message)
    if (!body) return
    const { jid, phone } = chatOf(k)
    const ts = Number(msg.messageTimestamp ?? 0)
    await this.rpc('wa_ingest', {
      p_jid: jid, p_phone: phone, p_name: k.fromMe ? null : msg.pushName ?? null, p_wa_id: k.id,
      p_direction: k.fromMe ? 'out' : 'in', p_body: body, p_at: ts ? new Date(ts * 1000).toISOString() : null,
    }).catch((e) => log(e.message))
  }

  async sendQueued() {
    if (this.sending || this.status !== 'online' || !this.sock) return
    this.sending = true
    try {
      for (const m of await this.rpc('wa_outbox')) {
        let jid = m.jid
        try {
          if (isPnUser(jid)) {
            const [hit] = (await this.sock.onWhatsApp(jid.split('@')[0])) ?? []
            if (!hit?.exists) throw new Error('Nomor ini tidak terdaftar di WhatsApp')
            jid = hit.jid ?? jid
          }
          const res = await this.sock.sendMessage(jid, { text: m.body })
          if (res?.key?.id) this.sentIds.add(res.key.id)
          await this.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: res?.key?.id ?? null })
        } catch (e) {
          await this.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: null, p_error: String(e?.message ?? e).slice(0, 200) }).catch(() => {})
        }
      }
    } catch (e) { log(e.message) } finally { this.sending = false }
  }

  // leaves the WhatsApp link in place (no logout): the next server picks it up without a scan
  async stop(release = true) {
    if (this.stopping) return
    this.stopping = true
    clearInterval(this.beat); clearInterval(this.outbox)
    const sock = this.sock; this.sock = null
    try { sock?.end(undefined) } catch {}
    if (!this.holder) return
    await this.auth.flush().catch((e) => log(e.message))
    if (release) {
      await this.rpc('wa_heartbeat', { p_status: 'offline' }).catch(() => {})
      await this.rpc('wa_claim', { p_instance: this.instance, p_release: true }).catch(() => {})
    }
  }
}
