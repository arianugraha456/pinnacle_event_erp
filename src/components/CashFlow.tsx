import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Table2, BarChart3 } from 'lucide-react'
import { rupiah, tanggal } from '../lib/format'
import { SECTION_LABEL, signedRp, sumOf, type Bucket, type FlowItem, type MonthFlow, type Receivable, type Section } from '../lib/cashflow'

const short = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  return a >= 1e9 ? `${s}${(a / 1e9).toFixed(1).replace('.', ',')} M` : a >= 1e6 ? `${s}${(a / 1e6).toFixed(1).replace('.', ',')} jt` : a >= 1e3 ? `${s}${Math.round(a / 1e3)} rb` : `${s}${a}`
}

/**
 * Money in above the baseline, money out below, net as a tick: one Rupiah scale.
 * In = brand blue, out = neutral slate; direction is also carried by position, legend and table view.
 */
export function FlowChart({ months, height = 200, table = true }: { months: MonthFlow[]; height?: number; table?: boolean }) {
  const [hover, setHover] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const max = Math.max(1, ...months.map((m) => Math.max(m.in, m.out)))
  const half = height / 2
  const y = (v: number) => (v / max) * (half - 6)
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand" />Uang masuk</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />Uang keluar</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-ink" />Arus kas bersih</span>
        {table && <button className="ml-auto flex items-center gap-1 text-slate-500 hover:text-ink" onClick={() => setAsTable(!asTable)}>
          {asTable ? <><BarChart3 size={13} />Grafik</> : <><Table2 size={13} />Tabel</>}</button>}
      </div>
      {asTable ? (
        <div className="max-h-[300px] overflow-y-auto rounded-lg border border-slate-100">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50"><tr><th className="th">Bulan</th><th className="th text-right">Masuk</th><th className="th text-right">Keluar</th><th className="th text-right">Bersih</th><th className="th text-right">Operasi</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...months].reverse().map((m) => (
                <tr key={m.month}><td className="td">{m.label}</td><td className="td text-right">{rupiah(m.in)}</td><td className="td text-right">{rupiah(m.out)}</td>
                  <td className="td text-right font-semibold">{signedRp(m.net)}</td><td className="td text-right">{signedRp(m.op)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <div className="relative flex gap-1.5" style={{ height }} onMouseLeave={() => setHover(null)}>
            <div className="pointer-events-none absolute inset-x-0 border-t border-slate-200" style={{ top: half }} />
            {months.map((m, i) => (
              <div key={m.month} className="relative flex-1 cursor-default" onMouseEnter={() => setHover(i)}>
                {hover === i && <div className="absolute inset-y-0 -inset-x-0.5 rounded bg-slate-100/70" />}
                <div className="absolute inset-x-[18%] rounded-t-[4px] bg-brand" style={{ bottom: half + 1, height: Math.max(m.in ? 2 : 0, y(m.in)) }} />
                <div className="absolute inset-x-[18%] rounded-b-[4px] bg-slate-500" style={{ top: half + 1, height: Math.max(m.out ? 2 : 0, y(m.out)) }} />
                {(m.in > 0 || m.out > 0) && <div className="absolute inset-x-[6%] h-0.5 rounded bg-ink" style={{ top: half - y(m.net) - 1 }} />}
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            {months.map((m, i) => <div key={m.month} className={`flex-1 text-center text-[11px] ${hover === i ? 'font-semibold text-ink' : 'text-slate-500'}`}>{m.label.split(' ')[0]}</div>)}
          </div>
          {hover !== null && (() => {
            const m = months[hover]
            const left = `${((hover + 0.5) / months.length) * 100}%`
            return (
              <div className="pointer-events-none absolute top-0 z-10 w-52 -translate-x-1/2 rounded-lg bg-night px-3 py-2 text-xs text-white shadow-lg" style={{ left: `clamp(104px, ${left}, calc(100% - 104px))` }}>
                <div className="mb-1 font-semibold">{m.label}</div>
                <div className="flex justify-between"><span className="text-white/70">Masuk</span><span>{rupiah(m.in)}</span></div>
                <div className="flex justify-between"><span className="text-white/70">Keluar</span><span>{rupiah(m.out)}</span></div>
                <div className="mt-1 flex justify-between border-t border-white/20 pt-1 font-semibold"><span>Bersih</span><span>{signedRp(m.net)}</span></div>
              </div>
            )
          })()}
          <div className="pointer-events-none absolute -left-1 top-0 text-[10px] text-slate-400">{short(max)}</div>
          <div className="pointer-events-none absolute -left-1 text-[10px] text-slate-400" style={{ top: height - 12 }}>-{short(max)}</div>
        </div>
      )}
    </div>
  )
}

const ORDER: Section[] = ['op', 'inv', 'fin', 'open']
const KEY_ORDER = ['customer', 'other_income', 'other_in', 'supplier']

/** Direct-method cash flow statement. */
export function FlowStatement({ items, opening, closing, period }: { items: FlowItem[]; opening: number; closing: number; period: string }) {
  const net = sumOf(items)
  const outside = closing - opening - net
  const rank = (i: FlowItem) => { const k = KEY_ORDER.indexOf(i.key); return k >= 0 ? k : i.amount > 0 ? 50 : 60 + (i.key.startsWith('acc:5') ? 0 : 1) }
  return (
    <div className="text-sm">
      <div className="mb-3 text-xs text-slate-500">Metode langsung · {period}</div>
      {ORDER.map((s) => {
        const rows = items.filter((i) => i.section === s).sort((a, b) => rank(a) - rank(b) || a.amount - b.amount)
        if (!rows.length && s !== 'op') return null
        return (
          <div key={s} className="mb-4">
            <div className={`text-xs font-semibold uppercase tracking-wide ${s === 'open' ? 'text-amber-700' : 'text-slate-500'}`}>{SECTION_LABEL[s]}</div>
            {rows.length === 0 && <div className="py-1.5 pl-4 text-slate-400">Tidak ada</div>}
            {rows.map((r) => (
              <div key={r.key} className="flex justify-between py-1.5 pl-4">
                <span>{r.key.startsWith('acc:') ? `Beban: ${r.label.replace(/^Beban /, '')}` : r.label}</span>
                <span className={`tabular-nums ${r.amount < 0 ? 'text-slate-600' : ''}`}>{signedRp(r.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-100 py-1.5 font-semibold">
              <span>{s === 'open' ? 'Total belum diklasifikasikan' : `Kas bersih ${s === 'op' ? 'operasi' : s === 'inv' ? 'investasi' : 'pendanaan'}`}</span>
              <span className="tabular-nums">{signedRp(sumOf(items, s))}</span>
            </div>
            {s === 'open' && <Link to="/keuangan/mutasi" className="text-xs font-semibold text-brand">Cocokkan di Mutasi Bank agar masuk kategori yang benar →</Link>}
          </div>
        )
      })}
      <div className="space-y-1 rounded-xl bg-slate-50 px-4 py-3">
        <div className="flex justify-between font-semibold"><span>Kenaikan (penurunan) kas bersih</span><span className="tabular-nums">{signedRp(net)}</span></div>
        {Math.abs(outside) >= 1 && <div className="flex justify-between text-slate-500"><span>Saldo awal rekening / jurnal manual</span><span className="tabular-nums">{signedRp(outside)}</span></div>}
        <div className="flex justify-between text-slate-600"><span>Saldo kas & bank awal periode</span><span className="tabular-nums">{signedRp(opening)}</span></div>
        <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold"><span>Saldo kas & bank akhir periode</span><span className="tabular-nums">{signedRp(closing)}</span></div>
      </div>
    </div>
  )
}

/** 90-day outlook: when money is expected in and out, and the running balance. */
export function Projection({ buckets, start, avgOpex }: { buckets: Bucket[]; start: number; avgOpex: number }) {
  const low = buckets.find((b) => b.balance < 0)
  return (
    <div className="text-sm">
      <div className={`mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${low ? 'bg-amber-50 text-amber-700' : 'bg-lime-20 text-ink'}`}>
        {low ? <AlertTriangle size={14} className="mt-px shrink-0" /> : <CheckCircle2 size={14} className="mt-px shrink-0 text-lime-700" />}
        <span>{low ? <>Saldo diperkirakan <b>minus</b> pada periode <b>{low.label}</b>. Percepat penagihan atau tunda pengeluaran.</> : 'Saldo diperkirakan tetap positif 90 hari ke depan.'}</span>
      </div>
      <table className="w-full">
        <thead><tr className="border-b border-slate-100 text-xs text-slate-500">
          <th className="py-2 text-left font-semibold">Periode</th><th className="text-right font-semibold">Tagihan masuk</th><th className="text-right font-semibold">PO & biaya</th><th className="text-right font-semibold">Saldo</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          <tr><td className="py-2 text-slate-500">Saldo sekarang</td><td /><td /><td className="text-right font-semibold tabular-nums">{signedRp(start)}</td></tr>
          {buckets.map((b) => (
            <tr key={b.key}>
              <td className="py-2">{b.label}</td>
              <td className="text-right tabular-nums">{b.receipts ? `+${rupiah(b.receipts)}` : '–'}</td>
              <td className="text-right tabular-nums text-slate-600">{b.payments + b.opex ? `-${rupiah(b.payments + b.opex)}` : '–'}</td>
              <td className={`text-right font-semibold tabular-nums ${b.balance < 0 ? 'text-amber-700' : ''}`}>{signedRp(b.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
        Asumsi: invoice dibayar tepat pada jatuh tempo, PO diterima dibayar segera dan PO dipesan dibayar pada tanggal perkiraan datang,
        plus biaya operasional rata-rata {rupiah(avgOpex)}/bulan (3 bulan terakhir). Tagihan yang sudah lewat jatuh tempo dianggap tertagih segera.
      </p>
    </div>
  )
}

/** Overdue and soon-due invoices: who to chase first. */
export function CollectList({ rows, limit = 6 }: { rows: Receivable[]; limit?: number }) {
  const today = new Date().toISOString().slice(0, 10)
  const list = [...rows].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999')).slice(0, limit)
  if (!list.length) return <p className="text-sm text-slate-500">Tidak ada tagihan terbuka.</p>
  return (
    <div className="-mx-2 divide-y divide-slate-100">
      {list.map((r) => {
        const late = !!r.due && r.due < today
        return (
          <Link key={r.id} to={`/invoice/${r.id}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm hover:bg-slate-50">
            <span className="min-w-0"><span className="block truncate font-semibold">{r.party}</span><span className="text-xs text-slate-500">{r.number}</span></span>
            <span className="shrink-0 text-right"><span className="block font-semibold tabular-nums">{rupiah(r.amount)}</span>
              <span className={`text-xs ${late ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>{late ? 'lewat ' : 'jatuh tempo '}{tanggal(r.due)}</span></span>
          </Link>
        )
      })}
    </div>
  )
}
