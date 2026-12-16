import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { PageHeader, Stat } from '../components/ui'
import { rupiah, STAGES, tanggal, INVOICE_STATUS } from '../lib/format'
import { Badge } from '../components/ui'
import type { Invoice, Lead } from '../lib/types'

export default function Dashboard() {
  const { user } = useAuth()
  const [leads, setLeads] = useState<Lead[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [soTotal, setSoTotal] = useState(0)

  useEffect(() => {
    const start = new Date()
    start.setDate(1)
    start.setHours(0, 0, 0, 0)
    supabase.from('leads').select('*').then(({ data }) => setLeads((data as Lead[]) ?? []))
    supabase
      .from('invoices')
      .select('*, sales_orders(so_number, contact_id, contacts(name, organization_name))')
      .neq('status', 'paid')
      .order('due_date')
      .then(({ data }) => setInvoices((data as Invoice[]) ?? []))
    supabase
      .from('sales_orders')
      .select('total')
      .neq('status', 'cancelled')
      .gte('created_at', start.toISOString())
      .then(({ data }) => setSoTotal((data ?? []).reduce((a, r) => a + Number(r.total), 0)))
  }, [])

  const open = leads.filter((l) => !['won', 'lost'].includes(l.stage))
  const pipeline = open.reduce((a, l) => a + Number(l.estimated_value ?? 0), 0)
  const outstanding = invoices.reduce((a, i) => a + Number(i.amount) - Number(i.amount_paid), 0)

  return (
    <div>
      <PageHeader title={`Halo, ${user?.full_name ?? ''}`} subtitle="Ringkasan penjualan bulan ini" />
      <div className="mb-8 grid gap-4 md:grid-cols-4">
        <Stat accent label="Penjualan (SO) bulan ini" value={rupiah(soTotal)} />
        <Stat label="Lead aktif" value={open.length} />
        <Stat label="Nilai pipeline" value={rupiah(pipeline)} />
        <Stat label="Piutang belum dibayar" value={rupiah(outstanding)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Funnel Lead</h2>
            <Link to="/leads" className="text-sm text-brand">Lihat semua →</Link>
          </div>
          {STAGES.map((s) => {
            const n = leads.filter((l) => l.stage === s.key).length
            const pct = leads.length ? (n / leads.length) * 100 : 0
            return (
              <div key={s.key} className="mb-3">
                <div className="mb-1 flex justify-between text-sm"><span>{s.label}</span><span className="font-medium">{n}</span></div>
                <div className="h-2 rounded-full bg-slate-100">
                  <div className={`h-2 rounded-full ${s.key === 'won' ? 'bg-lime' : s.key === 'lost' ? 'bg-slate-300' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            )
          })}
        </div>
        <div className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Invoice belum lunas</h2>
            <Link to="/invoice" className="text-sm text-brand">Lihat semua →</Link>
          </div>
          {invoices.length === 0 && <p className="text-sm text-slate-400">Tidak ada invoice terbuka.</p>}
          <div className="divide-y divide-slate-100">
            {invoices.slice(0, 6).map((i) => (
              <Link key={i.id} to={`/invoice/${i.id}`} className="flex items-center justify-between py-3 text-sm hover:bg-slate-50">
                <div>
                  <div className="font-medium">{i.invoice_number}</div>
                  <div className="text-xs text-slate-500">
                    {i.sales_orders?.contacts?.organization_name || i.sales_orders?.contacts?.name} · jatuh tempo {tanggal(i.due_date)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-medium">{rupiah(Number(i.amount) - Number(i.amount_paid))}</div>
                  <Badge cls={INVOICE_STATUS[i.status].cls}>{INVOICE_STATUS[i.status].label}</Badge>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
