import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlarmClock, CalendarClock, CheckCircle2, MessageCircle, Send } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg, isOpenLead, leadStageCls, rupiah, stageLabel, tanggal } from '../../lib/format'
import { fillTemplate, phoneLabel, type WaAccount, type WaTemplate } from '../../lib/wa'

interface LeadRow {
  id: string; stage: string; product_interest: string | null; event_date: string | null; estimated_value: number | null
  next_follow_up: string | null; last_activity_at: string
  contacts: { name: string; organization_name: string | null; phone: string | null } | null
}

const today = () => new Date().toLocaleDateString('sv-SE') // yyyy-mm-dd, local
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE') }
const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 864e5)

// Leads whose follow-up date has come, or that went quiet for longer than the idle setting.
export function FollowUp({ accounts, onOpenChat, onCount }: { accounts: WaAccount[]; onOpenChat: (chatId: string) => void; onCount?: (n: number) => void }) {
  const [rows, setRows] = useState<LeadRow[]>([])
  const [templates, setTemplates] = useState<WaTemplate[]>([])
  const [idleDays, setIdleDays] = useState(3)
  const [view, setView] = useState<'due' | 'all'>('due')
  const [target, setTarget] = useState<LeadRow | null>(null)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    const [l, t, s] = await Promise.all([
      supabase.from('leads').select('id, stage, product_interest, event_date, estimated_value, next_follow_up, last_activity_at, contacts(name, organization_name, phone)')
        .order('next_follow_up', { ascending: true, nullsFirst: false }).limit(500),
      supabase.from('wa_templates').select('*').eq('kind', 'followup').order('sort'),
      supabase.from('app_settings').select('value').eq('key', 'lead_idle_days').maybeSingle(),
    ])
    setRows(((l.data as unknown as LeadRow[]) ?? []).filter((r) => isOpenLead(r.stage) && r.contacts?.phone))
    setTemplates((t.data as WaTemplate[]) ?? [])
    if (s.data) setIdleDays(Number(s.data.value))
    setLoaded(true)
  }, [])
  useEffect(() => { load() }, [load])

  const isDue = useCallback((r: LeadRow) => (r.next_follow_up ? r.next_follow_up <= today() : daysSince(r.last_activity_at) >= idleDays), [idleDays])
  const due = useMemo(() => rows.filter(isDue), [rows, isDue])
  useEffect(() => { onCount?.(due.length) }, [due.length, onCount])
  const shown = view === 'due' ? due : rows

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5">
          <button className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${view === 'due' ? 'bg-ink text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setView('due')}>Perlu follow-up · {due.length}</button>
          <button className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${view === 'all' ? 'bg-ink text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setView('all')}>Semua lead aktif · {rows.length}</button>
        </div>
        <p className="text-xs text-slate-500">Muncul bila tanggal follow-up tiba, atau lead sepi lebih dari {idleDays} hari. Hanya lead yang kontaknya punya nomor.</p>
      </div>

      {loaded && shown.length === 0 && (
        <div className="card p-10 text-center">
          <CheckCircle2 size={36} className="mx-auto text-emerald-500" />
          <div className="mt-2 text-sm font-semibold">{view === 'due' ? 'Semua lead sudah di-follow-up' : 'Belum ada lead aktif dengan nomor WhatsApp'}</div>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {shown.map((r) => {
          const late = r.next_follow_up && r.next_follow_up < today()
          return (
            <div key={r.id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{r.contacts?.organization_name || r.contacts?.name}</div>
                  <div className="truncate text-xs text-slate-500">{r.contacts?.organization_name ? `${r.contacts.name} · ` : ''}{phoneLabel(r.contacts?.phone?.replace(/\D/g, '').replace(/^0/, '62'))}</div>
                </div>
                <Badge cls={leadStageCls(r.stage)}>{stageLabel(r.stage)}</Badge>
              </div>
              <div className="text-sm">{r.product_interest || <span className="text-slate-400">Produk belum diisi</span>}
                {r.estimated_value ? <span className="ml-2 text-xs font-semibold text-slate-500">{rupiah(r.estimated_value)}</span> : null}</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                {r.next_follow_up
                  ? <span className={`flex items-center gap-1 ${late ? 'font-semibold text-rose-600' : ''}`}><CalendarClock size={12} />Follow-up {tanggal(r.next_follow_up)}{late ? ' (terlambat)' : ''}</span>
                  : <span className="flex items-center gap-1"><AlarmClock size={12} />Sepi {daysSince(r.last_activity_at)} hari</span>}
                {r.event_date && <span>Acara {tanggal(r.event_date)}</span>}
              </div>
              <button className="btn btn-primary mt-auto justify-center" onClick={() => setTarget(r)}><MessageCircle size={16} />Follow-up via WhatsApp</button>
            </div>
          )
        })}
      </div>
      {!loaded && <Empty>Memuat…</Empty>}

      <SendFollowUp lead={target} accounts={accounts} templates={templates} onClose={() => setTarget(null)}
        onSent={(chat) => { setTarget(null); load(); onOpenChat(chat) }} />
    </div>
  )
}

function SendFollowUp({ lead, accounts, templates, onClose, onSent }: {
  lead: LeadRow | null; accounts: WaAccount[]; templates: WaTemplate[]; onClose: () => void; onSent: (chatId: string) => void
}) {
  const usable = accounts.filter((a) => a.command !== 'remove')
  const [account, setAccount] = useState('')
  const [tpl, setTpl] = useState('')
  const [body, setBody] = useState('')
  const [next, setNext] = useState(plusDays(3))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const vars = useMemo(() => ({ nama: lead?.contacts?.name, produk: lead?.product_interest || 'pesanan', tanggal_acara: lead?.event_date ? tanggal(lead.event_date) : null }), [lead])

  useEffect(() => {
    if (!lead) return
    const t = templates.find((x) => x.stage === lead.stage) ?? templates.find((x) => !x.stage) ?? templates[0]
    setTpl(t?.id ?? ''); setBody(t ? fillTemplate(t.body, vars) : ''); setNext(plusDays(3)); setError(null)
    setAccount(usable.find((a) => a.status === 'online')?.id ?? usable[0]?.id ?? '')
  }, [lead]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!lead) return
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('wa_send', { p_body: body, p_phone: lead.contacts?.phone, p_account: account || null, p_lead: lead.id })
    if (!error && next) await supabase.from('leads').update({ next_follow_up: next }).eq('id', lead.id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSent(data as string)
  }

  return (
    <Modal title={`Follow-up ${lead?.contacts?.organization_name || lead?.contacts?.name || ''}`} open={!!lead} onClose={onClose}>
      {usable.length === 0 ? <p className="text-sm text-slate-500">Belum ada nomor WhatsApp. Owner bisa menambahkannya di tab Nomor.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            {usable.length > 1 && (
              <Field label="Kirim dari">
                <select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
                  {usable.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Template">
              <select className="input" value={tpl} onChange={(e) => { setTpl(e.target.value); const t = templates.find((x) => x.id === e.target.value); if (t) setBody(fillTemplate(t.body, vars)) }}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.title}{t.stage ? ` · ${stageLabel(t.stage)}` : ''}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Pesan *"><textarea className="input" required rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <Field label="Jadwal follow-up berikutnya"><input type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <p className="text-xs text-slate-500">Pesan dicatat di riwayat aktivitas lead.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
            <button className="btn btn-primary" disabled={busy}><Send size={16} />Kirim</button>
          </div>
        </form>
      )}
    </Modal>
  )
}
