// Consent page for the Supabase OAuth 2.1 server (Authentication → OAuth Server → Authorization path = /oauth/consent).
// An AI app (Claude, ChatGPT, …) that wants the read-only ERP MCP sends the Owner here to allow or refuse it.
import { useEffect, useState } from 'react'
import type { OAuthAuthorizationDetails } from '@supabase/auth-js'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Bot, Check, Eye, ShieldCheck, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isOwner, useAuth } from '../lib/auth'
import { Logo } from '../components/Logo'
import { AFTER_LOGIN } from '../lib/afterLogin'

export default function OAuthConsent() {
  const { session, user, loading, signOut } = useAuth()
  const [params] = useSearchParams()
  const id = params.get('authorization_id') ?? ''
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!session || !id) return
    sessionStorage.removeItem(AFTER_LOGIN)
    supabase.auth.oauth.getAuthorizationDetails(id).then(({ data, error }) => {
      if (error) return setError(error.message)
      if (data && 'redirect_url' in data) { window.location.href = data.redirect_url; return }
      setDetails(data)
    })
  }, [session, id])

  if (loading) return <div className="flex h-full items-center justify-center text-sm text-slate-400">Memuat…</div>
  if (!session) {
    sessionStorage.setItem(AFTER_LOGIN, `/oauth/consent?${params.toString()}`)
    return <Navigate to="/login" replace />
  }

  const decide = async (allow: boolean) => {
    setBusy(true); setError(null)
    const { data, error } = allow
      ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true })
    if (error || !data?.redirect_url) { setBusy(false); return setError(error?.message ?? 'Gagal memproses persetujuan') }
    window.location.href = data.redirect_url
  }

  const name = details?.client.name || 'Aplikasi AI'
  const site = details?.client.uri
  const host = (() => { try { return details ? new URL(details.redirect_uri).host : '' } catch { return details?.redirect_uri ?? '' } })()
  const owner = isOwner(user)

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-50 p-4">
      <div className="card w-full max-w-md p-6">
        <div className="mb-5 flex items-center justify-between gap-3"><span className="flex items-center gap-2 font-semibold"><Logo variant="mark" className="h-8 w-8" />Pinnacle Event ERP</span><span className="text-sm text-slate-500">Izin akses AI</span></div>
        {!id && <p className="text-sm">Tautan persetujuan tidak lengkap. Ulangi proses menyambungkan dari aplikasi AI Anda.</p>}
        {error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        {id && !owner && (
          <div className="space-y-3 text-sm">
            <p>Akses AI ke data ERP hanya bisa diberikan oleh akun <b>Owner</b>. Anda masuk sebagai {user?.full_name ?? session.user.email}.</p>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost" disabled={busy} onClick={() => decide(false)}><X size={16} />Tolak</button>
              <button className="btn btn-ghost" onClick={() => { sessionStorage.setItem(AFTER_LOGIN, `/oauth/consent?${params.toString()}`); signOut() }}>Masuk dengan akun lain</button>
            </div>
          </div>
        )}
        {id && owner && !details && !error && <p className="text-sm text-slate-400">Memuat permintaan…</p>}
        {id && owner && details && (
          <div className="space-y-4 text-sm">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-brand-20 p-2 text-brand"><Bot size={20} /></div>
              <div>
                <div className="text-base font-semibold">{name}</div>
                <div className="text-slate-500">ingin membaca data Pinnacle Event ERP atas nama {user?.full_name}.</div>
                {site && <div className="text-xs text-slate-400">{site}</div>}
              </div>
            </div>
            <ul className="space-y-2 rounded-lg bg-slate-50 p-3">
              <li className="flex gap-2"><Eye size={16} className="mt-0.5 shrink-0 text-brand" /><span><b>Lihat saja.</b> Aplikasi bisa membaca data CRM, penjualan, produksi, pembelian, stok dan keuangan. Tidak bisa menambah, mengubah atau menghapus apa pun.</span></li>
              <li className="flex gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" /><span>Data SDM/gaji, WhatsApp dan password tidak termasuk. Setiap pemakaian tercatat di Pengaturan → Riwayat Aktivitas.</span></li>
            </ul>
            <p className="text-xs text-slate-500">Hasil akan dikirim ke <b>{host}</b>. Izinkan hanya bila Anda sendiri yang baru saja menyambungkan aplikasi ini.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn btn-ghost" disabled={busy} onClick={() => decide(false)}><X size={16} />Tolak</button>
              <button className="btn btn-primary" disabled={busy} onClick={() => decide(true)}><Check size={16} />Izinkan lihat saja</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
