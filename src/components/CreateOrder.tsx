import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/format'
import { ErrorBox, Field, Modal } from './ui'
import SearchSelect from './SearchSelect'
import type { Contact } from '../lib/types'

/** "Buat Order" straight from a lead or a customer (no quotation needed): a Draft Sales Order. */
export async function createDraftOrder(contactId: string | null, leadId: string | null = null) {
  const { data, error } = await supabase.rpc('create_draft_order', { p_contact: contactId, p_lead: leadId })
  if (error) throw new Error(errMsg(error))
  return data as string
}

export function CreateOrderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [contact, setContact] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('name').then(({ data }) => setContacts((data as Contact[]) ?? []))
  }, [open])
  const go = async () => {
    setBusy(true)
    setError(null)
    try { nav(`/sales-order/${await createDraftOrder(contact)}`) } catch (e) { setError(errMsg(e)); setBusy(false) }
  }
  return (
    <Modal title="Buat Order" open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <p className="mb-3 text-sm text-slate-500">Untuk deal yang penawarannya cukup lewat WhatsApp. Draft Sales Order dibuat; lengkapi item, desain final dan deadline, lalu konfirmasi setelah pelanggan setuju.</p>
      <Field label="Pelanggan">
        <SearchSelect value={contact} onChange={setContact} placeholder="Cari pelanggan…"
          options={contacts.map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !contact} onClick={go}>Buat Draft SO</button>
      </div>
    </Modal>
  )
}
