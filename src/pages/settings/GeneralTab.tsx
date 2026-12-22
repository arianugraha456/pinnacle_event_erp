import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ErrorBox, Field } from '../../components/ui'
import { errMsg } from '../../lib/format'

// Business rules stored in app_settings (numeric values).
const FIELDS = [
  { section: 'Penjualan & invoice' },
  { key: 'dp_percent', label: 'Persentase DP default (%)', hint: 'Isian awal untuk quotation baru. DP tetap bisa diubah per quotation / SO: persen, nominal, atau tanpa DP.', min: 0, max: 100 },
  { key: 'dp_due_days', label: 'Jatuh tempo invoice DP (hari)', hint: 'Dihitung sejak SO dibuat.', min: 0, max: 365 },
  { key: 'pelunasan_due_days', label: 'Jatuh tempo invoice pelunasan (hari)', hint: 'Dihitung sejak invoice pelunasan terbit.', min: 0, max: 365 },
  { section: 'CRM' },
  { key: 'lead_idle_days', label: 'Lead tanpa update maksimal (hari)', hint: 'Lead terbuka tanpa riwayat baru lebih dari ini ditandai "Tanpa update". Batas SLA per tahap diatur di tab Tahapan.', min: 1, max: 90 },
  { section: 'Produksi' },
  { key: 'work_days_per_week', label: 'Hari kerja per minggu', hint: '5 = Senin–Jumat, 6 = Senin–Sabtu. Dipakai menghitung kapasitas.', min: 5, max: 6 },
] as const

export default function GeneralTab() {
  const [v, setV] = useState<Record<string, string>>({})
  const [orig, setOrig] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = () => supabase.from('app_settings').select('key, value').then(({ data }) => {
    const m = Object.fromEntries((data ?? []).map((r) => [r.key, String(r.value)]))
    setV(m); setOrig(m)
  })
  useEffect(() => { load() }, [])

  const save = async () => {
    setBusy(true); setError(null); setSaved(false)
    for (const f of FIELDS) {
      if (!('key' in f) || v[f.key] === orig[f.key]) continue
      const n = Number(v[f.key])
      if (!Number.isFinite(n) || n < f.min || n > f.max) { setBusy(false); return setError(`${f.label}: isi angka ${f.min}–${f.max}.`) }
      const { error } = await supabase.from('app_settings').update({ value: n, updated_at: new Date().toISOString() }).eq('key', f.key)
      if (error) { setBusy(false); return setError(errMsg(error)) }
    }
    if (v.allow_registration !== orig.allow_registration) {
      const { error } = await supabase.from('app_settings').update({ value: Number(v.allow_registration), updated_at: new Date().toISOString() }).eq('key', 'allow_registration')
      if (error) { setBusy(false); return setError(errMsg(error)) }
    }
    setBusy(false); setSaved(true); load()
  }
  const dirty = Object.keys(v).some((k) => v[k] !== orig[k])

  return (
    <div className="card p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold">Aturan bisnis</h2>
        <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{saved && !dirty ? 'Tersimpan ✓' : 'Simpan'}</button>
      </div>
      <ErrorBox error={error} />
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        {FIELDS.map((f, i) => 'section' in f
          ? <div key={i} className="col-span-full mt-2 text-xs font-semibold uppercase tracking-wide text-brand">{f.section}</div>
          : (
            <Field key={f.key} label={f.label}>
              {f.key === 'work_days_per_week'
                ? <select className="input" value={v[f.key] ?? '6'} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}><option value="5">5 hari (Sen–Jum)</option><option value="6">6 hari (Sen–Sab)</option></select>
                : <input className="input" type="number" min={f.min} max={f.max} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
              <span className="mt-1 block text-xs text-slate-400">{f.hint}</span>
            </Field>
          ))}
        <div className="col-span-full mt-2 text-xs font-semibold uppercase tracking-wide text-brand">Akun</div>
        <label className="col-span-full flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1" checked={v.allow_registration === '1'} onChange={(e) => setV({ ...v, allow_registration: e.target.checked ? '1' : '0' })} />
          <span><b>Buka pendaftaran akun dari halaman login</b><br />
            <span className="text-slate-500">Orang bisa mendaftar sendiri; akunnya baru aktif setelah Anda setujui dan beri peran di tab Pengguna & Akses.</span></span>
        </label>
      </div>
    </div>
  )
}
