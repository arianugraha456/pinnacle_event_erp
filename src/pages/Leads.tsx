import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlarmClock, CalendarClock, History } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader, Stat } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { ContactForm } from './Contacts'
import { errMsg, leadStageCls, PRIORITIES, QUOTATION_STATUS, rupiah, STAGES, stageLabel, tanggal } from '../lib/format'
import { durasi, leadHealth, SLA_LABEL } from '../lib/leadSla'
import { useInfinite, useMasters, useUsers, type Account } from '../lib/crm'
import { LeadHistory } from '../components/LeadHistory'
import { ContactPersons } from '../components/ContactPersons'
import SearchSelect from '../components/SearchSelect'
import type { Contact, Lead, LeadStage, Quotation } from '../lib/types'

const SELECT = '*, contacts(name, organization_name, phone), app_users(full_name)'
const ORIGIN = { inbound: 'Inbound', outbound: 'Outbound' }
const OPP_TYPE = { new: 'New Customer', existing: 'Existing Customer' }
const PIPELINE = ['follow_up', 'negotiation', 'order_confirmation']
const AUTO = ['order_confirmation', 'won']

/** Stages a user may choose by hand from the current one (the database enforces the same rules). */
function allowedStages(from: string | undefined) {
  if (!from) return ['new', 'follow_up', 'negotiation']
  if (from === 'new') return ['new', 'follow_up']
  if (from === 'won') return ['won']
  if (from === 'order_confirmation') return ['order_confirmation', 'lost']
  if (from === 'lost') return ['lost', 'follow_up', 'negotiation']
  return ['follow_up', 'negotiation', 'lost']
}
const custName = (l: Lead) => l.contacts?.organization_name || l.contacts?.name || 'Prospect'

function LeadForm({ lead, contacts, accounts, onSaved, onClose, reloadContacts }: {
  lead: Partial<Lead>; contacts: Contact[]; accounts: Account[]
  onSaved: () => void; onClose: () => void; reloadContacts: () => Promise<Contact[]>
}) {
  const { user } = useAuth()
  const nav = useNavigate()
  const masters = useMasters()
  const { sales, name: userName } = useUsers()
  const [f, setF] = useState({
    contact_id: lead.contact_id ?? '', account_id: lead.account_id ?? '', sales_id: lead.sales_id ?? '',
    origin: lead.origin ?? 'inbound', channel_id: lead.channel_id ?? '', method_id: lead.method_id ?? '',
    priority: lead.priority ?? 'medium', stage: lead.stage ?? 'new',
    event_date: lead.event_date ?? '', product_interest: lead.product_interest ?? '',
    estimated_value: lead.estimated_value?.toString() ?? '', lost_reason: lead.lost_reason ?? '', notes: lead.notes ?? '',
    qty_estimate: lead.qty_estimate?.toString() ?? '', spec_notes: lead.spec_notes ?? '',
  })
  const [newContact, setNewContact] = useState(false)
  const [quotes, setQuotes] = useState<Quotation[]>([])
  const [orders, setOrders] = useState<{ id: string; so_number: string; status: string; total: number }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))
  const editable = can(user, 'leads', 2)
  const prospect = f.stage === 'new'
  const locked = !!lead.stage && AUTO.includes(lead.stage)

  useEffect(() => {
    if (!lead.id) return
    supabase.from('quotations').select('*').eq('lead_id', lead.id).order('created_at').then(({ data }) => setQuotes((data as Quotation[]) ?? []))
    supabase.from('sales_orders').select('id, so_number, status, total').eq('lead_id', lead.id).neq('status', 'cancelled').then(({ data }) => setOrders(data ?? []))
  }, [lead.id])

  // an existing customer brings its Account and Sales PIC
  const pickContact = (id: string) => {
    const acc = contacts.find((c) => c.id === id)?.account_id ?? ''
    setF((p) => ({ ...p, contact_id: id, account_id: acc, sales_id: p.sales_id || accounts.find((a) => a.id === acc)?.sales_id || '' }))
  }

  const save = async (stage = f.stage): Promise<string | null> => {
    if (!f.contact_id) { setError('Pilih kontak atau tambahkan kontak baru.'); return null }
    if (stage === 'lost' && !f.lost_reason.trim()) { setError('Isi alasan Lost.'); return null }
    setBusy(true); setError(null)
    const payload = {
      contact_id: f.contact_id, account_id: f.account_id || null, sales_id: f.sales_id || null, origin: f.origin,
      channel_id: f.channel_id || null, method_id: f.method_id || null, priority: f.priority,
      event_date: f.event_date || null, product_interest: f.product_interest || null,
      lost_reason: stage === 'lost' ? f.lost_reason : null, notes: f.notes || null,
      qty_estimate: f.qty_estimate ? Number(f.qty_estimate) : null, spec_notes: f.spec_notes || null,
      // stage and value of an order come from the Sales Order
      ...(locked && stage === lead.stage ? {} : { stage, estimated_value: f.estimated_value && stage !== 'new' ? Number(f.estimated_value) : null }),
    }
    const { data, error } = lead.id
      ? await supabase.from('leads').update(payload).eq('id', lead.id).select().single()
      : await supabase.from('leads').insert(payload).select().single()
    setBusy(false)
    if (error) { setError(errMsg(error)); return null }
    return (data as Lead).id
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await save()) onSaved()
  }

  const makeQuotation = async () => {
    const id = await save()
    if (!id) return
    setBusy(true)
    const { data, error } = await supabase.from('quotations')
      .insert({ lead_id: id, contact_id: f.contact_id, quotation_number: '', status: 'draft' }).select().single()
    if (!error && f.stage === 'follow_up') await supabase.from('leads').update({ stage: 'negotiation' }).eq('id', id)
    setBusy(false)
    if (error) return setError(errMsg(error))
    nav(`/quotation/${data.id}`)
  }

  // Deal without a quotation: the offer was made on WhatsApp, the order goes straight to a Draft SO
  const makeOrder = async () => {
    const id = await save()
    if (!id) return
    setBusy(true)
    const { data, error } = await supabase.rpc('create_draft_order', { p_contact: f.contact_id, p_lead: id })
    setBusy(false)
    if (error) return setError(errMsg(error))
    nav(`/sales-order/${data}`)
  }

  const archive = async (on: boolean) => {
    const id = await save()
    if (!id) return
    const { error } = await supabase.from('leads').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', id)
    if (error) return setError(errMsg(error))
    onSaved()
  }

  if (newContact)
    return (
      <div>
        <p className="mb-4 text-sm text-slate-500">Kontak baru</p>
        <ContactForm
          onCancel={() => setNewContact(false)}
          onSaved={async (c) => { await reloadContacts(); setF((p) => ({ ...p, contact_id: c.id, account_id: '' })); setNewContact(false) }}
        />
      </div>
    )

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><ErrorBox error={error} /></div>
      {lead.id && (
        <div className="sm:col-span-2 flex flex-wrap gap-2 text-xs">
          <Badge cls={leadStageCls(lead.stage ?? 'new')}>{stageLabel(lead.stage ?? 'new')}</Badge>
          {lead.opp_type && <Badge cls="bg-slate-100 text-ink">{OPP_TYPE[lead.opp_type]}</Badge>}
          <Badge cls="bg-slate-100 text-ink">{ORIGIN[f.origin]}</Badge>
          {lead.archived_at && <Badge cls="bg-night text-white">Diarsipkan</Badge>}
        </div>
      )}
      <Field label="Customer / kontak *" className="sm:col-span-2">
        <div className="flex gap-2">
          <SearchSelect className="flex-1" value={f.contact_id} onChange={pickContact} disabled={!editable || locked} placeholder="Cari kontak…"
            options={contacts.map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
          {editable && !locked && <button type="button" className="btn btn-ghost whitespace-nowrap" onClick={() => setNewContact(true)}>+ Baru</button>}
        </div>
      </Field>
      <Field label="Account (opsional)">
        <SearchSelect value={f.account_id} onChange={(v) => set('account_id', v)} disabled={!editable || locked} emptyLabel="Belum ada / Account baru"
          options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
      </Field>
      <Field label="Sales PIC">
        <select className="input" value={f.sales_id} onChange={(e) => set('sales_id', e.target.value)}>
          <option value="">Otomatis</option>
          {sales.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          {f.sales_id && !sales.some((u) => u.id === f.sales_id) && <option value={f.sales_id}>{userName(f.sales_id)}</option>}
        </select>
      </Field>
      <Field label="Tahap">
        <select className="input" value={f.stage} onChange={(e) => set('stage', e.target.value)}>
          {allowedStages(lead.id ? lead.stage : undefined).map((k) => <option key={k} value={k}>{stageLabel(k)}</option>)}
        </select>
        <p className="mt-1 text-[11px] text-slate-500">Order Confirmation dan Won berpindah otomatis dari Sales Order.</p>
      </Field>
      <Field label="Source">
        <select className="input" value={f.origin} disabled={!!lead.id} onChange={(e) => set('origin', e.target.value)}>
          {Object.entries(ORIGIN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Channel (asal peluang)">
        <select className="input" value={f.channel_id} onChange={(e) => set('channel_id', e.target.value)}>
          <option value="">-</option>
          {masters.options('channel', f.channel_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </Field>
      <Field label="Contact Method">
        <select className="input" value={f.method_id} onChange={(e) => set('method_id', e.target.value)}>
          <option value="">-</option>
          {masters.options('method', f.method_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </Field>
      {f.stage === 'lost' && (
        <Field label="Alasan Lost *" className="sm:col-span-2"><input className="input" value={f.lost_reason} onChange={(e) => set('lost_reason', e.target.value)} /></Field>
      )}
      {!prospect && <>
        <Field label="Produk yang diminati"><input className="input" placeholder="mis. Lanyard 2cm full print 200pcs" value={f.product_interest} onChange={(e) => set('product_interest', e.target.value)} /></Field>
        <Field label={locked ? 'Nilai order (dari Sales Order)' : 'Estimasi nilai (Rp)'}><input className="input" type="number" min="0" disabled={locked} value={f.estimated_value} onChange={(e) => set('estimated_value', e.target.value)} /></Field>
        <Field label="Perkiraan jumlah (pcs)"><input className="input" type="number" min="0" value={f.qty_estimate} onChange={(e) => set('qty_estimate', e.target.value)} /></Field>
        <Field label="Spesifikasi yang diminta"><input className="input" placeholder="ukuran, bahan, warna, finishing" value={f.spec_notes} onChange={(e) => set('spec_notes', e.target.value)} /></Field>
        <Field label="Deadline / tanggal event"><input className="input" type="date" value={f.event_date} onChange={(e) => set('event_date', e.target.value)} /></Field>
      </>}
      <Field label="Prioritas">
        <select className="input" value={f.priority} onChange={(e) => set('priority', e.target.value)}>
          {PRIORITIES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </Field>
      <Field label="Catatan umum" className="sm:col-span-2"><textarea className="input" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>

      {f.contact_id && !prospect && (
        <div className="sm:col-span-2 rounded-lg border border-slate-200 p-4">
          <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Kontak Customer</div>
          <ContactPersons key={f.contact_id} contactId={f.contact_id} editable={editable} />
        </div>
      )}

      {lead.id && !prospect && (
        <div className="sm:col-span-2 rounded-lg bg-slate-50 p-4">
          <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Quotation</div>
          {quotes.length === 0 && <p className="text-sm text-slate-400">Belum ada quotation (boleh: penawaran cukup lewat WhatsApp).</p>}
          {quotes.map((q) => (
            <Link key={q.id} to={`/quotation/${q.id}`} className="flex items-center justify-between py-1 text-sm hover:text-brand">
              <span>{q.quotation_number} {q.revision > 0 && <span className="text-slate-400">rev.{q.revision}</span>}</span>
              <span className="flex items-center gap-3">{rupiah(q.total)}<Badge cls={QUOTATION_STATUS[q.status].cls}>{QUOTATION_STATUS[q.status].label}</Badge></span>
            </Link>
          ))}
          {orders.length > 0 && <div className="mb-2 mt-3 text-xs font-semibold uppercase text-slate-500">Sales Order</div>}
          {orders.map((o) => (
            <Link key={o.id} to={`/sales-order/${o.id}`} className="flex items-center justify-between py-1 text-sm hover:text-brand">
              <span>{o.so_number}</span><span className="flex items-center gap-3">{rupiah(o.total)}<Badge cls="bg-slate-100 text-ink">{o.status === 'draft' ? 'Draft' : 'Dikonfirmasi'}</Badge></span>
            </Link>
          ))}
        </div>
      )}

      {editable && (
        <div className="sm:col-span-2 flex flex-wrap justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {prospect
              ? lead.id && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => archive(!lead.archived_at)}>{lead.archived_at ? 'Aktifkan lagi' : 'Arsipkan Prospect'}</button>
              : f.stage !== 'lost' && <>
                {orders.length === 0 && <button type="button" className="btn btn-lime" disabled={busy} onClick={makeOrder} title="Deal tanpa quotation: langsung buat Draft Sales Order">+ Buat Order</button>}
                {!locked && <button type="button" className="btn btn-ghost" disabled={busy} onClick={makeQuotation}>+ Quotation (bila perlu)</button>}
              </>}
          </div>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
            <button className="btn btn-primary" disabled={busy}>Simpan</button>
          </div>
        </div>
      )}
    </form>
  )
}

export default function Leads() {
  const { user } = useAuth()
  const masters = useMasters()
  const { name: userName } = useUsers()
  const [params, setParams] = useSearchParams()
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [view, setView] = useState<'kanban' | 'list'>('kanban')
  const [editing, setEditing] = useState<Partial<Lead> | null>(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [fs, setFs] = useState({ origin: '', channel: '', type: '', sales: '', stage: '' })
  const [need, setNeed] = useState(() => params.get('f') ?? '')
  const [archived, setArchived] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lostFor, setLostFor] = useState<Lead | null>(null)
  const [lostReason, setLostReason] = useState('')
  const [idleDays, setIdleDays] = useState(3)
  const [tab, setTab] = useState<'detail' | 'riwayat'>('detail')

  const load = useCallback(() => {
    supabase.from('leads').select(SELECT).order('updated_at', { ascending: false }).then(({ data }) => setLeads((data as Lead[]) ?? []))
  }, [])
  const loadContacts = useCallback(async () => {
    const [{ data }, a] = await Promise.all([
      supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('organization_name'),
      supabase.from('crm_accounts').select('*').order('name'),
    ])
    setContacts((data as Contact[]) ?? [])
    setAccounts((a.data as Account[]) ?? [])
    return (data as Contact[]) ?? []
  }, [])
  useEffect(() => {
    load()
    loadContacts()
    supabase.from('app_settings').select('value').eq('key', 'lead_idle_days').maybeSingle().then(({ data }) => data && setIdleDays(Number(data.value)))
  }, [load, loadContacts])

  // links from My Tasks: /leads?id=…
  const openId = params.get('id')
  useEffect(() => {
    const l = openId && leads?.find((x) => x.id === openId)
    if (l) { setTab('riwayat'); setEditing(l); setParams({}, { replace: true }) }
  }, [openId, leads, setParams])

  const rows = leads ?? []
  const moveTo = async (lead: Lead, stage: LeadStage, reason?: string) => {
    setError(null)
    if (stage === lead.stage) return
    if (!allowedStages(lead.stage).includes(stage)) {
      return setError(AUTO.includes(stage) ? 'Order Confirmation dan Won berpindah otomatis saat Draft SO dibuat dan SO dikonfirmasi.'
        : `${stageLabel(lead.stage)} tidak bisa dipindah langsung ke ${stageLabel(stage)}.`)
    }
    if (stage === 'lost' && !reason) { setLostFor(lead); setLostReason(''); return }
    setLeads((p) => (p ?? []).map((l) => (l.id === lead.id ? { ...l, stage } : l)))
    const { error } = await supabase.from('leads').update({ stage, lost_reason: stage === 'lost' ? reason : null }).eq('id', lead.id)
    if (error) setError(errMsg(error))
    load()
  }
  const onDrop = (stage: LeadStage) => (e: DragEvent) => {
    e.preventDefault()
    const lead = rows.find((l) => l.id === e.dataTransfer.getData('text/plain'))
    if (lead) moveTo(lead, stage)
  }

  const health = new Map(rows.map((l) => [l.id, leadHealth(l, idleDays)]))
  const H = (l: Lead) => health.get(l.id)!
  const live = rows.filter((l) => !l.archived_at)
  const openOpps = live.filter((l) => PIPELINE.includes(l.stage))
  const needOk = (l: Lead) => !need || (need === 'action' ? H(l).needsAction : need === 'followup' ? H(l).followUpDue : H(l).status === need)
  const filtered = (archived ? rows.filter((l) => l.archived_at) : live).filter((l) => inPeriod(l.created_at, period) && needOk(l)
    && (!fs.origin || l.origin === fs.origin) && (!fs.channel || l.channel_id === fs.channel) && (!fs.type || l.opp_type === fs.type)
    && (!fs.sales || l.sales_id === fs.sales) && (!fs.stage || l.stage === fs.stage)
    && matches(q, l.contacts?.name, l.contacts?.organization_name, l.contacts?.phone, l.product_interest, masters.name(l.channel_id), l.app_users?.full_name, stageLabel(l.stage), l.notes))
  const list = useInfinite(filtered)
  const canEdit = can(user, 'leads', 2)
  const salesIds = [...new Set(rows.map((l) => l.sales_id).filter(Boolean))] as string[]
  const anyFilter = !!(period.preset || need || Object.values(fs).some(Boolean))
  const open = (l: Lead) => { setTab('detail'); setEditing(l) }
  const current = editing?.id ? rows.find((x) => x.id === editing.id) : undefined

  return (
    <div>
      <PageHeader
        title="Opportunities"
        subtitle="Peluang transaksi. Kolom Prospect belum dihitung sebagai Opportunity."
        actions={<>
          <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
            {(['kanban', 'list'] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 ${view === v ? 'bg-night text-white' : 'text-slate-500'}`}>
                {v === 'kanban' ? 'Kanban' : 'List'}
              </button>
            ))}
          </div>
          {canEdit && <button className="btn btn-primary" onClick={() => setEditing({})}>+ Prospect / Opportunity</button>}
        </>}
      />
      <ErrorBox error={error} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Active Pipeline Value" value={rupiah(openOpps.reduce((a, l) => a + Number(l.estimated_value ?? 0), 0))} />
        <Stat label="Opportunity terbuka" value={openOpps.length} />
        <Stat label="Prospect" value={live.filter((l) => l.stage === 'new').length} />
        <button className="text-left" onClick={() => setNeed(need === 'action' ? '' : 'action')}>
          <Stat label={need === 'action' ? 'Perlu tindakan (disaring)' : 'Perlu tindakan'} value={live.filter((l) => H(l).needsAction).length} />
        </button>
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari customer, produk, channel, Sales PIC…" shown={filtered.length} total={rows.length}
        onExport={() => downloadExcel('opportunities', 'Opportunities', [
          { header: 'Customer', value: (l) => custName(l), width: 32 },
          { header: 'Kontak', value: (l) => l.contacts?.name },
          { header: 'Telepon', value: (l) => l.contacts?.phone, width: 16 },
          { header: 'Tahap', value: (l) => stageLabel(l.stage), width: 18 },
          { header: 'Opportunity Type', value: (l) => (l.opp_type ? OPP_TYPE[l.opp_type] : ''), width: 18 },
          { header: 'Source', value: (l) => ORIGIN[l.origin] },
          { header: 'Channel', value: (l) => masters.name(l.channel_id) },
          { header: 'Contact Method', value: (l) => masters.name(l.method_id) },
          { header: 'Sales PIC', value: (l) => l.app_users?.full_name },
          { header: 'Produk diminati', value: (l) => l.product_interest, width: 30 },
          { header: 'Nilai', value: (l) => l.estimated_value, type: 'money' },
          { header: 'Tanggal event', value: (l) => l.event_date, type: 'date' },
          { header: 'Alasan Lost', value: (l) => l.lost_reason, width: 28 },
          { header: 'Dibuat', value: (l) => l.created_at, type: 'date' },
          { header: 'Follow-up berikutnya', value: (l) => l.next_follow_up, type: 'date' },
        ], filtered, 'Daftar Opportunities')}
        onReset={anyFilter ? () => { setPeriod(ALL_TIME); setNeed(''); setFs({ origin: '', channel: '', type: '', sales: '', stage: '' }) } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} label="Tgl masuk" />
        <Pick label="Perlu tindakan" all="Semua status SLA" value={need} onChange={setNeed} options={[['action', 'Perlu tindakan'], ['followup', 'Follow-up jatuh tempo'], ['over', 'Lewat SLA']]} />
        <Pick label="Tahap" all="Semua tahap" value={fs.stage} onChange={(v) => setFs({ ...fs, stage: v })} options={STAGES.map((x) => [x.key, x.label] as const)} />
        <Pick label="Opportunity Type" all="Semua type" value={fs.type} onChange={(v) => setFs({ ...fs, type: v })} options={Object.entries(OPP_TYPE)} />
        <Pick label="Source" all="Inbound & Outbound" value={fs.origin} onChange={(v) => setFs({ ...fs, origin: v })} options={Object.entries(ORIGIN)} />
        <Pick label="Channel" all="Semua channel" value={fs.channel} onChange={(v) => setFs({ ...fs, channel: v })} options={masters.rows.filter((m) => m.kind === 'channel').map((m) => [m.id, m.name] as const)} />
        <Pick label="Sales PIC" all="Semua Sales PIC" value={fs.sales} onChange={(v) => setFs({ ...fs, sales: v })} options={salesIds.map((id) => [id, userName(id)] as const)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Arsip Prospect</label>
      </ListToolbar>

      {view === 'kanban' ? (
        <div className="grid gap-4 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${STAGES.length}, minmax(220px, 1fr))` }}>
          {STAGES.map((s) => {
            const col = filtered.filter((l) => l.stage === s.key)
            const sum = col.reduce((a, l) => a + Number(l.estimated_value ?? 0), 0)
            return (
              <div key={s.key} className={`flex min-h-[60vh] flex-col rounded-xl p-3 ${s.key === 'new' ? 'border border-dashed border-slate-300 bg-slate-50' : 'bg-slate-100/70'}`}
                onDragOver={(e) => canEdit && e.preventDefault()} onDrop={onDrop(s.key)}>
                <div className="mb-3 px-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{s.label}</span>
                    <span className={`rounded-full px-2 text-xs font-medium ${leadStageCls(s.key)}`}>{col.length}</span>
                  </div>
                  <div className="text-xs text-slate-500">{s.key === 'new' ? 'bukan Opportunity' : rupiah(sum)}</div>
                </div>
                <div className="space-y-2">
                  {col.map((l) => (
                    <div key={l.id} draggable={canEdit && l.stage !== 'won'} onDragStart={(e) => e.dataTransfer.setData('text/plain', l.id)} onClick={() => open(l)}
                      className={`cursor-pointer rounded-lg border bg-white p-3 text-sm shadow-sm hover:border-brand ${H(l).needsAction ? 'border-ink' : 'border-slate-200'}`}>
                      <div className="font-medium">{custName(l)}</div>
                      {l.contacts?.organization_name && <div className="text-xs text-slate-500">{l.contacts.name}</div>}
                      {l.product_interest && <div className="mt-2 line-clamp-2 text-xs text-slate-600">{l.product_interest}</div>}
                      {l.stage !== 'new' && l.estimated_value ? <div className="mt-2 text-xs font-medium">{rupiah(l.estimated_value)}</div> : null}
                      <div className="mt-2 flex flex-wrap gap-x-2 text-[11px] text-slate-500">
                        <span>{l.app_users?.full_name ?? 'Tanpa PIC'}</span>
                        {l.opp_type && <span>· {l.opp_type === 'new' ? 'New' : 'Existing'}</span>}
                        {l.origin === 'outbound' && <span>· Outbound</span>}
                      </div>
                      {l.stage === 'lost' && l.lost_reason && <div className="mt-1 text-xs text-slate-500">Alasan: {l.lost_reason}</div>}
                      {H(l).open && (
                        <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`flex items-center gap-1 ${H(l).idleOver ? 'font-semibold text-brand' : ''}`}><AlarmClock size={11} />{durasi(H(l).idle)} lalu</span>
                            {H(l).status === 'over' && <Badge cls={SLA_LABEL.over.cls}>Lewat SLA</Badge>}
                          </div>
                          {l.next_follow_up && <div className={`flex items-center gap-1 ${H(l).followUpLate ? 'font-semibold text-brand' : ''}`}><CalendarClock size={11} />Follow-up {tanggal(l.next_follow_up)}</div>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50"><tr>
              <th className="th">Customer</th><th className="th">Tahap</th><th className="th">Type</th><th className="th">Source / Channel</th>
              <th className="th">Produk</th><th className="th text-right">Nilai</th><th className="th">Sales PIC</th><th className="th">Follow-up</th><th className="th">Dibuat</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.visible.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => open(l)}>
                  <td className="td font-medium">{custName(l)}</td>
                  <td className="td"><Badge cls={leadStageCls(l.stage)}>{stageLabel(l.stage)}</Badge></td>
                  <td className="td">{l.opp_type ? OPP_TYPE[l.opp_type] : '-'}</td>
                  <td className="td">{ORIGIN[l.origin]} · {masters.name(l.channel_id)}</td>
                  <td className="td">{l.product_interest ?? '-'}</td>
                  <td className="td text-right">{l.estimated_value ? rupiah(l.estimated_value) : '-'}</td>
                  <td className="td">{l.app_users?.full_name ?? '-'}</td>
                  <td className="td whitespace-nowrap">{l.next_follow_up ? <span className={H(l).followUpLate ? 'font-semibold text-brand' : ''}>{tanggal(l.next_follow_up)}</span> : '-'}</td>
                  <td className="td text-slate-500">{tanggal(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.more}
          {filtered.length === 0 && <Empty>{leads ? 'Belum ada data.' : 'Memuat…'}</Empty>}
        </div>
      )}

      <Modal title={!editing?.id ? 'Prospect / Opportunity baru' : current ? custName(current) : 'Detail'} open={!!editing} onClose={() => setEditing(null)} wide>
        {editing?.id && (
          <div className="mb-5 flex items-center gap-2 border-b border-slate-100 pb-3">
            {(['detail', 'riwayat'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-full px-3 py-1 text-sm ${tab === t ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
                {t === 'detail' ? 'Detail' : <span className="flex items-center gap-1"><History size={14} />Riwayat & follow-up</span>}
              </button>
            ))}
          </div>
        )}
        {editing?.id && tab === 'riwayat' && (
          <LeadHistory leadId={editing.id} editable={canEdit} nextFollowUp={current?.next_follow_up ?? null} onChanged={load} />
        )}
        {editing && (!editing.id || tab === 'detail') && (
          <LeadForm lead={editing} contacts={contacts} accounts={accounts} reloadContacts={loadContacts}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); loadContacts() }} />
        )}
      </Modal>
      <Modal title="Tandai Lost" open={!!lostFor} onClose={() => setLostFor(null)}>
        <Field label="Alasan Lost *"><input className="input" autoFocus value={lostReason} onChange={(e) => setLostReason(e.target.value)} placeholder="mis. harga, pilih vendor lain, event batal" /></Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setLostFor(null)}>Batal</button>
          <button className="btn btn-danger" disabled={!lostReason.trim()} onClick={() => { const l = lostFor!; setLostFor(null); moveTo(l, 'lost', lostReason.trim()) }}>Tandai Lost</button>
        </div>
      </Modal>
    </div>
  )
}
