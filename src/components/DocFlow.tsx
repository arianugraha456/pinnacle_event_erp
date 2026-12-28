import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check, Route as RouteIcon } from 'lucide-react'
import { buildSteps, flowSummary, loadDeal, type Step } from '../lib/flow'
import { tanggalJam } from '../lib/format'

// document numbers (INV/DP/2026/12/0021) may wrap only after a slash, never inside the number
const breakable = (t: string) => t.replace(/\//g, '/\u200b')

/** Horizontal lead → done tracker. */
export function FlowSteps({ steps, current, compact }: { steps: Step[]; current?: string; compact?: boolean }) {
  return (
    <ol className={`flex items-start py-1.5 ${compact ? 'min-w-max' : 'w-full min-w-max lg:min-w-0'}`}>
      {steps.map((s, i) => {
        const here = !!current && s.ids.includes(current)
        const dot = s.state === 'done' ? 'bg-lime text-ink' : s.state === 'active' ? (s.late ? 'bg-night text-lime' : 'bg-brand text-white') : 'bg-slate-100 text-slate-400'
        const body = (
          <>
            <span className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${dot} ${here ? 'ring-4 ring-brand/30' : ''}`}>
              {s.state === 'done' ? <Check size={14} strokeWidth={3} /> : s.late ? <AlertTriangle size={13} /> : i + 1}
            </span>
            <span className={`mt-1.5 text-xs font-semibold ${s.state === 'pending' ? 'text-slate-400' : 'text-ink'}`}>{s.label}</span>
            {!compact && <span className={`mt-0.5 text-[11px] leading-snug break-words ${s.late ? 'font-semibold text-ink' : 'text-slate-500'}`}>{breakable(s.sub)}{s.late ? ' · terlambat' : ''}</span>}
            {!compact && s.at && <span className={`mt-1 rounded-full px-1.5 py-px text-[10px] leading-snug tabular-nums ${s.state === 'done' ? 'bg-lime-20 text-ink' : 'bg-slate-100 text-slate-600'}`} title={`${s.atLabel ?? ''} ${tanggalJam(s.at)}`}>{s.atLabel} {tanggalJam(s.at)}</span>}
          </>
        )
        return (
          <li key={s.key} data-now={s.state === 'active' || undefined} className={`relative flex flex-col items-center px-1 text-center ${compact ? 'w-20' : 'w-[120px] flex-none lg:w-auto lg:min-w-0 lg:flex-1'}`}>
            {i > 0 && <span className={`absolute right-1/2 top-3.5 h-0.5 w-full ${steps[i - 1].state === 'done' ? 'bg-lime' : 'bg-slate-200'}`} />}
            {s.to && !here ? <Link to={s.to} className="flex flex-col items-center hover:opacity-80" title={s.sub}>{body}</Link> : <div className="flex flex-col items-center" title={s.sub}>{body}</div>}
          </li>
        )
      })}
    </ol>
  )
}

/** Tracker card for a document page: finds the whole deal around the given document.
 *  `version` is the page's freshly loaded document: each reload (stage change, payment, QC) refreshes the tracker. */
export function DocFlow({ soId, quotationId, leadId, current, version }: { soId?: string; quotationId?: string; leadId?: string; current?: string; version?: unknown }) {
  const [steps, setSteps] = useState<Step[] | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // the tracker loads at once, next to the page; it reloads when the page reloads its document after a change
  // (not on the page's first load, which ran at the same time)
  const seen = useRef<unknown>(undefined)
  useEffect(() => {
    const first = seen.current === undefined && version !== undefined
    seen.current = version
    if (first && steps) return
    let off = false
    loadDeal({ soId, quotationId, leadId }).then((d) => { if (!off) setSteps(d ? buildSteps(d) : null) }).catch(() => {})
    return () => { off = true }
  }, [soId, quotationId, leadId, version])
  // on a narrow screen the tracker scrolls: bring the step in progress into view
  useEffect(() => {
    const el = box.current
    const now = el && [...el.querySelectorAll<HTMLElement>('li[data-now]')].pop()
    if (el && now && el.scrollWidth > el.clientWidth) el.scrollLeft = Math.max(0, now.offsetLeft + now.offsetWidth / 2 - el.clientWidth / 2)
  }, [steps])
  if (!steps) return null
  const sum = flowSummary(steps)
  return (
    <div className="card no-print mb-6 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><RouteIcon size={16} />Tracking pesanan</h2>
        <span className="text-xs text-slate-500">{sum.finished ? 'Selesai' : `${sum.done}/${sum.total} tahap · sekarang: ${sum.current?.label ?? '-'}`}</span>
      </div>
      <div ref={box} className="sidebar-scroll relative overflow-x-auto"><FlowSteps steps={steps} current={current} /></div>
    </div>
  )
}
