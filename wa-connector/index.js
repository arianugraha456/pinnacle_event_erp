// Pinnacle Event ERP - WhatsApp connector.
// Run on the office PC (Node 20+): links one WhatsApp number as a device (scan QR in the ERP,
// menu WhatsApp), stores text chats in the ERP and sends the replies typed in the ERP.
// While this program is closed, WhatsApp in the ERP is simply offline.
//
// Files it keeps next to itself (never share them, never commit them):
//   data/erp-session.json  ERP login (an Owner account)
//   data/wa-auth/          WhatsApp device keys (whoever has this folder can use the WhatsApp)
import { createClient } from '@supabase/supabase-js'
import makeWASocket, {
  Browsers, DisconnectReason, fetchLatestWaWebVersion, isJidBroadcast, isJidGroup, isJidNewsletter, isLidUser, isPnUser,
  jidNormalizedUser, normalizeMessageContent, useMultiFileAuthState,
} from 'baileys'
import QRCode from 'qrcode'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const DATA = path.join(DIR, 'data')
const WA_AUTH = path.join(DATA, 'wa-auth')
fs.mkdirSync(DATA, { recursive: true })

// The ERP project address and its public (publishable) key: the same values the ERP web page uses.
const cfgFile = path.join(DIR, 'config.json')
const cfg = JSON.parse(fs.readFileSync(fs.existsSync(cfgFile) ? cfgFile : path.join(DIR, 'config.example.json'), 'utf8'))

const log = (...a) => console.log(new Date().toLocaleTimeString('id-ID'), ...a)
const quietLogger = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return quietLogger } }

// ---------- ERP login (kept in data/erp-session.json) ----------
const sessionFile = path.join(DATA, 'erp-session.json')
const store = (() => { try { return JSON.parse(fs.readFileSync(sessionFile, 'utf8')) } catch { return {} } })()
const storage = {
  getItem: (k) => store[k] ?? null,
  setItem: (k, v) => { store[k] = v; fs.writeFileSync(sessionFile, JSON.stringify(store)) },
  removeItem: (k) => { delete store[k]; fs.writeFileSync(sessionFile, JSON.stringify(store)) },
}
const erp = createClient(cfg.supabaseUrl, cfg.publishableKey, { auth: { storage, persistSession: true, autoRefreshToken: true } })

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : '*')
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()) })
  })
}

async function login() {
  const { data } = await erp.auth.getSession()
  if (!data.session) {
    console.log('\nMasuk dengan akun ERP (harus Owner). Cukup sekali; berikutnya otomatis.')
    for (;;) {
      const email = await ask('Email ERP    : ')
      const password = await ask('Password ERP : ', true)
      const { error } = await erp.auth.signInWithPassword({ email, password })
      if (!error) break
      console.log('Gagal masuk:', error.message)
    }
  }
  const { data: { user } } = await erp.auth.getUser()
  const { data: me, error } = await erp.from('app_users').select('full_name, role, is_active').eq('auth_user_id', user?.id ?? '').maybeSingle()
  if (error || !me) throw new Error('Akun ini tidak terdaftar di ERP')
  if (me.role !== 'owner' || !me.is_active) {
    await erp.auth.signOut()
    throw new Error('Penghubung WhatsApp harus dijalankan dengan akun Owner yang aktif')
  }
  log(`Masuk ERP sebagai ${me.full_name}`)
}

// ---------- state reported to the ERP ----------
let status = 'starting', qr = null, phone = null, sock = null, stopping = false
const sentIds = new Set() // ids of messages this program sent, so their echo is not stored twice

let reported = false
async function heartbeat() {
  const { data, error } = await erp.rpc('wa_heartbeat', { p_status: status, p_qr: qr, p_phone: phone })
  if (error) { log('Gagal lapor ke ERP:', error.message); return }
  if (!reported) { reported = true; log('Tersambung ke ERP. Buka menu WhatsApp di ERP.') }
  if (data === 'logout' && sock) { log('ERP meminta WhatsApp diputus'); await sock.logout().catch(() => {}) }
}
const setStatus = (s, q = null) => { status = s; qr = q; heartbeat() }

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
function chatOf(key) {
  const jid = jidNormalizedUser(key.remoteJid)
  const alt = key.remoteJidAlt ? jidNormalizedUser(key.remoteJidAlt) : null
  const pnJid = isPnUser(jid) ? jid : alt && isPnUser(alt) ? alt : null
  return { jid: pnJid ?? jid, phone: pnJid ? pnJid.split('@')[0] : null }
}

async function store1(msg) {
  const key = msg.key
  if (!key?.remoteJid || isJidGroup(key.remoteJid) || isJidBroadcast(key.remoteJid) || isJidNewsletter(key.remoteJid)) return
  if (!isPnUser(key.remoteJid) && !isLidUser(key.remoteJid)) return
  if (key.fromMe && sentIds.has(key.id)) return
  const body = textOf(msg.message)
  if (!body) return
  const { jid, phone: p } = chatOf(key)
  const ts = Number(msg.messageTimestamp ?? 0)
  const { error } = await erp.rpc('wa_ingest', {
    p_jid: jid, p_phone: p, p_name: key.fromMe ? null : msg.pushName ?? null, p_wa_id: key.id,
    p_direction: key.fromMe ? 'out' : 'in', p_body: body, p_at: ts ? new Date(ts * 1000).toISOString() : null,
  })
  if (error) log('Gagal menyimpan pesan:', error.message)
}

let sending = false
async function sendQueued() {
  if (sending || status !== 'online' || !sock) return
  sending = true
  try {
    const { data, error } = await erp.from('wa_messages').select('id, body, wa_chats(jid, phone)')
      .eq('status', 'queued').order('created_at').limit(10)
    if (error) { log('ERP:', error.message); return }
    for (const m of data ?? []) {
      let jid = m.wa_chats?.jid
      try {
        if (jid && isPnUser(jid)) {
          const [hit] = await sock.onWhatsApp(jid.split('@')[0])
          if (!hit?.exists) throw new Error('Nomor ini tidak terdaftar di WhatsApp')
          jid = hit.jid ?? jid
        }
        const res = await sock.sendMessage(jid, { text: m.body })
        if (res?.key?.id) sentIds.add(res.key.id)
        await erp.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: res?.key?.id ?? null })
        log('Terkirim ke', m.wa_chats?.phone ?? jid)
      } catch (e) {
        await erp.rpc('wa_mark_sent', { p_message: m.id, p_wa_id: null, p_error: String(e?.message ?? e).slice(0, 200) })
        log('Gagal kirim:', e?.message ?? e)
      }
    }
  } finally { sending = false }
}

// ---------- WhatsApp connection ----------
async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(WA_AUTH)
  // WhatsApp rejects outdated client versions: ask for the current one, fall back to the built-in one
  const latest = await fetchLatestWaWebVersion().catch(() => null)
  log('Menghubungkan ke WhatsApp...')
  sock = makeWASocket({
    ...(latest?.version ? { version: latest.version } : {}),
    auth: state, logger: quietLogger, browser: Browsers.windows('Pinnacle ERP'),
    markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
  })
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', async (u) => {
    if (u.qr) {
      log('Scan kode QR di ERP: menu WhatsApp (atau di bawah ini)')
      console.log(await QRCode.toString(u.qr, { type: 'terminal', small: true }))
      setStatus('qr', await QRCode.toDataURL(u.qr, { margin: 1, width: 280 }))
    }
    if (u.connection === 'open') {
      phone = jidNormalizedUser(sock.user?.id).split('@')[0]
      log(`WhatsApp tersambung (${phone}). Biarkan jendela ini terbuka.`)
      setStatus('online')
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode
      if (stopping) return
      if (code === DisconnectReason.loggedOut) {
        log('WhatsApp diputus dari HP/ERP. Menyiapkan kode QR baru...')
        fs.rmSync(WA_AUTH, { recursive: true, force: true })
        phone = null
        setStatus('logged_out')
      } else {
        log(`Sambungan WhatsApp terputus (kode ${code ?? '-'}: ${u.lastDisconnect?.error?.message ?? 'tanpa keterangan'}), menyambung ulang...`)
        status = 'starting'
      }
      setTimeout(connect, code === DisconnectReason.loggedOut ? 1000 : 3000)
    }
  })
  sock.ev.on('messages.upsert', async ({ messages }) => { for (const m of messages) await store1(m) })
}

async function stop() {
  if (stopping) return
  stopping = true
  log('Menutup penghubung...')
  status = 'offline'; qr = null
  await heartbeat().catch(() => {})
  try { sock?.end(undefined) } catch {}
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

try {
  await login()
  setStatus('starting')
  await connect()
  setInterval(heartbeat, 15_000)
  setInterval(sendQueued, 3_000)
} catch (e) {
  console.error('\n' + (e?.message ?? e))
  await ask('\nTekan Enter untuk menutup.')
  process.exit(1)
}
