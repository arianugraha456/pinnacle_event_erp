import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Plus, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, Field, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { errMsg, tanggal } from '../../lib/format'
import { HR_OWNER, LEAVE_KIND, REQ_STATUS, loadEmployees, loadHrSettings, today, type Employee, type LeaveRequest } from '../../lib/hr'
import { LeaveForm } from './forms'

const range = (r: { date_from: string; date_to: string }) => (r.date_from === r.date_to ? tanggal(r.date_from) : `${tanggal(r.date_from)} – ${tanggal(r.date_to)}`)

function Holidays() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [rows, setRows] = useState<{ date: string; name: string }[]>([])
  const [f, setF] = useState({ date: '', name: '' })
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('hr_holidays').select('*').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('date')
    setRows((data as { date: string; name: string }[]) ?? [])
  }, [year])
  useEffect(() => { load() }, [load])
  const add = async () => {
    const { error } = await supabase.from('hr_holidays').upsert({ date: f.date, name: f.name.trim() })
    if (error) return setError(errMsg(error))
    setF({ date: '', name: '' }); setError(null); load()
  }
  const del = async (d: string) => { await supabase.from('hr_holidays').delete().eq('date', d); load() }
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <Field label="Tahun"><select className="input w-28" value={year} onChange={(e) => setYear(Number(e.target.value))}>{[-1, 0, 1].map((n) => <option key={n}>{new Date().getFullYear() + n}</option>)}</select></Field>
        <Field label="Tanggal"><input type="date" className="input w-44" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Nama libur" className="min-w-[200px] flex-1"><input className="input" placeholder="mis. Idul Fitri, cuti bersama" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <button className="btn btn-primary" disabled={!f.date || !f.name.trim()} onClick={add}><Plus size={16} />Tambah</button>
      </div>
      <ErrorBox error={error} />
      <div className="card">
        <table className="w-full"><tbody>
          {rows.map((r) => (
            <tr key={r.date} className="border-b border-slate-50">
              <td className="td w-56">{new Date(r.date + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}</td>
              <td className="td">{r.name}</td>
              <td className="td text-right"><button className="text-slate-400 hover:text-rose-600" onClick={() => del(r.date)} aria-label="Hapus"><Trash2 size={15} /></button></td>
            </tr>
          ))}
        </tbody></table>
        {rows.length === 0 && <Empty>Belum ada hari libur di {year}. Hari libur tidak dihitung sebagai hari kerja (cuti, gaji harian, potongan).</Empty>}
      </div>
    </div>
  )
}

export default function LeavePage() {
  const [tab, setTab] = useState<'pengajuan' | 'saldo' | 'libur'>('pengajuan')
  const [rows, setRows] = useState<LeaveRequest[]>([])
  const [emps, setEmps] = useState<Employee[]>([])
  const [quota, setQuota] = useState(12)
  const [status, setStatus] = useState('pending')
  const [form, setForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const year = new Date().getFullYear()

  const load = useCallback(async () => {
    const [l, e, s] = await Promise.all([
      supabase.from('hr_leave_requests').select('*').gte('date_to', `${year - 1}-01-01`).order('date_from', { ascending: false }),
      loadEmployees(), loadHrSettings(),
    ])
    setRows((l.data as LeaveRequest[]) ?? []); setEmps(e); setQuota(s.hr_leave_quota ?? 12)
  }, [year])
  useEffect(() => { load() }, [load])
  const name = (id: string) => emps.find((e) => e.id === id)?.full_name ?? '–'
  const decide = async (r: LeaveRequest, ok: boolean) => {
    const note = ok ? null : window.prompt('Alasan ditolak (opsional)') ?? undefined
    if (note === undefined) return
    const { error } = await supabase.rpc('hr_leave_decide', { p_id: r.id, p_approve: ok, p_note: note })
    setError(error ? errMsg(error) : null); load()
  }
  const shown = rows.filter((r) => !status || r.status === status)
  const pending = rows.filter((r) => r.status === 'pending').length
  const balance = useMemo(() => emps.map((e) => {
    const used = rows.filter((r) => r.employee_id === e.id && r.kind === 'tahunan' && r.status === 'approved' && r.date_from.startsWith(String(year))).reduce((t, r) => t + Number(r.days), 0)
    const q = e.leave_quota ?? quota
    const other = rows.filter((r) => r.employee_id === e.id && r.kind !== 'tahunan' && r.status === 'approved' && r.date_from.startsWith(String(year))).reduce((t, r) => t + Number(r.days), 0)
    return { e, q, used, left: q - used, other }
  }), [emps, rows, quota, year])

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Cuti & Izin" subtitle="Pengajuan dari karyawan, saldo cuti tahunan, dan hari libur."
        actions={<button className="btn btn-primary" onClick={() => setForm(true)}><Plus size={16} />Catat cuti / izin</button>} />
      <div className="mb-4 flex gap-1.5 overflow-x-auto">
        {([['pengajuan', `Pengajuan${pending ? ` · ${pending}` : ''}`], ['saldo', `Saldo cuti ${year}`], ['libur', 'Hari libur']] as const).map(([k, v]) => (
          <button key={k} className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ${tab === k ? 'bg-brand text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setTab(k)}>{v}</button>
        ))}
      </div>
      <ErrorBox error={error} />
      {tab === 'pengajuan' && (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[['pending', 'Menunggu'], ['approved', 'Disetujui'], ['rejected', 'Ditolak'], ['', 'Semua']].map(([k, v]) => (
              <button key={k} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${status === k ? 'bg-ink text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setStatus(k)}>{v}</button>
            ))}
          </div>
          <div className="card">
            <table className="w-full">
              <thead className="border-b border-slate-100"><tr><th className="th">Karyawan</th><th className="th">Jenis</th><th className="th">Tanggal</th><th className="th text-right">Hari</th><th className="th">Alasan</th><th className="th">Status</th><th className="th"></th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-b border-slate-50">
                    <td className="td font-medium">{name(r.employee_id)}</td>
                    <td className="td">{LEAVE_KIND[r.kind]}</td>
                    <td className="td">{range(r)}</td>
                    <td className="td text-right">{r.days}</td>
                    <td className="td max-w-[260px] whitespace-normal text-slate-600">{r.reason ?? '–'}{r.decision_note && <div className="text-xs text-rose-600">{r.decision_note}</div>}</td>
                    <td className="td"><Badge cls={REQ_STATUS[r.status].cls}>{REQ_STATUS[r.status].label}</Badge></td>
                    <td className="td text-right">
                      {r.status === 'pending' && <div className="flex justify-end gap-1.5">
                        <button className="btn btn-primary px-3 py-1.5" onClick={() => decide(r, true)}><Check size={15} />Setujui</button>
                        <button className="btn btn-ghost px-3 py-1.5" onClick={() => decide(r, false)}><X size={15} />Tolak</button>
                      </div>}
                      {r.status === 'approved' && r.date_to >= today() && <button className="text-xs font-semibold text-slate-500 hover:text-rose-600" onClick={() => decide(r, false)}>Batalkan persetujuan</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <Empty>{status === 'pending' ? 'Tidak ada pengajuan yang menunggu.' : 'Belum ada data.'}</Empty>}
          </div>
        </>
      )}
      {tab === 'saldo' && (
        <div className="card">
          <table className="w-full">
            <thead className="border-b border-slate-100"><tr><th className="th">Karyawan</th><th className="th text-right">Jatah</th><th className="th text-right">Terpakai</th><th className="th text-right">Sisa</th><th className="th">Pemakaian</th><th className="th text-right">Izin/sakit lain</th></tr></thead>
            <tbody>
              {balance.map(({ e, q, used, left, other }) => (
                <tr key={e.id} className="border-b border-slate-50">
                  <td className="td font-medium">{e.full_name}</td>
                  <td className="td text-right">{q}</td><td className="td text-right">{used}</td>
                  <td className={`td text-right font-semibold ${left <= 0 ? 'text-rose-600' : ''}`}>{left}</td>
                  <td className="td"><div className="h-2 w-40 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, q ? (used / q) * 100 : 0)}%` }} /></div></td>
                  <td className="td text-right text-slate-500">{other} hari</td>
                </tr>
              ))}
            </tbody>
          </table>
          {balance.length === 0 && <Empty>Belum ada karyawan aktif.</Empty>}
        </div>
      )}
      {tab === 'libur' && <Holidays />}
      <LeaveForm open={form} onClose={() => setForm(false)} onSaved={() => { setForm(false); load() }} employees={emps} />
    </OwnerOnly>
  )
}
