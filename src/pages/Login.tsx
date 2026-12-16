import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Logo } from '../components/Logo'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'login' | 'daftar' | 'terkirim'>('login')
  const [open, setOpen] = useState(false)
  const [reg, setReg] = useState({ full_name: '', phone: '', note: '' })
  useEffect(() => { supabase.rpc('registration_open').then(({ data }) => setOpen(!!data)) }, [])

  const register = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 8) return setError('Password minimal 8 karakter.')
    setBusy(true); setError(null)
    const { error } = await supabase.auth.signUp({
      email, password,
      options: { data: { full_name: reg.full_name.trim(), phone: reg.phone.trim(), note: reg.note.trim() } },
    })
    setBusy(false)
    if (error) return setError(/registered|exists/i.test(error.message) ? 'Email ini sudah terdaftar.' : error.message.replace('Database error saving new user', 'Pendaftaran sedang ditutup. Hubungi Owner.'))
    await supabase.auth.signOut()
    setMode('terkirim')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) supabase.rpc('log_event', { p_action: 'login' }).then(() => {})
    if (error) setError(error.message === 'Invalid login credentials' ? 'Email atau password salah.' : error.message)
    setBusy(false)
  }

  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="brand-gradient relative hidden flex-col justify-between overflow-hidden p-12 text-white lg:flex">
        <div className="brand-grid pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
        <Logo className="relative h-[126px] w-[150px]" />
        <div className="relative">
          <p className="mb-4 text-sm font-semibold uppercase tracking-wide text-lime">Pinnacle Event ERP</p>
          <h1 className="text-5xl font-semibold leading-[1.1]">
            Lead sampai invoice,<br />dalam satu tempat.
          </h1>
          <p className="mt-6 max-w-md text-white/80">
            CRM, quotation, sales order, dan invoice DP otomatis untuk lanyard, gelang, dan merchandise event.
          </p>
        </div>
        <p className="relative text-xs text-white/60">© {new Date().getFullYear()} Pinnacle Event</p>
      </div>
      <div className="flex items-center justify-center p-8">
        {mode === 'terkirim' ? (
          <div className="w-full max-w-sm">
            <Logo className="mb-10 h-[108px] w-[128px] text-ink lg:hidden" />
            <h2 className="text-2xl font-semibold">Pendaftaran terkirim</h2>
            <p className="mt-2 text-sm text-slate-500">Owner akan memeriksa dan menentukan peran Anda. Bila diminta, konfirmasi juga email Anda. Setelah disetujui, masuk dengan email dan password yang tadi dibuat.</p>
            <button className="btn btn-ghost mt-6 w-full" onClick={() => { setMode('login'); setPassword('') }}>Kembali ke halaman masuk</button>
          </div>
        ) : (
        <form onSubmit={mode === 'login' ? submit : register} className="w-full max-w-sm">
          <Logo className="mb-10 h-[108px] w-[128px] text-ink lg:hidden" />
          <h2 className="text-2xl font-semibold">{mode === 'login' ? 'Masuk' : 'Daftar akun'}</h2>
          <p className="mb-8 mt-1 text-sm text-slate-500">{mode === 'login' ? 'Gunakan akun yang didaftarkan oleh Owner.' : 'Akun baru aktif setelah disetujui Owner.'}</p>
          {error && <div role="alert" className="mb-4 rounded-xl border-l-4 border-lime bg-night px-4 py-3 text-sm text-white">{error}</div>}
          {mode === 'daftar' && <>
            <label className="label" htmlFor="full_name">Nama lengkap</label>
            <input id="full_name" className="input mb-4" required value={reg.full_name} onChange={(e) => setReg({ ...reg, full_name: e.target.value })} />
          </>}
          <label className="label" htmlFor="email">Email</label>
          <input id="email" className="input mb-4" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {mode === 'daftar' && <>
            <label className="label" htmlFor="phone">No. WhatsApp</label>
            <input id="phone" className="input mb-4" value={reg.phone} onChange={(e) => setReg({ ...reg, phone: e.target.value })} />
          </>}
          <label className="label" htmlFor="password">Password{mode === 'daftar' ? ' (min. 8 karakter)' : ''}</label>
          <input id="password" className="input mb-4" type="password" required minLength={mode === 'daftar' ? 8 : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {mode === 'daftar' && <>
            <label className="label" htmlFor="note">Keterangan (mis. posisi / divisi)</label>
            <input id="note" className="input mb-4" value={reg.note} onChange={(e) => setReg({ ...reg, note: e.target.value })} />
          </>}
          <button className="btn btn-primary mt-2 w-full" disabled={busy}>{busy ? 'Memproses…' : mode === 'login' ? 'Masuk' : 'Kirim pendaftaran'}</button>
          {mode === 'login' && <p className="mt-4 text-center text-xs text-slate-500">Lupa password? Hubungi Owner untuk direset.</p>}
          {open && (
            <p className="mt-3 text-center text-sm text-slate-500">
              {mode === 'login' ? 'Belum punya akun? ' : 'Sudah punya akun? '}
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => { setError(null); setMode(mode === 'login' ? 'daftar' : 'login') }}>
                {mode === 'login' ? 'Daftar' : 'Masuk'}
              </button>
            </p>
          )}
        </form>
        )}
      </div>
    </div>
  )
}
