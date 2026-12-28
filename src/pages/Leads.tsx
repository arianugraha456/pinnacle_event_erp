import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { ContactForm } from './Contacts'
import { CUSTOMER_CATEGORIES, errMsg, isOpenLead, leadStageCls, PRIORITIES, QUOTATION_STATUS, rupiah, SOURCES, STAGES, stageLabel, tanggal } from '../lib/format'
import { AGE_BUCKETS, durasi, leadHealth, SLA_LABEL } from '../lib/leadSla'
import { LeadHistory } from '../components/LeadHistory'
import { AlarmClock, CalendarClock, History } from 'lucide-react'
import type { AppUser, Contact, Lead, LeadStage, Quotation } from '../lib/types'
import SearchSelect from '../components/SearchSelect'

const PRIORITY_CLS = { low: 'bg-slate-100 text-slate-600', medium: 'bg-brand-20 text-brand', high: 'bg-night text-lime' }
const SELECT = '*, contacts(name, organization_name, phone), app_users(full_name)'

function LeadForm({ lead, contacts, users, onSaved, onClose, reloadContacts }: {
  lead: Partial<Lead>; contacts: Contact[]; users: AppUser[]
  onSaved: () => void; onClose: () => void; reloadContacts: () => Promise<Contact[]>
}) {
  const { user } = useAuth()
  const nav = useNavigate()
  const [f, setF] = useState({
    contact_id: lead.contact_id ?? '', sales_id: lead.sales_id ?? (user?.role === 'sales' ? user.id : ''),
    source: lead.source ?? 'instagram', priority: lead.priority ?? 'medium', stage: lead.stage ?? 'new',
    event_date: lead.event_date ?? '', product_interest: lead.product_interest ?? '',
    estimated_value: lead.estimated_value?.toString() ?? '', lost_reason: lead.lost_reason ?? '', notes: lead.notes ?? '',
    customer_category: lead.customer_category ?? '', qty_estimate: lead.qty_estimate?.toString() ?? '', spec_notes: lead.spec_notes ?? '',
  })
  const [newContact, setNewContact] = useState(false)
  const [quotes, setQuotes] = useState<Quotation[]>([])
  const [orders, setOrders] = useState<{ id: string; so_number: string; status: string; total: number }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))
  const editable = can(user, 'leads', 2)

  useEffect(() => {
    if (!lead.id) return
    supabase.from('quotations').select('*').eq('lead_id', lead.id).order('created_at').then(({ data }) => setQuotes((data as Quotation[]) ?? []))
    supabase.from('sales_orders').select('id, so_number, status, total').eq('lead_id', lead.id).neq('status', 'cancelled').then(({ data }) => setOrders(data ?? []))
  }, [lead.id])

  const save = async (): Promise<string | null> => {
    if (!f.contact_id) { setError('Pilih kontak atau tambahkan kontak baru.'); return null }
    if (f.stage === 'lost' && !f.lost_reason.trim()) { setError('Isi alasan lost.'); return null }
    setBusy(true)
    const payload = {
      contact_id: f.contact_id, sales_id: f.sales_id || null, source: f.source, priority: f.priority, stage: f.stage,
      event_date: f.event_date || null, product_interest: f.product_interest || null,
      estimated_value: f.estimated_value ? Number(f.estimated_value) : null,
      lost_reason: f.stage === 'lost' ? f.lost_reason : null, notes: f.notes || null, customer_category: f.customer_category || null,
      qty_estimate: f.qty_estimate ? Number(f.qty_estimate) : null, spec_notes: f.spec_notes || null, updated_at: new Date().toISOString(),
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
    const { data, error } = await supabase
      .from('quotations')
      .insert({ lead_id: id, contact_id: f.contact_id, quotation_number: '', status: 'draft' })
      .select()
      .single()
    const nego = STAGES.find((x) => x.key === 'negotiation')
    const cur = STAGES.find((x) => x.key === f.stage)
    if (!error && nego && cur && isOpenLead(f.stage) && cur.sort_order < nego.sort_order) {
      await supabase.from('leads').update({ stage: 'negotiation', updated_at: new Date().toISOString() }).eq('id', id)
    }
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

  if (newContact)
    return (
      <div>
        <p className="mb-4 text-sm text-slate-500">Kontak baru</p>
        <ContactForm
          onCancel={() => setNewContact(false)}
          onSaved={async (c) => { await reloadContacts(); set('contact_id', c.id); setNewContact(false) }}
        />
      </div>
    )

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><ErrorBox error={error} /></div>
      <Field label="Kontak / Customer *" className="sm:col-span-2">
        <div className="flex gap-2">
          <SearchSelect className="flex-1" value={f.contact_id} onChange={(v) => set('contact_id', v)} disabled={!editable} placeholder="Cari kontak…"
            options={contacts.map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
          {editable && <button type="button" className="btn btn-ghost whitespace-nowrap" onClick={() => setNewContact(true)}>+ Baru</button>}
        </div>
      </Field>
      <Field label="Sumber">
        <select className="input" value={f.source} onChange={(e) => set('source', e.target.value)}>
          {SOURCES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </Field>
      <Field label="Kategori customer">
        <select className="input" value={f.customer_category} onChange={(e) => set('customer_category', e.target.value)}>
          <option value="">-</option>
          {CUSTOMER_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="Prioritas">
        <select className="input" value={f.priority} onChange={(e) => set('priority', e.target.value)}>
          {PRIORITIES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </Field>
      <Field label="Produk yang diminati"><input className="input" placeholder="mis. Lanyard 2cm full print 200pcs" value={f.product_interest} onChange={(e) => set('product_interest', e.target.value)} /></Field>
      <Field label="Perkiraan jumlah (pcs)"><input className="input" type="number" min="0" value={f.qty_estimate} onChange={(e) => set('qty_estimate', e.target.value)} /></Field>
      <Field label="Spesifikasi yang diminta"><input className="input" placeholder="ukuran, bahan, warna, finishing" value={f.spec_notes} onChange={(e) => set('spec_notes', e.target.value)} /></Field>
      <Field label="Estimasi nilai (Rp)"><input className="input" type="number" min="0" value={f.estimated_value} onChange={(e) => set('estimated_value', e.target.value)} /></Field>
      <Field label="Deadline / tanggal event"><input className="input" type="date" value={f.event_date} onChange={(e) => set('event_date', e.target.value)} /></Field>
      <Field label="Sales PIC">
        <select className="input" value={f.sales_id} onChange={(e) => set('sales_id', e.target.value)}>
          <option value="">-</option>
          {users.filter((u) => u.role !== 'production').map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </select>
      </Field>
      <Field label="Tahap">
        <select className="input" value={f.stage} onChange={(e) => set('stage', e.target.value)}>
          {STAGES.filter((s) => s.key !== 'won' || lead.stage === 'won').map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        {lead.stage !== 'won' && <p className="mt-1 text-[11px] text-slate-500">Lead menjadi Won otomatis saat pesanan dikonfirmasi pelanggan.</p>}
      </Field>
      {f.stage === 'lost' && (
        <Field label="Alasan lost *"><input className="input" value={f.lost_reason} onChange={(e) => set('lost_reason', e.target.value)} /></Field>
      )}
      <Field label="Catatan umum" className="sm:col-span-2"><textarea className="input" rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>

      {lead.id && (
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
        <div className="sm:col-span-2 flex justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-lime" disabled={busy || f.stage === 'lost' || orders.length > 0} onClick={makeOrder} title="Deal tanpa quotation: langsung buat Draft Sales Order">+ Buat Order</button>
            <button type="button" className="btn btn-ghost" disabled={busy || f.stage === 'lost'} onClick={makeQuotation}>+ Quotation (bila perlu)</button>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
            <button className="btn btn-primary" disabled={busy}>Simpan</button>
          </div>
        </div>
      )}
    </form>
  )
}

function LeadAging({ l, h, idleDays }: { l: Lead; h: ReturnType<typeof leadHealth>; idleDays: number }) {
  return (
    <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
      <div className="flex items-center justify-between gap-2">
        <span title="Umur lead sejak masuk">Umur {durasi(h.age)}</span>
        {h.sla != null && <Badge cls={SLA_LABEL[h.status].cls}>{h.status === 'over' ? `Lewat SLA ${durasi(-h.slaLeft!)}` : h.status === 'near' ? 'Mendekati SLA' : 'Dalam SLA'}</Badge>}
      </div>
      <div className={`flex items-center gap-1 ${h.idleOver ? 'font-semibold text-brand' : ''}`} title={`Lebih dari ${idleDays} hari tanpa update ditandai`}>
        <AlarmClock size={11} />Update terakhir {durasi(h.idle)} lalu
      </div>
      {l.next_follow_up && (
        <div className={`flex items-center gap-1 ${h.followUpLate ? 'font-semibold text-brand' : h.followUpDue ? 'text-ink' : ''}`}>
          <CalendarClock size={11} />Tindak lanjut {tanggal(l.next_follow_up)}
        </div>
      )}
    </div>
  )
}

export default function Leads() {
  const { user } = useAuth()
  const [leads, setLeads] = useState<Lead[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const [view, setView] = useState<'kanban' | 'table'>('kanban')
  const [editing, setEditing] = useState<Partial<Lead> | null>(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [fs, setFs] = useState({ source: '', priority: '', category: '', sales: '' })
  const [error, setError] = useState<string | null>(null)
  const [lostFor, setLostFor] = useState<Lead | null>(null)
  const [lostReason, setLostReason] = useState('')
  const [idleDays, setIdleDays] = useState(3)
  const [basis, setBasis] = useState('created')
  const [sla, setSla] = useState(() => new URLSearchParams(window.location.search).get('f') ?? '')
  const [age, setAge] = useState('')
  const [stageF, setStageF] = useState('')
  const [tab, setTab] = useState<'detail' | 'riwayat'>('detail')

  const load = useCallback(() => {
    supabase.from('leads').select(SELECT).order('updated_at', { ascending: false }).then(({ data }) => setLeads((data as Lead[]) ?? []))
  }, [])
  const loadContacts = useCallback(async () => {
    const { data } = await supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('organization_name')
    setContacts((data as Contact[]) ?? [])
    return (data as Contact[]) ?? []
  }, [])
  useEffect(() => {
    load()
    loadContacts()
    supabase.from('app_users').select('*').eq('is_active', true).then(({ data }) => setUsers((data as AppUser[]) ?? []))
    supabase.from('app_settings').select('value').eq('key', 'lead_idle_days').maybeSingle().then(({ data }) => data && setIdleDays(Number(data.value)))
  }, [load, loadContacts])

  const moveTo = async (lead: Lead, stage: LeadStage, reason?: string) => {
    setError(null)
    if (stage === lead.stage) return
    if (stage === 'lost' && !reason) { setLostFor(lead); setLostReason(''); return }
    setLeads((p) => p.map((l) => (l.id === lead.id ? { ...l, stage } : l)))
    const { error } = await supabase.from('leads')
      .update({ stage, lost_reason: stage === 'lost' ? reason : null, updated_at: new Date().toISOString() }).eq('id', lead.id)
    if (error) setError(errMsg(error))
    load()
  }

  const onDrop = (stage: LeadStage) => (e: DragEvent) => {
    e.preventDefault()
    const lead = leads.find((l) => l.id === e.dataTransfer.getData('text/plain'))
    if (lead) moveTo(lead, stage)
  }

  const salesNames = [...new Map(leads.filter((l) => l.sales_id).map((l) => [l.sales_id!, l.app_users?.full_name ?? '?'])).entries()]
  const anyFilter = !!(period.preset || fs.source || fs.priority || fs.category || fs.sales || sla || age || stageF)
  const health = new Map(leads.map((l) => [l.id, leadHealth(l, idleDays)]))
  const H = (l: Lead) => health.get(l.id)!
  const dateOf = (l: Lead) => (basis === 'event' ? l.event_date : basis === 'update' ? l.last_activity_at : basis === 'followup' ? l.next_follow_up : l.created_at)
  const slaOk = (l: Lead) => {
    const h = H(l)
    if (!sla) return true
    if (sla === 'action') return h.needsAction
    if (sla === 'idle') return h.idleOver
    if (sla === 'followup') return h.followUpDue
    if (sla === 'nofollowup') return h.open && !l.next_follow_up
    return h.status === sla
  }
  const filtered = leads.filter((l) => inPeriod(dateOf(l), period) && slaOk(l)
    && (!age || (H(l).open && H(l).bucket === age)) && (!stageF || l.stage === stageF)
    && (!fs.source || l.source === fs.source) && (!fs.priority || l.priority === fs.priority)
    && (!fs.category || l.customer_category === fs.category) && (!fs.sales || l.sales_id === fs.sales)
    && matches(q, l.contacts?.name, l.contacts?.organization_name, l.contacts?.phone, l.product_interest,
    l.customer_category, SOURCES.find((s) => s.key === l.source)?.label, l.app_users?.full_name, stageLabel(l.stage), l.notes))
  const canEdit = can(user, 'leads', 2)
  const openLeads = leads.filter((l) => H(l).open)
  const stat = {
    open: openLeads.length,
    over: openLeads.filter((l) => H(l).status === 'over').length,
    idle: openLeads.filter((l) => H(l).idleOver).length,
    follow: openLeads.filter((l) => H(l).followUpDue).length,
    avgAge: openLeads.length ? openLeads.reduce((a, l) => a + H(l).age, 0) / openLeads.length : 0,
  }
  const quick = (v: string) => () => { setSla(sla === v ? '' : v); setStageF(''); setAge('') }

  return (
    <div>
      <PageHeader
        title="Lead"
        subtitle="Geser kartu untuk mengubah tahap. Lead Won siap dibuatkan quotation. Lead juga otomatis Won saat quotation diterima."
        actions={<>
          <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
            {(['kanban', 'table'] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 ${view === v ? 'bg-night text-white' : 'text-slate-500'}`}>
                {v === 'kanban' ? 'Kanban' : 'Tabel'}
              </button>
            ))}
          </div>
          {canEdit && <button className="btn btn-primary" onClick={() => setEditing({})}>+ Lead Baru</button>}
        </>}
      />
      <ErrorBox error={error} />
      <div className="mb-5 grid gap-3 md:grid-cols-5">
        {([
          ['Lead terbuka', stat.open, `rata-rata umur ${durasi(stat.avgAge)}`, ''],
          ['Lewat SLA', stat.over, 'terlalu lama di satu tahap', 'over'],
          ['Tanpa update', stat.idle, `> ${idleDays} hari tidak ada riwayat`, 'idle'],
          ['Tindak lanjut jatuh tempo', stat.follow, 'hari ini atau terlewat', 'followup'],
          ['Perlu tindakan', openLeads.filter((l) => H(l).needsAction).length, 'gabungan semua di atas', 'action'],
        ] as const).map(([label, n, sub, key]) => (
          <button key={label} onClick={key ? quick(key) : () => setSla('')}
            className={`card p-4 text-left transition hover:border-brand ${sla === key && key ? 'ring-2 ring-brand' : ''} ${key && n > 0 ? '' : ''}`}>
            <div className="text-xs font-semibold text-slate-500">{label}</div>
            <div className={`mt-1 text-2xl font-semibold ${key && key !== 'followup' && n > 0 ? 'text-brand' : ''}`}>{n}</div>
            <div className="text-xs text-slate-500">{sub}</div>
          </button>
        ))}
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari customer, produk, kategori, sumber, sales…" shown={filtered.length} total={leads.length}
        onExport={() => downloadExcel('lead', 'Lead', [
          { header: 'Customer', value: (l) => l.contacts?.organization_name || l.contacts?.name, width: 32 },
          { header: 'Kontak', value: (l) => l.contacts?.name },
          { header: 'Telepon', value: (l) => l.contacts?.phone, width: 16 },
          { header: 'Kategori', value: (l) => l.customer_category },
          { header: 'Produk diminati', value: (l) => l.product_interest, width: 30 },
          { header: 'Sumber', value: (l) => SOURCES.find((s) => s.key === l.source)?.label, width: 12 },
          { header: 'Prioritas', value: (l) => PRIORITIES.find((p) => p.key === l.priority)?.label, width: 10 },
          { header: 'Estimasi nilai', value: (l) => l.estimated_value, type: 'money' },
          { header: 'Tanggal event', value: (l) => l.event_date, type: 'date' },
          { header: 'Sales', value: (l) => l.app_users?.full_name },
          { header: 'Tahap', value: (l) => stageLabel(l.stage), width: 12 },
          { header: 'Alasan lost', value: (l) => l.lost_reason, width: 28 },
          { header: 'Dibuat', value: (l) => l.created_at, type: 'date' },
          { header: 'Umur lead (hari)', value: (l) => Math.floor(H(l).age), type: 'number' },
          { header: 'Hari di tahap', value: (l) => Math.floor(H(l).inStage), type: 'number' },
          { header: 'SLA tahap (hari)', value: (l) => H(l).sla, type: 'number' },
          { header: 'Status SLA', value: (l) => SLA_LABEL[H(l).status].label },
          { header: 'Update terakhir', value: (l) => l.last_activity_at, type: 'date' },
          { header: 'Hari tanpa update', value: (l) => Math.floor(H(l).idle), type: 'number' },
          { header: 'Tindak lanjut berikutnya', value: (l) => l.next_follow_up, type: 'date' },
        ], filtered, 'Daftar Lead')}
        onReset={anyFilter ? () => { setPeriod(ALL_TIME); setFs({ source: '', priority: '', category: '', sales: '' }); setSla(''); setAge(''); setStageF('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis}
          bases={[['created', 'Tgl masuk'], ['event', 'Tgl event'], ['update', 'Update terakhir'], ['followup', 'Tgl tindak lanjut']]} />
        <Pick label="SLA" all="Semua status SLA" value={sla} onChange={setSla} options={[
          ['action', 'Perlu tindakan'], ['over', 'Lewat SLA'], ['near', 'Mendekati SLA'], ['ok', 'Dalam SLA'],
          ['idle', `Tanpa update > ${idleDays} hari`], ['followup', 'Tindak lanjut jatuh tempo'], ['nofollowup', 'Belum ada rencana tindak lanjut']]} />
        <Pick label="Umur lead" all="Semua umur" value={age} onChange={setAge} options={AGE_BUCKETS.map(([k, l]) => [k, `Umur ${l}`] as const)} />
        <Pick label="Tahap" all="Semua tahap" value={stageF} onChange={setStageF} options={STAGES.map((x) => [x.key, x.label] as const)} />
        <Pick label="Sumber" all="Semua sumber" value={fs.source} onChange={(v) => setFs({ ...fs, source: v })} options={SOURCES.map((x) => [x.key, x.label] as const)} />
        <Pick label="Prioritas" all="Semua prioritas" value={fs.priority} onChange={(v) => setFs({ ...fs, priority: v })} options={PRIORITIES.map((x) => [x.key, x.label] as const)} />
        <Pick label="Kategori" all="Semua kategori" value={fs.category} onChange={(v) => setFs({ ...fs, category: v })} options={CUSTOMER_CATEGORIES.map((c) => [c, c] as const)} />
        {salesNames.length > 1 && <Pick label="Sales" all="Semua sales" value={fs.sales} onChange={(v) => setFs({ ...fs, sales: v })} options={salesNames} />}
      </ListToolbar>

      {view === 'kanban' ? (
        <div className="grid gap-4 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${STAGES.length}, minmax(220px, 1fr))` }}>
          {STAGES.map((s) => {
            const col = filtered.filter((l) => l.stage === s.key)
            const sum = col.reduce((a, l) => a + Number(l.estimated_value ?? 0), 0)
            return (
              <div key={s.key} className="flex min-h-[60vh] flex-col rounded-xl bg-slate-100/70 p-3" onDragOver={(e) => canEdit && e.preventDefault()} onDrop={onDrop(s.key)}>
                <div className="mb-3 px-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{s.label}</span>
                    <span className={`rounded-full px-2 text-xs font-medium ${leadStageCls(s.key)}`}>{col.length}</span>
                  </div>
                  <div className="text-xs text-slate-500">{rupiah(sum)}{s.sla_days != null ? ` · SLA ${s.sla_days} hari` : ''}</div>
                </div>
                <div className="space-y-2">
                  {col.map((l) => (
                    <div
                      key={l.id}
                      draggable={canEdit}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', l.id)}
                      onClick={() => { setTab('detail'); setEditing(l) }}
                      className={`cursor-pointer rounded-lg border bg-white p-3 text-sm shadow-sm hover:border-brand ${H(l).needsAction ? 'border-ink' : 'border-slate-200'}`}
                    >
                      <div className="font-medium">{l.contacts?.organization_name || l.contacts?.name || '-'}</div>
                      {l.contacts?.organization_name && <div className="text-xs text-slate-500">{l.contacts.name}</div>}
                      {l.product_interest && <div className="mt-2 line-clamp-2 text-xs text-slate-600">{l.product_interest}</div>}
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-xs font-medium">{l.estimated_value ? rupiah(l.estimated_value) : ''}</span>
                        <Badge cls={PRIORITY_CLS[l.priority]}>{PRIORITIES.find((p) => p.key === l.priority)?.label}</Badge>
                      </div>
                      {l.event_date && <div className="mt-1 text-xs text-slate-400">Event {tanggal(l.event_date)}</div>}
                      {l.stage === 'lost' && l.lost_reason && <div className="mt-1 text-xs text-slate-500">Alasan: {l.lost_reason}</div>}
                      {H(l).open && <LeadAging l={l} h={H(l)} idleDays={idleDays} />}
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
              <th className="th">Customer</th><th className="th">Kategori</th><th className="th">Produk</th><th className="th">Sumber</th><th className="th">Estimasi</th>
              <th className="th">Event</th><th className="th">Sales</th><th className="th">Tahap</th><th className="th text-right">Umur</th>
              <th className="th">SLA</th><th className="th">Update terakhir</th><th className="th">Tindak lanjut</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => { setTab('detail'); setEditing(l) }}>
                  <td className="td font-medium">{l.contacts?.organization_name || l.contacts?.name}</td>
                  <td className="td">{l.customer_category ?? '-'}</td>
                  <td className="td">{l.product_interest ?? '-'}</td>
                  <td className="td">{SOURCES.find((s) => s.key === l.source)?.label}</td>
                  <td className="td">{rupiah(l.estimated_value)}</td>
                  <td className="td">{tanggal(l.event_date)}</td>
                  <td className="td">{l.app_users?.full_name ?? '-'}</td>
                  <td className="td"><Badge cls={leadStageCls(l.stage)}>{stageLabel(l.stage)}</Badge></td>
                  <td className="td whitespace-nowrap text-right">{durasi(H(l).age)}</td>
                  <td className="td whitespace-nowrap">{H(l).open
                    ? <><Badge cls={SLA_LABEL[H(l).status].cls}>{SLA_LABEL[H(l).status].label}</Badge><div className="mt-0.5 text-xs text-slate-500">{durasi(H(l).inStage)} di tahap{H(l).sla != null ? ` / ${H(l).sla} hari` : ''}</div></>
                    : <span className="text-xs text-slate-400">-</span>}</td>
                  <td className="td whitespace-nowrap"><span className={H(l).idleOver ? 'font-semibold text-brand' : ''}>{durasi(H(l).idle)} lalu</span><div className="text-xs text-slate-500">{tanggal(l.last_activity_at)}</div></td>
                  <td className="td whitespace-nowrap">{l.next_follow_up ? <span className={H(l).followUpLate ? 'font-semibold text-brand' : ''}>{tanggal(l.next_follow_up)}</span> : <span className="text-xs text-slate-400">{H(l).open ? 'Belum ada' : '-'}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && <Empty>Belum ada lead.</Empty>}
        </div>
      )}

      <Modal title={editing?.id ? 'Detail Lead' : 'Lead Baru'} open={!!editing} onClose={() => setEditing(null)} wide>
        {editing?.id && (
          <div className="mb-5 flex items-center gap-2 border-b border-slate-100 pb-3">
            {(['detail', 'riwayat'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-full px-3 py-1 text-sm ${tab === t ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
                {t === 'detail' ? 'Detail' : <span className="flex items-center gap-1"><History size={14} />Riwayat & tindak lanjut</span>}
              </button>
            ))}
            {(() => { const l = leads.find((x) => x.id === editing.id); if (!l) return null; const h = H(l); return (
              <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-slate-500">
                Umur {durasi(h.age)} · update terakhir {durasi(h.idle)} lalu
                {h.open && <Badge cls={SLA_LABEL[h.status].cls}>{SLA_LABEL[h.status].label}</Badge>}
              </span>) })()}
          </div>
        )}
        {editing?.id && tab === 'riwayat' && (
          <LeadHistory leadId={editing.id} editable={canEdit} nextFollowUp={leads.find((x) => x.id === editing.id)?.next_follow_up ?? null} onChanged={load} />
        )}
        {editing && (!editing.id || tab === 'detail') && (
          <LeadForm
            lead={editing} contacts={contacts} users={users} reloadContacts={loadContacts}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }}
          />
        )}
      </Modal>
      <Modal title="Tandai Lost" open={!!lostFor} onClose={() => setLostFor(null)}>
        <Field label="Alasan lost *"><input className="input" autoFocus value={lostReason} onChange={(e) => setLostReason(e.target.value)} placeholder="mis. harga, pilih vendor lain, event batal" /></Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setLostFor(null)}>Batal</button>
          <button className="btn btn-danger" disabled={!lostReason.trim()} onClick={() => { const l = lostFor!; setLostFor(null); moveTo(l, 'lost', lostReason.trim()) }}>Tandai Lost</button>
        </div>
      </Modal>
    </div>
  )
}
