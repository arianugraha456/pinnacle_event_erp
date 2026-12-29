import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth, isOwner } from '../../lib/auth'
import { useMasters, useUsers, type Master } from '../../lib/crm'
import { errMsg } from '../../lib/format'
import { ErrorBox, Field } from '../../components/ui'

const GROUPS = [['segment', 'Customer Segment'], ['channel', 'Channel'], ['method', 'Contact Method']] as const
const PARAMS = [
  ['crm_outbound_daily_target', 'Target Outbound harian (Acquisition + Retention)'],
  ['crm_followup_interval_days', 'Jarak Follow-up (hari)'],
  ['crm_followup_max', 'Maksimal Follow-up per siklus'],
] as const

export default function CrmTab() {
  const { user } = useAuth()
  const owner = isOwner(user)
  const masters = useMasters()
  const { sales } = useUsers()
  const [name, setName] = useState<Record<string, string>>({})
  const [params, setParams] = useState<Record<string, string>>({})
  const [move, setMove] = useState({ from: '', to: '' })
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const loadParams = useCallback(() => {
    supabase.from('app_settings').select('key, value').in('key', PARAMS.map((p) => p[0])).then(({ data }) =>
      setParams(Object.fromEntries((data ?? []).map((r) => [r.key, Number(r.value) ? String(Number(r.value)) : '']))))
  }, [])
  useEffect(loadParams, [loadParams])

  const run = async (q: PromiseLike<{ error: unknown }>) => {
    setError(null); setMsg(null)
    const { error } = await q
    if (error) setError(errMsg(error))
    masters.reload()
    return !error
  }
  const add = async (kind: Master['kind']) => {
    const n = name[kind]?.trim()
    if (!n) return
    if (await run(supabase.from('crm_master').insert({ kind, name: n, sort_order: 50 }))) setName({ ...name, [kind]: '' })
  }
  const remove = async (m: Master) => {
    if (!window.confirm(`Hapus "${m.name}" secara permanen?`)) return
    setError(null)
    const { error } = await supabase.from('crm_master').delete().eq('id', m.id)
    if (error) setError(`"${m.name}" sudah dipakai di data. Nonaktifkan saja supaya riwayat tetap utuh.`)
    masters.reload()
  }
  // 0 = not decided
  const saveParam = (key: string) => run(supabase.from('app_settings').upsert({ key, value: Number(params[key]) || 0, updated_at: new Date().toISOString() }))
  const reassign = async () => {
    if (!window.confirm('Pindahkan semua Account, Opportunity aktif, Outbound berjalan dan tugas ke Sales PIC tujuan?')) return
    setError(null); setMsg(null)
    const { data, error } = await supabase.rpc('crm_reassign', { p_from: move.from, p_to: move.to })
    if (error) setError(errMsg(error)); else setMsg(`${data} data dipindahkan. Riwayat lama tetap atas nama PIC sebelumnya.`)
  }

  return (
    <div>
      <ErrorBox error={error} />
      {!owner && <p className="mb-4 text-sm text-slate-500">Hanya Owner yang bisa mengubah Master Data CRM.</p>}
      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        {GROUPS.map(([kind, label]) => (
          <section key={kind} className="card p-4">
            <h2 className="mb-3 font-semibold">{label}</h2>
            <ul className="divide-y divide-slate-100">
              {masters.rows.filter((m) => m.kind === kind).map((m) => (
                <li key={m.id} className="flex items-center gap-2 py-1.5">
                  <input className={`input py-1 ${m.is_active ? '' : 'opacity-50'}`} aria-label={label} disabled={!owner} defaultValue={m.name}
                    onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== m.name && run(supabase.from('crm_master').update({ name: e.target.value.trim() }).eq('id', m.id))} />
                  {owner && <>
                    <button className="whitespace-nowrap text-xs text-brand" onClick={() => run(supabase.from('crm_master').update({ is_active: !m.is_active }).eq('id', m.id))}>{m.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                    <button className="text-slate-400 hover:text-ink" aria-label={`Hapus ${m.name}`} onClick={() => remove(m)}>✕</button>
                  </>}
                </li>
              ))}
            </ul>
            {owner && (
              <div className="mt-3 flex gap-2">
                <input className="input" placeholder="Tambah…" aria-label={`Tambah ${label}`} value={name[kind] ?? ''} onChange={(e) => setName({ ...name, [kind]: e.target.value })} />
                <button className="btn btn-ghost" onClick={() => add(kind)}>Tambah</button>
              </div>
            )}
          </section>
        ))}
      </div>
      <section className="card mb-6 p-4">
        <h2 className="font-semibold">Parameter Outbound</h2>
        <p className="mb-3 text-xs text-slate-500">Belum ditetapkan perusahaan: kosong berarti tidak dipakai.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {PARAMS.map(([key, label]) => (
            <Field key={key} label={label}>
              <input className="input" type="number" min="0" placeholder="belum ditetapkan" value={params[key] ?? ''} onChange={(e) => setParams({ ...params, [key]: e.target.value })} onBlur={() => saveParam(key)} />
            </Field>
          ))}
        </div>
      </section>
      {owner && (
        <section className="card p-4">
          <h2 className="mb-3 font-semibold">Reassign Sales PIC (massal)</h2>
          {msg && <p className="mb-3 text-sm text-brand">{msg}</p>}
          <div className="flex flex-wrap items-end gap-3">
            {(['from', 'to'] as const).map((k) => (
              <Field key={k} label={k === 'from' ? 'Dari' : 'Ke'}>
                <select className="input" value={move[k]} onChange={(e) => setMove({ ...move, [k]: e.target.value })}>
                  <option value="">Pilih…</option>
                  {sales.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </Field>
            ))}
            <button className="btn btn-primary" disabled={!move.from || !move.to || move.from === move.to} onClick={reassign}>Pindahkan</button>
          </div>
        </section>
      )}
    </div>
  )
}
