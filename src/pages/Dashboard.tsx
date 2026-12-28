import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { balances, iso, monthlyProfit, type MonthRow } from '../lib/finance'
import { loadCapacity, statusOf, summary, type CapacityData } from '../lib/capacity'
import { NetChart } from './ProfitLoss'
import { avgMonthlyOpex, flowItems, inflow, loadCashData, monthlyFlow, outflow, projection, signedRp, sumOf, type CashData } from '../lib/cashflow'
import { FlowChart } from '../components/CashFlow'
import { Badge, PageHeader } from '../components/ui'
import { backupDue, lastBackupAt } from '../lib/backup'
import { angka, INVOICE_STATUS, isOpenLead, rupiah, SOURCES, STAGES, tanggal, WO_STAGES } from '../lib/format'
import { leadHealth } from '../lib/leadSla'
import { isLate, STAGE_CLS } from './WorkOrders'
import type { Invoice, Lead, Product, PurchaseOrder, SalesOrder, WorkOrder } from '../lib/types'

interface Hpp { sales_order_id: string; material_cost: number; maklun_cost: number; goods_cost: number; total_hpp: number; po_open: number }
type SoFull = SalesOrder & { sales_order_items: { line_total: number; products: { product_type: string } | null }[] }
interface OpenQuote { id: string; total: number; status: string }

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const ym = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`
const short = (n: number) => Math.abs(n) >= 1e6 ? `${angka(Math.round(n / 1e5) / 10)} jt` : Math.abs(n) >= 1e3 ? `${angka(Math.round(n / 1e3))} rb` : angka(n)
const cust = (c?: { name: string; organization_name: string | null } | null) => c?.organization_name || c?.name || ''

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

function Kpi({ label, value, sub, accent, to }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; to?: string }) {
  const body = (
    <div className={`card h-full p-5 ${accent ? 'brand-gradient border-transparent text-white' : ''} ${to ? 'transition hover:border-brand' : ''}`}>
      <div className={`text-xs font-semibold ${accent ? 'text-white/70' : 'text-slate-500'}`}>{label}</div>
      <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className={`mt-1 text-xs ${accent ? 'text-white/80' : 'text-slate-500'}`}>{sub}</div>}
    </div>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

const more = (to: string, label: string) => <Link to={to} className="text-sm text-brand">{label} →</Link>

export default function Dashboard() {
  const { user } = useAuth()
  const seeFin = can(user, ['keuangan/laba-rugi', 'keuangan/neraca'])
  const seeCash = can(user, ['keuangan/mutasi', 'keuangan/kas'])
  const [leads, setLeads] = useState<Lead[]>([])
  const [sos, setSos] = useState<SoFull[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [wos, setWos] = useState<WorkOrder[]>([])
  const [hpp, setHpp] = useState<Hpp[]>([])
  const [pos, setPos] = useState<PurchaseOrder[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [quotes, setQuotes] = useState<OpenQuote[]>([])
  const [cap, setCap] = useState<CapacityData | null>(null)
  const [loading, setLoading] = useState(true)
  const [idleDays, setIdleDays] = useState(3)
  const [openCards, setOpenCards] = useState({ n: 0, amt: 0 })
  const [fin, setFin] = useState<{ months: MonthRow[]; cash: number; inventory: number } | null>(null)
  const [cd, setCd] = useState<CashData | null>(null)
  const [backupLate, setBackupLate] = useState(false)
  useEffect(() => { if (can(user, 'backup')) lastBackupAt().then((d) => setBackupLate(backupDue(d))).catch(() => {}) }, [user])
  useEffect(() => { if (seeCash) loadCashData().then(setCd).catch(() => {}) }, [seeCash])
  const cf = useMemo(() => {
    if (!cd) return null
    const n = new Date()
    const items = flowItems(cd, iso(new Date(n.getFullYear(), n.getMonth(), 1)), iso(new Date(n.getFullYear(), n.getMonth() + 1, 0)))
    const months = monthlyFlow(cd, 6)
    const b = projection(cd, avgMonthlyOpex(monthlyFlow(cd, 4), cd))
    return { items, months, b30: b[1], low: b.find((x) => x.balance < 0) }
  }, [cd])

  useEffect(() => {
    if (can(user, 'keuangan/mutasi')) supabase.from('v_cash_transactions').select('remaining').gt('remaining', 0)
      .then(({ data }) => setOpenCards({ n: data?.length ?? 0, amt: (data ?? []).reduce((a, r) => a + Number(r.remaining), 0) }))
    if (seeFin) {
      Promise.all([monthlyProfit(6), balances(null, null)]).then(([m, b]) => {
        const s = (f: (c: string) => boolean) => b.filter((x) => f(x.code)).reduce((a, x) => a + x.balance, 0)
        setFin({ months: m, cash: s((c) => c.startsWith('1-11') || c.startsWith('1-12')), inventory: s((c) => c.startsWith('1-14')) })
      }).catch(() => {})
    }
    loadCapacity().then(setCap).catch(() => {})
    supabase.from('app_settings').select('value').eq('key', 'lead_idle_days').maybeSingle().then(({ data }) => data && setIdleDays(Number(data.value)))
    Promise.all([
      supabase.from('leads').select('*'),
      supabase.from('sales_orders').select('*, contacts(name, organization_name), sales_order_items(line_total, products(product_type))').neq('status', 'cancelled'),
      supabase.from('invoices').select('*, sales_orders(so_number, contact_id, contacts(name, organization_name))').order('due_date'),
      supabase.from('work_orders').select('*, sales_orders(so_number, event_date, total, contacts(name, organization_name))'),
      supabase.from('v_sales_order_hpp').select('*'),
      supabase.from('purchase_orders').select('*, contacts(name, organization_name), sales_orders(so_number)').neq('status', 'cancelled'),
      supabase.from('products').select('*'),
      supabase.from('quotations').select('id, total, status').in('status', ['draft', 'sent']),
    ]).then(([l, s, i, w, h, p, pr, q]) => {
      setLeads((l.data as Lead[]) ?? [])
      setSos((s.data as SoFull[]) ?? [])
      setInvoices((i.data as Invoice[]) ?? [])
      setWos((w.data as WorkOrder[]) ?? [])
      setHpp(((h.data as Hpp[]) ?? []).map((x) => ({ ...x, material_cost: Number(x.material_cost), maklun_cost: Number(x.maklun_cost), goods_cost: Number(x.goods_cost), total_hpp: Number(x.total_hpp) })))
      setPos((p.data as PurchaseOrder[]) ?? [])
      setProducts((pr.data as Product[]) ?? [])
      setQuotes((q.data as OpenQuote[]) ?? [])
      setLoading(false)
    })
  }, [user, seeFin])

  const now = new Date()
  const todayStr = iso(now)

  // sales per month, split lanyard (made in-house) vs maklun
  const months = useMemo(() => {
    const out: { key: string; label: string; total: number; lanyard: number; maklun: number; count: number }[] = []
    for (let k = 5; k >= 0; k--) {
      const d = new Date(now.getFullYear(), now.getMonth() - k, 1)
      out.push({ key: ym(d), label: `${BULAN[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, total: 0, lanyard: 0, maklun: 0, count: 0 })
    }
    for (const s of sos) {
      if (s.status === 'draft') continue
      const m = out.find((x) => x.key === ym(new Date(s.confirmed_at ?? s.created_at)))
      if (!m) continue
      m.total += Number(s.total)
      m.count++
      for (const it of s.sales_order_items ?? []) {
        if (it.products?.product_type === 'manufactured') m.lanyard += Number(it.line_total)
        else m.maklun += Number(it.line_total)
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sos])

  const thisMonth = months[5]
  const lastMonth = months[4]
  const growth = lastMonth.total ? ((thisMonth.total - lastMonth.total) / lastMonth.total) * 100 : null
  const maxMonth = Math.max(...months.map((m) => m.lanyard + m.maklun), 1)

  const openInv = invoices.filter((i) => i.status !== 'paid')
  const outstanding = openInv.reduce((a, i) => a + Number(i.amount) - Number(i.amount_paid), 0)
  const overdue = openInv.filter((i) => i.due_date && i.due_date < todayStr)
  const overdueAmt = overdue.reduce((a, i) => a + Number(i.amount) - Number(i.amount_paid), 0)

  const closed = leads.filter((l) => l.stage === 'won' || l.stage === 'lost')
  const won = leads.filter((l) => l.stage === 'won').length
  const winRate = closed.length ? (won / closed.length) * 100 : 0
  const pipeline = quotes.reduce((a, q) => a + Number(q.total), 0)

  const lateWo = wos.filter(isLate)
  const woOf = (soId: string) => wos.find((w) => w.sales_order_id === soId)
  const hasLanyard = (s: SoFull) => (s.sales_order_items ?? []).some((i) => i.products?.product_type === 'manufactured')
  const openProjectPo = pos.filter((p) => p.kind === 'project' && (p.status === 'draft' || p.status === 'ordered'))
  const confirmed = sos.filter((s) => s.status === 'confirmed')
  const drafts = sos.filter((s) => s.status === 'draft')
  const waitingDp = confirmed.filter((s) => !s.production_ready && !s.delivered_at && s.release_status !== 'requested')
  const releaseReq = confirmed.filter((s) => !s.production_ready && s.release_status === 'requested')
  const readyNoWo = confirmed.filter((s) => !s.delivered_at && hasLanyard(s) && !woOf(s.id))
  const inQc = wos.filter((w) => w.stage === 'qc')
  const invOf = (soId: string) => invoices.filter((i) => i.sales_order_id === soId)
  const fullyPaid = (s: SoFull) => invOf(s.id).reduce((a, i) => a + Number(i.amount), 0) >= Number(s.total) && invOf(s.id).every((i) => i.status === 'paid')
  const goodsReady = (s: SoFull) => s.production_ready && !s.delivered_at
    && (!hasLanyard(s) || (wos.some((w) => w.sales_order_id === s.id) && wos.filter((w) => w.sales_order_id === s.id).every((w) => w.stage === 'selesai')))
    && !openProjectPo.some((p) => p.sales_order_id === s.id)
  const unpaidReady = confirmed.filter((s) => goodsReady(s) && !fullyPaid(s))
  const followPending = confirmed.filter((s) => s.is_partnership && s.follow_required && !s.follow_verified_at && !s.delivered_at)
  const readyToShip = confirmed.filter((s) => goodsReady(s) && fullyPaid(s) && !(s.is_partnership && s.follow_required && !s.follow_verified_at))
  const inTransit = confirmed.filter((s) => s.delivered_at && !s.received_at)
  const contentOpen = confirmed.filter((s) => s.is_partnership && s.content_required && s.received_at && !s.content_done_at)
  const contentLate = contentOpen.filter((s) => s.content_due && s.content_due < todayStr).length
  const lowStock = products.filter((p) => p.product_type !== 'manufactured' && Number(p.reorder_point) > 0 && Number(p.current_stock) <= Number(p.reorder_point))
  const unpaidPo = pos.filter((p) => p.status === 'received' && !p.paid_at)
  const payable = unpaidPo.reduce((a, p) => a + Number(p.total), 0)

  const capView = useMemo(() => (cap ? summary(cap, 10) : null), [cap])

  const sources = SOURCES.map((s) => {
    const ls = leads.filter((l) => l.source === s.key)
    return { ...s, total: ls.length, won: ls.filter((l) => l.stage === 'won').length }
  }).sort((a, b) => b.total - a.total)
  const maxSource = Math.max(...sources.map((s) => s.total), 1)

  // project profitability: HPP = WO material + project PO (maklun) + goods issued from stock
  const projects = sos
    .map((s) => {
      const h = hpp.find((x) => x.sales_order_id === s.id)
      const cost = h?.total_hpp ?? 0
      return { so: s, h, cost, margin: Number(s.total) - cost, pct: Number(s.total) ? ((Number(s.total) - cost) / Number(s.total)) * 100 : 0 }
    })
    .filter((m) => m.cost > 0)
  const recentProjects = [...projects].sort((a, b) => +new Date(b.so.created_at) - +new Date(a.so.created_at)).slice(0, 8)
  const delivered = projects.filter((p) => p.so.delivered_at)
  const delRev = delivered.reduce((a, m) => a + Number(m.so.total), 0)
  const delCost = delivered.reduce((a, m) => a + m.cost, 0)
  const delMat = delivered.reduce((a, m) => a + (m.h?.material_cost ?? 0), 0)
  const delMak = delivered.reduce((a, m) => a + (m.h?.maklun_cost ?? 0) + (m.h?.goods_cost ?? 0), 0)
  const lowMargin = projects.filter((p) => p.pct < 40).length

  const customers = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>()
    for (const s of sos) {
      if (s.status === 'draft') continue
      const k = s.contact_id
      const e = map.get(k) ?? { name: cust(s.contacts), total: 0, count: 0 }
      e.total += Number(s.total); e.count++
      map.set(k, e)
    }
    return [...map.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.total - a.total).slice(0, 6)
  }, [sos])
  const maxCust = Math.max(...customers.map((c) => c.total), 1)

  const leadHs = leads.filter((l) => isOpenLead(l.stage)).map((l) => leadHealth(l, idleDays))
  const leadOver = leadHs.filter((h) => h.status === 'over').length
  const leadFollow = leadHs.filter((h) => h.followUpDue).length
  const leadIdle = leadHs.filter((h) => h.idleOver).length
  const actions = [
    { n: leadHs.filter((h) => h.needsAction).length, label: 'Lead perlu ditindaklanjuti', sub: [leadOver && `${leadOver} lewat SLA`, leadFollow && `${leadFollow} jatuh tempo`, leadIdle && `${leadIdle} tanpa update`].filter(Boolean).join(' · '), to: '/leads?f=action' },
    { n: overdue.length, label: 'Invoice lewat jatuh tempo', sub: rupiah(overdueAmt), to: '/invoice' },
    { n: drafts.length, label: 'Draft SO menunggu persetujuan pelanggan', sub: 'cek pesanan & desain final, lalu konfirmasi', to: '/sales-order' },
    ...(can(user, 'izin-produksi') ? [{ n: releaseReq.length, label: 'Permohonan produksi tanpa DP', sub: 'menunggu keputusan Owner', to: '/sales-order' }] : []),
    { n: waitingDp.length, label: 'Menunggu Izin Produksi · Menunggu DP', sub: 'follow up DP ke pelanggan', to: '/sales-order' },
    { n: readyNoWo.length, label: 'SO dikonfirmasi, belum ada WO', sub: 'buat Work Order', to: '/work-order?new=1' },
    { n: inQc.length, label: 'WO di QC & Packing', sub: 'isi hasil QC', to: '/work-order' },
    { n: lateWo.length, label: 'Work Order terlambat', sub: 'lewat target selesai', to: '/work-order' },
    { n: openProjectPo.length, label: 'PO maklun belum diterima', sub: rupiah(openProjectPo.reduce((a, p) => a + Number(p.total), 0)), to: '/purchase-order' },
    { n: unpaidReady.length, label: 'Produk jadi, belum lunas', sub: 'tagih sisa pembayaran; penyerahan ditahan', to: '/sales-order' },
    { n: followPending.length, label: 'Partnership: follow belum dicek', sub: 'wajib sebelum serah terima', to: '/sales-order' },
    { n: readyToShip.length, label: 'Pesanan siap diserahkan', sub: 'lunas & produk jadi', to: '/sales-order' },
    { n: inTransit.length, label: 'Dikirim, menunggu konfirmasi diterima', sub: 'catat penerima & bukti', to: '/sales-order' },
    { n: contentOpen.length, label: 'Partnership: konten belum tayang', sub: contentLate ? `${contentLate} lewat batas` : 'ingatkan PIC partnership', to: '/sales-order' },
    { n: lowStock.length, label: 'Stok di bawah titik pesan ulang', sub: lowStock.slice(0, 2).map((p) => p.name).join(', '), to: '/produk' },
    ...(can(user, 'keuangan/mutasi') ? [{ n: unpaidPo.length, label: 'Utang supplier belum dibayar', sub: rupiah(payable), to: '/purchase-order' }] : []),
    ...(can(user, 'keuangan/mutasi') ? [{ n: openCards.n, label: 'Mutasi bank belum dicocokkan', sub: rupiah(openCards.amt), to: '/keuangan/mutasi' }] : []),
    ...(capView && capView.unassigned ? [{ n: capView.unassigned, label: 'WO belum ada PIC', sub: 'tentukan di Kapasitas & Tim', to: '/kapasitas' }] : []),
  ].filter((a) => a.n > 0)

  const capStatus = capView ? statusOf(capView.util) : null

  return (
    <div>
      <PageHeader title={`Halo, ${user?.full_name ?? ''}`} subtitle={`Ringkasan bisnis per ${tanggal(now.toISOString())}${loading ? ' · memuat…' : ''}`} />
      {backupLate && (
        <Link to="/pengaturan/backup" className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
          <span className="font-semibold">Pengingat backup:</span> sudah lebih dari 30 hari (atau belum pernah) backup data. Klik untuk mengunduh backup sekarang.
        </Link>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi accent label="Penjualan bulan ini" value={rupiah(thisMonth.total)}
          sub={growth === null ? `${thisMonth.count} sales order` : <span className="inline-flex items-center gap-1">
            {growth >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{angka(Math.abs(growth))}% dari bulan lalu · {thisMonth.count} SO</span>} />
        <Kpi to="/quotation" label="Penawaran terbuka" value={rupiah(pipeline)} sub={`${quotes.length} quotation · win rate ${angka(winRate)}%`} />
        <Kpi to="/invoice" label="Tagihan belum dibayar" value={rupiah(outstanding)} sub={overdue.length ? `${overdue.length} lewat jatuh tempo (${rupiah(overdueAmt)})` : `${openInv.length} invoice terbuka`} />
        <Kpi to="/kapasitas" label="Beban produksi 10 hari" value={capView ? <span className="flex items-center gap-2">{angka(Math.round(capView.util * 100))}%{capStatus && <Badge cls={capStatus.cls}>{capStatus.label}</Badge>}</span> : '-'}
          sub={capView ? `${angka(Math.round(capView.remaining))} pcs antre · ${angka(Math.round(capView.queueDays * 10) / 10)} hari kerja` : undefined} />
      </div>

      {fin && (() => {
        const cur = fin.months[fin.months.length - 1]
        const gm = cur?.revenue ? ((cur.revenue - cur.cogs) / cur.revenue) * 100 : 0
        return (
          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <Panel title="Keuangan bulan ini" action={more('/keuangan/laba-rugi', 'Laba Rugi')}>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Pendapatan (pesanan terkirim)</span><span>{rupiah(cur?.revenue)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">HPP (bahan + maklun)</span><span>{rupiah(cur?.cogs)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Margin kotor</span><span>{angka(gm)}%</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Beban operasional</span><span>{rupiah(cur?.expense)}</span></div>
                <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold"><span>Laba bersih</span><span>{rupiah(cur?.net)}</span></div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4 border-t border-slate-100 pt-4 text-xs">
                <Link to="/keuangan/kas" className="hover:text-brand"><div className="text-slate-500">Kas & bank</div><div className="mt-1 text-sm font-semibold">{short(fin.cash)}</div></Link>
                <Link to="/invoice" className="hover:text-brand"><div className="text-slate-500">Piutang</div><div className="mt-1 text-sm font-semibold">{short(outstanding)}</div></Link>
                <Link to="/purchase-order" className="hover:text-brand"><div className="text-slate-500">Utang supplier</div><div className="mt-1 text-sm font-semibold">{short(payable)}</div></Link>
                <Link to="/produk" className="hover:text-brand"><div className="text-slate-500">Persediaan</div><div className="mt-1 text-sm font-semibold">{short(fin.inventory)}</div></Link>
              </div>
            </Panel>
            <Panel title="Laba bersih 6 bulan" className="xl:col-span-2" action={more('/keuangan/neraca', 'Neraca')}>
              <NetChart months={fin.months} />
            </Panel>
          </div>
        )
      })()}

      {cf && cd && (
        <div className="mb-6 grid gap-6 xl:grid-cols-3">
          <Panel title="Arus kas bulan ini" action={more('/keuangan/kas', 'Laporan arus kas')}>
            <div className="text-xs text-slate-500">Saldo kas & bank sekarang</div>
            <div className={`mb-4 text-2xl font-semibold tracking-tight ${cd.cashNow < 0 ? 'text-amber-700' : ''}`}>{rupiah(cd.cashNow)}</div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Uang masuk</span><span>{rupiah(inflow(cf.items))}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Uang keluar</span><span>{rupiah(outflow(cf.items))}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Dari operasi</span><span>{signedRp(sumOf(cf.items, 'op'))}</span></div>
              <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold"><span>Arus kas bersih</span><span>{signedRp(sumOf(cf.items))}</span></div>
            </div>
            <Link to="/keuangan/kas" className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${cf.low ? 'bg-amber-50 text-amber-700' : 'bg-slate-50 text-slate-600'}`}>
              {cf.low ? <AlertTriangle size={14} className="mt-px shrink-0" /> : null}
              <span>{cf.low ? <>Proyeksi saldo <b>minus</b> pada {cf.low.label}. Cek proyeksi kas.</> : <>Proyeksi 30 hari: <b>{signedRp(cf.b30.balance)}</b> (tagihan masuk {rupiah(cf.b30.receipts)}, keluar {rupiah(cf.b30.payments + cf.b30.opex)})</>}</span>
            </Link>
          </Panel>
          <Panel title="Arus kas 6 bulan" className="xl:col-span-2" action={more('/keuangan/mutasi', 'Mutasi Bank')}>
            <FlowChart months={cf.months} height={180} />
          </Panel>
        </div>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Perlu tindakan" action={<span className="text-xs text-slate-500">{actions.length} hal</span>}>
          {actions.length === 0 ? <p className="text-sm text-slate-500">Semua beres. Tidak ada yang tertunda.</p> : (
            <div className="-mx-2 divide-y divide-slate-100">
              {actions.map((a) => (
                <Link key={a.label} to={a.to} className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-slate-50">
                  <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-night px-2 text-sm font-semibold text-lime">{a.n}</span>
                  <span className="flex-1"><span className="block text-sm font-medium">{a.label}</span>{a.sub && <span className="block text-xs text-slate-500">{a.sub}</span>}</span>
                  <ChevronRight size={16} className="text-slate-400" />
                </Link>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Penjualan 6 bulan · lanyard vs maklun" className="xl:col-span-2" action={more('/sales-order', 'Sales Order')}>
          <div className="mb-3 flex gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand" />Lanyard (produksi sendiri)</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-lime" />Maklun (gelang, ID card, pin, aksesoris)</span>
          </div>
          <div className="flex h-52 items-end gap-3 border-b border-slate-200">
            {months.map((m, i) => (
              <div key={m.key} className="group relative flex h-full flex-1 flex-col justify-end">
                <div className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-night px-2.5 py-1.5 text-xs text-white group-hover:block">
                  {m.label}: {rupiah(m.total)} · {m.count} SO<br />Lanyard {rupiah(m.lanyard)} · Maklun {rupiah(m.maklun)}
                </div>
                {i === 5 && m.total > 0 && <div className="mb-1 text-center text-xs font-semibold">{short(m.total)}</div>}
                <div className="mx-auto flex w-full max-w-14 flex-col justify-end" style={{ height: `${((m.lanyard + m.maklun) / maxMonth) * 100}%` }}>
                  <div className="w-full rounded-t-[4px] bg-lime" style={{ height: `${m.lanyard + m.maklun ? (m.maklun / (m.lanyard + m.maklun)) * 100 : 0}%` }} />
                  <div className={`w-full ${i === 5 ? 'bg-brand' : 'bg-brand-60'}`} style={{ height: `${m.lanyard + m.maklun ? (m.lanyard / (m.lanyard + m.maklun)) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-3">
            {months.map((m) => <div key={m.key} className="flex-1 text-center text-xs text-slate-500">{m.label}</div>)}
          </div>
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Profitabilitas proyek" className="xl:col-span-2" action={<span className="text-xs text-slate-500">HPP = bahan WO + PO maklun proyek + barang stok</span>}>
          {recentProjects.length === 0 ? <p className="text-sm text-slate-500">Margin muncul setelah bahan dicatat di WO atau PO proyek dibuat.</p> : (
            <>
              <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">Margin kotor proyek terkirim</div><div className="mt-1 text-lg font-semibold">{delRev ? angka(((delRev - delCost) / delRev) * 100) : 0}%</div></div>
                <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">HPP bahan baku</div><div className="mt-1 text-lg font-semibold">{short(delMat)}</div></div>
                <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">HPP maklun</div><div className="mt-1 text-lg font-semibold">{short(delMak)}</div></div>
                <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">Proyek margin &lt; 40%</div><div className="mt-1 text-lg font-semibold">{lowMargin}</div></div>
              </div>
              <table className="w-full">
                <thead><tr className="border-b border-slate-100">
                  <th className="th px-0">SO</th><th className="th text-right">Nilai</th><th className="th text-right">Bahan</th><th className="th text-right">Maklun</th><th className="th px-0 text-right">Margin</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {recentProjects.map((m) => (
                    <tr key={m.so.id}>
                      <td className="py-2.5 text-sm"><Link className="font-semibold hover:text-brand" to={`/sales-order/${m.so.id}`}>{m.so.so_number}</Link>
                        <div className="text-xs text-slate-500">{cust(m.so.contacts)} · {m.so.delivered_at ? 'final' : 'perkiraan'}</div></td>
                      <td className="td text-right">{rupiah(m.so.total)}</td>
                      <td className="td text-right">{rupiah(m.h?.material_cost)}</td>
                      <td className="td text-right">{rupiah((m.h?.maklun_cost ?? 0) + (m.h?.goods_cost ?? 0))}</td>
                      <td className="py-2.5 text-right text-sm font-semibold">{rupiah(m.margin)}<div className={`text-xs ${m.pct < 40 ? 'font-semibold text-brand' : 'font-normal text-slate-500'}`}>{angka(m.pct)}%</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Panel>

        <Panel title="Customer terbesar" action={<span className="text-xs text-slate-500">nilai SO</span>}>
          <div className="space-y-3">
            {customers.map((c) => (
              <div key={c.id}>
                <div className="mb-1 flex justify-between gap-2 text-sm"><span className="truncate">{c.name}</span><span className="whitespace-nowrap font-semibold">{short(c.total)} <span className="font-normal text-slate-400">· {c.count} SO</span></span></div>
                <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand" style={{ width: `${(c.total / maxCust) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Status produksi" className="xl:col-span-2" action={more('/kapasitas', 'Kapasitas & Tim')}>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            {WO_STAGES.map((s, i) => (
              <div key={s.key} className="rounded-xl bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs text-slate-500"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-night text-[9px] text-white">{i + 1}</span>{s.label}</div>
                <div className="mt-1 text-2xl font-semibold">{wos.filter((w) => w.stage === s.key).length}</div>
              </div>
            ))}
          </div>
          {capView && capStatus && (
            <div className="mb-5">
              <div className="mb-1 flex justify-between text-sm"><span>Beban 10 hari kerja ke depan</span><span className="font-semibold">{angka(Math.round(capView.util * 100))}% <Badge cls={capStatus.cls}>{capStatus.label}</Badge></span></div>
              <div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${capStatus.bar}`} style={{ width: `${Math.min(capView.util, 1) * 100}%` }} /></div>
              <div className="mt-1 text-xs text-slate-500">{capView.active} orang aktif · sisa {angka(Math.round(capView.remaining))} pcs · {angka(Math.round(capView.queueDays * 10) / 10)} hari kerja</div>
            </div>
          )}
          {lateWo.length > 0 ? (
            <div>
              <div className="mb-2 flex items-center gap-1 text-xs font-semibold"><AlertTriangle size={13} />Terlambat dari target</div>
              <div className="divide-y divide-slate-100">
                {lateWo.slice(0, 5).map((w) => (
                  <Link key={w.id} to={`/work-order/${w.id}`} className="flex items-center justify-between py-2 text-sm hover:text-brand">
                    <span><span className="font-semibold">{w.wo_number}</span> · {cust(w.sales_orders?.contacts)}</span>
                    <span className="flex items-center gap-2 text-xs">target {tanggal(w.target_date)}<Badge cls={STAGE_CLS[w.stage]}>{WO_STAGES.find((x) => x.key === w.stage)?.label}</Badge></span>
                  </Link>
                ))}
              </div>
            </div>
          ) : <p className="text-sm text-slate-500">Tidak ada WO yang terlambat.</p>}
        </Panel>

        <Panel title="Funnel lead" action={more('/leads', 'Lead')}>
          <div className="space-y-3">
            {STAGES.map((s) => {
              const n = leads.filter((l) => l.stage === s.key).length
              const p = leads.length ? (n / leads.length) * 100 : 0
              return (
                <div key={s.key} title={`${s.label}: ${n} lead`}>
                  <div className="mb-1 flex justify-between text-sm"><span>{s.label}</span><span className="font-semibold">{n} <span className="font-normal text-slate-400">· {angka(p)}%</span></span></div>
                  <div className="h-2 rounded-full bg-slate-100">
                    <div className={`h-2 rounded-full ${s.key === 'won' ? 'bg-lime' : s.key === 'lost' ? 'bg-slate-400' : 'bg-brand'}`} style={{ width: `${p}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-4 text-xs text-slate-500">{leads.length} lead total</p>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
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

        <Panel title="Tagihan yang harus ditagih" className="xl:col-span-2" action={more('/invoice', 'Invoice')}>
          {openInv.length === 0 && <p className="text-sm text-slate-500">Tidak ada invoice terbuka.</p>}
          <div className="divide-y divide-slate-100">
            {openInv.slice(0, 7).map((i) => (
              <Link key={i.id} to={`/invoice/${i.id}`} className="flex items-center justify-between py-2.5 text-sm hover:text-brand">
                <div>
                  <div className="font-semibold">{i.invoice_number}</div>
                  <div className={`text-xs ${i.due_date && i.due_date < todayStr ? 'font-semibold text-brand' : 'text-slate-500'}`}>
                    {cust(i.sales_orders?.contacts)} · jatuh tempo {tanggal(i.due_date)}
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
