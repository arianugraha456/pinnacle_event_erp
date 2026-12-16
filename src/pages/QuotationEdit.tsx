import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { canSell, useAuth } from '../lib/auth'
import { Badge, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { ItemsEditor, saveItems } from '../components/ItemsEditor'
import { DocHeader } from '../components/DocHeader'
import { errMsg, QUOTATION_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, Item, Lead, Product, Quotation } from '../lib/types'

export default function QuotationEdit() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const [q, setQ] = useState<Quotation | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [lead, setLead] = useState<Lead | null>(null)
  const [original, setOriginal] = useState<Item[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [discount, setDiscount] = useState(0)
  const [validUntil, setValidUntil] = useState('')
  const [notes, setNotes] = useState('')
  const [soId, setSoId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [eventDate, setEventDate] = useState('')
  const [driveLink, setDriveLink] = useState('')
  const [dpPercent, setDpPercent] = useState(50)

  const load = useCallback(async () => {
    const { data } = await supabase.from('quotations').select('*').eq('id', id!).single()
    if (!data) return
    const qq = data as Quotation
    setDiscount(Number(qq.discount))
    setValidUntil(qq.valid_until ?? '')
    setNotes(qq.notes ?? '')
    const [{ data: its }, { data: c }, { data: so }] = await Promise.all([
      supabase.from('quotation_items').select('*').eq('quotation_id', id!).order('id'),
      supabase.from('contacts').select('*').eq('id', qq.contact_id).single(),
      supabase.from('sales_orders').select('id').eq('quotation_id', id!).neq('status', 'cancelled').maybeSingle(),
    ])
    const mapped = ((its as Item[]) ?? []).map((i) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price) }))
    setOriginal(mapped)
    setItems(mapped)
    setContact(c as Contact)
    setSoId(so?.id ?? null)
    if (qq.lead_id) {
      const { data: l } = await supabase.from('leads').select('*').eq('id', qq.lead_id).single()
      setLead(l as Lead)
      setEventDate((l as Lead)?.event_date ?? '')
    }
    setDirty(false)
    setQ(qq)
  }, [id])

  useEffect(() => {
    load()
    supabase.from('products').select('*').in('product_type', ['manufactured', 'maklun']).order('name').then(({ data }) => setProducts((data as Product[]) ?? []))
    supabase.from('app_settings').select('value').eq('key', 'dp_percent').maybeSingle().then(({ data }) => data && setDpPercent(Number(data.value)))
  }, [load])

  if (!q) return <div className="text-sm text-slate-400">Memuat…</div>

  const editable = canSell(user) && (q.status === 'draft' || q.status === 'sent')
  const subtotal = items.reduce((a, i) => a + i.qty * i.unit_price, 0)
  const total = Math.max(subtotal - discount, 0)

  const save = async (status?: Quotation['status']) => {
    setBusy(true)
    setError(null)
    try {
      await saveItems(supabase, 'quotation_items', 'quotation_id', q.id, original, items)
      // editing a quotation that was already sent to the customer = a new revision
      const revision = dirty && q.status === 'sent' ? q.revision + 1 : q.revision
      const { error } = await supabase.from('quotations').update({
        discount, valid_until: validUntil || null, notes: notes || null, revision, ...(status ? { status } : {}),
      }).eq('id', q.id)
      if (error) throw error
      await load()
    } catch (e) {
      setError(errMsg(e))
    }
    setBusy(false)
  }

  const reject = async () => {
    await save('rejected')
    if (lead && !['won', 'lost'].includes(lead.stage)) {
      const reason = window.prompt('Tandai lead sebagai Lost? Isi alasannya (kosongkan bila lead masih berjalan):')
      if (reason) await supabase.from('leads').update({ stage: 'lost', lost_reason: reason, updated_at: new Date().toISOString() }).eq('id', lead.id)
    }
  }

  const accept = async () => {
    setBusy(true)
    setError(null)
    try {
      if (dirty) await save()
      const { data, error } = await supabase.rpc('create_so_from_quotation', {
        p_quotation_id: q.id, p_event_date: eventDate || null, p_drive_link: driveLink || null,
      })
      if (error) throw error
      nav(`/sales-order/${data}`)
    } catch (e) {
      setError(errMsg(e))
      setBusy(false)
      setAccepting(false)
    }
  }

  return (
    <div>
      <PageHeader
        title={q.quotation_number}
        subtitle={`${contact?.organization_name || contact?.name || ''}${q.revision ? ` · revisi ${q.revision}` : ''}`}
        actions={<>
          <Badge cls={`${QUOTATION_STATUS[q.status].cls} self-center`}>{QUOTATION_STATUS[q.status].label}</Badge>
          <button className="btn btn-ghost" onClick={() => window.print()}>Cetak / PDF</button>
          {editable && <>
            <button className="btn btn-ghost" disabled={busy} onClick={() => save()}>Simpan</button>
            {q.status === 'draft' && <button className="btn btn-primary" disabled={busy || !items.length} onClick={() => save('sent')}>Tandai Terkirim</button>}
            <button className="btn btn-danger" disabled={busy} onClick={reject}>Ditolak</button>
            <button className="btn btn-lime" disabled={busy || !items.length} onClick={() => setAccepting(true)}>Diterima → Buat SO</button>
          </>}
          {soId && <Link className="btn btn-primary" to={`/sales-order/${soId}`}>Lihat Sales Order →</Link>}
        </>}
      />
      <ErrorBox error={error} />
      {q.status === 'sent' && dirty && (
        <div className="no-print mb-4 rounded-lg bg-blue-50 px-4 py-3 text-sm text-brand">Perubahan pada quotation yang sudah terkirim akan disimpan sebagai revisi {q.revision + 1}.</div>
      )}

      <div className="card print-area p-8">
        <div className="hidden print:block"><DocHeader title="Quotation" number={q.quotation_number} /></div>
        <div className="mb-6 grid gap-6 md:grid-cols-3">
          <div>
            <div className="label">Kepada</div>
            <div className="font-medium">{contact?.organization_name || contact?.name}</div>
            {contact?.organization_name && <div className="text-sm">{contact.name}</div>}
            <div className="text-sm text-slate-500">{[contact?.phone, contact?.email].filter(Boolean).join(' · ')}</div>
          </div>
          <div>
            <div className="label">Tanggal</div>
            <div className="text-sm">{tanggal(q.created_at)}</div>
            {lead && <Link to="/leads" className="no-print mt-2 block text-xs text-brand">Lead: {lead.product_interest || 'lihat lead'}</Link>}
          </div>
          <Field label="Berlaku sampai">
            {editable ? <input className="input" type="date" value={validUntil} onChange={(e) => { setValidUntil(e.target.value); setDirty(true) }} />
              : <div className="text-sm">{tanggal(q.valid_until)}</div>}
          </Field>
        </div>

        <ItemsEditor items={items} products={products} readOnly={!editable} onChange={(it) => { setItems(it); setDirty(true) }} />

        <div className="mt-6 flex flex-col-reverse justify-between gap-6 md:flex-row">
          <div className="flex-1">
            <div className="label">Catatan / syarat</div>
            {editable ? <textarea className="input" rows={4} value={notes} placeholder={`DP ${dpPercent}% sebelum produksi, pelunasan sebelum barang dikirim.`} onChange={(e) => { setNotes(e.target.value); setDirty(true) }} />
              : <p className="whitespace-pre-wrap text-sm">{q.notes || '-'}</p>}
          </div>
          <div className="w-full space-y-2 text-sm md:w-72">
            <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{rupiah(subtotal)}</span></div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-500">Diskon</span>
              {editable ? <input className="input w-36 text-right" type="number" min="0" value={discount} onChange={(e) => { setDiscount(Number(e.target.value)); setDirty(true) }} />
                : <span>{rupiah(discount)}</span>}
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span>{rupiah(total)}</span></div>
            <div className="flex justify-between text-xs text-slate-500"><span>DP {dpPercent}%</span><span>{rupiah(Math.round(total * dpPercent / 100))}</span></div>
          </div>
        </div>
      </div>

      <Modal title="Quotation diterima: buat Sales Order" open={accepting} onClose={() => setAccepting(false)}>
        <p className="mb-4 text-sm text-slate-500">
          Lead akan ditandai Won, Sales Order dibuat dengan item yang sama, dan invoice DP {dpPercent}% ({rupiah(Math.round(total * dpPercent / 100))}) terbit otomatis.
        </p>
        <div className="space-y-4">
          <Field label="Tanggal event"><input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></Field>
          <Field label="Link Google Drive (desain / kriteria customer)">
            <input className="input" type="url" placeholder="https://drive.google.com/…" value={driveLink} onChange={(e) => setDriveLink(e.target.value)} />
          </Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAccepting(false)}>Batal</button>
          <button className="btn btn-primary" disabled={busy} onClick={accept}>Buat Sales Order</button>
        </div>
      </Modal>
    </div>
  )
}
