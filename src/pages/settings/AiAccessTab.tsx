import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { OAuthGrant } from '@supabase/auth-js'
import { Bot, Check, Copy, Eye, ShieldCheck, Unplug } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ErrorBox } from '../../components/ui'
import { tanggalJam } from '../../lib/format'

// Owner: connect an AI app (Claude, …) to the ERP with view-only access through the erp-mcp Edge Function.
// Login and consent run on Supabase Auth's OAuth 2.1 server; this tab lists and revokes the apps that were allowed.
export const MCP_URL = `${(import.meta.env.VITE_SUPABASE_URL as string).replace(/\/$/, '')}/functions/v1/erp-mcp`

export default function AiAccessTab() {
  const [grants, setGrants] = useState<OAuthGrant[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = async () => {
    const { data, error } = await supabase.auth.oauth.listGrants()
    if (error) { setGrants([]); setError(`Daftar aplikasi belum bisa dibaca (${error.message}). Pastikan OAuth Server sudah diaktifkan oleh penyedia ERP.`) }
    else setGrants(data ?? [])
  }
  useEffect(() => { load() }, [])

  const copy = async () => { await navigator.clipboard.writeText(MCP_URL); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  const revoke = async (g: OAuthGrant) => {
    if (!confirm(`Cabut akses ${g.client.name}? Aplikasi itu langsung tidak bisa membaca data ERP lagi sampai disambungkan ulang.`)) return
    setBusy(g.client.id); setError(null)
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: g.client.id })
    setBusy(null)
    if (error) return setError(error.message)
    load()
  }

  return (
    <div className="space-y-5">
      <ErrorBox error={error} />
      <div className="card p-5">
        <div className="mb-2 flex items-center gap-2 font-semibold"><Bot size={18} className="text-brand" />Sambungkan aplikasi AI ke data ERP</div>
        <p className="mb-4 text-sm text-slate-500">
          Dengan ini Anda bisa bertanya ke AI, misalnya “berapa piutang yang lewat jatuh tempo?” atau “produk apa yang paling laku bulan ini?”,
          dan AI menjawab langsung dari data ERP.
        </p>
        <ul className="mb-4 space-y-2 text-sm">
          <li className="flex gap-2"><Eye size={16} className="mt-0.5 shrink-0 text-brand" /><span><b>Lihat saja.</b> AI hanya bisa membaca. Database menolak setiap perintah tambah, ubah atau hapus.</span></li>
          <li className="flex gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" /><span>Hanya akun Owner yang bisa menyambungkan. Data SDM/gaji, WhatsApp dan password tidak ikut. Setiap pemakaian tercatat di <Link className="font-semibold text-brand" to="/pengaturan/riwayat">Riwayat Aktivitas</Link> (aksi “Dibaca AI”).</span></li>
        </ul>
        <div className="mb-1 text-xs font-semibold text-slate-500">Alamat konektor (URL MCP)</div>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-slate-50 px-3 py-2 text-xs">{MCP_URL}</code>
          <button className="btn btn-ghost" onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Tersalin' : 'Salin'}</button>
        </div>
      </div>

      <div className="card p-5 text-sm">
        <div className="mb-2 font-semibold">Cara menyambungkan (contoh: Claude)</div>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Di Claude buka <b>Settings → Connectors</b>, klik <b>Add custom connector</b>.</li>
          <li>Isi nama <b>Pinnacle ERP</b> dan tempel alamat konektor di atas, lalu <b>Add</b>.</li>
          <li>Klik <b>Connect</b>. Halaman login ERP terbuka: masuk dengan akun Owner Anda.</li>
          <li>Periksa nama aplikasinya, lalu klik <b>Izinkan lihat saja</b>. Selesai: tanyakan apa saja tentang data bisnis Anda.</li>
        </ol>
        <p className="mt-3 text-xs text-slate-500">Aplikasi AI lain yang mendukung konektor MCP jarak jauh dengan login (OAuth) memakai alamat yang sama. Klik <b>Izinkan</b> hanya bila Anda sendiri yang baru saja memulai penyambungan.</p>
      </div>

      <div className="card p-5">
        <div className="mb-3 font-semibold">Aplikasi yang sudah diizinkan</div>
        {grants === null && <p className="text-sm text-slate-400">Memuat…</p>}
        {grants?.length === 0 && !error && <p className="text-sm text-slate-500">Belum ada aplikasi yang tersambung.</p>}
        <div className="divide-y divide-slate-100">
          {grants?.map((g) => (
            <div key={g.client.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <div className="font-semibold">{g.client.name}</div>
                <div className="text-xs text-slate-500">{g.client.uri ? `${g.client.uri} · ` : ''}diizinkan {tanggalJam(g.granted_at)}</div>
              </div>
              <button className="btn btn-ghost" disabled={busy === g.client.id} onClick={() => revoke(g)}><Unplug size={16} />Cabut akses</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
