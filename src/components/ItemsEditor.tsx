import type { Item, Product } from '../lib/types'
import { rupiah } from '../lib/format'

export function ItemsEditor({ items, onChange, products, readOnly }: {
  items: Item[]; onChange: (items: Item[]) => void; products: Product[]; readOnly?: boolean
}) {
  const update = (i: number, patch: Partial<Item>) => onChange(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it)))
  const pickProduct = (i: number, id: string) => {
    const p = products.find((x) => x.id === id)
    update(i, { product_id: id || null, description: p ? p.name : items[i].description })
  }
  return (
    <div>
      <table className="w-full table-fixed">
        <thead className="bg-slate-50"><tr>
          <th className="th w-44">Produk</th><th className="th">Deskripsi</th><th className="th w-24 text-right">Qty</th>
          <th className="th w-36 text-right">Harga Satuan</th><th className="th w-36 text-right">Jumlah</th>{!readOnly && <th className="th w-10" />}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((it, i) => (
            <tr key={it.id ?? `new-${i}`}>
              <td className="px-2 py-2">
                {readOnly ? <span className="px-2 text-sm">{products.find((p) => p.id === it.product_id)?.sku ?? '-'}</span> : (
                  <select className="input" value={it.product_id ?? ''} onChange={(e) => pickProduct(i, e.target.value)}>
                    <option value="">Custom</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                )}
              </td>
              <td className="px-2 py-2">
                {readOnly ? <span className="px-2 text-sm">{it.description}</span> :
                  <input className="input" required value={it.description} placeholder="mis. Lanyard 2cm sablon 2 sisi + kait" onChange={(e) => update(i, { description: e.target.value })} />}
              </td>
              <td className="px-2 py-2 text-right">
                {readOnly ? <span className="px-2 text-sm">{it.qty}</span> :
                  <input className="input text-right" type="number" min="0" step="any" value={it.qty} onChange={(e) => update(i, { qty: Number(e.target.value) })} />}
              </td>
              <td className="px-2 py-2 text-right">
                {readOnly ? <span className="px-2 text-sm">{rupiah(it.unit_price)}</span> :
                  <input className="input text-right" type="number" min="0" step="any" value={it.unit_price} onChange={(e) => update(i, { unit_price: Number(e.target.value) })} />}
              </td>
              <td className="px-4 py-2 text-right text-sm font-medium">{rupiah(it.qty * it.unit_price)}</td>
              {!readOnly && (
                <td className="px-2 py-2 text-center">
                  <button type="button" className="text-slate-400 hover:text-red-600" onClick={() => onChange(items.filter((_, idx) => idx !== i))} aria-label="Hapus baris">✕</button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <button type="button" className="btn btn-ghost mt-3" onClick={() => onChange([...items, { product_id: null, description: '', qty: 1, unit_price: 0 }])}>
          + Tambah baris
        </button>
      )}
    </div>
  )
}

export async function saveItems(
  supabase: typeof import('../lib/supabase').supabase,
  table: 'quotation_items' | 'sales_order_items',
  fk: 'quotation_id' | 'sales_order_id',
  parentId: string,
  original: Item[],
  items: Item[],
) {
  const keep = new Set(items.filter((i) => i.id).map((i) => i.id))
  const removed = original.filter((o) => o.id && !keep.has(o.id)).map((o) => o.id!)
  if (removed.length) {
    const { error } = await supabase.from(table).delete().in('id', removed)
    if (error) throw error
  }
  for (const it of items) {
    const row = { product_id: it.product_id, description: it.description, qty: it.qty, unit_price: it.unit_price }
    const { error } = it.id
      ? await supabase.from(table).update(row).eq('id', it.id)
      : await supabase.from(table).insert({ ...row, [fk]: parentId })
    if (error) throw error
  }
}
