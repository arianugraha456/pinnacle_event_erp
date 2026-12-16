import { isOpenLead, leadStage } from './format'
import type { Lead } from './types'

const DAY = 864e5
const days = (from: string, to = Date.now()) => (to - new Date(from).getTime()) / DAY

export type SlaStatus = 'over' | 'near' | 'ok' | 'none' | 'closed'
export const SLA_LABEL: Record<SlaStatus, { label: string; cls: string }> = {
  over: { label: 'Lewat SLA', cls: 'bg-night text-lime' },
  near: { label: 'Mendekati SLA', cls: 'bg-brand text-white' },
  ok: { label: 'Dalam SLA', cls: 'bg-lime-20 text-ink' },
  none: { label: 'Tanpa SLA', cls: 'bg-slate-100 text-slate-500' },
  closed: { label: 'Selesai', cls: 'bg-slate-100 text-slate-500' },
}
export const AGE_BUCKETS = [
  ['0-7', '0–7 hari', 0, 7], ['8-14', '8–14 hari', 7, 14], ['15-30', '15–30 hari', 14, 30], ['30+', '> 30 hari', 30, Infinity],
] as const

/** Aging and SLA state of a lead. idleDays = app_settings.lead_idle_days. */
export function leadHealth(l: Pick<Lead, 'stage' | 'created_at' | 'stage_changed_at' | 'last_activity_at' | 'next_follow_up'>, idleDays: number) {
  const open = isOpenLead(l.stage)
  const age = open ? days(l.created_at) : days(l.created_at, new Date(l.stage_changed_at).getTime())
  const inStage = days(l.stage_changed_at)
  const idle = days(l.last_activity_at)
  const sla = leadStage(l.stage)?.sla_days ?? null
  const status: SlaStatus = !open ? 'closed' : sla == null ? 'none' : inStage > sla ? 'over' : inStage >= sla * 0.7 ? 'near' : 'ok'
  const today = new Date().toISOString().slice(0, 10)
  const followUpDue = open && !!l.next_follow_up && l.next_follow_up <= today
  const followUpLate = open && !!l.next_follow_up && l.next_follow_up < today
  const idleOver = open && idle > idleDays
  return {
    open, age, inStage, idle, sla, status, followUpDue, followUpLate, idleOver,
    slaLeft: sla == null ? null : sla - inStage,
    needsAction: status === 'over' || idleOver || followUpLate,
    bucket: AGE_BUCKETS.find(([, , a, b]) => age >= a && age < b)?.[0] ?? '30+',
  }
}

/** "3 hari", "5 jam", "baru saja" */
export function durasi(d: number) {
  if (d >= 1) return `${Math.floor(d)} hari`
  const h = Math.floor(d * 24)
  return h >= 1 ? `${h} jam` : 'baru saja'
}
