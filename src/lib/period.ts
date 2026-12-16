import { iso } from './finance'

// Period filter for list pages. Dates compare as yyyy-mm-dd strings.
export type PeriodPreset = '' | 'bulan' | 'bulan-lalu' | '3bulan' | 'tahun' | 'custom'
export interface Period { preset: PeriodPreset; from: string; to: string }
export const ALL_TIME: Period = { preset: '', from: '', to: '' }

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  '': 'Semua periode', bulan: 'Bulan ini', 'bulan-lalu': 'Bulan lalu', '3bulan': '3 bulan terakhir', tahun: 'Tahun ini', custom: 'Pilih tanggal…',
}

/** [from, to] inclusive, or null for all time. */
export function periodRange(p: Period, today = new Date()): [string, string] | null {
  const y = today.getFullYear(), m = today.getMonth()
  switch (p.preset) {
    case 'bulan': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))]
    case 'bulan-lalu': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
    case '3bulan': return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))]
    case 'tahun': return [`${y}-01-01`, `${y}-12-31`]
    case 'custom': return p.from || p.to ? [p.from || '0000-01-01', p.to || '9999-12-31'] : null
    default: return null
  }
}

export function inPeriod(date: string | null | undefined, p: Period) {
  const r = periodRange(p)
  if (!r) return true
  if (!date) return false
  const d = date.slice(0, 10)
  return d >= r[0] && d <= r[1]
}
