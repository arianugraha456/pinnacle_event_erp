import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg } from '../../lib/format'
import { LEAVE_KIND, today, type Employee } from '../../lib/hr'

// Request forms used by the Owner (for an employee) and by the employee (Absen & Slip Saya).
export function LeaveForm({ open, onClose, onSaved, employees }: { open: boolean; onClose: () => void; onSaved: () => void; employees?: Employee[] }) {
  const [f, setF] = useState({ employee: '', kind: 'tahunan', from: today(), to: today(), reason: '', approve: true })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setF({ employee: employees?.[0]?.id ?? '', kind: 'tahunan', from: today(), to: today(), reason: '', approve: true }); setError(null) } }, [open, employees])
  const save = async () => {
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('hr_leave_request', { p_kind: f.kind, p_from: f.from, p_to: f.to < f.from ? f.from : f.to, p_reason: f.reason || null, p_employee: employees ? f.employee : null })
    let err = error
    if (!err && employees && f.approve) err = (await supabase.rpc('hr_leave_decide', { p_id: data, p_approve: true })).error
    setBusy(false)
    if (err) return setError(errMsg(err))
    onSaved()
  }
  return (
    <Modal title={employees ? 'Catat cuti / izin karyawan' : 'Ajukan cuti / izin'} open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="grid grid-cols-2 gap-4">
        {employees && (
          <Field label="Karyawan" className="col-span-2">
            <select className="input" value={f.employee} onChange={(e) => setF({ ...f, employee: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} · {e.code}</option>)}
            </select>
          </Field>
        )}
        <Field label="Jenis" className="col-span-2">
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {Object.entries(LEAVE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Dari tanggal"><input type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="Sampai tanggal"><input type="date" className="input" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field label="Alasan" className="col-span-2"><textarea className="input" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {employees && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} />Langsung disetujui (absensi terisi otomatis)</label>}
      </div>
      <p className="mt-3 text-xs text-slate-500">Hanya hari kerja yang dihitung (hari libur & di luar hari kerja dilewati).</p>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || (!!employees && !f.employee)} onClick={save}>{busy ? 'Menyimpan…' : employees ? 'Simpan' : 'Ajukan'}</button>
      </div>
    </Modal>
  )
}

export function OvertimeForm({ open, onClose, onSaved, employees }: { open: boolean; onClose: () => void; onSaved: () => void; employees?: Employee[] }) {
  const [f, setF] = useState({ employee: '', date: today(), hours: '2', holiday: '', reason: '', approve: true })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setF({ employee: employees?.[0]?.id ?? '', date: today(), hours: '2', holiday: '', reason: '', approve: true }); setError(null) } }, [open, employees])
  const save = async () => {
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('hr_overtime_request', { p_date: f.date, p_hours: Number(f.hours), p_holiday: f.holiday === '' ? null : f.holiday === '1',
      p_reason: f.reason || null, p_employee: employees ? f.employee : null })
    let err = error
    if (!err && employees && f.approve) err = (await supabase.rpc('hr_overtime_decide', { p_id: data, p_approve: true })).error
    setBusy(false)
    if (err) return setError(errMsg(err))
    onSaved()
  }
  return (
    <Modal title={employees ? 'Catat lembur karyawan' : 'Ajukan lembur'} open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="grid grid-cols-2 gap-4">
        {employees && (
          <Field label="Karyawan" className="col-span-2">
            <select className="input" value={f.employee} onChange={(e) => setF({ ...f, employee: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} · {e.code}</option>)}
            </select>
          </Field>
        )}
        <Field label="Tanggal"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Jumlah jam"><input type="number" min="0.5" max="24" step="0.5" className="input" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
        <Field label="Hari" className="col-span-2">
          <select className="input" value={f.holiday} onChange={(e) => setF({ ...f, holiday: e.target.value })}>
            <option value="">Otomatis dari kalender</option><option value="0">Hari kerja</option><option value="1">Hari libur / istirahat</option>
          </select>
        </Field>
        <Field label="Pekerjaan / alasan" className="col-span-2"><textarea className="input" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {employees && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} />Langsung disetujui</label>}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !(Number(f.hours) > 0) || (!!employees && !f.employee)} onClick={save}>{busy ? 'Menyimpan…' : employees ? 'Simpan' : 'Ajukan'}</button>
      </div>
    </Modal>
  )
}
