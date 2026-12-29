import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader, Stat } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { errMsg, PO_KIND, PO_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, Product, PurchaseOrder, SalesOrder } from '../lib/types'
import { loadUsage90, stockHealth } from './Products'
import SearchSelect from '../components/SearchSelect'
import { SupplierList } from './Contacts'

export const PO_SELECT = '*, contacts(name, organization_name, phone, email, address), sales_orders(so_number)'

export function CreatePurchaseOrder({ open, onClose, presetSo, reorder }: {
  open: boolean; onClose: () => void; presetSo?: SalesOrder | null; reorder?: boolean
}) {
  const nav = useNavigate()
  const { user } = useAuth()
  const owner = can(user, 'purchase-order', 3)
  const [suppliers, setSuppliers] = useState<Contact[]>([])
  const [sos, setSos] = useState<SalesOrder[]>([])
  const [f, setF] = useState({ kind: presetSo ? 'project' : 'stock', supplier_id: '', sales_order_id: presetSo?.id ?? '', expected_date: '', notes: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    setF((p) => ({ ...p, kind: presetSo ? 'project' : reorder ? 'stock' : p.kind, sales_order_id: presetSo?.id ?? p.sales_order_id }))
    supabase.from('contacts').select('*').in('type', ['supplier', 'both']).order('organization_name').then(({ data }) => {
      const list = (data as Contact[]) ?? []
      setSuppliers(list)
      if (list[0]) setF((p) => ({ ...p, supplier_id: p.supplier_id || list[0].id }))
    })
    // project PO: only for SOs whose DP is paid and that have not shipped yet
    supabase.from('sales_orders').select('*, contacts(name, organization_name)').eq('production_ready', true)
      .neq('status', 'cancelled').is('delivered_at', null).order('created_at', { ascending: false })
      .then(({ data }) => setSos((data as SalesOrder[]) ?? []))
  }, [open, presetSo, reorder])

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const { data, error } = await supabase.from('purchase_orders').insert({
        po_number: '', kind: f.kind, supplier_id: f.supplier_id, status: 'draft',
        sales_order_id: f.kind === 'project' ? f.sales_order_id || null : null,
        expected_date: f.expected_date || null, notes: f.notes || null,
      }).select().single()
      if (error) throw error
      if (reorder) {
        // pre-fill with every regular stock item at or below its reorder point
        const [{ data: prods }, usage] = await Promise.all([supabase.from('products').select('*').in('product_type', ['maklun', 'raw_material']), loadUsage90()])
        const low = ((prods as Product[]) ?? []).filter((p) => stockHealth(p, usage[p.id] ?? 0) === 'reorder')
        if (low.length) {
          const rows = low.map((p) => ({
            purchase_order_id: data.id, product_id: p.id, unit_cost: Number(p.unit_cost),
            qty: Math.max(Math.ceil(Math.max(Number(p.reorder_point) * 2, (usage[p.id] ?? 0) / 3) - Number(p.current_stock)), 1),
          }))
          const { error: e2 } = await supabase.from('purchase_order_items').insert(rows)
          if (e2) throw e2
        }
      }
      nav(`/purchase-order/${data.id}`)
    } catch (e) {
      setError(errMsg(e))
    }
    setBusy(false)
  }

  return (
    <Modal title={reorder ? 'PO stok untuk barang menipis' : 'Purchase Order baru'} open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Jenis PO">
          <select className="input" value={f.kind} disabled={!!presetSo || reorder} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="stock">PO Stok (restock bahan / barang, tidak menunggu DP)</option>
            {owner && <option value="project">PO Proyek (untuk satu Sales Order, butuh DP lunas)</option>}
          </select>
        </Field>
        {!owner && <p className="text-xs text-slate-500">PO proyek butuh hak Purchase Order: Penuh.</p>}
        {f.kind === 'project' && (
          <Field label="Sales Order (DP lunas, belum dikirim)">
            <SearchSelect value={f.sales_order_id} onChange={(v) => setF({ ...f, sales_order_id: v })} placeholder="Cari no. SO atau customer…"
              options={[
                ...(presetSo && !sos.some((s) => s.id === presetSo.id) ? [{ value: presetSo.id, label: presetSo.so_number }] : []),
                ...sos.map((s) => ({ value: s.id, label: `${s.so_number} · ${s.contacts?.organization_name || s.contacts?.name || ''}` })),
              ]} />
          </Field>
        )}
        <Field label="Supplier">
          <SearchSelect value={f.supplier_id} onChange={(v) => setF({ ...f, supplier_id: v })} placeholder="Cari supplier…"
            options={suppliers.map((s) => ({ value: s.id, label: s.organization_name || s.name, hint: s.organization_name ? s.name : undefined }))} />
        </Field>
        {suppliers.length === 0 && <p className="text-xs text-slate-500">Belum ada kontak bertipe supplier. Tambahkan di menu Kontak / Mitra.</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Perkiraan barang datang"><input className="input" type="date" value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} /></Field>
          <Field label="Catatan"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !f.supplier_id || (f.kind === 'project' && !f.sales_order_id)} onClick={create}>Buat PO</button>
      </div>
    </Modal>
  )
}

export default function PurchaseOrders() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<PurchaseOrder[]>([])
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [basis, setBasis] = useState('created')
  const [supplier, setSupplier] = useState('')
  const [pay, setPay] = useState('')
  const [creating, setCreating] = useState(false)
  const reorder = params.get('reorder') === '1'

  useEffect(() => {
    let q = supabase.from('purchase_orders').select(PO_SELECT).order('created_at', { ascending: false })
    if (status) q = q.eq('status', status)
    if (kind) q = q.eq('kind', kind)
    q.then(({ data }) => setRows((data as PurchaseOrder[]) ?? []))
  }, [status, kind])

  const open = rows.filter((r) => r.status === 'ordered')
  const unpaid = rows.filter((r) => r.status === 'received' && !r.paid_at)
  const supplierName = (r: PurchaseOrder) => r.contacts?.organization_name || r.contacts?.name || ''
  const suppliers = [...new Map(rows.map((r) => [r.supplier_id, supplierName(r)])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const shown = rows.filter((r) => {
    if (!inPeriod(basis === 'expected' ? r.expected_date : basis === 'received' ? r.received_at : basis === 'paid' ? r.paid_at : r.created_at, period)) return false
    if (supplier && r.supplier_id !== supplier) return false
    if (pay === 'belum' && !(r.status === 'received' && !r.paid_at)) return false
    if (pay === 'lunas' && !r.paid_at) return false
    return matches(q, r.po_number, r.contacts?.organization_name, r.contacts?.name, r.sales_orders?.so_number, r.notes)
  })

  const supplierTab = params.get('tab') === 'supplier'
  const tabs = (
    <div className="mb-4 flex gap-2">
      {[['', 'Purchase Order'], ['supplier', 'Supplier']].map(([k, label]) => (
        <button key={k} onClick={() => setParams(k ? { tab: k } : {})} className={`rounded-full px-4 py-1.5 text-sm font-medium ${(k === 'supplier') === supplierTab ? 'bg-night text-white' : 'bg-white text-slate-600'}`}>{label}</button>
      ))}
    </div>
  )
  if (supplierTab)
    return (
      <div>
        <PageHeader title="Supplier" subtitle="Pemasok bahan dan vendor maklun." />
        {tabs}
        <SupplierList />
      </div>
    )

  return (
    <div>
      <PageHeader title="Purchase Order" subtitle="PO stok untuk restock rutin tanpa menunggu DP. PO proyek terikat satu Sales Order dan baru bisa dibuat setelah DP lunas."
        actions={can(user, 'purchase-order', 2) && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} />PO Baru</button>} />
      {tabs}
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Stat label="Menunggu barang datang" value={open.length} />
        <Stat label="Nilai PO dalam pesanan" value={rupiah(open.reduce((a, r) => a + Number(r.total), 0))} />
        <Stat label="Utang ke supplier (belum dibayar)" value={rupiah(unpaid.reduce((a, r) => a + Number(r.total), 0))} accent />
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. PO, supplier, SO…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('purchase-order', 'Purchase Order', [
          { header: 'No. PO', value: (r) => r.po_number, width: 20 },
          { header: 'Jenis', value: (r) => PO_KIND[r.kind] },
          { header: 'Supplier', value: (r) => r.contacts?.organization_name || r.contacts?.name, width: 30 },
          { header: 'Sales Order', value: (r) => r.sales_orders?.so_number },
          { header: 'Dibuat', value: (r) => r.created_at, type: 'date' },
          { header: 'Perkiraan datang', value: (r) => r.expected_date, type: 'date' },
          { header: 'Diterima', value: (r) => r.received_at, type: 'date' },
          { header: 'Status', value: (r) => PO_STATUS[r.status].label },
          { header: 'Dibayar', value: (r) => r.paid_at, type: 'date' },
          { header: 'Total', value: (r) => r.total, type: 'money' },
        ], shown, 'Daftar Purchase Order')}
        onReset={period.preset || supplier || pay || status || kind ? () => { setPeriod(ALL_TIME); setSupplier(''); setPay(''); setStatus(''); setKind('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis}
          bases={[['created', 'Tgl dibuat'], ['expected', 'Perkiraan datang'], ['received', 'Tgl diterima'], ['paid', 'Tgl dibayar']]} />
        <Pick label="Supplier" all="Semua supplier" value={supplier} onChange={setSupplier} options={suppliers} />
        <Pick label="Pembayaran" all="Semua pembayaran" value={pay} onChange={setPay}
          options={[['belum', 'Diterima · belum dibayar'], ['lunas', 'Sudah dibayar']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-4">
          {['', 'draft', 'ordered', 'received', 'cancelled'].map((s) => (
            <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-3 py-1 text-sm ${status === s ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
              {s ? PO_STATUS[s].label : 'Semua status'}
            </button>
          ))}
          <span className="mx-2 w-px bg-slate-200" />
          {['', 'stock', 'project'].map((k) => (
            <button key={k} onClick={() => setKind(k)} className={`rounded-full px-3 py-1 text-sm ${kind === k ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
              {k ? PO_KIND[k] : 'Semua jenis'}
            </button>
          ))}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. PO</th><th className="th">Jenis</th><th className="th">Supplier</th><th className="th">Sales Order</th>
            <th className="th">Dibuat</th><th className="th">Diterima</th><th className="th">Status</th><th className="th">Bayar</th><th className="th text-right">Total</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/purchase-order/${r.id}`}>{r.po_number}</Link></td>
                <td className="td">{PO_KIND[r.kind]}</td>
                <td className="td">{r.contacts?.organization_name || r.contacts?.name}</td>
                <td className="td">{r.sales_order_id ? <Link className="text-slate-600 hover:text-brand" to={`/sales-order/${r.sales_order_id}`}>{r.sales_orders?.so_number}</Link> : '-'}</td>
                <td className="td">{tanggal(r.created_at)}</td>
                <td className="td">{tanggal(r.received_at)}</td>
                <td className="td"><Badge cls={PO_STATUS[r.status].cls}>{PO_STATUS[r.status].label}</Badge></td>
                <td className="td">{r.paid_at ? <Badge cls="bg-lime text-ink">Lunas</Badge> : r.status === 'received' ? <Badge cls="bg-slate-100 text-ink">Belum</Badge> : '-'}</td>
                <td className="td text-right font-medium">{rupiah(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada purchase order.</Empty>}
        {rows.length > 0 && shown.length === 0 && <Empty>Tidak ada PO yang cocok.</Empty>}
      </div>
      <CreatePurchaseOrder open={creating || reorder} reorder={reorder}
        onClose={() => { setCreating(false); if (reorder) setParams({}) }} />
    </div>
  )
}
