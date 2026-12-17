import { useCallback, useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { angka, errMsg, rupiah, tanggal } from '../../lib/format'
import { HR_OWNER, REQ_STATUS, addMonths, loadEmployees, monthEnd, monthLabel, monthStart, type Employee, type Overtime } from '../../lib/hr'
import { OvertimeForm } from './forms'

// same rule as private.hr_overtime_pay (Kepmenakertrans 102/2004)
const overtimePay = (e: Employee | undefined, hours: number, holiday: boolean) => {
  if (!e || e.employment_type === 'harian') return null
  const hourly = (Number(e.basic_salary) + Number(e.fixed_allowance)) / 173
  const k = holiday ? 2 * Math.min(hours, 7) + 3 * Math.max(Math.min(hours, 8) - 7, 0) + 4 * Math.max(hours - 8, 0)
    : 1.5 * Math.min(hours, 1) + 2 * Math.max(hours - 1, 0)
  return Math.round(hourly * k)
}

export default function OvertimePage() {
  const [month, setMonth] = useState(monthStart())
  const [rows, setRows] = useState<Overtime[]>([])
  const [emps, setEmps] = useState<Employee[]>([])
  const [form, setForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [o, e] = await Promise.all([
      supabase.from('hr_overtime').select('*').gte('date', month).lte('date', monthEnd(month)).order('date', { ascending: false }),
      loadEmployees(true),
    ])
    setRows((o.data as Overtime[]) ?? []); setEmps(e)
  }, [month])
  useEffect(() => { load() }, [load])
  const emp = (id: string) => emps.find((e) => e.id === id)
  const decide = async (r: Overtime, ok: boolean) => {
    const { error } = await supabase.rpc('hr_overtime_decide', { p_id: r.id, p_approve: ok })
    setError(error ? errMsg(error) : null); load()
  }
  const approved = rows.filter((r) => r.status === 'approved')
  const totalPay = approved.reduce((t, r) => t + (overtimePay(emp(r.employee_id), Number(r.hours), r.holiday) ?? 0), 0)

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Lembur" subtitle="Lembur yang disetujui otomatis masuk payroll bulan itu (1/173 upah sebulan per jam)."
        actions={<button className="btn btn-primary" onClick={() => setForm(true)}><Plus size={16} />Catat lembur</button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost px-2.5" onClick={() => setMonth(addMonths(month, -1))} aria-label="Bulan sebelumnya"><ChevronLeft size={16} /></button>
        <span className="w-40 text-center text-sm font-semibold capitalize">{monthLabel(month)}</span>
        <button className="btn btn-ghost px-2.5" onClick={() => setMonth(addMonths(month, 1))} aria-label="Bulan berikutnya"><ChevronRight size={16} /></button>
        <span className="ml-auto text-sm text-slate-500">Disetujui {angka(approved.reduce((t, r) => t + Number(r.hours), 0))} jam · perkiraan {rupiah(totalPay)}</span>
      </div>
      <ErrorBox error={error} />
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr><th className="th">Tanggal</th><th className="th">Karyawan</th><th className="th text-right">Jam</th><th className="th">Hari</th><th className="th">Pekerjaan</th><th className="th text-right">Perkiraan upah</th><th className="th">Status</th><th className="th"></th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const pay = overtimePay(emp(r.employee_id), Number(r.hours), r.holiday)
              return (
                <tr key={r.id} className="border-b border-slate-50">
                  <td className="td">{tanggal(r.date)}</td>
                  <td className="td font-medium">{emp(r.employee_id)?.full_name ?? '–'}</td>
                  <td className="td text-right">{angka(r.hours)}</td>
                  <td className="td">{r.holiday ? <Badge cls="bg-rose-100 text-rose-700">Libur</Badge> : 'Kerja'}</td>
                  <td className="td max-w-[260px] whitespace-normal text-slate-600">{r.reason ?? '–'}</td>
                  <td className="td text-right tabular-nums">{pay === null ? <span className="text-xs text-slate-400">saat payroll</span> : rupiah(pay)}</td>
                  <td className="td"><Badge cls={REQ_STATUS[r.status].cls}>{REQ_STATUS[r.status].label}</Badge></td>
                  <td className="td text-right">
                    {r.status === 'pending' && <div className="flex justify-end gap-1.5">
                      <button className="btn btn-primary px-3 py-1.5" onClick={() => decide(r, true)}><Check size={15} />Setujui</button>
                      <button className="btn btn-ghost px-3 py-1.5" onClick={() => decide(r, false)}><X size={15} />Tolak</button>
                    </div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada lembur di bulan ini.</Empty>}
      </div>
      <OvertimeForm open={form} onClose={() => setForm(false)} onSaved={() => { setForm(false); load() }} employees={emps.filter((e) => e.is_active)} />
    </OwnerOnly>
  )
}
