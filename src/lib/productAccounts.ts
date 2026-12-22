import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { PickOption } from '../components/SearchSelect'

// The four accounts a product posts to. Empty on the product = the default of its product type.
export type AccountKind = 'income' | 'cogs' | 'valuation' | 'adjustment'
export const ACCOUNT_KINDS: { kind: AccountKind; col: `${AccountKind}_account_id`; label: string; hint: string; types: string[] }[] = [
  { kind: 'income', col: 'income_account_id', label: 'Akun pendapatan', hint: 'Kredit saat invoice terbit / barang dikirim', types: ['revenue'] },
  { kind: 'cogs', col: 'cogs_account_id', label: 'Akun HPP', hint: 'Debit saat bahan dipakai di WO, barang stok dikirim, atau PO proyek diterima', types: ['expense'] },
  { kind: 'valuation', col: 'valuation_account_id', label: 'Akun persediaan', hint: 'Tempat nilai stok dicatat (aset)', types: ['asset'] },
  { kind: 'adjustment', col: 'adjustment_account_id', label: 'Akun selisih stok', hint: 'Selisih stok opname / penyesuaian (selain stok awal)', types: ['expense', 'revenue'] },
]

export interface Account { id: string; code: string; name: string; type: string; is_active: boolean }
export interface TypeAccounts {
  product_type: string; income_account_id: string; cogs_account_id: string; valuation_account_id: string; adjustment_account_id: string
}

// accounts that can never hold stock value
const NOT_VALUATION = ['1-1100', '1-1200', '1-1300', '1-1500', '1-1900']

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [defaults, setDefaults] = useState<TypeAccounts[]>([])
  const [bankCoa, setBankCoa] = useState<string[]>([])
  const reload = () => Promise.all([
    supabase.from('chart_of_accounts').select('id, code, name, type, is_active').order('code'),
    supabase.from('product_type_accounts').select('*'),
    supabase.from('bank_accounts').select('coa_id'),
  ]).then(([a, d, b]) => {
    setAccounts((a.data as Account[]) ?? [])
    setDefaults((d.data as TypeAccounts[]) ?? [])
    setBankCoa(((b.data as { coa_id: string | null }[]) ?? []).map((x) => x.coa_id).filter(Boolean) as string[])
  })
  useEffect(() => { reload() }, [])
  const options = (kind: AccountKind): PickOption[] => {
    const k = ACCOUNT_KINDS.find((x) => x.kind === kind)!
    return accounts
      .filter((a) => a.is_active && k.types.includes(a.type)
        && !(kind === 'valuation' && (NOT_VALUATION.includes(a.code) || bankCoa.includes(a.id))))
      .map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))
  }
  const label = (id: string | null | undefined) => {
    const a = accounts.find((x) => x.id === id)
    return a ? `${a.code} ${a.name}` : '-'
  }
  const defaultOf = (productType: string | undefined, kind: AccountKind) =>
    defaults.find((d) => d.product_type === productType)?.[`${kind}_account_id`] ?? null
  return { accounts, defaults, options, label, defaultOf, reload }
}
