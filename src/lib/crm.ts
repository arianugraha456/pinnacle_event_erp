import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import type { AppUser, Contact } from './types'

export interface Master { id: string; kind: 'segment' | 'channel' | 'method'; name: string; is_active: boolean; sort_order: number }
export interface Account {
  id: string; name: string; customer_type: 'end_user' | 'business_partner' | null; segment_id: string | null; sales_id: string | null
  notes: string | null; retention_enabled: boolean; retention_pattern: 'recurring' | 'interval' | 'custom' | null
  retention_every: number | null; retention_unit: 'day' | 'week' | 'month' | null; retention_date: string | null
  retention_decided_at: string | null; created_at: string
}
export interface OutboundLog { at: string; by: string | null; kind: string; note?: string; date?: string; from?: string; due?: string }
export type OutboundStatus = 'scheduled' | 'contacted' | 'responded' | 'converted' | 'closed' | 'skipped' | 'cancelled'
export interface Outbound {
  id: string; type: 'acquisition' | 'retention'; status: OutboundStatus; contact_id: string | null; account_id: string | null
  sales_id: string | null; method_id: string | null; lead_id: string | null; scheduled_date: string; next_follow_up: string | null
  follow_count: number; contacted_at: string | null; responded_at: string | null; closed_at: string | null; notes: string | null
  log: OutboundLog[]; created_at: string
  contacts?: Pick<Contact, 'name' | 'organization_name' | 'phone'> | null
  crm_accounts?: Pick<Account, 'name'> | null
}

export const CUSTOMER_TYPE = { end_user: 'End User', business_partner: 'Business Partner' } as const
export const RETENTION_PATTERN = { recurring: 'Recurring (berulang)', interval: 'Interval (jarak dari order terakhir)', custom: 'Custom (tanggal tertentu)' } as const
export const UNIT = { day: 'hari', week: 'minggu', month: 'bulan' } as const

const OPEN: OutboundStatus[] = ['scheduled', 'contacted', 'responded']
export const isOpenOutbound = (o: Pick<Outbound, 'status'>) => OPEN.includes(o.status)
/** Today in Jakarta, the same day the database uses. */
export const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
const STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'bg-slate-100 text-slate-600' },
  due: { label: 'Due', cls: 'bg-brand text-white' },
  overdue: { label: 'Overdue', cls: 'bg-night text-lime' },
  contacted: { label: 'Contacted', cls: 'bg-brand-20 text-brand' },
  responded: { label: 'Responded', cls: 'bg-lime-20 text-ink' },
  converted: { label: 'Converted', cls: 'bg-lime text-ink' },
  closed: { label: 'Closed', cls: 'bg-slate-100 text-slate-500' },
  skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-500' },
  cancelled: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-400' },
}
/** Due / Overdue are not stored: a scheduled retention reminder gets them from its date. */
export function outboundState(o: Pick<Outbound, 'status' | 'type' | 'scheduled_date'>) {
  const t = todayISO()
  const key = o.type === 'retention' && o.status === 'scheduled' && o.scheduled_date <= t ? (o.scheduled_date < t ? 'overdue' : 'due') : o.status
  return { key, ...STATUS[key] }
}
export const OUTBOUND_STATES = Object.entries(STATUS).map(([k, v]) => [k, v.label] as const)

export function useMasters() {
  const [rows, setRows] = useState<Master[]>([])
  const load = useCallback(() => {
    supabase.from('crm_master').select('*').order('sort_order').order('name').then(({ data }) => setRows((data as Master[]) ?? []))
  }, [])
  useEffect(load, [load])
  const name = (id: string | null | undefined) => rows.find((r) => r.id === id)?.name ?? '-'
  /** active entries, plus the one already chosen even if it was deactivated */
  const options = (kind: Master['kind'], current?: string | null) => rows.filter((r) => r.kind === kind && (r.is_active || r.id === current))
  return { rows, name, options, reload: load }
}

export function useUsers() {
  const [users, setUsers] = useState<AppUser[]>([])
  useEffect(() => { supabase.from('app_users').select('*').order('full_name').then(({ data }) => setUsers((data as AppUser[]) ?? [])) }, [])
  const name = (id: string | null | undefined) => users.find((u) => u.id === id)?.full_name ?? '-'
  const sales = users.filter((u) => u.is_active && u.role !== 'production')
  return { users, sales, name }
}

/** Lists without pagination: draw more rows as the end of the list scrolls into view. */
export function useInfinite<T>(rows: T[], step = 50) {
  const [n, setN] = useState(step)
  const io = useRef<IntersectionObserver | null>(null)
  const end = useCallback((el: HTMLElement | null) => {
    io.current?.disconnect()
    if (!el) return
    io.current = new IntersectionObserver(([e]) => { if (e.isIntersecting) setN((v) => v + step) }, { rootMargin: '400px' })
    io.current.observe(el)
  }, [step])
  const more = rows.length > n ? createElement('div', { key: n, ref: end, className: 'py-3 text-center text-xs text-slate-400' }, 'Memuat…') : null
  return { visible: rows.slice(0, n), more }
}
