import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, can, isOwner } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader, Stat } from '../components/ui'
import { Pick } from '../components/filters'
import { downloadExcel } from '../lib/excel'
import { errMsg, stageLabel, tanggal } from '../lib/format'
import { isOpenOutbound, OUTBOUND_STATES, outboundState, todayISO, useInfinite, useMasters, useUsers, type Account, type Outbound } from '../lib/crm'
import { ContactForm } from './Contacts'
import { OutboundTimeline } from '../components/OutboundTimeline'
import { RetentionSettings } from '../components/RetentionSettings'
import SearchSelect from '../components/SearchSelect'
import type { Contact } from '../lib/types'

const SELECT = '*, contacts(name, organization_name, phone), crm_accounts(name)'
type Tab = 'acquisition' | 'retention'
const target = (o: Outbound) => (o.type === 'retention' ? o.crm_accounts?.name : o.contacts?.organization_name || o.contacts?.name) ?? '-'
interface OpenOpp { id: string; contact_id: string | null; account_id: string | null; stage: string }

/** Choose whom to approach: an existing record, or a new target typed once. */
function NewApproach({ type, contacts, accounts, onDone, reloadContacts }: {
  type: Tab; contacts: Contact[]; accounts: Account[]; onDone: () => void; reloadContacts: () => Promise<void>
}) {
  const [id, setId] = useState('')
  const [date, setDate] = useState(todayISO())
  const [fresh, setFresh] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    const { error } = await supabase.from('crm_outbound').insert({ type, scheduled_date: date, [type === 'retention' ? 'account_id' : 'contact_id']: id })
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'Target ini masih punya siklus pendekatan yang belum selesai.' : errMsg(error))
    onDone()
  }
  if (fresh)
    return <ContactForm onCancel={() => setFresh(false)} onSaved={async (c) => { await reloadContacts(); setId(c.id); setFresh(false) }} />
  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      <Field label={type === 'retention' ? 'Account yang pernah membeli *' : 'Calon pelanggan (belum pernah membeli) *'}>
        <div className="flex gap-2">
          <SearchSelect className="flex-1" value={id} onChange={setId}
            options={type === 'retention' ? accounts.map((a) => ({ value: a.id, label: a.name }))
              : contacts.filter((c) => !c.customer_since).map((c) => ({ value: c.id, label: c.organization_name ? `${c.organization_name} (${c.name})` : c.name, hint: c.phone ?? undefined }))} />
          {type === 'acquisition' && <button type="button" className="btn btn-ghost whitespace-nowrap" onClick={() => setFresh(true)}>+ Baru</button>}
        </div>
      </Field>
      <Field label="Jadwal"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <div className="flex justify-end"><button className="btn btn-primary" disabled={!id || !date} onClick={create}>Simpan</button></div>
    </div>
  )
}

function Detail({ o, account, opps, onChanged }: { o: Outbound; account?: Account; opps: OpenOpp[]; onChanged: () => void }) {
  const { user } = useAuth()
  const owner = isOwner(user)
  const canEdit = can(user, 'leads', 2)
  const masters = useMasters()
  const { sales, name: userName } = useUsers()
  const [f, setF] = useState({ date: '', note: '', method: o.method_id ?? '' })
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const act = async (action: string) => {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('crm_outbound_action', { p_id: o.id, p_action: action, p_date: f.date || null, p_note: f.note || null, p_method: f.method || null })
    setBusy(false)
    if (error) return setError(errMsg(error))
    setF({ ...f, date: '', note: '' })
    onChanged()
  }
  const reassign = async (to: string) => {
    const { error } = await supabase.rpc('crm_reassign', { p_to: to, p_outbound: o.id })
    if (error) setError(errMsg(error)); else onChanged()
  }
  const state = outboundState(o)
  const open = isOpenOutbound(o)
  const sent = !!o.contacted_at

  return (
    <div>
      <ErrorBox error={error} />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Badge cls={state.cls}>{state.label}</Badge>
        <span>Jadwal {tanggal(o.scheduled_date)}</span>
        {o.next_follow_up && <span>· Follow-up {tanggal(o.next_follow_up)} ({o.follow_count}×)</span>}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-500">Sales PIC:</span>
        {owner && open ? (
          <select className="input w-auto" aria-label="Sales PIC" value={o.sales_id ?? ''} onChange={(e) => reassign(e.target.value)}>
            {!o.sales_id && <option value="">-</option>}
            {sales.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        ) : <b>{userName(o.sales_id)}</b>}
        {o.contacts?.phone && <span className="text-slate-500">· {o.contacts.name} {o.contacts.phone}</span>}
      </div>
      {opps.length > 0 && (
        <div className="mb-3 rounded-lg border-l-4 border-brand bg-brand-20 px-3 py-2 text-sm">
          Ada Opportunity aktif: {opps.map((l) => <Link key={l.id} className="mr-2 font-semibold underline" to={`/leads?id=${l.id}`}>{stageLabel(l.stage)}</Link>)}
          {o.status === 'scheduled' && o.type === 'retention' && ' Skip bila reminder ini tidak perlu.'}
        </div>
      )}
      {canEdit && open && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Contact Method">
              <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                <option value="">-</option>
                {masters.options('method', o.method_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <Field label={o.status === 'scheduled' ? 'Tanggal (follow-up / jadwal baru)' : 'Follow-up berikutnya'}><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Catatan / kebutuhan"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {!sent && <button className="btn btn-primary" disabled={busy} onClick={() => act('contact')}>Catat pendekatan pertama</button>}
            {sent && <button className="btn btn-primary" disabled={busy} onClick={() => act('followup')}>Catat Follow-up</button>}
            {o.status === 'contacted' && <button className="btn btn-ghost" disabled={busy} onClick={() => act('respond')}>Direspons</button>}
            <button className="btn btn-lime" disabled={busy} onClick={() => act('convert')}>Jadi Opportunity</button>
            {o.status === 'scheduled' && <button className="btn btn-ghost" disabled={busy || !f.date} onClick={() => act('reschedule')}>Reschedule</button>}
            {o.status === 'scheduled' && o.type === 'retention' && <button className="btn btn-ghost" disabled={busy} onClick={() => act('skip')}>Skip Reminder</button>}
            <button className="btn btn-ghost" disabled={busy} onClick={() => act('close')}>Tutup</button>
          </div>
        </div>
      )}
      {o.lead_id && <Link className="mb-3 block text-sm font-semibold text-brand" to={`/leads?id=${o.lead_id}`}>Buka Opportunity hasil pendekatan ini</Link>}
      {account && (
        <div className="mb-4">
          <button type="button" className="text-sm font-semibold text-brand" onClick={() => setSettings(!settings)}>{settings ? 'Tutup' : 'Edit Settings'} Retention</button>
          {settings && <div className="mt-2 rounded-xl border border-slate-200 p-3"><RetentionSettings key={String(account.retention_enabled)} account={account} editable={canEdit} onSaved={onChanged} /></div>}
        </div>
      )}
      <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Riwayat</div>
      <OutboundTimeline o={o} />
    </div>
  )
}

export default function OutboundPage() {
  const { user } = useAuth()
  const masters = useMasters()
  const { name: userName } = useUsers()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'retention' ? 'retention' : 'acquisition'
  const [rows, setRows] = useState<Outbound[] | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [opps, setOpps] = useState<OpenOpp[]>([])
  const [target_, setTarget] = useState(0)
  const [q, setQ] = useState('')
  const [fs, setFs] = useState({ state: 'open', sales: '' })
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const [o, a, l] = await Promise.all([
      supabase.from('crm_outbound').select(SELECT).order('scheduled_date'),
      supabase.from('crm_accounts').select('*').order('name'),
      supabase.from('leads').select('id, contact_id, account_id, stage').in('stage', ['follow_up', 'negotiation', 'order_confirmation']),
    ])
    setRows((o.data as Outbound[]) ?? [])
    setAccounts((a.data as Account[]) ?? [])
    setOpps((l.data as OpenOpp[]) ?? [])
  }, [])
  const loadContacts = useCallback(async () => {
    const { data } = await supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('organization_name')
    setContacts((data as Contact[]) ?? [])
  }, [])
  useEffect(() => {
    load(); loadContacts()
    supabase.from('app_settings').select('value').eq('key', 'crm_outbound_daily_target').maybeSingle().then(({ data }) => setTarget(Number(data?.value ?? 0)))
  }, [load, loadContacts])

  // links from My Tasks: /outbound?id=…
  const linked = params.get('id')
  useEffect(() => {
    const o = linked && rows?.find((x) => x.id === linked)
    if (o) { setOpenId(o.id); setParams({ tab: o.type }, { replace: true }) }
  }, [linked, rows, setParams])

  const all = rows ?? []
  const today = todayISO()
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(iso)) : '')
  // KPI: one per approach cycle, on the day the first approach was made
  const mine = all.filter((o) => isOwner(user) || o.sales_id === user?.id)
  const todayA = mine.filter((o) => o.type === 'acquisition' && day(o.contacted_at) === today).length
  const todayR = mine.filter((o) => o.type === 'retention' && day(o.contacted_at) === today).length
  const oppsOf = (o: Outbound) => opps.filter((l) => (o.account_id && l.account_id === o.account_id) || (o.contact_id && l.contact_id === o.contact_id))
  const inTab = all.filter((o) => o.type === tab)
  const filtered = inTab.filter((o) => {
    const k = outboundState(o).key
    return (!fs.state || (fs.state === 'open' ? isOpenOutbound(o) : k === fs.state)) && (!fs.sales || o.sales_id === fs.sales)
      && matches(q, target(o), o.contacts?.name, o.contacts?.phone, userName(o.sales_id), o.notes)
  })
  const list = useInfinite(filtered)
  const current = all.find((o) => o.id === openId)
  const canEdit = can(user, 'leads', 2)
  const salesIds = [...new Set(all.map((o) => o.sales_id).filter(Boolean))] as string[]

  return (
    <div>
      <PageHeader title="Outbound" subtitle="Pendekatan proaktif. Target tanpa kebutuhan tidak masuk Opportunities."
        actions={canEdit && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ {tab === 'retention' ? 'Pendekatan Retention' : 'Target Acquisition'}</button>} />
      <div className="mb-4 flex gap-2">
        {(['acquisition', 'retention'] as const).map((t) => (
          <button key={t} onClick={() => setParams({ tab: t })} className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === t ? 'bg-night text-white' : 'bg-white text-slate-600'}`}>
            {t === 'acquisition' ? 'Acquisition' : 'Retention'}
          </button>
        ))}
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Outbound hari ini" value={target_ ? `${todayA + todayR} / ${target_}` : todayA + todayR} />
        <Stat label="Acquisition hari ini" value={todayA} />
        <Stat label="Retention hari ini" value={todayR} />
        <Stat label={tab === 'retention' ? 'Reminder Due / Overdue' : 'Belum didekati'} value={inTab.filter((o) => o.status === 'scheduled' && o.scheduled_date <= today).length} />
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari target, kontak, Sales PIC…" shown={filtered.length} total={inTab.length}
        onExport={() => downloadExcel(`outbound-${tab}`, 'Outbound', [
          { header: 'Target', value: (o) => target(o), width: 32 },
          { header: 'Status', value: (o) => outboundState(o).label },
          { header: 'Sales PIC', value: (o) => userName(o.sales_id) },
          { header: 'Contact Method', value: (o) => masters.name(o.method_id) },
          { header: 'Jadwal', value: (o) => o.scheduled_date, type: 'date' },
          { header: 'Pendekatan pertama', value: (o) => o.contacted_at, type: 'date' },
          { header: 'Jumlah follow-up', value: (o) => o.follow_count, type: 'number' },
          { header: 'Follow-up berikutnya', value: (o) => o.next_follow_up, type: 'date' },
        ], filtered, 'Outbound')}
        onReset={fs.sales || fs.state !== 'open' ? () => setFs({ state: 'open', sales: '' }) : undefined}>
        <Pick label="Status" all="Semua status" value={fs.state} onChange={(v) => setFs({ ...fs, state: v })} options={[['open', 'Masih berjalan'], ...OUTBOUND_STATES]} />
        <Pick label="Sales PIC" all="Semua Sales PIC" value={fs.sales} onChange={(v) => setFs({ ...fs, sales: v })} options={salesIds.map((id) => [id, userName(id)] as const)} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">{tab === 'retention' ? 'Account' : 'Target'}</th><th className="th">Status</th><th className="th">Sales PIC</th><th className="th">Jadwal</th>
            <th className="th">Follow-up</th><th className="th">Contact Method</th><th className="th">Opportunity aktif</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {list.visible.map((o) => {
              const s = outboundState(o)
              return (
                <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(o.id)}>
                  <td className="td font-medium">{target(o)}</td>
                  <td className="td"><Badge cls={s.cls}>{s.label}</Badge></td>
                  <td className="td">{userName(o.sales_id)}</td>
                  <td className="td whitespace-nowrap">{tanggal(o.scheduled_date)}</td>
                  <td className="td whitespace-nowrap">{o.next_follow_up ? tanggal(o.next_follow_up) : '-'}</td>
                  <td className="td">{masters.name(o.method_id)}</td>
                  <td className="td">{oppsOf(o).map((l) => stageLabel(l.stage)).join(', ') || '-'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {list.more}
        {filtered.length === 0 && <Empty>{rows ? 'Belum ada data.' : 'Memuat…'}</Empty>}
      </div>
      <Modal title={current ? target(current) : ''} open={!!current} onClose={() => setOpenId(null)} wide>
        {current && <Detail key={current.id} o={current} account={current.type === 'retention' ? accounts.find((a) => a.id === current.account_id) : undefined} opps={oppsOf(current)} onChanged={load} />}
      </Modal>
      <Modal title={tab === 'retention' ? 'Pendekatan Retention' : 'Target Acquisition'} open={adding} onClose={() => setAdding(false)} wide>
        {adding && <NewApproach type={tab} contacts={contacts} accounts={accounts.filter((a) => contacts.some((c) => c.account_id === a.id && c.customer_since))}
          reloadContacts={loadContacts} onDone={() => { setAdding(false); load() }} />}
      </Modal>
    </div>
  )
}
