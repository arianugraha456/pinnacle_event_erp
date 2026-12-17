import { useState, type FormEvent } from 'react'
import { Pencil, Plus, QrCode, Smartphone, Trash2, Unplug } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg, tanggalJam } from '../../lib/format'
import { ACCOUNT_COLORS, accColor, accountState, live, phoneLabel, type WaAccount } from '../../lib/wa'

const MAX = 3

// Owner: the WhatsApp numbers linked to the ERP (max 3), each scanned once like WhatsApp Web.
export function Numbers({ accounts, reload }: { accounts: WaAccount[]; reload: () => void }) {
  const [edit, setEdit] = useState<Partial<WaAccount> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asked, setAsked] = useState<Record<string, boolean>>({})

  const command = async (a: WaAccount, cmd: 'connect' | 'logout' | 'remove') => {
    if (cmd === 'logout' && !confirm(`Putuskan ${a.label}? Semua chat nomor ini ikut hilang dari ERP. Untuk menyambung lagi perlu scan QR baru.`)) return
    if (cmd === 'remove' && !confirm(`Hapus ${a.label} dari ERP? Nomor diputus dan semua chat-nya dihapus.`)) return
    const { error } = await supabase.rpc('wa_account_command', { p_id: a.id, p_command: cmd })
    setError(error ? errMsg(error) : null)
    if (cmd === 'connect') { setAsked((s) => ({ ...s, [a.id]: true })); setTimeout(() => setAsked((s) => ({ ...s, [a.id]: false })), 60_000) }
    reload()
  }

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {accounts.map((a) => {
          const st = accountState(a)
          const c = accColor(a)
          const waiting = asked[a.id] && a.status === 'logged_out'
          return (
            <div key={a.id} className="card overflow-hidden">
              <div className={`h-1.5 ${c.dot}`} />
              <div className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${c.chip}`}><Smartphone size={20} /></span>
                    <div>
                      <div className="font-semibold">{a.label}</div>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500"><span className={`h-2 w-2 rounded-full ${st.dot}`} />{st.label}{a.phone && a.status === 'online' ? ` · ${phoneLabel(a.phone)}` : ''}</div>
                    </div>
                  </div>
                  <button className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-ink" title="Ubah nama & warna" onClick={() => setEdit(a)}><Pencil size={15} /></button>
                </div>

                {live(a) && a.status === 'qr' && a.qr && (
                  <div className="mt-4 flex flex-col items-center gap-4 rounded-2xl bg-slate-50 p-4 sm:flex-row sm:items-start">
                    <img src={a.qr} alt={`Kode QR ${a.label}`} className="h-48 w-48 rounded-xl bg-white p-1" />
                    <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-600">
                      <li>Buka WhatsApp di HP untuk <b>{a.label}</b>.</li>
                      <li><b>Setelan</b> / <b>⋮</b> → <b>Perangkat tertaut</b> → <b>Tautkan perangkat</b>.</li>
                      <li>Arahkan kamera ke kode ini. Kode berganti tiap ±20 detik.</li>
                    </ol>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {a.status === 'logged_out' && a.command !== 'remove' && (
                    <button className="btn btn-primary" disabled={waiting || !live(a)} onClick={() => command(a, 'connect')}>
                      <QrCode size={16} />{waiting ? 'Menyiapkan kode QR…' : 'Hubungkan'}
                    </button>
                  )}
                  {a.status === 'online' && live(a) && <button className="btn btn-ghost" onClick={() => command(a, 'logout')}><Unplug size={16} />Putuskan</button>}
                  {a.command !== 'remove' && <button className="btn btn-ghost text-rose-600" onClick={() => command(a, 'remove')}><Trash2 size={16} />Hapus</button>}
                </div>
                {!live(a) && (
                  <p className="mt-3 text-xs text-slate-500">Layanan WhatsApp di server sedang tidak aktif (biasanya hanya sebentar saat ERP diperbarui).
                    {a.heartbeat_at ? ` Terakhir aktif ${tanggalJam(a.heartbeat_at)}.` : ''}</p>
                )}
              </div>
            </div>
          )
        })}

        {accounts.length < MAX && (
          <button onClick={() => setEdit({ color: Object.keys(ACCOUNT_COLORS)[accounts.length] ?? 'brand' })}
            className="card flex min-h-[10rem] flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-200 p-6 text-sm text-slate-500 hover:border-brand hover:text-brand">
            <Plus size={24} />Tambah nomor WhatsApp
            <span className="text-xs text-slate-400">{accounts.length} dari {MAX} nomor terpakai</span>
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">
        Setiap nomor menjadi perangkat tertaut, seperti WhatsApp Web. HP tetap bisa dipakai seperti biasa. Putuskan atau hapus nomor = chat nomor itu ikut hilang dari ERP.
        WhatsApp lewat perangkat tertaut bukan layanan resmi WhatsApp Business API: gunakan untuk chat biasa, bukan kirim massal.
      </p>
      <AccountForm value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload() }} />
    </div>
  )
}

function AccountForm({ value, onClose, onSaved }: { value: Partial<WaAccount> | null; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState('')
  const [color, setColor] = useState('brand')
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<Partial<WaAccount> | null>(null)
  if (value !== key) { setKey(value); setLabel(value?.label ?? ''); setColor(value?.color ?? 'brand'); setError(null) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const { error } = await supabase.rpc('wa_account_save', { p_label: label, p_color: color, p_id: value?.id ?? null })
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={value?.id ? 'Ubah nomor' : 'Tambah nomor WhatsApp'} open={!!value} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Nama *"><input className="input" required maxLength={40} placeholder="mis. CS, Sales Andi" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label="Warna penanda">
          <div className="flex flex-wrap gap-2">
            {Object.entries(ACCOUNT_COLORS).map(([k, c]) => (
              <button type="button" key={k} onClick={() => setColor(k)} title={c.label}
                className={`h-9 w-9 rounded-full ${c.dot} ${color === k ? `ring-2 ring-offset-2 ${c.ring}` : ''}`} />
            ))}
          </div>
        </Field>
        {!value?.id && <p className="text-xs text-slate-500">Setelah disimpan, tekan <b>Hubungkan</b> lalu scan QR dari HP nomor itu.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn btn-primary">Simpan</button>
        </div>
      </form>
    </Modal>
  )
}
