import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PackageCheck, Send, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canProduce, isOwner, useAuth } from '../lib/auth'
import { Badge, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { angka, errMsg, PO_KIND, PO_STATUS, PRODUCT_TYPE, rupiah, tanggal } from '../lib/format'
import type { PoItem, Product, PurchaseOrder } from '../lib/types'
import { PO_SELECT } from './PurchaseOrders'

interface Bank { id: string; name: string; account_number: string | null }

export default function PurchaseOrderDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const owner = isOwner(user)
  const company = useCompany()
  const [po, setPo] = useState<PurchaseOrder | null>(null)
  const [original, setOriginal] = useState<PoItem[]>([])
  const [items, setItems] = useState<PoItem[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [paying, setPaying] = useState(false)
  const [pay, setPay] = useState({ bank: '', date: new Date().toISOString().slice(0, 10) })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)

  const load = useCallback(async () => {
    const [{ data }, { data: its }] = await Promise.all([
      supabase.from('purchase_orders').select(PO_SELECT).eq('id', id!).single(),
      supabase.from('purchase_order_items').select('*').eq('purchase_order_id', id!).order('id'),
    ])
    const mapped = ((its as PoItem[]) ?? []).map((i) => ({ ...i, qty: Number(i.qty), unit_cost: Number(i.unit_cost) }))
    setOriginal(mapped)
    setItems(mapped)
    setDirty(false)
    setPo(data as PurchaseOrder)
  }, [id])

  useEffect(() => {
    load()
    supabase.from('products').select('*').neq('product_type', 'manufactured').order('product_type').order('name').then(({ data }) => setProducts((data as Product[]) ?? []))
    if (owner) supabase.from('bank_accounts').select('*').order('name').then(({ data }) => {
      setBanks((data as Bank[]) ?? [])
      if (data?.[0]) setPay((p) => ({ ...p, bank: data[0].id }))
    })
  }, [load, owner])

  if (!po) return <div className="text-sm text-slate-400">Memuat…</div>

  const canEditPo = canProduce(user) && (po.kind === 'stock' || owner)
  const editable = canEditPo && (po.status === 'draft' || po.status === 'ordered')
  const total = items.reduce((a, i) => a + i.qty * i.unit_cost, 0)
  const product = (pid: string) => products.find((p) => p.id === pid)

  const saveItems = async () => {
    const keep = new Set(items.filter((i) => i.id).map((i) => i.id))
    const removed = original.filter((o) => o.id && !keep.has(o.id)).map((o) => o.id!)
    if (removed.length) {
      const { error } = await supabase.from('purchase_order_items').delete().in('id', removed)
      if (error) throw error
    }
    for (const it of items) {
      if (!it.product_id) throw new Error('Pilih produk untuk setiap baris.')
      const row = { product_id: it.product_id, qty: it.qty, unit_cost: it.unit_cost }
      const { error } = it.id
        ? await supabase.from('purchase_order_items').update(row).eq('id', it.id)
        : await supabase.from('purchase_order_items').insert({ ...row, purchase_order_id: po.id })
      if (error) throw error
    }
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await load()
    } catch (e) {
      setError(errMsg(e))
    }
    setBusy(false)
  }

  const setStatus = (status: PurchaseOrder['status']) => run(async () => {
    if (dirty) await saveItems()
    if (status === 'cancelled' && !window.confirm('Batalkan PO ini?')) return
    const { error } = await supabase.from('purchase_orders').update({ status }).eq('id', po.id)
    if (error) throw error
  })

  const recordPayment = () => run(async () => {
    const { error } = await supabase.rpc('pay_purchase_order', { p_po: po.id, p_bank_account: pay.bank, p_paid_at: new Date(pay.date).toISOString() })
    if (error) throw error
    setPaying(false)
  })

  const update = (i: number, patch: Partial<PoItem>) => { setItems(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it))); setDirty(true) }

  return (
    <div>
      <PageHeader
        title={po.po_number}
        subtitle={`${PO_KIND[po.kind]} · ${po.contacts?.organization_name || po.contacts?.name || ''}`}
        actions={<>
          <Badge cls={`${PO_STATUS[po.status].cls} self-center`}>{PO_STATUS[po.status].label}</Badge>
          {po.paid_at && <Badge cls="bg-lime text-ink self-center">Dibayar {tanggal(po.paid_at)}</Badge>}
          <button className="btn btn-ghost" onClick={() => window.print()}>Cetak / PDF</button>
          {editable && dirty && <button className="btn btn-ghost" disabled={busy} onClick={() => run(saveItems)}>Simpan</button>}
          {editable && po.status === 'draft' && <button className="btn btn-primary" disabled={busy || !items.length} onClick={() => setStatus('ordered')}><Send size={16} />Tandai Dipesan</button>}
          {editable && <button className="btn btn-lime" disabled={busy || !items.length} onClick={() => setStatus('received')}><PackageCheck size={16} />Barang Diterima</button>}
          {editable && <button className="btn btn-danger" disabled={busy} onClick={() => setStatus('cancelled')}>Batalkan</button>}
          {owner && po.status === 'received' && !po.paid_at && <button className="btn btn-primary" onClick={() => setPaying(true)}><Wallet size={16} />Catat Pembayaran</button>}
        </>}
      />
      <ErrorBox error={error} />
      {po.status === 'ordered' && <div className="no-print mb-4 rounded-lg bg-blue-50 px-4 py-3 text-sm text-brand">{po.kind === 'project'
        ? 'Saat barang datang, klik Barang Diterima. Nilai PO ini langsung dibukukan sebagai HPP pesanan tersebut (tidak masuk stok umum maupun BOM) dan sebagai utang supplier.'
        : 'Saat barang datang, klik Barang Diterima. Stok bertambah, harga pokok dihitung ulang (rata-rata bergerak), dan nilai PO masuk sebagai persediaan dan utang supplier.'}</div>}

      <div className="card print-area p-8">
        <div className="mb-6 grid gap-6 md:grid-cols-4">
          <div><div className="label">Supplier</div><div className="text-sm font-medium">{po.contacts?.organization_name || po.contacts?.name}</div></div>
          <div><div className="label">Sales Order</div><div className="text-sm">{po.sales_order_id ? <Link className="text-brand" to={`/sales-order/${po.sales_order_id}`}>{po.sales_orders?.so_number}</Link> : 'Stok umum'}</div></div>
          <div><div className="label">Perkiraan datang</div><div className="text-sm">{tanggal(po.expected_date)}</div></div>
          <div><div className="label">Diterima</div><div className="text-sm">{tanggal(po.received_at)}</div></div>
        </div>
        <table className="w-full table-fixed">
          <thead className="bg-slate-50"><tr>
            <th className="th">Produk</th><th className="th w-32">Tipe</th><th className="th w-28 text-right">Stok kini</th><th className="th w-28 text-right">Qty</th>
            <th className="th w-36 text-right">Harga beli</th><th className="th w-36 text-right">Jumlah</th>{editable && <th className="th w-10" />}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((it, i) => {
              const p = product(it.product_id)
              return (
                <tr key={it.id ?? `new-${i}`}>
                  <td className="px-2 py-2">
                    {editable ? (
                      <select className="input" value={it.product_id} onChange={(e) => { const np = product(e.target.value); update(i, { product_id: e.target.value, unit_cost: np ? Number(np.unit_cost) : it.unit_cost }) }}>
                        <option value="">Pilih produk</option>
                        {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    ) : <span className="px-2 text-sm">{p?.name ?? '-'}</span>}
                  </td>
                  <td className="td">{p ? PRODUCT_TYPE[p.product_type] : '-'}</td>
                  <td className="td text-right">{p ? `${angka(p.current_stock)} ${p.uom}` : '-'}</td>
                  <td className="px-2 py-2 text-right">{editable ? <input className="input text-right" type="number" min="0" step="any" value={it.qty} onChange={(e) => update(i, { qty: Number(e.target.value) })} /> : <span className="px-2 text-sm">{angka(it.qty)}</span>}</td>
                  <td className="px-2 py-2 text-right">{editable ? <input className="input text-right" type="number" min="0" step="any" value={it.unit_cost} onChange={(e) => update(i, { unit_cost: Number(e.target.value) })} /> : <span className="px-2 text-sm">{rupiah(it.unit_cost)}</span>}</td>
                  <td className="px-4 py-2 text-right text-sm font-medium">{rupiah(it.qty * it.unit_cost)}</td>
                  {editable && <td className="px-2 py-2 text-center"><button className="text-slate-400 hover:text-ink" onClick={() => { setItems(items.filter((_, idx) => idx !== i)); setDirty(true) }} aria-label="Hapus baris">✕</button></td>}
                </tr>
              )
            })}
          </tbody>
        </table>
        {editable && <button className="btn btn-ghost no-print mt-3" onClick={() => { setItems([...items, { product_id: '', qty: 1, unit_cost: 0 }]); setDirty(true) }}>+ Tambah baris</button>}
        <div className="mt-6 flex justify-between gap-6">
          <p className="max-w-md whitespace-pre-wrap text-sm text-slate-500">{po.notes}</p>
          <div className="flex w-72 justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span>{rupiah(total)}</span></div>
        </div>
      </div>

      <PrintDoc
        title="Purchase Order"
        number={po.po_number}
        parties={[
          { label: 'Kepada supplier', name: po.contacts?.organization_name || po.contacts?.name, lines: [po.contacts?.organization_name ? `u.p. ${po.contacts.name}` : null, po.contacts?.address, [po.contacts?.phone, po.contacts?.email].filter(Boolean).join(' · ')] },
          { label: 'Kirim ke', name: company?.name, lines: [company?.address, company?.phone] },
        ]}
        meta={[
          ['Tanggal', tanggal(po.ordered_at ?? po.created_at)],
          ['Dibutuhkan', tanggal(po.expected_date)],
          ['Jenis', po.kind === 'project' ? 'Maklun proyek' : 'Stok'],
          ...(po.sales_orders?.so_number ? [['Untuk pesanan', po.sales_orders.so_number] as [string, string]] : []),
        ]}
      >
        <PrintItems rows={items.map((it) => { const p = product(it.product_id); return { desc: p?.name ?? '-', sub: p?.sku, qty: Number(it.qty), unit: p?.uom, price: Number(it.unit_cost), total: Number(it.qty) * Number(it.unit_cost) } })} />
        <PrintSummary
          rows={[]}
          grand={['Total', total]}
          notes={<>
            <PrintNote title="Catatan" text={po.notes} />
            <PrintNote title="Ketentuan" text={company?.po_terms} />
          </>}
        />
        <PrintSignatures blocks={[
          { label: 'Dipesan oleh,', name: company?.signer_name, title: company?.signer_title ? `${company.signer_title} · ${company.name}` : company?.name },
          { label: 'Diterima supplier,', name: null, title: po.contacts?.organization_name || po.contacts?.name },
        ]} />
      </PrintDoc>

      <Modal title="Catat pembayaran ke supplier" open={paying} onClose={() => setPaying(false)}>
        <p className="mb-4 text-sm text-slate-500">Melunasi {po.po_number} sebesar {rupiah(po.total)}. Utang usaha berkurang dan saldo kas/bank berkurang.</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Tanggal bayar"><input className="input" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
          <Field label="Dari rekening">
            <select className="input" value={pay.bank} onChange={(e) => setPay({ ...pay, bank: e.target.value })}>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setPaying(false)}>Batal</button>
          <button className="btn btn-primary" disabled={busy || !pay.bank} onClick={recordPayment}>Simpan pembayaran</button>
        </div>
      </Modal>
    </div>
  )
}
