import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { SendWhatsApp } from '../components/SendWhatsApp'
import { supabase } from '../lib/supabase'
import { DocFlow } from '../components/DocFlow'
import { canProduce, canSell, isOwner, isSuperadmin, useAuth } from '../lib/auth'
import { useModuleOn } from '../lib/modules'
import { CreateWorkOrder, STAGE_CLS } from './WorkOrders'
import { Badge, ErrorBox, Field, PageHeader } from '../components/ui'
import { ItemsEditor, saveItems } from '../components/ItemsEditor'
import { errMsg, INVOICE_STATUS, PO_STATUS, rupiah, tanggal, woStageLabel } from '../lib/format'
import { SO_STATUS } from './SalesOrders'
import { PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { MessageCircle, Printer, Truck } from 'lucide-react'
import type { Contact, DpType, Invoice, Item, Product, PurchaseOrder, SalesOrder, StartRule, WorkOrder } from '../lib/types'
import { DpEditor, dpAmount, dpLabel, readiness, START_RULE } from '../components/DpEditor'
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
  const [startRule, setStartRule] = useState<StartRule>('dp_paid')
  const [releaseNote, setReleaseNote] = useState('')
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
    setStartRule(s.start_rule ?? 'dp_paid')
    setReleaseNote(s.release_note ?? '')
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
    supabase.from('products').select('*').in('product_type', ['manufactured', 'maklun', 'service']).order('sku').order('name').then(({ data }) => setProducts((data as Product[]) ?? []))
  }, [load])

  if (!so) return <div className="text-sm text-slate-400">Memuat…</div>

  const dp = invoices.find((i) => i.invoice_type === 'dp')
  const pelunasan = invoices.find((i) => i.invoice_type === 'pelunasan')
  const editable = canSell(user) && so.status !== 'cancelled'
  // items and price are locked once the DP has been paid or the final invoice exists
  const itemsEditable = editable && !so.dp_reconciled && !pelunasan && (!dp || dp.status === 'unpaid')
  const subtotal = items.reduce((a, i) => a + i.qty * i.unit_price, 0)
  // DP terms can change until something has been paid on the DP or the goods have left
  const dpPaid = Number(dp?.amount_paid ?? 0) > 0
  const dpEditable = editable && !so.delivered_at && !dpPaid
  const ruleEditable = isOwner(user) && so.status !== 'cancelled' && !so.delivered_at
  const total = Math.max(subtotal - discount, 0)
  const ready = readiness(so, !!dp && Number(dp.amount) > 0)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      if (itemsEditable) await saveItems(supabase, 'sales_order_items', 'sales_order_id', so.id, original, items)
      const { error } = await supabase.from('sales_orders').update({
        drive_link: driveLink || null, event_date: eventDate || null, ...(itemsEditable ? { discount } : {}),
        ...(dpEditable ? { dp_type: dpType, dp_value: dpType === 'none' ? null : dpValue } : {}),
        ...(ruleEditable ? { start_rule: startRule, release_note: startRule === 'released' ? releaseNote || null : null } : {}),
      }).eq('id', so.id)
      if (error) throw error
      await load()
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      setError(errMsg(e))
    }
    setBusy(false)
  }

  const needsWo = items.some((i) => products.find((p) => p.id === i.product_id)?.product_type === 'manufactured')
  const woDone = wos.some((w) => w.stage === 'selesai')
  const openPo = pos.filter((p) => p.status === 'draft' || p.status === 'ordered')
  const readyToShip = so.production_ready && !so.delivered_at && so.status !== 'cancelled' && (!needsWo || woDone) && openPo.length === 0

  const deliver = async () => {
    if (!window.confirm('Tandai barang sudah dikirim? Barang dari stok dibukukan sebagai HPP pesanan ini (PO maklun sudah jadi HPP saat diterima), lalu Invoice Pelunasan terbit otomatis.')) return
    setBusy(true)
    setError(null)
    const { error } = await supabase.rpc('deliver_sales_order', { p_so: so.id })
    if (error) setError(errMsg(error))
    await load()
    setBusy(false)
  }

  const cancel = async () => {
    if (!window.confirm('Batalkan Sales Order ini?')) return
    const { error } = await supabase.from('sales_orders').update({ status: 'cancelled' }).eq('id', so.id)
    if (error) setError(errMsg(error))
    load()
  }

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
          {so.delivered_at ? <Badge cls="bg-night text-lime self-center">Terkirim {tanggal(so.delivered_at)}</Badge>
            : <Badge cls={`${ready.ready ? 'bg-lime text-ink' : 'bg-slate-100 text-ink'} self-center`}>{ready.label}</Badge>}
          <button className="btn btn-ghost" onClick={() => doPrint('so')}><Printer size={16} />Cetak SO</button>
          {so.production_ready && <button className="btn btn-ghost" onClick={() => doPrint('sj')}><Truck size={16} />Surat Jalan</button>}
          {canSell(user) && waOn && <button className="btn btn-ghost" onClick={() => { setPrintKind('so'); setWa('so') }}><MessageCircle size={16} />Kirim SO</button>}
          {canSell(user) && waOn && so.production_ready && <button className="btn btn-ghost" onClick={() => { setPrintKind('sj'); setWa('sj') }}><MessageCircle size={16} />Kirim Surat Jalan</button>}
          {editable && <button className="btn btn-primary" disabled={busy} onClick={save}>{saved ? 'Tersimpan ✓' : 'Simpan'}</button>}
          {editable && !so.dp_reconciled && !so.delivered_at && <button className="btn btn-danger" onClick={cancel}>Batalkan SO</button>}
        </>}
      />
      <ErrorBox error={error} />
      <DocFlow soId={so.id} current={so.id} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card p-6 lg:col-span-2">
          <div className="mb-6 grid gap-4 md:grid-cols-2">
            <Field label="Tanggal event">
              {editable ? <input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /> : <div className="text-sm">{tanggal(so.event_date)}</div>}
            </Field>
            <Field label="Link Google Drive (desain / kriteria)">
              {editable ? <input className="input" type="url" placeholder="https://drive.google.com/…" value={driveLink} onChange={(e) => setDriveLink(e.target.value)} />
                : so.drive_link ? <a className="text-sm text-brand" href={so.drive_link} target="_blank" rel="noreferrer">Buka folder desain ↗</a> : <div className="text-sm">-</div>}
            </Field>
            {editable && so.drive_link && <a className="text-sm text-brand md:col-span-2" href={so.drive_link} target="_blank" rel="noreferrer">Buka folder desain ↗</a>}
          </div>
          {!itemsEditable && editable && <p className="mb-3 text-xs text-slate-500">Item dan harga terkunci karena DP sudah dibayar atau invoice pelunasan sudah terbit.</p>}
          <ItemsEditor items={items} products={products} readOnly={!itemsEditable} onChange={setItems} />
          <div className="ml-auto mt-6 w-full space-y-2 text-sm md:w-72">
            <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{rupiah(subtotal)}</span></div>
            <div className="flex items-center justify-between gap-4"><span className="text-slate-500">Diskon</span>
              {itemsEditable ? <input className="input w-36 text-right" type="number" min="0" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} /> : <span>{rupiah(discount)}</span>}
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span>{rupiah(Math.max(subtotal - discount, 0))}</span></div>
          </div>
        </div>

        <div className="card h-fit p-6">
          <h2 className="mb-3 font-semibold">Pembayaran & mulai produksi</h2>
          <div className="label">Uang muka (DP)</div>
          {dpEditable
            ? <DpEditor type={dpType} value={dpValue} total={total} onChange={(t, v) => { setDpType(t); setDpValue(v) }} />
            : <div className="flex justify-between text-sm"><span>{dpLabel(so.dp_type, so.dp_value)}</span><span className="font-semibold">{rupiah(dpAmount(so.dp_type, so.dp_value, Number(so.total)))}</span></div>}
          {editable && !dpEditable && !so.delivered_at && <p className="mt-1 text-xs text-slate-500">DP sudah dibayar, nominalnya tidak bisa diubah lagi.</p>}
          <div className="label mt-4">Syarat mulai produksi</div>
          {ruleEditable ? (
            <div className="space-y-2">
              <select className="input" value={startRule} onChange={(e) => setStartRule(e.target.value as StartRule)}>
                {(Object.keys(START_RULE) as StartRule[]).map((k) => <option key={k} value={k}>{START_RULE[k].label}</option>)}
              </select>
              {startRule === 'released' && <input className="input" placeholder="Alasan (mis. pelanggan lama, bayar di akhir)" value={releaseNote} onChange={(e) => setReleaseNote(e.target.value)} />}
              <p className="text-xs text-slate-500">{START_RULE[startRule].hint} Klik Simpan untuk menerapkan.</p>
            </div>
          ) : (
            <div className="text-sm">{START_RULE[so.start_rule ?? 'dp_paid'].label}{so.start_rule === 'released' && so.release_note ? <span className="text-slate-500"> · {so.release_note}</span> : null}</div>
          )}
          {so.start_rule === 'released' && so.released_at && <p className="mt-1 text-xs text-slate-500">Diizinkan {tanggal(so.released_at)}</p>}

          <h2 className="mb-4 mt-8 font-semibold">Invoice</h2>
          {invoices.length === 0 && <p className="mb-3 text-xs text-slate-500">{so.dp_type === 'none' || Number(so.total) === 0 ? 'Tanpa DP: invoice pelunasan terbit saat barang dikirim.' : 'Invoice DP terbit otomatis.'}</p>}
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
          {!pelunasan && !so.delivered_at && so.status !== 'cancelled' && (
            <>
              <button className="btn btn-lime w-full" disabled={busy || !readyToShip} onClick={deliver}>Tandai Barang Terkirim</button>
              <p className="mt-2 text-xs text-slate-500">
                {!so.production_ready ? 'Tersedia setelah syarat DP terpenuhi.' : needsWo && !woDone ? 'Tersedia setelah Work Order selesai.' : openPo.length ? `Menunggu barang maklun datang: ${openPo.map((p) => p.po_number).join(', ')}.` : 'Invoice Pelunasan terbit otomatis saat barang ditandai terkirim.'}
              </p>
            </>
          )}
          {!so.production_ready && so.status !== 'cancelled' && <p className="mt-3 text-xs text-slate-500">Purchase Order proyek dan Work Order baru bisa dibuat setelah syarat DP terpenuhi. Owner bisa mengubah "Syarat mulai produksi" di atas.</p>}
          <h2 className="mb-4 mt-8 font-semibold">Produksi</h2>
          {wos.map((w) => (
            <Link key={w.id} to={`/work-order/${w.id}`} className="mb-3 flex items-center justify-between rounded-xl border border-slate-200 p-4 hover:border-brand">
              <div><div className="text-sm font-semibold">{w.wo_number}</div><div className="text-xs text-slate-500">target {tanggal(w.target_date)}</div></div>
              <Badge cls={STAGE_CLS[w.stage]}>{woStageLabel(w.stage)}</Badge>
            </Link>
          ))}
          {wos.length === 0 && (so.production_ready
            ? (canProduce(user) ? <button className="btn btn-primary w-full" onClick={() => setCreatingWo(true)}>Buat Work Order</button>
              : <p className="text-xs text-slate-500">Siap produksi. Menunggu tim produksi membuat Work Order.</p>)
            : <p className="text-xs text-slate-500">Belum bisa dibuat: menunggu DP.</p>)}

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
              <p className="mb-3 text-xs text-slate-500">{so.delivered_at ? 'Final: pesanan sudah dikirim.' : 'Biaya PO maklun langsung menjadi HPP pesanan ini saat barang diterima (tidak lewat BOM). Barang dari stok dibukukan saat dikirim.'}</p>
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
