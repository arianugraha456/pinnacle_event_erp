import { rupiah } from '../lib/format'
import type { DpType, SalesOrder } from '../lib/types'

// Same rule as private.dp_amount in the database.
export function dpAmount(type: DpType | undefined, value: number | null | undefined, total: number) {
  const t = Math.max(Number(total) || 0, 0)
  const v = Math.max(Number(value) || 0, 0)
  if (type === 'none') return 0
  if (type === 'amount') return Math.min(v, t)
  return Math.round((t * Math.min(v, 100)) / 100)
}
export function dpLabel(type: DpType | undefined, value: number | null | undefined) {
  if (type === 'none') return 'Tanpa DP'
  if (type === 'amount') return `DP ${rupiah(value ?? 0)}`
  return `DP ${Number(value ?? 0)}%`
}

// Where a Sales Order stands before production may start (Enrico's flow)
type ReadyFields = Pick<SalesOrder, 'status' | 'production_ready' | 'dp_reconciled' | 'release_status'> & Partial<Pick<SalesOrder, 'delivered_at' | 'received_at' | 'approved_at'>>
export function readiness(so: ReadyFields, hasDp: boolean) {
  if (so.status === 'cancelled') return { ready: false, label: 'Dibatalkan', reason: 'Dibatalkan' }
  if (so.status === 'draft') return { ready: false, label: 'Draft · menunggu persetujuan pelanggan', reason: 'Menunggu persetujuan pelanggan' }
  if (!so.production_ready) {
    const reason = so.release_status === 'requested' ? 'Menunggu Persetujuan Owner' : 'Menunggu DP'
    return { ready: false, label: `Menunggu Izin Produksi · ${reason}`, reason }
  }
  if (so.dp_reconciled) return { ready: true, label: 'DP terverifikasi · siap produksi', reason: null }
  if (so.release_status === 'approved') return { ready: true, label: 'Diizinkan Owner · siap produksi', reason: null }
  if (!hasDp) return { ready: true, label: 'Tanpa DP · siap produksi', reason: null }
  return { ready: true, label: 'Siap produksi', reason: null }
}
/** text shown on a WO while its order may not start yet */
export const waitReason = (so?: Partial<Pick<SalesOrder, 'production_ready' | 'release_status' | 'status'>> | null) =>
  !so || so.production_ready || so.production_ready === undefined ? null : so.release_status === 'requested' ? 'Menunggu Persetujuan Owner' : 'Menunggu DP'

export const APPROVAL_CHANNEL: Record<string, string> = { whatsapp: 'WhatsApp', email: 'Email', tanda_tangan: 'Tanda tangan / PO tertulis', lainnya: 'Lainnya' }

interface Props {
  type: DpType
  value: number | null
  total: number
  onChange: (type: DpType, value: number | null) => void
  disabled?: boolean
}

export function DpEditor({ type, value, total, onChange, disabled }: Props) {
  const amt = dpAmount(type, value, total)
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select className="input w-40" value={type} disabled={disabled}
          onChange={(e) => {
            const t = e.target.value as DpType
            onChange(t, t === 'none' ? null : t === 'amount' ? amt : total > 0 ? Math.round((amt / total) * 10000) / 100 || 50 : 50)
          }}>
          <option value="percent">Persen (%)</option>
          <option value="amount">Nominal (Rp)</option>
          <option value="none">Tanpa DP</option>
        </select>
        {type !== 'none' && (
          <input className="input flex-1 text-right" type="number" min="0" max={type === 'percent' ? 100 : undefined} step="any" disabled={disabled}
            value={value ?? ''} onChange={(e) => onChange(type, e.target.value === '' ? null : Number(e.target.value))} />
        )}
      </div>
      <div className="flex justify-between text-xs text-slate-500">
        <span>{type === 'none' ? 'Tidak ada invoice DP; seluruh nilai ditagih di invoice pelunasan.' : type === 'percent' ? `${Number(value ?? 0)}% dari total` : total > 0 ? `≈ ${Math.round((amt / total) * 1000) / 10}% dari total` : ''}</span>
        <span className="font-semibold text-ink">{rupiah(amt)}</span>
      </div>
    </div>
  )
}
