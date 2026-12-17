import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Settings2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader } from '../../components/ui'
import { OwnerOnly } from '../../components/Owner'
import { errMsg, rupiah, tanggal } from '../../lib/format'
import { HR_OWNER, HR_SETTINGS, addMonths, loadHrSettings, monthLabel, monthStart, type PayrollRun } from '../../lib/hr'

type RunRow = PayrollRun & { hr_payroll_lines: { net: number; gross: number; pph21: number }[] }

function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [v, setV] = useState<Record<string, string>>({})
  const [orig, setOrig] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    loadHrSettings().then((s) => { const m = Object.fromEntries(Object.entries(s).map(([k, x]) => [k, String(x)])); setV(m); setOrig(m) })
  }, [open])
  const save = async () => {
    setBusy(true)
    for (const { key } of HR_SETTINGS) {
      if (v[key] === orig[key] || v[key] === '' || Number.isNaN(Number(v[key]))) continue
      const { error } = await supabase.from('app_settings').update({ value: Number(v[key]), updated_at: new Date().toISOString() }).eq('key', key)
      if (error) { setBusy(false); return setError(errMsg(error)) }
    }
    setBusy(false); onClose()
  }
  return (
    <Modal title="Pengaturan SDM & payroll" open={open} onClose={onClose} wide>
      <ErrorBox error={error} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {HR_SETTINGS.map((f) => (
          <div key={f.key} className={f.section ? 'contents' : ''}>
            {f.section && <div className="col-span-full mt-1 text-xs font-semibold uppercase tracking-wide text-brand">{f.section}</div>}
            <Field label={f.label}><input className="input" type="number" step={f.step ?? 1} min="0" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} /></Field>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        PPh 21 memakai tarif efektif rata-rata (TER) bulanan PP 58/2023: kategori A (TK/0, TK/1, K/0), B (TK/2, TK/3, K/1, K/2), C (K/3).
        Desember dihitung ulang setahun (Pasal 17, biaya jabatan 5% maks. Rp6 juta, PTKP) dikurangi PPh 21 Januari–November.
        Hari kerja per minggu diatur di Pengaturan → Umum. Periksa tarif dengan konsultan pajak bila ada perubahan aturan.
      </p>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>Simpan</button>
      </div>
    </Modal>
  )
}

export default function Payroll() {
  const nav = useNavigate()
  const [runs, setRuns] = useState<RunRow[]>([])
  const [period, setPeriod] = useState(monthStart())
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    supabase.from('hr_payroll_runs').select('*, hr_payroll_lines(net, gross, pph21)').order('period', { ascending: false })
      .then(({ data }) => { setRuns((data as RunRow[]) ?? []); setLoaded(true) })
  }, [])

  const create = async () => {
    setBusy(true); setError(null)
    const existing = runs.find((r) => r.period === period)
    if (existing) return nav(`/sdm/payroll/${existing.id}`)
    const { data, error } = await supabase.from('hr_payroll_runs').insert({ period }).select('id').single()
    if (error) { setBusy(false); return setError(errMsg(error)) }
    const g = await supabase.rpc('hr_payroll_generate', { p_run: data.id })
    setBusy(false)
    if (g.error) return setError(errMsg(g.error))
    nav(`/sdm/payroll/${data.id}`)
  }
  const months = Array.from({ length: 6 }, (_, i) => addMonths(monthStart(), 1 - i))

  return (
    <OwnerOnly text={HR_OWNER}>
      <PageHeader title="Payroll" subtitle="Gaji bulanan dari data karyawan, absensi, lembur dan kasbon, lengkap dengan BPJS, PPh 21, slip gaji dan jurnal."
        actions={<button className="btn btn-ghost" onClick={() => setSettings(true)}><Settings2 size={16} />Pengaturan</button>} />
      <div className="card mb-5 flex flex-wrap items-end gap-3 p-4">
        <Field label="Periode gaji">
          <select className="input w-52 capitalize" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </Field>
        <button className="btn btn-primary" disabled={busy} onClick={create}><Plus size={16} />{runs.some((r) => r.period === period) ? 'Buka periode' : 'Hitung gaji periode ini'}</button>
        <p className="text-xs text-slate-500">Draft bisa dihitung ulang kapan saja. Setelah diposting, jurnal gaji tercatat dan cicilan kasbon terpotong.</p>
      </div>
      <ErrorBox error={error} />
      <div className="card">
        <table className="w-full">
          <thead className="border-b border-slate-100"><tr><th className="th">Periode</th><th className="th">Status</th><th className="th text-right">Karyawan</th><th className="th text-right">Bruto</th><th className="th text-right">PPh 21</th><th className="th text-right">Total transfer</th><th className="th">Dibayar</th></tr></thead>
          <tbody>
            {runs.map((r) => {
              const sum = (k: 'net' | 'gross' | 'pph21') => r.hr_payroll_lines.reduce((t, l) => t + Number(l[k]), 0)
              return (
                <tr key={r.id} className="cursor-pointer border-b border-slate-50 hover:bg-slate-50" onClick={() => nav(`/sdm/payroll/${r.id}`)}>
                  <td className="td font-semibold capitalize">{monthLabel(r.period)}</td>
                  <td className="td"><Badge cls={r.status === 'posted' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}>{r.status === 'posted' ? 'Diposting' : 'Draft'}</Badge></td>
                  <td className="td text-right">{r.hr_payroll_lines.length}</td>
                  <td className="td text-right tabular-nums">{rupiah(sum('gross'))}</td>
                  <td className="td text-right tabular-nums">{rupiah(sum('pph21'))}</td>
                  <td className="td text-right font-semibold tabular-nums">{rupiah(sum('net'))}</td>
                  <td className="td">{r.status === 'posted' ? tanggal(r.pay_date) : '–'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {loaded && runs.length === 0 && <Empty>Belum ada periode gaji. Pilih periode lalu klik "Hitung gaji periode ini".</Empty>}
      </div>
      <SettingsModal open={settings} onClose={() => setSettings(false)} />
    </OwnerOnly>
  )
}
