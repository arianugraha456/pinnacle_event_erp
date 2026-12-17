import { PrintDoc } from '../../components/PrintDoc'
import { rupiah, tanggal } from '../../lib/format'
import { EMPLOYMENT, monthLabel, slipRows, takeHomeDeduction, takeHomeIncome, type PayrollLine, type PayrollRun } from '../../lib/hr'

function Rows({ title, rows, total, tone }: { title: string; rows: [string, number][]; total: number; tone: 'in' | 'out' }) {
  return (
    <div className="min-w-0 flex-1">
      <div className={`mb-2 text-[11px] font-semibold uppercase tracking-wider ${tone === 'in' ? 'text-brand' : 'text-rose-600'}`}>{title}</div>
      <table className="w-full text-sm">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-slate-100">
              <td className="py-1.5 pr-3 text-slate-600">{k}</td>
              <td className="py-1.5 text-right tabular-nums">{rupiah(v)}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="py-1.5 text-slate-400">–</td></tr>}
          <tr><td className="pt-2 font-semibold">Total</td><td className="pt-2 text-right font-semibold tabular-nums">{rupiah(total)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

/** On-screen payslip. */
export function SlipView({ line }: { line: PayrollLine }) {
  const { income, deduction } = slipRows(line)
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-6 sm:flex-row">
        <Rows title="Pendapatan" rows={income} total={takeHomeIncome(line)} tone="in" />
        <Rows title="Potongan" rows={deduction} total={takeHomeDeduction(line)} tone="out" />
      </div>
      <div className="brand-gradient flex items-center justify-between rounded-2xl px-5 py-4 text-white">
        <span className="text-sm text-white/80">Gaji bersih diterima</span>
        <span className="text-2xl font-semibold tabular-nums">{rupiah(line.net)}</span>
      </div>
      <p className="text-xs text-slate-500">
        Ditanggung perusahaan (tidak memotong gaji): BPJS Kesehatan {rupiah(line.bpjs_kes_co)}, JHT {rupiah(line.jht_co)}, JP {rupiah(line.jp_co)},
        JKK {rupiah(line.jkk_co)}, JKM {rupiah(line.jkm_co)}. Penghasilan bruto pajak {rupiah(line.gross)}{line.ter_rate ? ` · TER ${line.ter_rate}%` : ''}.
      </p>
    </div>
  )
}

/** Printed payslip (window.print / PDF for WhatsApp). */
export function SlipPrint({ line, run, bank }: { line: PayrollLine; run: PayrollRun; bank?: string | null }) {
  const { income, deduction } = slipRows(line)
  return (
    <PrintDoc title="Slip Gaji" number={`${line.code} · ${monthLabel(run.period)}`} stamp="RAHASIA"
      parties={[{ label: 'Karyawan', name: line.full_name, lines: [[line.position, line.department].filter(Boolean).join(' · '), `${EMPLOYMENT[line.employment_type] ?? line.employment_type} · PTKP ${line.ptkp}`, bank] }]}
      meta={[['Periode', monthLabel(run.period)], ['Tanggal bayar', tanggal(run.pay_date)], ['Hari kerja', `${line.employed_days} hari`],
        ['Hadir', `${line.present_days} hari`], ['Cuti/izin/sakit', `${line.paid_leave_days} hari`], ['Lembur', `${line.overtime_hours} jam`]]}
      footnote="Slip gaji ini bersifat rahasia dan dibuat oleh sistem.">
      <div className="flex gap-8 text-[9.5pt]">
        {([['Pendapatan', income, takeHomeIncome(line)], ['Potongan', deduction, takeHomeDeduction(line)]] as const).map(([t, rows, total]) => (
          <div key={t} className="flex-1">
            <div className="doc-label mb-1">{t}</div>
            <table className="w-full">
              <tbody>
                {rows.map(([k, v]) => <tr key={k} className="border-b border-slate-100"><td className="py-1 text-slate-600">{k}</td><td className="py-1 text-right">{rupiah(v)}</td></tr>)}
                <tr><td className="pt-1.5 font-semibold">Total {t.toLowerCase()}</td><td className="pt-1.5 text-right font-semibold">{rupiah(total)}</td></tr>
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="mt-6 flex items-center justify-between rounded-lg bg-night px-5 py-3 text-white">
        <span className="text-[9pt] uppercase tracking-[0.2em] text-white/70">Gaji bersih</span>
        <span className="text-[16pt] font-semibold">{rupiah(line.net)}</span>
      </div>
      <p className="mt-4 text-[8pt] text-slate-500">
        Ditanggung perusahaan: BPJS Kesehatan {rupiah(line.bpjs_kes_co)} · JHT {rupiah(line.jht_co)} · JP {rupiah(line.jp_co)} · JKK {rupiah(line.jkk_co)} · JKM {rupiah(line.jkm_co)}.
        Penghasilan bruto {rupiah(line.gross)}{line.ter_rate ? ` · tarif efektif PPh 21 ${line.ter_rate}%` : ''}.
      </p>
      {line.note && <p className="mt-2 text-[8.5pt]">Catatan: {line.note}</p>}
    </PrintDoc>
  )
}
