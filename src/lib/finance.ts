import { supabase } from './supabase'

export interface Balance { account_id: string; code: string; name: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; debit: number; credit: number; balance: number }
export interface MonthRow { month: string; revenue: number; cogs: number; expense: number; net: number }

export const iso = (d: Date) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}

export async function balances(from: string | null, to: string | null): Promise<Balance[]> {
  const { data, error } = await supabase.rpc('account_balances', { p_from: from, p_to: to })
  if (error) throw error
  return ((data as Balance[]) ?? []).map((b) => ({ ...b, balance: Number(b.balance), debit: Number(b.debit), credit: Number(b.credit) }))
}

export async function monthlyProfit(months = 12): Promise<MonthRow[]> {
  const { data, error } = await supabase.rpc('monthly_profit', { p_months: months })
  if (error) throw error
  return ((data as MonthRow[]) ?? []).map((m) => ({ ...m, revenue: Number(m.revenue), cogs: Number(m.cogs), expense: Number(m.expense), net: Number(m.net) }))
}

export const PERIODS = [
  { key: 'this_month', label: 'Bulan ini' },
  { key: 'last_month', label: 'Bulan lalu' },
  { key: 'this_quarter', label: 'Kuartal ini' },
  { key: 'this_year', label: 'Tahun ini' },
  { key: 'custom', label: 'Pilih tanggal' },
] as const

export function periodRange(key: string): [string, string] {
  const n = new Date()
  const y = n.getFullYear(), m = n.getMonth()
  switch (key) {
    case 'last_month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
    case 'this_quarter': { const q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))] }
    case 'this_year': return [iso(new Date(y, 0, 1)), iso(new Date(y, 11, 31))]
    default: return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))]
  }
}
