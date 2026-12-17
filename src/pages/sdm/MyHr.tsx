import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clock, FileText, LogIn, LogOut, MapPin, Plane, Printer, Timer } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { Badge, Empty, ErrorBox, Modal, PageHeader } from '../../components/ui'
import { angka, errMsg, rupiah, tanggal } from '../../lib/format'
import {
  ATT_STATUS, LEAVE_KIND, REQ_STATUS, jam, monthEnd, monthLabel, monthStart,
  type Attendance, type LeaveRequest, type Loan, type LoanPayment, type Overtime, type PayrollLine, type PayrollRun,
} from '../../lib/hr'
import { LeaveForm, OvertimeForm } from './forms'
import { SlipPrint, SlipView } from './Payslip'
import { myPosition } from './Locations'

interface Me {
  id: string; code: string; full_name: string; position: string | null; department: string | null; join_date: string
  work_start: number; late_tolerance: number; workday: boolean; leave_quota: number; leave_used: number; today: Attendance | null
  geofence: { name: string; radius_m: number }[] | null
}


export default function MyHr() {
  const { user } = useAuth()
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [att, setAtt] = useState<Attendance[]>([])
  const [leave, setLeave] = useState<LeaveRequest[]>([])
  const [ot, setOt] = useState<Overtime[]>([])
  const [slips, setSlips] = useState<(PayrollLine & { run: PayrollRun })[]>([])
  const [loans, setLoans] = useState<{ amount: number; paid: number }[]>([])
  const [tab, setTab] = useState<'absen' | 'pengajuan' | 'slip'>('absen')
  const [form, setForm] = useState<'leave' | 'ot' | null>(null)
  const [slip, setSlip] = useState<string | null>(null)
  const [now, setNow] = useState(new Date())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const month = monthStart()

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('hr_me')
    setMe((data as Me | null) ?? null)
    if (!data) return
    const [a, l, o, s, r, lo, lp] = await Promise.all([
      supabase.from('hr_attendance').select('*').gte('date', month).lte('date', monthEnd(month)).order('date', { ascending: false }),
      supabase.from('hr_leave_requests').select('*').order('date_from', { ascending: false }).limit(30),
      supabase.from('hr_overtime').select('*').order('date', { ascending: false }).limit(30),
      supabase.from('hr_payroll_lines').select('*'),
      supabase.from('hr_payroll_runs').select('*'),
      supabase.from('hr_loans').select('*'),
      supabase.from('hr_loan_payments').select('*'),
    ])
    setAtt((a.data as Attendance[]) ?? []); setLeave((l.data as LeaveRequest[]) ?? []); setOt((o.data as Overtime[]) ?? [])
    const runs = new Map(((r.data as PayrollRun[]) ?? []).map((x) => [x.id, x]))
    setSlips(((s.data as PayrollLine[]) ?? []).filter((x) => runs.has(x.run_id)).map((x) => ({ ...x, run: runs.get(x.run_id)! })).sort((x, y) => y.run.period.localeCompare(x.run.period)))
    const pays = (lp.data as LoanPayment[]) ?? []
    setLoans(((lo.data as Loan[]) ?? []).map((x) => ({ amount: Number(x.amount), paid: pays.filter((p) => p.loan_id === x.id).reduce((t, p) => t + Number(p.amount), 0) })))
  }, [month])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t) }, [])

  const clock = async (kind: 'in' | 'out') => {
    setBusy(true); setError(null)
    const pos = await myPosition()
    const { error } = await supabase.rpc('hr_clock', { p_kind: kind, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_accuracy: pos?.accuracy ?? null })
    setBusy(false)
    if (error) return setError(errMsg(error))
    load()
  }
  const cancel = async (kind: 'leave' | 'ot', id: string) => {
    const { error } = await supabase.rpc('hr_request_cancel', { p_kind: kind === 'leave' ? 'leave' : 'overtime', p_id: id })
    setError(error ? errMsg(error) : null); load()
  }
  const stats = useMemo(() => ({
    hadir: att.filter((a) => a.status === 'hadir' || a.status === 'dinas').length,
    late: att.reduce((t, a) => t + (a.late_minutes || 0), 0),
    loan: loans.reduce((t, l) => t + Math.max(l.amount - l.paid, 0), 0),
  }), [att, loans])

  if (me === undefined) return <div className="p-10 text-center text-sm text-slate-400">Memuat…</div>
  if (me === null) return (
    <>
      <PageHeader title="Absen & Slip Saya" />
      <div className="card mx-auto max-w-lg p-10 text-center">
        <Clock size={36} className="mx-auto text-slate-300" />
        <div className="mt-3 font-semibold">Akun {user?.full_name} belum terhubung ke data karyawan</div>
        <p className="mt-1 text-sm text-slate-500">Owner bisa menghubungkannya di SDM → Karyawan → Pekerjaan → Akun ERP. Setelah itu Anda bisa absen, mengajukan cuti/lembur, dan melihat slip gaji di sini.</p>
      </div>
    </>
  )

  const t = me.today
  const sel = slips.find((s) => s.id === slip) ?? null
  const startLabel = `${String(Math.floor(me.work_start)).padStart(2, '0')}:${String(Math.round((me.work_start % 1) * 60)).padStart(2, '0')}`

  return (
    <>
      <PageHeader title="Absen & Slip Saya" subtitle={`${me.full_name} · ${me.code}${me.position ? ` · ${me.position}` : ''}`} />
      <ErrorBox error={error} />
      <div className="sidebar-gradient relative mb-5 overflow-hidden rounded-3xl p-6 text-white sm:p-8">
        <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-lime/20 blur-2xl" aria-hidden />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="text-sm text-white/70">{now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
            <div className="mt-1 text-5xl font-semibold tabular-nums tracking-tight">{now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })}</div>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-white/12 px-3 py-1">Masuk {jam(t?.check_in ?? null)}</span>
              <span className="rounded-full bg-white/12 px-3 py-1">Pulang {jam(t?.check_out ?? null)}</span>
              {t?.late_minutes ? <span className="rounded-full bg-rose-500/80 px-3 py-1">Terlambat {t.late_minutes} menit</span> : null}
              {t && t.status !== 'hadir' && <span className="rounded-full bg-lime px-3 py-1 text-ink">{ATT_STATUS[t.status]?.label}</span>}
              {!me.workday && !t && <span className="rounded-full bg-white/12 px-3 py-1">Hari ini bukan hari kerja</span>}
            </div>
            <p className="mt-3 text-xs text-white/60">Jam masuk {startLabel} · toleransi {me.late_tolerance} menit.{' '}
              {me.geofence?.length
                ? <>Absen hanya bisa di {me.geofence.map((g) => `${g.name} (radius ${g.radius_m} m)`).join(', ')}. Izinkan akses lokasi saat diminta.</>
                : 'Lokasi dicatat bila izin lokasi diberikan.'}</p>
          </div>
          <div className="flex gap-2">
            {!t?.check_in ? (
              <button className="btn btn-lime px-6 py-3 text-base" disabled={busy || (!!t && t.status !== 'hadir' && t.status !== 'dinas' && t.status !== 'alpha')} onClick={() => clock('in')}><LogIn size={18} />{busy ? 'Membaca lokasi…' : 'Absen masuk'}</button>
            ) : !t.check_out ? (
              <button className="btn bg-white px-6 py-3 text-base text-ink hover:bg-white/90" disabled={busy} onClick={() => clock('out')}><LogOut size={18} />{busy ? 'Membaca lokasi…' : 'Absen pulang'}</button>
            ) : <span className="rounded-full bg-white/12 px-5 py-3 text-sm">Sampai jumpa besok 👋</span>}
          </div>
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-5"><div className="text-xs text-slate-500">Sisa cuti {new Date().getFullYear()}</div><div className="mt-2 text-2xl font-semibold">{angka(me.leave_quota - me.leave_used)} <span className="text-sm font-normal text-slate-400">/ {me.leave_quota} hari</span></div></div>
        <div className="card p-5"><div className="text-xs text-slate-500">Hadir bulan ini</div><div className="mt-2 text-2xl font-semibold">{stats.hadir} hari</div></div>
        <div className="card p-5"><div className="text-xs text-slate-500">Terlambat bulan ini</div><div className={`mt-2 text-2xl font-semibold ${stats.late ? 'text-rose-600' : ''}`}>{stats.late} mnt</div></div>
        <div className="card p-5"><div className="text-xs text-slate-500">Sisa kasbon</div><div className="mt-2 text-2xl font-semibold">{rupiah(stats.loan)}</div></div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {([['absen', `Absensi ${monthLabel(month)}`], ['pengajuan', 'Cuti & lembur'], ['slip', 'Slip gaji']] as const).map(([k, v]) => (
          <button key={k} className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ${tab === k ? 'bg-brand text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setTab(k)}>{v}</button>
        ))}
        {tab === 'pengajuan' && <div className="ml-auto flex gap-2">
          <button className="btn btn-ghost" onClick={() => setForm('ot')}><Timer size={16} />Ajukan lembur</button>
          <button className="btn btn-primary" onClick={() => setForm('leave')}><Plane size={16} />Ajukan cuti / izin</button>
        </div>}
      </div>

      {tab === 'absen' && (
        <div className="card">
          <table className="w-full">
            <thead className="border-b border-slate-100"><tr><th className="th">Tanggal</th><th className="th">Status</th><th className="th">Masuk</th><th className="th">Pulang</th><th className="th">Terlambat</th><th className="th">Catatan</th></tr></thead>
            <tbody>
              {att.map((a) => (
                <tr key={a.id} className="border-b border-slate-50">
                  <td className="td">{new Date(a.date + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                  <td className="td"><Badge cls={ATT_STATUS[a.status]?.cls ?? ''}>{ATT_STATUS[a.status]?.label ?? a.status}</Badge></td>
                  <td className="td">{jam(a.check_in)}{a.in_lat != null && <MapPin size={12} className="ml-1 inline text-slate-400" />}</td>
                  <td className="td">{jam(a.check_out)}</td>
                  <td className="td">{a.late_minutes ? <span className="text-rose-600">{a.late_minutes} mnt</span> : '–'}</td>
                  <td className="td text-slate-500">{a.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {att.length === 0 && <Empty>Belum ada absensi bulan ini.</Empty>}
        </div>
      )}

      {tab === 'pengajuan' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card">
            <div className="border-b border-slate-100 px-5 py-3 text-sm font-semibold">Cuti & izin</div>
            {leave.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-50 px-5 py-3 text-sm">
                <div>
                  <div className="font-medium">{LEAVE_KIND[r.kind]} · {r.days} hari</div>
                  <div className="text-xs text-slate-500">{tanggal(r.date_from)}{r.date_to !== r.date_from && ` – ${tanggal(r.date_to)}`}{r.reason ? ` · ${r.reason}` : ''}</div>
                  {r.decision_note && <div className="text-xs text-rose-600">{r.decision_note}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge cls={REQ_STATUS[r.status].cls}>{REQ_STATUS[r.status].label}</Badge>
                  {r.status === 'pending' && <button className="text-xs text-slate-400 hover:text-rose-600" onClick={() => cancel('leave', r.id)}>Batalkan</button>}
                </div>
              </div>
            ))}
            {leave.length === 0 && <Empty>Belum ada pengajuan.</Empty>}
          </div>
          <div className="card">
            <div className="border-b border-slate-100 px-5 py-3 text-sm font-semibold">Lembur</div>
            {ot.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-50 px-5 py-3 text-sm">
                <div>
                  <div className="font-medium">{tanggal(r.date)} · {angka(r.hours)} jam{r.holiday ? ' · hari libur' : ''}</div>
                  <div className="text-xs text-slate-500">{r.reason ?? ''}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge cls={REQ_STATUS[r.status].cls}>{REQ_STATUS[r.status].label}</Badge>
                  {r.status === 'pending' && <button className="text-xs text-slate-400 hover:text-rose-600" onClick={() => cancel('ot', r.id)}>Batalkan</button>}
                </div>
              </div>
            ))}
            {ot.length === 0 && <Empty>Belum ada pengajuan lembur.</Empty>}
          </div>
        </div>
      )}

      {tab === 'slip' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {slips.map((s) => (
            <button key={s.id} className="card flex items-center gap-4 p-5 text-left transition hover:-translate-y-0.5 hover:shadow-md" onClick={() => setSlip(s.id)}>
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-20 text-brand"><FileText size={20} /></span>
              <span className="flex-1">
                <span className="block text-sm font-semibold capitalize">{monthLabel(s.run.period)}</span>
                <span className="block text-xs text-slate-500">Dibayar {tanggal(s.run.pay_date)}</span>
              </span>
              <span className="text-right text-sm font-semibold tabular-nums">{rupiah(s.net)}</span>
            </button>
          ))}
          {slips.length === 0 && <div className="card col-span-full"><Empty>Slip gaji muncul di sini setelah payroll diposting.</Empty></div>}
        </div>
      )}

      <LeaveForm open={form === 'leave'} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />
      <OvertimeForm open={form === 'ot'} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />
      <Modal title={sel ? `Slip gaji ${monthLabel(sel.run.period)}` : ''} open={!!sel} onClose={() => setSlip(null)} wide>
        {sel && <>
          <SlipView line={sel} />
          <div className="mt-5 flex justify-end"><button className="btn btn-ghost" onClick={() => window.print()}><Printer size={16} />Cetak / simpan PDF</button></div>
        </>}
      </Modal>
      {sel && <SlipPrint line={sel} run={sel.run} />}
    </>
  )
}
