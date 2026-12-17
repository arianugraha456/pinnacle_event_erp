import { useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, UserCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, Field, ListToolbar, Modal, PageHeader, matches } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { errMsg, rupiah, tanggal } from '../../lib/format'
import { downloadExcel } from '../../lib/excel'
import { EMPLOYMENT, HR_OWNER, PTKP, loadEmployees, today, type Employee } from '../../lib/hr'

type Opt = { id: string; label: string }

const BLANK: Partial<Employee> = {
  full_name: '', ptkp: 'TK/0', employment_type: 'tetap', join_date: today(), is_active: true,
  basic_salary: 0, fixed_allowance: 0, meal_allowance: 0, transport_allowance: 0, bpjs_kes: true, bpjs_tk: true, pph21: true, remote_allowed: false,
}

const daysTo = (d: string | null) => (d ? Math.round((new Date(d + 'T00:00:00').getTime() - new Date(today() + 'T00:00:00').getTime()) / 864e5) : null)

function EmployeeForm({ value, users, staff, onClose, onSaved }: {
  value: Partial<Employee> | null; users: Opt[]; staff: Opt[]; onClose: () => void; onSaved: () => void
}) {
  const [f, setF] = useState<Partial<Employee>>(BLANK)
  const [tab, setTab] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (value) { setF({ ...BLANK, ...value }); setTab(0); setError(null) } }, [value])
  const set = <K extends keyof Employee>(k: K, v: Employee[K] | null) => setF((x) => ({ ...x, [k]: v }))
  const txt = (k: keyof Employee, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label}><input className="input" value={(f[k] as string | null) ?? ''} onChange={(e) => set(k, (e.target.value || null) as never)} {...props} /></Field>
  )
  const num = (k: keyof Employee, label: string) => (
    <Field label={label}><input className="input text-right" type="number" min="0" value={String(f[k] ?? 0)} onChange={(e) => set(k, Number(e.target.value) as never)} /></Field>
  )
  const check = (k: keyof Employee, label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f[k]} onChange={(e) => set(k, e.target.checked as never)} />{label}</label>
  )

  const save = async () => {
    setBusy(true); setError(null)
    const row = { ...f }
    delete (row as Record<string, unknown>).id; delete (row as Record<string, unknown>).code
    row.full_name = (row.full_name ?? '').trim()
    if (row.end_date) row.is_active = false
    const { error } = value?.id ? await supabase.from('hr_employees').update(row).eq('id', value.id) : await supabase.from('hr_employees').insert(row)
    setBusy(false)
    if (error) return setError(/app_user_id/.test(error.message) ? 'Akun ERP itu sudah terhubung ke karyawan lain.' : errMsg(error))
    onSaved()
  }

  const TABS = ['Data pribadi', 'Pekerjaan', 'Gaji & BPJS', 'Rekening & catatan']
  return (
    <Modal title={value?.id ? `Ubah karyawan · ${value.code}` : 'Tambah karyawan'} open={!!value} onClose={onClose} wide>
      <ErrorBox error={error} />
      <div className="mb-5 flex gap-1 overflow-x-auto">
        {TABS.map((t, i) => (
          <button key={t} className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${tab === i ? 'bg-ink text-white' : 'bg-slate-100 text-slate-600'}`} onClick={() => setTab(i)}>{t}</button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {tab === 0 && <>
          <Field label="Nama lengkap *" className="sm:col-span-2"><input className="input" value={f.full_name ?? ''} onChange={(e) => set('full_name', e.target.value)} /></Field>
          {txt('nik', 'NIK (KTP)')}
          {txt('npwp', 'NPWP')}
          <Field label="Jenis kelamin">
            <select className="input" value={f.gender ?? ''} onChange={(e) => set('gender', (e.target.value || null) as Employee['gender'])}>
              <option value="">–</option><option value="L">Laki-laki</option><option value="P">Perempuan</option>
            </select>
          </Field>
          <Field label="Status PTKP">
            <select className="input" value={f.ptkp} onChange={(e) => set('ptkp', e.target.value)}>{PTKP.map((p) => <option key={p}>{p}</option>)}</select>
          </Field>
          {txt('birth_place', 'Tempat lahir')}
          {txt('birth_date', 'Tanggal lahir', { type: 'date' })}
          {txt('phone', 'No. HP / WhatsApp')}
          {txt('email', 'Email', { type: 'email' })}
          <Field label="Alamat" className="sm:col-span-2"><textarea className="input" rows={2} value={f.address ?? ''} onChange={(e) => set('address', e.target.value || null)} /></Field>
          <Field label="Kontak darurat" className="sm:col-span-2"><input className="input" placeholder="Nama · hubungan · nomor" value={f.emergency_contact ?? ''} onChange={(e) => set('emergency_contact', e.target.value || null)} /></Field>
        </>}
        {tab === 1 && <>
          {txt('position', 'Jabatan')}
          {txt('department', 'Departemen')}
          <Field label="Jenis karyawan">
            <select className="input" value={f.employment_type} onChange={(e) => set('employment_type', e.target.value)}>
              {Object.entries(EMPLOYMENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {txt('join_date', 'Tanggal masuk', { type: 'date' })}
          {txt('contract_end', 'Kontrak berakhir', { type: 'date' })}
          {txt('end_date', 'Tanggal keluar (resign)', { type: 'date' })}
          <Field label="Akun ERP (untuk absen & slip mandiri)">
            <select className="input" value={f.app_user_id ?? ''} onChange={(e) => set('app_user_id', e.target.value || null)}>
              <option value="">Tidak ada</option>{users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </Field>
          <Field label="Anggota tim produksi (Kapasitas & Tim)">
            <select className="input" value={f.staff_id ?? ''} onChange={(e) => set('staff_id', e.target.value || null)}>
              <option value="">Tidak ada</option>{staff.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </Field>
          <div className="space-y-2 sm:col-span-2">
            {check('is_active', 'Aktif (ikut absensi & payroll)')}
            {check('remote_allowed', 'Boleh absen di luar lokasi kantor (sales lapangan, sering dinas)')}
          </div>
        </>}
        {tab === 2 && <>
          {num('basic_salary', f.employment_type === 'harian' ? 'Upah per hari (Rp)' : 'Gaji pokok per bulan (Rp)')}
          {num('fixed_allowance', 'Tunjangan tetap per bulan (Rp)')}
          {num('meal_allowance', 'Uang makan per hari hadir (Rp)')}
          {num('transport_allowance', 'Uang transport per hari hadir (Rp)')}
          <Field label="Jatah cuti tahunan (kosong = default)">
            <input className="input text-right" type="number" min="0" value={f.leave_quota ?? ''} onChange={(e) => set('leave_quota', e.target.value === '' ? null : Number(e.target.value))} />
          </Field>
          <div className="flex flex-col justify-end gap-2 pb-1">
            {check('bpjs_kes', 'Ikut BPJS Kesehatan')}
            {check('bpjs_tk', 'Ikut BPJS Ketenagakerjaan (JHT, JP, JKK, JKM)')}
            {check('pph21', 'Dipotong PPh 21')}
          </div>
          <p className="text-xs text-slate-500 sm:col-span-2">Upah BPJS & lembur = gaji pokok + tunjangan tetap. Lembur dihitung 1/173 upah sebulan per jam (hari kerja: jam pertama 1,5×, berikutnya 2×; hari libur: 2× s/d 7 jam, jam ke-8 3×, selebihnya 4×).</p>
        </>}
        {tab === 3 && <>
          {txt('bank_name', 'Bank')}
          {txt('bank_account', 'No. rekening')}
          {txt('bank_holder', 'Atas nama')}
          <Field label="Catatan" className="sm:col-span-2"><textarea className="input" rows={3} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value || null)} /></Field>
        </>}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !f.full_name?.trim()} onClick={save}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </div>
    </Modal>
  )
}

export default function Employees() {
  const [rows, setRows] = useState<Employee[]>([])
  const [users, setUsers] = useState<Opt[]>([])
  const [staff, setStaff] = useState<Opt[]>([])
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'aktif' | 'nonaktif' | 'semua'>('aktif')
  const [edit, setEdit] = useState<Partial<Employee> | null>(null)
  const [loaded, setLoaded] = useState(false)

  const load = async () => {
    const [e, u, s] = await Promise.all([
      loadEmployees(true),
      supabase.from('app_users').select('id, full_name, email').eq('is_active', true).order('full_name'),
      supabase.from('production_staff').select('id, name').eq('is_active', true).order('name'),
    ])
    setRows(e)
    setUsers(((u.data ?? []) as { id: string; full_name: string; email: string | null }[]).map((x) => ({ id: x.id, label: `${x.full_name}${x.email ? ` · ${x.email}` : ''}` })))
    setStaff(((s.data ?? []) as { id: string; name: string }[]).map((x) => ({ id: x.id, label: x.name })))
    setLoaded(true)
  }
  useEffect(() => { load() }, [])

  const shown = useMemo(() => rows.filter((r) => (show === 'semua' || (show === 'aktif') === r.is_active)
    && matches(q, r.code, r.full_name, r.position, r.department, r.nik, r.phone)), [rows, q, show])
  const userName = (id: string | null) => users.find((u) => u.id === id)?.label.split(' · ')[0]

  const exportXls = () => downloadExcel('karyawan', 'Karyawan', [
    { header: 'Kode', value: (r: Employee) => r.code }, { header: 'Nama', value: (r) => r.full_name, width: 26 },
    { header: 'NIK', value: (r) => r.nik }, { header: 'NPWP', value: (r) => r.npwp }, { header: 'PTKP', value: (r) => r.ptkp },
    { header: 'Jabatan', value: (r) => r.position }, { header: 'Departemen', value: (r) => r.department },
    { header: 'Jenis', value: (r) => EMPLOYMENT[r.employment_type] }, { header: 'Masuk', value: (r) => r.join_date, type: 'date' },
    { header: 'Kontrak berakhir', value: (r) => r.contract_end, type: 'date' }, { header: 'Keluar', value: (r) => r.end_date, type: 'date' },
    { header: 'Gaji pokok', value: (r) => r.basic_salary, type: 'money' }, { header: 'Tunjangan tetap', value: (r) => r.fixed_allowance, type: 'money' },
    { header: 'HP', value: (r) => r.phone }, { header: 'Bank', value: (r) => r.bank_name }, { header: 'No. rekening', value: (r) => r.bank_account },
  ], shown, 'Data karyawan', { totals: false })

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Karyawan" subtitle="Data karyawan, kontrak, gaji, BPJS dan rekening."
        actions={<button className="btn btn-primary" onClick={() => setEdit({ ...BLANK })}><Plus size={16} />Tambah karyawan</button>} />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari nama, kode, jabatan, NIK…" shown={shown.length} total={rows.length} onExport={exportXls}>
        <div className="flex gap-1">
          {(['aktif', 'nonaktif', 'semua'] as const).map((s) => (
            <button key={s} className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${show === s ? 'bg-ink text-white' : 'bg-white text-slate-600 shadow-sm'}`} onClick={() => setShow(s)}>{s}</button>
          ))}
        </div>
      </ListToolbar>
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr>
            <th className="th">Karyawan</th><th className="th">Jabatan</th><th className="th">Jenis</th><th className="th">Masuk</th>
            <th className="th text-right">Gaji pokok</th><th className="th">Akun ERP</th><th className="th"></th>
          </tr></thead>
          <tbody>
            {shown.map((r) => {
              const left = daysTo(r.contract_end)
              return (
                <tr key={r.id} className="cursor-pointer border-b border-slate-50 hover:bg-slate-50" onClick={() => setEdit(r)}>
                  <td className="td">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-20 text-sm font-semibold text-brand">{r.full_name.slice(0, 1).toUpperCase()}</span>
                      <div><div className="font-medium">{r.full_name}</div><div className="text-xs text-slate-500">{r.code}{r.phone ? ` · ${r.phone}` : ''}</div></div>
                    </div>
                  </td>
                  <td className="td">{r.position ?? '–'}<div className="text-xs text-slate-500">{r.department}</div></td>
                  <td className="td">
                    <Badge cls={r.is_active ? 'bg-slate-100 text-slate-700' : 'bg-rose-100 text-rose-700'}>{r.is_active ? EMPLOYMENT[r.employment_type] : 'Keluar'}</Badge>
                    {r.is_active && left !== null && left <= 30 && <div className={`mt-1 text-xs ${left < 0 ? 'text-rose-600' : 'text-amber-600'}`}>{left < 0 ? 'Kontrak habis' : `Kontrak habis ${left} hari lagi`}</div>}
                  </td>
                  <td className="td">{tanggal(r.join_date)}</td>
                  <td className="td text-right tabular-nums">{rupiah(r.basic_salary)}{r.employment_type === 'harian' && <span className="text-xs text-slate-500"> /hari</span>}</td>
                  <td className="td">{r.app_user_id ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><UserCheck size={14} />{userName(r.app_user_id)}</span> : <span className="text-xs text-slate-400">–</span>}</td>
                  <td className="td text-right"><Pencil size={15} className="inline text-slate-400" /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {loaded && shown.length === 0 && <Empty>{rows.length ? 'Tidak ada yang cocok.' : 'Belum ada karyawan. Klik "Tambah karyawan".'}</Empty>}
      </div>
      <EmployeeForm value={edit} users={users} staff={staff} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />
    </OwnerOnly>
  )
}
