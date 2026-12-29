import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/format'
import type { Account } from '../lib/crm'
import type { Contact } from '../lib/types'
import { ErrorBox, Field } from './ui'
import SearchSelect from './SearchSelect'

/** Before confirming the order of someone who has not paid yet: existing Account, or the name of a new one. */
export function AccountChoice({ contact, onSaved }: { contact: Contact; onSaved: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [mode, setMode] = useState<'existing' | 'new'>(contact.account_id ? 'existing' : 'new')
  const [id, setId] = useState(contact.account_id ?? '')
  const [name, setName] = useState(contact.planned_account ?? contact.organization_name ?? contact.name)
  const [error, setError] = useState<string | null>(null)
  const saved = contact.account_id || contact.planned_account
  useEffect(() => { supabase.from('crm_accounts').select('*').order('name').then(({ data }) => setAccounts((data as Account[]) ?? [])) }, [])

  const save = async () => {
    setError(null)
    const { error } = await supabase.rpc('crm_set_account', { p_contact: contact.id, p_account: mode === 'existing' ? id : null, p_new_name: mode === 'new' ? name : null })
    if (error) return setError(errMsg(error))
    onSaved()
  }

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 text-sm font-semibold">Account {saved ? '✓' : '(wajib dipilih)'}</div>
      <ErrorBox error={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
        <Field label="Pilihan">
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="existing">Existing Account</option>
            <option value="new">New Account</option>
          </select>
        </Field>
        <Field label={mode === 'existing' ? 'Account' : 'Nama Account baru'}>
          {mode === 'existing'
            ? <SearchSelect value={id} onChange={setId} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
            : <input className="input" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <button type="button" className="btn btn-ghost" disabled={mode === 'existing' ? !id : !name.trim()} onClick={save}>Simpan Account</button>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Customer dan Account dibuat otomatis setelah pembayaran pertama diverifikasi.</p>
    </div>
  )
}
