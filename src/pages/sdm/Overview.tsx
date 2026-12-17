import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Banknote, Cake, CalendarCheck, ChevronRight, Plane, Timer, UserPlus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { rupiah, tanggal } from '../../lib/format'
import { ATT_STATUS, EMPLOYMENT, HR_OWNER, jam, loadEmployees, monthLabel, monthStart, today, type Attendance, type Employee, type PayrollRun } from '../../lib/hr'

const days = (d: string) => Math.round((new Date(d + 'T00:00:00').getTime() - new Date(today() + 'T00:00:00').getTime()) / 864e5)

function Tile({ to, icon: Icon, label, value, hint, tone }: { to: string; icon: typeof Plane; label: string; value: string | number; hint?: string; tone?: string }) {
  return (
    <Link to={to} className="card group flex items-center gap-4 p-5 transition hover:-translate-y-0.5 hover:shadow-md">
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${tone ?? 'bg-brand-20 text-brand'}`}><Icon size={22} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-slate-500">{label}</span>
        <span className="block text-xl font-semibold">{value}</span>
        {hint && <span className="block truncate text-xs text-slate-400">{hint}</span>}
      </span>
      <ChevronRight size={16} className="text-slate-300 group-hover:text-brand" />
    </Link>
  )
}

export default function Overview() {
  const [emps, setEmps] = useState<Employee[]>([])
  const [att, setAtt] = useState<Attendance[]>([])
  const [pending, setPending] = useState({ leave: 0, ot: 0 })
  const [run, setRun] = useState<(PayrollRun & { hr_payroll_lines: { net: number }[] }) | null>(null)
  const [loanLeft, setLoanLeft] = useState(0)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    Promise.all([
      loadEmployees(),
      supabase.from('hr_attendance').select('*').eq('date', today()),
      supabase.from('hr_leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('hr_overtime').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('hr_payroll_runs').select('*, hr_payroll_lines(net)').eq('period', monthStart()).maybeSingle(),
      supabase.from('hr_loans').select('amount'), supabase.from('hr_loan_payments').select('amount'),
    ]).then(([e, a, l, o, r, lo, lp]) => {
      setEmps(e); setAtt((a.data as Attendance[]) ?? []); setPending({ leave: l.count ?? 0, ot: o.count ?? 0 })
      setRun(r.data as typeof run)
      const sum = (x: { data: unknown }) => ((x.data ?? []) as { amount: number }[]).reduce((t, y) => t + Number(y.amount), 0)
      setLoanLeft(sum(lo) - sum(lp)); setLoaded(true)
    })
  }, [])

  const byId = new Map(att.map((a) => [a.employee_id, a]))
  const present = att.filter((a) => a.status === 'hadir' || a.status === 'dinas')
  const away = att.filter((a) => !['hadir', 'dinas', 'alpha'].includes(a.status))
  const notYet = emps.filter((e) => !byId.has(e.id))
  const contracts = emps.filter((e) => e.contract_end && days(e.contract_end) <= 30).sort((a, b) => a.contract_end!.localeCompare(b.contract_end!))
  const mm = today().slice(5, 7)
  const birthdays = emps.filter((e) => e.birth_date?.slice(5, 7) === mm).sort((a, b) => a.birth_date!.slice(8).localeCompare(b.birth_date!.slice(8)))
  const depts = useMemo(() => {
    const m = new Map<string, number>()
    emps.forEach((e) => m.set(e.department || 'Tanpa departemen', (m.get(e.department || 'Tanpa departemen') ?? 0) + 1))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [emps])
  const payroll = emps.reduce((t, e) => t + Number(e.basic_salary) * (e.employment_type === 'harian' ? 25 : 1) + Number(e.fixed_allowance), 0)
  const name = (id: string) => emps.find((e) => e.id === id)?.full_name ?? '–'
  const pct = emps.length ? Math.round((present.length / emps.length) * 100) : 0

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Ringkasan SDM" subtitle={new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={<Link to="/sdm/karyawan" className="btn btn-primary"><UserPlus size={16} />Kelola karyawan</Link>} />

      <div className="mb-5 grid gap-4 lg:grid-cols-3">
        <div className="sidebar-gradient relative overflow-hidden rounded-3xl p-6 text-white lg:col-span-2">
          <div className="absolute -bottom-20 -right-10 h-60 w-60 rounded-full bg-lime/20 blur-2xl" aria-hidden />
          <div className="relative flex flex-wrap items-center gap-8">
            <div className="relative h-32 w-32 shrink-0">
              <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="rgba(255,255,255,.15)" strokeWidth="3.2" />
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="#C6F432" strokeWidth="3.2" strokeLinecap="round" strokeDasharray={`${pct} 100`} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-3xl font-semibold">{pct}%</span><span className="text-[11px] text-white/60">hadir</span></div>
            </div>
            <div className="grid flex-1 grid-cols-2 gap-x-8 gap-y-3 text-sm sm:grid-cols-4">
              {[['Karyawan aktif', emps.length], ['Hadir', present.length], ['Cuti / izin / sakit', away.length], ['Belum absen', notYet.length]].map(([k, v]) => (
                <div key={k}><div className="text-white/60">{k}</div><div className="text-2xl font-semibold">{v}</div></div>
              ))}
            </div>
          </div>
        </div>
        <div className="card p-5">
          <div className="mb-3 text-sm font-semibold">Per departemen</div>
          {depts.map(([d, n]) => (
            <div key={d} className="mb-2">
              <div className="flex justify-between text-xs"><span>{d}</span><span className="text-slate-500">{n}</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand" style={{ width: `${(n / Math.max(emps.length, 1)) * 100}%` }} /></div>
            </div>
          ))}
          {loaded && !depts.length && <p className="text-sm text-slate-400">Belum ada karyawan.</p>}
        </div>
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile to="/sdm/cuti" icon={Plane} label="Cuti / izin menunggu" value={pending.leave} tone={pending.leave ? 'bg-amber-100 text-amber-700' : undefined} />
        <Tile to="/sdm/lembur" icon={Timer} label="Lembur menunggu" value={pending.ot} tone={pending.ot ? 'bg-amber-100 text-amber-700' : undefined} />
        <Tile to="/sdm/payroll" icon={Banknote} label={`Payroll ${monthLabel(monthStart())}`}
          value={run ? rupiah(run.hr_payroll_lines.reduce((t, l) => t + Number(l.net), 0)) : 'Belum dihitung'}
          hint={run ? (run.status === 'posted' ? 'Sudah diposting' : 'Draft') : `Perkiraan gaji tetap ${rupiah(payroll)}`} tone="bg-lime-20 text-ink" />
        <Tile to="/sdm/kasbon" icon={Banknote} label="Kasbon belum lunas" value={rupiah(loanLeft)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <span className="flex items-center gap-2 text-sm font-semibold"><CalendarCheck size={16} className="text-brand" />Absensi hari ini</span>
            <Link to="/sdm/absensi" className="text-xs font-semibold text-brand">Buka absensi</Link>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {emps.map((e) => {
              const a = byId.get(e.id)
              return (
                <div key={e.id} className="flex items-center gap-3 border-b border-slate-50 px-5 py-2.5 text-sm">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold">{e.full_name.slice(0, 1)}</span>
                  <span className="flex-1"><span className="font-medium">{e.full_name}</span><span className="ml-2 text-xs text-slate-400">{e.position}</span></span>
                  {a ? <>
                    {a.check_in && <span className="text-xs text-slate-500">{jam(a.check_in)}{a.check_out ? ` – ${jam(a.check_out)}` : ''}</span>}
                    {a.late_minutes > 0 && <span className="text-xs text-rose-600">+{a.late_minutes}m</span>}
                    <Badge cls={ATT_STATUS[a.status]?.cls ?? ''}>{ATT_STATUS[a.status]?.label}</Badge>
                  </> : <Badge cls="bg-slate-100 text-slate-400">Belum absen</Badge>}
                </div>
              )
            })}
            {loaded && emps.length === 0 && <p className="p-6 text-center text-sm text-slate-400">Tambahkan karyawan dulu.</p>}
          </div>
        </div>
        <div className="space-y-4">
          <div className="card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={16} className="text-amber-500" />Kontrak berakhir ≤ 30 hari</div>
            {contracts.map((e) => (
              <div key={e.id} className="flex justify-between py-1 text-sm"><span>{e.full_name} <span className="text-xs text-slate-400">{EMPLOYMENT[e.employment_type]}</span></span>
                <span className={days(e.contract_end!) < 0 ? 'text-rose-600' : 'text-amber-600'}>{tanggal(e.contract_end)}</span></div>
            ))}
            {!contracts.length && <p className="text-sm text-slate-400">Tidak ada.</p>}
          </div>
          <div className="card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><Cake size={16} className="text-rose-400" />Ulang tahun bulan ini</div>
            {birthdays.map((e) => <div key={e.id} className="flex justify-between py-1 text-sm"><span>{e.full_name}</span><span className="text-slate-500">{Number(e.birth_date!.slice(8))} {monthLabel(monthStart()).split(' ')[0]}</span></div>)}
            {!birthdays.length && <p className="text-sm text-slate-400">Tidak ada.</p>}
          </div>
          {away.length > 0 && (
            <div className="card p-5">
              <div className="mb-3 text-sm font-semibold">Tidak masuk hari ini</div>
              {away.map((a) => <div key={a.id} className="flex justify-between py-1 text-sm"><span>{name(a.employee_id)}</span><Badge cls={ATT_STATUS[a.status]?.cls ?? ''}>{ATT_STATUS[a.status]?.label}</Badge></div>)}
            </div>
          )}
        </div>
      </div>
    </OwnerOnly>
  )
}
