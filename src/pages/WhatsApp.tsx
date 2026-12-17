import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, Clock, MessageCirclePlus, QrCode, Send, Unplug, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canSell, isOwner, useAuth } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, matches } from '../components/ui'
import { ContactForm } from './Contacts'
import { errMsg, tanggal, tanggalJam } from '../lib/format'

interface Session { status: string; qr: string | null; phone: string | null; heartbeat_at: string | null }
interface Chat {
  id: string; jid: string; phone: string | null; name: string | null; contact_id: string | null
  last_message: string | null; last_message_at: string | null; unread: number
  contacts: { name: string; organization_name: string | null } | null
}
interface Msg { id: string; direction: 'in' | 'out'; body: string; status: string; error: string | null; at: string; app_users: { full_name: string } | null }

// the connector on the ERP server reports every 5 s; older than this = not running
const STALE_MS = 45_000
const fresh = (s: Session | null) => !!s?.heartbeat_at && Date.now() - new Date(s.heartbeat_at).getTime() < STALE_MS
const phoneLabel = (p: string | null) => (p ? '+' + p.replace(/^(\d{2})(\d{3})(\d{4})(\d+)$/, '$1 $2-$3-$4') : '')
const chatTitle = (c: Chat) => c.contacts?.organization_name || c.contacts?.name || c.name || phoneLabel(c.phone) || 'Tanpa nama'
const hhmm = (d: string) => new Date(d).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
const listTime = (d: string | null) => {
  if (!d) return ''
  const t = new Date(d)
  return t.toDateString() === new Date().toDateString() ? hhmm(d) : tanggal(d)
}

function useInterval(fn: () => void, ms: number) {
  const ref = useRef(fn)
  useEffect(() => { ref.current = fn }, [fn])
  useEffect(() => {
    ref.current()
    const t = setInterval(() => ref.current(), ms)
    return () => clearInterval(t)
  }, [ms])
}

function StatusBadge({ session }: { session: Session | null }) {
  const live = fresh(session)
  if (live && session?.status === 'online') return <Badge cls="bg-lime text-ink">Tersambung{session.phone ? ` · ${phoneLabel(session.phone)}` : ''}</Badge>
  if (live && session?.status === 'qr') return <Badge cls="bg-brand-20 text-brand">Menunggu scan QR</Badge>
  if (live && session?.status === 'logged_out') return <Badge cls="bg-slate-100 text-ink">Belum tersambung</Badge>
  if (live) return <Badge cls="bg-slate-100 text-ink">Menyambungkan…</Badge>
  return <Badge cls="bg-night text-lime">Offline</Badge>
}

function ConnectPanel({ session, owner, onError }: { session: Session | null; owner: boolean; onError: (e: string) => void }) {
  const live = fresh(session)
  const [asked, setAsked] = useState(false)
  const waiting = asked && session?.status === 'logged_out'
  const connect = async () => {
    const { error } = await supabase.from('wa_session').update({ command: 'connect' }).eq('id', true)
    if (error) return onError(errMsg(error))
    setAsked(true)
    setTimeout(() => setAsked(false), 60_000)
  }
  if (live && session?.status === 'qr' && session.qr) {
    return (
      <div className="card mb-4 flex flex-col items-center gap-6 p-6 md:flex-row md:items-start">
        {owner ? <img src={session.qr} alt="Kode QR WhatsApp" className="h-60 w-60 rounded-xl border border-slate-100" />
          : <div className="flex h-40 w-40 items-center justify-center rounded-xl bg-slate-50 text-center text-xs text-slate-500">QR hanya tampil untuk Owner</div>}
        <div className="text-sm">
          <div className="mb-2 text-base font-semibold">Sambungkan WhatsApp</div>
          <ol className="list-decimal space-y-1 pl-5 text-slate-600">
            <li>Buka WhatsApp di HP yang nomornya dipakai bisnis.</li>
            <li>Ketuk menu <b>⋮</b> / <b>Setelan</b> → <b>Perangkat tertaut</b> → <b>Tautkan perangkat</b>.</li>
            <li>Arahkan kamera ke kode QR ini. Kode berganti otomatis tiap beberapa detik.</li>
          </ol>
          <p className="mt-3 text-xs text-slate-500">HP tetap bisa dipakai seperti biasa. ERP menjadi salah satu perangkat tertaut, sama seperti WhatsApp Web.</p>
        </div>
      </div>
    )
  }
  if (live && session?.status === 'logged_out') {
    return (
      <div className="card mb-4 flex flex-col gap-4 p-6 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="mb-1 text-base font-semibold">WhatsApp belum tersambung</div>
          <p className="text-slate-600">
            {owner ? 'Tekan Hubungkan, lalu scan kode QR yang muncul dengan HP, seperti WhatsApp Web. Cukup sekali; setelah itu ERP tetap tersambung.'
              : 'Minta Owner membuka halaman ini dan menghubungkan WhatsApp.'}
          </p>
        </div>
        {owner && (
          <button className="btn btn-primary shrink-0" disabled={waiting} onClick={connect}>
            <QrCode size={16} />{waiting ? 'Menyiapkan kode QR…' : 'Hubungkan WhatsApp'}
          </button>
        )}
      </div>
    )
  }
  if (live) return null
  return (
    <div className="card mb-4 p-6 text-sm">
      <div className="mb-1 text-base font-semibold">Layanan WhatsApp sedang tidak aktif</div>
      <p className="text-slate-600">
        Biasanya hanya sebentar, misalnya saat ERP sedang diperbarui. Balasan yang diketik di sini tetap disimpan dan terkirim saat layanan aktif lagi.
      </p>
      {session?.heartbeat_at && <p className="mt-3 text-xs text-slate-400">Terakhir aktif {tanggalJam(session.heartbeat_at)}</p>}
    </div>
  )
}

export default function WhatsApp() {
  const { user } = useAuth()
  const owner = isOwner(user)
  const [session, setSession] = useState<Session | null>(null)
  const [chats, setChats] = useState<Chat[]>([])
  const [loaded, setLoaded] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newChat, setNewChat] = useState(false)
  const [saveContact, setSaveContact] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    const [s, c] = await Promise.all([
      supabase.from('wa_session').select('status, qr, phone, heartbeat_at').maybeSingle(),
      supabase.from('wa_chats').select('id, jid, phone, name, contact_id, last_message, last_message_at, unread, contacts(name, organization_name)')
        .order('last_message_at', { ascending: false, nullsFirst: false }).limit(300),
    ])
    setSession((s.data as Session) ?? null)
    if (c.error) setError(errMsg(c.error)); else setChats((c.data as unknown as Chat[]) ?? [])
    setLoaded(true)
  }, [])
  useInterval(loadList, 5000)

  const loadMsgs = useCallback(async () => {
    if (!activeId) return
    const { data } = await supabase.from('wa_messages').select('id, direction, body, status, error, at, app_users(full_name)')
      .eq('chat_id', activeId).order('at').limit(500)
    setMsgs((data as unknown as Msg[]) ?? [])
  }, [activeId])
  useInterval(loadMsgs, 3000)

  const active = chats.find((c) => c.id === activeId) ?? null
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [msgs.length, activeId])

  const open = async (c: Chat) => {
    setActiveId(c.id); setMsgs([]); setText(''); setError(null)
    if (c.unread) {
      await supabase.rpc('wa_mark_read', { p_chat: c.id })
      setChats((l) => l.map((x) => (x.id === c.id ? { ...x, unread: 0 } : x)))
    }
  }

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!active || !text.trim()) return
    setBusy(true)
    const { error } = await supabase.rpc('wa_send', { p_body: text, p_chat: active.id })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setText(''); loadMsgs(); loadList()
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }

  const disconnect = async () => {
    if (!confirm('Putuskan WhatsApp dari ERP? Untuk menyambung lagi perlu scan QR baru.')) return
    const { error } = await supabase.from('wa_session').update({ command: 'logout' }).eq('id', true)
    if (error) setError(errMsg(error))
  }

  const shown = useMemo(() => chats.filter((c) => matches(q, chatTitle(c), c.phone, c.name, c.last_message)), [chats, q])
  const unreadTotal = chats.reduce((s, c) => s + c.unread, 0)

  if (!canSell(user)) return <div className="card p-10 text-center text-sm text-slate-500">WhatsApp hanya bisa dibuka oleh Owner dan Sales.</div>

  return (
    <div>
      <PageHeader
        title="WhatsApp"
        subtitle={`Chat customer langsung dari ERP${unreadTotal ? ` · ${unreadTotal} pesan belum dibaca` : ''}`}
        actions={<>
          <span className="self-center"><StatusBadge session={session} /></span>
          <button className="btn btn-primary" onClick={() => setNewChat(true)}><MessageCirclePlus size={16} />Chat baru</button>
          {owner && fresh(session) && session?.status === 'online' && <button className="btn btn-ghost" onClick={disconnect}><Unplug size={16} />Putuskan</button>}
        </>}
      />
      <ErrorBox error={error} />
      <ConnectPanel session={session} owner={owner} onError={setError} />

      <div className="card grid h-[calc(100dvh-13rem)] min-h-[420px] overflow-hidden lg:h-[calc(100vh-12rem)] lg:grid-cols-[340px_1fr]">
        {/* chat list */}
        <div className={`flex min-h-0 flex-col border-slate-100 lg:border-r ${active ? 'hidden lg:flex' : 'flex'}`}>
          <div className="border-b border-slate-100 p-3">
            <input className="input" type="search" placeholder="Cari nama, nomor, pesan…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loaded && shown.length === 0 && <Empty>{chats.length ? 'Tidak ada chat yang cocok.' : 'Belum ada chat. Chat masuk akan muncul di sini.'}</Empty>}
            {shown.map((c) => (
              <button key={c.id} onClick={() => open(c)}
                className={`flex w-full items-start gap-3 border-b border-slate-50 px-4 py-3 text-left hover:bg-slate-50 ${c.id === activeId ? 'bg-brand-20/50' : ''}`}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">{chatTitle(c).replace(/^\+/, '').slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{chatTitle(c)}</span>
                    <span className="shrink-0 text-[11px] text-slate-400">{listTime(c.last_message_at)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-slate-500">{c.last_message ?? ''}</span>
                    {c.unread > 0 && <span className="shrink-0 rounded-full bg-lime px-1.5 text-[11px] font-semibold text-ink">{c.unread}</span>}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* conversation */}
        <div className={`min-h-0 flex-col ${active ? 'flex' : 'hidden lg:flex'}`}>
          {!active ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-slate-400">Pilih chat di sebelah kiri.</div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
                <button className="rounded-full p-1.5 hover:bg-slate-100 lg:hidden" onClick={() => setActiveId(null)} aria-label="Kembali"><ArrowLeft size={18} /></button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{chatTitle(active)}</div>
                  <div className="truncate text-xs text-slate-500">
                    {phoneLabel(active.phone)}{active.contacts && active.name ? ` · ${active.name}` : ''}
                  </div>
                </div>
                {active.contact_id
                  ? <Link to="/kontak" className="text-xs font-semibold text-brand hover:underline">Kontak tersimpan</Link>
                  : <button className="btn btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setSaveContact(true)}><UserPlus size={14} />Simpan kontak</button>}
              </div>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50 px-3 py-4 sm:px-6">
                {msgs.map((m, i) => {
                  const day = tanggal(m.at)
                  const newDay = i === 0 || tanggal(msgs[i - 1].at) !== day
                  return (
                    <div key={m.id}>
                      {newDay && <div className="my-3 text-center"><span className="rounded-full bg-white px-3 py-1 text-[11px] text-slate-500 shadow-sm">{day}</span></div>}
                      <div className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm sm:max-w-[70%] ${m.direction === 'out' ? 'rounded-br-md bg-brand-20' : 'rounded-bl-md bg-white'}`}>
                          <div className="whitespace-pre-wrap break-words">{m.body}</div>
                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500">
                            {m.direction === 'out' && m.app_users && <span>{m.app_users.full_name} ·</span>}
                            <span>{hhmm(m.at)}</span>
                            {m.status === 'queued' && <Clock size={11} aria-label="Menunggu dikirim" />}
                            {m.status === 'sent' && <Check size={11} aria-label="Terkirim" />}
                          </div>
                          {m.status === 'failed' && <div className="mt-1 text-[11px] font-semibold text-red-600">Gagal: {m.error}</div>}
                        </div>
                      </div>
                    </div>
                  )
                })}
                <div ref={bottom} />
              </div>
              <form onSubmit={send} className="flex items-end gap-2 border-t border-slate-100 p-3">
                <textarea className="input max-h-40 min-h-[2.5rem] flex-1 resize-none" rows={1} placeholder="Tulis balasan… (Enter kirim, Shift+Enter baris baru)"
                  value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
                <button className="btn btn-primary !px-3" disabled={busy || !text.trim()} aria-label="Kirim"><Send size={16} /></button>
              </form>
              {!(fresh(session) && session?.status === 'online') && (
                <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">WhatsApp belum tersambung: balasan disimpan dan terkirim setelah WhatsApp tersambung.</div>
              )}
            </>
          )}
        </div>
      </div>

      <NewChat open={newChat} onClose={() => setNewChat(false)} onSent={async (id) => { setNewChat(false); await loadList(); setActiveId(id) }} />
      <Modal title="Simpan sebagai kontak" open={saveContact && !!active} onClose={() => setSaveContact(false)}>
        {active && (
          <ContactForm initial={{ name: active.name ?? '', phone: active.phone ? '+' + active.phone : '' }}
            onCancel={() => setSaveContact(false)} onSaved={() => { setSaveContact(false); loadList() }} />
        )}
      </Modal>
    </div>
  )
}

function NewChat({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: (chatId: string) => void }) {
  const [phone, setPhone] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { data, error } = await supabase.rpc('wa_send', { p_body: body, p_phone: phone })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setPhone(''); setBody(''); setError(null)
    onSent(data as string)
  }
  return (
    <Modal title="Chat baru" open={open} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Nomor WhatsApp *"><input className="input" required placeholder="mis. 0812 3456 7890" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Pesan *"><textarea className="input" required rows={4} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" disabled={busy}><Send size={16} />Kirim</button>
        </div>
      </form>
    </Modal>
  )
}
