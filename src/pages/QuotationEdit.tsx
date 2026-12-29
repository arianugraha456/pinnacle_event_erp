import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { DocFlow } from '../components/DocFlow'
import { useAuth, can } from '../lib/auth'
import { Badge, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { ItemsEditor, saveItems } from '../components/ItemsEditor'
import { openPreview, PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { errMsg, QUOTATION_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, DpType, Item, Lead, Product, Quotation } from '../lib/types'
import { DpEditor, dpAmount, dpLabel } from '../components/DpEditor'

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
  const [dpType, setDpType] = useState<DpType>('percent')
  const [dpValue, setDpValue] = useState<number | null>(50)
  const company = useCompany()
  const [versions, setVersions] = useState<Pick<Quotation, 'id' | 'quotation_number' | 'revision' | 'status' | 'total' | 'created_at'>[]>([])

  const load = useCallback(async () => {
    const { data } = await supabase.from('quotations').select('*').eq('id', id!).single()
    if (!data) return
    const qq = data as Quotation
    setDiscount(Number(qq.discount))
    setValidUntil(qq.valid_until ?? '')
    setNotes(qq.notes ?? '')
    setDpType(qq.dp_type ?? 'percent')
    setDpValue(qq.dp_value ?? null)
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
    const root = qq.parent_id ?? qq.id
    const { data: vs } = await supabase.from('quotations').select('id, quotation_number, revision, status, total, created_at')
      .or(`id.eq.${root},parent_id.eq.${root}`).order('revision')
    setVersions((vs as typeof versions) ?? [])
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
    supabase.from('products').select('*').in('product_type', ['manufactured', 'maklun', 'service']).order('sku').order('name').then(({ data }) => setProducts((data as Product[]) ?? []))
  }, [load])

  if (!q) return <div className="text-sm text-slate-400">Memuat…</div>

  // only a draft can be edited; a quotation already sent to the customer is revised as a new version
  const editable = can(user, 'quotation', 2) && q.status === 'draft'
  const decidable = can(user, 'quotation', 2) && (q.status === 'draft' || q.status === 'sent')
  const subtotal = items.reduce((a, i) => a + i.qty * i.unit_price, 0)
  const total = Math.max(subtotal - discount, 0)
  const dp = dpAmount(dpType, dpValue, total)
  const dpText = dpType === 'none' ? 'Tanpa DP' : dpType === 'amount' ? `DP ${rupiah(dp)}` : `DP ${Number(dpValue ?? 0)}%`
  const terms = dpType === 'none'
    ? company?.quotation_terms?.replace(/^.*DP \d+%.*(\n|$)/m, '')
    : company?.quotation_terms?.replace(/DP \d+%/, dpText)

  const save = async (status?: Quotation['status']) => {
    setBusy(true)
    setError(null)
    try {
      if (editable) await saveItems(supabase, 'quotation_items', 'quotation_id', q.id, original, items)
      const { error } = await supabase.from('quotations').update({
        ...(editable ? { discount, valid_until: validUntil || null, notes: notes || null, dp_type: dpType, dp_value: dpType === 'none' ? null : dpValue } : {}), ...(status ? { status } : {}),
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
      const reason = window.prompt('Tandai Opportunity sebagai Lost? Isi alasannya (kosongkan bila masih berjalan):')
      if (reason) await supabase.from('leads').update({ stage: 'lost', lost_reason: reason, updated_at: new Date().toISOString() }).eq('id', lead.id)
    }
  }

  const revise = async () => {
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.rpc('revise_quotation', { p_quotation_id: q.id })
    setBusy(false)
    if (error) return setError(errMsg(error))
    nav(`/quotation/${data}`)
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
          <button className="btn btn-ghost" onClick={openPreview}>Pratinjau / PDF</button>
          {editable && <>
            <button className="btn btn-ghost" disabled={busy} onClick={() => save()}>Simpan</button>
            <button className="btn btn-primary" disabled={busy || !items.length} onClick={() => save('sent')}>Tandai Terkirim</button>
          </>}
          {decidable && <>
            {q.status === 'sent' && <button className="btn btn-ghost" disabled={busy} onClick={revise}>Buat Revisi</button>}
            <button className="btn btn-danger" disabled={busy} onClick={reject}>Ditolak</button>
            <button className="btn btn-lime" disabled={busy || !items.length} onClick={() => setAccepting(true)}>Diterima → Buat SO</button>
          </>}
          {soId && <Link className="btn btn-primary" to={`/sales-order/${soId}`}>Lihat Sales Order →</Link>}
        </>}
      />
      <ErrorBox error={error} />
      <DocFlow quotationId={q.id} current={q.id} version={q} />
      {q.status === 'sent' && can(user, 'quotation', 2) && (
        <div className="no-print mb-4 rounded-lg bg-blue-50 px-4 py-3 text-sm text-brand">Quotation ini sudah dikirim ke customer. Untuk mengubah harga atau item, klik Buat Revisi. Versi lama tetap tersimpan sebagai histori.</div>
      )}
      {q.status === 'revised' && (
        <div className="no-print mb-4 rounded-lg bg-slate-100 px-4 py-3 text-sm">Versi ini sudah direvisi. Lihat versi terbaru di histori di bawah.</div>
      )}

      <div className="card print-area p-8">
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
            {editable ? <textarea className="input" rows={4} value={notes} placeholder={dpType === 'none' ? 'Pembayaran penuh setelah barang dikirim.' : `${dpText} sebelum produksi, pelunasan sebelum barang dikirim.`} onChange={(e) => { setNotes(e.target.value); setDirty(true) }} />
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
            {editable
              ? <div className="border-t border-slate-200 pt-2"><div className="label">Uang muka (DP)</div>
                  <DpEditor type={dpType} value={dpValue} total={total} onChange={(t, v) => { setDpType(t); setDpValue(v); setDirty(true) }} /></div>
              : <div className="flex justify-between text-xs text-slate-500"><span>{dpLabel(dpType, dpValue)}</span><span>{rupiah(dp)}</span></div>}
          </div>
        </div>
      </div>

      {versions.length > 1 && (
        <div className="card no-print mt-6 p-6">
          <h2 className="mb-3 font-semibold">Histori penawaran</h2>
          <table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Versi</th><th className="th">Nomor</th><th className="th">Tanggal</th><th className="th">Status</th><th className="th text-right">Total</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {versions.map((v) => (
                <tr key={v.id} className={v.id === q.id ? 'bg-blue-50' : ''}>
                  <td className="td">{v.revision === 0 ? 'Awal' : `Revisi ${v.revision}`}</td>
                  <td className="td"><Link className="text-brand" to={`/quotation/${v.id}`}>{v.quotation_number}</Link></td>
                  <td className="td">{tanggal(v.created_at)}</td>
                  <td className="td"><Badge cls={QUOTATION_STATUS[v.status].cls}>{QUOTATION_STATUS[v.status].label}</Badge></td>
                  <td className="td text-right">{rupiah(v.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PrintDoc
        title="Penawaran"
        number={q.quotation_number}
        parties={[{ label: 'Kepada', name: contact?.organization_name || contact?.name, lines: [contact?.organization_name ? `u.p. ${contact.name}` : null, contact?.address, [contact?.phone, contact?.email].filter(Boolean).join(' · ')] }]}
        meta={[
          ['Tanggal', tanggal(q.created_at)],
          ['Berlaku sampai', tanggal(q.valid_until)],
          ...(lead?.event_date ? [['Tanggal event', tanggal(lead.event_date)] as [string, string]] : []),
          ...(q.revision > 0 ? [['Revisi', `ke-${q.revision}`] as [string, string]] : []),
        ]}
      >
        <PrintItems rows={items.map((it) => ({ desc: it.description, qty: Number(it.qty), price: Number(it.unit_price), total: Number(it.qty) * Number(it.unit_price) }))} />
        <PrintSummary
          rows={[['Subtotal', subtotal], ...(discount > 0 ? [['Diskon', -discount] as [string, number]] : []), ...(dp > 0 ? [[`${dpText} untuk mulai produksi`, dp] as [string, number]] : [])]}
          grand={['Total', total]}
          notes={<>
            <PrintNote title="Catatan" text={q.notes} />
            <PrintNote title="Syarat & ketentuan" text={terms} />
          </>}
        />
        <PrintSignatures blocks={[
          { label: 'Hormat kami,', name: company?.signer_name, title: company?.signer_title ? `${company.signer_title} · ${company.name}` : company?.name },
          { label: 'Disetujui oleh,', name: contact?.name, title: contact?.organization_name },
        ]} />
      </PrintDoc>

      <Modal title="Quotation diterima: buat Draft Sales Order" open={accepting} onClose={() => setAccepting(false)}>
        <p className="mb-4 text-sm text-slate-500">
          Draft Sales Order dibuat dengan item yang sama ({dp > 0 ? <>{dpText} {rupiah(dp)}</> : 'tanpa DP'}). Lengkapi desain final di Draft SO, lalu klik "Konfirmasi Pesanan & Persetujuan Desain" setelah pelanggan setuju: saat itu lead menjadi Won, invoice DP terbit dan Work Order dibuat.
        </p>
        <div className="space-y-4">
          <Field label="Tanggal event"><input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></Field>
          <Field label="Link Google Drive (desain dari pelanggan)">
            <input className="input" type="url" placeholder="https://drive.google.com/…" value={driveLink} onChange={(e) => setDriveLink(e.target.value)} />
          </Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAccepting(false)}>Batal</button>
          <button className="btn btn-primary" disabled={busy} onClick={accept}>Buat Draft SO</button>
        </div>
      </Modal>
    </div>
  )
}
