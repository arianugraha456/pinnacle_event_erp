import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, FileText, Receipt, Send, Target, Truck, UserPlus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Modal } from '../../components/ui'
import { INVOICE_STATUS, isOpenLead, leadStageCls, rupiah, stageLabel, tanggal } from '../../lib/format'
import { ContactForm } from '../Contacts'
import { chatTitle, phoneLabel, type WaChat } from '../../lib/wa'

interface LeadRow { id: string; stage: string; product_interest: string | null; next_follow_up: string | null; event_date: string | null; estimated_value: number | null }
interface SoRow { id: string; so_number: string; status: string; total: number; production_ready: boolean; delivered_at: string | null }
interface InvRow { id: string; invoice_number: string; invoice_type: 'dp' | 'pelunasan'; status: string; amount: number; amount_paid: number; sales_order_id: string }

// Right-hand panel of a chat: who it is, their open leads, and documents ready to send.
export function InfoPanel({ chat, onChanged }: { chat: WaChat; onChanged: () => void }) {
  const [leads, setLeads] = useState<LeadRow[]>([])
  const [sos, setSos] = useState<SoRow[]>([])
  const [invs, setInvs] = useState<InvRow[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!chat.contact_id) { setLeads([]); setSos([]); setInvs([]); return }
    let stop = false
    ;(async () => {
      const [l, s] = await Promise.all([
        supabase.from('leads').select('id, stage, product_interest, next_follow_up, event_date, estimated_value').eq('contact_id', chat.contact_id!).order('created_at', { ascending: false }).limit(10),
        supabase.from('sales_orders').select('id, so_number, status, total, production_ready, delivered_at').eq('contact_id', chat.contact_id!).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(6),
      ])
      const soRows = (s.data as SoRow[]) ?? []
      const i = soRows.length
        ? await supabase.from('invoices').select('id, invoice_number, invoice_type, status, amount, amount_paid, sales_order_id').in('sales_order_id', soRows.map((x) => x.id)).order('created_at', { ascending: false })
        : { data: [] }
      if (stop) return
      setLeads((l.data as LeadRow[]) ?? []); setSos(soRows); setInvs((i.data as InvRow[]) ?? [])
    })()
    return () => { stop = true }
  }, [chat.contact_id])

  const openLeads = leads.filter((l) => isOpenLead(l.stage))

  return (
    <div className="space-y-5 p-4 text-sm">
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-brand to-sky-400 text-xl font-semibold text-white">
          {chatTitle(chat).replace(/^\+/, '').slice(0, 1).toUpperCase()}
        </div>
        <div className="mt-2 font-semibold">{chatTitle(chat)}</div>
        {chat.contacts?.organization_name && <div className="text-xs text-slate-500">{chat.contacts.name}</div>}
        <div className="text-xs text-slate-500">{phoneLabel(chat.phone)}</div>
        {chat.name && chat.contacts && <div className="text-[11px] text-slate-400">Nama di WhatsApp: {chat.name}</div>}
        {!chat.contact_id && (
          <button className="btn btn-ghost mt-3 !py-1.5 text-xs" onClick={() => setSaving(true)}><UserPlus size={14} />Simpan sebagai kontak</button>
        )}
      </div>

      {chat.contact_id && (
        <>
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400"><Target size={12} />Lead</h4>
            {openLeads.length === 0 && <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">Tidak ada lead aktif.</div>}
            {openLeads.map((l) => (
              <Link key={l.id} to="/leads" className="mb-2 block rounded-xl border border-slate-100 p-3 hover:border-brand/40">
                <div className="flex items-center justify-between gap-2">
                  <Badge cls={leadStageCls(l.stage)}>{stageLabel(l.stage)}</Badge>
                  {l.estimated_value ? <span className="text-xs font-semibold">{rupiah(l.estimated_value)}</span> : null}
                </div>
                {l.product_interest && <div className="mt-1.5 truncate text-xs">{l.product_interest}</div>}
                <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-slate-500">
                  {l.next_follow_up && <span className="flex items-center gap-1"><CalendarClock size={11} />Follow-up {tanggal(l.next_follow_up)}</span>}
                  {l.event_date && <span>Acara {tanggal(l.event_date)}</span>}
                </div>
              </Link>
            ))}
          </section>

          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400"><FileText size={12} />Kirim dokumen</h4>
            {sos.length === 0 && <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">Belum ada Sales Order.</div>}
            {sos.map((s) => (
              <div key={s.id} className="mb-2 rounded-xl border border-slate-100 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/sales-order/${s.id}`} className="text-xs font-semibold hover:text-brand">{s.so_number}</Link>
                  <span className="text-xs">{rupiah(s.total)}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <DocBtn to={`/sales-order/${s.id}?wa=so`} icon={<FileText size={12} />}>SO</DocBtn>
                  {invs.filter((i) => i.sales_order_id === s.id).map((i) => (
                    <DocBtn key={i.id} to={`/invoice/${i.id}?wa=1`} icon={<Receipt size={12} />}
                      hint={`${INVOICE_STATUS[i.status]?.label ?? i.status}${Number(i.amount) > Number(i.amount_paid) ? ` · sisa ${rupiah(Number(i.amount) - Number(i.amount_paid))}` : ''}`}>
                      Invoice {i.invoice_type === 'dp' ? 'DP' : 'Pelunasan'}
                    </DocBtn>
                  ))}
                  {s.production_ready && <DocBtn to={`/sales-order/${s.id}?wa=sj`} icon={<Truck size={12} />}>Surat Jalan</DocBtn>}
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      <Modal title="Simpan sebagai kontak" open={saving} onClose={() => setSaving(false)}>
        <ContactForm initial={{ name: chat.name ?? '', phone: chat.phone ? '+' + chat.phone : '' }}
          onCancel={() => setSaving(false)} onSaved={() => { setSaving(false); onChanged() }} />
      </Modal>
    </div>
  )
}

function DocBtn({ to, icon, hint, children }: { to: string; icon: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <Link to={to} title={hint ? `Kirim · ${hint}` : 'Kirim lewat WhatsApp'}
      className="flex items-center gap-1 rounded-full bg-brand-20 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand hover:text-white">
      {icon}{children}<Send size={10} className="opacity-60" />
    </Link>
  )
}
