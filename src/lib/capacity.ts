import { supabase } from './supabase'
import { iso } from './finance'
import { WO_STAGES } from './format'

// Production capacity.
//
// Two modes (app_settings.capacity_per_staff):
//   0 = per product (default): products.daily_capacity = pcs per working day the whole team makes of that product.
//   1 = per person per product: staff_product_capacity, falling back to the person's default daily_capacity; 0 = does not make it.
//
// Work is measured in person-days so both modes share one scale: the team has one person-day per active member per
// working day. A job's effort = sum over its products of remaining pcs / pcs per person-day.
// A WO can have several people (work_order_staff). They work on it together: the job takes remaining pcs ÷ the crew's
// combined pcs per day, and each crew member spends that many days on it.
// Share of a WO still to do = 1 − progress % of its stage (Pengaturan → Tahapan).
export const remainingShare = (stage: string) => {
  const s = WO_STAGES.find((x) => x.key === stage)
  if (stage === 'selesai') return 0
  return s?.progress == null ? 1 : Math.max(0, 1 - s.progress / 100)
}

export interface Staff {
  id: string; name: string; position: string | null; daily_capacity: number; is_active: boolean; notes: string | null
}
export interface MadeProduct { id: string; sku: string; name: string; daily_capacity: number | null }

export interface JobLine { productId: string; qty: number; remaining: number }
export interface Job {
  key: string                 // WO id, or "so:<id>" for a sales order that is ready but has no WO yet
  woId: string | null
  soId: string
  label: string               // WO number or SO number
  customer: string
  stage: string               // WO stage, "antre" when there is no WO yet
  qty: number                 // lanyard pcs in the order
  remaining: number           // pcs still to produce
  lines: JobLine[]
  start: string               // yyyy-mm-dd, first day the work can be scheduled
  due: string | null          // target date
  staffIds: string[]          // team on the WO (work_order_staff)
}

export interface CapacityData {
  staff: Staff[]; jobs: Job[]; perWeek: number; products: MadeProduct[]
  perStaff: boolean; staffCaps: Map<string, number>   // key `${staffId}:${productId}`
}

export interface DayLoad { date: string; load: number; pcs: number; capacity: number }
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
  u > 1 ? { label: 'Overload', cls: 'bg-night text-lime', bar: 'bg-night' }
    : u > 0.8 ? { label: 'Hampir penuh', cls: 'bg-brand text-white', bar: 'bg-brand' }
    : { label: 'Aman', cls: 'bg-lime text-ink', bar: 'bg-brand-40' }

/** Capacity model built from the data: rates in pcs per person-day. */
export function model(d: CapacityData) {
  const active = d.staff.filter((s) => s.is_active)
  const n = Math.max(active.length, 1)
  const sumDefault = active.reduce((a, s) => a + s.daily_capacity, 0)
  const product = (id: string) => d.products.find((p) => p.id === id)
  /** a person's own pcs/day for a product (per-person mode) */
  const personCap = (s: Staff, pid: string) => d.staffCaps.get(`${s.id}:${pid}`) ?? s.daily_capacity
  /** team pcs/day for a product */
  const teamCap = (pid: string) => d.perStaff
    ? active.reduce((a, s) => a + personCap(s, pid), 0)
    : Number(product(pid)?.daily_capacity ?? 0) || sumDefault
  /** pcs per person-day for this product, for a given person or for an average team member */
  const rate = (pid: string, s: Staff | null) => {
    if (d.perStaff) return s ? personCap(s, pid) : teamCap(pid) / n
    const tc = teamCap(pid)
    if (!s) return tc / n
    return sumDefault ? tc * (s.daily_capacity / sumDefault) : tc / n
  }
  /** person-days a job needs, done by `s` (or by an average member when null); Infinity when nobody can make a product */
  const effort = (j: Job, s: Staff | null) => j.lines.reduce((a, l) => {
    const r = rate(l.productId, s)
    return a + (l.remaining > 0 ? (r > 0 ? l.remaining / r : Infinity) : 0)
  }, 0)
  /** active people assigned to the job */
  const crew = (j: Job) => active.filter((s) => j.staffIds.includes(s.id))
  /** working days the job takes: done by its crew together, or by the whole team when nobody is assigned */
  const jobDays = (j: Job) => {
    const c = crew(j)
    return j.lines.reduce((a, l) => {
      if (l.remaining <= 0) return a
      const r = c.length ? c.reduce((x, s) => x + rate(l.productId, s), 0) : teamCap(l.productId)
      return a + (r > 0 ? l.remaining / r : Infinity)
    }, 0)
  }
  /** person-days the job needs: every crew member spends jobDays on it; unassigned = average member */
  const jobEffort = (j: Job) => { const c = crew(j); return c.length ? jobDays(j) * c.length : effort(j, null) }
  return { active, n, teamCap, rate, effort, crew, jobDays, jobEffort, personCap, product }
}

/** Spread each job's effort (person-days) and pcs evenly over the working days from its start to its due date. */
export function dailyLoad(d: CapacityData, horizon: number, today = new Date()): DayLoad[] {
  const m = model(d)
  const t0 = nextWorkday(new Date(today.getFullYear(), today.getMonth(), today.getDate()), d.perWeek)
  const days = workdaysBetween(t0, addDays(t0, horizon * 2 + 7), d.perWeek).slice(0, horizon)
  const map = new Map(days.map((x) => [x, { load: 0, pcs: 0 }]))
  for (const j of d.jobs) {
    if (j.remaining <= 0) continue
    const e = m.jobEffort(j)
    const start = j.start > iso(t0) ? parse(j.start) : t0
    const due = j.due ? parse(j.due) : addDays(start, 10)
    const span = workdaysBetween(start, due < start ? start : due, d.perWeek)
    const slots = span.length ? span : [iso(nextWorkday(start, d.perWeek))]
    for (const s of slots) {
      const v = map.get(s)
      if (v) { v.load += (Number.isFinite(e) ? e : 0) / slots.length; v.pcs += j.remaining / slots.length }
    }
  }
  return days.map((x) => ({ date: x, load: map.get(x)!.load, pcs: map.get(x)!.pcs, capacity: m.active.length }))
}

export function staffLoads(d: CapacityData, today = new Date()): StaffLoad[] {
  const m = model(d)
  const t0 = nextWorkday(new Date(today.getFullYear(), today.getMonth(), today.getDate()), d.perWeek)
  const rows: StaffLoad[] = []
  for (const s of [...m.active, null]) {
    const mine = d.jobs.filter((j) => (s ? j.staffIds.includes(s.id) : m.crew(j).length === 0))
    if (!s && mine.length === 0) continue
    const remaining = mine.reduce((a, j) => a + j.remaining, 0)
    const latest = mine.reduce<string | null>((a, j) => (j.due && (!a || j.due > a) ? j.due : a), null)
    const daysAvailable = latest ? Math.max(workdaysBetween(t0, parse(latest), d.perWeek).length, 1) : 10
    const daysNeeded = s ? mine.reduce((a, j) => a + m.jobDays(j), 0) : 0
    rows.push({ staff: s, jobs: mine, remaining, daysNeeded, daysAvailable, utilization: s ? daysNeeded / daysAvailable : 0 })
  }
  return rows
}

/** Headline numbers used by the Capacity page and the Dashboard. */
export function summary(d: CapacityData, horizon = 10) {
  const m = model(d)
  const days = dailyLoad(d, horizon)
  const util = days.reduce((a, x) => a + x.load, 0) / Math.max(days.reduce((a, x) => a + x.capacity, 0), 1)
  const remaining = d.jobs.reduce((a, j) => a + j.remaining, 0)
  const effort = d.jobs.reduce((a, j) => { const e = m.jobEffort(j); return a + (Number.isFinite(e) ? e : 0) }, 0)
  const unassigned = d.jobs.filter((j) => j.woId && m.crew(j).length === 0).length
  return { util, remaining, queueDays: m.active.length ? effort / m.active.length : 0, unassigned, active: m.active.length }
}

type SoRow = {
  id: string; so_number: string; event_date: string | null; created_at: string; dp_reconciled: boolean
  delivered_at: string | null; status: string
  contacts: { name: string; organization_name: string | null } | null
  sales_order_items: { qty: number; product_id: string | null; products: { product_type: string } | null }[]
}
type WoRow = {
  id: string; wo_number: string; stage: string; target_date: string | null; created_at: string; started_at: string | null
  sales_order_id: string; work_order_staff: { staff_id: string }[]
}

/** Active jobs: unfinished WOs plus sales orders with DP paid that have no WO yet. */
export async function loadCapacity(): Promise<CapacityData> {
  const [{ data: st }, { data: wo }, { data: so }, { data: set }, { data: pr }, { data: sc }] = await Promise.all([
    supabase.from('production_staff').select('*').order('name'),
    supabase.from('work_orders').select('id, wo_number, stage, target_date, created_at, started_at, sales_order_id, work_order_staff(staff_id)'),
    supabase.from('sales_orders').select('id, so_number, event_date, created_at, dp_reconciled, delivered_at, status, contacts(name, organization_name), sales_order_items(qty, product_id, products(product_type))')
      .neq('status', 'cancelled').is('delivered_at', null),
    supabase.from('app_settings').select('key, value').in('key', ['work_days_per_week', 'capacity_per_staff']),
    supabase.from('products').select('id, sku, name, daily_capacity').eq('product_type', 'manufactured').order('sku'),
    supabase.from('staff_product_capacity').select('staff_id, product_id, daily_capacity'),
  ])
  const staff = ((st as Staff[]) ?? []).map((s) => ({ ...s, daily_capacity: Number(s.daily_capacity) }))
  const setting = (k: string) => (set as { key: string; value: number }[] | null)?.find((x) => x.key === k)?.value
  const perWeek = Number(setting('work_days_per_week') ?? 6)
  const perStaff = Number(setting('capacity_per_staff') ?? 0) === 1
  const products = ((pr as MadeProduct[]) ?? []).map((p) => ({ ...p, daily_capacity: p.daily_capacity === null ? null : Number(p.daily_capacity) }))
  const staffCaps = new Map(((sc as { staff_id: string; product_id: string; daily_capacity: number }[]) ?? []).map((x) => [`${x.staff_id}:${x.product_id}`, Number(x.daily_capacity)]))
  const sos = (so as unknown as SoRow[]) ?? []
  const wos = (wo as unknown as WoRow[]) ?? []
  const today = iso(new Date())
  const jobs: Job[] = []
  for (const s of sos) {
    const made = s.sales_order_items.filter((i) => i.products?.product_type === 'manufactured' && i.product_id)
    const qty = made.reduce((a, i) => a + Number(i.qty), 0)
    if (!qty) continue
    const w = wos.find((x) => x.sales_order_id === s.id)
    if (w && w.stage === 'selesai') continue
    if (!w && !s.dp_reconciled) continue
    const customer = s.contacts?.organization_name || s.contacts?.name || ''
    const factor = w ? remainingShare(w.stage) : 1
    const byProduct = new Map<string, number>()
    for (const i of made) byProduct.set(i.product_id!, (byProduct.get(i.product_id!) ?? 0) + Number(i.qty))
    const lines = [...byProduct].map(([productId, q]) => ({ productId, qty: q, remaining: q * factor }))
    if (w) {
      const st0 = (w.started_at ?? w.created_at).slice(0, 10)
      jobs.push({ key: w.id, woId: w.id, soId: s.id, label: w.wo_number, customer, stage: w.stage, qty, remaining: qty * factor, lines,
        start: st0 < today ? today : st0, due: w.target_date, staffIds: (w.work_order_staff ?? []).map((x) => x.staff_id) })
    } else {
      jobs.push({ key: `so:${s.id}`, woId: null, soId: s.id, label: s.so_number, customer, stage: 'antre', qty, remaining: qty, lines,
        start: today, due: s.event_date, staffIds: [] })
    }
  }
  return { staff, jobs, perWeek, products, perStaff, staffCaps }
}
