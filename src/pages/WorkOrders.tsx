import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarClock, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { TeamPicker } from '../components/TeamPicker'
import { saveWoTeam } from '../lib/team'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { errMsg, STAGE_CLS, tanggal, WO_STAGES, woStageLabel } from '../lib/format'
import { waitReason } from '../components/DpEditor'
import type { SalesOrder, WorkOrder } from '../lib/types'
import type { Staff } from '../lib/capacity'
import SearchSelect from '../components/SearchSelect'

const SELECT = '*, sales_orders(so_number, event_date, total, status, production_ready, release_status, contacts(name, organization_name)), work_order_staff(staff_id, production_staff(name))'
export { STAGE_CLS }

const today = () => new Date().toISOString().slice(0, 10)
const teamNames = (w: WorkOrder) => (w.work_order_staff ?? []).map((x) => x.production_staff?.name).filter(Boolean).join(', ')
export const isLate = (w: Pick<WorkOrder, 'stage' | 'target_date'>) => w.stage !== 'selesai' && !!w.target_date && w.target_date < today()

export function CreateWorkOrder({ open, onClose, presetSo }: { open: boolean; onClose: () => void; presetSo?: SalesOrder | null }) {
  const nav = useNavigate()
  const [sos, setSos] = useState<SalesOrder[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [f, setF] = useState({ sales_order_id: '', target_date: '', staff_ids: [] as string[], notes: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    supabase.from('production_staff').select('*').eq('is_active', true).order('name').then(({ data }) => setStaff((data as Staff[]) ?? []))
    // confirmed orders (customer approved) without a WO yet; the WO waits for production permission if needed
    Promise.all([
      supabase.from('sales_orders').select('*, contacts(name, organization_name)').eq('status', 'confirmed').is('delivered_at', null).order('event_date'),
      supabase.from('work_orders').select('sales_order_id'),
    ]).then(([{ data: s }, { data: w }]) => {
      const used = new Set((w ?? []).map((x) => x.sales_order_id))
      const ready = ((s as SalesOrder[]) ?? []).filter((x) => !used.has(x.id))
      setSos(ready)
      const pick = presetSo ?? ready[0]
      if (pick) setF((p) => ({ ...p, sales_order_id: pick.id, target_date: pick.event_date ?? '' }))
    })
  }, [open, presetSo])

  const create = async () => {
    setBusy(true)
    setError(null)
    const so = sos.find((s) => s.id === f.sales_order_id) ?? presetSo
    const { data, error } = await supabase.from('work_orders').insert({
      sales_order_id: f.sales_order_id, wo_number: '', drive_link: so?.drive_link ?? null,
      target_date: f.target_date || null, notes: f.notes || null,
    }).select().single()
    if (error) { setBusy(false); return setError(errMsg(error)) }
    const e2 = await saveWoTeam(data.id, [], f.staff_ids)
    setBusy(false)
    if (e2) return setError(errMsg(e2))
    nav(`/work-order/${data.id}`)
  }

  return (
    <Modal title="Buat Work Order" open={open} onClose={onClose}>
      <ErrorBox error={error} />
      {sos.length === 0 && !presetSo ? (
        <p className="text-sm text-slate-500">Tidak ada Sales Order yang perlu dibuatkan WO. WO dibuat otomatis saat pesanan dikonfirmasi pelanggan, jadi semua pesanan yang sudah dikonfirmasi sudah punya Work Order.</p>
      ) : (
        <div className="space-y-4">
          <Field label="Sales Order (sudah dikonfirmasi, belum ada WO)">
            <SearchSelect value={f.sales_order_id} placeholder="Cari no. SO atau customer…" onChange={(v) => {
              const s = sos.find((x) => x.id === v)
              setF({ ...f, sales_order_id: v, target_date: s?.event_date ?? f.target_date })
            }} options={sos.map((s) => ({ value: s.id, label: `${s.so_number} · ${s.contacts?.organization_name || s.contacts?.name || ''}` }))} />
          </Field>
          <Field label="Target selesai"><input className="input" type="date" value={f.target_date} onChange={(e) => setF({ ...f, target_date: e.target.value })} /></Field>
          <Field label="Tim produksi (bisa lebih dari satu orang)">
            <TeamPicker staff={staff} value={f.staff_ids} onChange={(ids) => setF({ ...f, staff_ids: ids })} />
          </Field>
          <Field label="Catatan produksi"><textarea className="input" rows={3} placeholder="mis. warna tali navy, kait oval, packing per 50 pcs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !f.sales_order_id} onClick={create}>Buat WO</button>
      </div>
    </Modal>
  )
}

export default function WorkOrders() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const [rows, setRows] = useState<WorkOrder[]>([])
  const [view, setView] = useState<'kanban' | 'table'>('kanban')
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [basis, setBasis] = useState('target')
  const [member, setMember] = useState('')
  const [late, setLate] = useState('')
  const [stage, setStage] = useState('')
  const [creating, setCreating] = useState(params.get('new') === '1')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    supabase.from('work_orders').select(SELECT).order('target_date', { ascending: true, nullsFirst: false })
      .then(({ data, error }) => { if (error) setError(errMsg(error)); setRows((data as WorkOrder[]) ?? []) })
  }, [])
  useEffect(load, [load])

  const customer = (w: WorkOrder) => w.sales_orders?.contacts?.organization_name || w.sales_orders?.contacts?.name
  const members = [...new Map(rows.flatMap((w) => (w.work_order_staff ?? []).map((x) => [x.staff_id, x.production_staff?.name ?? '?'] as const))).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
  const shown = rows.filter((w) => inPeriod(basis === 'start' ? w.started_at : basis === 'finish' ? w.finished_at : basis === 'created' ? w.created_at : w.target_date, period)
    && (!member || (member === 'none' ? !(w.work_order_staff ?? []).length : (w.work_order_staff ?? []).some((x) => x.staff_id === member)))
    && (!late || (late === 'ya' ? isLate(w) : !isLate(w)))
    && (!stage || w.stage === stage)
    && matches(q, w.wo_number, w.sales_orders?.so_number, customer(w), w.sales_orders?.contacts?.name, teamNames(w), woStageLabel(w.stage), w.notes))

  return (
    <div>
      <PageHeader
        title="Work Order"
        subtitle="Alur produksi: Menunggu Izin Produksi → Siap Produksi → Produksi → QC & Packing → Produk Jadi. WO dibuat otomatis saat pesanan dikonfirmasi pelanggan."
        actions={<>
          <div className="flex rounded-full border border-slate-200 bg-white p-1 text-sm">
            {(['kanban', 'table'] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 ${view === v ? 'bg-night text-white' : 'text-slate-500'}`}>
                {v === 'kanban' ? 'Papan' : 'Tabel'}
              </button>
            ))}
          </div>
          {can(user, 'work-order', 2) && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} />Work Order</button>}
        </>}
      />
      <ErrorBox error={error} />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. WO, SO, customer, PIC…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('work-order', 'Work Order', [
          { header: 'No. WO', value: (w) => w.wo_number, width: 20 },
          { header: 'Customer', value: (w) => customer(w), width: 32 },
          { header: 'SO', value: (w) => w.sales_orders?.so_number, width: 18 },
          { header: 'Tim', value: (w) => teamNames(w) },
          { header: 'Tahap', value: (w) => (w.stage === 'persiapan' && waitReason(w.sales_orders) ? `Menunggu Izin Produksi · ${waitReason(w.sales_orders)}` : woStageLabel(w.stage)), width: 18 },
          { header: 'Mulai', value: (w) => w.started_at, type: 'date' },
          { header: 'Target', value: (w) => w.target_date, type: 'date' },
          { header: 'Selesai', value: (w) => w.finished_at, type: 'date' },
          { header: 'Terlambat', value: (w) => (isLate(w) ? 'Ya' : ''), width: 10 },
          { header: 'Catatan', value: (w) => w.notes, width: 30 },
        ], shown, 'Daftar Work Order')}
        onReset={period.preset || member || late || stage ? () => { setPeriod(ALL_TIME); setMember(''); setLate(''); setStage('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis}
          bases={[['target', 'Tgl target'], ['start', 'Tgl mulai'], ['finish', 'Tgl selesai'], ['created', 'Tgl dibuat']]} />
        <Pick label="Tim" all="Semua anggota tim" value={member} onChange={setMember} options={[...members, ['none', 'Belum ada tim']]} />
        <Pick label="Tahap" all="Semua tahap" value={stage} onChange={setStage} options={WO_STAGES.map((s) => [s.key, s.label] as const)} />
        <Pick label="Ketepatan" all="Tepat & terlambat" value={late} onChange={setLate} options={[['ya', 'Terlambat'], ['tidak', 'Tidak terlambat']]} />
      </ListToolbar>

      {view === 'kanban' ? (
        <div className="grid auto-cols-[minmax(16rem,85vw)] grid-flow-col gap-4 overflow-x-auto pb-2 sm:auto-cols-[minmax(16rem,1fr)] lg:grid-flow-row lg:grid-cols-5 lg:overflow-visible lg:pb-0">
          {[{ key: '__izin', label: 'Menunggu Izin Produksi', hint: 'Menunggu DP atau persetujuan Owner' }, ...WO_STAGES].map((s, idx) => {
            const col = shown.filter((w) => s.key === '__izin' ? w.stage === 'persiapan' && !!waitReason(w.sales_orders)
              : w.stage === s.key && !(s.key === 'persiapan' && waitReason(w.sales_orders)))
            return (
              <div key={s.key} className="flex min-h-[60vh] flex-col rounded-2xl bg-white/60 p-3 ring-1 ring-slate-100">
                <div className="mb-3 flex items-start justify-between px-1">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-night text-[10px] text-white">{idx + 1}</span>{s.label}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">{s.hint}</div>
                  </div>
                  <span className={`rounded-full px-2 text-xs font-semibold ${STAGE_CLS[s.key]}`}>{col.length}</span>
                </div>
                <div className="space-y-2">
                  {col.map((w) => (
                    <Link key={w.id} to={`/work-order/${w.id}`} className="block rounded-xl border border-slate-100 bg-white p-3 text-sm shadow-sm hover:border-brand">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{w.wo_number}</span>
                        {isLate(w) && <Badge cls="bg-night text-lime">Terlambat</Badge>}
                      </div>
                      <div className="mt-1 text-slate-600">{customer(w)}</div>
                      {s.key === '__izin' && <div className="mt-1 text-xs font-semibold text-amber-800">{waitReason(w.sales_orders)}</div>}
                      <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                        <span className="flex items-center gap-1"><CalendarClock size={13} />{tanggal(w.target_date)}</span>
                        <span className="truncate pl-2">{teamNames(w)}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50"><tr>
              <th className="th">No. WO</th><th className="th">Customer</th><th className="th">SO</th><th className="th">Tim</th>
              <th className="th">Mulai</th><th className="th">Target</th><th className="th">Selesai</th><th className="th">Tahap</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((w) => (
                <tr key={w.id} className="hover:bg-slate-50">
                  <td className="td font-semibold"><Link className="text-brand" to={`/work-order/${w.id}`}>{w.wo_number}</Link></td>
                  <td className="td">{customer(w)}</td>
                  <td className="td">{w.sales_orders?.so_number}</td>
                  <td className="td">{teamNames(w) || '-'}</td>
                  <td className="td">{tanggal(w.started_at)}</td>
                  <td className="td">{tanggal(w.target_date)} {isLate(w) && <Badge cls="bg-night text-lime ml-1">Terlambat</Badge>}</td>
                  <td className="td">{tanggal(w.finished_at)}</td>
                  <td className="td">{w.stage === 'persiapan' && waitReason(w.sales_orders) ? <Badge cls="bg-amber-100 text-amber-900">Menunggu Izin · {waitReason(w.sales_orders)}</Badge> : <Badge cls={STAGE_CLS[w.stage]}>{woStageLabel(w.stage)}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <Empty>{rows.length ? 'Tidak ada Work Order yang cocok dengan filter.' : 'Belum ada Work Order.'}</Empty>}
        </div>
      )}
      <CreateWorkOrder open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
