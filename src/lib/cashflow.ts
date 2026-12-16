// Cash flow from Mutasi Bank: every statement line, split by what it was matched to.
// Used by the Dashboard (summary) and Rekening & Kas (full report), so both show the same numbers.
import { supabase } from './supabase'
import { balances, iso } from './finance'
import { loadAllocations } from './cash'
import type { Allocation } from './types'
import { rupiah } from './format'

export const signedRp = (v: number) => (v < 0 ? `(${rupiah(-v)})` : rupiah(v))

export type Section = 'op' | 'inv' | 'fin' | 'open'
export interface FlowItem { section: Section; key: string; label: string; amount: number } // amount: + in, − out
export interface CashLine { id: string; bank_account_id: string; direction: 'in' | 'out'; trx_date: string; amount: number; remaining: number; transfer_id: string | null }
export interface Coa { id: string; code: string; name: string; type: string }
export interface Bank { id: string; name: string; coa_id: string }
export interface Receivable { id: string; number: string; party: string; due: string | null; amount: number }
export interface Payable { id: string; number: string; party: string; due: string | null; amount: number; ordered: boolean }
export interface CashData { banks: Bank[]; coa: Coa[]; lines: CashLine[]; allocs: Allocation[]; receivables: Receivable[]; payables: Payable[]; cashNow: number }

export const SECTION_LABEL: Record<Section, string> = {
  op: 'Arus kas dari aktivitas operasi', inv: 'Arus kas dari aktivitas investasi', fin: 'Arus kas dari aktivitas pendanaan', open: 'Belum diklasifikasikan',
}

/** Where one matched amount belongs. Transfers between own accounts return null (they are not cash flow). */
function classify(l: CashLine, a: Allocation | null, coa: Map<string, Coa>): Omit<FlowItem, 'amount'> | null {
  const inn = l.direction === 'in'
  if (!a) return { section: 'open', key: inn ? 'open_in' : 'open_out', label: inn ? 'Uang masuk belum dicocokkan' : 'Uang keluar belum dicocokkan' }
  if (a.kind === 'invoice') return { section: 'op', key: 'customer', label: 'Penerimaan dari pelanggan' }
  if (a.kind === 'po') return { section: 'op', key: 'supplier', label: 'Pembayaran ke supplier (PO)' }
  const acc = coa.get(a.doc_id)
  if (!acc || acc.code === '1-1900') return null
  const c = acc.code
  if (acc.type === 'expense') return { section: 'op', key: `acc:${c}`, label: acc.name }
  if (acc.type === 'revenue') return { section: 'op', key: 'other_income', label: 'Pendapatan lain' }
  if (acc.type === 'equity') return { section: 'fin', key: c === '3-2000' || !inn ? 'owner_out' : 'owner_in', label: c === '3-2000' || !inn ? 'Prive / penarikan pemilik' : 'Setoran modal pemilik' }
  if (acc.type === 'liability' && c !== '2-1100' && c !== '2-1300' && c !== '2-1400')
    return { section: 'fin', key: inn ? 'loan_in' : 'loan_out', label: inn ? 'Penerimaan pinjaman / utang lain' : 'Pembayaran pinjaman / utang lain' }
  if (acc.type === 'asset' && !c.startsWith('1-1')) return { section: 'inv', key: inn ? 'asset_sale' : 'asset_buy', label: inn ? 'Penjualan aset tetap' : 'Pembelian aset tetap / peralatan' }
  return { section: 'op', key: inn ? 'other_in' : 'other_out', label: inn ? 'Penerimaan lain-lain' : 'Pengeluaran lain-lain' }
}

/** Cash flow items for [from, to] (inclusive; null = all time), merged by key. */
export function flowItems(d: Pick<CashData, 'lines' | 'allocs' | 'coa'>, from: string | null, to: string | null): FlowItem[] {
  const coa = new Map(d.coa.map((c) => [c.id, c]))
  const byLine = new Map<string, Allocation[]>()
  for (const a of d.allocs) byLine.set(a.cash_transaction_id, [...(byLine.get(a.cash_transaction_id) ?? []), a])
  const m = new Map<string, FlowItem>()
  const add = (it: Omit<FlowItem, 'amount'> | null, v: number) => {
    if (!it || !v) return
    const k = `${it.section}|${it.key}`
    const cur = m.get(k) ?? { ...it, amount: 0 }
    cur.amount += v; m.set(k, cur)
  }
  for (const l of d.lines) {
    if ((from && l.trx_date < from) || (to && l.trx_date > to)) continue
    const sign = l.direction === 'in' ? 1 : -1
    for (const a of byLine.get(l.id) ?? []) add(classify(l, a, coa), sign * a.amount)
    if (l.remaining > 0) add(classify(l, null, coa), sign * l.remaining)
  }
  return [...m.values()]
}

export const sumOf = (items: FlowItem[], s?: Section) => items.filter((i) => !s || i.section === s).reduce((t, i) => t + i.amount, 0)
export const inflow = (items: FlowItem[]) => items.reduce((t, i) => t + Math.max(0, i.amount), 0)
export const outflow = (items: FlowItem[]) => items.reduce((t, i) => t + Math.max(0, -i.amount), 0)

export interface MonthFlow { month: string; label: string; from: string; to: string; in: number; out: number; net: number; op: number }
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/** The last n calendar months, oldest first. In/out exclude transfers between own accounts. */
export function monthlyFlow(d: Pick<CashData, 'lines' | 'allocs' | 'coa'>, n = 12, today = new Date()): MonthFlow[] {
  const out: MonthFlow[] = []
  for (let i = n - 1; i >= 0; i--) {
    const f = new Date(today.getFullYear(), today.getMonth() - i, 1), t = new Date(today.getFullYear(), today.getMonth() - i + 1, 0)
    const items = flowItems(d, iso(f), iso(t))
    out.push({ month: iso(f).slice(0, 7), label: `${BULAN[f.getMonth()]} ${String(f.getFullYear()).slice(2)}`, from: iso(f), to: iso(t),
      in: inflow(items), out: outflow(items), net: sumOf(items), op: sumOf(items, 'op') })
  }
  return out
}

export interface Bucket { key: string; label: string; from: number; to: number; receipts: number; payments: number; opex: number; balance: number }

/** Expected cash for the next 90 days: open invoices in, unpaid and ordered POs out, plus average monthly operating spend. */
export function projection(d: CashData, avgOpex: number, today = new Date()): Bucket[] {
  const t0 = iso(today)
  const dayN = (s: string | null) => (s ? Math.round((new Date(`${s.slice(0, 10)}T00:00:00`).getTime() - new Date(`${t0}T00:00:00`).getTime()) / 864e5) : 0)
  const defs = [['due', 'Sudah jatuh tempo', -100000, 0], ['30', '1–30 hari', 1, 30], ['60', '31–60 hari', 31, 60], ['90', '61–90 hari', 61, 90]] as const
  let run = d.cashNow
  return defs.map(([key, label, from, to]) => {
    const inB = (s: string | null) => { const n = dayN(s); return n >= from && n <= to }
    const receipts = d.receivables.filter((r) => inB(r.due)).reduce((s, r) => s + r.amount, 0)
    const payments = d.payables.filter((p) => inB(p.due)).reduce((s, p) => s + p.amount, 0)
    const opex = key === 'due' ? 0 : avgOpex
    run += receipts - payments - opex
    return { key, label, from, to, receipts, payments, opex, balance: run }
  })
}

/** Average monthly operating spend (expense accounts only) over the last 3 full months. */
export function avgMonthlyOpex(months: MonthFlow[], d: Pick<CashData, 'lines' | 'allocs' | 'coa'>) {
  const full = months.slice(-4, -1)
  if (!full.length) return 0
  const total = full.reduce((s, m) => s - flowItems(d, m.from, m.to).filter((i) => i.key.startsWith('acc:')).reduce((t, i) => t + i.amount, 0), 0)
  return Math.round(total / full.length)
}

export async function loadCashData(): Promise<CashData> {
  const [{ data: b }, { data: c }, { data: l }, allocs, now, inv, po] = await Promise.all([
    supabase.from('bank_accounts').select('id, name, coa_id').order('created_at'),
    supabase.from('chart_of_accounts').select('id, code, name, type').order('code'),
    supabase.from('v_cash_transactions').select('id, bank_account_id, direction, trx_date, amount, remaining, transfer_id').limit(20000),
    loadAllocations(),
    balances(null, null),
    supabase.from('invoices').select('id, invoice_number, amount, amount_paid, due_date, sales_orders!inner(status, contacts(name, organization_name))').neq('status', 'paid').neq('sales_orders.status', 'cancelled'),
    supabase.from('purchase_orders').select('id, po_number, status, total, amount_paid, expected_date, received_at, contacts(name, organization_name)').in('status', ['ordered', 'received']).is('paid_at', null),
  ])
  const banks = (b as Bank[]) ?? []
  const coaIds = new Set(banks.map((x) => x.coa_id))
  type Party = { name: string; organization_name: string | null } | null
  type Inv = { id: string; invoice_number: string; amount: number; amount_paid: number; due_date: string | null; sales_orders: { contacts: Party } | null }
  type Po = { id: string; po_number: string; status: string; total: number; amount_paid: number; expected_date: string | null; received_at: string | null; contacts: Party }
  const who = (p: Party) => p?.organization_name || p?.name || '-'
  return {
    banks,
    coa: (c as Coa[]) ?? [],
    lines: ((l as CashLine[]) ?? []).map((x) => ({ ...x, amount: Number(x.amount), remaining: Number(x.remaining) })),
    allocs,
    cashNow: now.filter((x) => coaIds.has(x.account_id)).reduce((s, x) => s + x.balance, 0),
    receivables: ((inv.data ?? []) as unknown as Inv[]).map((i) => ({ id: i.id, number: i.invoice_number, party: who(i.sales_orders?.contacts ?? null), due: i.due_date, amount: Number(i.amount) - Number(i.amount_paid) }))
      .filter((r) => r.amount > 0),
    payables: ((po.data ?? []) as unknown as Po[]).map((p) => ({ id: p.id, number: p.po_number, party: who(p.contacts), ordered: p.status === 'ordered',
      due: p.status === 'received' ? p.received_at?.slice(0, 10) ?? null : p.expected_date, amount: Number(p.total) - Number(p.amount_paid) })).filter((p) => p.amount > 0),
  }
}
