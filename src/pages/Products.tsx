import { useCallback, useEffect, useState } from 'react'
import { PackagePlus, Plus, SlidersHorizontal } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canProduce, useAuth } from '../lib/auth'
import { Empty, ErrorBox, Field, Modal, PageHeader, Stat } from '../components/ui'
import { angka, errMsg, PRODUCT_TYPE, rupiah } from '../lib/format'
import type { Product } from '../lib/types'

const UOM = ['pcs', 'meter', 'roll', 'kg', 'gram', 'lusin', 'set', 'unit']

export default function Products() {
  const { user } = useAuth()
  const [rows, setRows] = useState<Product[]>([])
  const [type, setType] = useState('')
  const [editing, setEditing] = useState<Partial<Product> | null>(null)
  const [adjusting, setAdjusting] = useState<Product | null>(null)
  const [adj, setAdj] = useState({ qty: '', reason: 'Stok awal' })
  const [error, setError] = useState<string | null>(null)
  const canEdit = canProduce(user)

  const load = useCallback(() => {
    supabase.from('products').select('*').order('product_type').order('name').then(({ data }) => setRows((data as Product[]) ?? []))
  }, [])
  useEffect(load, [load])

  const save = async () => {
    if (!editing) return
    setError(null)
    const payload = {
      sku: editing.sku, name: editing.name, product_type: editing.product_type ?? 'manufactured', uom: editing.uom ?? 'pcs',
      is_stocked: editing.is_stocked ?? true, unit_cost: Number(editing.unit_cost ?? 0), updated_at: new Date().toISOString(),
    }
    const { error } = editing.id
      ? await supabase.from('products').update(payload).eq('id', editing.id)
      : await supabase.from('products').insert(payload)
    if (error) return setError(errMsg(error))
    setEditing(null)
    load()
  }

  const adjust = async () => {
    if (!adjusting) return
    setError(null)
    const { error } = await supabase.from('stock_adjustments').insert({
      product_id: adjusting.id, qty_change: Number(adj.qty), reason: adj.reason, recorded_by: user?.id,
    })
    if (error) return setError(errMsg(error))
    setAdjusting(null)
    load()
  }

  const filtered = rows.filter((r) => !type || r.product_type === type)
  const raw = rows.filter((r) => r.product_type === 'raw_material')
  const stockValue = rows.filter((r) => r.is_stocked).reduce((a, r) => a + Number(r.current_stock) * Number(r.unit_cost), 0)
  const empty = raw.filter((r) => r.is_stocked && Number(r.current_stock) <= 0).length

  return (
    <div>
      <PageHeader title="Produk & Stok" subtitle="Produk jadi, barang maklun, dan bahan baku produksi"
        actions={canEdit && <button className="btn btn-primary" onClick={() => setEditing({ product_type: 'raw_material', uom: 'pcs', is_stocked: true })}><Plus size={16} />Produk</button>} />
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Stat label="Jumlah produk" value={rows.length} />
        <Stat label="Nilai persediaan" value={rupiah(stockValue)} />
        <Stat label="Bahan baku stok habis" value={empty} />
      </div>
      <div className="card overflow-hidden">
        <div className="flex gap-2 border-b border-slate-100 p-4">
          {['', 'raw_material', 'manufactured', 'maklun'].map((t) => (
            <button key={t} onClick={() => setType(t)} className={`rounded-full px-3 py-1 text-sm ${type === t ? 'bg-ink text-white' : 'bg-slate-100 text-slate-600'}`}>
              {t ? PRODUCT_TYPE[t] : 'Semua'}
            </button>
          ))}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">SKU</th><th className="th">Nama</th><th className="th">Tipe</th><th className="th text-right">Stok</th><th className="th text-right">Harga pokok</th><th className="th text-right">Nilai</th>{canEdit && <th className="th" />}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-mono text-xs">{r.sku}</td>
                <td className={`td font-semibold ${canEdit ? 'cursor-pointer hover:text-brand' : ''}`} onClick={() => canEdit && setEditing(r)}>{r.name}</td>
                <td className="td">{PRODUCT_TYPE[r.product_type]}</td>
                <td className={`td text-right ${r.is_stocked && Number(r.current_stock) <= 0 ? 'font-semibold text-brand' : ''}`}>{r.is_stocked ? `${angka(r.current_stock)} ${r.uom}` : '-'}</td>
                <td className="td text-right">{rupiah(r.unit_cost)}</td>
                <td className="td text-right">{r.is_stocked ? rupiah(Number(r.current_stock) * Number(r.unit_cost)) : '-'}</td>
                {canEdit && <td className="td text-right">{r.is_stocked && (
                  <button className="inline-flex items-center gap-1 text-xs text-brand" onClick={() => { setAdj({ qty: '', reason: Number(r.current_stock) ? 'Penyesuaian stok opname' : 'Stok awal' }); setAdjusting(r) }}>
                    <SlidersHorizontal size={13} />Sesuaikan
                  </button>)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <Empty>Belum ada produk.</Empty>}
      </div>
      <Modal title={editing?.id ? 'Ubah Produk' : 'Produk Baru'} open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2"><ErrorBox error={error} /></div>
            <Field label="SKU"><input className="input" value={editing.sku ?? ''} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} /></Field>
            <Field label="Nama"><input className="input" value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Tipe"><select className="input" value={editing.product_type} onChange={(e) => setEditing({ ...editing, product_type: e.target.value as Product['product_type'] })}>
              {Object.entries(PRODUCT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Satuan"><select className="input" value={editing.uom} onChange={(e) => setEditing({ ...editing, uom: e.target.value })}>
              {UOM.map((u) => <option key={u}>{u}</option>)}</select></Field>
            <Field label="Harga pokok / satuan"><input className="input" type="number" min="0" value={editing.unit_cost ?? 0} onChange={(e) => setEditing({ ...editing, unit_cost: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={editing.is_stocked ?? true} onChange={(e) => setEditing({ ...editing, is_stocked: e.target.checked })} />Kelola stok</label>
            <div className="col-span-2 flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setEditing(null)}>Batal</button>
              <button className="btn btn-primary" disabled={!editing.sku || !editing.name} onClick={save}>Simpan</button>
            </div>
          </div>
        )}
      </Modal>
      <Modal title={`Penyesuaian stok: ${adjusting?.name ?? ''}`} open={!!adjusting} onClose={() => setAdjusting(null)}>
        <ErrorBox error={error} />
        <p className="mb-4 text-sm text-slate-500">Stok sekarang {angka(adjusting?.current_stock)} {adjusting?.uom}. Isi angka positif untuk menambah, negatif untuk mengurangi.</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Perubahan qty"><input className="input" type="number" step="any" value={adj.qty} onChange={(e) => setAdj({ ...adj, qty: e.target.value })} /></Field>
          <Field label="Alasan"><input className="input" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAdjusting(null)}>Batal</button>
          <button className="btn btn-primary" disabled={!Number(adj.qty) || !adj.reason} onClick={adjust}><PackagePlus size={16} />Simpan</button>
        </div>
      </Modal>
    </div>
  )
}
