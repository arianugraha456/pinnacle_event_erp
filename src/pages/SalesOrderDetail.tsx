import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { SendWhatsApp } from '../components/SendWhatsApp'
import { supabase } from '../lib/supabase'
import { DocFlow } from '../components/DocFlow'
import { canProduce, canSell, isOwner, isSuperadmin, useAuth } from '../lib/auth'
import { useModuleOn } from '../lib/modules'
import { CreateWorkOrder, STAGE_CLS } from './WorkOrders'
import { Badge, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { ItemsEditor, saveItems } from '../components/ItemsEditor'
import { errMsg, INVOICE_STATUS, PO_STATUS, rupiah, tanggal, woStageLabel } from '../lib/format'
import { SO_STATUS } from './SalesOrders'
import { PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { Check, Circle, MessageCircle, Printer, Truck } from 'lucide-react'
import type { ApprovalChannel, AppUser, Contact, DpType, Invoice, Item, Product, PurchaseOrder, SalesOrder, WorkOrder } from '../lib/types'
import { APPROVAL_CHANNEL, DpEditor, dpAmount, dpLabel, readiness } from '../components/DpEditor'
import { CreatePurchaseOrder } from './PurchaseOrders'

export default function SalesOrderDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const waOn = useModuleOn('whatsapp', isSuperadmin(user))
  const [so, setSo] = useState<SalesOrder | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [original, setOriginal] = useState<Item[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [driveLink, setDriveLink] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [discount, setDiscount] = useState(0)
  const [dpType, setDpType] = useState<DpType>('percent')
  const [dpValue, setDpValue] = useState<number | null>(null)
  const [designVersion, setDesignVersion] = useState('')
  const [notes, setNotes] = useState('')
  const [partner, setPartner] = useState({ is_partnership: false, partner_pic: '', follow_required: true, content_required: true, content_due: '', follow_note: '', content_link: '', content_note: '' })
  const [users, setUsers] = useState<Pick<AppUser, 'id' | 'full_name'>[]>([])
  const [dialog, setDialog] = useState<null | 'confirm' | 'release' | 'decide' | 'handover' | 'receipt' | 'reopen'>(null)
  const [f, setF] = useState<Record<string, string>>({})
  const [quotationNo, setQuotationNo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [wos, setWos] = useState<WorkOrder[]>([])
  const [creatingWo, setCreatingWo] = useState(false)
  const [creatingPo, setCreatingPo] = useState(false)
  const [pos, setPos] = useState<PurchaseOrder[]>([])
  const company = useCompany()
  const [printKind, setPrintKind] = useState<'so' | 'sj'>('so')
  const [wa, setWa] = useState<'so' | 'sj' | null>(null)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const k = params.get('wa')
    if (k === 'so' || k === 'sj') { setPrintKind(k); setWa(k); setParams({}, { replace: true }) }
  }, [params, setParams])
  const [hpp, setHpp] = useState<{ material_cost: number; maklun_cost: number; goods_cost: number; total_hpp: number; po_open: number } | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('sales_orders').select('*').eq('id', id!).single()
    if (!data) return
    const s = data as SalesOrder
    setDriveLink(s.drive_link ?? '')
    setEventDate(s.event_date ?? '')
    setDiscount(Number(s.discount))
    setDpType(s.dp_type ?? 'percent')
    setDpValue(s.dp_value ?? null)
    setDesignVersion(s.design_version ?? '')
    setNotes(s.notes ?? '')
    setPartner({ is_partnership: !!s.is_partnership, partner_pic: s.partner_pic ?? '', follow_required: s.follow_required ?? true, content_required: s.content_required ?? true,
      content_due: s.content_due ?? '', follow_note: s.follow_note ?? '', content_link: s.content_link ?? '', content_note: s.content_note ?? '' })
    const { data: w } = await supabase.from('work_orders').select('*').eq('sales_order_id', id!)
    setWos((w as WorkOrder[]) ?? [])
    const [{ data: p }, { data: h }] = await Promise.all([
      supabase.from('purchase_orders').select('*').eq('sales_order_id', id!).order('created_at'),
      supabase.from('v_sales_order_hpp').select('material_cost, maklun_cost, goods_cost, total_hpp, po_open').eq('sales_order_id', id!).maybeSingle(),
    ])
    setPos((p as PurchaseOrder[]) ?? [])
    setHpp(h as typeof hpp)
    const [{ data: its }, { data: c }, { data: inv }, { data: qt }] = await Promise.all([
      supabase.from('sales_order_items').select('*').eq('sales_order_id', id!).order('id'),
      supabase.from('contacts').select('*').eq('id', s.contact_id).single(),
      supabase.from('invoices').select('*').eq('sales_order_id', id!).order('created_at'),
      s.quotation_id ? supabase.from('quotations').select('quotation_number').eq('id', s.quotation_id).single() : Promise.resolve({ data: null }),
    ])
    const mapped = ((its as Item[]) ?? []).map((i) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price) }))
    setOriginal(mapped)
    setItems(mapped)
    setContact(c as Contact)
    setInvoices((inv as Invoice[]) ?? [])
    setQuotationNo((qt as { quotation_number: string } | null)?.quotation_number ?? null)
    setSo(s)
  }, [id])

  useEffect(() => {
    load()
    supabase.from('app_users').select('id, full_name').order('full_name').then(({ data }) => setUsers(data ?? []))
    supabase.from('products').select('*').in('product_type', ['manufactured', 'maklun', 'service']).order('sku').order('name').then(({ data }) => setProducts((data as Product[]) ?? []))
  }, [load])

  if (!so) return <div className="text-sm text-slate-400">Memuat…</div>

  const dp = invoices.find((i) => i.invoice_type === 'dp')
  const pelunasan = invoices.find((i) => i.invoice_type === 'pelunasan')
  const seller = canSell(user)
  const isDraft = so.status === 'draft'
  const isConfirmed = so.status === 'confirmed'
  const editable = seller && so.status !== 'cancelled'
  // the order content is what the customer approved: it changes only while the SO is a draft
  const itemsEditable = editable && isDraft
  const subtotal = items.reduce((a, i) => a + i.qty * i.unit_price, 0)
  const paidTotal = invoices.reduce((a, i) => a + Number(i.amount_paid), 0)
  const billed = invoices.reduce((a, i) => a + Number(i.amount), 0)
  const dpEditable = editable && !so.delivered_at && paidTotal === 0 && !pelunasan
  const total = Math.max(subtotal - discount, 0)
  const ready = readiness(so, !!dp && Number(dp.amount) > 0)
  const userName = (uid: string | null | undefined) => users.find((u) => u.id === uid)?.full_name ?? '-'
  const when = (t: string | null | undefined) => (t ? new Date(t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-')

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      if (itemsEditable) await saveItems(supabase, 'sales_order_items', 'sales_order_id', so.id, original, items)
      const { error } = await supabase.from('sales_orders').update({
        event_date: eventDate || null, notes: notes || null,
        ...(isDraft ? { discount, drive_link: driveLink || null, design_version: designVersion || null } : {}),
        ...(dpEditable ? { dp_type: dpType, dp_value: dpType === 'none' ? null : dpValue } : {}),
        is_partnership: partner.is_partnership, partner_pic: partner.partner_pic || null, follow_required: partner.follow_required,
        content_required: partner.content_required, content_due: partner.content_due || null, follow_note: partner.follow_note || null,
        content_link: partner.content_link || null, content_note: partner.content_note || null,
      }).eq('id', so.id)
      if (error) throw error
      await load()
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      setError(errMsg(e))
      setBusy(false)
      return false
    }
    setBusy(false)
    return true
  }

  const rpc = async (fn: string, args: Record<string, unknown>, saveFirst = false) => {
    if (saveFirst && editable && !(await save())) return
    setBusy(true)
    setError(null)
    const { error } = await supabase.rpc(fn, args)
    if (error) setError(errMsg(error))
    else { setDialog(null); setF({}) }
    await load()
    setBusy(false)
  }
  const open = (d: typeof dialog, init: Record<string, string> = {}) => { setError(null); setF(init); setDialog(d) }

  const productOf = (i: Item) => products.find((p) => p.id === i.product_id)
  const needsWo = items.some((i) => productOf(i)?.product_type === 'manufactured')
  const woDone = wos.length > 0 && wos.every((w) => w.stage === 'selesai')
  const openPo = pos.filter((p) => p.status === 'draft' || p.status === 'ordered')
  const allPaid = billed >= Number(so.total) && invoices.length > 0 && invoices.every((i) => i.status === 'paid')

  // Draft checklist: what must be in place before the customer approves
  const check: [string, boolean][] = [
    ['Produk, spesifikasi & jumlah', items.length > 0 && items.every((i) => i.qty > 0 && i.description?.trim())],
    ['Harga tiap item', items.length > 0 && items.every((i) => i.unit_price > 0)],
    ['Deadline / tanggal event', !!eventDate],
    ['File desain final (link)', !!driveLink.trim()],
    ['Versi desain final', !!designVersion.trim()],
  ]
  const complete = check.every(([, ok]) => ok)
  // handover: held until the goods are finished and everything is paid and verified
  const handoverChecks: [string, boolean][] = [
    ['Izin produksi', so.production_ready],
    ...(needsWo || wos.length ? [['Produk Jadi (QC lolos & packing)', woDone] as [string, boolean]] : []),
    ...(pos.length ? [['Barang maklun diterima', openPo.length === 0] as [string, boolean]] : []),
    ['Tagihan pelunasan terbit', billed >= Number(so.total)],
    ['Semua invoice lunas terverifikasi', allPaid],
    ...(so.is_partnership && so.follow_required ? [['Kewajiban follow partnership terverifikasi', !!so.follow_verified_at] as [string, boolean]] : []),
  ]
  const canHandover = isConfirmed && !so.delivered_at && handoverChecks.every(([, ok]) => ok)

  const cancel = async () => {
    if (!window.confirm('Batalkan Sales Order ini?')) return
    const { error } = await supabase.from('sales_orders').update({ status: 'cancelled' }).eq('id', so.id)
    if (error) setError(errMsg(error))
    load()
  }
  const Tick = ({ ok, label }: { ok: boolean; label: string }) => (
    <li className="flex items-center gap-2 text-sm">{ok ? <Check size={15} className="text-emerald-600" /> : <Circle size={15} className="text-slate-300" />}<span className={ok ? '' : 'text-slate-500'}>{label}</span></li>
  )

  const doPrint = (k: 'so' | 'sj') => { setPrintKind(k); setTimeout(() => window.print(), 80) }
  const customer = { name: contact?.organization_name || contact?.name, lines: [contact?.organization_name ? `u.p. ${contact.name}` : null, contact?.address, [contact?.phone, contact?.email].filter(Boolean).join(' · ')] }
  const signer = { name: company?.signer_name, title: company?.signer_title ? `${company.signer_title} · ${company.name}` : company?.name }

  return (
    <div>
      <PageHeader
        title={so.so_number}
        subtitle={`${contact?.organization_name || contact?.name || ''}${quotationNo ? ` · dari ${quotationNo}` : ''}`}
        actions={<>
          <Badge cls={`${SO_STATUS[so.status].cls} self-center`}>{SO_STATUS[so.status].label}</Badge>
          {so.received_at ? <Badge cls="bg-night text-lime self-center">Order Selesai {tanggal(so.received_at)}</Badge>
            : so.delivered_at ? <Badge cls="bg-night text-white self-center">Dikirim {tanggal(so.delivered_at)} · menunggu diterima</Badge>
            : isConfirmed ? <Badge cls={`${ready.ready ? 'bg-lime text-ink' : 'bg-amber-100 text-amber-900'} self-center`}>{ready.label}</Badge> : null}
          <button className="btn btn-ghost" onClick={() => doPrint('so')}><Printer size={16} />Cetak SO</button>
          {so.production_ready && <button className="btn btn-ghost" onClick={() => doPrint('sj')}><Truck size={16} />Surat Jalan</button>}
          {seller && waOn && <button className="btn btn-ghost" onClick={() => { setPrintKind('so'); setWa('so') }}><MessageCircle size={16} />Kirim SO</button>}
          {seller && waOn && so.production_ready && <button className="btn btn-ghost" onClick={() => { setPrintKind('sj'); setWa('sj') }}><MessageCircle size={16} />Kirim Surat Jalan</button>}
          {editable && <button className="btn btn-primary" disabled={busy} onClick={save}>{saved ? 'Tersimpan ✓' : 'Simpan'}</button>}
          {isOwner(user) && isConfirmed && !so.delivered_at && paidTotal === 0 && <button className="btn btn-ghost" onClick={() => open('reopen')}>Kembalikan ke Draft</button>}
          {editable && paidTotal === 0 && !so.delivered_at && <button className="btn btn-danger" onClick={cancel}>Batalkan SO</button>}
        </>}
      />
      <ErrorBox error={dialog ? null : error} />
      <DocFlow soId={so.id} current={so.id} version={so} />

      {isDraft && (
        <div className="card mb-6 border-brand/30 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold">Draft · cek kelengkapan pesanan & desain</h2>
              <p className="mt-1 max-w-2xl text-xs text-slate-500">Terima desain dari pelanggan, pastikan pesanan lengkap dan file siap, lalu siapkan salinan desain final. Bila belum lengkap, perbaiki lalu cek ulang. Setelah pelanggan menyetujui produk, spesifikasi, jumlah, harga, deadline dan versi desain final, klik Konfirmasi.</p>
              <ul className="mt-3 grid gap-1 md:grid-cols-2">{check.map(([l, ok]) => <Tick key={l} ok={ok} label={l} />)}</ul>
              {so.approval_note && <p className="mt-3 text-xs text-slate-500">{so.approval_note}</p>}
            </div>
            {seller && <button className="btn btn-lime" disabled={busy || !complete} onClick={() => open('confirm', { channel: 'whatsapp' })}>Konfirmasi Pesanan & Persetujuan Desain</button>}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="card p-6">
            <div className="mb-6 grid gap-4 md:grid-cols-3">
              <Field label="Deadline / tanggal event">
                {editable && !so.delivered_at ? <input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /> : <div className="text-sm">{tanggal(so.event_date)}</div>}
              </Field>
              <Field label="File desain final (Google Drive)">
                {itemsEditable ? <input className="input" type="url" placeholder="https://drive.google.com/…" value={driveLink} onChange={(e) => setDriveLink(e.target.value)} />
                  : so.drive_link ? <a className="text-sm text-brand" href={so.drive_link} target="_blank" rel="noreferrer">Buka desain final ↗</a> : <div className="text-sm">-</div>}
              </Field>
              <Field label="Versi desain final">
                {itemsEditable ? <input className="input" placeholder="mis. v3 final 27/12" value={designVersion} onChange={(e) => setDesignVersion(e.target.value)} /> : <div className="text-sm">{so.design_version || '-'}</div>}
              </Field>
              {itemsEditable && driveLink && <a className="text-sm text-brand md:col-span-3" href={driveLink} target="_blank" rel="noreferrer">Buka folder desain ↗</a>}
            </div>
            {!itemsEditable && editable && <p className="mb-3 text-xs text-slate-500">Isi pesanan, harga dan desain terkunci karena sudah disetujui pelanggan.{isOwner(user) ? ' Untuk mengubah, klik "Kembalikan ke Draft" lalu minta persetujuan ulang.' : ' Owner bisa mengembalikannya ke Draft bila pelanggan minta perubahan.'}</p>}
            <ItemsEditor items={items} products={products} readOnly={!itemsEditable} onChange={setItems} />
            <div className="ml-auto mt-6 w-full space-y-2 text-sm md:w-72">
              <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{rupiah(subtotal)}</span></div>
              <div className="flex items-center justify-between gap-4"><span className="text-slate-500">Diskon</span>
                {itemsEditable ? <input className="input w-36 text-right" type="number" min="0" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} /> : <span>{rupiah(discount)}</span>}
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span>{rupiah(Math.max(subtotal - discount, 0))}</span></div>
            </div>
            <Field label="Catatan pesanan" className="mt-6">
              {editable ? <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Kebutuhan & spesifikasi dari pelanggan" /> : <div className="whitespace-pre-wrap text-sm">{so.notes || '-'}</div>}
            </Field>
          </div>

          {so.approved_at && (
            <div className="card p-6">
              <h2 className="mb-3 font-semibold">Persetujuan pelanggan</h2>
              <div className="grid gap-3 text-sm md:grid-cols-2">
                <div><div className="label">Disetujui</div>{when(so.approved_at)}{so.approval_by ? ` · dicatat ${userName(so.approval_by)}` : ''}</div>
                <div><div className="label">Melalui</div>{APPROVAL_CHANNEL[so.approval_channel ?? 'lainnya']}</div>
                <div><div className="label">Versi desain disetujui</div>{so.design_version || '-'}</div>
                <div><div className="label">Bukti persetujuan</div>{so.approval_proof?.startsWith('http') ? <a className="text-brand" href={so.approval_proof} target="_blank" rel="noreferrer">Buka bukti ↗</a> : so.approval_proof || '-'}</div>
                {so.approval_note && <div className="md:col-span-2"><div className="label">Catatan</div>{so.approval_note}</div>}
              </div>
            </div>
          )}

          {isConfirmed && (
            <div className="card p-6">
              <h2 className="mb-1 font-semibold">Penyerahan barang</h2>
              {so.delivered_at ? (
                <div className="grid gap-3 text-sm md:grid-cols-2">
                  <div><div className="label">Metode</div>{so.handover_method === 'diambil' ? 'Diambil pelanggan' : 'Dikirim lewat kurir'}</div>
                  <div><div className="label">{so.handover_method === 'diambil' ? 'Diserahkan' : 'Diserahkan ke kurir'}</div>{when(so.delivered_at)}</div>
                  {so.handover_method === 'dikirim' && <div><div className="label">Kurir · resi</div>{so.courier} · {so.tracking_no}</div>}
                  <div><div className="label">Diterima</div>{so.received_at ? `${when(so.received_at)} · ${so.receiver_name ?? ''}` : 'Belum dikonfirmasi'}</div>
                  {so.receipt_proof && <div><div className="label">Bukti terima</div>{so.receipt_proof.startsWith('http') ? <a className="text-brand" href={so.receipt_proof} target="_blank" rel="noreferrer">Buka bukti ↗</a> : so.receipt_proof}</div>}
                  {!so.received_at && seller && <div className="md:col-span-2"><button className="btn btn-lime" onClick={() => open('receipt')}>Konfirmasi Barang Diterima</button></div>}
                </div>
              ) : (
                <>
                  <p className="mb-3 text-xs text-slate-500">Barang baru boleh diserahkan setelah Produk Jadi dan seluruh tagihan lunas terverifikasi{so.is_partnership ? ', serta kewajiban follow partnership sudah dicek' : ''}.</p>
                  <ul className="mb-4 grid gap-1 md:grid-cols-2">{handoverChecks.map(([l, ok]) => <Tick key={l} ok={ok} label={l} />)}</ul>
                  {seller && <button className="btn btn-lime" disabled={busy || !canHandover} onClick={() => open('handover', { method: 'diambil' })}>Serahkan Barang</button>}
                </>
              )}
            </div>
          )}

          {so.status !== 'cancelled' && (
            <div className="card p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Partnership</h2>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!editable || !!so.content_done_at} checked={partner.is_partnership} onChange={(e) => setPartner({ ...partner, is_partnership: e.target.checked })} />Order partnership</label>
              </div>
              {partner.is_partnership && (
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <Field label="PIC partnership">
                    <select className="input" disabled={!editable} value={partner.partner_pic} onChange={(e) => setPartner({ ...partner, partner_pic: e.target.value })}>
                      <option value="">- pilih -</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                    </select>
                  </Field>
                  <Field label="Batas konten tayang">
                    <input className="input" type="date" disabled={!editable} value={partner.content_due} onChange={(e) => setPartner({ ...partner, content_due: e.target.value })} />
                  </Field>
                  <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
                    <label className="flex items-center gap-2 font-semibold"><input type="checkbox" disabled={!editable || !!so.follow_verified_at} checked={partner.follow_required} onChange={(e) => setPartner({ ...partner, follow_required: e.target.checked })} />Kewajiban follow (dicek sebelum serah terima)</label>
                    {partner.follow_required && (so.follow_verified_at
                      ? <p className="text-emerald-700">Terverifikasi {when(so.follow_verified_at)}{so.follow_note ? ` · ${so.follow_note}` : ''}</p>
                      : <>
                        <input className="input" disabled={!editable} placeholder="Catatan (akun yang di-follow, dll.)" value={partner.follow_note} onChange={(e) => setPartner({ ...partner, follow_note: e.target.value })} />
                        {seller && so.is_partnership && <button className="btn btn-ghost" disabled={busy} onClick={() => rpc('verify_partnership', { p_so: so.id, p_kind: 'follow', p_note: partner.follow_note || null }, true)}>Follow sudah dicek</button>}
                      </>)}
                  </div>
                  <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
                    <label className="flex items-center gap-2 font-semibold"><input type="checkbox" disabled={!editable || !!so.content_done_at} checked={partner.content_required} onChange={(e) => setPartner({ ...partner, content_required: e.target.checked })} />Kewajiban konten & collab (setelah order selesai)</label>
                    {partner.content_required && (so.content_done_at
                      ? <p className="text-emerald-700">Partnership Selesai · konten tayang & collab aktif {when(so.content_done_at)}{so.content_link ? <> · <a className="text-brand" href={so.content_link} target="_blank" rel="noreferrer">lihat konten ↗</a></> : null}</p>
                      : <>
                        <input className="input" disabled={!editable} placeholder="Link konten yang tayang" value={partner.content_link} onChange={(e) => setPartner({ ...partner, content_link: e.target.value })} />
                        <input className="input" disabled={!editable} placeholder="Catatan follow up konten" value={partner.content_note} onChange={(e) => setPartner({ ...partner, content_note: e.target.value })} />
                        {!so.received_at ? <p className="text-xs text-slate-500">Dicek setelah Order Selesai. PIC partnership diingatkan lewat Dashboard.</p>
                          : seller && so.is_partnership && <button className="btn btn-ghost" disabled={busy || !partner.content_link.trim()} onClick={() => rpc('verify_partnership', { p_so: so.id, p_kind: 'content', p_note: partner.content_note || null, p_link: partner.content_link }, true)}>Konten tayang & collab aktif</button>}
                      </>)}
                  </div>
                  {editable && partner.is_partnership !== so.is_partnership && <p className="text-xs text-slate-500 md:col-span-2">Klik Simpan untuk menerapkan.</p>}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="card h-fit p-6">
          <h2 className="mb-3 font-semibold">Pembayaran</h2>
          <div className="label">Uang muka (DP) sesuai kesepakatan</div>
          {dpEditable
            ? <DpEditor type={dpType} value={dpValue} total={total} onChange={(t, v) => { setDpType(t); setDpValue(v) }} />
            : <div className="flex justify-between text-sm"><span>{dpLabel(so.dp_type, so.dp_value)}</span><span className="font-semibold">{rupiah(dpAmount(so.dp_type, so.dp_value, Number(so.total)))}</span></div>}
          {editable && !dpEditable && !so.delivered_at && <p className="mt-1 text-xs text-slate-500">Sudah ada pembayaran atau tagihan pelunasan, nominal DP tidak bisa diubah lagi.</p>}

          <h2 className="mb-3 mt-8 font-semibold">Izin produksi</h2>
          {!isConfirmed ? <p className="text-xs text-slate-500">{isDraft ? 'Invoice DP dan Work Order dibuat otomatis setelah pesanan dikonfirmasi pelanggan.' : 'Dibatalkan.'}</p>
            : so.production_ready ? (
              <div className="rounded-xl bg-lime/30 p-3 text-sm">
                <div className="font-semibold">Siap Produksi</div>
                <div className="text-xs">{so.release_status === 'approved' ? `Diizinkan tanpa menunggu DP oleh ${userName(so.released_by)}, ${when(so.released_at)}` : dp ? 'Persetujuan pelanggan tercatat dan DP terverifikasi.' : 'Persetujuan pelanggan tercatat; tanpa DP.'}</div>
              </div>
            ) : (
              <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <div className="font-semibold">Menunggu Izin Produksi · {ready.reason}</div>
                <div className="text-xs">WO tetap di status Menunggu Izin Produksi sampai DP terverifikasi atau Owner menyetujui produksi tanpa menunggu DP.</div>
              </div>
            )}
          {isConfirmed && so.release_status !== 'none' && (
            <div className="mt-3 space-y-1 rounded-xl border border-slate-200 p-3 text-xs">
              <div className="font-semibold text-sm">Permohonan produksi tanpa menunggu DP · {({ requested: 'menunggu Owner', approved: 'disetujui', rejected: 'ditolak' } as Record<string, string>)[so.release_status]}</div>
              <div>Alasan: {so.release_note}</div>
              <div>Terverifikasi dibayar {rupiah(so.release_paid ?? 0)} · sisa tagihan {rupiah(so.release_remaining ?? 0)}</div>
              <div>Komitmen bayar pelanggan: {tanggal(so.release_commit_date)}</div>
              <div className="text-slate-500">Diajukan {userName(so.release_requested_by)}, {when(so.release_requested_at)}</div>
              {so.released_at && <div className="text-slate-500">{so.release_status === 'approved' ? 'Disetujui' : 'Ditolak'} {userName(so.released_by)}, {when(so.released_at)}{so.release_decision_note ? ` · ${so.release_decision_note}` : ''}</div>}
              {so.release_status === 'rejected' && <div className="font-semibold">Produksi ditahan; follow up pembayaran DP ke pelanggan.</div>}
              {so.release_status === 'approved' && <div className="text-slate-500">Izin hanya membuka produksi: invoice tetap ditagih dan barang tidak diserahkan sebelum lunas.</div>}
            </div>
          )}
          {isConfirmed && !so.production_ready && so.release_status !== 'requested' && seller && (
            <button className="btn btn-ghost mt-3 w-full" onClick={() => open('release')}>Ajukan produksi tanpa menunggu DP</button>
          )}
          {isConfirmed && so.release_status === 'requested' && isOwner(user) && (
            <button className="btn btn-primary mt-3 w-full" onClick={() => open('decide')}>Tinjau permohonan</button>
          )}

          <h2 className="mb-4 mt-8 font-semibold">Invoice</h2>
          {invoices.length === 0 && <p className="mb-3 text-xs text-slate-500">{isDraft ? 'Invoice DP terbit saat pesanan dikonfirmasi.' : so.dp_type === 'none' || Number(so.total) === 0 ? 'Tanpa DP: seluruh nilai ditagih lewat "Tagih sisa pembayaran".' : 'Invoice DP terbit otomatis.'}</p>}
          {invoices.map((i) => (
            <Link key={i.id} to={`/invoice/${i.id}`} className="mb-3 block rounded-lg border border-slate-200 p-4 hover:border-brand">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-slate-500">{i.invoice_type === 'dp' ? 'Down Payment' : 'Pelunasan'}</span>
                <Badge cls={INVOICE_STATUS[i.status].cls}>{INVOICE_STATUS[i.status].label}</Badge>
              </div>
              <div className="mt-1 text-sm font-medium">{i.invoice_number}</div>
              <div className="mt-1 flex justify-between text-sm"><span>{rupiah(i.amount)}</span><span className="text-slate-500">jatuh tempo {tanggal(i.due_date)}</span></div>
            </Link>
          ))}
          {isConfirmed && !pelunasan && billed < Number(so.total) && seller && (
            <>
              <button className="btn btn-lime w-full" disabled={busy} onClick={() => window.confirm(`Terbitkan invoice sisa pembayaran ${rupiah(Number(so.total) - billed)}?`) && rpc('issue_final_invoice', { p_so: so.id })}>Tagih sisa pembayaran</button>
              <p className="mt-2 text-xs text-slate-500">Terbit otomatis saat semua WO menjadi Produk Jadi. Bisa diterbitkan lebih awal.</p>
            </>
          )}
          {isConfirmed && <div className="mt-2 flex justify-between text-xs text-slate-500"><span>Terbayar terverifikasi</span><span className="font-semibold text-ink">{rupiah(paidTotal)} / {rupiah(so.total)}</span></div>}

          <h2 className="mb-4 mt-8 font-semibold">Produksi</h2>
          {wos.map((w) => (
            <Link key={w.id} to={`/work-order/${w.id}`} className="mb-3 flex items-center justify-between rounded-xl border border-slate-200 p-4 hover:border-brand">
              <div><div className="text-sm font-semibold">{w.wo_number}</div><div className="text-xs text-slate-500">target {tanggal(w.target_date)}</div></div>
              {!so.production_ready && w.stage === 'persiapan' ? <Badge cls="bg-amber-100 text-amber-900">Menunggu Izin Produksi</Badge> : <Badge cls={STAGE_CLS[w.stage]}>{woStageLabel(w.stage)}</Badge>}
            </Link>
          ))}
          {wos.length === 0 && (isConfirmed
            ? (canProduce(user) ? <button className="btn btn-primary w-full" onClick={() => setCreatingWo(true)}>Buat Work Order</button>
              : <p className="text-xs text-slate-500">{needsWo ? 'Menunggu tim produksi membuat Work Order.' : 'Tidak ada produk yang diproduksi sendiri.'}</p>)
            : <p className="text-xs text-slate-500">Work Order dibuat otomatis saat pesanan dikonfirmasi, dengan status Menunggu Izin Produksi.</p>)}

          <h2 className="mb-4 mt-8 font-semibold">PO Proyek</h2>
          {pos.map((p) => (
            <Link key={p.id} to={`/purchase-order/${p.id}`} className="mb-3 flex items-center justify-between rounded-xl border border-slate-200 p-4 hover:border-brand">
              <div><div className="text-sm font-semibold">{p.po_number}</div><div className="text-xs text-slate-500">{rupiah(p.total)}</div></div>
              <Badge cls={PO_STATUS[p.status].cls}>{PO_STATUS[p.status].label}</Badge>
            </Link>
          ))}
          {pos.length === 0 && <p className="mb-3 text-xs text-slate-500">Belum ada PO khusus untuk pesanan ini.</p>}
          {isOwner(user) && so.production_ready && !so.delivered_at && <button className="btn btn-ghost w-full" onClick={() => setCreatingPo(true)}>Buat PO Proyek</button>}

          {hpp && Number(hpp.total_hpp) > 0 && (
            <>
              <h2 className="mb-1 mt-8 font-semibold">HPP & Margin proyek</h2>
              <p className="mb-3 text-xs text-slate-500">{so.delivered_at ? 'Final: pesanan sudah diserahkan.' : 'Biaya PO maklun langsung menjadi HPP pesanan ini saat barang diterima (tidak lewat BOM). Barang dari stok dibukukan saat diserahkan.'}</p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Bahan baku (WO)</span><span>{rupiah(hpp.material_cost)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">PO maklun proyek</span><span>{rupiah(hpp.maklun_cost)}</span></div>
                {Number(hpp.goods_cost) > 0 && <div className="flex justify-between"><span className="text-slate-500">Barang dari stok</span><span>{rupiah(hpp.goods_cost)}</span></div>}
                <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold"><span>Total HPP</span><span>{rupiah(hpp.total_hpp)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Margin kotor</span><span className="font-semibold">{rupiah(Number(so.total) - Number(hpp.total_hpp))} ({Math.round(((Number(so.total) - Number(hpp.total_hpp)) / Math.max(Number(so.total), 1)) * 100)}%)</span></div>
              </div>
            </>
          )}
        </div>
      </div>

      <Modal title="Konfirmasi Pesanan & Persetujuan Desain" open={dialog === 'confirm'} onClose={() => setDialog(null)} wide>
        <ErrorBox error={error} />
        <p className="mb-3 text-sm text-slate-600">Pastikan pelanggan sudah menyetujui seluruh isi pesanan di bawah. Bila pelanggan minta perubahan, tutup dialog ini, perbaiki pesanan atau desain, lalu kirim ulang untuk disetujui.</p>
        <div className="mb-4 rounded-xl bg-slate-50 p-4 text-sm">
          <table className="w-full"><tbody>
            {items.map((i, k) => <tr key={k}><td className="py-1">{i.description}</td><td className="py-1 text-right">{i.qty} × {rupiah(i.unit_price)}</td><td className="py-1 text-right font-semibold">{rupiah(i.qty * i.unit_price)}</td></tr>)}
          </tbody></table>
          <div className="mt-2 grid gap-2 border-t border-slate-200 pt-2 md:grid-cols-2">
            <div>Total: <b>{rupiah(total)}</b>{discount > 0 ? ` (diskon ${rupiah(discount)})` : ''}</div>
            <div>DP: <b>{dpLabel(dpType, dpValue)}</b> = {rupiah(dpAmount(dpType, dpValue, total))}</div>
            <div>Deadline: <b>{tanggal(eventDate)}</b></div>
            <div>Desain final: <b>{designVersion}</b> · <a className="text-brand" href={driveLink} target="_blank" rel="noreferrer">buka ↗</a></div>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Disetujui melalui">
            <select className="input" value={f.channel ?? 'whatsapp'} onChange={(e) => setF({ ...f, channel: e.target.value })}>
              {Object.entries(APPROVAL_CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Bukti persetujuan (link screenshot / dokumen)">
            <input className="input" placeholder="https://drive.google.com/… atau keterangan" value={f.proof ?? ''} onChange={(e) => setF({ ...f, proof: e.target.value })} />
          </Field>
          <Field label="Catatan (opsional)" className="md:col-span-2">
            <input className="input" value={f.note ?? ''} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </div>
        <p className="mt-3 text-xs text-slate-500">Setelah dikonfirmasi: lead menjadi Won, invoice DP terbit, Work Order dibuat dengan status Menunggu Izin Produksi, dan isi pesanan terkunci.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setDialog(null)}>Batal</button>
          <button className="btn btn-lime" disabled={busy || !(f.proof ?? '').trim()} onClick={() => rpc('confirm_sales_order', { p_so: so.id, p_channel: (f.channel ?? 'whatsapp') as ApprovalChannel, p_proof: f.proof, p_note: f.note || null }, true)}>Pelanggan sudah setuju · Konfirmasi SO</button>
        </div>
      </Modal>

      <Modal title="Ajukan produksi tanpa menunggu DP" open={dialog === 'release'} onClose={() => setDialog(null)}>
        <ErrorBox error={error} />
        <div className="mb-3 rounded-xl bg-slate-50 p-3 text-sm">
          <div>Order: <b>{so.so_number}</b> · {contact?.organization_name || contact?.name}</div>
          <div>Terverifikasi dibayar: <b>{rupiah(paidTotal)}</b> · sisa tagihan <b>{rupiah(Number(so.total) - paidTotal)}</b></div>
        </div>
        <Field label="Alasan permohonan"><textarea className="input" rows={3} value={f.reason ?? ''} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="mis. deadline mepet, pelanggan lama, DP dijanjikan Senin" /></Field>
        <Field label="Tanggal komitmen pembayaran pelanggan" className="mt-3"><input className="input" type="date" value={f.commit ?? ''} onChange={(e) => setF({ ...f, commit: e.target.value })} /></Field>
        <p className="mt-3 text-xs text-slate-500">Owner akan meninjau. Izin hanya membuka produksi; invoice tetap ditagih dan barang tidak diserahkan sebelum lunas.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setDialog(null)}>Batal</button>
          <button className="btn btn-primary" disabled={busy || !(f.reason ?? '').trim() || !f.commit} onClick={() => rpc('request_production_release', { p_so: so.id, p_reason: f.reason, p_commit_date: f.commit })}>Kirim ke Owner</button>
        </div>
      </Modal>

      <Modal title="Tinjau izin produksi tanpa menunggu DP" open={dialog === 'decide'} onClose={() => setDialog(null)}>
        <ErrorBox error={error} />
        <div className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm">
          <div>Order: <b>{so.so_number}</b> · {contact?.organization_name || contact?.name} · {rupiah(so.total)}</div>
          <div>Alasan: {so.release_note}</div>
          <div>Terverifikasi dibayar {rupiah(paidTotal)} · sisa tagihan {rupiah(Number(so.total) - paidTotal)}</div>
          <div>Komitmen bayar pelanggan: <b>{tanggal(so.release_commit_date)}</b></div>
          <div className="text-xs text-slate-500">Diajukan {userName(so.release_requested_by)}, {when(so.release_requested_at)}</div>
        </div>
        <Field label="Catatan keputusan (wajib bila ditolak)" className="mt-3"><input className="input" value={f.note ?? ''} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-danger" disabled={busy || !(f.note ?? '').trim()} onClick={() => rpc('decide_production_release', { p_so: so.id, p_approve: false, p_note: f.note })}>Tolak · tahan produksi</button>
          <button className="btn btn-lime" disabled={busy} onClick={() => rpc('decide_production_release', { p_so: so.id, p_approve: true, p_note: f.note || null })}>Setujui produksi</button>
        </div>
      </Modal>

      <Modal title="Serahkan barang" open={dialog === 'handover'} onClose={() => setDialog(null)}>
        <ErrorBox error={error} />
        <div className="mb-3 flex gap-2">
          {(['diambil', 'dikirim'] as const).map((m) => <button key={m} className={`btn flex-1 ${f.method === m ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setF({ ...f, method: m })}>{m === 'diambil' ? 'Diambil pelanggan' : 'Dikirim lewat kurir'}</button>)}
        </div>
        {f.method === 'diambil' ? <>
          <Field label="Nama penerima"><input className="input" value={f.receiver ?? ''} onChange={(e) => setF({ ...f, receiver: e.target.value })} /></Field>
          <Field label="Bukti serah terima (link foto / tanda terima)" className="mt-3"><input className="input" value={f.proof ?? ''} onChange={(e) => setF({ ...f, proof: e.target.value })} /></Field>
          <p className="mt-3 text-xs text-slate-500">Barang langsung tercatat diterima: Order Selesai.</p>
        </> : <>
          <Field label="Kurir / ekspedisi"><input className="input" value={f.courier ?? ''} onChange={(e) => setF({ ...f, courier: e.target.value })} placeholder="JNE, J&T, Lalamove…" /></Field>
          <Field label="Nomor resi" className="mt-3"><input className="input" value={f.tracking ?? ''} onChange={(e) => setF({ ...f, tracking: e.target.value })} /></Field>
          <p className="mt-3 text-xs text-slate-500">Setelah pelanggan menerima, klik "Konfirmasi Barang Diterima" untuk menyelesaikan order.</p>
        </>}
        <p className="mt-2 text-xs text-slate-500">Barang dari stok dibukukan sebagai HPP dan pendapatan diakui saat barang diserahkan.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setDialog(null)}>Batal</button>
          <button className="btn btn-lime" disabled={busy || (f.method === 'diambil' ? !(f.receiver ?? '').trim() : !(f.courier ?? '').trim() || !(f.tracking ?? '').trim())}
            onClick={() => rpc('handover_sales_order', { p_so: so.id, p_method: f.method, p_courier: f.courier || null, p_tracking: f.tracking || null, p_receiver: f.receiver || null, p_proof: f.proof || null })}>Serahkan</button>
        </div>
      </Modal>

      <Modal title="Konfirmasi barang diterima" open={dialog === 'receipt'} onClose={() => setDialog(null)}>
        <ErrorBox error={error} />
        <Field label="Nama penerima"><input className="input" value={f.receiver ?? ''} onChange={(e) => setF({ ...f, receiver: e.target.value })} /></Field>
        <Field label="Bukti terima (link foto / tracking kurir)" className="mt-3"><input className="input" value={f.proof ?? ''} onChange={(e) => setF({ ...f, proof: e.target.value })} /></Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setDialog(null)}>Batal</button>
          <button className="btn btn-lime" disabled={busy || !(f.receiver ?? '').trim()} onClick={() => rpc('confirm_so_receipt', { p_so: so.id, p_receiver: f.receiver, p_proof: f.proof || null })}>Diterima · Order Selesai</button>
        </div>
      </Modal>

      <Modal title="Kembalikan ke Draft" open={dialog === 'reopen'} onClose={() => setDialog(null)}>
        <ErrorBox error={error} />
        <p className="mb-3 text-sm text-slate-600">Dipakai bila pelanggan minta perubahan setelah menyetujui. Invoice DP yang belum dibayar dan Work Order yang belum dikerjakan akan dihapus, lalu pesanan perlu disetujui ulang.</p>
        <Field label="Alasan"><input className="input" value={f.reason ?? ''} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setDialog(null)}>Batal</button>
          <button className="btn btn-danger" disabled={busy || !(f.reason ?? '').trim()} onClick={() => rpc('reopen_sales_order', { p_so: so.id, p_reason: f.reason })}>Kembalikan ke Draft</button>
        </div>
      </Modal>

      {printKind === 'so' ? (
        <PrintDoc
          title="Sales Order"
          number={so.so_number}
          parties={[{ label: 'Pemesan', ...customer }]}
          meta={[
            ['Tanggal', tanggal(so.created_at)],
            ['Tanggal event', tanggal(so.event_date)],
            ...(quotationNo ? [['Dari penawaran', quotationNo] as [string, string]] : []),
            ['Status DP', !dp ? 'Tanpa DP' : so.dp_reconciled ? 'Lunas' : 'Menunggu'],
            ...(so.design_version ? [['Versi desain', so.design_version] as [string, string]] : []),
          ]}
        >
          <PrintItems rows={items.map((it) => ({ desc: it.description, qty: Number(it.qty), price: Number(it.unit_price), total: Number(it.qty) * Number(it.unit_price) }))} />
          <PrintSummary
            rows={[['Subtotal', subtotal], ...(discount > 0 ? [['Diskon', -discount] as [string, number]] : [])]}
            grand={['Total', Number(so.total)]}
            notes={<>
              <PrintNote title="Termin pembayaran" text={invoices.map((i) => `${i.invoice_type === 'dp' ? 'DP' : 'Pelunasan'} ${rupiah(i.amount)} · ${i.invoice_number} · ${INVOICE_STATUS[i.status].label}`).join('\n')} />
              {so.drive_link && <PrintNote title="File desain" text={so.drive_link} />}
            </>}
          />
          <PrintSignatures blocks={[{ label: 'Hormat kami,', ...signer }, { label: 'Pemesan,', name: contact?.name, title: contact?.organization_name }]} />
        </PrintDoc>
      ) : (
        <PrintDoc
          title="Surat Jalan"
          number={so.so_number.replace(/^SO/, 'SJ')}
          footnote="Barang telah diterima dalam keadaan baik dan jumlah sesuai."
          parties={[{ label: 'Dikirim kepada', ...customer }, { label: 'Dari', name: company?.name, lines: [company?.address, company?.phone] }]}
          meta={[
            ['Tanggal kirim', tanggal(so.delivered_at ?? new Date().toISOString())],
            ...(so.tracking_no ? [['Kurir · resi', `${so.courier ?? ''} · ${so.tracking_no}`] as [string, string]] : []),
            ['Sales Order', so.so_number],
            ['Tanggal event', tanggal(so.event_date)],
            ['Jumlah koli', '…………'],
          ]}
        >
          <PrintItems prices={false} rows={items.map((it) => ({ desc: it.description, qty: Number(it.qty), unit: 'pcs' }))}
            extra={{ label: 'Diterima ✓', render: () => <span className="inline-block h-[4.5mm] w-[4.5mm] rounded-sm border border-ink align-middle" /> }} />
          <div className="mt-6"><PrintNote title="Catatan" text="Mohon periksa jumlah dan kondisi barang saat diterima. Keluhan paling lambat 2×24 jam setelah barang diterima." /></div>
          <PrintSignatures blocks={[
            { label: 'Pengirim,', name: null, title: company?.name },
            { label: 'Kurir / ekspedisi,', name: null, title: 'Nama & no. resi' },
            { label: 'Penerima,', name: null, title: contact?.organization_name || contact?.name },
          ]} />
        </PrintDoc>
      )}
      <SendWhatsApp open={!!wa} onClose={() => setWa(null)} docType={wa === 'sj' ? 'surat_jalan' : 'so'}
        fileName={`${(wa === 'sj' ? so.so_number.replace(/^SO/, 'SJ') : so.so_number).replace(/[^\w.-]+/g, '-')}.pdf`} phone={contact?.phone} leadId={so.lead_id}
        vars={{ nama: contact?.name, nomor: wa === 'sj' ? so.so_number.replace(/^SO/, 'SJ') : so.so_number, total: rupiah(so.total), tanggal_acara: tanggal(so.event_date) }} />
      <CreateWorkOrder open={creatingWo} onClose={() => setCreatingWo(false)} presetSo={so} />
      <CreatePurchaseOrder open={creatingPo} onClose={() => setCreatingPo(false)} presetSo={so} />
    </div>
  )
}
