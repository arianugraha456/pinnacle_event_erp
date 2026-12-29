import { tanggal } from '../lib/format'
import type { Outbound } from '../lib/crm'

const KIND: Record<string, string> = {
  contact: 'Pendekatan pertama', respond: 'Direspons', followup: 'Follow-up', reschedule: 'Reschedule', skip: 'Skip Reminder',
  close: 'Ditutup', convert: 'Menjadi Opportunity', cancelled: 'Dibatalkan',
}

export function OutboundTimeline({ o }: { o: Outbound }) {
  if (!o.log?.length) return <p className="text-sm text-slate-400">Belum ada aktivitas.</p>
  return (
    <ol className="space-y-1 text-sm">
      {o.log.map((e, i) => (
        <li key={i}>
          <span className="font-medium">{KIND[e.kind] ?? e.kind}</span>
          <span className="ml-2 text-xs text-slate-500">{new Date(e.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
          {e.from && e.date && <span className="ml-2 text-xs text-slate-500">{tanggal(e.from)} → {tanggal(e.date)}</span>}
          {e.note && <div className="text-slate-600">{e.note}</div>}
        </li>
      ))}
    </ol>
  )
}
