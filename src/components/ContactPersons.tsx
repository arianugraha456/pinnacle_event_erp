import { useCallback, useEffect, useState } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/format'
import { ErrorBox } from './ui'

interface Person { id: string; contact_id: string; name: string; whatsapp: string; position: string | null; notes: string | null; removed_at: string | null }
const blank = { name: '', whatsapp: '', position: '', notes: '' }

/** Contacts of one Customer. No primary contact; removing keeps the history. Not a <form>, so it can sit inside one. */
export function ContactPersons({ contactId, editable }: { contactId: string; editable: boolean }) {
  const [rows, setRows] = useState<Person[]>([])
  const [f, setF] = useState(blank)
  const [error, setError] = useState<string | null>(null)
  const [old, setOld] = useState(false)

  const load = useCallback(() => {
    supabase.from('contact_persons').select('*').eq('contact_id', contactId).order('created_at').then(({ data }) => setRows((data as Person[]) ?? []))
  }, [contactId])
  useEffect(load, [load])

  const add = async () => {
    setError(null)
    const { error } = await supabase.from('contact_persons').insert({
      contact_id: contactId, name: f.name.trim(), whatsapp: f.whatsapp.trim(), position: f.position.trim() || null, notes: f.notes.trim() || null,
    })
    if (error) return setError(errMsg(error))
    setF(blank); load()
  }
  const setRemoved = async (p: Person, removed: boolean) => {
    const { error } = await supabase.from('contact_persons').update({ removed_at: removed ? new Date().toISOString() : null }).eq('id', p.id)
    if (error) setError(errMsg(error)); else load()
  }
  const active = rows.filter((r) => !r.removed_at)
  const removed = rows.filter((r) => r.removed_at)

  return (
    <div>
      <ErrorBox error={error} />
      <div className="divide-y divide-slate-100">
        {[...active, ...(old ? removed : [])].map((p) => (
          <div key={p.id} className={`flex items-start justify-between gap-3 py-2 text-sm ${p.removed_at ? 'opacity-50' : ''}`}>
            <div>
              <span className="font-medium">{p.name}</span>{p.position && <span className="text-slate-500"> · {p.position}</span>}
              <a className="ml-2 inline-flex items-center gap-1 text-brand" href={`https://wa.me/${p.whatsapp.replace(/\D/g, '').replace(/^0/, '62')}`} target="_blank" rel="noreferrer"><MessageCircle size={13} />{p.whatsapp}</a>
              {p.notes && <div className="text-xs text-slate-500">{p.notes}</div>}
            </div>
            {editable && (p.removed_at
              ? <button type="button" className="text-xs text-brand" onClick={() => setRemoved(p, false)}>Aktifkan</button>
              : <button type="button" aria-label={`Keluarkan ${p.name}`} title="Keluarkan dari daftar aktif (riwayat tetap ada)" className="text-slate-400 hover:text-ink" onClick={() => setRemoved(p, true)}><X size={15} /></button>)}
          </div>
        ))}
        {active.length === 0 && <p className="py-2 text-sm text-slate-400">Belum ada kontak. Nama dan No. WhatsApp wajib sebelum Draft SO.</p>}
      </div>
      {removed.length > 0 && <button type="button" className="text-xs text-slate-500 underline" onClick={() => setOld(!old)}>{old ? 'Sembunyikan' : 'Tampilkan'} kontak lama ({removed.length})</button>}
      {editable && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-5">
          <input className="input" placeholder="Nama *" aria-label="Nama kontak" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className="input" placeholder="No. WhatsApp *" aria-label="No. WhatsApp kontak" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} />
          <input className="input" placeholder="Jabatan / divisi" aria-label="Jabatan atau divisi" value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })} />
          <input className="input" placeholder="Catatan" aria-label="Catatan kontak" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          <button type="button" className="btn btn-ghost" disabled={!f.name.trim() || !f.whatsapp.trim()} onClick={add}>+ Kontak</button>
        </div>
      )}
    </div>
  )
}
