import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth, can, isOwner } from '../lib/auth'
import { angka, errMsg, rupiah } from '../lib/format'
import { useUsers } from '../lib/crm'
import { periodRange, type Period } from '../lib/period'
import { PeriodFilter, Pick } from './filters'

type M = Record<string, number | null> & { lost_reasons: { reason: string; n: number }[]; channels: { name: string; n: number; won: number }[] }
const pct = (a: number | null, b: number | null) => (b ? `${angka(Math.round((Number(a) / Number(b)) * 1000) / 10)}%` : '-')
const Group = ({ title, rows }: { title: string; rows: [string, ReactNode][] }) => (
  <div className="card p-4">
    <h3 className="mb-2 text-sm font-semibold">{title}</h3>
    <dl className="divide-y divide-slate-100">
      {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-1.5 text-sm"><dt className="text-slate-500">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
    </dl>
  </div>
)

/** CRM numbers, all computed by the database. The Owner sees the whole business or one person; others see their own. */
export function CrmMetrics() {
  const { user } = useAuth()
  const owner = isOwner(user)
  const allowed = can(user, 'leads') || can(user, 'kontak')
  const { sales } = useUsers()
  const [period, setPeriod] = useState<Period>({ preset: 'bulan', from: '', to: '' })
  const [who, setWho] = useState('')
  const [m, setM] = useState<M | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!allowed) return
    const iso = (d: string) => d || new Intl.DateTimeFormat('en-CA').format(new Date())
    const [from, to] = periodRange(period) ?? ['2020-01-01', '']
    supabase.rpc('crm_metrics', { p_from: from || '2020-01-01', p_to: iso(to), p_sales: who || null }).then(({ data, error }) => {
      setError(error ? errMsg(error) : null)
      setM((data as M) ?? null)
    })
  }, [period, who, allowed])

  if (!allowed) return null
  const n = (k: string) => Number(m?.[k] ?? 0)
  const out = n('outbound_acquisition') + n('outbound_retention')
  return (
    <section className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">CRM {owner ? (who ? '· individu' : '· seluruh bisnis') : '· kinerja saya'}</h2>
        <div className="flex flex-wrap gap-2">
          <PeriodFilter value={period} onChange={setPeriod} />
          {owner && <Pick label="Karyawan" all="Semua karyawan" value={who} onChange={setWho} options={sales.map((u) => [u.id, u.full_name] as const)} />}
        </div>
      </div>
      {error && <p className="mb-3 text-sm text-slate-500">Angka CRM belum bisa dimuat: {error}</p>}
      {m && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Group title="Acquisition" rows={[
          ['New Customers', n('new_customers')], ['New Accounts', n('new_accounts')],
          ['Prospect Conversion Rate', pct(m.prospects_converted, m.prospects)], ['Acquisition Revenue', rupiah(n('acquisition_revenue'))],
        ]} />
        <Group title="Retention" rows={[
          ['Account Retention Rate', pct(m.accounts_retained, m.accounts_prev)], ['Repeat Purchase Rate', pct(m.repeat_buyers, m.buyers)],
          ['Retention Revenue', rupiah(n('retention_revenue'))], ['Lifetime Revenue', rupiah(n('lifetime_revenue'))],
          ['Account Revenue Growth', n('revenue_prev') ? pct(n('revenue') - n('revenue_prev'), m.revenue_prev) : '-'],
          ['Purchase Frequency', n('buying_accounts') ? angka(Math.round((n('orders') / n('buying_accounts')) * 10) / 10) : '-'],
        ]} />
        <Group title="Opportunity" rows={[
          ['Total Opportunities', n('opportunities')], ['Active Pipeline Value', rupiah(n('pipeline_value'))],
          ['Win Rate', pct(m.won, n('won') + n('lost'))], ['Opportunity Conversion Rate', pct(m.won, m.opportunities)],
          ['Won Value', rupiah(n('won_value'))], ['Average Sales Cycle', m.cycle_days == null ? '-' : `${angka(m.cycle_days)} hari`],
        ]} />
        <Group title="Sales Activity" rows={[
          ['Outbound hari ini', m.daily_target ? `${n('outbound_today')} / ${n('daily_target')}` : n('outbound_today')],
          ['Outbound Volume', `${out} (A ${n('outbound_acquisition')} · R ${n('outbound_retention')})`],
          ['Outbound Response Rate', pct(m.outbound_responded, out)], ['Outbound Conversion Rate', pct(m.outbound_converted, out)],
          ['Follow-up Compliance', pct(m.followup_ontime, m.followup_due)], ['Retention Schedule Compliance', pct(m.retention_ontime, m.retention_due)],
        ]} />
        {m.lost_reasons.length > 0 && <Group title="Lost Reason Analysis" rows={m.lost_reasons.slice(0, 8).map((r) => [r.reason, r.n])} />}
        {m.channels.length > 0 && <Group title="Channel Opportunity" rows={m.channels.slice(0, 8).map((c) => [c.name, `${c.n} · ${c.won} won`])} />}
      </div>}
    </section>
  )
}
