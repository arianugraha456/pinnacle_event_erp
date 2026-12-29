import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Empty, ErrorBox, Field, ListToolbar, matches, Modal } from '../components/ui'
import { downloadExcel } from '../lib/excel'
import { errMsg, tanggal } from '../lib/format'
import type { Contact } from '../lib/types'

const TYPE_LABEL = { customer: 'Customer', supplier: 'Supplier', both: 'Customer & Supplier' }
const blank = { name: '', type: 'customer', organization_name: '', phone: '', email: '', address: '', notes: '' }

export function ContactForm({ initial, onSaved, onCancel }: {
  initial?: Partial<Contact>; onSaved: (c: Contact) => void; onCancel: () => void
}) {
  const [f, setF] = useState({ ...blank, ...Object.fromEntries(Object.entries(initial ?? {}).map(([k, v]) => [k, v ?? ''])) })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    if (!initial?.id && f.type !== 'supplier') {
      const { data: dup } = await supabase.rpc('crm_duplicates', { p_name: f.organization_name || f.name, p_phone: f.phone || null })
      const list = (dup as { kind: string; name: string }[] | null) ?? []
      if (list.length && !window.confirm(`Mungkin sudah ada: ${list.map((d) => `${d.name} (${d.kind === 'account' ? 'Account' : 'Customer'})`).join(', ')}. Tetap buat baru?`)) { setBusy(false); return }
    }
    const payload = {
      name: f.name, type: f.type, organization_name: f.organization_name || null, phone: f.phone || null,
      email: f.email || null, address: f.address || null, notes: f.notes || null, updated_at: new Date().toISOString(),
    }
    const q = initial?.id
      ? supabase.from('contacts').update(payload).eq('id', initial.id).select().single()
      : supabase.from('contacts').insert(payload).select().single()
    const { data, error } = await q
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved(data as Contact)
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><ErrorBox error={error} /></div>
      <Field label="Nama PIC *"><input className="input" required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label="Organisasi / Instansi"><input className="input" placeholder="mis. BEM FT UI" value={f.organization_name} onChange={(e) => set('organization_name', e.target.value)} /></Field>
      <Field label="No. WhatsApp"><input className="input" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
      <Field label="Tipe">
        <select className="input" value={f.type} onChange={(e) => set('type', e.target.value)}>
          {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Alamat"><input className="input" value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      <Field label="Catatan" className="sm:col-span-2"><textarea className="input" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      <div className="sm:col-span-2 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Batal</button>
        <button className="btn btn-primary" disabled={busy}>Simpan</button>
      </div>
    </form>
  )
}

export function SupplierList() {
  const { user } = useAuth()
  const canEdit = can(user, 'kontak', 2)
  const [rows, setRows] = useState<Contact[]>([])
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Contact> | null>(null)
  const load = useCallback(() => {
    supabase.from('contacts').select('*').in('type', ['supplier', 'both']).order('name').then(({ data }) => setRows((data as Contact[]) ?? []))
  }, [])
  useEffect(load, [load])
  const filtered = rows.filter((r) => matches(q, r.name, r.organization_name, r.phone, r.email, r.address, r.notes))

  return (
    <div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari nama, organisasi, nomor, email, alamat…" shown={filtered.length} total={rows.length}
        onExport={() => downloadExcel('supplier', 'Supplier', [
          { header: 'Nama', value: (r) => r.name },
          { header: 'Organisasi', value: (r) => r.organization_name, width: 34 },
          { header: 'Telepon', value: (r) => r.phone, width: 16 },
          { header: 'Email', value: (r) => r.email, width: 28 },
          { header: 'Alamat', value: (r) => r.address, width: 40 },
          { header: 'Catatan', value: (r) => r.notes, width: 30 },
        ], filtered, 'Daftar Supplier')}>
        {canEdit && <button className="btn btn-primary" onClick={() => setEditing({ type: 'supplier' })}>+ Supplier</button>}
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">Nama</th><th className="th">Organisasi</th><th className="th">Kontak</th><th className="th">Dibuat</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r) => (
              <tr key={r.id} className={canEdit ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => canEdit && setEditing(r)}>
                <td className="td font-medium">{r.name}</td>
                <td className="td">{r.organization_name ?? '-'}</td>
                <td className="td text-slate-500">{[r.phone, r.email].filter(Boolean).join(' · ') || '-'}</td>
                <td className="td text-slate-500">{tanggal(r.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <Empty>Belum ada supplier.</Empty>}
      </div>
      <Modal title={editing?.id ? 'Ubah Supplier' : 'Tambah Supplier'} open={!!editing} onClose={() => setEditing(null)} wide>
        {editing && <ContactForm initial={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      </Modal>
    </div>
  )
}
