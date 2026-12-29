import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { Pick } from '../components/filters'
import { downloadExcel } from '../lib/excel'
import { errMsg, rupiah, tanggal } from '../lib/format'
import { CUSTOMER_TYPE, useInfinite, useMasters, useUsers, type Account } from '../lib/crm'
import { createDraftOrder } from '../components/CreateOrder'
import { AccountDetail } from '../components/AccountDetail'
import { ContactPersons } from '../components/ContactPersons'
import SearchSelect from '../components/SearchSelect'
import { ContactForm } from './Contacts'
import type { Contact } from '../lib/types'

type So = { contact_id: string; total: number; confirmed_at: string | null; created_at: string }

function CustomerDetail({ c, accounts, onChanged }: { c: Contact; accounts: Account[]; onChanged: () => void }) {
  const { user } = useAuth()
  const canEdit = can(user, 'kontak', 2)
  const nav = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [account, setAccount] = useState(c.account_id ?? '')
  const fail = (e: unknown) => setError(errMsg(e))
  const moveAccount = async (id: string) => {
    setAccount(id)
    const { error } = await supabase.from('contacts').update({ account_id: id || null }).eq('id', c.id)
    if (error) fail(error); else onChanged()
  }
  const opportunity = async () => {
    const { data, error } = await supabase.from('leads').insert({ contact_id: c.id, stage: 'follow_up' }).select('id').single()
    if (error) return fail(error)
    nav(`/leads?id=${data.id}`)
  }
  const order = async () => {
    try { nav(`/sales-order/${await createDraftOrder(c.id)}`) } catch (e) { fail(e) }
  }
  return (
    <div>
      <ErrorBox error={error} />
      <div className="mb-4 flex flex-wrap gap-2">
        {can(user, 'leads', 2) && <button className="btn btn-lime" onClick={opportunity}>+ Opportunity</button>}
        {can(user, 'sales-order', 2) && <button className="btn btn-ghost" onClick={order}>+ Buat Order</button>}
      </div>
      <Field label="Account (wajib untuk Customer)">
        <SearchSelect value={account} onChange={moveAccount} disabled={!canEdit} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
      </Field>
      <h3 className="mb-1 mt-5 text-xs font-semibold uppercase text-slate-500">Kontak</h3>
      <ContactPersons contactId={c.id} editable={canEdit} />
      {canEdit && <>
        <h3 className="mb-2 mt-5 text-xs font-semibold uppercase text-slate-500">Identitas Customer</h3>
        <ContactForm initial={c} onCancel={onChanged} onSaved={onChanged} />
      </>}
    </div>
  )
}

export default function Customers() {
  const { user } = useAuth()
  const canEdit = can(user, 'kontak', 2)
  const masters = useMasters()
  const { name: userName } = useUsers()
  const [params, setParams] = useSearchParams()
  const tab = params.get('account') || params.get('tab') === 'accounts' ? 'accounts' : 'customers'
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [sos, setSos] = useState<So[]>([])
  const [q, setQ] = useState('')
  const [fs, setFs] = useState({ paid: 'yes', segment: '', type: '', sales: '' })
  const [openContact, setOpenContact] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const openAccount = params.get('account')

  const load = useCallback(async () => {
    const [c, a, s] = await Promise.all([
      supabase.from('contacts').select('*').in('type', ['customer', 'both']).order('organization_name'),
      supabase.from('crm_accounts').select('*').order('name'),
      supabase.from('sales_orders').select('contact_id, total, confirmed_at, created_at').eq('status', 'confirmed'),
    ])
    setContacts((c.data as Contact[]) ?? [])
    setAccounts((a.data as Account[]) ?? [])
    setSos((s.data as So[]) ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  const accOf = (id: string | null | undefined) => accounts.find((a) => a.id === id)
  const stats = new Map<string, { n: number; total: number; last: string }>()
  for (const s of sos) {
    const e = stats.get(s.contact_id) ?? { n: 0, total: 0, last: '' }
    const d = s.confirmed_at ?? s.created_at
    stats.set(s.contact_id, { n: e.n + 1, total: e.total + Number(s.total), last: d > e.last ? d : e.last })
  }
  const all = contacts ?? []
  const customers = all.filter((c) => {
    const a = accOf(c.account_id)
    return (fs.paid === 'yes' ? !!c.customer_since : fs.paid === 'no' ? !c.customer_since : true)
      && (!fs.segment || a?.segment_id === fs.segment) && (!fs.type || a?.customer_type === fs.type) && (!fs.sales || a?.sales_id === fs.sales)
      && matches(q, c.name, c.organization_name, c.phone, c.email, a?.name, userName(a?.sales_id))
  })
  const accRows = accounts.map((a) => {
    const own = all.filter((c) => c.account_id === a.id)
    const t = own.reduce((x, c) => { const s = stats.get(c.id); return { total: x.total + (s?.total ?? 0), last: s && s.last > x.last ? s.last : x.last } }, { total: 0, last: '' })
    return { ...a, customers: own.filter((c) => c.customer_since).length, ...t }
  }).filter((a) => (!fs.segment || a.segment_id === fs.segment) && (!fs.type || a.customer_type === fs.type) && (!fs.sales || a.sales_id === fs.sales)
    && matches(q, a.name, userName(a.sales_id), masters.name(a.segment_id)))
  const cList = useInfinite(customers)
  const aList = useInfinite(accRows)
  const salesIds = [...new Set(accounts.map((a) => a.sales_id).filter(Boolean))] as string[]
  const current = all.find((c) => c.id === openContact)
  const account = accounts.find((a) => a.id === openAccount)

  const addAccount = async () => {
    setError(null)
    const { data, error } = await supabase.from('crm_accounts').insert({ name: newName.trim(), sales_id: user?.id }).select('id').single()
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'Account dengan nama ini sudah ada.' : errMsg(error))
    setAdding(false); setNewName('')
    await load()
    setParams({ tab: 'accounts', account: data.id })
  }

  return (
    <div>
      <PageHeader title="Customers" subtitle="Customer terbentuk otomatis setelah pembayaran pertama diverifikasi. Account menyatukan riwayat lintas periode."
        actions={canEdit && tab === 'accounts' && <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Account</button>} />
      <div className="mb-4 flex gap-2">
        {(['customers', 'accounts'] as const).map((t) => (
          <button key={t} onClick={() => setParams({ tab: t })} className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === t ? 'bg-night text-white' : 'bg-white text-slate-600'}`}>
            {t === 'customers' ? 'Customers' : 'Accounts'}
          </button>
        ))}
      </div>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari nama, Account, nomor, Sales PIC…"
        shown={tab === 'customers' ? customers.length : accRows.length} total={tab === 'customers' ? all.length : accounts.length}
        onExport={() => tab === 'customers'
          ? downloadExcel('customers', 'Customers', [
            { header: 'Customer', value: (c) => c.organization_name || c.name, width: 32 },
            { header: 'Kontak', value: (c) => c.name },
            { header: 'Telepon', value: (c) => c.phone, width: 16 },
            { header: 'Account', value: (c) => accOf(c.account_id)?.name, width: 32 },
            { header: 'Sales PIC', value: (c) => userName(accOf(c.account_id)?.sales_id) },
            { header: 'Customer sejak', value: (c) => c.customer_since, type: 'date' },
            { header: 'Total pembelian', value: (c) => stats.get(c.id)?.total ?? 0, type: 'money' },
          ], customers, 'Daftar Customers')
          : downloadExcel('accounts', 'Accounts', [
            { header: 'Account', value: (a) => a.name, width: 32 },
            { header: 'Customer Type', value: (a) => (a.customer_type ? CUSTOMER_TYPE[a.customer_type] : '') },
            { header: 'Segment', value: (a) => masters.name(a.segment_id) },
            { header: 'Sales PIC', value: (a) => userName(a.sales_id) },
            { header: 'Jumlah Customer', value: (a) => a.customers, type: 'number' },
            { header: 'Lifetime Revenue', value: (a) => a.total, type: 'money' },
            { header: 'Pembelian terakhir', value: (a) => a.last, type: 'date' },
          ], accRows, 'Daftar Accounts')}>
        {tab === 'customers' && <Pick label="Status" all="Customer & calon" value={fs.paid} onChange={(v) => setFs({ ...fs, paid: v })} options={[['yes', 'Customer'], ['no', 'Calon (belum bayar)']]} />}
        <Pick label="Customer Type" all="Semua type" value={fs.type} onChange={(v) => setFs({ ...fs, type: v })} options={Object.entries(CUSTOMER_TYPE)} />
        <Pick label="Segment" all="Semua segment" value={fs.segment} onChange={(v) => setFs({ ...fs, segment: v })} options={masters.rows.filter((m) => m.kind === 'segment').map((m) => [m.id, m.name] as const)} />
        <Pick label="Sales PIC" all="Semua Sales PIC" value={fs.sales} onChange={(v) => setFs({ ...fs, sales: v })} options={salesIds.map((id) => [id, userName(id)] as const)} />
      </ListToolbar>

      <div className="card overflow-hidden">
        {tab === 'customers' ? (
          <table className="w-full">
            <thead className="bg-slate-50"><tr>
              <th className="th">Customer</th><th className="th">Account</th><th className="th">Kontak</th><th className="th">Sales PIC</th><th className="th text-right">Order</th><th className="th">Terakhir beli</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {cList.visible.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenContact(c.id)}>
                  <td className="td font-medium">{c.organization_name || c.name}{!c.customer_since && <> <Badge cls="bg-slate-100 text-slate-500">Calon</Badge></>}</td>
                  <td className="td">{accOf(c.account_id)?.name ?? (c.planned_account ? `${c.planned_account} (rencana)` : '-')}</td>
                  <td className="td text-slate-500">{[c.name, c.phone].filter(Boolean).join(' · ')}</td>
                  <td className="td">{userName(accOf(c.account_id)?.sales_id)}</td>
                  <td className="td text-right">{stats.get(c.id)?.n ?? 0}</td>
                  <td className="td text-slate-500">{stats.get(c.id)?.last ? tanggal(stats.get(c.id)!.last) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full">
            <thead className="bg-slate-50"><tr>
              <th className="th">Account</th><th className="th">Type</th><th className="th">Segment</th><th className="th">Sales PIC</th><th className="th text-right">Customer</th>
              <th className="th text-right">Lifetime Revenue</th><th className="th">Terakhir beli</th><th className="th">Retention</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {aList.visible.map((a) => (
                <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setParams({ tab: 'accounts', account: a.id })}>
                  <td className="td font-medium">{a.name}</td>
                  <td className="td">{a.customer_type ? CUSTOMER_TYPE[a.customer_type] : '-'}</td>
                  <td className="td">{masters.name(a.segment_id)}</td>
                  <td className="td">{userName(a.sales_id)}</td>
                  <td className="td text-right">{a.customers}</td>
                  <td className="td text-right">{rupiah(a.total)}</td>
                  <td className="td text-slate-500">{a.last ? tanggal(a.last) : '-'}</td>
                  <td className="td">{a.retention_enabled ? <Badge cls="bg-lime text-ink">Aktif</Badge> : a.retention_decided_at ? 'Tidak' : a.last ? <Badge cls="bg-brand text-white">Belum ditentukan</Badge> : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'customers' ? cList.more : aList.more}
        {(tab === 'customers' ? customers : accRows).length === 0 && <Empty>{contacts ? 'Belum ada data.' : 'Memuat…'}</Empty>}
      </div>

      <Modal title={current ? current.organization_name || current.name : ''} open={!!current} onClose={() => setOpenContact(null)} wide>
        {current && <CustomerDetail key={current.id} c={current} accounts={accounts} onChanged={load} />}
      </Modal>
      <Modal title={account?.name ?? ''} open={!!account} onClose={() => setParams({ tab: 'accounts' })} full>
        {account && <AccountDetail key={account.id} account={account} onChanged={load} />}
      </Modal>
      <Modal title="Account baru" open={adding} onClose={() => setAdding(false)}>
        <ErrorBox error={error} />
        <Field label="Nama Account *"><input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="mis. FISIPHORIA" /></Field>
        <div className="mt-4 flex justify-end"><button className="btn btn-primary" disabled={!newName.trim()} onClick={addAccount}>Simpan</button></div>
      </Modal>
    </div>
  )
}
