import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FileText, Pencil, Plus, Target, Trash2, Zap } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg, STAGES, isOpenLead, stageLabel } from '../../lib/format'
import { DOC_TYPES, PLACEHOLDERS, type WaTemplate } from '../../lib/wa'

const KINDS = {
  followup: { label: 'Follow-up lead', icon: Target, desc: 'Dipakai di tab Follow-up. Template sesuai tahap lead dipilih otomatis.' },
  document: { label: 'Kirim dokumen', icon: FileText, desc: 'Pesan pengantar saat mengirim SO, invoice DP / pelunasan, dan surat jalan.' },
  quick: { label: 'Balasan cepat', icon: Zap, desc: 'Muncul di tombol ⚡ saat membalas chat.' },
} as const

// Owner: message templates.
export function Templates() {
  const [rows, setRows] = useState<WaTemplate[]>([])
  const [edit, setEdit] = useState<Partial<WaTemplate> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('wa_templates').select('*').order('sort')
    setRows((data as WaTemplate[]) ?? [])
  }, [])
  useEffect(() => { load() }, [load])
  const remove = async (t: WaTemplate) => {
    if (!confirm(`Hapus template "${t.title}"?`)) return
    const { error } = await supabase.from('wa_templates').delete().eq('id', t.id)
    setError(error ? errMsg(error) : null); load()
  }

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <p className="text-xs text-slate-500">Isian otomatis: <code className="rounded bg-white px-1.5 py-0.5 shadow-sm">{PLACEHOLDERS}</code></p>
      {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => {
        const K = KINDS[k]
        return (
          <div key={k} className="card p-5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold"><K.icon size={17} className="text-brand" />{K.label}</div>
              <button className="btn btn-ghost !py-1.5 text-xs" onClick={() => setEdit({ kind: k, doc_type: k === 'document' ? 'so' : null })}><Plus size={14} />Tambah</button>
            </div>
            <p className="mb-3 text-xs text-slate-500">{K.desc}</p>
            <div className="grid gap-2 md:grid-cols-2">
              {rows.filter((t) => t.kind === k).map((t) => (
                <div key={t.id} className="rounded-2xl border border-slate-100 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-semibold">{t.title}
                      <span className="ml-2 text-[11px] font-normal text-slate-400">
                        {t.kind === 'followup' ? (t.stage ? `Tahap ${stageLabel(t.stage)}` : 'Semua tahap') : t.kind === 'document' ? DOC_TYPES[t.doc_type ?? ''] : ''}
                      </span>
                    </div>
                    <div className="flex shrink-0">
                      <button className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink" onClick={() => setEdit(t)} aria-label="Ubah"><Pencil size={14} /></button>
                      <button className="rounded-full p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" onClick={() => remove(t)} aria-label="Hapus"><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs text-slate-600">{t.body}</div>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      <TemplateForm value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />
    </div>
  )
}

function TemplateForm({ value, onClose, onSaved }: { value: Partial<WaTemplate> | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Partial<WaTemplate>>({})
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<Partial<WaTemplate> | null>(null)
  if (value !== key) { setKey(value); setF(value ?? {}); setError(null) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const row = { kind: f.kind, title: f.title?.trim(), body: f.body?.trim(), stage: f.kind === 'followup' ? f.stage || null : null, doc_type: f.kind === 'document' ? f.doc_type : null, sort: f.sort ?? 5 }
    const { error } = value?.id ? await supabase.from('wa_templates').update(row).eq('id', value.id) : await supabase.from('wa_templates').insert(row)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  return (
    <Modal title={value?.id ? 'Ubah template' : 'Tambah template'} open={!!value} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Judul *"><input className="input" required value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        {f.kind === 'followup' && (
          <Field label="Untuk tahap lead">
            <select className="input" value={f.stage ?? ''} onChange={(e) => setF({ ...f, stage: e.target.value || null })}>
              <option value="">Semua tahap</option>
              {STAGES.filter((s) => isOpenLead(s.key)).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </Field>
        )}
        {f.kind === 'document' && (
          <Field label="Dokumen">
            <select className="input" value={f.doc_type ?? 'so'} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>
              {Object.entries(DOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        )}
        <Field label="Isi pesan *"><textarea className="input" required rows={7} value={f.body ?? ''} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <p className="-mt-2 text-xs text-slate-500">Isian: {PLACEHOLDERS}</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn btn-primary">Simpan</button>
        </div>
      </form>
    </Modal>
  )
}
