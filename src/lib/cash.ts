import { supabase } from './supabase'
import type { Allocation, CashCard } from './types'

export const DIRECTION = {
  in: { label: 'Dana Masuk', short: 'Masuk', cls: 'bg-lime text-ink' },
  out: { label: 'Dana Keluar', short: 'Keluar', cls: 'bg-night text-white' },
} as const

export function cardStatus(c: Pick<CashCard, 'amount' | 'remaining'>) {
  const rem = Number(c.remaining)
  if (rem <= 0) return { key: 'done', label: 'Terekonsiliasi', cls: 'bg-lime-20 text-ink' }
  if (rem < Number(c.amount)) return { key: 'partial', label: 'Sebagian', cls: 'bg-brand-20 text-brand' }
  return { key: 'open', label: 'Belum dialokasikan', cls: 'bg-slate-100 text-slate-600' }
}

/** All allocations, optionally narrowed to one card or one document. */
export async function loadAllocations(f: { cardIds?: string[]; invoiceId?: string; poId?: string } = {}): Promise<Allocation[]> {
  let pq = supabase.from('payments').select('id, invoice_id, cash_transaction_id, amount, created_at, invoices(invoice_number), cash_transactions(trx_number, trx_date, bank_account_id)')
  let qq = supabase.from('purchase_payments').select('id, purchase_order_id, cash_transaction_id, amount, created_at, purchase_orders(po_number), cash_transactions(trx_number, trx_date, bank_account_id)')
  if (f.cardIds) { pq = pq.in('cash_transaction_id', f.cardIds); qq = qq.in('cash_transaction_id', f.cardIds) }
  if (f.invoiceId) pq = pq.eq('invoice_id', f.invoiceId)
  if (f.poId) qq = qq.eq('purchase_order_id', f.poId)
  const [p, q] = await Promise.all([
    f.poId ? Promise.resolve({ data: [] }) : pq,
    f.invoiceId ? Promise.resolve({ data: [] }) : qq,
  ])
  type Trx = { trx_number: string; trx_date: string; bank_account_id: string } | null
  const a = ((p.data ?? []) as unknown as { id: string; invoice_id: string; cash_transaction_id: string; amount: number; created_at: string; invoices: { invoice_number: string } | null; cash_transactions: Trx }[])
    .map((r) => ({ id: r.id, kind: 'invoice' as const, cash_transaction_id: r.cash_transaction_id, doc_id: r.invoice_id, amount: Number(r.amount), created_at: r.created_at,
      doc_number: r.invoices?.invoice_number, trx_number: r.cash_transactions?.trx_number, trx_date: r.cash_transactions?.trx_date, bank_account_id: r.cash_transactions?.bank_account_id }))
  const b = ((q.data ?? []) as unknown as { id: string; purchase_order_id: string; cash_transaction_id: string; amount: number; created_at: string; purchase_orders: { po_number: string } | null; cash_transactions: Trx }[])
    .map((r) => ({ id: r.id, kind: 'po' as const, cash_transaction_id: r.cash_transaction_id, doc_id: r.purchase_order_id, amount: Number(r.amount), created_at: r.created_at,
      doc_number: r.purchase_orders?.po_number, trx_number: r.cash_transactions?.trx_number, trx_date: r.cash_transactions?.trx_date, bank_account_id: r.cash_transactions?.bank_account_id }))
  return [...a, ...b]
}

export const allocate = (kind: 'invoice' | 'po', cardId: string, docId: string, amount: number) =>
  kind === 'invoice'
    ? supabase.from('payments').insert({ invoice_id: docId, cash_transaction_id: cardId, amount })
    : supabase.from('purchase_payments').insert({ purchase_order_id: docId, cash_transaction_id: cardId, amount })

export const unallocate = (a: Pick<Allocation, 'kind' | 'id'>) =>
  supabase.from(a.kind === 'invoice' ? 'payments' : 'purchase_payments').delete().eq('id', a.id)

export const docLink = (a: Pick<Allocation, 'kind' | 'doc_id'>) => (a.kind === 'invoice' ? `/invoice/${a.doc_id}` : `/purchase-order/${a.doc_id}`)
