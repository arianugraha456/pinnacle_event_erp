import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { History, PackagePlus, Plus, SlidersHorizontal } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader, Stat } from '../components/ui'
import { Pick } from '../components/filters'
import { downloadExcel } from '../lib/excel'
import { angka, errMsg, PRODUCT_TYPE, rupiah } from '../lib/format'
import type { Product } from '../lib/types'
import SearchSelect from '../components/SearchSelect'
import { ACCOUNT_KINDS, useAccounts } from '../lib/productAccounts'
import { InventoryValue, StockCard } from './products/InventoryValue'
import { ImportSku } from './products/ImportSku'

const UOM = ['pcs', 'meter', 'roll', 'kg', 'gram', 'lusin', 'set', 'unit']

// stock is tracked for every product except lanyard (made to order) and services
const tracked = (p: Pick<Product, 'product_type'>) => p.product_type !== 'manufactured' && p.product_type !== 'service'
export type StockHealth = 'reorder' | 'over' | 'idle' | 'ok'
export function stockHealth(p: Product, usage90: number): StockHealth {
  const stock = Number(p.current_stock)
  if (!tracked(p) || !p.is_stocked) return 'ok'
  if (stock <= Number(p.reorder_point)) return 'reorder'
  if (stock > 0 && usage90 <= 0) return 'idle'
  if (usage90 > 0 && stock > usage90) return 'over' // more than ~3 months of usage
  return 'ok'
}
const HEALTH: Record<StockHealth, { label: string; cls: string } | null> = {
  reorder: { label: 'Perlu reorder', cls: 'bg-night text-lime' },
  over: { label: 'Overstock', cls: 'bg-brand-20 text-brand' },
  idle: { label: 'Tidak bergerak 90 hari', cls: 'bg-slate-100 text-slate-600' },
  ok: null,
}
export async function loadUsage90() {
  const since = new Date(Date.now() - 90 * 864e5).toISOString()
  const [{ data: u }, { data: g }] = await Promise.all([
    supabase.from('wo_material_usage').select('product_id, qty_used').gte('recorded_at', since),
    supabase.from('so_stock_issues').select('product_id, qty').gte('issued_at', since),
  ])
  const m: Record<string, number> = {}
  for (const r of (u as { product_id: string; qty_used: number }[]) ?? []) m[r.product_id] = (m[r.product_id] ?? 0) + Number(r.qty_used)
  for (const r of (g as { product_id: string; qty: number }[]) ?? []) m[r.product_id] = (m[r.product_id] ?? 0) + Number(r.qty)
  return m
}

export default function Products() {
  const { user } = useAuth()
  const [rows, setRows] = useState<Product[]>([])
  const [type, setType] = useState('')
  const [q, setQ] = useState('')
  const [stock, setStock] = useState('')
  const [editing, setEditing] = useState<Partial<Product> | null>(null)
  const [adjusting, setAdjusting] = useState<Product | null>(null)
  const [adj, setAdj] = useState({ qty: '', reason: 'Stok awal' })
  const [error, setError] = useState<string | null>(null)
  const [usage, setUsage] = useState<Record<string, number>>({})
  const canEdit = can(user, 'produk', 2)
  const owner = can(user, 'pengaturan', 2)
  const acc = useAccounts()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'nilai' ? 'nilai' : 'produk'
  const [card, setCard] = useState<Product | null>(null)
  const [importing, setImporting] = useState(false)

  const load = useCallback(() => {
    supabase.from('products').select('*').order('product_type').order('name').then(({ data }) => setRows((data as Product[]) ?? []))
    loadUsage90().then(setUsage)
  }, [])
  useEffect(load, [load])

  const save = async () => {
    if (!editing) return
    setError(null)
    const payload = {
      sku: editing.sku, name: editing.name, product_type: editing.product_type ?? 'manufactured', uom: editing.uom ?? 'pcs',
      is_stocked: editing.is_stocked ?? true, unit_cost: Number(editing.unit_cost ?? 0), reorder_point: Number(editing.reorder_point ?? 0), updated_at: new Date().toISOString(),
      ...(owner ? Object.fromEntries(ACCOUNT_KINDS.map((k) => [k.col, editing[k.col] || null])) : {}),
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

  const stockValue = rows.filter(tracked).reduce((a, r) => a + Number(r.current_stock) * Number(r.unit_cost), 0)
  const health = (r: Product) => stockHealth(r, usage[r.id] ?? 0)
  const reorder = rows.filter((r) => health(r) === 'reorder').length
  const over = rows.filter((r) => ['over', 'idle'].includes(health(r))).length
  const filtered = rows.filter((r) => (!type || r.product_type === type)
    && (!stock || (stock === 'over' ? ['over', 'idle'].includes(health(r)) : stock === 'ok' ? !health(r) || health(r) === 'ok' : health(r) === stock))
    && matches(q, r.sku, r.name, PRODUCT_TYPE[r.product_type]))

  return (
    <div>
      <PageHeader title="Produk & Stok" subtitle="Stok bertambah dari PO yang diterima dan berkurang saat dipakai produksi atau dikirim. Harga pokok memakai rata-rata bergerak."
        actions={canEdit && <>
          {reorder > 0 && <Link className="btn btn-ghost" to="/purchase-order?reorder=1">Buat PO stok untuk barang menipis</Link>}
          <button className="btn btn-ghost" onClick={() => setImporting(true)}>Impor SKU</button>
          <button className="btn btn-primary" onClick={() => setEditing({ product_type: 'raw_material', uom: 'pcs', is_stocked: true, reorder_point: 0 })}><Plus size={16} />Produk</button>
        </>} />
      <div className="mb-4 flex gap-2">
        {([['produk', 'Daftar produk'], ['nilai', 'Nilai persediaan & akun']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setParams(k === 'produk' ? {} : { tab: k }, { replace: true })}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>{l}</button>
        ))}
      </div>
      {tab === 'nilai' ? <InventoryValue onCard={setCard} /> : <>
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Stat label="Jumlah produk" value={rows.length} />
        <Stat label="Nilai persediaan (aset)" value={rupiah(stockValue)} accent />
        <Stat label="Perlu reorder" value={reorder} />
        <Stat label="Overstock / tidak bergerak" value={over} />
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari SKU atau nama produk…" shown={filtered.length} total={rows.length}
        onExport={() => downloadExcel('produk-stok', 'Produk & Stok', [
          { header: 'SKU', value: (r) => r.sku, width: 14 },
          { header: 'Nama', value: (r) => r.name, width: 34 },
          { header: 'Tipe', value: (r) => PRODUCT_TYPE[r.product_type] },
          { header: 'Satuan', value: (r) => r.uom, width: 9 },
          { header: 'Stok', value: (r) => (tracked(r) ? Number(r.current_stock) : null), type: 'number' },
          { header: 'Reorder di', value: (r) => (tracked(r) && r.is_stocked ? Number(r.reorder_point) : null), type: 'number' },
          { header: 'Pakai 90 hari', value: (r) => (tracked(r) ? usage[r.id] ?? 0 : null), type: 'number' },
          { header: 'Harga pokok', value: (r) => r.unit_cost, type: 'money' },
          { header: 'Nilai stok', value: (r) => (tracked(r) ? Number(r.current_stock) * Number(r.unit_cost) : 0), type: 'money' },
          { header: 'Status', value: (r) => HEALTH[health(r)]?.label ?? '' },
        ], filtered, 'Produk & Stok')}
        onReset={stock || type ? () => { setStock(''); setType('') } : undefined}>
        <Pick label="Kondisi stok" all="Semua kondisi stok" value={stock} onChange={setStock}
          options={[['reorder', 'Perlu reorder'], ['over', 'Overstock / tidak bergerak'], ['ok', 'Aman']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <div className="flex gap-2 border-b border-slate-100 p-4">
          {['', 'raw_material', 'manufactured', 'maklun', 'service'].map((t) => (
            <button key={t} onClick={() => setType(t)} className={`rounded-full px-3 py-1 text-sm ${type === t ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
              {t ? PRODUCT_TYPE[t] : 'Semua'}
            </button>
          ))}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">SKU</th><th className="th">Nama</th><th className="th">Tipe</th><th className="th text-right">Stok</th><th className="th text-right">Reorder di</th><th className="th text-right">Pakai 90 hari</th><th className="th text-right">Harga pokok</th><th className="th text-right">Nilai</th><th className="th">Status</th>{canEdit && <th className="th" />}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-mono text-xs">{r.sku}</td>
                <td className={`td font-semibold ${canEdit ? 'cursor-pointer hover:text-brand' : ''}`} onClick={() => canEdit && setEditing(r)}>{r.name}</td>
                <td className="td">{PRODUCT_TYPE[r.product_type]}</td>
                <td className={`td text-right ${health(r) === 'reorder' ? 'font-semibold text-brand' : ''}`}>{tracked(r) ? `${angka(r.current_stock)} ${r.uom}` : r.product_type === 'service' ? 'jasa' : 'dibuat per pesanan'}</td>
                <td className="td text-right">{tracked(r) && r.is_stocked ? angka(r.reorder_point) : '-'}</td>
                <td className="td text-right">{tracked(r) ? angka(usage[r.id] ?? 0) : '-'}</td>
                <td className="td text-right">{rupiah(r.unit_cost)}</td>
                <td className="td text-right">{tracked(r) ? rupiah(Number(r.current_stock) * Number(r.unit_cost)) : '-'}</td>
                <td className="td">{HEALTH[health(r)] && <Badge cls={HEALTH[health(r)]!.cls}>{HEALTH[health(r)]!.label}</Badge>}</td>
                {canEdit && <td className="td whitespace-nowrap text-right">{tracked(r) && (<>
                  <button className="mr-3 inline-flex items-center gap-1 text-xs text-brand" onClick={() => setCard(r)}><History size={13} />Kartu stok</button>
                  <button className="inline-flex items-center gap-1 text-xs text-brand" onClick={() => { setAdj({ qty: '', reason: Number(r.current_stock) ? 'Penyesuaian stok opname' : 'Stok awal' }); setAdjusting(r) }}>
                    <SlidersHorizontal size={13} />Sesuaikan
                  </button></>)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <Empty>{rows.length ? 'Tidak ada produk yang cocok.' : 'Belum ada produk.'}</Empty>}
      </div>
      </>}
      <Modal title={editing?.id ? 'Ubah Produk' : 'Produk Baru'} open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><ErrorBox error={error} /></div>
            <Field label="SKU"><input className="input" value={editing.sku ?? ''} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} /></Field>
            <Field label="Nama"><input className="input" value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Tipe"><select className="input" value={editing.product_type} onChange={(e) => setEditing({ ...editing, product_type: e.target.value as Product['product_type'] })}>
              {Object.entries(PRODUCT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Satuan"><select className="input" value={editing.uom} onChange={(e) => setEditing({ ...editing, uom: e.target.value })}>
              {UOM.map((u) => <option key={u}>{u}</option>)}</select></Field>
            <Field label="Harga pokok / satuan"><input className="input" type="number" min="0" value={editing.unit_cost ?? 0} onChange={(e) => setEditing({ ...editing, unit_cost: Number(e.target.value) })} /></Field>
            <Field label="Reorder point (stok minimum)"><input className="input" type="number" min="0" value={editing.reorder_point ?? 0} onChange={(e) => setEditing({ ...editing, reorder_point: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={editing.is_stocked ?? true} onChange={(e) => setEditing({ ...editing, is_stocked: e.target.checked })} />Stok reguler (pantau reorder)</label>
            <p className="sm:col-span-2 text-xs text-slate-500">Matikan "stok reguler" untuk barang ad-hoc yang hanya dibeli per pesanan lewat PO proyek.</p>
            <div className="sm:col-span-2 border-t border-slate-100 pt-4">
              <div className="font-semibold">Akun akuntansi</div>
              <p className="mb-3 text-xs text-slate-500">Kosongkan untuk memakai default jenis produk ({PRODUCT_TYPE[editing.product_type ?? 'manufactured']}) di Pengaturan → Akun Produk.{!owner && ' Hanya Owner yang bisa mengubah.'}</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {ACCOUNT_KINDS.map((k) => (
                  <div key={k.kind} title={k.hint}>
                    <div className="label">{k.label}</div>
                    {owner
                      ? <SearchSelect value={editing[k.col] ?? ''} options={acc.options(k.kind)} placeholder="Ketik kode atau nama akun…"
                          emptyLabel={`Default: ${acc.label(acc.defaultOf(editing.product_type, k.kind))}`}
                          onChange={(v) => setEditing({ ...editing, [k.col]: v || null })} />
                      : <div className="text-sm">{editing[k.col] ? acc.label(editing[k.col]) : `Default: ${acc.label(acc.defaultOf(editing.product_type, k.kind))}`}</div>}
                  </div>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setEditing(null)}>Batal</button>
              <button className="btn btn-primary" disabled={!editing.sku || !editing.name} onClick={save}>Simpan</button>
            </div>
          </div>
        )}
      </Modal>
      <StockCard product={card} onClose={() => setCard(null)} />
      <ImportSku open={importing} onClose={() => setImporting(false)} products={rows} uoms={UOM} onDone={load} />
      <Modal title={`Penyesuaian stok: ${adjusting?.name ?? ''}`} open={!!adjusting} onClose={() => setAdjusting(null)}>
        <ErrorBox error={error} />
        <p className="mb-4 text-sm text-slate-500">Stok sekarang {angka(adjusting?.current_stock)} {adjusting?.uom}. Isi angka positif untuk menambah, negatif untuk mengurangi.
          Alasan yang diawali "Stok awal" dicatat sebagai modal awal; selain itu selisihnya masuk akun selisih stok produk ({adjusting ? acc.label(adjusting.adjustment_account_id || acc.defaultOf(adjusting.product_type, 'adjustment')) : ''}).</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
