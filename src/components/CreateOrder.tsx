import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/format'
import { ErrorBox, Field, Modal } from './ui'
import SearchSelect from './SearchSelect'
import { OpportunityPick, picked, type Pick } from './OpportunityPick'
import type { Contact } from '../lib/types'

/** "Buat Order" without a quotation: a Draft Sales Order tied to an Opportunity. The database checks the rest. */
export function CreateOrderModal({ open, onClose, contactId }: { open: boolean; onClose: () => void; contactId?: string }) {
  const nav = useNavigate()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [contact, setContact] = useState(contactId ?? '')
  const [opp, setOpp] = useState<Pick>({ lead: null, need: '' })
  const [request, setRequest] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    // the same id is sent again on a retry, so one opening of this window makes one order
    setRequest(crypto.randomUUID()); setBusy(false); setError(null)
    if (contactId) setContact(contactId)
    supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('name').then(({ data }) => setContacts((data as Contact[]) ?? []))
  }, [open, contactId])
  const go = async () => {
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.rpc('create_draft_order', { p_contact: contact, p_lead: opp.lead, p_need: opp.need || null, p_request: request })
    if (error) { setError(errMsg(error)); setBusy(false); return }
    nav(`/sales-order/${data}`)
  }
  return (
    <Modal title="Buat Order" open={open} onClose={onClose}>
      <ErrorBox error={error} />
      <p className="mb-3 text-sm text-slate-500">Untuk deal yang penawarannya cukup lewat WhatsApp. Draft Sales Order dibuat; lengkapi item, desain final dan deadline, lalu konfirmasi setelah pelanggan setuju.</p>
      <Field label="Pelanggan">
        <SearchSelect value={contact} onChange={setContact} placeholder="Cari pelanggan…"
          options={contacts.map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
      </Field>
      {contact && <OpportunityPick contactId={contact} value={opp} onChange={setOpp} />}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>Batal</button>
        <button className="btn btn-primary" disabled={busy || !contact || !picked(opp)} onClick={go}>Buat Draft SO</button>
      </div>
    </Modal>
  )
}
