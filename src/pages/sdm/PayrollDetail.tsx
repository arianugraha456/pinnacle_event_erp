import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, MessageCircle, Printer, RefreshCw, Undo2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Empty, ErrorBox, Field, Modal, PageHeader, Stat } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { SendWhatsApp } from '../../components/SendWhatsApp'
import { isSuperadmin, useAuth } from '../../lib/auth'
import { useModuleOn } from '../../lib/modules'
import { errMsg, rupiah, tanggal } from '../../lib/format'
import { downloadExcel } from '../../lib/excel'
import { HR_OWNER, monthEnd, monthLabel, takeHomeDeduction, takeHomeIncome, type Employee, type PayrollLine, type PayrollRun } from '../../lib/hr'
import { SlipPrint, SlipView } from './Payslip'

type Emp = Pick<Employee, 'id' | 'phone' | 'bank_name' | 'bank_account' | 'bank_holder'>

function LineModal({ line, run, emp, onClose, onSaved }: { line: PayrollLine | null; run: PayrollRun; emp?: Emp; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ bonus: '0', other_income: '0', other_deduction: '0', note: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [wa, setWa] = useState(false)
  const { user } = useAuth()
  const waOn = useModuleOn('whatsapp', isSuperadmin(user))
  useEffect(() => { if (line) { setF({ bonus: String(line.bonus), other_income: String(line.other_income), other_deduction: String(line.other_deduction), note: line.note ?? '' }); setError(null) } }, [line])
  if (!line) return null
  const draft = run.status === 'draft'
  const dirty = Number(f.bonus) !== Number(line.bonus) || Number(f.other_income) !== Number(line.other_income) || Number(f.other_deduction) !== Number(line.other_deduction) || f.note !== (line.note ?? '')
  const save = async () => {
    setBusy(true)
    const { error } = await supabase.rpc('hr_payroll_line_update', { p_line: line.id, p_bonus: Number(f.bonus) || 0, p_other_income: Number(f.other_income) || 0, p_other_deduction: Number(f.other_deduction) || 0, p_note: f.note })
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <>
      <Modal title={`${line.full_name} · ${monthLabel(run.period)}`} open={!wa} onClose={onClose} wide>
        <ErrorBox error={error} />
        <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
          <span>{line.code} · {line.position ?? '–'}</span><span>PTKP {line.ptkp}</span>
          <span>Hari kerja {line.employed_days}/{line.work_days}</span><span>Hadir {line.present_days}</span>
          <span>Cuti/izin {line.paid_leave_days}</span><span>Alpha {line.absent_days}</span><span>Telat {line.late_minutes} mnt</span>
          {emp?.bank_account && <span>{emp.bank_name} {emp.bank_account} a.n. {emp.bank_holder ?? line.full_name}</span>}
        </div>
        <SlipView line={line} />
        {draft && (
          <div className="mt-5 rounded-2xl border border-slate-100 p-4">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-brand">Tambahan bulan ini</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Bonus / insentif"><input type="number" min="0" className="input text-right" value={f.bonus} onChange={(e) => setF({ ...f, bonus: e.target.value })} /></Field>
              <Field label="Pendapatan lain (THR, rapel…)"><input type="number" min="0" className="input text-right" value={f.other_income} onChange={(e) => setF({ ...f, other_income: e.target.value })} /></Field>
              <Field label="Potongan lain (denda…)"><input type="number" min="0" className="input text-right" value={f.other_deduction} onChange={(e) => setF({ ...f, other_deduction: e.target.value })} /></Field>
              <Field label="Catatan di slip" className="sm:col-span-3"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            </div>
            <div className="mt-3 flex justify-end"><button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Menghitung…' : 'Simpan & hitung ulang'}</button></div>
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => window.print()}><Printer size={16} />Cetak / PDF</button>
          {waOn && <button className="btn btn-lime" onClick={() => setWa(true)}><MessageCircle size={16} />Kirim slip via WhatsApp</button>}
        </div>
      </Modal>
      <SendWhatsApp open={wa} onClose={() => setWa(false)} docType="slip_gaji" phone={emp?.phone}
        fileName={`Slip-Gaji-${line.code}-${run.period.slice(0, 7)}.pdf`} vars={{}}
        defaultBody={`Halo ${line.full_name}, berikut slip gaji periode ${monthLabel(run.period)}. Gaji bersih ${rupiah(line.net)}. Terima kasih atas kerja kerasnya 🙏`} />
    </>
  )
}

export default function PayrollDetail() {
  const { id } = useParams()
  const [run, setRun] = useState<PayrollRun | null>(null)
  const [lines, setLines] = useState<PayrollLine[]>([])
  const [emps, setEmps] = useState<Emp[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [post, setPost] = useState(false)
  const [payDate, setPayDate] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [r, l] = await Promise.all([
      supabase.from('hr_payroll_runs').select('*').eq('id', id!).maybeSingle(),
      supabase.from('hr_payroll_lines').select('*').eq('run_id', id!).order('code'),
    ])
    const rows = (l.data as PayrollLine[]) ?? []
    setRun(r.data as PayrollRun | null); setLines(rows)
    if (rows.length) {
      const { data } = await supabase.from('hr_employees').select('id, phone, bank_name, bank_account, bank_holder').in('id', rows.map((x) => x.employee_id))
      setEmps((data as Emp[]) ?? [])
    }
  }, [id])
  useEffect(() => { load() }, [load])

  const act = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) setError(errMsg(error))
    await load()
    return !error
  }
  const t = useMemo(() => {
    const s = (f: (l: PayrollLine) => number) => lines.reduce((a, l) => a + Number(f(l)), 0)
    return {
      income: s(takeHomeIncome), deduction: s(takeHomeDeduction), net: s((l) => l.net), pph: s((l) => l.pph21),
      bpjsEmp: s((l) => l.bpjs_kes_emp + l.jht_emp + l.jp_emp), bpjsCo: s((l) => l.bpjs_kes_co + l.jht_co + l.jp_co + l.jkk_co + l.jkm_co),
      loan: s((l) => l.loan_deduction), other: s((l) => l.other_deduction),
      wages: s((l) => takeHomeIncome(l) - l.absence_deduction),
    }
  }, [lines])
  const line = lines.find((l) => l.id === sel) ?? null
  const emp = (eid: string) => emps.find((e) => e.id === eid)

  if (!run) return <div className="p-10 text-center text-sm text-slate-400">Memuat…</div>
  const draft = run.status === 'draft'

  const exportXls = (kind: 'rincian' | 'transfer') => kind === 'transfer'
    ? downloadExcel(`transfer-gaji-${run.period.slice(0, 7)}`, 'Transfer', [
      { header: 'Nama', value: (l: PayrollLine) => emp(l.employee_id)?.bank_holder ?? l.full_name, width: 26 },
      { header: 'Bank', value: (l) => emp(l.employee_id)?.bank_name }, { header: 'No. rekening', value: (l) => emp(l.employee_id)?.bank_account },
      { header: 'Jumlah', value: (l) => l.net, type: 'money' }, { header: 'Keterangan', value: () => `Gaji ${monthLabel(run.period)}` },
    ], lines.filter((l) => l.net > 0), `Daftar transfer gaji ${monthLabel(run.period)}`)
    : downloadExcel(`payroll-${run.period.slice(0, 7)}`, 'Payroll', [
      { header: 'Kode', value: (l: PayrollLine) => l.code }, { header: 'Nama', value: (l) => l.full_name, width: 24 }, { header: 'PTKP', value: (l) => l.ptkp },
      { header: 'Hari kerja', value: (l) => l.employed_days, type: 'number' }, { header: 'Hadir', value: (l) => l.present_days, type: 'number' },
      { header: 'Alpha', value: (l) => l.absent_days, type: 'number' }, { header: 'Lembur (jam)', value: (l) => l.overtime_hours, type: 'number' },
      { header: 'Gaji pokok', value: (l) => l.basic, type: 'money' }, { header: 'Tunjangan tetap', value: (l) => l.fixed_allowance, type: 'money' },
      { header: 'Makan & transport', value: (l) => l.daily_allowance, type: 'money' }, { header: 'Lembur', value: (l) => l.overtime_pay, type: 'money' },
      { header: 'Bonus', value: (l) => l.bonus, type: 'money' }, { header: 'Pendapatan lain', value: (l) => l.other_income, type: 'money' },
      { header: 'Potongan absen', value: (l) => l.absence_deduction, type: 'money' },
      { header: 'BPJS Kes (kary.)', value: (l) => l.bpjs_kes_emp, type: 'money' }, { header: 'JHT (kary.)', value: (l) => l.jht_emp, type: 'money' },
      { header: 'JP (kary.)', value: (l) => l.jp_emp, type: 'money' }, { header: 'BPJS Kes (persh.)', value: (l) => l.bpjs_kes_co, type: 'money' },
      { header: 'JHT (persh.)', value: (l) => l.jht_co, type: 'money' }, { header: 'JP (persh.)', value: (l) => l.jp_co, type: 'money' },
      { header: 'JKK', value: (l) => l.jkk_co, type: 'money' }, { header: 'JKM', value: (l) => l.jkm_co, type: 'money' },
      { header: 'Bruto pajak', value: (l) => l.gross, type: 'money' }, { header: 'TER (%)', value: (l) => l.ter_rate, type: 'number' },
      { header: 'PPh 21', value: (l) => l.pph21, type: 'money' }, { header: 'Kasbon', value: (l) => l.loan_deduction, type: 'money' },
      { header: 'Potongan lain', value: (l) => l.other_deduction, type: 'money' }, { header: 'Gaji bersih', value: (l) => l.net, type: 'money' },
    ], lines, `Payroll ${monthLabel(run.period)}`)

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title={`Payroll ${monthLabel(run.period)}`}
        subtitle={draft ? 'Draft: angka mengikuti data terbaru setiap kali dihitung ulang.' : `Diposting · dibayar ${tanggal(run.pay_date)}. Jurnal gaji sudah tercatat.`}
        actions={<>
          <Link to="/sdm/payroll" className="btn btn-ghost"><ArrowLeft size={16} />Semua periode</Link>
          <button className="btn btn-ghost" onClick={() => exportXls('rincian')} disabled={!lines.length}>Excel rincian</button>
          <button className="btn btn-ghost" onClick={() => exportXls('transfer')} disabled={!lines.length}>Excel transfer bank</button>
          {draft ? <>
            <button className="btn btn-ghost" disabled={busy} onClick={() => act('hr_payroll_generate', { p_run: run.id })}><RefreshCw size={16} />Hitung ulang</button>
            <button className="btn btn-primary" disabled={busy || !lines.length} onClick={() => { setPayDate(monthEnd(run.period)); setPost(true) }}><CheckCircle2 size={16} />Posting</button>
          </> : <button className="btn btn-danger" disabled={busy} onClick={() => window.confirm('Batalkan posting? Jurnal gaji dan potongan kasbon bulan ini dihapus, periode kembali ke draft.') && act('hr_payroll_unpost', { p_run: run.id })}><Undo2 size={16} />Batalkan posting</button>}
        </>} />
      <ErrorBox error={error} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Karyawan" value={lines.length} />
        <Stat label="Total pendapatan" value={rupiah(t.income)} />
        <Stat label="BPJS (karyawan + perusahaan)" value={rupiah(t.bpjsEmp + t.bpjsCo)} />
        <Stat label="PPh 21" value={rupiah(t.pph)} />
        <Stat label="Total transfer" value={rupiah(t.net)} accent />
      </div>
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr>
            <th className="th">Karyawan</th><th className="th text-right">Hadir</th><th className="th text-right">Pendapatan</th><th className="th text-right">BPJS</th>
            <th className="th text-right">PPh 21</th><th className="th text-right">Kasbon & lain</th><th className="th text-right">Gaji bersih</th>
          </tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="cursor-pointer border-b border-slate-50 hover:bg-slate-50" onClick={() => setSel(l.id)}>
                <td className="td"><div className="font-medium">{l.full_name}</div><div className="text-xs text-slate-500">{l.code} · {l.position ?? '–'}{l.note ? ` · ${l.note}` : ''}</div></td>
                <td className="td text-right">{l.present_days}<span className="text-slate-400">/{l.employed_days}</span>{l.absent_days > 0 && <div className="text-xs text-rose-600">{l.absent_days} alpha</div>}</td>
                <td className="td text-right tabular-nums">{rupiah(takeHomeIncome(l))}{l.overtime_pay > 0 && <div className="text-xs text-slate-500">lembur {rupiah(l.overtime_pay)}</div>}</td>
                <td className="td text-right tabular-nums">{rupiah(l.bpjs_kes_emp + l.jht_emp + l.jp_emp)}</td>
                <td className="td text-right tabular-nums">{rupiah(l.pph21)}{l.ter_rate > 0 && <div className="text-xs text-slate-500">TER {l.ter_rate}%</div>}</td>
                <td className="td text-right tabular-nums">{rupiah(l.loan_deduction + l.other_deduction + l.absence_deduction)}</td>
                <td className="td text-right font-semibold tabular-nums">{rupiah(l.net)}</td>
              </tr>
            ))}
          </tbody>
          {lines.length > 0 && <tfoot><tr className="border-t-2 border-slate-200 font-semibold">
            <td className="td">Total</td><td className="td"></td><td className="td text-right tabular-nums">{rupiah(t.income)}</td>
            <td className="td text-right tabular-nums">{rupiah(t.bpjsEmp)}</td><td className="td text-right tabular-nums">{rupiah(t.pph)}</td>
            <td className="td text-right tabular-nums">{rupiah(t.loan + t.other + lines.reduce((a, l) => a + Number(l.absence_deduction), 0))}</td>
            <td className="td text-right tabular-nums">{rupiah(t.net)}</td>
          </tr></tfoot>}
        </table>
        {lines.length === 0 && <Empty>Belum ada karyawan aktif di periode ini. Tambahkan di menu Karyawan, lalu klik Hitung ulang.</Empty>}
      </div>
      {!draft && <p className="mt-3 text-xs text-slate-500">Saat gaji ditransfer, cocokkan mutasi keluar di <Link className="text-brand" to="/keuangan/mutasi">Mutasi Bank</Link> ke akun 2-1500 Utang Gaji; setoran BPJS ke 2-1600 dan PPh 21 ke 2-1700.</p>}

      <Modal title={`Posting gaji ${monthLabel(run.period)}`} open={post} onClose={() => setPost(false)}>
        <Field label="Tanggal bayar"><input type="date" className="input" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
        <table className="mt-4 w-full text-sm">
          <thead><tr className="text-xs text-slate-500"><th className="py-1 text-left font-medium">Akun</th><th className="py-1 text-right font-medium">Debit</th><th className="py-1 text-right font-medium">Kredit</th></tr></thead>
          <tbody>
            {([['6-1000 Beban Gaji & Upah', t.wages, 0], ['6-1100 Beban BPJS Perusahaan', t.bpjsCo, 0], ['2-1500 Utang Gaji', 0, t.net], ['2-1600 Utang BPJS', 0, t.bpjsEmp + t.bpjsCo],
              ['2-1700 Utang PPh 21', 0, t.pph], ['1-1600 Piutang Karyawan (Kasbon)', 0, t.loan], ['4-9000 Pendapatan Lain-lain', 0, t.other]] as [string, number, number][])
              .filter(([, d, k]) => d || k).map(([a, d, k]) => (
                <tr key={a} className="border-t border-slate-100"><td className="py-1.5">{a}</td><td className="py-1.5 text-right tabular-nums">{d ? rupiah(d) : ''}</td><td className="py-1.5 text-right tabular-nums">{k ? rupiah(k) : ''}</td></tr>
              ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-slate-500">Data dihitung ulang sekali lagi saat posting. Setelah diposting, periode terkunci; batalkan posting bila perlu mengubah.</p>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setPost(false)}>Batal</button>
          <button className="btn btn-primary" disabled={busy || !payDate} onClick={async () => { if (await act('hr_payroll_post', { p_run: run.id, p_pay_date: payDate })) setPost(false) }}>Posting</button>
        </div>
      </Modal>
      <LineModal line={line} run={run} emp={line ? emp(line.employee_id) : undefined} onClose={() => setSel(null)} onSaved={load} />
      {line && <SlipPrint line={line} run={run} bank={emp(line.employee_id)?.bank_account ? `${emp(line.employee_id)?.bank_name ?? ''} ${emp(line.employee_id)?.bank_account}` : null} />}
    </OwnerOnly>
  )
}
