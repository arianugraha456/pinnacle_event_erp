import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Badge, Empty, ListToolbar, matches, PageHeader } from '../components/ui'
import { PeriodFilter } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { rupiah, tanggal } from '../lib/format'
import type { SalesOrder } from '../lib/types'
import { CreateOrderModal } from '../components/CreateOrder'
import { useAuth, can } from '../lib/auth'

export const SO_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  confirmed: { label: 'Dikonfirmasi', cls: 'bg-brand-20 text-brand' },
  cancelled: { label: 'Batal', cls: 'bg-night text-white' },
}

/** where an order stands, from the Sales Order alone */
export function soStage(r: Pick<SalesOrder, 'status' | 'production_ready' | 'release_status' | 'delivered_at' | 'received_at'>) {
  if (r.status === 'cancelled') return { key: 'batal', label: 'Batal', cls: 'bg-night text-white' }
  if (r.status === 'draft') return { key: 'draft', label: 'Draft · menunggu persetujuan', cls: 'bg-slate-100 text-slate-600' }
  if (r.received_at) return { key: 'selesai', label: 'Order Selesai', cls: 'bg-lime text-ink' }
  if (r.delivered_at) return { key: 'kirim', label: 'Dikirim · menunggu diterima', cls: 'bg-night text-lime' }
  if (!r.production_ready) return { key: 'izin', label: r.release_status === 'requested' ? 'Menunggu Persetujuan Owner' : 'Menunggu DP', cls: 'bg-amber-100 text-amber-900' }
  return { key: 'proses', label: 'Produksi / siap diserahkan', cls: 'bg-brand-20 text-brand' }
}

export default function SalesOrders() {
  const { user } = useAuth()
  const [creating, setCreating] = useState(false)
  const [rows, setRows] = useState<SalesOrder[]>([])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [basis, setBasis] = useState('so')
  useEffect(() => {
    supabase.from('sales_orders').select('*, contacts(name, organization_name)').order('created_at', { ascending: false })
      .then(({ data }) => setRows((data as SalesOrder[]) ?? []))
  }, [])
  const shown = useMemo(() => rows.filter((r) => {
    if (filter && soStage(r).key !== filter) return false
    if (!inPeriod(basis === 'event' ? r.event_date : basis === 'kirim' ? r.delivered_at : r.created_at, period)) return false
    return matches(q, r.so_number, r.contacts?.organization_name, r.contacts?.name)
  }), [rows, q, filter, period, basis])

  return (
    <div>
      <PageHeader title="Sales Order" subtitle="Draft SO dibuat dari Opportunity, Customer atau quotation. Setelah pelanggan menyetujui pesanan & desain, invoice DP dan Work Order terbit otomatis."
        actions={can(user, 'sales-order', 2) && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ Buat Order</button>} />
      <CreateOrderModal open={creating} onClose={() => setCreating(false)} />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. SO, customer, kontak…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('sales-order', 'Sales Order', [
          { header: 'No. SO', value: (r) => r.so_number },
          { header: 'Customer', value: (r) => r.contacts?.organization_name || r.contacts?.name, width: 32 },
          { header: 'Kontak', value: (r) => r.contacts?.name },
          { header: 'Tanggal', value: (r) => r.created_at, type: 'date' },
          { header: 'Tanggal event', value: (r) => r.event_date, type: 'date' },
          { header: 'Total', value: (r) => r.total, type: 'money' },
          { header: 'DP', value: (r) => (r.dp_type === 'none' ? 'Tanpa DP' : r.dp_reconciled ? 'Lunas' : r.production_ready ? 'Diizinkan mulai' : 'Menunggu') },
          { header: 'Tahap', value: (r) => soStage(r).label, width: 26 },
          { header: 'Tanggal kirim', value: (r) => r.delivered_at, type: 'date' },
          { header: 'Status', value: (r) => SO_STATUS[r.status].label },
        ], shown, 'Daftar Sales Order')}
        onReset={filter || period.preset ? () => { setFilter(''); setPeriod(ALL_TIME) } : undefined}>
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter status">
          <option value="">Semua status</option>
          <option value="draft">Draft</option>
          <option value="izin">Menunggu Izin Produksi</option>
          <option value="proses">Produksi / siap diserahkan</option>
          <option value="kirim">Dikirim, menunggu diterima</option>
          <option value="selesai">Order Selesai</option>
          <option value="batal">Batal</option>
        </select>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis} bases={[['so', 'Tgl SO'], ['event', 'Tgl event'], ['kirim', 'Tgl kirim']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. SO</th><th className="th">Customer</th><th className="th">Tanggal</th><th className="th">Event</th>
            <th className="th text-right">Total</th><th className="th">DP</th><th className="th">Tahap</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/sales-order/${r.id}`}>{r.so_number}</Link></td>
                <td className="td">{r.contacts?.organization_name || r.contacts?.name}</td>
                <td className="td">{tanggal(r.created_at)}</td>
                <td className="td">{tanggal(r.event_date)}</td>
                <td className="td text-right font-medium">{rupiah(r.total)}</td>
                <td className="td">{r.dp_type === 'none' ? <Badge cls="bg-brand-20 text-brand">Tanpa DP</Badge> : r.dp_reconciled ? <Badge cls="bg-lime text-ink">DP Lunas</Badge> : r.release_status === 'approved' ? <Badge cls="bg-brand-20 text-brand">Diizinkan Owner</Badge> : <Badge cls="bg-slate-100 text-ink">Belum lunas</Badge>}</td>
                <td className="td"><Badge cls={soStage(r).cls}>{soStage(r).label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada Sales Order. Klik "Buat Order" atau buat dari lead.</Empty>}
        {rows.length > 0 && shown.length === 0 && <Empty>Tidak ada SO yang cocok dengan pencarian.</Empty>}
      </div>
    </div>
  )
}
