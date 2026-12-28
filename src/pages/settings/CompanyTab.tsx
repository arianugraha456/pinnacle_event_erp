import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth, can } from '../../lib/auth'
import { ErrorBox, Field } from '../../components/ui'
import { loadCompany, type CompanyProfile } from '../../components/PrintDoc'
import { errMsg } from '../../lib/format'
import { SidebarLogoCard } from './SidebarLogoCard'

type Form = Record<Exclude<keyof CompanyProfile, 'sidebar_logo'>, string>
const EMPTY: Form = {
  name: '', tagline: '', address: '', phone: '', email: '', website: '', npwp: '', bank_info: '',
  quotation_terms: '', invoice_notes: '', po_terms: '', signer_name: '', signer_title: '',
}

export default function CompanyTab() {
  const { user } = useAuth()
  const owner = can(user, 'pengaturan', 2)
  const [f, setF] = useState<Form>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    loadCompany(true).then((c) => {
      if (!c) return
      setF(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, (c[k as keyof Form] as string | null) ?? ''])) as Form)
    })
  }, [])

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setF({ ...f, [k]: e.target.value }); setSaved(false) }
  const save = async () => {
    setBusy(true); setError(null)
    const payload = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]))
    payload.name = f.name.trim() || 'Pinnacle Event'
    const { error } = await supabase.from('company_profile').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', true)
    setBusy(false)
    if (error) return setError(errMsg(error))
    await loadCompany(true)
    setSaved(true)
  }

  const input = (k: keyof Form, label: string, placeholder?: string) => (
    <Field label={label}><input className="input" disabled={!owner} value={f[k]} placeholder={placeholder} onChange={set(k)} /></Field>
  )
  const area = (k: keyof Form, label: string, hint: string, rows = 4) => (
    <Field label={label}>
      <textarea className="input" rows={rows} disabled={!owner} value={f[k]} onChange={set(k)} />
      <span className="mt-1 block text-xs text-slate-400">{hint}</span>
    </Field>
  )

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="text-sm text-slate-500">Kop surat, rekening pembayaran, dan syarat yang tercetak di Penawaran, Invoice, PO, SPK dan Surat Jalan.</p>
        {owner && <button className="btn btn-primary" disabled={busy} onClick={save}>{saved ? 'Tersimpan ✓' : 'Simpan'}</button>}
      </div>
      <ErrorBox error={error} />
      {!owner && <p className="mb-4 text-sm text-slate-500">Anda hanya bisa melihat pengaturan ini.</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card space-y-4 p-6">
          <h2 className="font-semibold">Kop surat</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {input('name', 'Nama usaha')}
            {input('tagline', 'Tagline')}
          </div>
          {area('address', 'Alamat', 'Boleh beberapa baris.', 3)}
          <div className="grid gap-4 md:grid-cols-3">
            {input('phone', 'Telepon / WhatsApp')}
            {input('email', 'Email')}
            {input('website', 'Website / Instagram')}
          </div>
          {input('npwp', 'NPWP (opsional)')}
          <div className="grid gap-4 md:grid-cols-2">
            {input('signer_name', 'Nama penanda tangan')}
            {input('signer_title', 'Jabatan', 'mis. Owner')}
          </div>
        </div>
        <div className="card space-y-4 p-6">
          <h2 className="font-semibold">Isi dokumen</h2>
          {area('bank_info', 'Rekening pembayaran (Invoice)', 'Satu rekening per baris, mis. "BCA 1234567890 a.n. Pinnacle Event".', 3)}
          {area('quotation_terms', 'Syarat & ketentuan (Penawaran)', 'Satu poin per baris. Tercetak bernomor.')}
          {area('invoice_notes', 'Catatan (Invoice)', 'Satu poin per baris.', 3)}
          {area('po_terms', 'Ketentuan (Purchase Order)', 'Satu poin per baris.', 3)}
        </div>
      </div>
      <SidebarLogoCard owner={owner} />
    </div>
  )
}
