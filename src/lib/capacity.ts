import { supabase } from './supabase'
import { iso } from './finance'

// Production capacity: lanyard pieces still to be made vs what the active team can make per working day.
// Remaining work per stage: a WO in "produksi" is roughly 40% done, in "finishing" 80% done.
export const REMAINING: Record<string, number> = { persiapan: 1, produksi: 0.6, finishing: 0.2, selesai: 0 }

export interface Staff {
  id: string; name: string; position: string | null; daily_capacity: number; is_active: boolean; notes: string | null
}

export interface Job {
  key: string                 // WO id, or "so:<id>" for a sales order that is ready but has no WO yet
  woId: string | null
  soId: string
  label: string               // WO number or SO number
  customer: string
  stage: string               // WO stage, "antre" when there is no WO yet
  qty: number                 // lanyard pcs in the order
  remaining: number           // pcs still to produce
  start: string               // yyyy-mm-dd, first day the work can be scheduled
  due: string | null          // target date
  staffId: string | null
}

export interface DayLoad { date: string; load: number; capacity: number }
export interface StaffLoad { staff: Staff | null; jobs: Job[]; remaining: number; daysNeeded: number; daysAvailable: number; utilization: number }

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }

export const isWorkday = (d: Date, perWeek: number) => {
  const wd = d.getDay() // 0 = Sunday
  if (wd === 0) return false
  if (perWeek <= 5 && wd === 6) return false
  return true
}

export function workdaysBetween(from: Date, to: Date, perWeek: number) {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d, perWeek)) out.push(iso(d))
  return out
}

/** Next working day on or after d. */
export function nextWorkday(d: Date, perWeek: number) {
  let x = d
  while (!isWorkday(x, perWeek)) x = addDays(x, 1)
  return x
}

export const statusOf = (u: number) =>
  u > 1 ? { label: 'Overload', cls: 'bg-ink text-lime', bar: 'bg-ink' }
    : u > 0.8 ? { label: 'Hampir penuh', cls: 'bg-brand text-white', bar: 'bg-brand' }
    : { label: 'Aman', cls: 'bg-lime text-ink', bar: 'bg-brand-40' }

/** Spread each job's remaining pcs evenly over the working days from its start to its due date. */
export function dailyLoad(jobs: Job[], dailyCapacity: number, perWeek: number, horizon: number, today = new Date()): DayLoad[] {
  const t0 = nextWorkday(new Date(today.getFullYear(), today.getMonth(), today.getDate()), perWeek)
  const days = workdaysBetween(t0, addDays(t0, horizon * 2 + 7), perWeek).slice(0, horizon)
  const map = new Map(days.map((d) => [d, 0]))
  for (const j of jobs) {
    if (j.remaining <= 0) continue
    const start = j.start > iso(t0) ? parse(j.start) : t0
    const due = j.due ? parse(j.due) : addDays(start, 10)
    const span = workdaysBetween(start, due < start ? start : due, perWeek)
    const slots = span.length ? span : [iso(nextWorkday(start, perWeek))]
    const per = j.remaining / slots.length
    for (const s of slots) if (map.has(s)) map.set(s, map.get(s)! + per)
  }
  return days.map((d) => ({ date: d, load: map.get(d) ?? 0, capacity: dailyCapacity }))
}

export function staffLoads(jobs: Job[], staff: Staff[], perWeek: number, today = new Date()): StaffLoad[] {
  const t0 = nextWorkday(new Date(today.getFullYear(), today.getMonth(), today.getDate()), perWeek)
  const rows: StaffLoad[] = []
  const groups = [...staff.filter((s) => s.is_active), null]
  for (const s of groups) {
    const mine = jobs.filter((j) => (s ? j.staffId === s.id : !j.staffId || !staff.some((x) => x.id === j.staffId && x.is_active)))
    if (!s && mine.length === 0) continue
    const remaining = mine.reduce((a, j) => a + j.remaining, 0)
    const cap = s ? Number(s.daily_capacity) : 0
    const latest = mine.reduce<string | null>((a, j) => (j.due && (!a || j.due > a) ? j.due : a), null)
    const daysAvailable = latest ? Math.max(workdaysBetween(t0, parse(latest), perWeek).length, 1) : 10
    const daysNeeded = cap ? remaining / cap : 0
    rows.push({ staff: s, jobs: mine, remaining, daysNeeded, daysAvailable, utilization: cap ? daysNeeded / daysAvailable : 0 })
  }
  return rows
}

type SoRow = {
  id: string; so_number: string; event_date: string | null; created_at: string; dp_reconciled: boolean
  delivered_at: string | null; status: string
  contacts: { name: string; organization_name: string | null } | null
  sales_order_items: { qty: number; products: { product_type: string } | null }[]
}
type WoRow = {
  id: string; wo_number: string; stage: string; target_date: string | null; created_at: string; started_at: string | null
  staff_id: string | null; sales_order_id: string
}

/** Active jobs: unfinished WOs plus sales orders with DP paid that have no WO yet. */
export async function loadCapacity() {
  const [{ data: st }, { data: wo }, { data: so }, { data: set }] = await Promise.all([
    supabase.from('production_staff').select('*').order('name'),
    supabase.from('work_orders').select('id, wo_number, stage, target_date, created_at, started_at, staff_id, sales_order_id'),
    supabase.from('sales_orders').select('id, so_number, event_date, created_at, dp_reconciled, delivered_at, status, contacts(name, organization_name), sales_order_items(qty, products(product_type))')
      .neq('status', 'cancelled').is('delivered_at', null),
    supabase.from('app_settings').select('key, value').eq('key', 'work_days_per_week'),
  ])
  const staff = ((st as Staff[]) ?? []).map((s) => ({ ...s, daily_capacity: Number(s.daily_capacity) }))
  const perWeek = Number(set?.[0]?.value ?? 6)
  const sos = (so as unknown as SoRow[]) ?? []
  const wos = (wo as WoRow[]) ?? []
  const lanyard = (s: SoRow) => s.sales_order_items.filter((i) => i.products?.product_type === 'manufactured').reduce((a, i) => a + Number(i.qty), 0)
  const today = iso(new Date())
  const jobs: Job[] = []
  for (const s of sos) {
    const qty = lanyard(s)
    if (!qty) continue
    const w = wos.find((x) => x.sales_order_id === s.id)
    const customer = s.contacts?.organization_name || s.contacts?.name || ''
    if (w) {
      if (w.stage === 'selesai') continue
      jobs.push({ key: w.id, woId: w.id, soId: s.id, label: w.wo_number, customer, stage: w.stage, qty, remaining: qty * REMAINING[w.stage],
        start: (w.started_at ?? w.created_at).slice(0, 10) < today ? today : (w.started_at ?? w.created_at).slice(0, 10), due: w.target_date, staffId: w.staff_id })
    } else if (s.dp_reconciled) {
      jobs.push({ key: `so:${s.id}`, woId: null, soId: s.id, label: s.so_number, customer, stage: 'antre', qty, remaining: qty,
        start: today, due: s.event_date, staffId: null })
    }
  }
  return { staff, jobs, perWeek }
}
