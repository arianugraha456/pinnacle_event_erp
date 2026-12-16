import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarClock, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { canProduce, useAuth } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { downloadExcel } from '../lib/excel'
import { errMsg, tanggal, WO_STAGES, woStageLabel } from '../lib/format'
import type { SalesOrder, WorkOrder } from '../lib/types'
import type { Staff } from '../lib/capacity'

const SELECT = '*, sales_orders(so_number, event_date, total, contacts(name, organization_name)), production_staff(name)'
export const STAGE_CLS: Record<string, string> = {
  persiapan: 'bg-slate-100 text-ink',
  produksi: 'bg-brand-20 text-brand',
  finishing: 'bg-brand text-white',
  selesai: 'bg-lime text-ink',
}

const today = () => new Date().toISOString().slice(0, 10)
export const isLate = (w: Pick<WorkOrder, 'stage' | 'target_date'>) => w.stage !== 'selesai' && !!w.target_date && w.target_date < today()

export function CreateWorkOrder({ open, onClose, presetSo }: { open: boolean; onClose: () => void; presetSo?: SalesOrder | null }) {
  const nav = useNavigate()
  const [sos, setSos] = useState<SalesOrder[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [f, setF] = useState({ sales_order_id: '', target_date: '', staff_id: '', notes: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    supabase.from('production_staff').select('*').eq('is_active', true).order('name').then(({ data }) => setStaff((data as Staff[]) ?? []))
    // SOs that are ready for production: DP paid, not cancelled, no WO yet
    Promise.all([
      supabase.from('sales_orders').select('*, contacts(name, organization_name)').eq('dp_reconciled', true).neq('status', 'cancelled').order('event_date'),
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
      target_date: f.target_date || null, staff_id: f.staff_id || null, notes: f.notes || null,
    }).select().single()
    setBusy(false)
    if (error) return setError(errMsg(error))
    nav(`/work-order/${data.id}`)
  }

  return (
    <Modal title="Buat Work Order" open={open} onClose={onClose}>
      <ErrorBox error={error} />
      {sos.length === 0 && !presetSo ? (
        <p className="text-sm text-slate-500">Belum ada Sales Order yang siap produksi. WO hanya bisa dibuat setelah DP lunas (direkonsiliasi Owner).</p>
      ) : (
        <div className="space-y-4">
          <Field label="Sales Order (DP lunas)">
            <select className="input" value={f.sales_order_id} onChange={(e) => {
              const s = sos.find((x) => x.id === e.target.value)
              setF({ ...f, sales_order_id: e.target.value, target_date: s?.event_date ?? f.target_date })
            }}>
              {sos.map((s) => <option key={s.id} value={s.id}>{s.so_number} · {s.contacts?.organization_name || s.contacts?.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Target selesai"><input className="input" type="date" value={f.target_date} onChange={(e) => setF({ ...f, target_date: e.target.value })} /></Field>
            <Field label="PIC produksi">
              <select className="input" value={f.staff_id} onChange={(e) => setF({ ...f, staff_id: e.target.value })}>
                <option value="">Belum ditentukan</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.daily_capacity} pcs/hari</option>)}
              </select>
            </Field>
          </div>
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
  const [creating, setCreating] = useState(params.get('new') === '1')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    supabase.from('work_orders').select(SELECT).order('target_date', { ascending: true, nullsFirst: false })
      .then(({ data, error }) => { if (error) setError(errMsg(error)); setRows((data as WorkOrder[]) ?? []) })
  }, [])
  useEffect(load, [load])

  const customer = (w: WorkOrder) => w.sales_orders?.contacts?.organization_name || w.sales_orders?.contacts?.name
  const shown = rows.filter((w) => matches(q, w.wo_number, w.sales_orders?.so_number, customer(w), w.sales_orders?.contacts?.name, w.production_staff?.name, woStageLabel(w.stage), w.notes))

  return (
    <div>
      <PageHeader
        title="Work Order"
        subtitle="Alur produksi: Persiapan → Produksi → Finishing → Selesai. WO hanya untuk SO yang DP-nya sudah lunas."
        actions={<>
          <div className="flex rounded-full border border-slate-200 bg-white p-1 text-sm">
            {(['kanban', 'table'] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 ${view === v ? 'bg-ink text-white' : 'text-slate-500'}`}>
                {v === 'kanban' ? 'Papan' : 'Tabel'}
              </button>
            ))}
          </div>
          {canProduce(user) && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} />Work Order</button>}
        </>}
      />
      <ErrorBox error={error} />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. WO, SO, customer, PIC…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('work-order', 'Work Order', [
          { header: 'No. WO', value: (w) => w.wo_number, width: 20 },
          { header: 'Customer', value: (w) => customer(w), width: 32 },
          { header: 'SO', value: (w) => w.sales_orders?.so_number, width: 18 },
          { header: 'PIC', value: (w) => w.production_staff?.name },
          { header: 'Tahap', value: (w) => woStageLabel(w.stage), width: 12 },
          { header: 'Mulai', value: (w) => w.started_at, type: 'date' },
          { header: 'Target', value: (w) => w.target_date, type: 'date' },
          { header: 'Selesai', value: (w) => w.finished_at, type: 'date' },
          { header: 'Terlambat', value: (w) => (isLate(w) ? 'Ya' : ''), width: 10 },
          { header: 'Catatan', value: (w) => w.notes, width: 30 },
        ], shown, 'Daftar Work Order')} />

      {view === 'kanban' ? (
        <div className="grid grid-cols-4 gap-4">
          {WO_STAGES.map((s, idx) => {
            const col = shown.filter((w) => w.stage === s.key)
            return (
              <div key={s.key} className="flex min-h-[60vh] flex-col rounded-2xl bg-white/60 p-3 ring-1 ring-slate-100">
                <div className="mb-3 flex items-start justify-between px-1">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[10px] text-white">{idx + 1}</span>{s.label}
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
                        {isLate(w) && <Badge cls="bg-ink text-lime">Terlambat</Badge>}
                      </div>
                      <div className="mt-1 text-slate-600">{customer(w)}</div>
                      <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                        <span className="flex items-center gap-1"><CalendarClock size={13} />{tanggal(w.target_date)}</span>
                        <span>{w.production_staff?.name ?? ''}</span>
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
              <th className="th">No. WO</th><th className="th">Customer</th><th className="th">SO</th><th className="th">PIC</th>
              <th className="th">Mulai</th><th className="th">Target</th><th className="th">Selesai</th><th className="th">Tahap</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((w) => (
                <tr key={w.id} className="hover:bg-slate-50">
                  <td className="td font-semibold"><Link className="text-brand" to={`/work-order/${w.id}`}>{w.wo_number}</Link></td>
                  <td className="td">{customer(w)}</td>
                  <td className="td">{w.sales_orders?.so_number}</td>
                  <td className="td">{w.production_staff?.name ?? '-'}</td>
                  <td className="td">{tanggal(w.started_at)}</td>
                  <td className="td">{tanggal(w.target_date)} {isLate(w) && <Badge cls="bg-ink text-lime ml-1">Terlambat</Badge>}</td>
                  <td className="td">{tanggal(w.finished_at)}</td>
                  <td className="td"><Badge cls={STAGE_CLS[w.stage]}>{woStageLabel(w.stage)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>Belum ada Work Order.</Empty>}
        </div>
      )}
      <CreateWorkOrder open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
