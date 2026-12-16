import { supabase } from './supabase'
import { INVOICE_STATUS, leadStage, QUOTATION_STATUS, tanggal, woStage } from './format'


/** One deal from lead to done: the documents that belong together. */
export interface FlowLead { id: string; stage: string; created_at?: string; stage_changed_at?: string | null }
export interface FlowQuote { id: string; quotation_number: string; status: string; revision: number; parent_id: string | null; lead_id: string | null; contact_id: string; total: number; created_at: string; updated_at?: string; contacts?: { name: string; organization_name: string | null } | null }
export interface FlowSo { id: string; so_number: string; status: string; quotation_id: string | null; lead_id: string | null; contact_id: string; total: number; event_date: string | null; delivered_at: string | null; created_at: string; contacts?: { name: string; organization_name: string | null } | null }
export interface FlowInvoice { id: string; invoice_number: string; invoice_type: 'dp' | 'pelunasan'; status: string; amount: number; amount_paid: number; sales_order_id: string; due_date: string | null; created_at?: string; paid_on?: string | null }
export interface FlowWo { id: string; wo_number: string; stage: string; sales_order_id: string; target_date: string | null; finished_at: string | null; started_at?: string | null; created_at?: string }
export interface FlowPo { id: string; po_number: string; status: string; total: number; amount_paid: number; paid_at: string | null; sales_order_id: string | null; received_at: string | null }
export interface Deal { lead?: FlowLead | null; quotes: FlowQuote[]; so?: FlowSo | null; invoices: FlowInvoice[]; wos: FlowWo[]; pos: FlowPo[] }

export type StepState = 'done' | 'active' | 'pending'
export interface Step { key: string; label: string; state: StepState; sub: string; to?: string; ids: string[]; late?: boolean; at?: string | null; atLabel?: string }

const today = () => new Date().toISOString().slice(0, 10)

export function buildSteps(d: Deal): Step[] {
  const steps: Step[] = []
  const so = d.so && d.so.status !== 'cancelled' ? d.so : null
  const quote = [...d.quotes].sort((a, b) => b.revision - a.revision)[0]
  const dp = d.invoices.find((i) => i.invoice_type === 'dp')
  const pl = d.invoices.find((i) => i.invoice_type === 'pelunasan')
  const wos = d.wos
  const pos = d.pos.filter((p) => p.status !== 'cancelled')
  const wosDone = wos.length > 0 && wos.every((w) => w.stage === 'selesai')
  const dpPaid = dp?.status === 'paid'

  if (d.lead) {
    const st = leadStage(d.lead.stage)
    const won = d.lead.stage === 'won'
    steps.push({ key: 'lead', label: 'Lead', ids: [d.lead.id], to: '/leads', sub: st?.label ?? d.lead.stage,
      state: won || quote || so ? 'done' : 'active', at: won ? d.lead.stage_changed_at ?? d.lead.created_at : d.lead.created_at, atLabel: won ? 'Won' : 'Masuk' })
  }
  steps.push(quote
    ? { key: 'quotation', label: 'Quotation', ids: d.quotes.map((q) => q.id), to: `/quotation/${quote.id}`,
        sub: `${quote.quotation_number} · ${QUOTATION_STATUS[quote.status]?.label ?? quote.status}`,
        state: quote.status === 'accepted' || so ? 'done' : 'active',
        ...(quote.status === 'accepted' && quote.updated_at ? { at: quote.updated_at, atLabel: 'Diterima' } : { at: quote.created_at, atLabel: 'Dibuat' }) }
    : { key: 'quotation', label: 'Quotation', ids: [], sub: so ? 'Langsung SO' : 'Belum dibuat', state: so ? 'done' : 'pending' })
  steps.push(so
    ? { key: 'so', label: 'Sales Order', ids: [so.id], to: `/sales-order/${so.id}`, sub: `${so.so_number}${so.event_date ? ` · event ${tanggal(so.event_date)}` : ''}`, state: so.status === 'confirmed' ? 'done' : 'active', at: so.created_at, atLabel: 'Dibuat' }
    : { key: 'so', label: 'Sales Order', ids: [], sub: d.so?.status === 'cancelled' ? 'Dibatalkan' : 'Belum ada', state: 'pending' })
  steps.push(dp
    ? { key: 'dp', label: 'Invoice DP', ids: [dp.id], to: `/invoice/${dp.id}`, sub: `${dp.invoice_number} · ${INVOICE_STATUS[dp.status]?.label}`,
        state: dpPaid ? 'done' : 'active', late: !dpPaid && !!dp.due_date && dp.due_date < today(),
        ...(dpPaid && dp.paid_on ? { at: dp.paid_on, atLabel: 'Lunas' } : { at: dp.created_at, atLabel: 'Terbit' }) }
    : { key: 'dp', label: 'Invoice DP', ids: [], sub: 'Belum terbit', state: 'pending' })
  steps.push(wos.length
    ? { key: 'wo', label: 'Produksi', ids: wos.map((w) => w.id), to: `/work-order/${wos[0].id}`,
        sub: wos.map((w) => `${w.wo_number} · ${woStage(w.stage)?.label ?? w.stage}`).join(', '),
        ...(wosDone ? { at: wos.map((w) => w.finished_at ?? '').sort().pop() || null, atLabel: 'Selesai' }
          : { at: wos.find((w) => w.started_at)?.started_at ?? wos[0].created_at, atLabel: wos.some((w) => w.started_at) ? 'Mulai' : 'Dibuat' }),
        state: wosDone ? 'done' : 'active', late: !wosDone && wos.some((w) => w.stage !== 'selesai' && !!w.target_date && w.target_date < today()) }
    : { key: 'wo', label: 'Produksi', ids: [], sub: so && dpPaid ? 'Siap dibuatkan WO' : 'Menunggu DP', state: so && dpPaid ? 'active' : 'pending' })
  if (pos.length) {
    const received = pos.every((p) => p.status === 'received')
    const paid = pos.every((p) => !!p.paid_at)
    steps.push({ key: 'po', label: 'PO Maklun', ids: pos.map((p) => p.id), to: `/purchase-order/${pos[0].id}`,
      sub: `${pos.length} PO · ${received ? (paid ? 'diterima & lunas' : 'diterima, belum lunas') : 'menunggu barang'}`,
      state: received ? 'done' : 'active', ...(received ? { at: pos.map((p) => p.received_at ?? '').sort().pop() || null, atLabel: 'Diterima' } : {}) })
  }
  steps.push(so?.delivered_at
    ? { key: 'kirim', label: 'Pengiriman', ids: [so.id], to: `/sales-order/${so.id}`, sub: 'Terkirim', state: 'done', at: so.delivered_at, atLabel: 'Terkirim' }
    : { key: 'kirim', label: 'Pengiriman', ids: [], to: so ? `/sales-order/${so.id}` : undefined, sub: wosDone ? 'Siap dikirim' : 'Belum dikirim', state: wosDone ? 'active' : 'pending' })
  steps.push(pl
    ? { key: 'pelunasan', label: 'Pelunasan', ids: [pl.id], to: `/invoice/${pl.id}`, sub: `${pl.invoice_number} · ${INVOICE_STATUS[pl.status]?.label}`,
        state: pl.status === 'paid' ? 'done' : 'active', late: pl.status !== 'paid' && !!pl.due_date && pl.due_date < today(),
        ...(pl.status === 'paid' && pl.paid_on ? { at: pl.paid_on, atLabel: 'Lunas' } : { at: pl.created_at, atLabel: 'Terbit' }) }
    : { key: 'pelunasan', label: 'Pelunasan', ids: [], sub: 'Terbit saat dikirim', state: 'pending' })
  const finished = !!so?.delivered_at && pl?.status === 'paid'
  steps.push({ key: 'selesai', label: 'Selesai', ids: [], sub: finished ? 'Semua tahap tuntas' : '', state: finished ? 'done' : 'pending',
    ...(finished ? { at: [so?.delivered_at ?? '', pl?.paid_on ?? ''].sort().pop() || null, atLabel: 'Tuntas' } : {}) })
  return steps
}

export function flowSummary(steps: Step[]) {
  const done = steps.filter((s) => s.state === 'done').length
  const current = steps.find((s) => s.state === 'active') ?? steps.find((s) => s.state === 'pending')
  const finished = steps[steps.length - 1]?.state === 'done'
  return { done, total: steps.length, pct: Math.round((done / steps.length) * 100), current, finished, late: steps.some((s) => s.late) }
}

const Q_COLS = 'id, quotation_number, status, revision, parent_id, lead_id, contact_id, total, created_at, updated_at'
const SO_COLS = 'id, so_number, status, quotation_id, lead_id, contact_id, total, event_date, delivered_at, created_at'

/** Load the deal around any one of its documents. */
export async function loadDeal(ref: { soId?: string; quotationId?: string; leadId?: string }): Promise<Deal | null> {
  let so: FlowSo | null = null
  let quotes: FlowQuote[] = []
  const quotesAround = async (qid: string) => {
    const { data: q } = await supabase.from('quotations').select(Q_COLS).eq('id', qid).maybeSingle()
    if (!q) return []
    const root = q.parent_id ?? q.id
    const { data } = await supabase.from('quotations').select(Q_COLS).or(`id.eq.${root},parent_id.eq.${root}`)
    return (data as FlowQuote[]) ?? []
  }
  if (ref.soId) {
    so = ((await supabase.from('sales_orders').select(SO_COLS).eq('id', ref.soId).maybeSingle()).data as FlowSo) ?? null
  } else if (ref.quotationId) {
    quotes = await quotesAround(ref.quotationId)
    if (quotes.length) so = ((await supabase.from('sales_orders').select(SO_COLS).in('quotation_id', quotes.map((q) => q.id)).neq('status', 'cancelled').limit(1).maybeSingle()).data as FlowSo) ?? null
  } else if (ref.leadId) {
    so = ((await supabase.from('sales_orders').select(SO_COLS).eq('lead_id', ref.leadId).neq('status', 'cancelled').limit(1).maybeSingle()).data as FlowSo) ?? null
    if (!so) {
      const { data } = await supabase.from('quotations').select(Q_COLS).eq('lead_id', ref.leadId).order('created_at', { ascending: false }).limit(1)
      if (data?.[0]) quotes = await quotesAround(data[0].id)
    }
  }
  if (so?.quotation_id && !quotes.length) quotes = await quotesAround(so.quotation_id)
  const leadId = ref.leadId ?? so?.lead_id ?? quotes[0]?.lead_id ?? null
  if (!so && !quotes.length && !leadId) return null
  const [l, i, w, p] = await Promise.all([
    leadId ? supabase.from('leads').select('id, stage, created_at, stage_changed_at').eq('id', leadId).maybeSingle() : Promise.resolve({ data: null }),
    so ? supabase.from('invoices').select('id, invoice_number, invoice_type, status, amount, amount_paid, sales_order_id, due_date, created_at').eq('sales_order_id', so.id) : Promise.resolve({ data: [] }),
    so ? supabase.from('work_orders').select('id, wo_number, stage, sales_order_id, target_date, finished_at, started_at, created_at').eq('sales_order_id', so.id).order('created_at') : Promise.resolve({ data: [] }),
    so ? supabase.from('purchase_orders').select('id, po_number, status, total, amount_paid, paid_at, sales_order_id, received_at').eq('sales_order_id', so.id).eq('kind', 'project') : Promise.resolve({ data: [] }),
  ])
  const invoices = await withPaidOn((i.data as FlowInvoice[]) ?? [])
  return { lead: l.data as FlowLead | null, quotes, so, invoices, wos: (w.data as FlowWo[]) ?? [], pos: (p.data as FlowPo[]) ?? [] }
}

/** When each invoice was paid: the time of its last payment match. */
export async function withPaidOn<T extends FlowInvoice>(invoices: T[]): Promise<T[]> {
  const paid = invoices.filter((i) => i.status === 'paid').map((i) => i.id)
  if (!paid.length) return invoices
  const last = new Map<string, string>()
  for (let k = 0; k < paid.length; k += 200) {
    const { data } = await supabase.from('payments').select('invoice_id, created_at').in('invoice_id', paid.slice(k, k + 200))
    for (const p of (data ?? []) as { invoice_id: string; created_at: string }[]) if ((last.get(p.invoice_id) ?? '') < p.created_at) last.set(p.invoice_id, p.created_at)
  }
  return invoices.map((i) => ({ ...i, paid_on: last.get(i.id) ?? null }))
}
