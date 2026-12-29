import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { stageLabel } from '../lib/format'
import type { Lead } from '../lib/types'
import { Field } from './ui'

export interface Pick { lead: string | null; need: string }
export const picked = (p: Pick) => !!p.lead || !!p.need.trim()

/** Which Opportunity an order or quotation belongs to: an open one, or a new one with the need written down. */
export function OpportunityPick({ contactId, value, onChange }: { contactId: string; value: Pick; onChange: (p: Pick) => void }) {
  const [rows, setRows] = useState<Lead[] | null>(null)
  const [mode, setMode] = useState('')
  useEffect(() => {
    let live = true
    setRows(null); setMode(''); onChange({ lead: null, need: '' })
    supabase.from('leads').select('id, stage, product_interest, archived_at').eq('contact_id', contactId).not('stage', 'in', '(won,lost)').order('created_at', { ascending: false }).then(({ data }) => {
      if (!live) return
      const open = (data as Lead[]) ?? []
      const usable = open.filter((l) => !l.archived_at)
      setRows(open)
      // one choice is taken for you; several must be chosen
      const first = usable.length === 1 ? usable[0].id : usable.length ? '' : 'new'
      setMode(first)
      onChange({ lead: first && first !== 'new' ? first : null, need: '' })
    })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId])
  if (!rows) return <p className="mt-3 text-sm text-slate-400">Memuat Opportunity…</p>
  return (
    <div className="mt-3 space-y-3">
      <Field label="Opportunity">
        <select className="input" value={mode} onChange={(e) => { setMode(e.target.value); onChange({ lead: e.target.value && e.target.value !== 'new' ? e.target.value : null, need: '' }) }}>
          {!mode && <option value="">Pilih Opportunity…</option>}
          {rows.map((l) => (
            <option key={l.id} value={l.id} disabled={!!l.archived_at}>
              {l.product_interest || 'Tanpa keterangan'} · {stageLabel(l.stage)}{l.archived_at ? ' (diarsipkan, aktifkan dulu)' : ''}
            </option>
          ))}
          <option value="new">+ Opportunity baru</option>
        </select>
      </Field>
      {mode === 'new' && <Field label="Kebutuhan pelanggan *"><input className="input" value={value.need} onChange={(e) => onChange({ lead: null, need: e.target.value })} placeholder="mis. Lanyard 2cm full print 200 pcs" /></Field>}
    </div>
  )
}
