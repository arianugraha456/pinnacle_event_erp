import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Logo } from '../components/Logo'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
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
        <form onSubmit={submit} className="w-full max-w-sm">
          <Logo className="mb-10 h-[108px] w-[128px] text-ink lg:hidden" />
          <h2 className="text-2xl font-semibold">Masuk</h2>
          <p className="mb-8 mt-1 text-sm text-slate-500">Gunakan akun yang didaftarkan oleh Owner.</p>
          {error && <div role="alert" className="mb-4 rounded-xl border-l-4 border-lime bg-ink px-4 py-3 text-sm text-white">{error}</div>}
          <label className="label" htmlFor="email">Email</label>
          <input id="email" className="input mb-4" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="label" htmlFor="password">Password</label>
          <input id="password" className="input mb-6" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button>
        </form>
      </div>
    </div>
  )
}
