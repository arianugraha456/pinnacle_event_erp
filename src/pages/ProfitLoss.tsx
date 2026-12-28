import { useEffect, useState } from 'react'
import { FileSpreadsheet, Printer } from 'lucide-react'
import { PageHeader, ErrorBox } from '../components/ui'
import { Need } from '../components/Owner'
import { DocHeader } from '../components/DocHeader'
import { downloadExcel } from '../lib/excel'
import { balances, monthlyProfit, PERIODS, periodRange, type Balance, type MonthRow } from '../lib/finance'
import { angka, errMsg, rupiah, tanggal } from '../lib/format'
import { ChecksPanel, LedgerModal, loadChecks, type Check, type LedgerAccount } from '../components/Ledger'

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function Row({ label, value, strong, indent, muted, onClick }: { label: string; value: number; strong?: boolean; indent?: boolean; muted?: boolean; onClick?: () => void }) {
  return (
    <div className={`flex justify-between py-2 text-sm ${strong ? 'font-semibold' : ''} ${indent ? 'pl-4' : ''} ${muted ? 'text-slate-500' : ''}`}>
      {onClick ? <button className="text-left hover:text-brand hover:underline print:no-underline" title="Lihat buku besar" onClick={onClick}>{label}</button> : <span>{label}</span>}<span className="tabular-nums">{value < 0 ? `(${rupiah(-value)})` : rupiah(value)}</span>
    </div>
  )
}

export function NetChart({ months }: { months: MonthRow[] }) {
  const max = Math.max(...months.map((m) => Math.abs(m.net)), 1)
  const hasNeg = months.some((m) => m.net < 0)
  return (
    <div>
      <div className={`relative flex h-48 gap-2 ${hasNeg ? '' : 'items-end'} border-b border-slate-200`}>
        {months.map((m, i) => {
          const d = new Date(m.month)
          const h = (Math.abs(m.net) / max) * (hasNeg ? 50 : 100)
          return (
            <div key={m.month} className="group relative flex h-full flex-1 flex-col justify-end">
              <div className="pointer-events-none absolute left-1/2 top-0 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-night px-2.5 py-1.5 text-xs text-white group-hover:block">
                {BULAN[d.getMonth()]} {d.getFullYear()}: laba {rupiah(m.net)} · pendapatan {rupiah(m.revenue)}
              </div>
              <div style={{ height: hasNeg ? '50%' : `${h}%` }} className="flex flex-col justify-end">
                {(!hasNeg || m.net >= 0) && <div className={`mx-auto w-full max-w-10 rounded-t-[4px] ${i === months.length - 1 ? 'bg-brand' : 'bg-brand-40 group-hover:bg-brand-60'}`} style={{ height: hasNeg ? `${h * 2}%` : '100%' }} />}
              </div>
              {hasNeg && <div className="h-1/2">{m.net < 0 && <div className="mx-auto w-full max-w-10 rounded-b-[4px] bg-night" style={{ height: `${h * 2}%` }} />}</div>}
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex gap-2">
        {months.map((m) => { const d = new Date(m.month); return <div key={m.month} className="flex-1 text-center text-[11px] text-slate-500">{BULAN[d.getMonth()]}</div> })}
      </div>
    </div>
  )
}

export default function ProfitLoss() {
  const [period, setPeriod] = useState('this_month')
  const [[from, to], setRange] = useState(periodRange('this_month'))
  const [rows, setRows] = useState<Balance[]>([])
  const [months, setMonths] = useState<MonthRow[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (period !== 'custom') setRange(periodRange(period)) }, [period])
  useEffect(() => { balances(from, to).then(setRows).catch((e) => setError(errMsg(e))) }, [from, to])
  const [checks, setChecks] = useState<Check[] | null>(null)
  const [ledger, setLedger] = useState<LedgerAccount | null>(null)
  useEffect(() => { setChecks(null); loadChecks('pnl_checks', { p_from: from, p_to: to }).then(setChecks).catch((e) => setError(errMsg(e))) }, [from, to])
  useEffect(() => { monthlyProfit(12).then(setMonths).catch(() => {}) }, [])

  const revenue = rows.filter((r) => r.type === 'revenue' && r.balance !== 0)
  const cogs = rows.filter((r) => r.type === 'expense' && r.code.startsWith('5-') && r.balance !== 0)
  const opex = rows.filter((r) => r.type === 'expense' && !r.code.startsWith('5-') && r.balance !== 0)
  const sum = (a: Balance[]) => a.reduce((t, r) => t + r.balance, 0)
  const openCode = (code: string) => { const r = rows.find((b) => b.code === code.split(',')[0].trim()); if (r) setLedger(r) }
  const totalRev = sum(revenue), totalCogs = sum(cogs), gross = totalRev - totalCogs, totalOpex = sum(opex), net = gross - totalOpex

  return (
    <Need perm="keuangan/laba-rugi">
      <PageHeader title="Laba Rugi" subtitle="Profit & Loss dari jurnal otomatis (invoice, HPP bahan, biaya)"
        actions={<>
          <button className="btn btn-ghost" onClick={() => {
            type R = { label: string; value: number | null; strong?: boolean }
            const L: R[] = [
              { label: 'PENDAPATAN', value: null, strong: true }, ...revenue.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total pendapatan', value: totalRev, strong: true },
              { label: '', value: null },
              { label: 'HARGA POKOK PENJUALAN', value: null, strong: true }, ...cogs.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total HPP', value: totalCogs, strong: true },
              { label: 'LABA KOTOR', value: gross, strong: true },
              { label: '', value: null },
              { label: 'BEBAN OPERASIONAL', value: null, strong: true }, ...opex.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total beban operasional', value: totalOpex, strong: true },
              { label: '', value: null },
              { label: 'LABA (RUGI) BERSIH', value: net, strong: true },
            ]
            return downloadExcel('laba-rugi', 'Laba Rugi', [
              { header: 'Keterangan', value: (r: R) => r.label, width: 46 },
              { header: 'Jumlah (Rp)', value: (r) => r.value, type: 'money', width: 18 },
            ], L, `Laporan Laba Rugi · ${tanggal(from)} – ${tanggal(to)}`, { totals: false, bold: (r) => !!r.strong })
          }}><FileSpreadsheet size={16} />Download Excel</button>
          <button className="btn btn-ghost" onClick={() => window.print()}><Printer size={16} />Cetak / PDF</button>
        </>} />
      <ErrorBox error={error} />
      <div className="no-print mb-6 flex flex-wrap items-center gap-2">
        {PERIODS.map((p) => (
          <button key={p.key} onClick={() => setPeriod(p.key)} className={`rounded-full px-3 py-1 text-sm ${period === p.key ? 'bg-night text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{p.label}</button>
        ))}
        {period === 'custom' && <>
          <input type="date" className="input w-40" value={from} onChange={(e) => setRange([e.target.value, to])} />
          <span className="text-sm text-slate-500">s/d</span>
          <input type="date" className="input w-40" value={to} onChange={(e) => setRange([from, e.target.value])} />
        </>}
      </div>

      <div className="mb-6 grid gap-4 md:grid-cols-4 no-print">
        {[['Pendapatan', totalRev], ['Laba kotor', gross], ['Beban operasional', totalOpex], ['Laba bersih', net]].map(([l, v], i) => (
          <div key={l as string} className={`card p-5 ${i === 3 ? 'brand-gradient border-transparent text-white' : ''}`}>
            <div className={`text-xs font-semibold ${i === 3 ? 'text-white/70' : 'text-slate-500'}`}>{l}</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight">{rupiah(v as number)}</div>
            {i === 1 && totalRev > 0 && <div className="mt-1 text-xs text-slate-500">margin kotor {angka((gross / totalRev) * 100)}%</div>}
            {i === 3 && totalRev > 0 && <div className="mt-1 text-xs text-white/80">margin bersih {angka((net / totalRev) * 100)}%</div>}
          </div>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="card print-area p-8 xl:col-span-3">
          <div className="hidden print:block"><DocHeader title="Laba Rugi" number={`${tanggal(from)} – ${tanggal(to)}`} /></div>
          <div className="mb-4 text-sm text-slate-500 print:hidden">Periode {tanggal(from)} – {tanggal(to)}</div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pendapatan</div>
          {revenue.map((r) => <Row key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={() => setLedger(r)} />)}
          <div className="border-t border-slate-100"><Row strong label="Total pendapatan" value={totalRev} /></div>

          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Harga pokok penjualan</div>
          {cogs.map((r) => <Row key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={() => setLedger(r)} />)}
          <div className="border-t border-slate-100"><Row strong label="Total HPP" value={totalCogs} /></div>
          <div className="my-2 rounded-xl bg-slate-50 px-3"><Row strong label="Laba kotor" value={gross} /></div>

          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Beban operasional</div>
          {opex.length === 0 && <Row indent muted label="Belum ada beban tercatat" value={0} />}
          {opex.map((r) => <Row key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={() => setLedger(r)} />)}
          <div className="border-t border-slate-100"><Row strong label="Total beban operasional" value={totalOpex} /></div>

          <div className="mt-4 rounded-xl bg-night px-4 text-white"><Row strong label="Laba (rugi) bersih" value={net} /></div>
        </div>
        <div className="card no-print h-fit p-6 xl:col-span-2">
          <h2 className="mb-1 text-[15px] font-semibold">Laba bersih 12 bulan</h2>
          <p className="mb-5 text-xs text-slate-500">Arahkan kursor ke batang untuk detail</p>
          <NetChart months={months} />
          <table className="mt-6 w-full text-sm">
            <thead><tr className="border-b border-slate-100 text-xs text-slate-500"><th className="py-2 text-left font-semibold">Bulan</th><th className="text-right font-semibold">Pendapatan</th><th className="text-right font-semibold">Laba</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {months.slice().reverse().filter((m) => m.revenue || m.net).map((m) => { const d = new Date(m.month); return (
                <tr key={m.month}><td className="py-2">{BULAN[d.getMonth()]} {d.getFullYear()}</td><td className="text-right">{rupiah(m.revenue)}</td><td className="text-right font-semibold">{rupiah(m.net)}</td></tr>) })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="mt-6"><ChecksPanel title="Cek saldo laba rugi" sub={`Periode ${tanggal(from)} – ${tanggal(to)} · klik akun untuk buku besar`} checks={checks} onOpen={openCode} /></div>
      <LedgerModal account={ledger} from={from} to={to} onClose={() => setLedger(null)} />
    </Need>
  )
}
