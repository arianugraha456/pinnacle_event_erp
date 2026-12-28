import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, Crown, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { Badge, ErrorBox, Field } from '../../components/ui'
import { PermMatrix } from '../../components/PermMatrix'
import { errMsg } from '../../lib/format'
import { permSummary, type AccessRole, type Perms } from '../../lib/access'

interface Member { id: string; full_name: string; access_role_id: string | null; role: string; is_active: boolean }
type Draft = { id?: string; name: string; description: string; base_role: 'sales' | 'production'; perms: Perms; is_system?: boolean }
const BLANK: Draft = { name: '', description: '', base_role: 'sales', perms: {} }

export default function RolesTab() {
  const { refresh } = useAuth()
  const [roles, setRoles] = useState<AccessRole[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [sel, setSel] = useState<string | 'new' | null>(null)
  const [d, setD] = useState<Draft>(BLANK)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (pick?: string) => {
    const [{ data, error }, { data: m }] = await Promise.all([
      supabase.from('access_roles').select('*').order('is_system', { ascending: false }).order('name'),
      supabase.from('app_users').select('id, full_name, access_role_id, role, is_active').order('full_name'),
    ])
    if (error) return setError(errMsg(error))
    const list = (data as AccessRole[]) ?? []
    setRoles(list); setMembers((m as Member[]) ?? [])
    const target = list.find((r) => r.id === (pick ?? sel)) ?? list[0]
    if (target && pick !== 'new') { setSel(target.id); setD({ ...target, description: target.description ?? '' }); setDirty(false) }
  }, [sel])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (r: AccessRole | 'new', copyFrom?: AccessRole) => {
    if (dirty && !confirm('Perubahan pada peran ini belum disimpan. Lanjut tanpa menyimpan?')) return
    setError(null); setSaved(false); setDirty(false)
    if (r === 'new') { setSel('new'); setD(copyFrom ? { name: `${copyFrom.name} (salinan)`, description: copyFrom.description ?? '', base_role: copyFrom.base_role, perms: { ...copyFrom.perms } } : BLANK) }
    else { setSel(r.id); setD({ ...r, description: r.description ?? '' }) }
  }
  const change = (p: Partial<Draft>) => { setD({ ...d, ...p }); setDirty(true); setSaved(false) }

  const save = async () => {
    if (!d.name.trim()) return setError('Nama peran wajib diisi.')
    setBusy(true); setError(null)
    const row = { name: d.name.trim(), description: d.description.trim() || null, base_role: d.base_role, perms: d.perms }
    const res = d.id
      ? await supabase.from('access_roles').update(row).eq('id', d.id).select('id').single()
      : await supabase.from('access_roles').insert(row).select('id').single()
    setBusy(false)
    if (res.error) return setError(/duplicate|unique/i.test(res.error.message) ? 'Nama peran sudah dipakai.' : errMsg(res.error))
    setSaved(true); setDirty(false)
    await load((res.data as { id: string }).id)
    refresh()
  }
  const remove = async () => {
    if (!d.id) return
    const used = members.filter((m) => m.access_role_id === d.id)
    if (used.length) return setError(`Peran ini masih dipakai ${used.length} orang (${used.map((m) => m.full_name).join(', ')}). Pindahkan mereka ke peran lain dulu di menu Pengguna.`)
    if (!confirm(`Hapus peran "${d.name}"?`)) return
    const { error } = await supabase.from('access_roles').delete().eq('id', d.id)
    if (error) return setError(errMsg(error))
    setDirty(false); setSel(null); load()
  }

  const count = useMemo(() => Object.fromEntries(roles.map((r) => [r.id, members.filter((m) => m.access_role_id === r.id && m.is_active).length])), [roles, members])
  const owners = members.filter((m) => m.role === 'owner' && m.is_active)
  const inRole = d.id ? members.filter((m) => m.access_role_id === d.id) : []

  return (
    <div className="grid gap-6 xl:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-2">
        <div className="card flex items-start gap-3 p-4">
          <Crown size={18} className="mt-0.5 shrink-0 text-brand" />
          <div className="min-w-0"><div className="text-sm font-semibold">Owner</div>
            <div className="text-xs text-slate-500">Selalu punya semua akses dan satu-satunya yang mengatur peran. {owners.length} orang.</div></div>
        </div>
        {roles.map((r) => (
          <button key={r.id} onClick={() => open(r)}
            className={`card block w-full p-4 text-left transition hover:border-brand ${sel === r.id ? 'border-brand ring-2 ring-brand/15' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold">{r.name}</span>
              <span className="flex-none text-xs text-slate-500">{count[r.id] ?? 0} orang</span>
            </div>
            <div className="mt-1 line-clamp-2 text-xs text-slate-500">{permSummary(r.perms, 3)}</div>
            {r.is_system && <Badge cls="mt-2 bg-slate-100 text-slate-500">Bawaan</Badge>}
          </button>
        ))}
        <button className="btn btn-ghost w-full" onClick={() => open('new')}><Plus size={16} />Peran baru</button>
      </aside>

      <section className="card min-w-0 p-6">
        {!sel ? <p className="text-sm text-slate-500">Pilih peran di kiri, atau buat peran baru.</p> : (
          <>
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} className="text-brand" />{sel === 'new' ? 'Peran baru' : d.name || 'Peran'}</h2>
                <p className="mt-1 max-w-xl text-xs text-slate-500">Atur menu yang boleh dibuka dan apa yang boleh dilakukan. <b>Lihat</b> = membaca saja, <b>Ubah</b> = menambah & mengubah, <b>Penuh</b> = juga menghapus & tindakan khusus. Aturan ini dijaga oleh database, bukan hanya menyembunyikan menu.</p>
              </div>
              <div className="flex gap-2">
                {d.id && <button className="btn btn-ghost" title="Buat peran baru dari salinan ini" onClick={() => open('new', roles.find((r) => r.id === d.id))}><Copy size={15} />Duplikat</button>}
                {d.id && !d.is_system && <button className="btn btn-ghost text-red-600" onClick={remove}><Trash2 size={15} />Hapus</button>}
              </div>
            </div>
            <ErrorBox error={error} />
            <div className="mb-5 grid gap-4 sm:grid-cols-2">
              <Field label="Nama peran *"><input className="input" value={d.name} maxLength={60} placeholder="mis. Admin Keuangan, Gudang, Desainer" onChange={(e) => change({ name: e.target.value })} /></Field>
              <Field label="Jenis dasar">
                <select className="input" value={d.base_role} disabled={d.is_system} onChange={(e) => change({ base_role: e.target.value as Draft['base_role'] })}>
                  <option value="sales">Sales (tim penjualan)</option><option value="production">Produksi (tim produksi)</option>
                </select>
                <span className="mt-1 block text-xs text-slate-400">Dipakai untuk isi Panduan dan daftar tim. Hak akses tetap mengikuti pilihan di bawah.</span>
              </Field>
              <Field label="Keterangan" className="sm:col-span-2"><input className="input" value={d.description} placeholder="Untuk siapa peran ini" onChange={(e) => change({ description: e.target.value })} /></Field>
            </div>
            <PermMatrix perms={d.perms} onChange={(p) => change({ perms: p })} />
            {inRole.length > 0 && <p className="mt-4 text-xs text-slate-500">Dipakai oleh: {inRole.map((m) => m.full_name).join(', ')}. Perubahan berlaku saat mereka membuka ulang halaman.</p>}
            <div className="sticky bottom-0 -mx-6 -mb-6 mt-6 flex items-center justify-end gap-3 rounded-b-2xl border-t border-slate-100 bg-white/95 px-6 py-4 backdrop-blur">
              {saved && <span className="text-xs text-slate-500">Tersimpan ✓</span>}
              {dirty && <span className="text-xs text-slate-500">Belum disimpan</span>}
              <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Menyimpan…' : sel === 'new' ? 'Buat peran' : 'Simpan'}</button>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
