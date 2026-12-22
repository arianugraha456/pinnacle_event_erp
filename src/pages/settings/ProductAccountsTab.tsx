import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ErrorBox } from '../../components/ui'
import SearchSelect from '../../components/SearchSelect'
import { errMsg, PRODUCT_TYPE } from '../../lib/format'
import { ACCOUNT_KINDS, useAccounts, type TypeAccounts } from '../../lib/productAccounts'

// Default accounts per product type. A product can override any of them in Produk & Stok.
export default function ProductAccountsTab() {
  const { defaults, options, reload } = useAccounts()
  const [edit, setEdit] = useState<Record<string, Partial<TypeAccounts>>>({})
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const save = async (t: string) => {
    setError(null)
    const { error } = await supabase.from('product_type_accounts').update(edit[t]).eq('product_type', t)
    if (error) return setError(errMsg(error))
    setEdit((e) => { const n = { ...e }; delete n[t]; return n })
    await reload()
    setSaved(t)
    setTimeout(() => setSaved(null), 2000)
  }

  return (
    <div className="space-y-4">
      <div className="card p-6">
        <h2 className="font-semibold">Akun default per jenis produk</h2>
        <p className="mt-1 text-sm text-slate-500">
          Setiap transaksi stok dan penjualan memakai akun dari produknya. Produk yang tidak diisi akun sendiri memakai akun di sini.
          Akun khusus per barang diatur di <Link className="text-brand" to="/produk">Produk & Stok</Link> (klik nama produk). Akun baru dibuat di <Link className="text-brand" to="/keuangan/jurnal">Jurnal → Daftar Akun</Link>.
        </p>
        <ul className="mt-3 space-y-1 text-xs text-slate-500">
          {ACCOUNT_KINDS.map((k) => <li key={k.kind}><b className="text-ink">{k.label}</b>: {k.hint}.</li>)}
          <li>Mengganti akun persediaan otomatis memindahkan nilai stok yang ada ke akun baru (dengan jurnal), jadi Neraca tetap cocok.</li>
          <li>Perubahan berlaku untuk transaksi berikutnya; jurnal lama tidak diubah.</li>
        </ul>
      </div>
      <ErrorBox error={error} />
      {defaults.sort((a, b) => a.product_type.localeCompare(b.product_type)).map((d) => {
        const cur = { ...d, ...edit[d.product_type] }
        const dirty = !!edit[d.product_type]
        return (
          <div key={d.product_type} className="card p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="font-semibold">{PRODUCT_TYPE[d.product_type]}</h3>
              <button className="btn btn-primary" disabled={!dirty} onClick={() => save(d.product_type)}>{saved === d.product_type ? 'Tersimpan ✓' : 'Simpan'}</button>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {ACCOUNT_KINDS.map((k) => (
                <div key={k.kind}>
                  <div className="label">{k.label}</div>
                  <SearchSelect value={cur[k.col] ?? ''} options={options(k.kind)} placeholder="Ketik kode atau nama akun…"
                    onChange={(v) => v && setEdit((e) => ({ ...e, [d.product_type]: { ...e[d.product_type], [k.col]: v } }))} />
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
