import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Empty, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { errMsg, rupiah } from '../lib/format'
import type { Product } from '../lib/types'

const TYPE = { manufactured: 'Produksi sendiri', maklun: 'Maklun', raw_material: 'Bahan baku' }
const UOM = ['pcs', 'meter', 'roll', 'kg', 'gram', 'lusin', 'set', 'unit']

export default function Products() {
  const { user } = useAuth()
  const [rows, setRows] = useState<Product[]>([])
  const [editing, setEditing] = useState<Partial<Product> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canEdit = user?.role === 'owner' || user?.role === 'production'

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

  return (
    <div>
      <PageHeader title="Produk" subtitle="Master produk jadi, maklun, dan bahan baku"
        actions={canEdit && <button className="btn btn-primary" onClick={() => setEditing({ product_type: 'manufactured', uom: 'pcs', is_stocked: true })}>+ Produk</button>} />
      <div className="card">
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">SKU</th><th className="th">Nama</th><th className="th">Tipe</th><th className="th text-right">Stok</th><th className="th text-right">Harga Pokok</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className={canEdit ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => canEdit && setEditing(r)}>
                <td className="td font-mono text-xs">{r.sku}</td><td className="td font-medium">{r.name}</td><td className="td">{TYPE[r.product_type]}</td>
                <td className="td text-right">{r.is_stocked ? `${Number(r.current_stock)} ${r.uom}` : '-'}</td><td className="td text-right">{rupiah(r.unit_cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada produk.</Empty>}
      </div>
      <Modal title={editing?.id ? 'Ubah Produk' : 'Produk Baru'} open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2"><ErrorBox error={error} /></div>
            <Field label="SKU"><input className="input" value={editing.sku ?? ''} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} /></Field>
            <Field label="Nama"><input className="input" value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Tipe"><select className="input" value={editing.product_type} onChange={(e) => setEditing({ ...editing, product_type: e.target.value as Product['product_type'] })}>
              {Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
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
    </div>
  )
}
