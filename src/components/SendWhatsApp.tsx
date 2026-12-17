import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, FileText, Send } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { DOC_TYPES, accountState, fillTemplate, loadAccounts, printDocToPdf, type WaAccount, type WaTemplate } from '../lib/wa'
import { errMsg } from '../lib/format'
import { ErrorBox, Field, Modal } from './ui'

// Send the document printed on this page (SO, invoice, surat jalan) as a PDF over WhatsApp.
export function SendWhatsApp({ open, onClose, docType, fileName, phone, vars, leadId, defaultBody }: {
  open: boolean; onClose: () => void
  docType: 'so' | 'invoice_dp' | 'invoice_pelunasan' | 'surat_jalan' | 'slip_gaji'
  defaultBody?: string
  fileName: string; phone: string | null | undefined
  vars: Record<string, string | null | undefined>; leadId?: string | null
}) {
  const [accounts, setAccounts] = useState<WaAccount[]>([])
  const [templates, setTemplates] = useState<WaTemplate[]>([])
  const [account, setAccount] = useState('')
  const [to, setTo] = useState('')
  const [body, setBody] = useState('')
  const [attach, setAttach] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open) return
    setDone(false); setError(null); setTo(phone ?? ''); setAttach(true)
    Promise.all([loadAccounts(), supabase.from('wa_templates').select('*').eq('kind', 'document').eq('doc_type', docType).order('sort')])
      .then(([a, t]) => {
        setAccounts(a); setAccount(a.find((x) => x.status === 'online')?.id ?? a[0]?.id ?? '')
        const list = (t.data as WaTemplate[]) ?? []
        setTemplates(list)
        setBody(list[0] ? fillTemplate(list[0].body, vars) : (defaultBody ?? ''))
      })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      let res
      if (attach) {
        setBusy('Membuat PDF…')
        const pdf = await printDocToPdf()
        setBusy('Mengirim…')
        res = await supabase.rpc('wa_send_doc', { p_file_name: fileName, p_base64: pdf, p_caption: body, p_phone: to, p_account: account || null, p_lead: leadId ?? null })
      } else {
        setBusy('Mengirim…')
        res = await supabase.rpc('wa_send', { p_body: body, p_phone: to, p_account: account || null, p_lead: leadId ?? null })
      }
      if (res.error) throw res.error
      setDone(true)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal title={`Kirim ${DOC_TYPES[docType] ?? 'Slip Gaji'} via WhatsApp`} open={open} onClose={onClose}>
      {done ? (
        <div className="space-y-4 text-center text-sm">
          <CheckCircle2 size={40} className="mx-auto text-emerald-500" />
          <p>Pesan masuk antrean dan terkirim dalam beberapa detik selama WhatsApp tersambung.</p>
          <div className="flex justify-center gap-2">
            <Link to="/whatsapp" className="btn btn-ghost">Buka WhatsApp</Link>
            <button className="btn btn-primary" onClick={onClose}>Selesai</button>
          </div>
        </div>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-slate-500">Belum ada nomor WhatsApp. Owner bisa menambahkannya di menu WhatsApp → Nomor.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          {accounts.length > 1 && (
            <Field label="Kirim dari">
              <select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} · {accountState(a).label}</option>)}
              </select>
            </Field>
          )}
          <Field label="Nomor WhatsApp tujuan *"><input className="input" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="0812 3456 7890" /></Field>
          {templates.length > 1 && (
            <Field label="Template">
              <select className="input" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) setBody(fillTemplate(t.body, vars)) }}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </Field>
          )}
          <Field label="Pesan *"><textarea className="input" required rows={5} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <label className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
            <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
            <FileText size={16} className="text-brand" />Lampirkan PDF <span className="truncate text-slate-500">{fileName}</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
            <button className="btn btn-primary" disabled={!!busy}><Send size={16} />{busy ?? 'Kirim'}</button>
          </div>
        </form>
      )}
    </Modal>
  )
}
