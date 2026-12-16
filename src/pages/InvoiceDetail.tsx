import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { isOwner, useAuth } from '../lib/auth'
import { Badge, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { PrintDoc, PrintItems, PrintNote, PrintSignatures, PrintSummary, useCompany } from '../components/PrintDoc'
import { errMsg, INVOICE_STATUS, rupiah, tanggal } from '../lib/format'
import type { Contact, Invoice, Item, SalesOrder } from '../lib/types'

interface Payment { id: string; amount: number; paid_at: string; notes: string | null; bank_account_id: string | null }
interface Bank { id: string; name: string; bank_name: string | null; account_number: string | null }

export default function InvoiceDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const [inv, setInv] = useState<Invoice | null>(null)
  const [so, setSo] = useState<SalesOrder | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [paying, setPaying] = useState(false)
  const [pay, setPay] = useState({ amount: '', bank_account_id: '', paid_at: new Date().toISOString().slice(0, 10), notes: '' })
  const [error, setError] = useState<string | null>(null)
  const owner = isOwner(user)
  const company = useCompany()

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
    if (owner) {
      const { data: p } = await supabase.from('payments').select('*').eq('invoice_id', i.id).order('paid_at')
      setPayments((p as Payment[]) ?? [])
    }
    setInv(i)
  }, [id, owner])

  useEffect(() => {
    load()
    if (owner) supabase.from('bank_accounts').select('*').order('name').then(({ data }) => setBanks((data as Bank[]) ?? []))
  }, [load, owner])

  if (!inv || !so) return <div className="text-sm text-slate-400">Memuat…</div>
  const outstanding = Number(inv.amount) - Number(inv.amount_paid)

  const recordPayment = async () => {
    setError(null)
    const { error } = await supabase.from('payments').insert({
      invoice_id: inv.id, amount: Number(pay.amount), bank_account_id: pay.bank_account_id || null,
      paid_at: new Date(pay.paid_at).toISOString(), notes: pay.notes || null, recorded_by: user!.id,
    })
    if (error) return setError(errMsg(error))
    setPaying(false)
    load()
  }

  return (
    <div>
      <PageHeader
        title={inv.invoice_number}
        subtitle={`Invoice ${inv.invoice_type === 'dp' ? 'Down Payment' : 'Pelunasan'} · ${so.so_number}`}
        actions={<>
          <Badge cls={`${INVOICE_STATUS[inv.status].cls} self-center`}>{INVOICE_STATUS[inv.status].label}</Badge>
          <Link className="btn btn-ghost" to={`/sales-order/${so.id}`}>Lihat SO</Link>
          <button className="btn btn-ghost" onClick={() => window.print()}>Cetak / PDF</button>
          {owner && inv.status !== 'paid' && (
            <button className="btn btn-lime" onClick={() => { setPay((p) => ({ ...p, amount: String(outstanding) })); setPaying(true) }}>Catat Pembayaran</button>
          )}
        </>}
      />
      <ErrorBox error={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card print-area p-8 lg:col-span-2">
          <div className="mb-6 grid grid-cols-3 gap-6 text-sm">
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
          <div className="ml-auto w-72 space-y-2 text-sm">
            {Number(so.discount) > 0 && <div className="flex justify-between"><span className="text-slate-500">Diskon</span><span>-{rupiah(so.discount)}</span></div>}
            <div className="flex justify-between"><span className="text-slate-500">Total Sales Order</span><span>{rupiah(so.total)}</span></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold">
              <span>Tagihan {inv.invoice_type === 'dp' ? 'DP' : 'Pelunasan'}</span><span>{rupiah(inv.amount)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Sudah dibayar</span><span>{rupiah(inv.amount_paid)}</span></div>
            <div className="flex justify-between font-semibold text-brand"><span>Sisa tagihan</span><span>{rupiah(outstanding)}</span></div>
          </div>
        </div>
        <div className="card no-print h-fit p-6">
          <h2 className="mb-4 font-semibold">Pembayaran</h2>
          {!owner && <p className="text-sm text-slate-500">Rekonsiliasi pembayaran hanya bisa dilakukan oleh Owner.</p>}
          {owner && payments.length === 0 && <p className="text-sm text-slate-400">Belum ada pembayaran.</p>}
          {payments.map((p) => (
            <div key={p.id} className="mb-2 flex justify-between border-b border-slate-100 pb-2 text-sm">
              <div><div>{tanggal(p.paid_at)}</div><div className="text-xs text-slate-500">{banks.find((b) => b.id === p.bank_account_id)?.name ?? '-'} {p.notes && `· ${p.notes}`}</div></div>
              <div className="font-medium">{rupiah(p.amount)}</div>
            </div>
          ))}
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

      <Modal title="Catat Pembayaran" open={paying} onClose={() => setPaying(false)}>
        <div className="space-y-4">
          <Field label="Jumlah (Rp)"><input className="input" type="number" min="1" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
          <Field label="Tanggal bayar"><input className="input" type="date" value={pay.paid_at} onChange={(e) => setPay({ ...pay, paid_at: e.target.value })} /></Field>
          <Field label="Rekening tujuan">
            <select className="input" value={pay.bank_account_id} onChange={(e) => setPay({ ...pay, bank_account_id: e.target.value })}>
              <option value="">{banks.length ? 'Pilih rekening…' : 'Belum ada rekening (opsional)'}</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.name} {b.account_number && `· ${b.account_number}`}</option>)}
            </select>
          </Field>
          <Field label="Catatan"><input className="input" placeholder="mis. transfer BCA a.n. bendahara BEM" value={pay.notes} onChange={(e) => setPay({ ...pay, notes: e.target.value })} /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setPaying(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!Number(pay.amount)} onClick={recordPayment}>Simpan Pembayaran</button>
        </div>
      </Modal>
    </div>
  )
}
