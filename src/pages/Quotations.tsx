import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { errMsg, QUOTATION_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, Quotation } from '../lib/types'
import SearchSelect from '../components/SearchSelect'

export default function Quotations() {
  const { user } = useAuth()
  const nav = useNavigate()
  const [rows, setRows] = useState<Quotation[]>([])
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [basis, setBasis] = useState('created')
  const [validity, setValidity] = useState('')
  const [creating, setCreating] = useState(false)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [contactId, setContactId] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let q = supabase.from('quotations').select('*, contacts(name, organization_name)').order('created_at', { ascending: false })
    if (status) q = q.eq('status', status)
    q.then(({ data }) => setRows((data as Quotation[]) ?? []))
  }, [status])

  const openCreate = async () => {
    const { data } = await supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('organization_name')
    setContacts((data as Contact[]) ?? [])
    setCreating(true)
  }

  const create = async () => {
    // attach to the contact's latest open lead, if any
    const { data: lead } = await supabase.from('leads').select('id').eq('contact_id', contactId)
      .not('stage', 'in', '(won,lost)').order('created_at', { ascending: false }).limit(1).maybeSingle()
    // a quotation means the need is known: a Prospect becomes an Inquiry
    if (lead) await supabase.from('leads').update({ stage: 'follow_up' }).eq('id', lead.id).eq('stage', 'new')
    const { data, error } = await supabase.from('quotations')
      .insert({ contact_id: contactId, lead_id: lead?.id ?? null, quotation_number: '', status: 'draft' }).select().single()
    if (error) return setError(errMsg(error))
    nav(`/quotation/${data.id}`)
  }

  const todayIso = new Date().toISOString().slice(0, 10)
  const open = (r: Quotation) => r.status === 'draft' || r.status === 'sent'
  const shown = rows.filter((r) => {
    if (!inPeriod(basis === 'valid' ? r.valid_until : r.created_at, period)) return false
    if (validity === 'aktif' && !(open(r) && (!r.valid_until || r.valid_until >= todayIso))) return false
    if (validity === 'lewat' && !(open(r) && r.valid_until && r.valid_until < todayIso)) return false
    return matches(q, r.quotation_number, r.contacts?.organization_name, r.contacts?.name, r.notes)
  })

  return (
    <div>
      <PageHeader
        title="Quotation"
        subtitle="Penawaran harga ke customer. Bisa direvisi selama negosiasi."
        actions={can(user, 'quotation', 2) && <button className="btn btn-primary" onClick={openCreate}>+ Quotation Baru</button>}
      />
      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. quotation, customer…" shown={shown.length} total={rows.length}
        onExport={() => downloadExcel('quotation', 'Quotation', [
          { header: 'No. Quotation', value: (r) => r.quotation_number, width: 22 },
          { header: 'Revisi', value: (r) => r.revision, type: 'number' },
          { header: 'Customer', value: (r) => r.contacts?.organization_name || r.contacts?.name, width: 32 },
          { header: 'Kontak', value: (r) => r.contacts?.name },
          { header: 'Tanggal', value: (r) => r.created_at, type: 'date' },
          { header: 'Berlaku s/d', value: (r) => r.valid_until, type: 'date' },
          { header: 'Subtotal', value: (r) => r.subtotal, type: 'money' },
          { header: 'Diskon', value: (r) => r.discount, type: 'money' },
          { header: 'Total', value: (r) => r.total, type: 'money' },
          { header: 'Status', value: (r) => QUOTATION_STATUS[r.status].label },
        ], shown, 'Daftar Quotation')}
        onReset={period.preset || validity || status ? () => { setPeriod(ALL_TIME); setValidity(''); setStatus('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} basis={basis} onBasis={setBasis} bases={[['created', 'Tgl dibuat'], ['valid', 'Berlaku s/d']]} />
        <Pick label="Masa berlaku" all="Semua masa berlaku" value={validity} onChange={setValidity}
          options={[['aktif', 'Masih berlaku'], ['lewat', 'Sudah lewat masa berlaku']]} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <div className="flex gap-2 border-b border-slate-100 p-4">
          {['', 'draft', 'sent', 'accepted', 'rejected'].map((s) => (
            <button key={s} onClick={() => setStatus(s)}
              className={`rounded-full px-3 py-1 text-sm ${status === s ? 'bg-night text-white' : 'bg-slate-100 text-slate-600'}`}>
              {s ? QUOTATION_STATUS[s].label : 'Semua'}
            </button>
          ))}
        </div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">No. Quotation</th><th className="th">Customer</th><th className="th">Tanggal</th>
            <th className="th">Berlaku s/d</th><th className="th text-right">Total</th><th className="th">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium"><Link className="text-brand" to={`/quotation/${r.id}`}>{r.quotation_number}</Link>
                  {r.revision > 0 && <span className="ml-2 text-xs text-slate-400">rev.{r.revision}</span>}</td>
                <td className="td">{r.contacts?.organization_name || r.contacts?.name}</td>
                <td className="td">{tanggal(r.created_at)}</td>
                <td className="td">{tanggal(r.valid_until)}</td>
                <td className="td text-right font-medium">{rupiah(r.total)}</td>
                <td className="td"><Badge cls={QUOTATION_STATUS[r.status].cls}>{QUOTATION_STATUS[r.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 0 && shown.length === 0 && <Empty>Tidak ada quotation yang cocok.</Empty>}
        {rows.length === 0 && <Empty>Belum ada quotation. Buat dari halaman Opportunities atau tombol di atas.</Empty>}
      </div>
      <Modal title="Quotation Baru" open={creating} onClose={() => setCreating(false)}>
        <ErrorBox error={error} />
        <Field label="Customer">
          <SearchSelect value={contactId} onChange={setContactId} placeholder="Cari customer…"
            options={contacts.map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
        </Field>
        <p className="mt-2 text-xs text-slate-500">Quotation otomatis ditautkan ke Opportunity aktif milik customer ini, jika ada.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setCreating(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!contactId} onClick={create}>Buat</button>
        </div>
      </Modal>
    </div>
  )
}
