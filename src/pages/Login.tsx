import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { isRemembered, setRemember, supabase } from '../lib/supabase'
import { Logo } from '../components/Logo'
import { PasswordInput } from '../components/PasswordInput'
import { Captcha, captchaServer } from '../components/Captcha'

// after this many wrong passwords in a row, the form waits before the next try
const MAX_TRIES = 5
const WAIT_S = 30

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'login' | 'daftar' | 'terkirim'>('login')
  const [open, setOpen] = useState(false)
  const [reg, setReg] = useState({ full_name: '', phone: '', note: '' })
  const [remember, setRememberBox] = useState(isRemembered)
  const [token, setToken] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const [fails, setFails] = useState(0)
  const [waitUntil, setWaitUntil] = useState(0)
  const [tick, setTick] = useState(0)
  const onToken = useCallback((t: string | null) => setToken(t), [])
  const waitLeft = Math.max(0, Math.ceil((waitUntil - tick) / 1000))
  useEffect(() => {
    if (!waitUntil) return
    const t = setInterval(() => { const n = Date.now(); setTick(n); if (n >= waitUntil) { setWaitUntil(0); clearInterval(t) } }, 500)
    return () => clearInterval(t)
  }, [waitUntil])
  const captchaOpts = captchaServer && token ? { captchaToken: token } : {}
  const newCaptcha = () => { setToken(null); setResetKey((k) => k + 1) }
  useEffect(() => { supabase.rpc('registration_open').then(({ data }) => setOpen(!!data)) }, [])

  const register = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 8) return setError('Password minimal 8 karakter.')
    if (!token) return setError('Selesaikan verifikasi captcha dulu.')
    setBusy(true); setError(null)
    const { error } = await supabase.auth.signUp({
      email, password,
      options: { ...captchaOpts, data: { full_name: reg.full_name.trim(), phone: reg.phone.trim(), note: reg.note.trim() } },
    })
    setBusy(false)
    newCaptcha()
    if (error) return setError(/registered|exists/i.test(error.message) ? 'Email ini sudah terdaftar.' : error.message.replace('Database error saving new user', 'Pendaftaran sedang ditutup. Hubungi Owner.'))
    await supabase.auth.signOut()
    setMode('terkirim')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (waitLeft) return
    if (!token) return setError('Selesaikan verifikasi captcha dulu.')
    setBusy(true)
    setError(null)
    setRemember(remember)
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: captchaOpts })
    if (!error) supabase.rpc('log_event', { p_action: 'login' }).then(() => {})
    if (error) {
      const n = fails + 1
      setFails(n)
      if (n >= MAX_TRIES) { setFails(0); setTick(Date.now()); setWaitUntil(Date.now() + WAIT_S * 1000) }
      setError(error.message === 'Invalid login credentials'
        ? (n >= MAX_TRIES ? `Email atau password salah ${MAX_TRIES} kali. Tunggu ${WAIT_S} detik sebelum mencoba lagi.` : 'Email atau password salah.')
        : /captcha/i.test(error.message) ? 'Verifikasi captcha gagal. Ulangi verifikasinya.' : error.message)
      newCaptcha()
    }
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
            Opportunity sampai invoice,<br />dalam satu tempat.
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
          <PasswordInput id="password" className="mb-4" required minLength={mode === 'daftar' ? 8 : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {mode === 'daftar' && <>
            <label className="label" htmlFor="note">Keterangan (mis. posisi / divisi)</label>
            <input id="note" className="input mb-4" value={reg.note} onChange={(e) => setReg({ ...reg, note: e.target.value })} />
          </>}
          <Captcha key={`${mode}-${resetKey}`} onToken={onToken} />
          {mode === 'login' && (
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={remember} onChange={(e) => setRememberBox(e.target.checked)} />
              Ingat saya di perangkat ini
            </label>
          )}
          <button className="btn btn-primary mt-2 w-full" disabled={busy || !!waitLeft}>{busy ? 'Memproses…' : waitLeft ? `Tunggu ${waitLeft} detik` : mode === 'login' ? 'Masuk' : 'Kirim pendaftaran'}</button>
          {mode === 'login' && <p className="mt-4 text-center text-xs text-slate-500">Lupa password? Hubungi Owner untuk direset.</p>}
          {open && (
            <p className="mt-3 text-center text-sm text-slate-500">
              {mode === 'login' ? 'Belum punya akun? ' : 'Sudah punya akun? '}
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => { setError(null); setToken(null); setMode(mode === 'login' ? 'daftar' : 'login') }}>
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
