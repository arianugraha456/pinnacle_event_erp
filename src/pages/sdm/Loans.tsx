import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { errMsg, rupiah, tanggal } from '../../lib/format'
import { HR_OWNER, loadEmployees, today, type Employee, type Loan, type LoanPayment } from '../../lib/hr'

function LoanForm({ open, emps, onClose, onSaved }: { open: boolean; emps: Employee[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ employee_id: '', loan_date: today(), amount: '', installment: '', note: '' })
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { setF({ employee_id: emps[0]?.id ?? '', loan_date: today(), amount: '', installment: '', note: '' }); setError(null) } }, [open, emps])
  const save = async () => {
    const { error } = await supabase.from('hr_loans').insert({ employee_id: f.employee_id, loan_date: f.loan_date, amount: Number(f.amount), installment: Number(f.installment), note: f.note || null })
    if (error) return setError(errMsg(error))
    onSaved()
  }
  const n = Number(f.amount) && Number(f.installment) ? Math.ceil(Number(f.amount) / Number(f.installment)) : null
  return (
    <Modal title="Kasbon baru" open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Karyawan" className="col-span-2">
          <select className="input" value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}>
            {emps.map((e) => <option key={e.id} value={e.id}>{e.full_name} · {e.code}</option>)}
          </select>
        </Field>
        <Field label="Tanggal"><input type="date" className="input" value={f.loan_date} onChange={(e) => setF({ ...f, loan_date: e.target.value })} /></Field>
        <Field label="Jumlah (Rp)"><input type="number" min="0" className="input text-right" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Cicilan per bulan (Rp)" className="col-span-2"><input type="number" min="0" className="input text-right" value={f.installment} onChange={(e) => setF({ ...f, installment: e.target.value })} /></Field>
        <Field label="Keperluan" className="col-span-2"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      {n && <p className="mt-3 text-xs text-slate-500">Lunas dalam ±{n} kali potong gaji.</p>}
      <p className="mt-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Uangnya keluar lewat rekening: di <b>Mutasi Bank</b>, cocokkan mutasi keluar itu ke akun <b>1-1600 Piutang Karyawan (Kasbon)</b>. Cicilan dipotong otomatis saat payroll diposting.</p>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={!f.employee_id || !(Number(f.amount) > 0) || !(Number(f.installment) > 0)} onClick={save}>Simpan</button>
      </div>
    </Modal>
  )
}

export default function Loans() {
  const [loans, setLoans] = useState<Loan[]>([])
  const [pays, setPays] = useState<LoanPayment[]>([])
  const [emps, setEmps] = useState<Employee[]>([])
  const [form, setForm] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [showPaid, setShowPaid] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [l, p, e] = await Promise.all([
      supabase.from('hr_loans').select('*').order('loan_date', { ascending: false }),
      supabase.from('hr_loan_payments').select('*').order('paid_on'),
      loadEmployees(true),
    ])
    setLoans((l.data as Loan[]) ?? []); setPays((p.data as LoanPayment[]) ?? []); setEmps(e)
  }, [])
  useEffect(() => { load() }, [load])
  const rows = useMemo(() => loans.map((l) => {
    const paid = pays.filter((p) => p.loan_id === l.id).reduce((t, p) => t + Number(p.amount), 0)
    return { ...l, paid, left: Number(l.amount) - paid }
  }), [loans, pays])
  const shown = rows.filter((r) => showPaid || r.left > 0)
  const name = (id: string) => emps.find((e) => e.id === id)?.full_name ?? '–'
  const repay = async (id: string, left: number) => {
    const v = window.prompt(`Jumlah bayar tunai (sisa ${rupiah(left)})`, String(left))
    if (!v) return
    const { error } = await supabase.rpc('hr_loan_repay', { p_loan: id, p_amount: Number(v) })
    setError(error ? errMsg(error) : null); load()
  }
  const del = async (id: string) => {
    if (!window.confirm('Hapus kasbon ini? Hanya untuk salah input (belum ada cicilan).')) return
    const { error } = await supabase.from('hr_loans').delete().eq('id', id)
    setError(error ? errMsg(error) : null); load()
  }
  const outstanding = rows.reduce((t, r) => t + Math.max(r.left, 0), 0)

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Kasbon" subtitle={`Pinjaman karyawan yang dicicil lewat potong gaji. Total belum lunas ${rupiah(outstanding)}.`}
        actions={<button className="btn btn-primary" onClick={() => setForm(true)}><Plus size={16} />Kasbon baru</button>} />
      <label className="mb-3 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} />Tampilkan yang sudah lunas</label>
      <ErrorBox error={error} />
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr><th className="th">Tanggal</th><th className="th">Karyawan</th><th className="th">Keperluan</th><th className="th text-right">Jumlah</th><th className="th text-right">Cicilan</th><th className="th text-right">Sudah bayar</th><th className="th text-right">Sisa</th><th className="th"></th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <Fragment key={r.id}>
                <tr className="cursor-pointer border-b border-slate-50 hover:bg-slate-50" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td className="td">{tanggal(r.loan_date)}</td>
                  <td className="td font-medium">{name(r.employee_id)}</td>
                  <td className="td text-slate-600">{r.note ?? '–'}</td>
                  <td className="td text-right tabular-nums">{rupiah(r.amount)}</td>
                  <td className="td text-right tabular-nums">{rupiah(r.installment)}</td>
                  <td className="td text-right tabular-nums">{rupiah(r.paid)}</td>
                  <td className="td text-right font-semibold tabular-nums">{r.left > 0 ? rupiah(r.left) : <Badge cls="bg-emerald-100 text-emerald-800">Lunas</Badge>}</td>
                  <td className="td text-right" onClick={(e) => e.stopPropagation()}>
                    {r.left > 0 && <button className="text-xs font-semibold text-brand hover:underline" onClick={() => repay(r.id, r.left)}>Bayar tunai</button>}
                    {r.paid === 0 && <button className="ml-3 text-xs text-slate-400 hover:text-rose-600" onClick={() => del(r.id)}>Hapus</button>}
                  </td>
                </tr>
                {open === r.id && (
                  <tr className="bg-slate-50/60"><td colSpan={8} className="px-6 py-3 text-sm">
                    {pays.filter((p) => p.loan_id === r.id).map((p) => (
                      <div key={p.id} className="flex justify-between border-b border-slate-100 py-1"><span>{tanggal(p.paid_on)} · {p.note ?? (p.run_id ? 'Potong gaji' : 'Bayar')}</span><span className="tabular-nums">{rupiah(p.amount)}</span></div>
                    ))}
                    {!pays.some((p) => p.loan_id === r.id) && <span className="text-slate-400">Belum ada cicilan.</span>}
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <Empty>Tidak ada kasbon berjalan.</Empty>}
      </div>
      <LoanForm open={form} emps={emps.filter((e) => e.is_active)} onClose={() => setForm(false)} onSaved={() => { setForm(false); load() }} />
    </OwnerOnly>
  )
}
