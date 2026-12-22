import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Badge, Empty, ListToolbar, matches, PageHeader } from '../components/ui'
import { PeriodFilter } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { rupiah, tanggal } from '../lib/format'
import type { SalesOrder } from '../lib/types'

export const SO_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  confirmed: { label: 'Confirmed', cls: 'bg-brand-20 text-brand' },
  cancelled: { label: 'Batal', cls: 'bg-night text-white' },
}

export default function SalesOrders() {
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
    if (filter === 'dp' && (r.production_ready || r.delivered_at || r.status === 'cancelled')) return false
    if (filter === 'proses' && (!r.production_ready || r.delivered_at || r.status === 'cancelled')) return false
    if (filter === 'kirim' && !r.delivered_at) return false
    if (filter === 'batal' && r.status !== 'cancelled') return false
    if (!inPeriod(basis === 'event' ? r.event_date : basis === 'kirim' ? r.delivered_at : r.created_at, period)) return false
    return matches(q, r.so_number, r.contacts?.organization_name, r.contacts?.name)
  }), [rows, q, filter, period, basis])

  return (
    <div>
      <PageHeader title="Sales Order" subtitle="SO dibuat dari quotation yang diterima. Invoice DP terbit otomatis." />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. SO, customer, kontak…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('sales-order', 'Sales Order', [
          { header: 'No. SO', value: (r) => r.so_number },
          { header: 'Customer', value: (r) => r.contacts?.organization_name || r.contacts?.name, width: 32 },
          { header: 'Kontak', value: (r) => r.contacts?.name },
          { header: 'Tanggal', value: (r) => r.created_at, type: 'date' },
          { header: 'Tanggal event', value: (r) => r.event_date, type: 'date' },
          { header: 'Total', value: (r) => r.total, type: 'money' },
          { header: 'DP', value: (r) => (r.dp_type === 'none' ? 'Tanpa DP' : r.dp_reconciled ? 'Lunas' : r.production_ready ? 'Diizinkan mulai' : 'Menunggu') },
          { header: 'Pengiriman', value: (r) => (r.delivered_at ? 'Terkirim' : 'Belum') },
          { header: 'Tanggal kirim', value: (r) => r.delivered_at, type: 'date' },
          { header: 'Status', value: (r) => SO_STATUS[r.status].label },
        ], shown, 'Daftar Sales Order')}
        onReset={filter || period.preset ? () => { setFilter(''); setPeriod(ALL_TIME) } : undefined}>
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter status">
          <option value="">Semua status</option>
          <option value="dp">Menunggu DP</option>
          <option value="proses">DP lunas · belum dikirim</option>
          <option value="kirim">Sudah dikirim</option>
          <option value="batal">Batal</option>
        </select>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis} bases={[['so', 'Tgl SO'], ['event', 'Tgl event'], ['kirim', 'Tgl kirim']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. SO</th><th className="th">Customer</th><th className="th">Tanggal</th><th className="th">Event</th>
            <th className="th text-right">Total</th><th className="th">DP</th><th className="th">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/sales-order/${r.id}`}>{r.so_number}</Link></td>
                <td className="td">{r.contacts?.organization_name || r.contacts?.name}</td>
                <td className="td">{tanggal(r.created_at)}</td>
                <td className="td">{tanggal(r.event_date)}</td>
                <td className="td text-right font-medium">{rupiah(r.total)}</td>
                <td className="td">{r.dp_type === 'none' ? <Badge cls="bg-brand-20 text-brand">Tanpa DP</Badge> : r.dp_reconciled ? <Badge cls="bg-lime text-ink">DP Lunas</Badge> : r.production_ready ? <Badge cls="bg-brand-20 text-brand">Boleh mulai</Badge> : <Badge cls="bg-slate-100 text-ink">Menunggu DP</Badge>}</td>
                <td className="td"><Badge cls={SO_STATUS[r.status].cls}>{SO_STATUS[r.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada Sales Order. Terima quotation untuk membuat SO.</Empty>}
        {rows.length > 0 && shown.length === 0 && <Empty>Tidak ada SO yang cocok dengan pencarian.</Empty>}
      </div>
    </div>
  )
}
