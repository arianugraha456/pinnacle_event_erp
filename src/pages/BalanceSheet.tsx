import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, FileSpreadsheet, Printer } from 'lucide-react'
import { ErrorBox, PageHeader } from '../components/ui'
import { Need } from '../components/Owner'
import { DocHeader } from '../components/DocHeader'
import { downloadExcel } from '../lib/excel'
import { balances, iso, type Balance } from '../lib/finance'
import { errMsg, rupiah, tanggal } from '../lib/format'
import { ChecksPanel, LedgerModal, loadChecks, type Check, type LedgerAccount } from '../components/Ledger'

function Line({ label, value, strong, indent, onClick }: { label: string; value: number; strong?: boolean; indent?: boolean; onClick?: () => void }) {
  return (
    <div className={`flex justify-between py-2 text-sm ${strong ? 'font-semibold' : ''} ${indent ? 'pl-4' : ''}`}>
      {onClick ? <button className="text-left hover:text-brand hover:underline print:no-underline" title="Lihat buku besar" onClick={onClick}>{label}</button> : <span>{label}</span>}<span className="tabular-nums">{value < 0 ? `(${rupiah(-value)})` : rupiah(value)}</span>
    </div>
  )
}

export default function BalanceSheet() {
  const [asOf, setAsOf] = useState(iso(new Date()))
  const [all, setAll] = useState<Balance[]>([])
  const [prior, setPrior] = useState<Balance[]>([])
  const [error, setError] = useState<string | null>(null)
  const [checks, setChecks] = useState<Check[] | null>(null)
  const [ledger, setLedger] = useState<LedgerAccount | null>(null)
  useEffect(() => { loadChecks('balance_checks').then(setChecks).catch((e) => setError(errMsg(e))) }, [])
  // /keuangan/neraca?akun=1-1400 opens that account's ledger
  const [params, setParams] = useSearchParams()
  const askedCode = params.get('akun')
  useEffect(() => {
    if (!askedCode || !all.length) return
    const r = all.find((b) => b.code === askedCode)
    if (r) setLedger(r)
    setParams({}, { replace: true })
  }, [askedCode, all, setParams])

  useEffect(() => {
    const prevEnd = iso(new Date(Number(asOf.slice(0, 4)), 0, 0))
    Promise.all([balances(null, asOf), balances(null, prevEnd)])
      .then(([a, p]) => { setAll(a); setPrior(p) })
      .catch((e) => setError(errMsg(e)))
  }, [asOf])

  const nz = (t: string) => all.filter((r) => r.type === t && r.balance !== 0)
  const sum = (a: Balance[]) => a.reduce((t, r) => t + r.balance, 0)
  const netOf = (rows: Balance[]) => sum(rows.filter((r) => r.type === 'revenue')) - sum(rows.filter((r) => r.type === 'expense'))

  const assets = nz('asset')
  const current = assets.filter((r) => r.code.startsWith('1-1'))
  const fixed = assets.filter((r) => !r.code.startsWith('1-1'))
  const liabilities = nz('liability')
  const equity = nz('equity')
  const retained = netOf(prior)
  const currentYear = netOf(all) - retained

  const totalAssets = sum(assets)
  const totalLiab = sum(liabilities)
  const totalEquity = sum(equity) + retained + currentYear
  const open = (r: Balance) => () => setLedger(r)
  // a check row can cover several accounts ("1-1400, 1-1410"): open the first
  const openCode = (code: string) => { const r = all.find((b) => b.code === code.split(',')[0].trim()); if (r) setLedger(r) }
  const balanced = Math.abs(totalAssets - (totalLiab + totalEquity)) < 1

  return (
    <Need perm="keuangan/neraca">
      <PageHeader title="Neraca" subtitle="Posisi keuangan (aset, kewajiban, ekuitas) per tanggal"
        actions={<>
          <input type="date" className="input w-44" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
          <button className="btn btn-ghost" onClick={() => {
            type R = { label: string; value: number | null; strong?: boolean }
            const L: R[] = [
              { label: 'ASET', value: null, strong: true },
              { label: 'Aset lancar', value: null, strong: true }, ...current.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total aset lancar', value: sum(current), strong: true },
              ...(fixed.length ? [{ label: 'Aset tetap', value: null, strong: true }, ...fixed.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total aset tetap', value: sum(fixed), strong: true }] : []),
              { label: 'TOTAL ASET', value: totalAssets, strong: true },
              { label: '', value: null },
              { label: 'KEWAJIBAN', value: null, strong: true }, ...liabilities.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })), { label: 'Total kewajiban', value: totalLiab, strong: true },
              { label: 'EKUITAS', value: null, strong: true }, ...equity.map((r) => ({ label: `   ${r.code} ${r.name}`, value: r.balance })),
              { label: '   Laba ditahan (tahun lalu)', value: retained }, { label: '   Laba tahun berjalan', value: currentYear }, { label: 'Total ekuitas', value: totalEquity, strong: true },
              { label: 'TOTAL KEWAJIBAN & EKUITAS', value: totalLiab + totalEquity, strong: true },
            ]
            return downloadExcel('neraca', 'Neraca', [
              { header: 'Keterangan', value: (r: R) => r.label, width: 46 },
              { header: 'Jumlah (Rp)', value: (r) => r.value, type: 'money', width: 18 },
            ], L, `Neraca per ${tanggal(asOf)}`, { totals: false, bold: (r) => !!r.strong })
          }}><FileSpreadsheet size={16} />Excel</button>
          <button className="btn btn-ghost" onClick={() => window.print()}><Printer size={16} />Cetak / PDF</button>
        </>} />
      <ErrorBox error={error} />
      <div className={`no-print mb-6 flex items-center gap-2 rounded-xl px-4 py-3 text-sm ${balanced ? 'bg-lime-20 text-ink' : 'bg-night text-white'}`}>
        <CheckCircle2 size={16} />{balanced ? 'Neraca seimbang: total aset = kewajiban + ekuitas.' : 'Neraca tidak seimbang. Periksa jurnal manual.'}
      </div>
      <div className="card print-area mx-auto mb-6 max-w-4xl p-8">
        <div className="hidden print:block"><DocHeader title="Neraca" number={`Per ${tanggal(asOf)}`} /></div>
        <div className="space-y-10">
          <div>
            <h2 className="mb-2 text-[15px] font-semibold">Aset</h2>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Aset lancar</div>
            {current.map((r) => <Line key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={open(r)} />)}
            <div className="border-t border-slate-100"><Line strong label="Total aset lancar" value={sum(current)} /></div>
            {fixed.length > 0 && <>
              <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Aset tetap</div>
              {fixed.map((r) => <Line key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={open(r)} />)}
              <div className="border-t border-slate-100"><Line strong label="Total aset tetap" value={sum(fixed)} /></div>
            </>}
            <div className="mt-4 rounded-xl bg-night px-4 text-white"><Line strong label="TOTAL ASET" value={totalAssets} /></div>
          </div>
          <div>
            <h2 className="mb-2 text-[15px] font-semibold">Kewajiban & Ekuitas</h2>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Kewajiban</div>
            {liabilities.length === 0 && <Line indent label="Belum ada kewajiban" value={0} />}
            {liabilities.map((r) => <Line key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={open(r)} />)}
            <div className="border-t border-slate-100"><Line strong label="Total kewajiban" value={totalLiab} /></div>
            <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Ekuitas</div>
            {equity.map((r) => <Line key={r.code} indent label={`${r.code} ${r.name}`} value={r.balance} onClick={open(r)} />)}
            <Line indent label="Laba ditahan (tahun lalu)" value={retained} />
            <Line indent label="Laba tahun berjalan" value={currentYear} />
            <div className="border-t border-slate-100"><Line strong label="Total ekuitas" value={totalEquity} /></div>
            <div className="mt-4 rounded-xl bg-night px-4 text-white"><Line strong label="TOTAL KEWAJIBAN & EKUITAS" value={totalLiab + totalEquity} /></div>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-4xl"><ChecksPanel title="Cek saldo neraca" sub="Klik akun untuk buku besar" checks={checks} onOpen={openCode} /></div>
      <LedgerModal account={ledger} from={null} to={asOf} onClose={() => setLedger(null)} />
    </Need>
  )
}
