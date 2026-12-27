import { useCallback, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { loadStages } from '../../lib/stages'
import { ErrorBox } from '../../components/ui'
import { errMsg, STAGE_COLORS, type Stage } from '../../lib/format'

// colour choices for a stage, brand palette first
const ColorOptions = () => (
  <>
    <optgroup label="Warna brand">{Object.entries(STAGE_COLORS).filter(([, c]) => c.group === 'brand').map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</optgroup>
    <optgroup label="Warna tambahan">{Object.entries(STAGE_COLORS).filter(([, c]) => c.group === 'extra').map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</optgroup>
  </>
)

type Row = Stage & { kind: 'lead' | 'wo' }
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'tahap'

function StageList({ kind, title, desc }: { kind: 'lead' | 'wo'; title: string; desc: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [usage, setUsage] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [nw, setNw] = useState({ label: '', color: 'biru-muda', n: '' })

  const load = useCallback(async () => {
    const [{ data }, { data: used }] = await Promise.all([
      supabase.from('workflow_stages').select('*').eq('kind', kind).order('sort_order'),
      supabase.from(kind === 'lead' ? 'leads' : 'work_orders').select('stage'),
    ])
    setRows((data as Row[]) ?? [])
    const u: Record<string, number> = {}
    for (const r of (used as { stage: string }[]) ?? []) u[r.stage] = (u[r.stage] ?? 0) + 1
    setUsage(u)
  }, [kind])
  useEffect(() => { load() }, [load])

  const run = async (fn: () => PromiseLike<{ error: unknown }>) => {
    setBusy(true); setError(null)
    const { error } = await fn()
    setBusy(false)
    if (error) setError(errMsg(error))
    await load(); await loadStages(true)
  }
  const patch = (r: Row, p: Partial<Row>) => run(() => supabase.from('workflow_stages').update(p).eq('kind', kind).eq('key', r.key))
  const setLocal = (r: Row, p: Partial<Row>) => setRows(rows.map((x) => (x.key === r.key ? { ...x, ...p } : x)))

  // only custom stages move, and only among themselves (first and last system stages stay in place)
  const movable = rows.filter((r) => !r.is_system)
  const renumber = (list: Row[]) => run(async () => {
    for (const [i, r] of list.entries()) {
      const { error } = await supabase.from('workflow_stages').update({ sort_order: 20 + i * 5 }).eq('kind', kind).eq('key', r.key)
      if (error) return { error }
    }
    return { error: null }
  })
  const move = (r: Row, d: -1 | 1) => {
    const list = [...movable]
    const i = list.findIndex((x) => x.key === r.key)
    const j = i + d
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    renumber(list)
  }
  const add = () => run(async () => {
    const label = nw.label.trim()
    const key = `${slug(label)}_${Math.random().toString(36).slice(2, 6)}`
    const sort = 20 + movable.length * 5
    if (sort >= 90) return { error: { message: 'Maksimal 14 tahapan tambahan.' } }
    const n = nw.n === '' ? null : Number(nw.n)
    const r = await supabase.from('workflow_stages').insert({
      kind, key, label, color: nw.color, sort_order: sort,
      sla_days: kind === 'lead' ? n : null, progress: kind === 'wo' ? Math.min(Math.max(n ?? 50, 0), 99) : null,
    })
    if (!r.error) setNw({ label: '', color: 'biru-muda', n: '' })
    return r
  })
  const remove = (r: Row) => {
    if (usage[r.key]) return setError(`Tahap "${r.label}" masih dipakai ${usage[r.key]} ${kind === 'lead' ? 'lead' : 'WO'}. Pindahkan dulu ke tahap lain.`)
    if (confirm(`Hapus tahap "${r.label}"?`)) run(() => supabase.from('workflow_stages').delete().eq('kind', kind).eq('key', r.key))
  }

  return (
    <section className="card mb-6 overflow-hidden">
      <div className="p-6 pb-3">
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-1 text-xs text-slate-500">{desc}</p>
      </div>
      <div className="px-6"><ErrorBox error={error} /></div>
      <table className="w-full">
        <thead className="bg-slate-50"><tr>
          <th className="th w-20">Urutan</th><th className="th">Nama tahapan</th><th className="th">Keterangan</th><th className="th w-48">Warna</th>
          <th className="th w-32 text-right">{kind === 'lead' ? 'SLA (hari)' : 'Progres (%)'}</th><th className="th w-20 text-right">Dipakai</th><th className="th w-12" />
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => {
            const mi = movable.findIndex((x) => x.key === r.key)
            return (
              <tr key={r.key}>
                <td className="td">
                  {r.is_system ? <span className="flex items-center gap-1 text-xs text-slate-400" title="Tahap sistem: bisa diganti nama, tidak bisa dipindah atau dihapus"><Lock size={13} />sistem</span> : (
                    <span className="flex gap-1">
                      <button className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-ink disabled:opacity-30" disabled={busy || mi === 0} onClick={() => move(r, -1)} aria-label="Naik"><ArrowUp size={14} /></button>
                      <button className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-ink disabled:opacity-30" disabled={busy || mi === movable.length - 1} onClick={() => move(r, 1)} aria-label="Turun"><ArrowDown size={14} /></button>
                    </span>
                  )}
                </td>
                <td className="td"><input className="input py-1.5" value={r.label} onChange={(e) => setLocal(r, { label: e.target.value })} onBlur={(e) => e.target.value.trim() && patch(r, { label: e.target.value.trim() })} /></td>
                <td className="td"><input className="input py-1.5" value={r.hint ?? ''} placeholder="kapan tahap ini dipakai" onChange={(e) => setLocal(r, { hint: e.target.value })} onBlur={(e) => patch(r, { hint: e.target.value.trim() || null })} /></td>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <span className={`h-4 w-4 shrink-0 rounded-full ${STAGE_COLORS[r.color]?.cls ?? ''}`} />
                    <select className="input w-36 py-1.5" value={r.color} onChange={(e) => patch(r, { color: e.target.value })}>
                      <ColorOptions />
                    </select>
                  </div>
                </td>
                <td className="td text-right">
                  {kind === 'lead'
                    ? (r.key === 'won' || r.key === 'lost' ? <span className="text-xs text-slate-400">-</span> : (
                      <input className="input w-24 py-1.5 text-right" type="number" min="0" placeholder="tanpa" value={r.sla_days ?? ''}
                        onChange={(e) => setLocal(r, { sla_days: e.target.value === '' ? null : Number(e.target.value) })}
                        onBlur={(e) => patch(r, { sla_days: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} />))
                    : (r.is_system ? <span className="text-sm">{r.progress}%</span> : (
                      <input className="input w-24 py-1.5 text-right" type="number" min="0" max="99" value={r.progress ?? ''}
                        onChange={(e) => setLocal(r, { progress: Number(e.target.value) })}
                        onBlur={(e) => patch(r, { progress: Math.min(Math.max(Number(e.target.value) || 0, 0), 99) })} />))}
                </td>
                <td className="td text-right text-sm">{usage[r.key] ?? 0}</td>
                <td className="td">{!r.is_system && <button className="text-slate-400 hover:text-ink" aria-label="Hapus" onClick={() => remove(r)}><Trash2 size={15} /></button>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 bg-slate-50 p-4">
        <div className="min-w-56 flex-1"><label className="label">Tahapan baru</label><input className="input" placeholder={kind === 'lead' ? 'mis. Kirim mockup' : 'mis. Quality control'} value={nw.label} onChange={(e) => setNw({ ...nw, label: e.target.value })} /></div>
        <div><label className="label">Warna</label><select className="input" value={nw.color} onChange={(e) => setNw({ ...nw, color: e.target.value })}><ColorOptions /></select></div>
        <div className="w-32"><label className="label">{kind === 'lead' ? 'SLA (hari)' : 'Progres (%)'}</label><input className="input" type="number" min="0" value={nw.n} onChange={(e) => setNw({ ...nw, n: e.target.value })} /></div>
        <button className="btn btn-primary" disabled={busy || !nw.label.trim()} onClick={add}><Plus size={16} />Tambah</button>
      </div>
      <p className="px-6 pb-4 pt-2 text-xs text-slate-500">Tahapan tambahan ditempatkan sebelum tahap akhir ({kind === 'lead' ? 'Won / Lost' : 'Selesai'}). Perubahan langsung tersimpan.</p>
    </section>
  )
}

export default function StagesTab() {
  return (
    <div>
      <StageList kind="lead" title="Tahapan Lead (CRM)"
        desc="Kolom papan Lead. SLA = berapa hari maksimal lead boleh berada di tahap ini sebelum ditandai Lewat SLA (kosong = tanpa batas). Lead Baru, Won dan Lost adalah tahap sistem: Won otomatis saat quotation diterima." />
      <StageList kind="wo" title="Tahapan Work Order"
        desc="Kolom papan Work Order. Progres = perkiraan persen pekerjaan yang sudah selesai saat WO di tahap ini; dipakai menghitung sisa beban di Kapasitas. Siap Produksi, Produksi, QC & Packing dan Produk Jadi adalah tahap sistem (alur Enrico): WO keluar dari Siap Produksi hanya bila Sales Order sudah diizinkan produksi, dan Produk Jadi hanya lewat QC yang lolos. Tahap tambahan bisa disisipkan di antara Produksi dan QC." />
    </div>
  )
}
