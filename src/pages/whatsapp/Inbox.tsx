import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, Bot, Check, CheckCheck, Clock, FileText, Info, MessageCirclePlus, Search, Send, Zap } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Empty, ErrorBox, Field, Modal, matches } from '../../components/ui'
import { errMsg, tanggal } from '../../lib/format'
import { accColor, chatTitle, fillTemplate, initial, online, phoneLabel, useInterval, type WaAccount, type WaChat, type WaMsg, type WaTemplate } from '../../lib/wa'
import { InfoPanel } from './InfoPanel'

const hhmm = (d: string) => new Date(d).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
const listTime = (d: string | null) => {
  if (!d) return ''
  return new Date(d).toDateString() === new Date().toDateString() ? hhmm(d) : tanggal(d)
}

export function Inbox({ accounts, startChat, onStarted }: { accounts: WaAccount[]; startChat: string | null; onStarted: () => void }) {
  const [chats, setChats] = useState<WaChat[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<string>('all')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<WaMsg[]>([])
  const [templates, setTemplates] = useState<WaTemplate[]>([])
  const [q, setQ] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newChat, setNewChat] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [showTpl, setShowTpl] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    const { data, error } = await supabase.from('wa_chats')
      .select('id, account_id, jid, phone, name, contact_id, last_message, last_message_at, unread, contacts(name, organization_name)')
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(400)
    if (error) setError(errMsg(error)); else setChats((data as unknown as WaChat[]) ?? [])
    setLoaded(true)
  }, [])
  useInterval(loadList, 5000)
  useEffect(() => { supabase.from('wa_templates').select('*').in('kind', ['quick', 'followup']).order('kind').order('sort').then(({ data }) => setTemplates((data as WaTemplate[]) ?? [])) }, [])

  const loadMsgs = useCallback(async () => {
    if (!activeId) return
    const { data } = await supabase.from('wa_messages').select('id, direction, body, status, error, at, auto, media_name, app_users(full_name)')
      .eq('chat_id', activeId).order('at').limit(500)
    setMsgs((data as unknown as WaMsg[]) ?? [])
  }, [activeId])
  useInterval(loadMsgs, 3000)

  // a number that is logged out shows none of its chats
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const visible = useMemo(() => chats.filter((c) => {
    const a = accById.get(c.account_id)
    return a && a.status !== 'logged_out' && a.command !== 'remove'
  }), [chats, accById])
  const shown = useMemo(() => visible.filter((c) => (filter === 'all' || c.account_id === filter)
    && matches(q, chatTitle(c), c.phone, c.name, c.last_message)), [visible, filter, q])
  const active = visible.find((c) => c.id === activeId) ?? null
  const activeAcc = active ? accById.get(active.account_id) : null

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [msgs.length, activeId])
  useEffect(() => { if (startChat) { setActiveId(startChat); onStarted(); loadList() } }, [startChat, onStarted, loadList])

  const open = async (c: WaChat) => {
    setActiveId(c.id); setMsgs([]); setText(''); setError(null); setShowTpl(false)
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
  const applyTemplate = (t: WaTemplate) => {
    setText(fillTemplate(t.body, { nama: active?.contacts?.name || active?.name }))
    setShowTpl(false)
  }

  const unreadOf = (id: string) => visible.filter((c) => c.account_id === id).reduce((s, c) => s + c.unread, 0)

  return (
    <>
      <ErrorBox error={error} />
      <div className="card grid h-[calc(100dvh-15rem)] min-h-[460px] overflow-hidden lg:h-[calc(100vh-15rem)] lg:grid-cols-[330px_1fr] xl:grid-cols-[330px_1fr_290px]">
        {/* chat list */}
        <div className={`flex min-h-0 flex-col border-slate-100 lg:border-r ${active ? 'hidden lg:flex' : 'flex'}`}>
          <div className="space-y-2 border-b border-slate-100 p-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input className="input !pl-9" type="search" placeholder="Cari chat…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <button className="btn btn-primary !px-3" title="Chat baru" onClick={() => setNewChat(true)}><MessageCirclePlus size={17} /></button>
            </div>
            {accounts.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <button className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${filter === 'all' ? 'bg-ink text-white' : 'bg-slate-100 text-slate-600'}`} onClick={() => setFilter('all')}>Semua</button>
                {accounts.map((a) => (
                  <button key={a.id} onClick={() => setFilter(a.id)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${filter === a.id ? 'bg-ink text-white' : 'bg-slate-100 text-slate-600'}`}>
                    <span className={`h-2 w-2 rounded-full ${accColor(a).dot}`} />{a.label}
                    {unreadOf(a.id) > 0 && <span className="rounded-full bg-lime px-1.5 text-[10px] font-semibold text-ink">{unreadOf(a.id)}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loaded && shown.length === 0 && <Empty>{visible.length ? 'Tidak ada chat yang cocok.' : 'Belum ada chat. Chat masuk akan muncul di sini.'}</Empty>}
            {shown.map((c) => {
              const a = accById.get(c.account_id)
              return (
                <button key={c.id} onClick={() => open(c)}
                  className={`flex w-full items-start gap-3 border-b border-slate-50 px-4 py-3 text-left transition hover:bg-slate-50 ${c.id === activeId ? 'bg-brand-20/60' : ''}`}>
                  <span className="relative">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand to-sky-400 text-sm font-semibold text-white">{initial(chatTitle(c))}</span>
                    {accounts.length > 1 && <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white ${accColor(a).dot}`} title={a?.label} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-sm ${c.unread ? 'font-semibold' : 'font-medium'}`}>{chatTitle(c)}</span>
                      <span className={`shrink-0 text-[11px] ${c.unread ? 'font-semibold text-brand' : 'text-slate-400'}`}>{listTime(c.last_message_at)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-slate-500">{c.last_message ?? ''}</span>
                      {c.unread > 0 && <span className="shrink-0 rounded-full bg-lime px-1.5 text-[11px] font-semibold text-ink">{c.unread}</span>}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* conversation */}
        <div className={`min-h-0 flex-col ${active ? 'flex' : 'hidden lg:flex'}`}>
          {!active ? (
            <div className="wa-wallpaper flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-white shadow-sm"><MessageCirclePlus size={28} className="text-brand" /></div>
              <div className="text-sm font-semibold">Pilih chat untuk mulai membalas</div>
              <div className="max-w-xs text-xs text-slate-500">Semua nomor WhatsApp bisnis Anda ada di satu tempat. Balasan otomatis dan follow-up lead berjalan dari sini.</div>
            </div>
          ) : (
            <>
              <div className="sidebar-gradient flex items-center gap-3 px-4 py-3 text-white">
                <button className="rounded-full p-1.5 hover:bg-white/15 lg:hidden" onClick={() => setActiveId(null)} aria-label="Kembali"><ArrowLeft size={18} /></button>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">{initial(chatTitle(active))}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{chatTitle(active)}</div>
                  <div className="truncate text-xs text-white/70">{phoneLabel(active.phone)}{activeAcc ? ` · via ${activeAcc.label}` : ''}</div>
                </div>
                <button className="rounded-full p-2 hover:bg-white/15 xl:hidden" onClick={() => setShowInfo(true)} aria-label="Info kontak"><Info size={18} /></button>
              </div>
              <div className="wa-wallpaper min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-4 sm:px-6">
                {msgs.map((m, i) => {
                  const day = tanggal(m.at)
                  const newDay = i === 0 || tanggal(msgs[i - 1].at) !== day
                  const out = m.direction === 'out'
                  return (
                    <div key={m.id}>
                      {newDay && <div className="my-3 text-center"><span className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium text-slate-500 shadow-sm">{day}</span></div>}
                      <div className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm sm:max-w-[68%] ${out ? 'wa-bubble-out rounded-br-md' : 'rounded-bl-md bg-white'}`}>
                          {m.auto && <div className={`mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${out ? 'text-white/75' : 'text-brand'}`}><Bot size={11} />Balasan otomatis</div>}
                          {m.media_name && (
                            <div className={`mb-1.5 flex items-center gap-2 rounded-xl px-2.5 py-2 ${out ? 'bg-white/15' : 'bg-slate-50'}`}>
                              <FileText size={20} className="shrink-0" /><span className="truncate text-xs font-medium">{m.media_name}</span>
                            </div>
                          )}
                          {!(m.media_name && m.body.startsWith('[Dokumen]')) && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
                          <div className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${out ? 'text-white/75' : 'text-slate-400'}`}>
                            {out && m.app_users && <span>{m.app_users.full_name} ·</span>}
                            <span>{hhmm(m.at)}</span>
                            {m.status === 'queued' && <Clock size={11} aria-label="Menunggu dikirim" />}
                            {m.status === 'sent' && (m.auto ? <Check size={11} aria-label="Terkirim" /> : <CheckCheck size={12} aria-label="Terkirim" />)}
                          </div>
                          {m.status === 'failed' && <div className={`mt-1 text-[11px] font-semibold ${out ? 'text-amber-200' : 'text-red-600'}`}>Gagal: {m.error}</div>}
                        </div>
                      </div>
                    </div>
                  )
                })}
                <div ref={bottom} />
              </div>
              {!online(activeAcc) && (
                <div className="border-t border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                  {activeAcc?.label ?? 'Nomor ini'} belum tersambung: balasan disimpan dan terkirim setelah tersambung.
                </div>
              )}
              <form onSubmit={send} className="relative flex items-end gap-2 border-t border-slate-100 bg-white p-3">
                {showTpl && (
                  <div className="absolute bottom-full left-3 right-3 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-slate-100 bg-white p-2 shadow-xl sm:right-auto sm:w-96">
                    {templates.length === 0 && <div className="p-3 text-xs text-slate-500">Belum ada template.</div>}
                    {templates.map((t) => (
                      <button type="button" key={t.id} onClick={() => applyTemplate(t)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-slate-50">
                        <div className="text-xs font-semibold">{t.title}<span className="ml-2 font-normal text-slate-400">{t.kind === 'quick' ? 'Cepat' : 'Follow-up'}</span></div>
                        <div className="line-clamp-2 text-xs text-slate-500">{t.body}</div>
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" className={`btn !px-3 ${showTpl ? 'btn-primary' : 'btn-ghost'}`} title="Template" onClick={() => setShowTpl((v) => !v)}><Zap size={16} /></button>
                <textarea className="input max-h-40 min-h-[2.5rem] flex-1 resize-none" rows={1} placeholder="Tulis pesan… (Enter kirim, Shift+Enter baris baru)"
                  value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
                <button className="btn btn-primary !px-3" disabled={busy || !text.trim()} aria-label="Kirim"><Send size={16} /></button>
              </form>
            </>
          )}
        </div>

        {/* contact, leads, documents */}
        <div className="hidden min-h-0 overflow-y-auto border-l border-slate-100 xl:block">
          {active ? <InfoPanel chat={active} onChanged={loadList} />
            : <div className="p-6 text-center text-xs text-slate-400">Info kontak, lead dan dokumen tampil di sini.</div>}
        </div>
      </div>

      <Modal title="Info kontak" open={showInfo && !!active} onClose={() => setShowInfo(false)}>
        {active && <InfoPanel chat={active} onChanged={loadList} />}
      </Modal>
      <NewChat open={newChat} accounts={accounts} onClose={() => setNewChat(false)}
        onSent={async (id) => { setNewChat(false); await loadList(); setActiveId(id) }} />
    </>
  )
}

function NewChat({ open, accounts, onClose, onSent }: { open: boolean; accounts: WaAccount[]; onClose: () => void; onSent: (chatId: string) => void }) {
  const [account, setAccount] = useState('')
  const [phone, setPhone] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const usable = accounts.filter((a) => a.status !== 'logged_out' && a.command !== 'remove')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { data, error } = await supabase.rpc('wa_send', { p_body: body, p_phone: phone, p_account: account || usable[0]?.id || null })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setPhone(''); setBody(''); setError(null)
    onSent(data as string)
  }
  return (
    <Modal title="Chat baru" open={open} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        {usable.length > 1 && (
          <Field label="Kirim dari">
            <select className="input" value={account || usable[0]?.id} onChange={(e) => setAccount(e.target.value)}>
              {usable.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </Field>
        )}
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
