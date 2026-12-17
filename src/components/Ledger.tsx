import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, FileSpreadsheet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, ErrorBox, Modal } from './ui'
import { downloadExcel } from '../lib/excel'
import { errMsg, rupiah, tanggal } from '../lib/format'

export interface LedgerAccount { account_id: string; code: string; name: string }
interface Row { entry_id: string | null; entry_date: string | null; description: string; source_type: string | null; source_id: string | null; debit: number | null; credit: number | null; balance: number }
export interface Check { sort: number; code: string; label: string; book: number; source: string; amount: number; diff: number; link: string }

const SRC: Record<string, string> = {
  invoice: 'Invoice', so_revenue: 'Pengakuan DP', payment: 'Pelunasan piutang', cash: 'Mutasi bank', cash_acct: 'Mutasi → akun', po_alloc: 'Bayar PO',
  po_receipt: 'Terima PO', wo_material: 'Bahan WO', so_issue: 'Kirim barang', stock_adjustment: 'Penyesuaian stok', expense: 'Biaya', manual: 'Manual',
}
const srcLink = (r: Row) => !r.source_id ? null
  : r.source_type === 'payroll' ? `/sdm/payroll/${r.source_id}`
  : r.source_type === 'invoice' ? `/invoice/${r.source_id}`
  : r.source_type === 'so_revenue' ? `/sales-order/${r.source_id}`
  : r.source_type === 'po_receipt' ? `/purchase-order/${r.source_id}`
  : r.source_type === 'cash' ? `/keuangan/mutasi?card=${r.source_id}` : null

/** General ledger of one account for a period: opening balance, every journal line, running balance. */
export function LedgerModal({ account, from, to, onClose }: { account: LedgerAccount | null; from: string | null; to: string | null; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!account) return
    setRows(null); setError(null)
    supabase.rpc('account_ledger', { p_account: account.account_id, p_from: from, p_to: to }).then(({ data, error }) => {
      if (error) return setError(errMsg(error))
      setRows(((data as Row[]) ?? []).map((r) => ({ ...r, debit: r.debit === null ? null : Number(r.debit), credit: r.credit === null ? null : Number(r.credit), balance: Number(r.balance) })))
    })
  }, [account, from, to])
  const body = (rows ?? []).filter((r) => r.entry_id)
  const opening = rows?.[0]?.balance ?? 0
  const closing = body.length ? body[body.length - 1].balance : opening
  const debit = body.reduce((s, r) => s + (r.debit ?? 0), 0), credit = body.reduce((s, r) => s + (r.credit ?? 0), 0)
  const fmt = (v: number) => (v < 0 ? `(${rupiah(-v)})` : rupiah(v))
  const range = `${from ? tanggal(from) : 'awal'} – ${to ? tanggal(to) : 'sekarang'}`

  return (
    <Modal title={account ? `Buku besar · ${account.code} ${account.name}` : ''} open={!!account} onClose={onClose} full>
      <ErrorBox error={error} />
      <div className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-2 text-[15px]">
        <span className="text-slate-500">{range}</span>
        <span>Saldo awal <b>{fmt(opening)}</b></span>
        <span>Debit <b>{rupiah(debit)}</b></span>
        <span>Kredit <b>{rupiah(credit)}</b></span>
        <span>Saldo akhir <b className="text-brand">{fmt(closing)}</b></span>
        <button className="btn btn-ghost ml-auto px-3 py-1.5 text-xs" disabled={!rows} onClick={() => downloadExcel(`buku-besar-${account?.code}`, account?.code ?? 'Akun', [
          { header: 'Tanggal', value: (r: Row) => r.entry_date, type: 'date' },
          { header: 'Keterangan', value: (r) => r.description, width: 54 },
          { header: 'Sumber', value: (r) => (r.source_type ? SRC[r.source_type] ?? r.source_type : ''), width: 18 },
          { header: 'Debit', value: (r) => r.debit, type: 'money' },
          { header: 'Kredit', value: (r) => r.credit, type: 'money' },
          { header: 'Saldo', value: (r) => r.balance, type: 'money' },
        ], rows ?? [], `Buku Besar ${account?.code} ${account?.name} · ${range}`, { totals: false })}><FileSpreadsheet size={14} />Excel</button>
      </div>
      <div className="max-h-[calc(100vh-200px)] overflow-y-auto rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50"><tr><th className="th w-32">Tanggal</th><th className="th">Keterangan</th><th className="th w-44">Sumber</th><th className="th w-40 text-right">Debit</th><th className="th w-40 text-right">Kredit</th><th className="th w-44 text-right">Saldo</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows && rows.map((r, i) => (
              <tr key={r.entry_id ?? `o${i}`} className={r.entry_id ? '' : 'bg-slate-50 font-semibold'}>
                <td className="td whitespace-nowrap">{r.entry_date ? tanggal(r.entry_date) : ''}</td>
                <td className="td">
                  {srcLink(r) ? <Link to={srcLink(r)!} className="hover:text-brand hover:underline">{r.description}</Link> : r.description}
                </td>
                <td className="td whitespace-nowrap">{r.source_type && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{SRC[r.source_type] ?? r.source_type}</span>}</td>
                <td className="td whitespace-nowrap text-right">{r.debit ? rupiah(r.debit) : ''}</td>
                <td className="td whitespace-nowrap text-right">{r.credit ? rupiah(r.credit) : ''}</td>
                <td className="td whitespace-nowrap text-right font-semibold">{fmt(r.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && body.length === 0 && <Empty>Tidak ada transaksi di periode ini.</Empty>}
        {!rows && !error && <div className="p-6 text-center text-sm text-slate-400">Memuat…</div>}
      </div>
    </Modal>
  )
}

/** Accounts compared with the documents behind them. */
export function ChecksPanel({ title, sub, checks, onOpen }: { title: string; sub: string; checks: Check[] | null; onOpen?: (code: string) => void }) {
  const bad = (checks ?? []).filter((c) => Math.abs(c.diff) >= 1)
  return (
    <div className="card no-print overflow-hidden">
      <div className={`flex flex-wrap items-center gap-2 px-5 py-3 text-sm ${!checks ? '' : bad.length ? 'bg-amber-50' : 'bg-lime-20'}`}>
        {checks && (bad.length ? <AlertTriangle size={16} className="text-amber-600" /> : <CheckCircle2 size={16} className="text-lime-700" />)}
        <b>{title}</b>
        <span className="text-slate-600">{!checks ? 'Memeriksa…' : bad.length ? `${bad.length} akun berbeda dengan dokumennya` : 'Semua saldo cocok dengan dokumennya'}</span>
        <span className="ml-auto text-xs text-slate-500">{sub}</span>
      </div>
      {checks && (
        <table className="w-full text-sm">
          <thead className="bg-slate-50"><tr><th className="th">Akun</th><th className="th text-right">Saldo buku</th><th className="th">Dibandingkan dengan</th><th className="th text-right">Menurut dokumen</th><th className="th text-right">Selisih</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {checks.map((c) => {
              const ok = Math.abs(c.diff) < 1
              return (
                <tr key={`${c.sort}-${c.code}`}>
                  <td className="td">
                    {onOpen && /^\d-\d{4}$/.test(c.code)
                      ? <button className="text-left font-semibold hover:text-brand hover:underline" onClick={() => onOpen(c.code)}>{c.code} {c.label}</button>
                      : <span className="font-semibold">{/^\d-\d{4}$/.test(c.code) ? `${c.code} ` : ''}{c.label}</span>}
                  </td>
                  <td className="td whitespace-nowrap text-right">{rupiah(c.book)}</td>
                  <td className="td text-slate-600"><Link to={c.link} className="hover:text-brand hover:underline">{c.source}</Link></td>
                  <td className="td whitespace-nowrap text-right">{rupiah(c.amount)}</td>
                  <td className="td whitespace-nowrap text-right">
                    {ok ? <span className="inline-flex items-center gap-1 text-lime-700"><CheckCircle2 size={14} />Cocok</span>
                      : <span className="font-semibold text-amber-700">{c.diff < 0 ? '-' : ''}{rupiah(Math.abs(c.diff))}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

export async function loadChecks(fn: 'balance_checks' | 'pnl_checks', args?: Record<string, string>): Promise<Check[]> {
  const { data, error } = await supabase.rpc(fn, args ?? {})
  if (error) throw error
  return ((data as Check[]) ?? []).map((c) => ({ ...c, book: Number(c.book), amount: Number(c.amount), diff: Number(c.diff) }))
}
