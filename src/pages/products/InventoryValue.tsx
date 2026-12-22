import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { History } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ListToolbar, matches, Modal, Stat } from '../../components/ui'
import { Pick } from '../../components/filters'
import { downloadExcel } from '../../lib/excel'
import { angka, PRODUCT_TYPE, rupiah, tanggal } from '../../lib/format'
import type { Product } from '../../lib/types'

interface ValRow {
  product_id: string; sku: string; name: string; product_type: Product['product_type']; uom: string; qty: number; unit_cost: number
  value: number; reorder_point: number; low_stock: boolean
  valuation_code: string; valuation_name: string; income_code: string; cogs_code: string; adjustment_code: string; custom_accounts: boolean
}
interface AccRow { account_id: string; code: string; name: string; products: number; stock_value: number; book: number; diff: number }

// Inventory monitoring: value per account against the ledger, then every product with its quantity, value and accounts.
export function InventoryValue({ onCard }: { onCard: (p: Product) => void }) {
  const [rows, setRows] = useState<ValRow[]>([])
  const [accs, setAccs] = useState<AccRow[]>([])
  const [q, setQ] = useState('')
  const [account, setAccount] = useState('')
  const [type, setType] = useState('')
  const [onlyStock, setOnlyStock] = useState('')

  useEffect(() => {
    supabase.rpc('inventory_valuation').then(({ data }) => setRows((data as ValRow[]) ?? []))
    supabase.rpc('inventory_by_account').then(({ data }) => setAccs((data as AccRow[]) ?? []))
  }, [])

  const shown = useMemo(() => rows.filter((r) => (!account || r.valuation_code === account) && (!type || r.product_type === type)
    && (!onlyStock || (onlyStock === 'ada' ? Number(r.qty) !== 0 : onlyStock === 'low' ? r.low_stock : r.custom_accounts))
    && matches(q, r.sku, r.name, r.valuation_code, r.income_code, r.cogs_code)), [rows, q, account, type, onlyStock])
  const total = accs.reduce((a, r) => a + Number(r.stock_value), 0)
  const book = accs.reduce((a, r) => a + Number(r.book), 0)
  const off = accs.filter((r) => Math.abs(Number(r.diff)) >= 1)

  return (
    <div>
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Stat label="Nilai persediaan (stok × harga pokok)" value={rupiah(total)} accent />
        <Stat label="Saldo akun persediaan di buku besar" value={rupiah(book)} />
        <Stat label="Selisih" value={off.length ? rupiah(total - book) : 'Cocok ✓'} />
        <Stat label="Barang di bawah reorder" value={rows.filter((r) => r.low_stock).length} />
      </div>

      <div className="card mb-6 overflow-x-auto">
        <div className="border-b border-slate-100 p-4">
          <h2 className="font-semibold">Per akun persediaan</h2>
          <p className="text-xs text-slate-500">Nilai stok produk yang memakai akun itu dibandingkan dengan saldo akun di buku besar. Selisih berarti ada jurnal manual ke akun persediaan, atau stok diubah di luar transaksi.</p>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">Akun</th><th className="th text-right">Produk</th><th className="th text-right">Nilai stok</th><th className="th text-right">Saldo buku besar</th><th className="th text-right">Selisih</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {accs.map((a) => (
              <tr key={a.account_id} className="cursor-pointer hover:bg-slate-50" onClick={() => setAccount(account === a.code ? '' : a.code)}>
                <td className="td"><span className="font-mono text-xs">{a.code}</span> {a.name}{account === a.code && <Badge cls="ml-2 bg-night text-white">difilter</Badge>}</td>
                <td className="td text-right">{a.products}</td>
                <td className="td text-right">{rupiah(a.stock_value)}</td>
                <td className="td text-right"><Link className="text-brand" to={`/keuangan/neraca?akun=${a.code}`} onClick={(e) => e.stopPropagation()}>{rupiah(a.book)}</Link></td>
                <td className={`td text-right ${Math.abs(Number(a.diff)) >= 1 ? 'font-semibold text-brand' : 'text-slate-400'}`}>{Math.abs(Number(a.diff)) >= 1 ? rupiah(a.diff) : 'cocok'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ListToolbar q={q} onQ={setQ} placeholder="Cari SKU, nama atau kode akun…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('nilai-persediaan', 'Nilai Persediaan', [
          { header: 'SKU', value: (r) => r.sku, width: 14 },
          { header: 'Nama', value: (r) => r.name, width: 34 },
          { header: 'Tipe', value: (r) => PRODUCT_TYPE[r.product_type] },
          { header: 'Stok', value: (r) => Number(r.qty), type: 'number' },
          { header: 'Satuan', value: (r) => r.uom, width: 9 },
          { header: 'Harga pokok', value: (r) => r.unit_cost, type: 'money' },
          { header: 'Nilai', value: (r) => r.value, type: 'money' },
          { header: 'Akun persediaan', value: (r) => `${r.valuation_code} ${r.valuation_name}`, width: 30 },
          { header: 'Akun pendapatan', value: (r) => r.income_code },
          { header: 'Akun HPP', value: (r) => r.cogs_code },
          { header: 'Akun selisih', value: (r) => r.adjustment_code },
        ], shown, 'Nilai Persediaan')}
        onReset={account || type || onlyStock ? () => { setAccount(''); setType(''); setOnlyStock('') } : undefined}>
        <Pick label="Akun persediaan" all="Semua akun" value={account} onChange={setAccount} options={accs.map((a) => [a.code, `${a.code} ${a.name}`])} />
        <Pick label="Tipe" all="Semua tipe" value={type} onChange={setType} options={Object.entries(PRODUCT_TYPE)} />
        <Pick label="Tampilkan" all="Semua produk" value={onlyStock} onChange={setOnlyStock} options={[['ada', 'Yang ada stoknya'], ['low', 'Di bawah reorder'], ['custom', 'Pakai akun khusus']]} />
      </ListToolbar>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">SKU</th><th className="th">Nama</th><th className="th text-right">Stok</th><th className="th text-right">Harga pokok</th><th className="th text-right">Nilai</th>
            <th className="th">Persediaan</th><th className="th">Pendapatan</th><th className="th">HPP</th><th className="th">Selisih</th><th className="th" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.product_id} className="hover:bg-slate-50">
                <td className="td font-mono text-xs">{r.sku}</td>
                <td className="td"><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{PRODUCT_TYPE[r.product_type]}{r.custom_accounts && ' · akun khusus'}</div></td>
                <td className={`td text-right ${r.low_stock ? 'font-semibold text-brand' : ''}`}>{r.product_type === 'manufactured' || r.product_type === 'service' ? '-' : `${angka(r.qty)} ${r.uom}`}</td>
                <td className="td text-right">{rupiah(r.unit_cost)}</td>
                <td className="td text-right font-medium">{rupiah(r.value)}</td>
                <td className="td font-mono text-xs" title={r.valuation_name}>{r.valuation_code}</td>
                <td className="td font-mono text-xs">{r.income_code}</td>
                <td className="td font-mono text-xs">{r.cogs_code}</td>
                <td className="td font-mono text-xs">{r.adjustment_code}</td>
                <td className="td text-right">{r.product_type !== 'manufactured' && r.product_type !== 'service' && (
                  <button className="inline-flex items-center gap-1 text-xs text-brand"
                    onClick={() => onCard({ id: r.product_id, sku: r.sku, name: r.name, product_type: r.product_type, uom: r.uom } as Product)}>
                    <History size={13} />Kartu stok</button>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <Empty>Tidak ada produk yang cocok.</Empty>}
      </div>
    </div>
  )
}

interface CardRow { moved_at: string; kind: string; ref: string; link: string | null; qty_in: number; qty_out: number; unit_cost: number | null; balance: number }

// Every stock movement of one product with the running quantity.
export function StockCard({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const [rows, setRows] = useState<CardRow[] | null>(null)
  useEffect(() => {
    if (!product) return
    setRows(null)
    supabase.rpc('stock_card', { p_product: product.id }).then(({ data }) => setRows((data as CardRow[]) ?? []))
  }, [product])
  return (
    <Modal title={`Kartu stok: ${product?.sku ?? ''} ${product?.name ?? ''}`} open={!!product} onClose={onClose} wide>
      {!rows ? <div className="text-sm text-slate-400">Memuat…</div> : rows.length === 0 ? <Empty>Belum ada pergerakan stok.</Empty> : (
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full">
            <thead className="sticky top-0 bg-slate-50"><tr><th className="th">Tanggal</th><th className="th">Jenis</th><th className="th">Referensi</th><th className="th text-right">Masuk</th><th className="th text-right">Keluar</th><th className="th text-right">Harga</th><th className="th text-right">Saldo</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="td whitespace-nowrap">{tanggal(r.moved_at)}</td>
                  <td className="td">{r.kind}</td>
                  <td className="td">{r.link ? <Link className="text-brand" to={r.link} onClick={onClose}>{r.ref}</Link> : r.ref}</td>
                  <td className="td text-right">{Number(r.qty_in) ? angka(r.qty_in) : ''}</td>
                  <td className="td text-right">{Number(r.qty_out) ? angka(r.qty_out) : ''}</td>
                  <td className="td text-right">{r.unit_cost != null ? rupiah(r.unit_cost) : ''}</td>
                  <td className="td text-right font-semibold">{angka(r.balance)} {product?.uom}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
