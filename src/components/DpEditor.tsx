import { rupiah } from '../lib/format'
import type { DpType, SalesOrder, StartRule } from '../lib/types'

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

export const START_RULE: Record<StartRule, { label: string; hint: string }> = {
  dp_paid: { label: 'Tunggu DP lunas', hint: 'Work Order, PO proyek dan pengiriman baru bisa setelah invoice DP lunas.' },
  dp_partial: { label: 'Boleh mulai setelah DP dibayar sebagian', hint: 'Cukup ada pembayaran DP berapa pun.' },
  released: { label: 'Boleh mulai tanpa menunggu DP', hint: 'Keputusan Owner, misalnya pelanggan lama atau instansi yang bayar di akhir. Invoice DP (bila ada) tetap ditagih.' },
}

// Readiness badge text for a Sales Order
export function readiness(so: Pick<SalesOrder, 'production_ready' | 'dp_reconciled' | 'dp_type' | 'start_rule'>, hasDp: boolean) {
  if (!so.production_ready) return { ready: false, label: 'Menunggu pembayaran DP' }
  if (so.dp_reconciled) return { ready: true, label: 'DP Lunas · siap produksi' }
  if (!hasDp) return { ready: true, label: 'Tanpa DP · siap produksi' }
  if (so.start_rule === 'released') return { ready: true, label: 'Diizinkan Owner · siap produksi' }
  return { ready: true, label: 'DP dibayar sebagian · siap produksi' }
}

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
