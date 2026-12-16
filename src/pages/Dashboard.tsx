import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isOwner, useAuth } from '../lib/auth'
import { balances, monthlyProfit, type MonthRow } from '../lib/finance'
import { NetChart } from './ProfitLoss'
import { Badge, PageHeader } from '../components/ui'
import { angka, INVOICE_STATUS, rupiah, SOURCES, STAGES, tanggal, WO_STAGES } from '../lib/format'
import { isLate, STAGE_CLS } from './WorkOrders'
import type { Invoice, Lead, SalesOrder, WorkOrder } from '../lib/types'

interface Hpp { sales_order_id: string; total_hpp: number }
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const ym = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`
const short = (n: number) => n >= 1e6 ? `${angka(Math.round(n / 1e5) / 10)} jt` : n >= 1e3 ? `${angka(Math.round(n / 1e3))} rb` : angka(n)

function Panel({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-6 ${className ?? ''}`}>
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Kpi({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }) {
  return (
    <div className={`card p-5 ${accent ? 'brand-gradient border-transparent text-white' : ''}`}>
      <div className={`text-xs font-semibold ${accent ? 'text-white/70' : 'text-slate-500'}`}>{label}</div>
      <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className={`mt-1 text-xs ${accent ? 'text-white/80' : 'text-slate-500'}`}>{sub}</div>}
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const [leads, setLeads] = useState<Lead[]>([])
  const [sos, setSos] = useState<SalesOrder[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [wos, setWos] = useState<WorkOrder[]>([])
  const [hpp, setHpp] = useState<Hpp[]>([])
  const [loading, setLoading] = useState(true)
  const [fin, setFin] = useState<{ months: MonthRow[]; cash: number; receivable: number; inventory: number } | null>(null)

  useEffect(() => {
    if (isOwner(user)) {
      Promise.all([monthlyProfit(6), balances(null, null)]).then(([m, b]) => {
        const s = (f: (c: string) => boolean) => b.filter((x) => f(x.code)).reduce((a, x) => a + x.balance, 0)
        setFin({ months: m, cash: s((c) => c.startsWith('1-11') || c.startsWith('1-12')), receivable: s((c) => c === '1-1300'), inventory: s((c) => c === '1-1400') })
      }).catch(() => {})
    }
    Promise.all([
      supabase.from('leads').select('*'),
      supabase.from('sales_orders').select('*, contacts(name, organization_name)').neq('status', 'cancelled'),
      supabase.from('invoices').select('*, sales_orders(so_number, contact_id, contacts(name, organization_name))').order('due_date'),
      supabase.from('work_orders').select('*, sales_orders(so_number, event_date, total, contacts(name, organization_name))'),
      supabase.from('v_sales_order_hpp').select('sales_order_id, total_hpp'),
    ]).then(([l, s, i, w, h]) => {
      setLeads((l.data as Lead[]) ?? [])
      setSos((s.data as SalesOrder[]) ?? [])
      setInvoices((i.data as Invoice[]) ?? [])
      setWos((w.data as WorkOrder[]) ?? [])
      setHpp((h.data as Hpp[]) ?? [])
      setLoading(false)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const now = new Date()
  const todayStr = now.toISOString().slice(0, 10)

  const months = useMemo(() => {
    const out: { key: string; label: string; total: number; count: number }[] = []
    for (let k = 5; k >= 0; k--) {
      const d = new Date(now.getFullYear(), now.getMonth() - k, 1)
      out.push({ key: ym(d), label: `${BULAN[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, total: 0, count: 0 })
    }
    for (const s of sos) {
      const m = out.find((x) => x.key === ym(new Date(s.created_at)))
      if (m) { m.total += Number(s.total); m.count++ }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sos])

  const thisMonth = months[5]
  const lastMonth = months[4]
  const growth = lastMonth.total ? ((thisMonth.total - lastMonth.total) / lastMonth.total) * 100 : null
  const maxMonth = Math.max(...months.map((m) => m.total), 1)

  const openInv = invoices.filter((i) => i.status !== 'paid')
  const outstanding = openInv.reduce((a, i) => a + Number(i.amount) - Number(i.amount_paid), 0)
  const overdue = openInv.filter((i) => i.due_date && i.due_date < todayStr)
  const overdueAmt = overdue.reduce((a, i) => a + Number(i.amount) - Number(i.amount_paid), 0)

  const closed = leads.filter((l) => l.stage === 'won' || l.stage === 'lost')
  const won = leads.filter((l) => l.stage === 'won').length
  const winRate = closed.length ? (won / closed.length) * 100 : 0

  const activeWo = wos.filter((w) => w.stage !== 'selesai')
  const lateWo = wos.filter(isLate)
  const readyNoWo = sos.filter((s) => s.dp_reconciled && !wos.some((w) => w.sales_order_id === s.id))

  const sources = SOURCES.map((s) => {
    const ls = leads.filter((l) => l.source === s.key)
    return { ...s, total: ls.length, won: ls.filter((l) => l.stage === 'won').length }
  }).sort((a, b) => b.total - a.total)
  const maxSource = Math.max(...sources.map((s) => s.total), 1)

  const margins = sos
    .map((s) => {
      const cost = Number(hpp.find((h) => h.sales_order_id === s.id)?.total_hpp ?? 0)
      return { so: s, cost, margin: Number(s.total) - cost }
    })
    .filter((m) => m.cost > 0)
    .sort((a, b) => +new Date(b.so.created_at) - +new Date(a.so.created_at))
    .slice(0, 8)
  const totalRev = margins.reduce((a, m) => a + Number(m.so.total), 0)
  const totalCost = margins.reduce((a, m) => a + m.cost, 0)

  return (
    <div>
      <PageHeader title={`Halo, ${user?.full_name ?? ''}`} subtitle={`Ringkasan bisnis per ${tanggal(now.toISOString())}${loading ? ' · memuat…' : ''}`} />

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi accent label="Penjualan bulan ini" value={rupiah(thisMonth.total)}
          sub={growth === null ? `${thisMonth.count} sales order` : <span className="inline-flex items-center gap-1">
            {growth >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{angka(Math.abs(growth))}% dari bulan lalu · {thisMonth.count} SO</span>} />
        <Kpi label="Piutang belum dibayar" value={rupiah(outstanding)} sub={overdue.length ? `${overdue.length} invoice lewat jatuh tempo (${rupiah(overdueAmt)})` : `${openInv.length} invoice terbuka`} />
        <Kpi label="Win rate lead" value={`${angka(winRate)}%`} sub={`${won} won dari ${closed.length} lead yang sudah closing`} />
        <Kpi label="Work Order aktif" value={activeWo.length} sub={lateWo.length ? `${lateWo.length} terlambat dari target` : `${readyNoWo.length} SO siap produksi belum dibuat WO`} />
      </div>

      {fin && (() => {
        const cur = fin.months[fin.months.length - 1]
        return (
          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <Panel title="Keuangan bulan ini" action={<Link to="/keuangan/laba-rugi" className="text-sm text-brand">Laba Rugi →</Link>}>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Pendapatan</span><span>{rupiah(cur?.revenue)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">HPP</span><span>{rupiah(cur?.cogs)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Beban operasional</span><span>{rupiah(cur?.expense)}</span></div>
                <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold"><span>Laba bersih</span><span>{rupiah(cur?.net)}</span></div>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-xs">
                <Link to="/keuangan/kas" className="hover:text-brand"><div className="text-slate-500">Kas & bank</div><div className="mt-1 text-sm font-semibold">{short(fin.cash)}</div></Link>
                <Link to="/keuangan/neraca" className="hover:text-brand"><div className="text-slate-500">Piutang</div><div className="mt-1 text-sm font-semibold">{short(fin.receivable)}</div></Link>
                <Link to="/produk" className="hover:text-brand"><div className="text-slate-500">Persediaan</div><div className="mt-1 text-sm font-semibold">{short(fin.inventory)}</div></Link>
              </div>
            </Panel>
            <Panel title="Laba bersih 6 bulan" className="xl:col-span-2" action={<Link to="/keuangan/neraca" className="text-sm text-brand">Neraca →</Link>}>
              <NetChart months={fin.months} />
            </Panel>
          </div>
        )
      })()}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Penjualan 6 bulan terakhir" className="xl:col-span-2" action={<Link to="/sales-order" className="text-sm text-brand">Sales Order →</Link>}>
          <div className="flex h-56 items-end gap-3 border-b border-slate-200 pb-0">
            {months.map((m, i) => (
              <div key={m.key} className="group relative flex h-full flex-1 flex-col justify-end">
                <div className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-white group-hover:block">
                  {m.label}: {rupiah(m.total)} · {m.count} SO
                </div>
                {i === 5 && m.total > 0 && <div className="mb-1 text-center text-xs font-semibold">{short(m.total)}</div>}
                <div className={`mx-auto w-full max-w-14 rounded-t-[4px] transition ${i === 5 ? 'bg-brand' : 'bg-brand-40 group-hover:bg-brand-60'}`}
                  style={{ height: `${Math.max((m.total / maxMonth) * 100, m.total ? 2 : 0)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-3">
            {months.map((m) => <div key={m.key} className="flex-1 text-center text-xs text-slate-500">{m.label}</div>)}
          </div>
        </Panel>

        <Panel title="Funnel lead" action={<Link to="/leads" className="text-sm text-brand">Lead →</Link>}>
          <div className="space-y-3">
            {STAGES.map((s) => {
              const n = leads.filter((l) => l.stage === s.key).length
              const pct = leads.length ? (n / leads.length) * 100 : 0
              return (
                <div key={s.key} title={`${s.label}: ${n} lead`}>
                  <div className="mb-1 flex justify-between text-sm"><span>{s.label}</span><span className="font-semibold">{n} <span className="font-normal text-slate-400">· {angka(pct)}%</span></span></div>
                  <div className="h-2 rounded-full bg-slate-100">
                    <div className={`h-2 rounded-full ${s.key === 'won' ? 'bg-lime' : s.key === 'lost' ? 'bg-slate-400' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-4 text-xs text-slate-500">{leads.length} lead total</p>
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Sumber lead">
          <div className="space-y-3">
            {sources.map((s) => (
              <div key={s.key} title={`${s.label}: ${s.total} lead, ${s.won} won`}>
                <div className="mb-1 flex justify-between text-sm"><span>{s.label}</span><span className="font-semibold">{s.total} <span className="font-normal text-slate-400">· {s.won} won</span></span></div>
                <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand" style={{ width: `${(s.total / maxSource) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Status produksi" className="xl:col-span-2" action={<Link to="/work-order" className="text-sm text-brand">Work Order →</Link>}>
          <div className="mb-5 grid grid-cols-4 gap-3">
            {WO_STAGES.map((s, i) => (
              <div key={s.key} className="rounded-xl bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs text-slate-500"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-ink text-[9px] text-white">{i + 1}</span>{s.label}</div>
                <div className="mt-1 text-2xl font-semibold">{wos.filter((w) => w.stage === s.key).length}</div>
              </div>
            ))}
          </div>
          {lateWo.length > 0 ? (
            <div>
              <div className="mb-2 flex items-center gap-1 text-xs font-semibold"><AlertTriangle size={13} />Terlambat dari target</div>
              <div className="divide-y divide-slate-100">
                {lateWo.slice(0, 5).map((w) => (
                  <Link key={w.id} to={`/work-order/${w.id}`} className="flex items-center justify-between py-2 text-sm hover:text-brand">
                    <span><span className="font-semibold">{w.wo_number}</span> · {w.sales_orders?.contacts?.organization_name || w.sales_orders?.contacts?.name}</span>
                    <span className="flex items-center gap-2 text-xs">target {tanggal(w.target_date)}<Badge cls={STAGE_CLS[w.stage]}>{WO_STAGES.find((x) => x.key === w.stage)?.label}</Badge></span>
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Tidak ada WO yang terlambat.{readyNoWo.length > 0 && <> {readyNoWo.length} SO sudah DP lunas dan menunggu dibuatkan WO.</>}</p>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="HPP & margin per Sales Order">
          {margins.length === 0 ? <p className="text-sm text-slate-500">Margin muncul setelah bahan baku dicatat di Work Order.</p> : (
            <>
              <table className="w-full">
                <thead><tr className="border-b border-slate-100"><th className="th px-0">SO</th><th className="th text-right">Nilai</th><th className="th text-right">HPP</th><th className="th px-0 text-right">Margin</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {margins.map((m) => (
                    <tr key={m.so.id}>
                      <td className="py-2.5 text-sm"><Link className="font-semibold hover:text-brand" to={`/sales-order/${m.so.id}`}>{m.so.so_number}</Link><div className="text-xs text-slate-500">{m.so.contacts?.organization_name || m.so.contacts?.name}</div></td>
                      <td className="td text-right">{rupiah(m.so.total)}</td>
                      <td className="td text-right">{rupiah(m.cost)}</td>
                      <td className="py-2.5 text-right text-sm font-semibold">{rupiah(m.margin)}<div className="text-xs font-normal text-slate-500">{Number(m.so.total) ? angka((m.margin / Number(m.so.total)) * 100) : 0}%</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-sm font-semibold">
                <span>Rata-rata margin</span><span>{totalRev ? angka(((totalRev - totalCost) / totalRev) * 100) : 0}%</span>
              </div>
            </>
          )}
        </Panel>

        <Panel title="Tagihan yang harus ditagih" action={<Link to="/invoice" className="text-sm text-brand">Invoice →</Link>}>
          {openInv.length === 0 && <p className="text-sm text-slate-500">Tidak ada invoice terbuka.</p>}
          <div className="divide-y divide-slate-100">
            {openInv.slice(0, 7).map((i) => (
              <Link key={i.id} to={`/invoice/${i.id}`} className="flex items-center justify-between py-2.5 text-sm hover:text-brand">
                <div>
                  <div className="font-semibold">{i.invoice_number}</div>
                  <div className={`text-xs ${i.due_date && i.due_date < todayStr ? 'font-semibold text-brand' : 'text-slate-500'}`}>
                    {i.sales_orders?.contacts?.organization_name || i.sales_orders?.contacts?.name} · jatuh tempo {tanggal(i.due_date)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-semibold">{rupiah(Number(i.amount) - Number(i.amount_paid))}</div>
                  <Badge cls={INVOICE_STATUS[i.status].cls}>{INVOICE_STATUS[i.status].label}</Badge>
                </div>
              </Link>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  )
}
