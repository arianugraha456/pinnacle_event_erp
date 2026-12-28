import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { ErrorBox, Field } from '../../components/ui'
import { PasswordInput } from '../../components/PasswordInput'
import { errMsg, ROLE_LABEL } from '../../lib/format'

export default function AccountTab() {
  const { user, session, refresh } = useAuth()
  const [p, setP] = useState({ full_name: user?.full_name ?? '', phone: user?.phone ?? '' })
  const [pw, setPw] = useState({ a: '', b: '' })
  const [msg, setMsg] = useState<{ profile?: string; pw?: string }>({})
  const [error, setError] = useState<string | null>(null)

  const saveProfile = async () => {
    setError(null)
    const { error } = await supabase.rpc('update_my_profile', { p_full_name: p.full_name, p_phone: p.phone })
    if (error) return setError(errMsg(error))
    setMsg({ profile: 'Profil tersimpan.' }); refresh()
  }
  const savePw = async () => {
    setError(null)
    if (pw.a.length < 8) return setError('Password minimal 8 karakter.')
    if (pw.a !== pw.b) return setError('Konfirmasi password tidak sama.')
    const { error } = await supabase.auth.updateUser({ password: pw.a })
    if (error) return setError(errMsg(error))
    setPw({ a: '', b: '' }); setMsg({ pw: 'Password diganti. Gunakan password baru saat login berikutnya.' })
  }

  return (
    <div>
    <ErrorBox error={error} />
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="card space-y-4 p-6">
        <h2 className="font-semibold">Profil</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-sm">
          <div><div className="label">Email login</div>{session?.user.email}</div>
          <div><div className="label">Peran</div>{ROLE_LABEL[user?.role ?? '']}</div>
        </div>
        <Field label="Nama lengkap"><input className="input" value={p.full_name} onChange={(e) => setP({ ...p, full_name: e.target.value })} /></Field>
        <Field label="No. WhatsApp"><input className="input" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} /></Field>
        <div className="flex items-center justify-between"><span className="text-xs text-slate-500">{msg.profile}</span>
          <button className="btn btn-primary" disabled={!p.full_name.trim()} onClick={saveProfile}>Simpan profil</button></div>
        <p className="text-xs text-slate-400">Peran dan status akun hanya bisa diubah oleh Owner.</p>
      </div>
      <div className="card space-y-4 p-6">
        <h2 className="font-semibold">Ganti password</h2>
        <Field label="Password baru (min. 8 karakter)"><PasswordInput autoComplete="new-password" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} /></Field>
        <Field label="Ulangi password baru"><PasswordInput autoComplete="new-password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} /></Field>
        <div className="flex items-center justify-between"><span className="text-xs text-slate-500">{msg.pw}</span>
          <button className="btn btn-primary" disabled={!pw.a || !pw.b} onClick={savePw}>Ganti password</button></div>
      </div>
    </div>
    </div>
  )
}
