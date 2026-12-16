import { useCallback, useEffect, useState } from 'react'
import { FileSpreadsheet, Lock, Plus, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { OwnerOnly } from '../components/Owner'
import { balances, iso, type Balance } from '../lib/finance'
import { errMsg, rupiah, tanggal } from '../lib/format'

interface Coa { id: string; code: string; name: string; type: string; is_system: boolean }
interface Line { id: string; account_id: string; debit: number; credit: number; memo: string | null }
interface Entry { id: string; entry_date: string; description: string; source_type: string; source_id: string | null; journal_lines: Line[] }

const SOURCE: Record<string, string> = { invoice: 'Invoice (piutang)', so_revenue: 'Pendapatan DP', payment: 'Pencocokan invoice', cash: 'Mutasi bank', po_alloc: 'Pencocokan PO', cash_acct: 'Pencocokan akun', wo_material: 'Bahan WO', stock_adjustment: 'Stok', expense: 'Biaya', manual: 'Manual', po_receipt: 'Terima PO', po_payment: 'Bayar PO', so_issue: 'Kirim barang' }

/** How a journal can be removed: directly (manual), by deleting its source record, or only from its document. */
const REMOVE: Record<string, { table?: string; confirm?: string; locked?: string }> = {
  manual: { table: 'journal_entries', confirm: 'Hapus jurnal manual ini?' },
  cash: { table: 'cash_transactions', confirm: 'Jurnal ini berasal dari mutasi bank. Menghapusnya akan menghapus mutasi tersebut (hanya bisa bila mutasi belum dicocokkan). Lanjutkan?' },
  payment: { table: 'payments', confirm: 'Jurnal ini adalah pencocokan mutasi ke invoice. Menghapusnya membatalkan pencocokan: invoice kembali belum lunas, mutasinya kembali "belum dicocokkan". Lanjutkan?' },
  po_alloc: { table: 'purchase_payments', confirm: 'Jurnal ini adalah pencocokan mutasi ke PO. Menghapusnya membatalkan pencocokan: PO kembali belum lunas, mutasinya kembali "belum dicocokkan". Lanjutkan?' },
  cash_acct: { table: 'cash_account_lines', confirm: 'Jurnal ini adalah pencocokan mutasi ke akun (biaya/pendapatan lain). Menghapusnya membatalkan pencocokan; mutasinya kembali "belum dicocokkan". Lanjutkan?' },
  expense: { table: 'expenses', confirm: 'Jurnal ini berasal dari catatan biaya. Menghapusnya akan menghapus catatan biaya tersebut. Lanjutkan?' },
  invoice: { locked: 'Jurnal piutang dari invoice. Mengikuti invoice-nya; ubah atau batalkan Sales Order-nya bila perlu.' },
  so_revenue: { locked: 'Pengakuan pendapatan DP saat pesanan dikirim. Mengikuti status pengiriman Sales Order.' },
  po_receipt: { locked: 'Jurnal penerimaan barang mengikuti stok dan HPP. Tidak bisa dihapus terpisah agar buku dan stok tetap cocok.' },
  wo_material: { locked: 'Jurnal pemakaian bahan. Hapus pemakaian bahannya di halaman Work Order; jurnal ikut terhapus dan stok dikembalikan.' },
  so_issue: { locked: 'Jurnal barang keluar saat pengiriman SO. Mengikuti stok dan HPP, tidak bisa dihapus terpisah.' },
  stock_adjustment: { locked: 'Jurnal penyesuaian stok. Koreksi dengan penyesuaian stok baru di halaman Produk & Stok.' },
}
const sourceLink = (e: Entry) => !e.source_id ? null
  : e.source_type === 'po_receipt' ? `/purchase-order/${e.source_id}`
  : e.source_type === 'cash' ? `/keuangan/mutasi?card=${e.source_id}`
  : e.source_type === 'invoice' ? `/invoice/${e.source_id}`
  : e.source_type === 'so_revenue' ? `/sales-order/${e.source_id}` : null
const TYPE: Record<string, string> = { asset: 'Aset', liability: 'Kewajiban', equity: 'Ekuitas', revenue: 'Pendapatan', expense: 'Beban' }

export default function Journal() {
  const [tab, setTab] = useState<'jurnal' | 'akun'>('jurnal')
  const [entries, setEntries] = useState<Entry[]>([])
  const [coa, setCoa] = useState<Coa[]>([])
  const [bal, setBal] = useState<Balance[]>([])
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ date: iso(new Date()), description: '', lines: [{ account_id: '', debit: '', credit: '' }, { account_id: '', debit: '', credit: '' }] })
  const [addAcc, setAddAcc] = useState(false)
  const [acc, setAcc] = useState({ code: '', name: '', type: 'expense' })
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [src, setSrc] = useState('')
  const [account, setAccount] = useState('')

  const load = useCallback(async () => {
    const [{ data: e }, { data: c }, b] = await Promise.all([
      supabase.from('journal_entries').select('*, journal_lines(*)').order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
      supabase.from('chart_of_accounts').select('*').order('code'),
      balances(null, null),
    ])
    setEntries((e as Entry[]) ?? [])
    setCoa((c as Coa[]) ?? [])
    setBal(b)
  }, [])
  useEffect(() => { load().catch((e) => setError(errMsg(e))) }, [load])

  const name = (id: string) => { const a = coa.find((c) => c.id === id); return a ? `${a.code} ${a.name}` : '-' }
  const totalD = form.lines.reduce((a, l) => a + Number(l.debit || 0), 0)
  const totalC = form.lines.reduce((a, l) => a + Number(l.credit || 0), 0)
  const setLine = (i: number, k: string, v: string) => setForm({ ...form, lines: form.lines.map((l, idx) => (idx === i ? { ...l, [k]: v } : l)) })

  const save = async () => {
    setError(null)
    const { error } = await supabase.rpc('create_manual_journal', {
      p_date: form.date, p_description: form.description,
      p_lines: form.lines.filter((l) => l.account_id).map((l) => ({ account_id: l.account_id, debit: Number(l.debit || 0), credit: Number(l.credit || 0) })),
    })
    if (error) return setError(errMsg(error))
    setAdding(false)
    setForm({ date: iso(new Date()), description: '', lines: [{ account_id: '', debit: '', credit: '' }, { account_id: '', debit: '', credit: '' }] })
    load()
  }

  const remove = async (e: Entry) => {
    const r = REMOVE[e.source_type]
    if (!r?.table || !window.confirm(r.confirm)) return
    setError(null)
    const { error } = r.table === 'journal_entries'
      ? await supabase.from('journal_entries').delete().eq('id', e.id)
      : await supabase.from(r.table).delete().eq('id', e.source_id!)
    if (error) setError(errMsg(error))
    load()
  }

  const saveAcc = async () => {
    setError(null)
    const { error } = await supabase.from('chart_of_accounts').insert({ code: acc.code, name: acc.name, type: acc.type })
    if (error) return setError(errMsg(error))
    setAddAcc(false)
    setAcc({ code: '', name: '', type: 'expense' })
    load()
  }

  const shownEntries = entries.filter((e) => inPeriod(e.entry_date, period) && (!src || e.source_type === src)
    && (!account || e.journal_lines.some((l) => l.account_id === account)) && matches(q, e.description, SOURCE[e.source_type], ...e.journal_lines.map((l) => name(l.account_id))))

  return (
    <OwnerOnly>
      <PageHeader title="Jurnal & Akun" subtitle="Jurnal otomatis dari transaksi + jurnal manual (setoran modal, prive, aset, dll)"
        actions={tab === 'jurnal'
          ? <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} />Jurnal Manual</button>
          : <button className="btn btn-primary" onClick={() => setAddAcc(true)}><Plus size={16} />Akun</button>} />
      <ErrorBox error={error} />
      <div className="mb-4 flex gap-2">
        {(['jurnal', 'akun'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-sm ${tab === t ? 'bg-night text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
            {t === 'jurnal' ? 'Jurnal umum' : 'Daftar akun (COA)'}
          </button>
        ))}
      </div>

      {tab === 'jurnal' && (
        <ListToolbar q={q} onQ={setQ} placeholder="Cari keterangan, no. dokumen, akun…" shown={shownEntries.length} total={entries.length}
          onExport={() => downloadExcel('jurnal-umum', 'Jurnal', [
            { header: 'Tanggal', value: (r: { e: Entry; l: Line }) => r.e.entry_date, type: 'date' },
            { header: 'Keterangan', value: (r) => r.e.description, width: 44 },
            { header: 'Sumber', value: (r) => SOURCE[r.e.source_type] ?? r.e.source_type, width: 16 },
            { header: 'Akun', value: (r) => name(r.l.account_id), width: 34 },
            { header: 'Debit', value: (r) => Number(r.l.debit) || null, type: 'money' },
            { header: 'Kredit', value: (r) => Number(r.l.credit) || null, type: 'money' },
          ], shownEntries.flatMap((e) => e.journal_lines.map((l) => ({ e, l }))), 'Jurnal Umum')}
          onReset={period.preset || src || account ? () => { setPeriod(ALL_TIME); setSrc(''); setAccount('') } : undefined}>
          <PeriodFilter value={period} onChange={setPeriod} label="Tanggal" />
          <Pick label="Sumber" all="Semua sumber" value={src} onChange={setSrc} options={Object.entries(SOURCE)} />
          <Pick label="Akun" all="Semua akun" value={account} onChange={setAccount} options={coa.map((c) => [c.id, `${c.code} ${c.name}`] as const)} />
        </ListToolbar>
      )}
      {tab === 'akun' && (
        <div className="no-print mb-4 flex justify-end">
          <button className="btn btn-ghost" onClick={() => downloadExcel('daftar-akun', 'COA', [
            { header: 'Kode', value: (c: Coa) => c.code, width: 10 },
            { header: 'Nama akun', value: (c) => c.name, width: 36 },
            { header: 'Tipe', value: (c) => TYPE[c.type] ?? c.type, width: 14 },
            { header: 'Saldo', value: (c) => bal.find((b) => b.account_id === c.id)?.balance ?? 0, type: 'money' },
          ], coa, 'Daftar Akun & Saldo')}><FileSpreadsheet size={16} />Download Excel</button>
        </div>
      )}

      {tab === 'jurnal' ? (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th w-32">Tanggal</th><th className="th">Keterangan / Akun</th><th className="th text-right">Debit</th><th className="th text-right">Kredit</th><th className="th w-10" /></tr></thead>
            {shownEntries.map((e) => (
              <tbody key={e.id} className="border-t border-slate-100">
                <tr>
                  <td className="td align-top text-slate-500">{tanggal(e.entry_date)}</td>
                  <td className="td font-semibold">{e.description} <Badge cls="bg-slate-100 text-slate-600 ml-2">{SOURCE[e.source_type] ?? e.source_type}</Badge></td>
                  <td /><td />
                  <td className="td">
                    {REMOVE[e.source_type]?.table && (e.source_type === 'manual' || e.source_id)
                      ? <button className="text-slate-400 hover:text-ink" aria-label="Hapus" title="Hapus jurnal" onClick={() => remove(e)}><Trash2 size={15} /></button>
                      : sourceLink(e)
                        ? <Link to={sourceLink(e)!} className="text-slate-300 hover:text-ink" title={REMOVE[e.source_type]?.locked}><Lock size={14} /></Link>
                        : <span className="text-slate-300" title={REMOVE[e.source_type]?.locked ?? 'Jurnal otomatis'}><Lock size={14} /></span>}
                  </td>
                </tr>
                {e.journal_lines.map((l) => (
                  <tr key={l.id} className="text-slate-600">
                    <td />
                    <td className={`px-4 pb-2 text-sm ${Number(l.credit) > 0 ? 'pl-10' : ''}`}>{name(l.account_id)}</td>
                    <td className="px-4 pb-2 text-right text-sm tabular-nums">{Number(l.debit) ? rupiah(l.debit) : ''}</td>
                    <td className="px-4 pb-2 text-right text-sm tabular-nums">{Number(l.credit) ? rupiah(l.credit) : ''}</td>
                    <td />
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {shownEntries.length === 0 && <Empty>{entries.length ? 'Tidak ada jurnal yang cocok.' : 'Belum ada jurnal.'}</Empty>}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Kode</th><th className="th">Nama akun</th><th className="th">Tipe</th><th className="th text-right">Saldo</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {coa.map((c) => (
                <tr key={c.id}><td className="td font-mono text-xs">{c.code}</td><td className="td font-semibold">{c.name}</td><td className="td">{TYPE[c.type]}</td>
                  <td className="td text-right tabular-nums">{rupiah(bal.find((b) => b.account_id === c.id)?.balance ?? 0)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal title="Jurnal Manual" open={adding} onClose={() => setAdding(false)} wide>
        <div className="mb-4 grid grid-cols-3 gap-4">
          <Field label="Tanggal"><input className="input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Keterangan" className="col-span-2"><input className="input" placeholder="mis. Setoran modal awal" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        </div>
        <table className="w-full table-fixed">
          <thead className="bg-slate-50"><tr><th className="th">Akun</th><th className="th w-40 text-right">Debit</th><th className="th w-40 text-right">Kredit</th></tr></thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={i}>
                <td className="px-2 py-1.5"><select className="input" value={l.account_id} onChange={(e) => setLine(i, 'account_id', e.target.value)}>
                  <option value="">Pilih akun…</option>{coa.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></td>
                <td className="px-2 py-1.5"><input className="input text-right" type="number" min="0" value={l.debit} onChange={(e) => setLine(i, 'debit', e.target.value)} /></td>
                <td className="px-2 py-1.5"><input className="input text-right" type="number" min="0" value={l.credit} onChange={(e) => setLine(i, 'credit', e.target.value)} /></td>
              </tr>
            ))}
            <tr className="text-sm font-semibold"><td className="px-4 py-2">
              <button className="text-sm font-normal text-brand" onClick={() => setForm({ ...form, lines: [...form.lines, { account_id: '', debit: '', credit: '' }] })}>+ baris</button></td>
              <td className="px-4 py-2 text-right">{rupiah(totalD)}</td><td className="px-4 py-2 text-right">{rupiah(totalC)}</td></tr>
          </tbody>
        </table>
        {totalD !== totalC && <p className="mt-2 text-xs font-semibold text-brand">Debit dan kredit harus sama.</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAdding(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!form.description || !totalD || totalD !== totalC} onClick={save}>Simpan Jurnal</button>
        </div>
      </Modal>

      <Modal title="Tambah Akun" open={addAcc} onClose={() => setAddAcc(false)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Kode"><input className="input" placeholder="6-7000" value={acc.code} onChange={(e) => setAcc({ ...acc, code: e.target.value })} /></Field>
          <Field label="Tipe"><select className="input" value={acc.type} onChange={(e) => setAcc({ ...acc, type: e.target.value })}>
            {Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Nama akun" className="col-span-2"><input className="input" value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAddAcc(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!acc.code || !acc.name} onClick={saveAcc}>Simpan</button>
        </div>
      </Modal>
    </OwnerOnly>
  )
}
