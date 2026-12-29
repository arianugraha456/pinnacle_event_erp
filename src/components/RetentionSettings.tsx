import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/format'
import { RETENTION_PATTERN, UNIT, todayISO, type Account } from '../lib/crm'
import { ErrorBox, Field } from './ui'

/** The one Retention setting of an Account; used on the Account page and on Outbound → Retention. */
export function RetentionSettings({ account, editable, onSaved }: { account: Account; editable: boolean; onSaved: () => void }) {
  const [f, setF] = useState({
    pattern: account.retention_pattern ?? 'recurring', every: String(account.retention_every ?? ''),
    unit: account.retention_unit ?? 'month', date: account.retention_date ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (enabled: boolean) => {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('crm_retention_set', {
      p_account: account.id, p_enabled: enabled, p_pattern: enabled ? f.pattern : null,
      p_every: enabled && f.pattern !== 'custom' ? Number(f.every) || null : null,
      p_unit: enabled && f.pattern !== 'custom' ? f.unit : null, p_date: enabled && f.pattern !== 'interval' ? f.date || null : null,
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    onSaved()
  }

  return (
    <div>
      <ErrorBox error={error} />
      <p className="mb-3 text-sm">
        Status: <b>{account.retention_enabled ? 'Aktif' : account.retention_decided_at ? 'Tidak diaktifkan' : 'Belum ditentukan'}</b>
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Field label="Pola" className="sm:col-span-2">
          <select className="input" disabled={!editable} value={f.pattern} onChange={(e) => setF({ ...f, pattern: e.target.value as typeof f.pattern })}>
            {Object.entries(RETENTION_PATTERN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {f.pattern !== 'custom' && <>
          <Field label="Setiap"><input className="input" type="number" min="1" disabled={!editable} value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })} /></Field>
          <Field label="Satuan">
            <select className="input" disabled={!editable} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as typeof f.unit })}>
              {Object.entries(UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </>}
        {f.pattern !== 'interval' && (
          <Field label={f.pattern === 'custom' ? 'Tanggal *' : 'Mulai tanggal (opsional)'}>
            <input className="input" type="date" min={f.pattern === 'custom' ? todayISO() : undefined} disabled={!editable} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
        )}
      </div>
      {editable && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {(account.retention_enabled || !account.retention_decided_at) && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save(false)}>{account.retention_enabled ? 'Nonaktifkan Retention' : 'Tidak perlu Retention'}</button>
          )}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>{account.retention_enabled ? 'Simpan pengaturan' : 'Aktifkan Retention'}</button>
        </div>
      )}
    </div>
  )
}
