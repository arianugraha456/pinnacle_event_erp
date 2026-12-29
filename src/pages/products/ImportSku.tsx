import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { readGrid } from '../../lib/statement'
import { errMsg, PRODUCT_TYPE } from '../../lib/format'
import { ErrorBox, Modal } from '../../components/ui'
import type { Product } from '../../lib/types'

interface Row { line: number; sku: string; name: string; product_type: Product['product_type']; uom: string; cost?: number; reorder?: number; problems: string[] }

const HEAD: Record<string, string[]> = {
  sku: ['sku', 'kode', 'kode barang', 'kode produk'], name: ['nama', 'nama produk', 'nama barang'], type: ['tipe', 'jenis'],
  uom: ['satuan', 'uom'], cost: ['harga pokok', 'harga', 'hpp'], reorder: ['reorder di', 'reorder', 'stok minimum'],
}
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
const typeOf = (v: string) => (Object.entries(PRODUCT_TYPE).find(([k, l]) => norm(v) === k || norm(v) === norm(l))?.[0] ?? (norm(v) === 'bahan baku' ? 'raw_material' : undefined)) as Product['product_type'] | undefined
const num = (v: unknown) => {
  if (v === null || v === undefined || v === '') return undefined
  const n = typeof v === 'number' ? v : Number(String(v).replace(/rp|\s|\./gi, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** Master SKU import: codes and attributes as in the source file. Importing again updates, never duplicates; stock is not touched. */
export function ImportSku({ open, onClose, products, uoms, onDone }: { open: boolean; onClose: () => void; products: Product[]; uoms: string[]; onDone: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const existing = new Map(products.map((p) => [norm(p.sku), p]))

  const pickFile = async (file?: File) => {
    if (!file) return
    setError(null); setDone(null); setRows([])
    try {
      const grid = await readGrid(file)
      const at = grid.findIndex((r) => r.some((c) => HEAD.sku.includes(norm(c))))
      if (at < 0) return setError('Baris judul tidak ditemukan. Perlu kolom: SKU, Nama, Tipe, Satuan.')
      const col = (k: string) => grid[at].findIndex((c) => HEAD[k].includes(norm(c)))
      const missing = ([['name', 'Nama'], ['type', 'Tipe'], ['uom', 'Satuan']] as const).filter(([k]) => col(k) < 0).map(([, l]) => l)
      if (missing.length) return setError(`Kolom belum ada: ${missing.join(', ')}`)
      const seen = new Map<string, number>()
      const out: Row[] = []
      grid.slice(at + 1).forEach((r, i) => {
        if (!r.some((c) => String(c ?? '').trim())) return
        const line = at + i + 2
        const get = (k: string) => (col(k) < 0 ? '' : r[col(k)])
        const sku = String(get('sku') ?? '').trim(), name = String(get('name') ?? '').trim(), uom = norm(get('uom'))
        const type = typeOf(String(get('type') ?? ''))
        const cost = num(get('cost')), reorder = num(get('reorder'))
        const problems: string[] = []
        if (!sku) problems.push('SKU kosong')
        else if (seen.has(norm(sku))) problems.push(`SKU sama dengan baris ${seen.get(norm(sku))}`)
        else seen.set(norm(sku), line)
        if (!name) problems.push('Nama kosong')
        if (!type) problems.push('Tipe tidak dikenal')
        if (!uoms.includes(uom)) problems.push(`Satuan "${uom || '-'}" tidak dikenal`)
        if (Number.isNaN(cost) || Number.isNaN(reorder)) problems.push('Angka tidak valid')
        out.push({ line, sku, name, product_type: type ?? 'raw_material', uom, cost, reorder, problems })
      })
      setRows(out)
      if (!out.length) setError('File tidak berisi data.')
    } catch {
      setError('File tidak bisa dibaca. Pakai Excel (.xlsx) atau .csv.')
    }
  }

  const bad = rows.filter((r) => r.problems.length)
  const fresh = rows.filter((r) => !existing.has(norm(r.sku)))

  const run = async () => {
    setBusy(true); setError(null)
    const now = new Date().toISOString()
    if (fresh.length) {
      const { error } = await supabase.from('products').insert(fresh.map((r) => ({
        sku: r.sku, name: r.name, product_type: r.product_type, uom: r.uom, unit_cost: r.cost ?? 0, reorder_point: r.reorder ?? 0, updated_at: now,
      })))
      if (error) { setBusy(false); return setError(errMsg(error)) }
    }
    // existing codes: descriptive fields only, cost and stock stay as the system has them
    for (const r of rows.filter((x) => existing.has(norm(x.sku)))) {
      const { error } = await supabase.from('products').update({
        name: r.name, product_type: r.product_type, uom: r.uom, ...(r.reorder === undefined ? {} : { reorder_point: r.reorder }), updated_at: now,
      }).eq('id', existing.get(norm(r.sku))!.id)
      if (error) { setBusy(false); onDone(); return setError(`Baris ${r.line}: ${errMsg(error)}`) }
    }
    setBusy(false)
    setDone(`${fresh.length} SKU baru, ${rows.length - fresh.length} diperbarui.`)
    setRows([])
    onDone()
  }

  return (
    <Modal title="Impor SKU" open={open} onClose={() => { setRows([]); setError(null); setDone(null); onClose() }} wide>
      <ErrorBox error={error} />
      {done && <p className="mb-3 rounded-xl bg-lime px-4 py-2 text-sm font-medium">{done}</p>}
      <p className="mb-3 text-sm text-slate-600">File Excel (.xlsx) atau .csv dengan judul kolom <b>SKU, Nama, Tipe, Satuan</b>; boleh ditambah <b>Harga pokok</b> dan <b>Reorder di</b>.
        Tipe: {Object.values(PRODUCT_TYPE).join(', ')}. Satuan: {uoms.join(', ')}. Stok awal tidak diimpor.</p>
      <input type="file" accept=".xlsx,.csv,.txt" className="input" onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
      {rows.length > 0 && <>
        <p className="mt-3 text-sm font-medium">{rows.length} baris · {fresh.length} baru · {rows.length - fresh.length} sudah ada · {bad.length} bermasalah</p>
        <div className="mt-2 max-h-72 overflow-auto rounded-xl border border-slate-200">
          <table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Baris</th><th className="th">SKU</th><th className="th">Nama</th><th className="th">Satuan</th><th className="th">Keterangan</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...bad, ...rows.filter((r) => !r.problems.length)].slice(0, 200).map((r) => (
                <tr key={r.line}><td className="td">{r.line}</td><td className="td font-mono text-xs">{r.sku}</td><td className="td">{r.name}</td><td className="td">{r.uom}</td>
                  <td className="td">{r.problems.length ? <span className="font-semibold text-brand">{r.problems.join('; ')}</span> : existing.has(norm(r.sku)) ? 'Perbarui' : 'Baru'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex items-center justify-end gap-3">
          {bad.length > 0 && <span className="text-sm text-slate-500">Perbaiki file lalu pilih ulang.</span>}
          <button className="btn btn-primary" disabled={busy || bad.length > 0} onClick={run}>Impor {rows.length} SKU</button>
        </div>
      </>}
    </Modal>
  )
}
