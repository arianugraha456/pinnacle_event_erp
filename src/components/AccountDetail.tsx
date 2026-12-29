import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, can, isOwner } from '../lib/auth'
import { errMsg, INVOICE_STATUS, rupiah, stageLabel, tanggal } from '../lib/format'
import { CUSTOMER_TYPE, outboundState, useMasters, useUsers, type Account, type Outbound } from '../lib/crm'
import { Badge, ErrorBox, Field, Stat } from './ui'
import { RetentionSettings } from './RetentionSettings'
import { ContactPersons } from './ContactPersons'
import { OutboundTimeline } from './OutboundTimeline'
import type { Contact, Invoice, Lead, SalesOrder } from '../lib/types'

type So = Pick<SalesOrder, 'id' | 'so_number' | 'status' | 'total' | 'confirmed_at' | 'created_at' | 'contact_id'>
type Inv = Pick<Invoice, 'id' | 'invoice_number' | 'status' | 'amount' | 'amount_paid' | 'sales_order_id'>
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mt-6"><h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">{title}</h3>{children}</section>
)
const none = <p className="text-sm text-slate-400">Belum ada.</p>

export function AccountDetail({ account, onChanged }: { account: Account; onChanged: () => void }) {
  const { user } = useAuth()
  const owner = isOwner(user)
  const canEdit = can(user, 'kontak', 2)
  const masters = useMasters()
  const { sales, name: userName } = useUsers()
  const [f, setF] = useState({ name: account.name, customer_type: account.customer_type ?? '', segment_id: account.segment_id ?? '', notes: account.notes ?? '' })
  const [customers, setCustomers] = useState<Contact[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  const [outbound, setOutbound] = useState<Outbound[]>([])
  const [sos, setSos] = useState<So[]>([])
  const [invoices, setInvoices] = useState<Inv[]>([])
  const [hpp, setHpp] = useState<Map<string, number> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openContact, setOpenContact] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [c, l, o] = await Promise.all([
      supabase.from('contacts').select('*').eq('account_id', account.id).order('customer_since'),
      supabase.from('leads').select('*, contacts(name, organization_name)').eq('account_id', account.id).order('created_at', { ascending: false }),
      supabase.from('crm_outbound').select('*').eq('account_id', account.id).order('scheduled_date', { ascending: false }),
    ])
    const cs = (c.data as Contact[]) ?? []
    setCustomers(cs); setLeads((l.data as Lead[]) ?? []); setOutbound((o.data as Outbound[]) ?? [])
    const ids = cs.map((x) => x.id)
    const s = ids.length ? await supabase.from('sales_orders').select('id, so_number, status, total, confirmed_at, created_at, contact_id').in('contact_id', ids).neq('status', 'cancelled').order('created_at', { ascending: false }) : { data: [] }
    const so = (s.data as So[]) ?? []
    setSos(so)
    const soIds = so.map((x) => x.id)
    const i = soIds.length ? await supabase.from('invoices').select('id, invoice_number, status, amount, amount_paid, sales_order_id').in('sales_order_id', soIds) : { data: [] }
    setInvoices((i.data as Inv[]) ?? [])
    if (can(user, 'hpp') && soIds.length) {
      const h = await supabase.from('v_sales_order_hpp').select('sales_order_id, total_hpp').in('sales_order_id', soIds)
      setHpp(new Map(((h.data as { sales_order_id: string; total_hpp: number }[]) ?? []).map((x) => [x.sales_order_id, Number(x.total_hpp)])))
    }
  }, [account.id, user])
  useEffect(() => { load() }, [load])

  const save = async (e: FormEvent) => {
    e.preventDefault(); setError(null)
    const { error } = await supabase.from('crm_accounts')
      .update({ name: f.name.trim(), customer_type: f.customer_type || null, segment_id: f.segment_id || null, notes: f.notes || null }).eq('id', account.id)
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'Nama Account sudah dipakai.' : errMsg(error))
    onChanged()
  }
  const reassign = async (to: string) => {
    if (!window.confirm(`Pindahkan Sales PIC ke ${userName(to)}? Opportunity aktif, Outbound berjalan dan reminder ikut pindah.`)) return
    const { error } = owner ? await supabase.rpc('crm_reassign', { p_to: to, p_account: account.id })
      : await supabase.from('crm_accounts').update({ sales_id: to }).eq('id', account.id)
    if (error) return setError(errMsg(error))
    onChanged(); load()
  }

  // revenue = confirmed Sales Orders, dated by confirmation
  const buys = sos.filter((s) => s.status === 'confirmed').map((s) => ({ ...s, d: new Date(s.confirmed_at ?? s.created_at) }))
  // how often and how recently they buy counts only orders with a verified payment
  const paidIds = new Set(invoices.filter((i) => Number(i.amount_paid) > 0).map((i) => i.sales_order_id))
  const bought = buys.filter((s) => paidIds.has(s.id))
  const year = new Date().getFullYear()
  const sumYear = (y: number) => buys.filter((s) => s.d.getFullYear() === y).reduce((a, s) => a + Number(s.total), 0)
  const lifetime = buys.reduce((a, s) => a + Number(s.total), 0)
  const annual = sumYear(year), prev = sumYear(year - 1)
  const times = bought.map((s) => +s.d).sort((a, b) => a - b)
  const tenure = times.length ? Math.floor((Date.now() - times[0]) / 864e5) : 0
  const years = Math.max(tenure / 365, 1)
  const paidIn = (y: number) => bought.some((s) => s.d.getFullYear() === y)
  const status = !times.length ? '-' : paidIn(year) && paidIn(year - 1) ? 'Retained' : paidIn(year) ? (new Date(times[0]).getFullYear() === year ? 'Baru tahun ini' : 'Kembali membeli') : paidIn(year - 1) ? 'Belum membeli tahun ini' : 'Tidak aktif'
  const costed = hpp ? buys.filter((s) => (hpp.get(s.id) ?? 0) > 0) : []
  const profit = costed.reduce((a, s) => a + Number(s.total) - (hpp?.get(s.id) ?? 0), 0)

  return (
    <div>
      <ErrorBox error={error} />
      <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Nama Account"><input className="input" required disabled={!canEdit} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Sales PIC">
          <select className="input" disabled={!canEdit} value={account.sales_id ?? ''} onChange={(e) => reassign(e.target.value)}>
            {!account.sales_id && <option value="">-</option>}
            {sales.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </Field>
        <Field label="Customer Type">
          <select className="input" disabled={!canEdit} value={f.customer_type} onChange={(e) => setF({ ...f, customer_type: e.target.value })}>
            <option value="">-</option>
            {Object.entries(CUSTOMER_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Customer Segment">
          <select className="input" disabled={!canEdit} value={f.segment_id} onChange={(e) => setF({ ...f, segment_id: e.target.value })}>
            <option value="">-</option>
            {masters.options('segment', account.segment_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
        <Field label="Catatan" className="sm:col-span-2"><input className="input" disabled={!canEdit} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {canEdit && <div className="sm:col-span-2 flex justify-end"><button className="btn btn-primary">Simpan profil</button></div>}
      </form>

      <Section title="Ringkasan">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          <Stat label={`Revenue ${year}`} value={rupiah(annual)} />
          <Stat label="Lifetime Revenue" value={rupiah(lifetime)} />
          <Stat label="Revenue Growth YoY" value={prev ? `${Math.round(((annual - prev) / prev) * 100)}%` : '-'} />
          <Stat label="Purchase Frequency / tahun" value={bought.length ? (bought.length / years).toFixed(1) : '-'} />
          <Stat label="Average Order Value" value={buys.length ? rupiah(lifetime / buys.length) : '-'} />
          <Stat label="Customer Tenure" value={times.length ? `${tenure} hari` : '-'} />
          <Stat label="Last Purchase Date" value={times.length ? tanggal(new Date(times[times.length - 1]).toISOString()) : '-'} />
          <Stat label="Annual Retention Status" value={status} />
          <Stat label="Gross Profit Contribution" value={costed.length ? rupiah(profit) : <span className="text-sm text-slate-400">Menunggu data HPP</span>} />
        </div>
      </Section>

      <Section title={`Customer (${customers.filter((c) => c.customer_since).length}) · Calon Customer (${customers.filter((c) => !c.customer_since).length})`}>
        {customers.length === 0 ? none : customers.map((c) => (
          <div key={c.id} className="border-b border-slate-100 py-2">
            <button type="button" className="text-sm font-medium hover:text-brand" onClick={() => setOpenContact(openContact === c.id ? null : c.id)}>
              {c.organization_name || c.name}
              <span className="ml-2 text-xs font-normal text-slate-500">{c.customer_since ? `Customer sejak ${tanggal(c.customer_since)}` : <Badge cls="bg-slate-100 text-slate-500">Calon Customer</Badge>} · kontak {openContact === c.id ? '▲' : '▼'}</span>
            </button>
            {openContact === c.id && <ContactPersons contactId={c.id} editable={canEdit} />}
          </div>
        ))}
      </Section>

      <Section title="Retention">
        <RetentionSettings key={`${account.retention_enabled}-${account.retention_decided_at}`} account={account} editable={canEdit || can(user, 'leads', 2)} onSaved={() => { onChanged(); load() }} />
      </Section>

      <Section title="Opportunity">
        {leads.length === 0 ? none : leads.map((l) => (
          <Link key={l.id} to={`/leads?id=${l.id}`} className="flex justify-between gap-3 py-1 text-sm hover:text-brand">
            <span>{l.contacts?.organization_name || l.contacts?.name} · {l.product_interest ?? 'tanpa keterangan'}</span>
            <span className="whitespace-nowrap text-slate-500">{stageLabel(l.stage)} · {tanggal(l.created_at)}</span>
          </Link>
        ))}
      </Section>

      <Section title="Outbound & reminder">
        {outbound.length === 0 ? none : outbound.map((o) => (
          <details key={o.id} className="py-1 text-sm">
            <summary className="cursor-pointer">{o.type === 'retention' ? 'Retention' : 'Acquisition'} · {tanggal(o.scheduled_date)} <Badge cls={outboundState(o).cls}>{outboundState(o).label}</Badge> <span className="text-slate-500">{userName(o.sales_id)}</span></summary>
            <div className="pl-4 pt-1"><OutboundTimeline o={o} /></div>
          </details>
        ))}
      </Section>

      <Section title="Sales Order, Invoice & pembayaran">
        {sos.length === 0 ? none : sos.map((s) => (
          <div key={s.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-1.5 text-sm">
            <Link to={`/sales-order/${s.id}`} className="font-medium hover:text-brand">{s.so_number} · {rupiah(s.total)}</Link>
            <span className="flex flex-wrap gap-2">
              {invoices.filter((i) => i.sales_order_id === s.id).map((i) => (
                <Link key={i.id} to={`/invoice/${i.id}`} className="hover:text-brand">{i.invoice_number} <Badge cls={INVOICE_STATUS[i.status].cls}>{rupiah(i.amount_paid)}</Badge></Link>
              ))}
              {s.status === 'draft' && <Badge cls="bg-slate-100 text-ink">Draft</Badge>}
            </span>
          </div>
        ))}
      </Section>
    </div>
  )
}
