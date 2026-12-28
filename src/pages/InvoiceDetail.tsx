import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { MessageCircle } from 'lucide-react'
import { SendWhatsApp } from '../components/SendWhatsApp'
import { supabase } from '../lib/supabase'
import { canSell, isOwner, isSuperadmin, useAuth } from '../lib/auth'
import { useModuleOn } from '../lib/modules'
import { Badge, PageHeader } from '../components/ui'
import { ReconcilePanel } from '../components/ReconcilePanel'
import { DocFlow } from '../components/DocFlow'
import { PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { INVOICE_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, Invoice, Item, SalesOrder } from '../lib/types'


export default function InvoiceDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const waOn = useModuleOn('whatsapp', isSuperadmin(user))
  const [inv, setInv] = useState<Invoice | null>(null)
  const [so, setSo] = useState<SalesOrder | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const owner = isOwner(user)
  const company = useCompany()
  const [params, setParams] = useSearchParams()
  const [wa, setWa] = useState(false)
  useEffect(() => { if (params.get('wa')) { setWa(true); setParams({}, { replace: true }) } }, [params, setParams])

  const load = useCallback(async () => {
    const { data } = await supabase.from('invoices').select('*').eq('id', id!).single()
    if (!data) return
    const i = data as Invoice
    const { data: s } = await supabase.from('sales_orders').select('*').eq('id', i.sales_order_id).single()
    setSo(s as SalesOrder)
    const [{ data: c }, { data: its }] = await Promise.all([
      supabase.from('contacts').select('*').eq('id', (s as SalesOrder).contact_id).single(),
      supabase.from('sales_order_items').select('*').eq('sales_order_id', i.sales_order_id).order('id'),
    ])
    setContact(c as Contact)
    setItems((its as Item[]) ?? [])
    setInv(i)
  }, [id])

  useEffect(() => { load() }, [load])

  if (!inv || !so) return <div className="text-sm text-slate-400">Memuat…</div>
  const outstanding = Number(inv.amount) - Number(inv.amount_paid)

  return (
    <div>
      <PageHeader
        title={inv.invoice_number}
        subtitle={`Invoice ${inv.invoice_type === 'dp' ? 'Down Payment' : 'Pelunasan'} · ${so.so_number}`}
        actions={<>
          <Badge cls={`${INVOICE_STATUS[inv.status].cls} self-center`}>{INVOICE_STATUS[inv.status].label}</Badge>
          <Link className="btn btn-ghost" to={`/sales-order/${so.id}`}>Lihat SO</Link>
          <button className="btn btn-ghost" onClick={() => window.print()}>Cetak / PDF</button>
          {canSell(user) && waOn && <button className="btn btn-primary" onClick={() => setWa(true)}><MessageCircle size={16} />Kirim WA</button>}
        </>}
      />
      <DocFlow soId={so.id} current={inv.id} version={inv} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card print-area p-8 lg:col-span-2">
          <div className="mb-6 grid grid-cols-1 gap-6 text-sm sm:grid-cols-3">
            <div><div className="label">Ditagihkan kepada</div>
              <div className="font-medium">{contact?.organization_name || contact?.name}</div>
              {contact?.organization_name && <div>{contact.name}</div>}
              <div className="text-slate-500">{contact?.address}</div></div>
            <div><div className="label">Tanggal</div>{tanggal(inv.created_at)}<div className="label mt-2">Jatuh tempo</div>{tanggal(inv.due_date)}</div>
            <div><div className="label">Referensi</div>{so.so_number}<div className="label mt-2">Termin</div>{inv.invoice_type === 'dp' ? 'Down Payment (DP)' : 'Pelunasan'}</div>
          </div>
          <table className="mb-6 w-full">
            <thead className="bg-slate-50"><tr><th className="th">Deskripsi</th><th className="th text-right">Qty</th><th className="th text-right">Harga</th><th className="th text-right">Jumlah</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => (
                <tr key={it.id}><td className="td">{it.description}</td><td className="td text-right">{Number(it.qty)}</td>
                  <td className="td text-right">{rupiah(it.unit_price)}</td><td className="td text-right">{rupiah(it.line_total)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="ml-auto w-full space-y-2 text-sm sm:w-72">
            {Number(so.discount) > 0 && <div className="flex justify-between"><span className="text-slate-500">Diskon</span><span>-{rupiah(so.discount)}</span></div>}
            <div className="flex justify-between"><span className="text-slate-500">Total Sales Order</span><span>{rupiah(so.total)}</span></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold">
              <span>Tagihan {inv.invoice_type === 'dp' ? 'DP' : 'Pelunasan'}</span><span>{rupiah(inv.amount)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Sudah dibayar</span><span>{rupiah(inv.amount_paid)}</span></div>
            <div className="flex justify-between font-semibold text-brand"><span>Sisa tagihan</span><span>{rupiah(outstanding)}</span></div>
          </div>
        </div>
        <div className="card no-print h-fit p-6">
          <ReconcilePanel kind="invoice" docId={inv.id} contactId={so.contact_id} outstanding={outstanding} owner={owner} onChanged={load} />
        </div>
      </div>
      <PrintDoc
        title="Invoice"
        number={inv.invoice_number}
        stamp={inv.status === 'paid' ? 'LUNAS' : undefined}
        parties={[{ label: 'Ditagihkan kepada', name: contact?.organization_name || contact?.name, lines: [contact?.organization_name ? `u.p. ${contact.name}` : null, contact?.address, [contact?.phone, contact?.email].filter(Boolean).join(' · ')] }]}
        meta={[
          ['Tanggal', tanggal(inv.created_at)],
          ['Jatuh tempo', tanggal(inv.due_date)],
          ['Termin', inv.invoice_type === 'dp' ? 'Down Payment' : 'Pelunasan'],
          ['Referensi', so.so_number],
          ...(so.event_date ? [['Tanggal event', tanggal(so.event_date)] as [string, string]] : []),
        ]}
      >
        <PrintItems rows={items.map((it) => ({ desc: it.description, qty: Number(it.qty), price: Number(it.unit_price), total: Number(it.line_total ?? Number(it.qty) * Number(it.unit_price)) }))} />
        <PrintSummary
          rows={[
            ...(Number(so.discount) > 0 ? [['Diskon', -Number(so.discount)] as [string, number]] : []),
            ['Total pesanan', Number(so.total)],
            ...(inv.invoice_type === 'pelunasan' ? [['Dikurangi DP', -(Number(so.total) - Number(inv.amount))] as [string, number]] : []),
            [`Tagihan ${inv.invoice_type === 'dp' ? 'DP' : 'pelunasan'}`, Number(inv.amount)],
            ...(Number(inv.amount_paid) > 0 ? [['Sudah dibayar', -Number(inv.amount_paid)] as [string, number]] : []),
          ]}
          grand={['Sisa tagihan', outstanding]}
          notes={<>
            <PrintNote title="Pembayaran ke rekening" text={company?.bank_info} />
            <PrintNote title="Catatan" text={company?.invoice_notes} />
          </>}
        />
        <PrintSignatures blocks={[{ label: 'Hormat kami,', name: company?.signer_name, title: company?.signer_title ? `${company.signer_title} · ${company.name}` : company?.name }]} />
      </PrintDoc>

      <SendWhatsApp open={wa} onClose={() => setWa(false)} docType={inv.invoice_type === 'dp' ? 'invoice_dp' : 'invoice_pelunasan'}
        fileName={`${inv.invoice_number.replace(/[^\w.-]+/g, '-')}.pdf`} phone={contact?.phone} leadId={so.lead_id}
        vars={{ nama: contact?.name, nomor: inv.invoice_number, total: rupiah(inv.amount), sisa: rupiah(outstanding), jatuh_tempo: tanggal(inv.due_date) }} />
    </div>
  )
}
