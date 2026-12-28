// WhatsApp connector, running inside the ERP web server (like WhatsApp Web: linked devices).
// Up to 3 numbers (public.wa_accounts). The Owner presses "Hubungkan" on a number in the ERP, the QR
// appears there, they scan it with that phone, done. Text chats are stored in the ERP (automatic
// replies are queued by the database), replies and documents queued in the ERP are sent here.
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
  const c = new Manager(rpc, agent)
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

// ---------- connector: up to 3 WhatsApp numbers ----------
class Manager {
  constructor(rpc, agent) {
    this.rpc = rpc; this.agent = agent
    this.instance = randomUUID()
    this.accounts = new Map() // id -> Account
    this.holder = false; this.stopping = false; this.tick = 0; this.sending = false
  }

  async run() {
    // wait for our turn: during a redeploy the old server keeps WhatsApp until it shuts down
    while (!this.stopping) {
      try { if (await this.rpc('wa_claim', { p_instance: this.instance })) break } catch (e) { log(e.message) }
      await sleep(5000)
    }
    if (this.stopping) return
    this.holder = true
    await this.sync()
    // 10s heartbeat (the ERP calls a number offline after 45s), lease renewed every 20s (expires after 45s);
    // the queue is only checked while a number is online
    this.beat = setInterval(() => this.heartbeat(), 10_000)
    this.outbox = setInterval(() => this.sendQueued(), 5000)
  }

  // pick up numbers added or removed in the ERP
  async sync() {
    let list
    try { list = await this.rpc('wa_accounts_list') } catch (e) { return log(e.message) }
    const ids = new Set(list.map((a) => a.id))
    for (const [id, acc] of this.accounts) if (!ids.has(id)) { await acc.stop(false); this.accounts.delete(id) }
    for (const a of list) {
      if (this.accounts.has(a.id)) continue
      const acc = new Account(this, a.id, a.label)
      this.accounts.set(a.id, acc)
      acc.start().catch((e) => log(a.label, e.message))
    }
  }

  async heartbeat() {
    if (this.stopping) return
    try {
      if (++this.tick % 2 === 0) {
        if (!(await this.rpc('wa_claim', { p_instance: this.instance }))) { log('another server took over WhatsApp'); return this.stop(false) }
        await this.sync()
      }
      await Promise.all([...this.accounts.values()].map((a) => a.heartbeat()))
    } catch (e) { log(e.message) }
  }

  async sendQueued() {
    if (this.sending || this.stopping) return
    if (![...this.accounts.values()].some((a) => a.status === 'online' && a.sock)) return
    this.sending = true
    try {
      for (const m of await this.rpc('wa_outbox')) {
        const acc = this.accounts.get(m.account_id)
        if (acc?.status === 'online' && acc.sock) await acc.send(m)
      }
    } catch (e) { log(e.message) } finally { this.sending = false }
  }

  // leaves the WhatsApp links in place (no logout): the next server picks them up without a scan
  async stop(release = true) {
    if (this.stopping) return
    this.stopping = true
    clearInterval(this.beat); clearInterval(this.outbox)
    await Promise.all([...this.accounts.values()].map((a) => a.stop(release)))
    if (this.holder && release) await this.rpc('wa_claim', { p_instance: this.instance, p_release: true }).catch(() => {})
  }
}

class Account {
  constructor(manager, id, label) {
    this.m = manager; this.id = id; this.label = label
    this.rpc = (fn, args = {}) => manager.rpc(fn, { p_account: id, ...args })
    this.auth = new DbAuth(this.rpc)
    this.status = 'offline'; this.qr = null; this.phone = null
    this.sock = null; this.stopping = false; this.sentIds = new Set()
  }

  log(...a) { log(`[${this.label}]`, ...a) }

  async start() {
    for (;;) {
      try { await this.auth.load(); break } catch (e) { this.log(e.message); await sleep(5000) }
      if (this.stopping) return
    }
    this.status = this.auth.linked ? 'starting' : 'logged_out'
    if (this.auth.linked) this.connect()
    this.heartbeat()
  }

  async heartbeat() {
    if (this.stopping) return
    const cmd = await this.rpc('wa_heartbeat', { p_status: this.status, p_qr: this.qr, p_phone: this.phone }).catch((e) => this.log(e.message))
    if (cmd === 'remove') return this.remove()
    if (cmd === 'logout' && this.sock) { this.log('logout requested from the ERP'); await this.sock.logout().catch(() => {}) }
    if (cmd === 'connect' && !this.sock) { this.status = 'starting'; this.connect() }
  }

  setStatus(s, qr = null) { this.status = s; this.qr = qr; this.heartbeat() }

  async connect() {
    if (this.stopping || this.sock) return
    const latest = await fetchLatestWaWebVersion().catch(() => null)
    const sock = makeWASocket({
      ...(latest?.version ? { version: latest.version } : {}),
      ...(this.m.agent ? { agent: this.m.agent } : {}),
      auth: this.auth.state, logger: quiet, browser: Browsers.windows('Pinnacle ERP'),
      markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
    })
    this.sock = sock
    sock.ev.on('creds.update', this.auth.saveCreds)
    sock.ev.on('messages.upsert', async ({ messages }) => { for (const msg of messages) await this.store(msg) })
    sock.ev.on('connection.update', async (u) => {
      if (u.qr) this.setStatus('qr', await QRCode.toDataURL(u.qr, { margin: 1, width: 280 }))
      if (u.connection === 'open') {
        this.phone = jidNormalizedUser(sock.user?.id).split('@')[0]
        this.log('connected')
        this.setStatus('online')
      }
      if (u.connection !== 'close' || this.sock !== sock) return
      this.sock = null
      if (this.stopping) return
      const code = u.lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut) {
        this.log('logged out')
        await this.auth.clear().catch((e) => this.log(e.message))
        this.phone = null
        return this.setStatus('logged_out')
      }
      if (!this.auth.linked) { // QR not scanned in time (or WhatsApp unreachable): wait for the next "Hubungkan"
        this.log(`not linked (${code ?? '-'}: ${u.lastDisconnect?.error?.message ?? 'no detail'}), waiting for "Hubungkan"`)
        return this.setStatus('logged_out')
      }
      const wait = code === DisconnectReason.connectionReplaced ? 30_000 : 3000
      this.log(`connection closed (${code ?? '-'}), reconnecting in ${wait / 1000}s`)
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
    }).catch((e) => this.log(e.message))
  }

  async send(m) {
    let jid = m.jid
    try {
      if (isPnUser(jid)) {
        const [hit] = (await this.sock.onWhatsApp(jid.split('@')[0])) ?? []
        if (!hit?.exists) throw new Error('Nomor ini tidak terdaftar di WhatsApp')
        jid = hit.jid ?? jid
      }
      let content = { text: m.body }
      if (m.media_name) {
        const b64 = await this.m.rpc('wa_media_get', { p_message: m.id })
        if (!b64) throw new Error('File dokumen tidak ditemukan')
        const caption = m.body.startsWith('[Dokumen] ') ? undefined : m.body
        content = { document: Buffer.from(b64, 'base64'), mimetype: m.media_mime ?? 'application/pdf', fileName: m.media_name, caption }
      }
      const res = await this.sock.sendMessage(jid, content)
      if (res?.key?.id) this.sentIds.add(res.key.id)
      await this.m.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: res?.key?.id ?? null })
    } catch (e) {
      await this.m.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: null, p_error: String(e?.message ?? e).slice(0, 200) }).catch(() => {})
    }
  }

  // number removed in the ERP: unlink it from the phone, wipe its login, delete it
  async remove() {
    this.log('removing')
    this.stopping = true
    const sock = this.sock; this.sock = null
    if (sock) await sock.logout().catch(() => {})
    await this.auth.clear().catch(() => {})
    await this.m.rpc('wa_account_purge', { p_account: this.id }).catch((e) => this.log(e.message))
    this.m.accounts.delete(this.id)
  }

  async stop(release) {
    if (this.stopping) return
    this.stopping = true
    const sock = this.sock; this.sock = null
    try { sock?.end(undefined) } catch {}
    await this.auth.flush().catch((e) => this.log(e.message))
    if (release) await this.rpc('wa_heartbeat', { p_status: 'offline' }).catch(() => {})
  }
}
