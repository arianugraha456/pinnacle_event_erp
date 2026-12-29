import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Flag, Mail, MapPin, MessageCircle, Phone, StickyNote, Trash2, Users, FileText, Bot } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { errMsg, tanggal } from '../lib/format'
import { ErrorBox, Field } from './ui'
import { OutboundTimeline } from './OutboundTimeline'
import type { Outbound } from '../lib/crm'

export interface Activity {
  id: string; lead_id: string; kind: string; note: string; next_action: string | null; next_action_date: string | null
  is_system: boolean; created_by: string | null; created_at: string; app_users?: { full_name: string } | null
}
const ACTIVITY_KINDS: Record<string, { label: string; icon: typeof Phone }> = {
  catatan: { label: 'Catatan', icon: StickyNote },
  telepon: { label: 'Telepon', icon: Phone },
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
  email: { label: 'Email', icon: Mail },
  meeting: { label: 'Meeting', icon: Users },
  kunjungan: { label: 'Kunjungan', icon: MapPin },
  quotation: { label: 'Quotation', icon: FileText },
  tahap: { label: 'Perubahan tahap', icon: Flag },
  sistem: { label: 'Sistem', icon: Bot },
}
const when = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })

/** Timeline of a lead's updates plus a form to add one. Adding an update sets the lead's last update and next follow-up. */
export function LeadHistory({ leadId, editable, nextFollowUp, onChanged }: {
  leadId: string; editable: boolean; nextFollowUp: string | null; onChanged: () => void
}) {
  const { user } = useAuth()
  const [rows, setRows] = useState<Activity[]>([])
  const blank = { kind: 'whatsapp', note: '', next_action: '', next_action_date: nextFollowUp ?? '' }
  const [f, setF] = useState(blank)
  const [error, setError] = useState<string | null>(null)
  const [outbound, setOutbound] = useState<Outbound[]>([])
  useEffect(() => {
    supabase.from('crm_outbound').select('*').eq('lead_id', leadId).then(({ data }) => setOutbound((data as Outbound[]) ?? []))
  }, [leadId])
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    supabase.from('lead_activities').select('*, app_users(full_name)').eq('lead_id', leadId).order('created_at', { ascending: false })
      .then(({ data }) => setRows((data as Activity[]) ?? []))
  }, [leadId])
  useEffect(load, [load])

  const add = async () => {
    setBusy(true); setError(null)
    const { error } = await supabase.from('lead_activities').insert({
      lead_id: leadId, kind: f.kind, note: f.note.trim(), next_action: f.next_action.trim() || null, next_action_date: f.next_action_date || null,
    })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setF({ ...blank, next_action_date: f.next_action_date })
    load(); onChanged()
  }
  const remove = async (a: Activity) => {
    if (!confirm('Hapus catatan riwayat ini?')) return
    const { error } = await supabase.from('lead_activities').delete().eq('id', a.id)
    if (error) setError(errMsg(error)); else { load(); onChanged() }
  }

  return (
    <div>
      <ErrorBox error={error} />
      {editable && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="mb-3 text-sm font-semibold">Tambah update</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Field label="Jenis">
              <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {Object.entries(ACTIVITY_KINDS).filter(([k]) => !['tahap', 'sistem'].includes(k)).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <Field label="Apa yang terjadi? *" className="sm:col-span-3">
              <textarea className="input" rows={2} placeholder="mis. Customer minta revisi warna, kirim mockup ulang besok" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </Field>
            <Field label="Rencana tindak lanjut" className="sm:col-span-2">
              <input className="input" placeholder="mis. Telepon konfirmasi desain" value={f.next_action} onChange={(e) => setF({ ...f, next_action: e.target.value })} />
            </Field>
            <Field label="Tanggal tindak lanjut">
              <input className="input" type="date" value={f.next_action_date} onChange={(e) => setF({ ...f, next_action_date: e.target.value })} />
            </Field>
            <div className="flex items-end"><button className="btn btn-primary w-full" disabled={busy || !f.note.trim()} onClick={add}>Simpan update</button></div>
          </div>
        </div>
      )}
      {outbound.map((o) => (
        <div key={o.id} className="mb-4 rounded-xl border border-slate-200 p-3 text-sm">
          <div className="mb-1 font-semibold">Aktivitas Outbound sebelum Opportunity ({o.type === 'retention' ? 'Retention' : 'Acquisition'})</div>
          <OutboundTimeline o={o} />
        </div>
      ))}
      <ol className="relative space-y-4 border-l-2 border-slate-100 pl-6">
        {rows.map((a) => {
          const k = ACTIVITY_KINDS[a.kind] ?? ACTIVITY_KINDS.catatan
          const mine = !a.is_system && (can(user, 'leads', 3) || (a.created_by === user?.id && can(user, 'leads', 2)))
          return (
            <li key={a.id} className="relative">
              <span className={`absolute -left-[35px] top-0 flex h-6 w-6 items-center justify-center rounded-full ring-4 ring-white ${a.is_system ? 'bg-slate-100 text-slate-500' : 'bg-brand text-white'}`}>
                <k.icon size={13} />
              </span>
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm">
                  <span className="font-semibold">{k.label}</span>
                  <span className="ml-2 text-xs text-slate-500">{when(a.created_at)}{a.app_users?.full_name ? ` · ${a.app_users.full_name}` : ''}</span>
                  <div className={`mt-0.5 whitespace-pre-wrap ${a.is_system ? 'text-slate-500' : ''}`}>{a.note}</div>
                  {(a.next_action || a.next_action_date) && (
                    <div className="mt-1 flex items-center gap-1 text-xs text-brand"><CalendarClock size={12} />
                      Tindak lanjut: {a.next_action ?? '-'}{a.next_action_date ? ` · ${tanggal(a.next_action_date)}` : ''}</div>
                  )}
                </div>
                {editable && mine && <button className="text-slate-400 hover:text-ink" aria-label="Hapus" onClick={() => remove(a)}><Trash2 size={14} /></button>}
              </div>
            </li>
          )
        })}
        {rows.length === 0 && <li className="text-sm text-slate-400">Belum ada riwayat.</li>}
      </ol>
    </div>
  )
}
