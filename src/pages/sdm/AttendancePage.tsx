import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, MapPin, MapPinned } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { errMsg } from '../../lib/format'
import { downloadExcel } from '../../lib/excel'
import {
  ATT_STATUS, HR_OWNER, addMonths, atWib, daysOf, hhmm, isWorkday, lateMinutes, loadEmployees, loadHolidays, loadHrSettings,
  meter, monthEnd, monthLabel, monthStart, today, type Attendance, type Employee,
} from '../../lib/hr'
import { LocationsModal } from './Locations'

const shiftDay = (d: string, n: number) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
const employedOn = (e: Employee, d: string) => e.join_date <= d && (!e.end_date || e.end_date >= d)

function Daily({ emps, s }: { emps: Employee[]; s: Record<string, number> }) {
  const [date, setDate] = useState(today())
  const [rows, setRows] = useState<Record<string, Attendance>>({})
  const [holiday, setHoliday] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [{ data }, h] = await Promise.all([supabase.from('hr_attendance').select('*').eq('date', date), loadHolidays(date, date)])
    setRows(Object.fromEntries(((data ?? []) as Attendance[]).map((a) => [a.employee_id, a])))
    setHoliday(h[0]?.name ?? null)
  }, [date])
  useEffect(() => { load() }, [load])

  const list = emps.filter((e) => employedOn(e, date))
  const workday = isWorkday(date, s, new Set(holiday ? [date] : []))

  const save = async (e: Employee, patch: Partial<Attendance>) => {
    const cur = rows[e.id]
    const base: Partial<Attendance> = cur ?? { status: 'hadir', check_in: null, check_out: null, note: null }
    const next = { ...base, ...patch } as Attendance
    if (next.status !== 'hadir' && next.status !== 'dinas') { next.check_in = null; next.check_out = null }
    const row = { employee_id: e.id, date, status: next.status, check_in: next.check_in, check_out: next.check_out, note: next.note,
      late_minutes: next.status === 'hadir' ? lateMinutes(date, next.check_in, s) : 0, source: cur?.source === 'self' ? 'self' : 'admin' }
    const { data, error } = await supabase.from('hr_attendance').upsert(row, { onConflict: 'employee_id,date' }).select().single()
    if (error) return setError(errMsg(error))
    setError(null)
    setRows((r) => ({ ...r, [e.id]: data as Attendance }))
  }
  const clear = async (e: Employee) => {
    const { error } = await supabase.from('hr_attendance').delete().eq('employee_id', e.id).eq('date', date)
    if (error) return setError(errMsg(error))
    setRows((r) => { const x = { ...r }; delete x[e.id]; return x })
  }
  const markAll = async () => {
    setBusy(true)
    const missing = list.filter((e) => !rows[e.id])
    const { error } = await supabase.from('hr_attendance').upsert(missing.map((e) => ({ employee_id: e.id, date, status: 'hadir', source: 'admin' })), { onConflict: 'employee_id,date' })
    setBusy(false)
    if (error) setError(errMsg(error)); else load()
  }
  const counts = Object.values(rows).reduce<Record<string, number>>((m, a) => ({ ...m, [a.status]: (m[a.status] ?? 0) + 1 }), {})

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost px-2.5" onClick={() => setDate(shiftDay(date, -1))} aria-label="Hari sebelumnya"><ChevronLeft size={16} /></button>
        <input type="date" className="input w-44" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <button className="btn btn-ghost px-2.5" onClick={() => setDate(shiftDay(date, 1))} aria-label="Hari berikutnya"><ChevronRight size={16} /></button>
        <span className="text-sm text-slate-500">{new Date(date + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        {!workday && <Badge cls="bg-slate-100 text-slate-600">{holiday ?? 'Bukan hari kerja'}</Badge>}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {Object.entries(counts).map(([k, n]) => <Badge key={k} cls={ATT_STATUS[k]?.cls ?? ''}>{ATT_STATUS[k]?.label ?? k} {n}</Badge>)}
          <button className="btn btn-lime py-1.5" disabled={busy || list.every((e) => rows[e.id])} onClick={markAll}>Tandai sisanya hadir</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr>
            <th className="th">Karyawan</th><th className="th">Status</th><th className="th">Masuk</th><th className="th">Pulang</th><th className="th">Terlambat</th><th className="th">Catatan</th><th className="th"></th>
          </tr></thead>
          <tbody>
            {list.map((e) => {
              const a = rows[e.id]
              const timed = !a || a.status === 'hadir' || a.status === 'dinas'
              return (
                <tr key={e.id} className="border-b border-slate-50">
                  <td className="td"><div className="font-medium">{e.full_name}</div><div className="text-xs text-slate-500">{e.position ?? e.code}</div></td>
                  <td className="td">
                    <select className={`input w-40 py-1.5 ${a ? ATT_STATUS[a.status]?.cls : 'text-slate-400'}`} value={a?.status ?? ''}
                      onChange={(ev) => ev.target.value ? save(e, { status: ev.target.value }) : clear(e)}>
                      <option value="">Belum dicatat</option>
                      {Object.entries(ATT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </td>
                  <td className="td"><input type="time" className="input w-28 py-1.5" disabled={!timed} value={hhmm(a?.check_in ?? null)} onChange={(ev) => save(e, { check_in: atWib(date, ev.target.value) })} /></td>
                  <td className="td"><input type="time" className="input w-28 py-1.5" disabled={!timed} value={hhmm(a?.check_out ?? null)} onChange={(ev) => save(e, { check_out: atWib(date, ev.target.value) })} /></td>
                  <td className="td">{a?.late_minutes ? <span className="text-rose-600">{a.late_minutes} mnt</span> : <span className="text-slate-400">–</span>}</td>
                  <td className="td"><input className="input w-48 py-1.5" defaultValue={a?.note ?? ''} key={a?.id ?? 'x' + e.id} onBlur={(ev) => a && ev.target.value !== (a.note ?? '') && save(e, { note: ev.target.value || null })} placeholder={a ? '' : '–'} disabled={!a} /></td>
                  <td className="td text-xs text-slate-500">
                    {a?.source === 'self' && <span className="inline-flex items-center gap-1">Absen sendiri{a.in_lat != null && <a className="inline-flex items-center gap-0.5 text-brand" title="Lokasi absen masuk" href={`https://maps.google.com/?q=${a.in_lat},${a.in_lng}`} target="_blank" rel="noreferrer"><MapPin size={13} />{a.in_distance_m != null && meter(a.in_distance_m)}</a>}</span>}
                    {a?.source === 'leave' && 'Dari pengajuan'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {list.length === 0 && <Empty>Belum ada karyawan aktif di tanggal ini.</Empty>}
      </div>
    </div>
  )
}

function Monthly({ emps, s }: { emps: Employee[]; s: Record<string, number> }) {
  const [month, setMonth] = useState(monthStart())
  const [att, setAtt] = useState<Attendance[]>([])
  const [hol, setHol] = useState<Set<string>>(new Set())
  useEffect(() => {
    const end = monthEnd(month)
    Promise.all([supabase.from('hr_attendance').select('employee_id, date, status, late_minutes').gte('date', month).lte('date', end), loadHolidays(month, end)])
      .then(([a, h]) => { setAtt((a.data as Attendance[]) ?? []); setHol(new Set(h.map((x) => x.date))) })
  }, [month])
  const days = daysOf(month)
  const map = useMemo(() => new Map(att.map((a) => [a.employee_id + a.date, a])), [att])
  const list = emps.filter((e) => e.join_date <= monthEnd(month) && (!e.end_date || e.end_date >= month))
  const sum = (e: Employee) => {
    const mine = att.filter((a) => a.employee_id === e.id)
    const c = (k: string[]) => mine.filter((a) => k.includes(a.status)).length
    return { hadir: c(['hadir', 'dinas']), izin: c(['izin', 'sakit', 'cuti']), alpha: c(['alpha', 'tanpa_upah']), late: mine.reduce((t, a) => t + (a.late_minutes || 0), 0),
      wd: days.filter((d) => employedOn(e, d) && isWorkday(d, s, hol)).length }
  }
  const exportXls = () => downloadExcel(`absensi-${month.slice(0, 7)}`, 'Absensi', [
    { header: 'Kode', value: (e: Employee) => e.code }, { header: 'Nama', value: (e) => e.full_name, width: 24 },
    ...days.map((d) => ({ header: d.slice(8), value: (e: Employee) => ATT_STATUS[map.get(e.id + d)?.status ?? '']?.short ?? '', width: 4 })),
    { header: 'Hari kerja', value: (e) => sum(e).wd, type: 'number' as const }, { header: 'Hadir', value: (e) => sum(e).hadir, type: 'number' as const },
    { header: 'Izin/sakit/cuti', value: (e) => sum(e).izin, type: 'number' as const }, { header: 'Alpha', value: (e) => sum(e).alpha, type: 'number' as const },
    { header: 'Terlambat (mnt)', value: (e) => sum(e).late, type: 'number' as const },
  ], list, `Rekap absensi ${monthLabel(month)}`, { totals: false })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost px-2.5" onClick={() => setMonth(addMonths(month, -1))} aria-label="Bulan sebelumnya"><ChevronLeft size={16} /></button>
        <span className="w-40 text-center text-sm font-semibold capitalize">{monthLabel(month)}</span>
        <button className="btn btn-ghost px-2.5" onClick={() => setMonth(addMonths(month, 1))} aria-label="Bulan berikutnya"><ChevronRight size={16} /></button>
        <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs">
          {Object.values(ATT_STATUS).map((v) => <span key={v.short} className={`rounded px-1.5 py-0.5 font-semibold ${v.cls}`}>{v.short} = {v.label}</span>)}
          <button className="btn btn-ghost py-1.5" onClick={exportXls}>Download Excel</button>
        </div>
      </div>
      <div className="card">
        <table className="w-full text-xs">
          <thead className="border-b border-slate-100"><tr>
            <th className="th sticky left-0 bg-white">Karyawan</th>
            {days.map((d) => <th key={d} className={`px-1 py-2 text-center font-semibold ${isWorkday(d, s, hol) ? 'text-slate-500' : 'text-rose-400'}`}>{Number(d.slice(8))}</th>)}
            <th className="th text-right">Hadir</th><th className="th text-right">Izin</th><th className="th text-right">Alpha</th><th className="th text-right">Telat</th>
          </tr></thead>
          <tbody>
            {list.map((e) => {
              const t = sum(e)
              return (
                <tr key={e.id} className="border-b border-slate-50">
                  <td className="td sticky left-0 bg-white font-medium">{e.full_name}</td>
                  {days.map((d) => {
                    const a = map.get(e.id + d)
                    const st = a ? ATT_STATUS[a.status] : null
                    return <td key={d} className={`px-0.5 py-1.5 text-center ${isWorkday(d, s, hol) ? '' : 'bg-slate-50'}`}>
                      {st ? <span className={`inline-block min-w-[22px] rounded px-1 py-0.5 font-semibold ${st.cls}`} title={st.label}>{st.short}</span> : ''}
                    </td>
                  })}
                  <td className="td text-right">{t.hadir}<span className="text-slate-400">/{t.wd}</span></td>
                  <td className="td text-right">{t.izin}</td>
                  <td className={`td text-right ${t.alpha ? 'text-rose-600' : ''}`}>{t.alpha}</td>
                  <td className="td text-right">{t.late ? `${t.late}m` : '–'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {list.length === 0 && <Empty>Belum ada karyawan di bulan ini.</Empty>}
      </div>
    </div>
  )
}

export default function AttendancePage() {
  const [view, setView] = useState<'harian' | 'bulanan'>('harian')
  const [emps, setEmps] = useState<Employee[]>([])
  const [s, setS] = useState<Record<string, number>>({})
  const [locs, setLocs] = useState(false)
  useEffect(() => { Promise.all([loadEmployees(true), loadHrSettings()]).then(([e, x]) => { setEmps(e); setS(x) }) }, [])
  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Absensi" subtitle={`Jam masuk ${String(s.hr_work_start ?? 8).replace('.5', ':30')} · toleransi ${s.hr_late_tolerance ?? 10} menit. Karyawan dengan akun ERP bisa absen sendiri di menu "Absen & Slip Saya".`}
        actions={<div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-ghost" onClick={() => setLocs(true)}><MapPinned size={16} />Lokasi absen</button>
          <div className="flex gap-1 rounded-full bg-white p-1 shadow-sm">
            {(['harian', 'bulanan'] as const).map((v) => <button key={v} className={`rounded-full px-4 py-1.5 text-sm font-medium capitalize ${view === v ? 'bg-brand text-white' : 'text-slate-600'}`} onClick={() => setView(v)}>{v === 'harian' ? 'Harian' : 'Rekap bulanan'}</button>)}
          </div>
        </div>} />
      {view === 'harian' ? <Daily emps={emps} s={s} /> : <Monthly emps={emps} s={s} />}
      <LocationsModal open={locs} onClose={() => setLocs(false)} geofenceOn={(s.hr_geofence ?? 1) === 1} />
    </OwnerOnly>
  )
}
