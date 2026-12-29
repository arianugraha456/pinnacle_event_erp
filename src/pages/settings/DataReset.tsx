import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { isSuperadmin, useAuth } from '../../lib/auth'
import { ErrorBox, Modal } from '../../components/ui'
import { errMsg, tanggalJam } from '../../lib/format'

const WORD = 'HAPUS SEMUA'

// Owner: clear all dummy transactions once, before real use. The database locks it afterwards.
export default function DataReset({ lastBackup }: { lastBackup: Date | null }) {
  const { user } = useAuth()
  const [state, setState] = useState<{ open: boolean; last_at: string | null } | null>(null)
  const [show, setShow] = useState(false)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = () => supabase.rpc('data_reset_status').then(({ data }) => setState(data as typeof state))
  useEffect(() => { load() }, [])
  if (!state) return null

  // eslint-disable-next-line react/purity -- only a hint; the database checks the hour itself
  const fresh = !!lastBackup && Date.now() - lastBackup.getTime() < 3600000

  const run = async () => {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('reset_operational_data', { p_confirm: word })
    if (error) { setError(errMsg(error)); setBusy(false) }
    else window.location.assign('/') // start again with empty lists
  }
  const reopen = async () => {
    const { error } = await supabase.rpc('data_reset_reopen')
    if (error) setError(errMsg(error))
    else load()
  }

  return (
    <div className="card border-red-200 p-5 text-sm">
      <div className="mb-1 flex items-center gap-2 text-base font-semibold text-red-700"><Trash2 size={18} /> Hapus semua data</div>
      {state.open ? (
        <>
          <p className="text-slate-600">
            Untuk membuang data percobaan sebelum ERP dipakai sungguhan. <b>Dipakai satu kali</b>, lalu terkunci.
          </p>
          <p className="mt-2 text-slate-600"><b>Dihapus:</b> customer, supplier, Account, Opportunity, quotation, Sales Order, invoice, pembayaran, PO, Work Order, kas, jurnal, tugas, transaksi SDM, dan riwayat aktivitas. Stok jadi 0.</p>
          <p className="mt-1 text-slate-600"><b>Tetap ada:</b> produk/SKU, pengguna & hak akses, akun keuangan, rekening bank, tim produksi, dan semua pengaturan.</p>
          {!fresh && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-amber-900">Unduh backup dulu (tombol di atas). Berlaku 1 jam.</p>}
          <button className="btn mt-3 bg-red-600 text-white disabled:opacity-40" disabled={!fresh} onClick={() => { setWord(''); setError(null); setShow(true) }}>
            <Trash2 size={16} /> Hapus semua data
          </button>
        </>
      ) : (
        <>
          <p className="text-slate-600">Terkunci{state.last_at ? <>: data sudah dihapus pada {tanggalJam(state.last_at)}</> : ''}.</p>
          {isSuperadmin(user) && <button className="btn mt-3" onClick={reopen}>Buka lagi (Super Admin)</button>}
          <div className="mt-2"><ErrorBox error={error} /></div>
        </>
      )}
      <Modal open={show} onClose={() => !busy && setShow(false)} title="Hapus semua data?">
        <p className="text-sm text-slate-600">Data tidak bisa dikembalikan kecuali dari file backup, dan pemulihannya perlu bantuan developer.</p>
        <label className="mt-3 block text-sm">Ketik <b>{WORD}</b>
          <input className="input mt-1 w-full" value={word} onChange={(e) => setWord(e.target.value)} autoCapitalize="characters" autoComplete="off" />
        </label>
        <div className="mt-3"><ErrorBox error={error} /></div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={() => setShow(false)} disabled={busy}>Batal</button>
          <button className="btn bg-red-600 text-white disabled:opacity-40" disabled={word !== WORD || busy} onClick={run}>{busy ? 'Menghapus…' : 'Hapus sekarang'}</button>
        </div>
      </Modal>
    </div>
  )
}
