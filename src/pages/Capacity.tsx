import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Pencil, Plus, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canProduce, useAuth } from '../lib/auth'
import { dailyLoad, loadCapacity, staffLoads, statusOf, type Job, type Staff } from '../lib/capacity'
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { angka, errMsg, tanggal, woStageLabel } from '../lib/format'
import { STAGE_CLS } from './WorkOrders'
import { iso } from '../lib/finance'

const local = (d: string) => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x) }

const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
const pct = (n: number) => `${angka(Math.round(n * 100))}%`

function StaffModal({ staff, onClose, onSaved }: { staff: Partial<Staff> | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', position: '', daily_capacity: '250', is_active: true, notes: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (staff) setF({ name: staff.name ?? '', position: staff.position ?? '', daily_capacity: String(staff.daily_capacity ?? 250), is_active: staff.is_active ?? true, notes: staff.notes ?? '' })
    setError(null)
  }, [staff])
  const save = async () => {
    setBusy(true)
    const row = { name: f.name.trim(), position: f.position || null, daily_capacity: Number(f.daily_capacity) || 0, is_active: f.is_active, notes: f.notes || null, updated_at: new Date().toISOString() }
    const { error } = staff?.id ? await supabase.from('production_staff').update(row).eq('id', staff.id) : await supabase.from('production_staff').insert(row)
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={staff?.id ? 'Ubah anggota tim' : 'Tambah anggota tim produksi'} open={!!staff} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Nama"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Posisi / keahlian"><input className="input" placeholder="mis. Operator sublim" value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })} /></Field>
          <Field label="Kapasitas (pcs lanyard / hari)"><input className="input" type="number" min="0" value={f.daily_capacity} onChange={(e) => setF({ ...f, daily_capacity: e.target.value })} /></Field>
        </div>
        <Field label="Catatan"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Aktif (dihitung dalam kapasitas)</label>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !f.name.trim()} onClick={save}>Simpan</button>
      </div>
    </Modal>
  )
}

export default function Capacity() {
  const { user } = useAuth()
  const editable = canProduce(user)
  const [data, setData] = useState<{ staff: Staff[]; jobs: Job[]; perWeek: number } | null>(null)
  const [editing, setEditing] = useState<Partial<Staff> | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => { loadCapacity().then(setData).catch((e) => setError(errMsg(e))) }, [])
  useEffect(load, [load])

  const view = useMemo(() => {
    if (!data) return null
    const active = data.staff.filter((s) => s.is_active)
    const cap = active.reduce((a, s) => a + s.daily_capacity, 0)
    const days = dailyLoad(data.jobs, cap, data.perWeek, 24)
    const next10 = days.slice(0, 10)
    const util10 = next10.reduce((a, d) => a + d.load, 0) / Math.max(next10.reduce((a, d) => a + d.capacity, 0), 1)
    const remaining = data.jobs.reduce((a, j) => a + j.remaining, 0)
    const weeks: { start: string; load: number; capacity: number; days: number }[] = []
    for (const d of days) {
      const dt = local(d.date)
      const monday = iso(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - ((dt.getDay() + 6) % 7)))
      const w = weeks.find((x) => x.start === monday) ?? (weeks.push({ start: monday, load: 0, capacity: 0, days: 0 }), weeks[weeks.length - 1])
      w.load += d.load; w.capacity += d.capacity; w.days++
    }
    return { active, cap, days: days.slice(0, 12), util10, remaining, queueDays: cap ? remaining / cap : 0, weeks: weeks.slice(0, 4), staff: staffLoads(data.jobs, data.staff, data.perWeek) }
  }, [data])

  const assign = async (job: Job, staffId: string) => {
    if (!job.woId) return
    const { error } = await supabase.from('work_orders').update({ staff_id: staffId || null }).eq('id', job.woId)
    if (error) setError(errMsg(error))
    load()
  }

  if (!data || !view) return <div className="text-sm text-slate-400">Memuat…</div>
  const st = statusOf(view.util10)
  const maxDay = Math.max(...view.days.map((d) => Math.max(d.load, d.capacity)), 1)
  const today = iso(new Date())
  const jobs = [...data.jobs].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))

  return (
    <div>
      <PageHeader title="Kapasitas Produksi"
        subtitle={`Beban lanyard yang masih harus dibuat dibanding kapasitas tim. ${data.perWeek} hari kerja per minggu, sisa pekerjaan disebar rata sampai target selesai.`}
        actions={editable && <button className="btn btn-primary" onClick={() => setEditing({})}><UserPlus size={16} />Anggota tim</button>} />
      <ErrorBox error={error} />

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="card brand-gradient border-transparent p-5 text-white">
          <div className="text-xs font-semibold text-white/70">Beban 10 hari kerja ke depan</div>
          <div className="mt-2 flex items-center gap-3 text-2xl font-semibold">{pct(view.util10)}<Badge cls={st.cls}>{st.label}</Badge></div>
          <div className="mt-1 text-xs text-white/80">dari kapasitas tim</div>
        </div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Kapasitas tim</div><div className="mt-2 text-2xl font-semibold">{angka(view.cap)} <span className="text-sm font-normal text-slate-500">pcs/hari</span></div><div className="mt-1 text-xs text-slate-500">{view.active.length} orang aktif</div></div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Sisa produksi</div><div className="mt-2 text-2xl font-semibold">{angka(Math.round(view.remaining))} <span className="text-sm font-normal text-slate-500">pcs</span></div><div className="mt-1 text-xs text-slate-500">{data.jobs.length} pesanan aktif</div></div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Antrian kerja</div><div className="mt-2 text-2xl font-semibold">{angka(Math.round(view.queueDays * 10) / 10)} <span className="text-sm font-normal text-slate-500">hari kerja</span></div><div className="mt-1 text-xs text-slate-500">order baru paling cepat mulai setelah antrian ini</div></div>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <section className="card p-6 xl:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Beban harian vs kapasitas</h2>
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand-40" />Beban</span>
              <span className="flex items-center gap-1"><span className="h-0.5 w-4 bg-ink" />Kapasitas</span>
            </div>
          </div>
          <div className="relative flex h-56 items-end gap-2 border-b border-slate-200">
            {view.days.map((d) => {
              const s = statusOf(d.capacity ? d.load / d.capacity : d.load > 0 ? 2 : 0)
              const dt = local(d.date)
              return (
                <div key={d.date} className="group relative flex h-full flex-1 flex-col justify-end">
                  <div className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-white group-hover:block">
                    {tanggal(d.date)}: {angka(Math.round(d.load))} / {angka(d.capacity)} pcs
                  </div>
                  <div className="absolute inset-x-0 border-t-2 border-ink" style={{ bottom: `${(d.capacity / maxDay) * 100}%` }} />
                  <div className={`mx-auto w-full max-w-10 rounded-t-[4px] ${s.bar}`} style={{ height: `${Math.max((d.load / maxDay) * 100, d.load ? 2 : 0)}%` }} />
                  <div className="absolute -bottom-9 left-0 right-0 text-center text-[11px] text-slate-500">{HARI[dt.getDay()]}<br />{dt.getDate()}</div>
                </div>
              )
            })}
          </div>
          <div className="h-10" />
        </section>

        <section className="card p-6">
          <h2 className="mb-4 text-[15px] font-semibold">Per minggu</h2>
          <div className="space-y-4">
            {view.weeks.map((w) => {
              const u = w.capacity ? w.load / w.capacity : 0
              const s = statusOf(u)
              return (
                <div key={w.start}>
                  <div className="mb-1 flex justify-between text-sm"><span>Minggu {tanggal(w.start)}</span><span className="font-semibold">{pct(u)} <Badge cls={s.cls}>{s.label}</Badge></span></div>
                  <div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${s.bar}`} style={{ width: `${Math.min(u, 1) * 100}%` }} /></div>
                  <div className="mt-1 text-xs text-slate-500">{angka(Math.round(w.load))} dari {angka(w.capacity)} pcs · {w.days} hari kerja</div>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <section className="card mb-6 overflow-hidden">
        <div className="flex items-center justify-between p-6 pb-3">
          <h2 className="text-[15px] font-semibold">Tim produksi & beban per orang</h2>
          {editable && <button className="btn btn-ghost" onClick={() => setEditing({})}><Plus size={15} />Tambah</button>}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">Nama</th><th className="th">Posisi</th><th className="th text-right">Kapasitas/hari</th><th className="th text-right">WO aktif</th>
            <th className="th text-right">Sisa pcs</th><th className="th text-right">Butuh</th><th className="th text-right">Tersedia s/d target</th><th className="th">Status</th>{editable && <th className="th w-10" />}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {view.staff.map((r) => {
              const s = statusOf(r.utilization)
              return (
                <tr key={r.staff?.id ?? 'none'}>
                  <td className="td font-semibold">{r.staff?.name ?? <span className="flex items-center gap-1 text-brand"><AlertTriangle size={14} />Belum ada PIC</span>}</td>
                  <td className="td text-slate-500">{r.staff?.position ?? '-'}</td>
                  <td className="td text-right">{r.staff ? angka(r.staff.daily_capacity) : '-'}</td>
                  <td className="td text-right">{r.jobs.length}</td>
                  <td className="td text-right">{angka(Math.round(r.remaining))}</td>
                  <td className="td text-right">{r.staff ? `${angka(Math.round(r.daysNeeded * 10) / 10)} hari` : '-'}</td>
                  <td className="td text-right">{r.jobs.length ? `${r.daysAvailable} hari` : '-'}</td>
                  <td className="td">{r.staff ? (r.jobs.length ? <Badge cls={s.cls}>{s.label} · {pct(r.utilization)}</Badge> : <Badge cls="bg-slate-100 text-slate-500">Kosong</Badge>) : <span className="text-xs text-slate-500">Tentukan PIC di daftar pesanan</span>}</td>
                  {editable && <td className="td">{r.staff && <button className="text-slate-400 hover:text-ink" aria-label="Ubah" onClick={() => setEditing(r.staff!)}><Pencil size={15} /></button>}</td>}
                </tr>
              )
            })}
            {data.staff.filter((s) => !s.is_active).map((s) => (
              <tr key={s.id} className="text-slate-400">
                <td className="td">{s.name}</td><td className="td">{s.position ?? '-'}</td><td className="td text-right">{angka(s.daily_capacity)}</td>
                <td className="td" colSpan={5}>Tidak aktif{s.notes ? ` · ${s.notes}` : ''}</td>
                {editable && <td className="td"><button className="hover:text-ink" aria-label="Ubah" onClick={() => setEditing(s)}><Pencil size={15} /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {data.staff.length === 0 && <Empty>Belum ada anggota tim. Tambahkan supaya kapasitas bisa dihitung.</Empty>}
      </section>

      <section className="card overflow-hidden">
        <div className="p-6 pb-3">
          <h2 className="text-[15px] font-semibold">Pesanan dalam antrian produksi</h2>
          <p className="mt-1 text-xs text-slate-500">Termasuk Sales Order yang DP-nya sudah lunas tapi belum dibuatkan Work Order.</p>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">WO / SO</th><th className="th">Customer</th><th className="th">Tahap</th><th className="th text-right">Qty lanyard</th>
            <th className="th text-right">Sisa</th><th className="th">Target</th><th className="th w-56">PIC</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {jobs.map((j) => (
              <tr key={j.key}>
                <td className="td font-semibold"><Link className="text-brand" to={j.woId ? `/work-order/${j.woId}` : `/sales-order/${j.soId}`}>{j.label}</Link></td>
                <td className="td">{j.customer}</td>
                <td className="td">{j.woId ? <Badge cls={STAGE_CLS[j.stage]}>{woStageLabel(j.stage)}</Badge> : <Badge cls="bg-slate-100 text-ink">Belum ada WO</Badge>}</td>
                <td className="td text-right">{angka(j.qty)}</td>
                <td className="td text-right">{angka(Math.round(j.remaining))}</td>
                <td className="td">{tanggal(j.due)} {j.due && j.due < today && <Badge cls="bg-ink text-lime ml-1">Terlambat</Badge>}</td>
                <td className="td">
                  {j.woId && editable ? (
                    <select className="input py-1" value={j.staffId ?? ''} onChange={(e) => assign(j, e.target.value)}>
                      <option value="">Belum ada PIC</option>
                      {view.active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  ) : (data.staff.find((s) => s.id === j.staffId)?.name ?? '-')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {jobs.length === 0 && <Empty>Tidak ada pesanan yang sedang diproduksi.</Empty>}
      </section>

      <StaffModal staff={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />
    </div>
  )
}
