import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'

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
      <div className="relative hidden flex-col justify-between overflow-hidden bg-ink p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" className="h-10 w-10" alt="" />
          <span className="text-lg font-semibold">Pinnacle Event</span>
        </div>
        <div>
          <h1 className="text-4xl font-semibold leading-tight">
            Lead sampai invoice,<br />
            <span className="text-lime">dalam satu tempat.</span>
          </h1>
          <p className="mt-4 max-w-md text-white/60">
            ERP untuk lanyard, gelang, dan merchandise event: CRM, quotation, sales order, dan invoice DP otomatis.
          </p>
        </div>
        <div className="absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-brand/40 blur-3xl" />
        <p className="text-xs text-white/40">© {new Date().getFullYear()} Pinnacle Event</p>
      </div>
      <div className="flex items-center justify-center p-8">
        <form onSubmit={submit} className="w-full max-w-sm">
          <h2 className="text-2xl font-semibold">Masuk</h2>
          <p className="mb-8 mt-1 text-sm text-slate-500">Gunakan akun yang didaftarkan oleh Owner.</p>
          {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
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
