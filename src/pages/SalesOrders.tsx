import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Badge, Empty, PageHeader } from '../components/ui'
import { rupiah, tanggal } from '../lib/format'
import type { SalesOrder } from '../lib/types'

export const SO_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  confirmed: { label: 'Confirmed', cls: 'bg-blue-50 text-brand' },
  cancelled: { label: 'Batal', cls: 'bg-red-50 text-red-600' },
}

export default function SalesOrders() {
  const [rows, setRows] = useState<SalesOrder[]>([])
  useEffect(() => {
    supabase.from('sales_orders').select('*, contacts(name, organization_name)').order('created_at', { ascending: false })
      .then(({ data }) => setRows((data as SalesOrder[]) ?? []))
  }, [])
  return (
    <div>
      <PageHeader title="Sales Order" subtitle="SO dibuat dari quotation yang diterima. Invoice DP terbit otomatis." />
      <div className="card">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. SO</th><th className="th">Customer</th><th className="th">Tanggal</th><th className="th">Event</th>
            <th className="th text-right">Total</th><th className="th">DP</th><th className="th">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/sales-order/${r.id}`}>{r.so_number}</Link></td>
                <td className="td">{r.contacts?.organization_name || r.contacts?.name}</td>
                <td className="td">{tanggal(r.created_at)}</td>
                <td className="td">{tanggal(r.event_date)}</td>
                <td className="td text-right font-medium">{rupiah(r.total)}</td>
                <td className="td">{r.dp_reconciled ? <Badge cls="bg-lime/30 text-green-800">DP Lunas</Badge> : <Badge cls="bg-amber-50 text-amber-700">Menunggu DP</Badge>}</td>
                <td className="td"><Badge cls={SO_STATUS[r.status].cls}>{SO_STATUS[r.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada Sales Order. Terima quotation untuk membuat SO.</Empty>}
      </div>
    </div>
  )
}
