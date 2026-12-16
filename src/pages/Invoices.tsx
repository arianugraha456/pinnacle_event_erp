import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Badge, Empty, ListToolbar, matches, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { INVOICE_STATUS, rupiah, tanggal } from '../lib/format'
import type { Invoice } from '../lib/types'

export default function Invoices() {
  const [rows, setRows] = useState<Invoice[]>([])
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [basis, setBasis] = useState('created')
  const [termin, setTermin] = useState('')
  const [due, setDue] = useState('')
  useEffect(() => {
    let q = supabase.from('invoices').select('*, sales_orders(so_number, contact_id, contacts(name, organization_name))').order('created_at', { ascending: false })
    if (status) q = q.eq('status', status)
    q.then(({ data }) => setRows((data as Invoice[]) ?? []))
  }, [status])
  const today = new Date().toISOString().slice(0, 10)
  const in7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)
  const shown = rows.filter((r) => {
    if (!inPeriod(basis === 'due' ? r.due_date : r.created_at, period)) return false
    if (termin && r.invoice_type !== termin) return false
    if (due === 'lewat' && !(r.status !== 'paid' && r.due_date && r.due_date < today)) return false
    if (due === '7hari' && !(r.status !== 'paid' && r.due_date && r.due_date >= today && r.due_date <= in7)) return false
    return matches(q, r.invoice_number, r.sales_orders?.so_number, r.sales_orders?.contacts?.organization_name, r.sales_orders?.contacts?.name)
  })
  return (
    <div>
      <PageHeader title="Invoice Penjualan" subtitle="Hanya dua termin: DP dan Pelunasan. Pembayaran dicatat oleh Owner." />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. invoice, SO, customer…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('invoice', 'Invoice', [
          { header: 'No. Invoice', value: (r) => r.invoice_number, width: 22 },
          { header: 'Termin', value: (r) => (r.invoice_type === 'dp' ? 'DP' : 'Pelunasan') },
          { header: 'Customer', value: (r) => r.sales_orders?.contacts?.organization_name || r.sales_orders?.contacts?.name, width: 32 },
          { header: 'SO', value: (r) => r.sales_orders?.so_number },
          { header: 'Tanggal', value: (r) => r.created_at, type: 'date' },
          { header: 'Jatuh tempo', value: (r) => r.due_date, type: 'date' },
          { header: 'Tagihan', value: (r) => r.amount, type: 'money' },
          { header: 'Dibayar', value: (r) => r.amount_paid, type: 'money' },
          { header: 'Sisa', value: (r) => Number(r.amount) - Number(r.amount_paid), type: 'money' },
          { header: 'Status', value: (r) => INVOICE_STATUS[r.status].label },
          { header: 'Lewat jatuh tempo', value: (r) => (r.status !== 'paid' && r.due_date && r.due_date < today ? 'Ya' : '') },
        ], shown, 'Daftar Invoice')}
        onReset={period.preset || termin || due || status ? () => { setPeriod(ALL_TIME); setTermin(''); setDue(''); setStatus('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis} bases={[['created', 'Tgl terbit'], ['due', 'Jatuh tempo']]} />
        <Pick label="Termin" all="Semua termin" value={termin} onChange={setTermin} options={[['dp', 'DP'], ['pelunasan', 'Pelunasan']]} />
        <Pick label="Jatuh tempo" all="Semua jatuh tempo" value={due} onChange={setDue}
          options={[['lewat', 'Lewat jatuh tempo'], ['7hari', 'Jatuh tempo ≤ 7 hari']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <div className="flex gap-2 border-b border-slate-100 p-4">
          {['', 'unpaid', 'partial', 'paid'].map((s) => (
            <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-3 py-1 text-sm ${status === s ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
              {s ? INVOICE_STATUS[s].label : 'Semua'}
            </button>
          ))}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. Invoice</th><th className="th">Termin</th><th className="th">Customer</th><th className="th">SO</th>
            <th className="th">Jatuh Tempo</th><th className="th text-right">Tagihan</th><th className="th text-right">Sisa</th><th className="th">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/invoice/${r.id}`}>{r.invoice_number}</Link></td>
                <td className="td">{r.invoice_type === 'dp' ? 'DP' : 'Pelunasan'}</td>
                <td className="td">{r.sales_orders?.contacts?.organization_name || r.sales_orders?.contacts?.name}</td>
                <td className="td"><Link className="text-slate-600 hover:text-brand" to={`/sales-order/${r.sales_order_id}`}>{r.sales_orders?.so_number}</Link></td>
                <td className={`td ${r.status !== 'paid' && r.due_date && r.due_date < today ? 'font-semibold text-brand underline decoration-2 underline-offset-4' : ''}`}>{tanggal(r.due_date)}</td>
                <td className="td text-right">{rupiah(r.amount)}</td>
                <td className="td text-right font-medium">{rupiah(Number(r.amount) - Number(r.amount_paid))}</td>
                <td className="td"><Badge cls={INVOICE_STATUS[r.status].cls}>{INVOICE_STATUS[r.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada invoice.</Empty>}
        {rows.length > 0 && shown.length === 0 && <Empty>Tidak ada invoice yang cocok.</Empty>}
      </div>
    </div>
  )
}
