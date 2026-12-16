import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Pencil, UserPlus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { Badge, Empty, ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg, ROLE_LABEL } from '../../lib/format'

interface UserRow {
  id: string; auth_user_id: string | null; full_name: string; role: string; is_active: boolean; email: string | null; phone: string | null
  created_at: string; last_sign_in_at: string | null; last_seen_at: string | null
}
interface Req { id: string; email: string; full_name: string | null; phone: string | null; note: string | null; status: string; created_at: string }

const ROLE_DESC: Record<string, string> = {
  owner: 'Semua menu, termasuk keuangan, pembayaran, pengaturan dan pengguna.',
  sales: 'Lead, kontak, quotation, sales order, invoice (lihat). Tidak bisa mencatat pembayaran.',
  production: 'Work order, kapasitas & tim, purchase order, produk & stok.',
}
const when = (d: string | null) => (d ? new Date(d).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-')
const genPass = () => Array.from(crypto.getRandomValues(new Uint8Array(9))).map((b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('') + '!7'

async function callAdmin(body: Record<string, string>) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    // the function answers JSON { error } with a 4xx status
    const ctx = (error as { context?: Response }).context
    try { const j = await ctx?.json(); if (j?.error) return j.error as string } catch { /* ignore */ }
    return errMsg(error)
  }
  return (data as { error?: string })?.error ?? null
}

export default function UsersTab() {
  const { user, refresh } = useAuth()
  const [rows, setRows] = useState<UserRow[]>([])
  const [reqs, setReqs] = useState<Req[]>([])
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [resetFor, setResetFor] = useState<UserRow | null>(null)
  const [approve, setApprove] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const [{ data, error }, { data: r }] = await Promise.all([
      supabase.rpc('admin_users'),
      supabase.from('account_requests').select('*').eq('status', 'pending').order('created_at'),
    ])
    if (error) setError(errMsg(error))
    setRows((data as UserRow[]) ?? [])
    setReqs((r as Req[]) ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  const decide = async (r: Req, ok: boolean) => {
    if (!ok && !confirm(`Tolak pendaftaran ${r.email}?`)) return
    const { error } = await supabase.rpc('decide_account_request', { p_id: r.id, p_approve: ok, p_role: approve[r.id] ?? 'sales', p_full_name: r.full_name })
    setError(error ? errMsg(error) : null); load()
  }

  return (
    <div>
      <ErrorBox error={error} />
      {reqs.length > 0 && (
        <section className="card mb-6 overflow-hidden border-brand">
          <div className="p-6 pb-3"><h2 className="font-semibold">Permintaan pendaftaran ({reqs.length})</h2>
            <p className="mt-1 text-xs text-slate-500">Orang yang mendaftar sendiri dari halaman login. Pilih peran lalu setujui.</p></div>
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {reqs.map((r) => (
                <tr key={r.id}>
                  <td className="td"><div className="font-semibold">{r.full_name || '-'}</div><div className="text-xs text-slate-500">{r.email}{r.phone ? ` · ${r.phone}` : ''}</div></td>
                  <td className="td text-sm text-slate-600">{r.note || '-'}</td>
                  <td className="td text-xs text-slate-500">{when(r.created_at)}</td>
                  <td className="td w-40"><select className="input py-1.5" value={approve[r.id] ?? 'sales'} onChange={(e) => setApprove({ ...approve, [r.id]: e.target.value })}>
                    {Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                  <td className="td w-52 text-right"><button className="btn btn-ghost mr-2 py-1.5" onClick={() => decide(r, false)}>Tolak</button><button className="btn btn-primary py-1.5" onClick={() => decide(r, true)}>Setujui</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between p-6 pb-3">
          <div><h2 className="font-semibold">Pengguna</h2><p className="mt-1 text-xs text-slate-500">Akun yang bisa login ke ERP. Akun tidak dihapus agar riwayatnya tetap utuh; nonaktifkan bila orangnya sudah tidak bekerja.</p></div>
          <button className="btn btn-primary" onClick={() => setCreating(true)}><UserPlus size={16} />Buat akun</button>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">Nama</th><th className="th">Email</th><th className="th">Peran</th><th className="th">Status</th><th className="th">Login terakhir</th><th className="th w-24" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className={r.is_active ? '' : 'text-slate-400'}>
                <td className="td font-semibold">{r.full_name}{r.auth_user_id === user?.auth_user_id && <span className="ml-2 text-xs font-normal text-slate-500">(Anda)</span>}
                  {r.phone && <div className="text-xs font-normal text-slate-500">{r.phone}</div>}</td>
                <td className="td">{r.email ?? '-'}</td>
                <td className="td"><Badge cls={r.role === 'owner' ? 'bg-night text-lime' : r.role === 'sales' ? 'bg-brand-20 text-brand' : 'bg-lime-20 text-ink'}>{ROLE_LABEL[r.role]}</Badge></td>
                <td className="td">{r.is_active ? <Badge cls="bg-lime text-ink">Aktif</Badge> : <Badge cls="bg-slate-100 text-slate-500">Nonaktif</Badge>}</td>
                <td className="td text-sm">{when(r.last_seen_at ?? r.last_sign_in_at)}</td>
                <td className="td text-right">
                  <button className="mr-3 text-slate-400 hover:text-ink" title="Ubah" aria-label="Ubah" onClick={() => setEditing(r)}><Pencil size={15} /></button>
                  {r.auth_user_id && <button className="text-slate-400 hover:text-ink" title="Reset password" aria-label="Reset password" onClick={() => setResetFor(r)}><KeyRound size={15} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>Belum ada pengguna.</Empty>}
        <div className="grid gap-3 border-t border-slate-100 p-6 text-xs text-slate-500 md:grid-cols-3">
          {Object.entries(ROLE_DESC).map(([k, d]) => <div key={k}><b className="text-ink">{ROLE_LABEL[k]}</b>: {d}</div>)}
        </div>
      </section>

      <CreateUser open={creating} onClose={() => setCreating(false)} onDone={() => { setCreating(false); load() }} />
      <EditUser row={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); refresh() }} />
      <ResetPassword row={resetFor} onClose={() => setResetFor(null)} />
    </div>
  )
}

function CreateUser({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: '', email: '', phone: '', role: 'sales', password: genPass() })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true); setError(null)
    const err = await callAdmin({ action: 'create', ...f })
    setBusy(false)
    if (err) return setError(err)
    setDone(`Akun ${f.email} dibuat. Kirim email dan password awal ini ke ${f.full_name}; minta ganti password di Pengaturan → Akun Saya setelah login.`)
  }
  const close = () => { setF({ full_name: '', email: '', phone: '', role: 'sales', password: genPass() }); setDone(null); setError(null); if (done) onDone(); else onClose() }
  return (
    <Modal title="Buat akun pengguna" open={open} onClose={close}>
      {done ? (
        <div>
          <p className="text-sm">{done}</p>
          <div className="mt-4 rounded-xl bg-slate-50 p-4 font-mono text-sm">Email: {f.email}<br />Password: {f.password}</div>
          <div className="mt-6 flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(`Login ERP Pinnacle\nEmail: ${f.email}\nPassword: ${f.password}`)}>Salin</button>
            <button className="btn btn-primary" onClick={close}>Selesai</button>
          </div>
        </div>
      ) : (
        <>
          <ErrorBox error={error} />
          <div className="space-y-4">
            <Field label="Nama lengkap *"><input className="input" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Email login *"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
              <Field label="No. WhatsApp"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            </div>
            <Field label="Peran *">
              <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <span className="mt-1 block text-xs text-slate-400">{ROLE_DESC[f.role]}</span>
            </Field>
            <Field label="Password awal (min. 8 karakter)">
              <div className="flex gap-2"><input className="input font-mono" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
                <button type="button" className="btn btn-ghost whitespace-nowrap" onClick={() => setF({ ...f, password: genPass() })}>Acak</button></div>
            </Field>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={close}>Batal</button>
            <button className="btn btn-primary" disabled={busy || !f.full_name.trim() || !f.email.trim() || f.password.length < 8} onClick={submit}>{busy ? 'Membuat…' : 'Buat akun'}</button>
          </div>
        </>
      )}
    </Modal>
  )
}

function EditUser({ row, onClose, onDone }: { row: UserRow | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: '', phone: '', role: 'sales', is_active: true })
  const [error, setError] = useState<string | null>(null)
  const [last, setLast] = useState<string | null>(null)
  if (row && last !== row.id) { setLast(row.id); setF({ full_name: row.full_name, phone: row.phone ?? '', role: row.role, is_active: row.is_active }); setError(null) }
  if (!row && last) setLast(null)
  const save = async () => {
    const { error } = await supabase.from('app_users').update({ full_name: f.full_name.trim(), phone: f.phone.trim() || null, role: f.role, is_active: f.is_active }).eq('id', row!.id)
    if (error) return setError(errMsg(error))
    onDone()
  }
  return (
    <Modal title="Ubah pengguna" open={!!row} onClose={onClose}>
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Nama lengkap"><input className="input" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="No. WhatsApp"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Peran">
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <span className="mt-1 block text-xs text-slate-400">{ROLE_DESC[f.role]}</span>
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Aktif (bisa login)</label>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={!f.full_name.trim()} onClick={save}>Simpan</button>
      </div>
    </Modal>
  )
}

function ResetPassword({ row, onClose }: { row: UserRow | null; onClose: () => void }) {
  const [pw, setPw] = useState(genPass())
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = () => { setPw(genPass()); setOk(false); setError(null); onClose() }
  const go = async () => {
    setBusy(true); setError(null)
    const err = await callAdmin({ action: 'reset_password', auth_user_id: row!.auth_user_id!, password: pw })
    setBusy(false)
    if (err) setError(err); else setOk(true)
  }
  return (
    <Modal title={`Reset password · ${row?.full_name ?? ''}`} open={!!row} onClose={close}>
      <ErrorBox error={error} />
      {ok ? <p className="text-sm">Password baru untuk <b>{row?.email}</b>: <span className="font-mono">{pw}</span>. Kirimkan ke yang bersangkutan.</p> : (
        <Field label="Password baru (min. 8 karakter)">
          <div className="flex gap-2"><input className="input font-mono" value={pw} onChange={(e) => setPw(e.target.value)} />
            <button type="button" className="btn btn-ghost" onClick={() => setPw(genPass())}>Acak</button></div>
        </Field>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={close}>{ok ? 'Tutup' : 'Batal'}</button>
        {!ok && <button className="btn btn-primary" disabled={busy || pw.length < 8} onClick={go}>Reset password</button>}
      </div>
    </Modal>
  )
}
