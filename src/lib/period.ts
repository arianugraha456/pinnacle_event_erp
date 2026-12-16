import { iso } from './finance'

// Period filter for list pages. Dates compare as yyyy-mm-dd strings.
export type PeriodPreset = '' | 'hari' | 'minggu' | '7hari' | 'bulan' | 'bulan-lalu' | 'bulan-depan' | '30hari' | '3bulan' | 'kuartal' | 'tahun' | 'tahun-lalu' | 'custom'
export interface Period { preset: PeriodPreset; from: string; to: string }
export const ALL_TIME: Period = { preset: '', from: '', to: '' }

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  '': 'Semua periode', hari: 'Hari ini', minggu: 'Minggu ini', '7hari': '7 hari terakhir', bulan: 'Bulan ini', 'bulan-lalu': 'Bulan lalu',
  'bulan-depan': 'Bulan depan', '30hari': '30 hari terakhir', '3bulan': '3 bulan terakhir', kuartal: 'Kuartal ini', tahun: 'Tahun ini',
  'tahun-lalu': 'Tahun lalu', custom: 'Pilih tanggal…',
}

/** [from, to] inclusive, or null for all time. */
export function periodRange(p: Period, today = new Date()): [string, string] | null {
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate()
  switch (p.preset) {
    case 'hari': return [iso(today), iso(today)]
    case 'minggu': { const mon = d - ((today.getDay() + 6) % 7); return [iso(new Date(y, m, mon)), iso(new Date(y, m, mon + 6))] }
    case '7hari': return [iso(new Date(y, m, d - 6)), iso(today)]
    case '30hari': return [iso(new Date(y, m, d - 29)), iso(today)]
    case 'bulan-depan': return [iso(new Date(y, m + 1, 1)), iso(new Date(y, m + 2, 0))]
    case 'kuartal': { const q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))] }
    case 'tahun-lalu': return [`${y - 1}-01-01`, `${y - 1}-12-31`]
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
