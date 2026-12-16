import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Pencil, Plus, Settings2, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canProduce, isOwner, useAuth } from '../lib/auth'
import { dailyLoad, loadCapacity, model, staffLoads, statusOf, summary, type CapacityData, type Job, type Staff } from '../lib/capacity'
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
          <Field label="Kapasitas standar (pcs / hari)"><input className="input" type="number" min="0" value={f.daily_capacity} onChange={(e) => setF({ ...f, daily_capacity: e.target.value })} /></Field>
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

/** Number input that saves on blur when the value changed. Blank = null. */
function NumCell({ value, placeholder, disabled, onSave }: { value: number | null; placeholder?: string; disabled?: boolean; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value === null ? '' : String(value))
  if (disabled) return <span>{value === null ? (placeholder ?? '-') : angka(value)}</span>
  return (
    <input className="input w-28 py-1 text-right" type="number" min="0" value={v} placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { const n = v.trim() === '' ? null : Math.max(Number(v) || 0, 0); if (n !== value) onSave(n) }} />
  )
}

export default function Capacity() {
  const { user } = useAuth()
  const editable = canProduce(user)
  const owner = isOwner(user)
  const [data, setData] = useState<CapacityData | null>(null)
  const [editing, setEditing] = useState<Partial<Staff> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)

  const load = useCallback(() => { loadCapacity().then(setData).catch((e) => setError(errMsg(e))) }, [])
  useEffect(load, [load])

  const view = useMemo(() => {
    if (!data) return null
    const m = model(data)
    const sum = summary(data, 10)
    const days = dailyLoad(data, 24)
    const weeks: { start: string; load: number; pcs: number; capacity: number; days: number }[] = []
    for (const d of days) {
      const dt = local(d.date)
      const monday = iso(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - ((dt.getDay() + 6) % 7)))
      const w = weeks.find((x) => x.start === monday) ?? (weeks.push({ start: monday, load: 0, pcs: 0, capacity: 0, days: 0 }), weeks[weeks.length - 1])
      w.load += d.load; w.pcs += d.pcs; w.capacity += d.capacity; w.days++
    }
    const products = data.products.map((p) => {
      const remaining = data.jobs.reduce((a, j) => a + j.lines.filter((l) => l.productId === p.id).reduce((x, l) => x + l.remaining, 0), 0)
      const orders = data.jobs.filter((j) => j.lines.some((l) => l.productId === p.id && l.remaining > 0)).length
      const team = m.teamCap(p.id)
      return { p, remaining, orders, team, days: team > 0 ? remaining / team : remaining > 0 ? Infinity : 0 }
    })
    return { m, sum, days: days.slice(0, 12), weeks: weeks.slice(0, 4), products, staff: staffLoads(data) }
  }, [data])

  const assign = async (job: Job, staffId: string) => {
    if (!job.woId) return
    const { error } = await supabase.from('work_orders').update({ staff_id: staffId || null }).eq('id', job.woId)
    if (error) setError(errMsg(error))
    load()
  }
  const run = async (p: PromiseLike<{ error: unknown }>) => { const { error } = await p; if (error) setError(errMsg(error)); else setError(null); load() }
  const saveProductCap = (id: string, v: number | null) => run(supabase.from('products').update({ daily_capacity: v }).eq('id', id))
  const saveSetting = (key: string, value: number) => run(supabase.from('app_settings').update({ value, updated_at: new Date().toISOString() }).eq('key', key))
  const saveStaffCap = (staffId: string, productId: string, v: number | null) => run(v === null
    ? supabase.from('staff_product_capacity').delete().eq('staff_id', staffId).eq('product_id', productId)
    : supabase.from('staff_product_capacity').upsert({ staff_id: staffId, product_id: productId, daily_capacity: v, updated_at: new Date().toISOString() }))

  if (!data || !view) return <div className="text-sm text-slate-400">Memuat…</div>
  const { m, sum } = view
  const st = statusOf(sum.util)
  const maxDay = Math.max(...view.days.map((d) => Math.max(d.load, d.capacity)), 1)
  const today = iso(new Date())
  const jobs = [...data.jobs].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  const fmtDays = (n: number) => (Number.isFinite(n) ? `${angka(Math.round(n * 10) / 10)} hari` : 'Tidak ada yang bisa membuat')
  const modeLabel = data.perStaff ? 'per orang per produk' : 'per produk (tim)'

  return (
    <div>
      <PageHeader title="Kapasitas Produksi"
        subtitle={`Beban produksi dibanding kapasitas tim, dihitung ${modeLabel}. ${data.perWeek} hari kerja per minggu, sisa pekerjaan disebar rata sampai target selesai.`}
        actions={<div className="flex gap-2">
          {owner && <button className="btn btn-ghost" onClick={() => setShowSettings((x) => !x)}><Settings2 size={16} />Pengaturan</button>}
          {editable && <button className="btn btn-primary" onClick={() => setEditing({})}><UserPlus size={16} />Anggota tim</button>}
        </div>} />
      <ErrorBox error={error} />

      {owner && showSettings && (
        <section className="card mb-6 p-6">
          <h2 className="mb-4 text-[15px] font-semibold">Pengaturan kapasitas</h2>
          <div className="grid gap-6 md:grid-cols-2">
            <div>
              <div className="mb-2 text-sm font-semibold">Cara menghitung kapasitas</div>
              <label className="mb-2 flex items-start gap-2 text-sm"><input type="radio" className="mt-1" checked={!data.perStaff} onChange={() => saveSetting('capacity_per_staff', 0)} />
                <span><b>Per produk (tim)</b><br /><span className="text-slate-500">Isi berapa pcs per hari yang bisa dibuat seluruh tim untuk tiap produk.</span></span></label>
              <label className="flex items-start gap-2 text-sm"><input type="radio" className="mt-1" checked={data.perStaff} onChange={() => saveSetting('capacity_per_staff', 1)} />
                <span><b>Per orang per produk</b><br /><span className="text-slate-500">Isi kapasitas tiap orang untuk tiap produk. Cocok bila keahlian tiap orang berbeda.</span></span></label>
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold">Hari kerja per minggu</div>
              <select className="input w-40" value={data.perWeek} onChange={(e) => saveSetting('work_days_per_week', Number(e.target.value))}>
                <option value={5}>5 hari (Sen–Jum)</option>
                <option value={6}>6 hari (Sen–Sab)</option>
              </select>
            </div>
          </div>
        </section>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="card brand-gradient border-transparent p-5 text-white">
          <div className="text-xs font-semibold text-white/70">Beban 10 hari kerja ke depan</div>
          <div className="mt-2 flex items-center gap-3 text-2xl font-semibold">{pct(sum.util)}<Badge cls={st.cls}>{st.label}</Badge></div>
          <div className="mt-1 text-xs text-white/80">dari kapasitas tim</div>
        </div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Tim aktif</div><div className="mt-2 text-2xl font-semibold">{sum.active} <span className="text-sm font-normal text-slate-500">orang</span></div><div className="mt-1 text-xs text-slate-500">Kapasitas {modeLabel}</div></div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Sisa produksi</div><div className="mt-2 text-2xl font-semibold">{angka(Math.round(sum.remaining))} <span className="text-sm font-normal text-slate-500">pcs</span></div><div className="mt-1 text-xs text-slate-500">{data.jobs.length} pesanan aktif</div></div>
        <div className="card p-5"><div className="text-xs font-semibold text-slate-500">Antrian kerja</div><div className="mt-2 text-2xl font-semibold">{angka(Math.round(sum.queueDays * 10) / 10)} <span className="text-sm font-normal text-slate-500">hari kerja</span></div><div className="mt-1 text-xs text-slate-500">order baru paling cepat mulai setelah antrian ini</div></div>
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
              const u = d.capacity ? d.load / d.capacity : d.load > 0 ? 2 : 0
              const s = statusOf(u)
              const dt = local(d.date)
              return (
                <div key={d.date} className="group relative flex h-full flex-1 flex-col justify-end">
                  <div className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-white group-hover:block">
                    {tanggal(d.date)}: {pct(u)} · {angka(Math.round(d.pcs))} pcs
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
                  <div className="mt-1 text-xs text-slate-500">{angka(Math.round(w.pcs))} pcs · {w.days} hari kerja</div>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <section className="card mb-6 overflow-hidden">
        <div className="p-6 pb-3">
          <h2 className="text-[15px] font-semibold">Kapasitas per produk</h2>
          <p className="mt-1 text-xs text-slate-500">{data.perStaff
            ? 'Kapasitas tim = jumlah kapasitas tiap orang aktif untuk produk itu (diatur di tabel per orang di bawah).'
            : 'Berapa pcs per hari yang bisa dibuat seluruh tim aktif untuk tiap produk. Kosong = jumlah kapasitas standar tiap orang.'}</p>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">Produk</th><th className="th text-right">Kapasitas tim (pcs/hari)</th><th className="th text-right">Pesanan</th>
            <th className="th text-right">Sisa pcs</th><th className="th text-right">Butuh</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {view.products.map((r) => (
              <tr key={r.p.id}>
                <td className="td"><div className="font-semibold">{r.p.name}</div><div className="text-xs text-slate-500">{r.p.sku}</div></td>
                <td className="td text-right">{data.perStaff ? angka(r.team)
                  : <div className="flex justify-end"><NumCell key={String(r.p.daily_capacity)} value={r.p.daily_capacity} placeholder={angka(r.team)} disabled={!editable} onSave={(v) => saveProductCap(r.p.id, v)} /></div>}</td>
                <td className="td text-right">{r.orders}</td>
                <td className="td text-right">{angka(Math.round(r.remaining))}</td>
                <td className="td text-right">{r.remaining > 0 ? fmtDays(r.days) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {view.products.length === 0 && <Empty>Belum ada produk jadi (manufactured).</Empty>}
      </section>

      {data.perStaff && (
        <section className="card mb-6 overflow-x-auto">
          <div className="p-6 pb-3">
            <h2 className="text-[15px] font-semibold">Kapasitas per orang per produk (pcs/hari)</h2>
            <p className="mt-1 text-xs text-slate-500">Kosong = pakai kapasitas standar orang itu. Isi 0 bila orang itu tidak mengerjakan produk tersebut.</p>
          </div>
          <table className="w-full">
            <thead className="bg-slate-50"><tr>
              <th className="th">Nama</th><th className="th text-right">Standar</th>
              {data.products.map((p) => <th key={p.id} className="th text-right">{p.sku}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {m.active.map((s) => (
                <tr key={s.id}>
                  <td className="td font-semibold">{s.name}</td>
                  <td className="td text-right text-slate-500">{angka(s.daily_capacity)}</td>
                  {data.products.map((p) => (
                    <td key={p.id} className="td text-right">
                      <div className="flex justify-end"><NumCell key={String(data.staffCaps.get(`${s.id}:${p.id}`))} value={data.staffCaps.get(`${s.id}:${p.id}`) ?? null} placeholder={angka(s.daily_capacity)} disabled={!editable} onSave={(v) => saveStaffCap(s.id, p.id, v)} /></div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {m.active.length === 0 && <Empty>Belum ada anggota tim aktif.</Empty>}
        </section>
      )}

      <section className="card mb-6 overflow-hidden">
        <div className="flex items-center justify-between p-6 pb-3">
          <h2 className="text-[15px] font-semibold">Tim produksi & beban per orang</h2>
          {editable && <button className="btn btn-ghost" onClick={() => setEditing({})}><Plus size={15} />Tambah</button>}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">Nama</th><th className="th">Posisi</th><th className="th text-right">Kapasitas standar</th><th className="th text-right">WO aktif</th>
            <th className="th text-right">Sisa pcs</th><th className="th text-right">Butuh</th><th className="th text-right">Tersedia s/d target</th><th className="th">Status</th>{editable && <th className="th w-10" />}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {view.staff.map((r) => {
              const s = statusOf(r.utilization)
              return (
                <tr key={r.staff?.id ?? 'none'}>
                  <td className="td font-semibold">{r.staff?.name ?? <span className="flex items-center gap-1 text-brand"><AlertTriangle size={14} />Belum ada PIC</span>}</td>
                  <td className="td text-slate-500">{r.staff?.position ?? '-'}</td>
                  <td className="td text-right">{r.staff ? `${angka(r.staff.daily_capacity)} pcs/hari` : '-'}</td>
                  <td className="td text-right">{r.jobs.length}</td>
                  <td className="td text-right">{angka(Math.round(r.remaining))}</td>
                  <td className="td text-right">{r.staff ? fmtDays(r.daysNeeded) : '-'}</td>
                  <td className="td text-right">{r.jobs.length ? `${r.daysAvailable} hari` : '-'}</td>
                  <td className="td">{r.staff ? (r.jobs.length ? <Badge cls={s.cls}>{s.label}{Number.isFinite(r.utilization) ? ` · ${pct(r.utilization)}` : ''}</Badge> : <Badge cls="bg-slate-100 text-slate-500">Kosong</Badge>) : <span className="text-xs text-slate-500">Tentukan PIC di daftar pesanan</span>}</td>
                  {editable && <td className="td">{r.staff && <button className="text-slate-400 hover:text-ink" aria-label="Ubah" onClick={() => setEditing(r.staff!)}><Pencil size={15} /></button>}</td>}
                </tr>
              )
            })}
            {data.staff.filter((s) => !s.is_active).map((s) => (
              <tr key={s.id} className="text-slate-400">
                <td className="td">{s.name}</td><td className="td">{s.position ?? '-'}</td><td className="td text-right">{angka(s.daily_capacity)} pcs/hari</td>
                <td className="td" colSpan={5}>Tidak aktif{s.notes ? ` · ${s.notes}` : ''}</td>
                {editable && <td className="td"><button className="hover:text-ink" aria-label="Ubah" onClick={() => setEditing(s)}><Pencil size={15} /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {data.staff.length === 0 && <Empty>Belum ada anggota tim. Tambahkan supaya kapasitas bisa dihitung.</Empty>}
        {!data.perStaff && data.staff.length > 0 && <p className="px-6 pb-4 pt-2 text-xs text-slate-500">Mode per produk: kapasitas standar dipakai sebagai porsi tiap orang dari kapasitas tim per produk.</p>}
      </section>

      <section className="card overflow-hidden">
        <div className="p-6 pb-3">
          <h2 className="text-[15px] font-semibold">Pesanan dalam antrian produksi</h2>
          <p className="mt-1 text-xs text-slate-500">Termasuk Sales Order yang DP-nya sudah lunas tapi belum dibuatkan Work Order.</p>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">WO / SO</th><th className="th">Customer</th><th className="th">Produk</th><th className="th">Tahap</th>
            <th className="th text-right">Sisa pcs</th><th className="th text-right">Estimasi</th><th className="th">Target</th><th className="th w-56">PIC</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {jobs.map((j) => {
              const e = m.jobEffort(j)
              return (
                <tr key={j.key}>
                  <td className="td font-semibold"><Link className="text-brand" to={j.woId ? `/work-order/${j.woId}` : `/sales-order/${j.soId}`}>{j.label}</Link></td>
                  <td className="td">{j.customer}</td>
                  <td className="td text-xs">{j.lines.map((l) => <div key={l.productId}>{m.product(l.productId)?.sku ?? '?'} · {angka(l.qty)} pcs</div>)}</td>
                  <td className="td">{j.woId ? <Badge cls={STAGE_CLS[j.stage]}>{woStageLabel(j.stage)}</Badge> : <Badge cls="bg-slate-100 text-ink">Belum ada WO</Badge>}</td>
                  <td className="td text-right">{angka(Math.round(j.remaining))}</td>
                  <td className="td text-right">{j.remaining > 0 ? fmtDays(j.staffId ? e : e / Math.max(m.active.length, 1)) : '-'}</td>
                  <td className="td">{tanggal(j.due)} {j.due && j.due < today && <Badge cls="bg-ink text-lime ml-1">Terlambat</Badge>}</td>
                  <td className="td">
                    {j.woId && editable ? (
                      <select className="input py-1" value={j.staffId ?? ''} onChange={(ev) => assign(j, ev.target.value)}>
                        <option value="">Belum ada PIC</option>
                        {m.active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    ) : (data.staff.find((s) => s.id === j.staffId)?.name ?? '-')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {jobs.length === 0 && <Empty>Tidak ada pesanan yang sedang diproduksi.</Empty>}
        <p className="px-6 pb-4 pt-2 text-xs text-slate-500">Estimasi: dengan PIC = hari kerja bila dikerjakan PIC sendiri; tanpa PIC = bila dikerjakan seluruh tim.</p>
      </section>

      <StaffModal staff={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />
    </div>
  )
}
