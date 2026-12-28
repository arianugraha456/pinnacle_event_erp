import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Landmark, Pencil, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { PeriodFilter } from '../components/filters'
import { Need } from '../components/Owner'
import { periodRange, type Period } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { balances, iso, type Balance } from '../lib/finance'
import { loadAllocations } from '../lib/cash'
import { errMsg, rupiah, tanggal } from '../lib/format'
import { avgMonthlyOpex, flowItems, inflow, loadCashData, monthlyFlow, outflow, projection, SECTION_LABEL, signedRp, sumOf, type CashData } from '../lib/cashflow'
import { CollectList, FlowChart, FlowStatement, Projection } from '../components/CashFlow'
import type { Allocation, CashCard } from '../lib/types'

interface Bank { id: string; name: string; bank_name: string | null; account_number: string | null; coa_id: string; statement_balance: number | null; statement_date: string | null }
interface Coa { id: string; code: string; name: string; type: string }
type Line = CashCard & { transfer_id: string | null }

const dayBefore = (d: string) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() - 1); return iso(x) }
const THIS_MONTH: Period = { preset: 'bulan', from: '', to: '' }

/** Flow categories, in display order. */
const IN_ROWS = [['customer', 'Pembayaran customer (invoice)'], ['in_other', 'Pendapatan lain / modal / akun lain'], ['in_transfer', 'Transfer masuk'], ['in_open', 'Belum dicocokkan']] as const
const OUT_ROWS = [['supplier', 'Pembayaran supplier (PO)'], ['expense', 'Biaya operasional'], ['out_other', 'Akun lain (aset, prive, dll.)'], ['out_transfer', 'Transfer keluar'], ['out_open', 'Belum dicocokkan']] as const
type Cat = (typeof IN_ROWS)[number][0] | (typeof OUT_ROWS)[number][0]

export default function CashExpenses() {
  const [banks, setBanks] = useState<Bank[]>([])
  const [coa, setCoa] = useState<Coa[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [allocs, setAllocs] = useState<Allocation[]>([])
  const [now, setNow] = useState<Balance[]>([])
  const [open, setOpen] = useState<Balance[]>([])
  const [close, setClose] = useState<Balance[]>([])
  const [atStatement, setAtStatement] = useState<Record<string, number>>({})
  const [period, setPeriod] = useState<Period>(THIS_MONTH)
  const [error, setError] = useState<string | null>(null)
  const [addBank, setAddBank] = useState(false)
  const [bankForm, setBankForm] = useState({ name: '', bank_name: '', account_number: '', opening: '' })
  const [stmt, setStmt] = useState<{ bank: Bank; balance: string; date: string } | null>(null)
  const [tf, setTf] = useState<{ from: string; to: string; date: string; amount: string; note: string } | null>(null)
  const [cd, setCd] = useState<CashData | null>(null)

  const range = periodRange(period)
  const load = useCallback(async () => {
    const r = periodRange(period)
    const [{ data: b }, { data: c }, { data: l }, a, bn, bo, bc] = await Promise.all([
      supabase.from('bank_accounts').select('*').order('created_at'),
      supabase.from('chart_of_accounts').select('id, code, name, type').order('code'),
      supabase.from('v_cash_transactions').select('*').order('trx_date', { ascending: false }).limit(10000),
      loadAllocations(),
      balances(null, null),
      r ? balances(null, dayBefore(r[0])) : Promise.resolve([] as Balance[]),
      r ? balances(null, r[1]) : balances(null, null),
    ])
    const bk = ((b as Bank[]) ?? []).map((x) => ({ ...x, statement_balance: x.statement_balance === null ? null : Number(x.statement_balance) }))
    setBanks(bk); setCoa((c as Coa[]) ?? [])
    setLines(((l as Line[]) ?? []).map((x) => ({ ...x, amount: Number(x.amount), allocated: Number(x.allocated), remaining: Number(x.remaining) })))
    setAllocs(a); setNow(bn); setOpen(bo); setClose(bc)
    // book balance on each statement date, to compare with what the bank says
    const dates = [...new Set(bk.map((x) => x.statement_date).filter((x): x is string => !!x))]
    const per = await Promise.all(dates.map(async (d) => [d, await balances(null, d)] as const))
    const m: Record<string, number> = {}
    for (const x of bk) { const hit = per.find(([d]) => d === x.statement_date); if (hit) m[x.id] = hit[1].find((y) => y.account_id === x.coa_id)?.balance ?? 0 }
    setAtStatement(m)
  }, [period])
  useEffect(() => { load().catch((e) => setError(errMsg(e))) }, [load])
  useEffect(() => { loadCashData().then(setCd).catch((e) => setError(errMsg(e))) }, [lines])

  const bal = (list: Balance[], coaId: string) => list.find((b) => b.account_id === coaId)?.balance ?? 0
  const totalNow = banks.reduce((s, b) => s + bal(now, b.coa_id), 0) + bal(now, coa.find((c) => c.code === '1-1200')?.id ?? '')
  const unmatched = (bankId: string) => lines.filter((l) => l.bank_account_id === bankId && l.remaining > 0)
  const coaById = useMemo(() => new Map(coa.map((c) => [c.id, c])), [coa])

  // classify every movement in the period by bank and category
  const flows = useMemo(() => {
    const inP = (d: string) => !range || (d >= range[0] && d <= range[1])
    const byLine = new Map<string, Allocation[]>()
    for (const a of allocs) byLine.set(a.cash_transaction_id, [...(byLine.get(a.cash_transaction_id) ?? []), a])
    const f: Record<string, Partial<Record<Cat, number>>> = {}
    const expenses = new Map<string, { amount: number; n: number }>()
    const add = (bank: string, cat: Cat, v: number) => { f[bank] = f[bank] ?? {}; f[bank][cat] = (f[bank][cat] ?? 0) + v }
    for (const l of lines) {
      if (!inP(l.trx_date)) continue
      for (const a of byLine.get(l.id) ?? []) {
        if (a.kind === 'invoice') add(l.bank_account_id, 'customer', a.amount)
        else if (a.kind === 'po') add(l.bank_account_id, 'supplier', a.amount)
        else {
          const acc = coaById.get(a.doc_id)
          if (acc?.code === '1-1900') add(l.bank_account_id, l.direction === 'in' ? 'in_transfer' : 'out_transfer', a.amount)
          else if (l.direction === 'out' && acc?.type === 'expense') {
            add(l.bank_account_id, 'expense', a.amount)
            const e = expenses.get(a.doc_id) ?? { amount: 0, n: 0 }; expenses.set(a.doc_id, { amount: e.amount + a.amount, n: e.n + 1 })
          } else add(l.bank_account_id, l.direction === 'in' ? 'in_other' : 'out_other', a.amount)
        }
      }
      if (l.remaining > 0) add(l.bank_account_id, l.direction === 'in' ? 'in_open' : 'out_open', l.remaining)
    }
    return { f, expenses }
  }, [lines, allocs, coaById, range])

  const sumIn = (b: string) => IN_ROWS.reduce((s, [k]) => s + (flows.f[b]?.[k] ?? 0), 0)
  const sumOut = (b: string) => OUT_ROWS.reduce((s, [k]) => s + (flows.f[b]?.[k] ?? 0), 0)
  // anything that moved the book balance without a bank statement line (opening balances, manual journals)
  const other = (b: Bank) => bal(close, b.coa_id) - bal(open, b.coa_id) - sumIn(b.id) + sumOut(b.id)
  const transfers = useMemo(() => {
    const m = new Map<string, { id: string; date: string; amount: number; from?: string; to?: string; note: string }>()
    for (const l of lines) {
      if (!l.transfer_id) continue
      const t = m.get(l.transfer_id) ?? { id: l.transfer_id, date: l.trx_date, amount: l.amount, note: (l.description ?? '').split(' · ').slice(1).join(' · ') }
      if (l.direction === 'out') t.from = l.bank_account_id; else t.to = l.bank_account_id
      m.set(l.transfer_id, t)
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date))
  }, [lines])
  const bankName = (id?: string) => banks.find((b) => b.id === id)?.name ?? '-'

  const saveBank = async () => {
    setError(null)
    const { data, error } = await supabase.from('bank_accounts')
      .insert({ name: bankForm.name, bank_name: bankForm.bank_name || null, account_number: bankForm.account_number || null }).select().single()
    if (error) return setError(errMsg(error))
    if (Number(bankForm.opening)) {
      const modal = coa.find((c) => c.code === '3-1000')
      const { error: e2 } = await supabase.rpc('create_manual_journal', {
        p_date: iso(new Date()), p_description: `Saldo awal ${bankForm.name}`,
        p_lines: [{ account_id: (data as Bank).coa_id, debit: Number(bankForm.opening), credit: 0 }, { account_id: modal?.id, debit: 0, credit: Number(bankForm.opening) }],
      })
      if (e2) setError(errMsg(e2))
    }
    setAddBank(false)
    setBankForm({ name: '', bank_name: '', account_number: '', opening: '' })
    load()
  }
  const saveStmt = async () => {
    if (!stmt) return
    const { error } = await supabase.from('bank_accounts').update({ statement_balance: stmt.balance === '' ? null : Number(stmt.balance), statement_date: stmt.balance === '' ? null : stmt.date }).eq('id', stmt.bank.id)
    if (error) return setError(errMsg(error))
    setStmt(null); load()
  }
  const saveTf = async () => {
    if (!tf) return
    setError(null)
    const { error } = await supabase.rpc('transfer_between_accounts', { p_from: tf.from, p_to: tf.to, p_date: tf.date, p_amount: Number(tf.amount), p_note: tf.note.trim() || null })
    if (error) return setError(errMsg(error))
    setTf(null); load()
  }
  const cancelTf = async (id: string) => {
    if (!confirm('Batalkan transfer ini? Kedua mutasinya (keluar dan masuk) ikut dihapus.')) return
    const { error } = await supabase.rpc('cancel_transfer', { p_transfer: id })
    if (error) return setError(errMsg(error))
    load()
  }

  const expRows = [...flows.expenses.entries()].map(([id, v]) => ({ id, acc: coaById.get(id), ...v })).sort((a, b) => b.amount - a.amount)
  const expTotal = expRows.reduce((s, r) => s + r.amount, 0)
  const periodLabel = range ? `${tanggal(range[0])} – ${tanggal(range[1])}` : 'Semua periode'

  // cash flow report (same numbers as the Dashboard)
  const report = useMemo(() => {
    if (!cd) return null
    const items = flowItems(cd, range?.[0] ?? null, range?.[1] ?? null)
    const months = monthlyFlow(cd, 12)
    const avgOpex = avgMonthlyOpex(months, cd)
    const last3 = months.slice(-4, -1)
    const avgNet = last3.length ? last3.reduce((s, m) => s + m.net, 0) / last3.length : 0
    const avgOut = last3.length ? last3.reduce((s, m) => s + m.out, 0) / last3.length : 0
    return { items, months, avgOpex, avgNet, avgOut, buckets: projection(cd, avgOpex) }
  }, [cd, range?.[0], range?.[1]]) // eslint-disable-line react-hooks/exhaustive-deps
  const cashOpen = banks.reduce((s, b) => s + bal(open, b.coa_id), 0)
  const cashClose = banks.reduce((s, b) => s + bal(close, b.coa_id), 0)
  const recv = cd?.receivables ?? []
  const today0 = iso(new Date())
  const overdueAmt = recv.filter((r) => r.due && r.due < today0).reduce((s, r) => s + r.amount, 0)
  const payDue = (cd?.payables ?? []).filter((p) => !p.ordered).reduce((s, p) => s + p.amount, 0)

  return (
    <Need perm="keuangan/kas">
      <PageHeader title="Rekening & Kas" subtitle="Saldo tiap rekening, cek dengan rekening koran, transfer antar rekening, dan ke mana uang mengalir. Transaksi dicatat di Mutasi Bank."
        actions={<>
          <button className="btn btn-ghost" onClick={() => setAddBank(true)}><Landmark size={16} />Tambah rekening</button>
          <button className="btn btn-primary" disabled={banks.length < 2} onClick={() => setTf({ from: banks[0]?.id ?? '', to: banks[1]?.id ?? '', date: iso(new Date()), amount: '', note: '' })}><ArrowLeftRight size={16} />Transfer antar rekening</button>
        </>} />
      <ErrorBox error={error} />

      {/* balances and statement check */}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="card brand-gradient border-transparent p-5 text-white">
          <div className="text-xs font-semibold text-white/70">Total kas & bank</div>
          <div className="mt-2 text-2xl font-semibold tracking-tight">{rupiah(totalNow)}</div>
          <div className="mt-1 text-xs text-white/80">{lines.filter((l) => l.remaining > 0).length} mutasi belum dicocokkan</div>
        </div>
        {banks.map((b) => {
          const book = bal(now, b.coa_id)
          const n = unmatched(b.id)
          const diff = b.statement_balance === null ? null : b.statement_balance - (atStatement[b.id] ?? 0)
          return (
            <div key={b.id} className="card flex flex-col p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-slate-500">{b.name}{b.bank_name ? ` · ${b.bank_name}` : ''}{b.account_number ? ` · ${b.account_number}` : ''}</div>
              </div>
              <div className={`mt-2 text-2xl font-semibold tracking-tight ${book < 0 ? 'text-red-600' : ''}`}>{rupiah(book)}</div>
              <div className="mt-1 text-xs text-slate-500">Saldo menurut buku (jurnal)</div>
              <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-xs">
                {book < 0 && <div className="flex items-center gap-1.5 font-semibold text-red-600"><AlertTriangle size={13} />Saldo minus: cek mutasi yang salah nominal</div>}
                {diff === null ? (
                  <button className="font-semibold text-brand hover:underline" onClick={() => setStmt({ bank: b, balance: '', date: iso(new Date()) })}>Isi saldo dari rekening koran →</button>
                ) : (
                  <button className="flex w-full items-center gap-1.5 text-left" onClick={() => setStmt({ bank: b, balance: String(b.statement_balance), date: b.statement_date ?? iso(new Date()) })}>
                    {Math.abs(diff) < 1
                      ? <><CheckCircle2 size={13} className="text-lime-600" /><span>Cocok dengan rekening koran {tanggal(b.statement_date)}</span></>
                      : <><AlertTriangle size={13} className="text-amber-500" /><span><b className="text-amber-700">Selisih {rupiah(diff)}</b> vs rekening koran {tanggal(b.statement_date)}</span></>}
                    <Pencil size={11} className="ml-auto text-slate-400" />
                  </button>
                )}
                <Link to={`/keuangan/mutasi?bank=${b.id}`} className={`block ${n.length ? 'font-semibold text-amber-700' : 'text-slate-500'} hover:text-brand`}>
                  {n.length ? `${n.length} mutasi belum dicocokkan (${rupiah(n.reduce((s, l) => s + l.remaining, 0))}) →` : 'Semua mutasi sudah dicocokkan →'}
                </Link>
              </div>
            </div>
          )
        })}
      </div>

      {/* cash flow report */}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[15px] font-semibold">Laporan arus kas</h2>
        <PeriodFilter value={period} onChange={setPeriod} label="Periode" />
        <span className="text-xs text-slate-500">{periodLabel}</span>
        {report && <button className="btn btn-ghost ml-auto" onClick={() => downloadExcel('laporan-arus-kas', 'Arus kas', [
          { header: 'Keterangan', value: (r: { label: string; v: number | null; strong?: boolean }) => r.label, width: 48 },
          { header: 'Jumlah (Rp)', value: (r) => r.v, type: 'money', width: 18 },
        ], [
          ...(['op', 'inv', 'fin', 'open'] as const).flatMap((sec) => {
            const rows = report.items.filter((i) => i.section === sec)
            return rows.length || sec === 'op' ? [{ label: SECTION_LABEL[sec].toUpperCase(), v: null, strong: true }, ...rows.map((r) => ({ label: `   ${r.key.startsWith('acc:') ? `Beban: ${r.label}` : r.label}`, v: r.amount })), { label: 'Total', v: sumOf(report.items, sec), strong: true }, { label: '', v: null }] : []
          }),
          { label: 'Kenaikan (penurunan) kas bersih', v: sumOf(report.items), strong: true },
          { label: 'Saldo awal rekening / jurnal manual', v: cashClose - cashOpen - sumOf(report.items) },
          { label: 'Saldo kas & bank awal periode', v: cashOpen },
          { label: 'Saldo kas & bank akhir periode', v: cashClose, strong: true },
        ], `Laporan Arus Kas · ${periodLabel}`, { totals: false, bold: (r) => !!(r as { strong?: boolean }).strong })}>Download Excel</button>}
      </div>
      {report && (
        <>
          <div className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {([
              ['Uang masuk', rupiah(inflow(report.items)), 'tanpa transfer antar rekening'],
              ['Uang keluar', rupiah(outflow(report.items)), 'tanpa transfer antar rekening'],
              ['Arus kas bersih', signedRp(sumOf(report.items)), sumOf(report.items) >= 0 ? 'kas bertambah' : 'kas berkurang'],
              ['Arus kas operasi', signedRp(sumOf(report.items, 'op')), 'dari jualan dikurangi supplier & biaya'],
            ] as const).map(([l, v, sub]) => (
              <div key={l} className="card p-5"><div className="text-xs font-semibold text-slate-500">{l}</div><div className="mt-2 text-xl font-semibold tracking-tight">{v}</div><div className="mt-1 text-xs text-slate-500">{sub}</div></div>
            ))}
          </div>
          <div className="mb-6 grid gap-6 xl:grid-cols-5">
            <div className="card p-6 xl:col-span-3">
              <FlowStatement items={report.items} opening={cashOpen} closing={cashClose} period={periodLabel} />
            </div>
            <div className="space-y-6 xl:col-span-2">
              <div className="card p-6">
                <h3 className="mb-3 text-[15px] font-semibold">Proyeksi kas 90 hari</h3>
                <Projection buckets={report.buckets} start={cd?.cashNow ?? 0} avgOpex={report.avgOpex} />
              </div>
              <div className="card p-6">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold">Prioritas penagihan</h3>
                  <Link to="/invoice" className="text-sm text-brand">Semua invoice →</Link>
                </div>
                <CollectList rows={recv} />
              </div>
            </div>
          </div>
          <div className="card mb-6 p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
              <div><h3 className="text-[15px] font-semibold">Tren arus kas 12 bulan</h3><p className="text-xs text-slate-500">Arahkan kursor ke bulan untuk detail</p></div>
              <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm md:grid-cols-4">
                <div><div className="text-xs text-slate-500">Rata-rata masuk/bln</div><div className="font-semibold">{rupiah(report.avgOut + report.avgNet)}</div></div>
                <div><div className="text-xs text-slate-500">Rata-rata keluar/bln</div><div className="font-semibold">{rupiah(report.avgOut)}</div></div>
                <div><div className="text-xs text-slate-500">Piutang lewat jatuh tempo</div><div className={`font-semibold ${overdueAmt ? 'text-amber-700' : ''}`}>{rupiah(overdueAmt)}</div></div>
                <div>
                  <div className="text-xs text-slate-500">Daya tahan kas</div>
                  <div className="font-semibold">{report.avgNet >= 0 ? 'Arus kas positif' : `± ${Math.max(0, Math.floor((cd?.cashNow ?? 0) / -report.avgNet * 10) / 10).toString().replace('.', ',')} bulan`}</div>
                </div>
              </div>
            </div>
            <FlowChart months={report.months} height={220} />
            <p className="mt-4 text-xs text-slate-500">
              Rata-rata dari 3 bulan penuh terakhir. "Daya tahan kas" = saldo kas sekarang ({rupiah(cd?.cashNow ?? 0)}) dibagi rata-rata penurunan kas per bulan; hanya muncul bila kas cenderung turun.
              Utang PO yang harus dibayar: {rupiah(payDue)}.
            </p>
          </div>
        </>
      )}

      {/* cash flow per account */}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[15px] font-semibold">Arus kas per rekening</h2>
        <span className="text-xs text-slate-500">{periodLabel}</span>
        <button className="btn btn-ghost ml-auto" onClick={() => downloadExcel('arus-kas', 'Arus kas', [
          { header: 'Keterangan', value: (r: { label: string }) => r.label, width: 40 },
          ...banks.map((b) => ({ header: b.name, value: (r: { v: Record<string, number> }) => r.v[b.id], type: 'money' as const })),
          { header: 'Total', value: (r: { v: Record<string, number> }) => banks.reduce((s, b) => s + (r.v[b.id] ?? 0), 0), type: 'money' as const },
        ], [
          { label: 'Saldo awal', v: Object.fromEntries(banks.map((b) => [b.id, bal(open, b.coa_id)])) },
          ...IN_ROWS.map(([k, label]) => ({ label: `Masuk · ${label}`, v: Object.fromEntries(banks.map((b) => [b.id, flows.f[b.id]?.[k] ?? 0])) })),
          ...OUT_ROWS.map(([k, label]) => ({ label: `Keluar · ${label}`, v: Object.fromEntries(banks.map((b) => [b.id, -(flows.f[b.id]?.[k] ?? 0)])) })),
          { label: 'Saldo awal rekening / jurnal manual', v: Object.fromEntries(banks.map((b) => [b.id, other(b)])) },
          { label: 'Saldo akhir', v: Object.fromEntries(banks.map((b) => [b.id, bal(close, b.coa_id)])) },
        ], `Arus Kas per Rekening · ${periodLabel}`, { totals: false })}>Download Excel</button>
      </div>
      <div className="card mb-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50"><tr><th className="th">Keterangan</th>{banks.map((b) => <th key={b.id} className="th text-right">{b.name}</th>)}<th className="th text-right">Total</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            <FlowRow label="Saldo awal" strong values={banks.map((b) => bal(open, b.coa_id))} />
            <tr><td colSpan={banks.length + 2} className="bg-slate-50/60 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Uang masuk</td></tr>
            {IN_ROWS.map(([k, label]) => <FlowRow key={k} label={label} warn={k === 'in_open'} values={banks.map((b) => flows.f[b.id]?.[k] ?? 0)} />)}
            <tr><td colSpan={banks.length + 2} className="bg-slate-50/60 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Uang keluar</td></tr>
            {OUT_ROWS.map(([k, label]) => <FlowRow key={k} label={label} warn={k === 'out_open'} values={banks.map((b) => -(flows.f[b.id]?.[k] ?? 0))} />)}
            {banks.some((b) => Math.abs(other(b)) >= 1) && <FlowRow label="Saldo awal rekening / jurnal manual" hint="Perubahan saldo di luar Mutasi Bank" values={banks.map((b) => other(b))} />}
            <FlowRow label="Saldo akhir" strong values={banks.map((b) => bal(close, b.coa_id))} />
          </tbody>
        </table>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[15px] font-semibold">Biaya operasional per akun <span className="font-normal text-slate-500">· {periodLabel}</span></h2>
          <div className="card overflow-hidden">
            {expRows.length === 0 ? <Empty>Belum ada biaya di periode ini. Biaya dicatat di Mutasi Bank: buka mutasi keluar, lalu cocokkan ke akun biaya.</Empty> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr><th className="th">Akun beban</th><th className="th text-right">Transaksi</th><th className="th text-right">Jumlah</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {expRows.map((r) => (
                    <tr key={r.id}>
                      <td className="td">
                        <Link to={`/keuangan/mutasi?q=${encodeURIComponent(r.acc?.code ?? '')}`} className="font-semibold hover:text-brand">{r.acc?.code} {r.acc?.name}</Link>
                        <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${expTotal ? (r.amount / expTotal) * 100 : 0}%` }} /></div>
                      </td>
                      <td className="td text-right">{r.n}</td>
                      <td className="td text-right font-semibold">{rupiah(r.amount)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50"><td className="td font-semibold">Total</td><td className="td text-right">{expRows.reduce((s, r) => s + r.n, 0)}</td><td className="td text-right font-semibold">{rupiah(expTotal)}</td></tr>
                </tbody>
              </table>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">Mencatat biaya baru: <Link to="/keuangan/mutasi?new=out" className="font-semibold text-brand">Mutasi Bank → Baru (uang keluar)</Link>, atau upload mutasi, lalu cocokkan ke akun biaya.</p>
        </div>

        <div>
          <h2 className="mb-3 text-[15px] font-semibold">Transfer antar rekening</h2>
          <div className="card overflow-hidden">
            {transfers.length === 0 ? <Empty>Belum ada transfer. Gunakan untuk setor tunai ke bank, tarik tunai, atau pindah dana antar bank.</Empty> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr><th className="th">Tanggal</th><th className="th">Dari → ke</th><th className="th text-right">Jumlah</th><th className="th w-10" /></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {transfers.slice(0, 30).map((t) => (
                    <tr key={t.id}>
                      <td className="td whitespace-nowrap">{tanggal(t.date)}</td>
                      <td className="td"><span className="font-semibold">{bankName(t.from)}</span> → <span className="font-semibold">{bankName(t.to)}</span>{t.note && <div className="text-xs text-slate-500">{t.note}</div>}</td>
                      <td className="td text-right font-semibold">{rupiah(t.amount)}</td>
                      <td className="td"><button className="text-slate-400 hover:text-ink" title="Batalkan transfer" onClick={() => cancelTf(t.id)}><Undo2 size={15} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <Modal title="Transfer antar rekening" open={!!tf} onClose={() => setTf(null)}>
        {tf && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Dari rekening"><select className="input" value={tf.from} onChange={(e) => setTf({ ...tf, from: e.target.value })}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name} ({rupiah(bal(now, b.coa_id))})</option>)}</select></Field>
            <Field label="Ke rekening"><select className="input" value={tf.to} onChange={(e) => setTf({ ...tf, to: e.target.value })}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Tanggal"><input className="input" type="date" value={tf.date} onChange={(e) => setTf({ ...tf, date: e.target.value })} /></Field>
            <Field label="Jumlah (Rp)"><input className="input" type="number" min="1" value={tf.amount} onChange={(e) => setTf({ ...tf, amount: e.target.value })} /></Field>
            <Field label="Catatan (opsional)" className="sm:col-span-2"><input className="input" placeholder="mis. setor tunai hasil event" value={tf.note} onChange={(e) => setTf({ ...tf, note: e.target.value })} /></Field>
            {Number(tf.amount) > bal(now, banks.find((b) => b.id === tf.from)?.coa_id ?? '') && <p className="sm:col-span-2 flex items-center gap-1.5 text-xs font-semibold text-amber-700"><AlertTriangle size={13} />Jumlah melebihi saldo rekening asal.</p>}
            <p className="sm:col-span-2 text-xs text-slate-500">Tercatat sebagai mutasi keluar di rekening asal dan mutasi masuk di rekening tujuan, keduanya langsung cocok. Bila mutasi bank yang diupload nanti berisi transfer yang sama, hapus baris duplikatnya di Mutasi Bank.</p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setTf(null)}>Batal</button>
          <button className="btn btn-primary" disabled={!tf || !Number(tf.amount) || tf.from === tf.to} onClick={saveTf}>Simpan transfer</button>
        </div>
      </Modal>

      <Modal title={stmt ? `Saldo rekening koran · ${stmt.bank.name}` : ''} open={!!stmt} onClose={() => setStmt(null)}>
        {stmt && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Per tanggal"><input className="input" type="date" value={stmt.date} onChange={(e) => setStmt({ ...stmt, date: e.target.value })} /></Field>
            <Field label="Saldo akhir di bank (Rp)"><input className="input" type="number" value={stmt.balance} placeholder="kosongkan untuk menghapus" onChange={(e) => setStmt({ ...stmt, balance: e.target.value })} /></Field>
            <p className="sm:col-span-2 text-xs text-slate-500">Ambil dari rekening koran / internet banking. Sistem membandingkannya dengan saldo buku pada tanggal yang sama. Jika berbeda, biasanya ada mutasi yang belum diupload/dicatat, atau salah nominal.</p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setStmt(null)}>Batal</button>
          <button className="btn btn-primary" onClick={saveStmt}>Simpan</button>
        </div>
      </Modal>

      <Modal title="Tambah Rekening" open={addBank} onClose={() => setAddBank(false)}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Nama rekening"><input className="input" placeholder="mis. BCA Operasional" value={bankForm.name} onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })} /></Field>
          <Field label="Bank"><input className="input" placeholder="BCA" value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} /></Field>
          <Field label="No. rekening"><input className="input" value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} /></Field>
          <Field label="Saldo awal (opsional)"><input className="input" type="number" min="0" value={bankForm.opening} onChange={(e) => setBankForm({ ...bankForm, opening: e.target.value })} /></Field>
        </div>
        <p className="mt-3 text-xs text-slate-500">Saldo awal dicatat sebagai setoran Modal Pemilik.</p>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAddBank(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!bankForm.name} onClick={saveBank}>Simpan</button>
        </div>
      </Modal>
    </Need>
  )
}

function FlowRow({ label, values, strong, warn, hint }: { label: string; values: number[]; strong?: boolean; warn?: boolean; hint?: string }) {
  const total = values.reduce((s, v) => s + v, 0)
  const cls = (v: number) => `td whitespace-nowrap text-right ${strong ? 'font-semibold' : ''} ${warn && v !== 0 ? 'font-semibold text-amber-700' : v < 0 && !strong ? 'text-red-600' : ''}`
  const fmt = (v: number) => (v === 0 && !strong ? '–' : v < 0 ? `-${rupiah(-v)}` : rupiah(v))
  return (
    <tr className={strong ? 'bg-slate-50' : ''}>
      <td className={`td ${strong ? 'font-semibold' : 'pl-7'}`}>{label}{hint && <div className="text-[11px] text-slate-400">{hint}</div>}</td>
      {values.map((v, i) => <td key={i} className={cls(v)}>{fmt(v)}</td>)}
      <td className={cls(total)}>{fmt(total)}</td>
    </tr>
  )
}
