import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, ListToolbar, matches, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { FlowSteps } from '../components/DocFlow'
import { ALL_TIME, inPeriod, type Period } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { buildSteps, flowSummary, type Deal, type FlowInvoice, type FlowLead, type FlowPo, type FlowQuote, type FlowSo, type FlowWo, withPaidOn } from '../lib/flow'
import { rupiah, tanggal } from '../lib/format'

interface Row { key: string; deal: Deal; customer: string; number: string; date: string; event: string | null; value: number; steps: ReturnType<typeof buildSteps>; sum: ReturnType<typeof flowSummary> }

export default function Tracking() {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [state, setState] = useState('running')
  const [at, setAt] = useState('')
  const [period, setPeriod] = useState<Period>(ALL_TIME)
  const [basis, setBasis] = useState('created')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([
      supabase.from('leads').select('id, stage, created_at, stage_changed_at'),
      supabase.from('quotations').select('id, quotation_number, status, revision, parent_id, lead_id, contact_id, total, created_at, updated_at, contacts(name, organization_name)'),
      supabase.from('sales_orders').select('id, so_number, status, quotation_id, lead_id, contact_id, total, event_date, delivered_at, created_at, contacts(name, organization_name)').neq('status', 'cancelled'),
      supabase.from('invoices').select('id, invoice_number, invoice_type, status, amount, amount_paid, sales_order_id, due_date, created_at').then(async (r) => ({ ...r, data: await withPaidOn((r.data as FlowInvoice[]) ?? []) })),
      supabase.from('work_orders').select('id, wo_number, stage, sales_order_id, target_date, finished_at, started_at, created_at').order('created_at'),
      supabase.from('purchase_orders').select('id, po_number, status, total, amount_paid, paid_at, sales_order_id, received_at').eq('kind', 'project'),
    ]).then(([l, qq, s, i, w, p]) => {
      const leads = new Map(((l.data as FlowLead[]) ?? []).map((x) => [x.id, x]))
      const quotes = (qq.data as unknown as FlowQuote[]) ?? []
      const root = (x: FlowQuote) => x.parent_id ?? x.id
      const chains = new Map<string, FlowQuote[]>()
      for (const x of quotes) chains.set(root(x), [...(chains.get(root(x)) ?? []), x])
      const quoteRoot = new Map(quotes.map((x) => [x.id, root(x)]))
      const by = <T extends { sales_order_id: string | null }>(arr: T[]) => {
        const m = new Map<string, T[]>(); for (const x of arr) if (x.sales_order_id) m.set(x.sales_order_id, [...(m.get(x.sales_order_id) ?? []), x]); return m
      }
      const inv = by((i.data as FlowInvoice[]) ?? []); const wos = by((w.data as FlowWo[]) ?? []); const pos = by((p.data as FlowPo[]) ?? [])
      const used = new Set<string>()
      const out: Row[] = []
      const push = (deal: Deal, key: string, customer: string, number: string, date: string, event: string | null, value: number) => {
        const steps = buildSteps(deal); out.push({ key, deal, customer, number, date, event, value, steps, sum: flowSummary(steps) })
      }
      for (const so of (s.data as unknown as FlowSo[]) ?? []) {
        const r = so.quotation_id ? quoteRoot.get(so.quotation_id) : undefined
        if (r) used.add(r)
        const leadId = so.lead_id ?? (r ? chains.get(r)?.[0]?.lead_id : null)
        push({ lead: leadId ? leads.get(leadId) : null, quotes: r ? chains.get(r) ?? [] : [], so, invoices: inv.get(so.id) ?? [], wos: wos.get(so.id) ?? [], pos: pos.get(so.id) ?? [] },
          so.id, so.contacts?.organization_name || so.contacts?.name || '-', so.so_number, so.created_at, so.event_date, Number(so.total))
      }
      for (const [r, chain] of chains) {
        if (used.has(r)) continue
        const last = [...chain].sort((a, b) => b.revision - a.revision)[0]
        if (last.status === 'rejected') continue
        push({ lead: last.lead_id ? leads.get(last.lead_id) : null, quotes: chain, so: null, invoices: [], wos: [], pos: [] },
          r, last.contacts?.organization_name || last.contacts?.name || '-', last.quotation_number, chain.find((x) => x.id === r)?.created_at ?? last.created_at, null, Number(last.total))
      }
      out.sort((a, b) => b.date.localeCompare(a.date))
      setRows(out); setLoading(false)
    })
  }, [])

  const stepKeys = useMemo(() => [...new Set(rows.flatMap((r) => r.steps.map((s) => `${s.key}|${s.label}`)))].map((k) => k.split('|') as [string, string]), [rows])
  const shown = rows.filter((r) => (state === 'all' || (state === 'running' ? !r.sum.finished : state === 'done' ? r.sum.finished : state === 'late' ? r.sum.late && !r.sum.finished : !r.deal.so))
    && (!at || r.sum.current?.key === at)
    && inPeriod(basis === 'event' ? r.event : r.date, period)
    && matches(q, r.customer, r.number, ...r.steps.map((s) => s.sub)))
  const counts = { running: rows.filter((r) => !r.sum.finished).length, late: rows.filter((r) => r.sum.late && !r.sum.finished).length, done: rows.filter((r) => r.sum.finished).length, quote: rows.filter((r) => !r.deal.so).length }

  return (
    <div>
      <PageHeader title="Tracking Pesanan" subtitle="Satu baris per pesanan, dari lead dan quotation sampai pelunasan. Klik baris untuk melihat detail tiap tahap; klik tahap untuk membuka dokumennya." />
      <div className="mb-5 grid gap-3 md:grid-cols-4">
        {([['running', 'Sedang berjalan', counts.running], ['late', 'Ada yang terlambat', counts.late], ['quote', 'Masih quotation', counts.quote], ['done', 'Selesai', counts.done]] as const).map(([k, label, n]) => (
          <button key={k} onClick={() => setState(state === k ? 'all' : k)} className={`card p-4 text-left transition hover:border-brand ${state === k ? 'ring-2 ring-brand' : ''}`}>
            <div className="text-xs font-semibold text-slate-500">{label}</div><div className={`mt-1 text-2xl font-semibold ${k === 'late' && n ? 'text-brand' : ''}`}>{n}</div>
          </button>
        ))}
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari customer, no. QT/SO/INV/WO/PO…" shown={shown.length} total={rows.length}
        onReset={state !== 'running' || at || period.preset ? () => { setState('running'); setAt(''); setPeriod(ALL_TIME) } : undefined}
        onExport={() => downloadExcel('tracking-pesanan', 'Tracking', [
          { header: 'Customer', value: (r) => r.customer, width: 28 },
          { header: 'Nomor', value: (r) => r.number, width: 18 },
          { header: 'Tanggal', value: (r) => r.date.slice(0, 10), type: 'date' },
          { header: 'Tanggal event', value: (r) => r.event, type: 'date' },
          { header: 'Nilai', value: (r) => r.value, type: 'money' },
          { header: 'Tahap sekarang', value: (r) => (r.sum.finished ? 'Selesai' : r.sum.current?.label), width: 16 },
          { header: 'Progres (%)', value: (r) => r.sum.pct, type: 'number' },
          { header: 'Terlambat', value: (r) => (r.sum.late ? 'Ya' : ''), width: 10 },
          ...stepKeys.map(([k, label]) => ({ header: label, value: (r: Row) => r.steps.find((s) => s.key === k)?.sub ?? '', width: 26 })),
        ], shown, 'Tracking Pesanan')}>
        <Pick label="Status" all="Semua" value={state === 'all' ? '' : state} onChange={(v) => setState(v || 'all')}
          options={[['running', 'Sedang berjalan'], ['late', 'Ada yang terlambat'], ['quote', 'Masih quotation'], ['done', 'Selesai']]} />
        <Pick label="Tahap sekarang" all="Semua tahap" value={at} onChange={setAt} options={stepKeys.filter(([k]) => k !== 'selesai')} />
        <PeriodFilter value={period} onChange={setPeriod} label="Periode" bases={[['created', 'Tgl dibuat'], ['event', 'Tgl event']]} basis={basis} onBasis={setBasis} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th w-8" /><th className="th">Customer</th><th className="th">Nomor</th><th className="th">Event</th><th className="th text-right">Nilai</th><th className="th">Progres</th><th className="th">Tahap sekarang</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.slice(0, 300).map((r) => (
              <FragmentRow key={r.key} r={r} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} />
            ))}
          </tbody>
        </table>
        {!loading && shown.length === 0 && <Empty>Tidak ada pesanan pada filter ini.</Empty>}
        {loading && <Empty>Memuat…</Empty>}
        {shown.length > 300 && <p className="p-4 text-xs text-slate-500">Menampilkan 300 dari {shown.length}. Persempit filter atau download Excel.</p>}
      </div>
    </div>
  )
}

function FragmentRow({ r, open, onToggle }: { r: Row; open: boolean; onToggle: () => void }) {
  const to = r.deal.so ? `/sales-order/${r.deal.so.id}` : `/quotation/${r.key}`
  return (
    <>
      <tr className="cursor-pointer hover:bg-slate-50" onClick={onToggle}>
        <td className="px-3 text-slate-400">{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</td>
        <td className="td font-semibold">{r.customer}</td>
        <td className="td"><Link to={to} className="text-brand" onClick={(e) => e.stopPropagation()}>{r.number}</Link><div className="text-xs text-slate-500">{tanggal(r.date)}</div></td>
        <td className="td whitespace-nowrap">{tanggal(r.event)}</td>
        <td className="td text-right">{rupiah(r.value)}</td>
        <td className="td w-56">
          <div className="flex items-center gap-1">
            {r.steps.map((s) => <span key={s.key} title={`${s.label}: ${s.sub}`} className={`h-2 flex-1 rounded-full ${s.state === 'done' ? 'bg-lime' : s.state === 'active' ? (s.late ? 'bg-night' : 'bg-brand') : 'bg-slate-200'}`} />)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{r.sum.done}/{r.sum.total} tahap</div>
        </td>
        <td className="td">
          {r.sum.finished ? <span className="rounded-full bg-lime px-2 py-0.5 text-xs font-medium">Selesai</span> : (
            <span className="flex items-center gap-1.5 text-sm">{r.sum.late && <AlertTriangle size={14} className="text-ink" />}<b>{r.sum.current?.label}</b></span>
          )}
          {!r.sum.finished && <div className="text-xs text-slate-500">{r.sum.current?.sub}</div>}
        </td>
      </tr>
      {open && (
        <tr className="bg-slate-50/60"><td colSpan={7} className="overflow-x-auto px-6 py-5"><FlowSteps steps={r.steps} /></td></tr>
      )}
    </>
  )
}
