import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, LogIn, LogOut, PencilLine, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth, can } from '../../lib/auth'
import { Badge, Empty, ErrorBox, ListToolbar, matches } from '../../components/ui'
import { PeriodFilter, Pick } from '../../components/filters'
import { ALL_TIME, periodRange, type Period } from '../../lib/period'
import { downloadExcel } from '../../lib/excel'
import { errMsg, STAGES, WO_STAGES } from '../../lib/format'

interface Entry {
  id: number; at: string; user_id: string | null; user_name: string | null; action: string
  table_name: string | null; record_id: string | null; label: string | null; changes: Record<string, unknown> | null
}
const MODULES: Record<string, { label: string; link?: (id: string) => string }> = {
  leads: { label: 'Opportunity', link: () => '/leads' },
  crm_accounts: { label: 'Account', link: () => '/kontak?tab=accounts' },
  contact_persons: { label: 'Kontak', link: () => '/kontak' },
  crm_outbound: { label: 'Outbound', link: () => '/outbound' },
  crm_master: { label: 'Master CRM', link: () => '/pengaturan/crm' },
  tasks: { label: 'Tugas', link: () => '/tasks' },
  contacts: { label: 'Kontak', link: () => '/kontak' },
  quotations: { label: 'Quotation', link: (id) => `/quotation/${id}` },
  sales_orders: { label: 'Sales Order', link: (id) => `/sales-order/${id}` },
  invoices: { label: 'Invoice', link: (id) => `/invoice/${id}` },
  payments: { label: 'Pembayaran' },
  work_orders: { label: 'Work Order', link: (id) => `/work-order/${id}` },
  purchase_orders: { label: 'Purchase Order', link: (id) => `/purchase-order/${id}` },
  products: { label: 'Produk', link: () => '/produk' },
  expenses: { label: 'Biaya', link: () => '/keuangan/kas' },
  stock_adjustments: { label: 'Penyesuaian stok' },
  production_staff: { label: 'Tim produksi', link: () => '/kapasitas' },
  app_users: { label: 'Pengguna' },
  company_profile: { label: 'Profil perusahaan' },
  app_settings: { label: 'Pengaturan' },
  bank_accounts: { label: 'Rekening' },
  chart_of_accounts: { label: 'Akun (COA)' },
  journal_entries: { label: 'Jurnal manual' },
  workflow_stages: { label: 'Tahapan' },
  mcp: { label: 'Akses AI (lihat saja)' },
}
const ACTION: Record<string, { label: string; cls: string; icon: typeof Plus }> = {
  insert: { label: 'Tambah', cls: 'bg-lime text-ink', icon: Plus },
  update: { label: 'Ubah', cls: 'bg-brand-20 text-brand', icon: PencilLine },
  delete: { label: 'Hapus', cls: 'bg-night text-lime', icon: Trash2 },
  login: { label: 'Masuk', cls: 'bg-slate-100 text-ink', icon: LogIn },
  logout: { label: 'Keluar', cls: 'bg-slate-100 text-ink', icon: LogOut },
  mcp: { label: 'Dibaca AI', cls: 'bg-slate-100 text-ink', icon: Bot },
}
const FIELD: Record<string, string> = {
  stage: 'tahap', status: 'status', full_name: 'nama', role: 'peran', is_active: 'aktif', target_date: 'target', notes: 'catatan',
  event_date: 'tgl event', estimated_value: 'estimasi nilai', sales_id: 'sales', next_follow_up: 'tindak lanjut', lost_reason: 'alasan lost',
  dp_reconciled: 'DP direkonsiliasi', production_ready: 'siap produksi', start_rule: 'syarat mulai produksi', dp_type: 'jenis DP', dp_value: 'nilai DP', release_note: 'alasan izin produksi', release_status: 'izin produksi', release_decision_note: 'catatan keputusan Owner', release_commit_date: 'tgl komitmen bayar', approved_at: 'disetujui pelanggan', approval_proof: 'bukti persetujuan', design_version: 'versi desain', confirmed_at: 'dikonfirmasi', handover_method: 'metode penyerahan', tracking_no: 'no. resi', courier: 'kurir', receiver_name: 'penerima', is_partnership: 'partnership', follow_verified_at: 'follow dicek', content_done_at: 'konten tayang', qc_passed_at: 'lolos QC', qc_note: 'catatan QC', income_account_id: 'akun pendapatan', cogs_account_id: 'akun HPP', valuation_account_id: 'akun persediaan', adjustment_account_id: 'akun selisih stok', delivered_at: 'dikirim', paid_at: 'dibayar', received_at: 'diterima', value: 'nilai', label: 'nama',
  discount: 'diskon', valid_until: 'berlaku s/d', drive_link: 'link desain', reorder_point: 'titik reorder', daily_capacity: 'kapasitas/hari',
  started_at: 'mulai', finished_at: 'selesai', amount: 'jumlah', name: 'nama', phone: 'telepon', email: 'email', address: 'alamat',
}
const fmt = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '–'
  if (typeof v === 'boolean') return v ? 'ya' : 'tidak'
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(s)) return new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleString('id-ID', s.length === 10 ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' })
  return s.length > 60 ? `${s.slice(0, 57)}…` : s
}
const isUuid = (s: string) => /^[0-9a-f-]{36}$/.test(s)
const describe = (e: Entry) => {
  if (e.action === 'mcp') {
    const c = (e.changes ?? {}) as Record<string, unknown>
    if (c.sql) return `Query: ${c.sql}`
    if (c.report) return `Laporan ${c.report}${c.from || c.to ? ` (${c.from ?? '…'} s/d ${c.to ?? '…'})` : ''}`
    return 'Melihat daftar tabel'
  }
  if (e.action !== 'update' || !e.changes) return ''
  return Object.entries(e.changes)
    .filter(([k]) => !k.endsWith('_id') || k === 'sales_id')
    .map(([k, v]) => {
      let [a, b] = v as [unknown, unknown]
      if (k === 'stage') { const list = e.table_name === 'work_orders' ? WO_STAGES : STAGES; const lb = (x: unknown) => list.find((s) => s.key === x)?.label ?? x; a = lb(a); b = lb(b) }
      return `${FIELD[k] ?? k.replace(/_/g, ' ')}: ${typeof a === 'string' && isUuid(a) ? '…' : fmt(a)} → ${typeof b === 'string' && isUuid(b) ? '…' : fmt(b)}` })
    .join('; ')
}

export default function AuditTab() {
  const { user } = useAuth()
  const owner = can(user, 'riwayat')
  const [rows, setRows] = useState<Entry[]>([])
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState<Period>({ ...ALL_TIME, preset: '7hari' })
  const [who, setWho] = useState('')
  const [mod, setMod] = useState('')
  const [act, setAct] = useState('')

  useEffect(() => {
    if (owner) supabase.from('app_users').select('id, full_name').order('full_name').then(({ data }) => setUsers(data ?? []))
  }, [owner])
  useEffect(() => {
    let qy = supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(2000)
    const r = periodRange(period)
    if (r) qy = qy.gte('at', `${r[0]}T00:00:00+07:00`).lte('at', `${r[1]}T23:59:59+07:00`)
    if (who) qy = qy.eq('user_id', who)
    if (mod) qy = qy.eq('table_name', mod)
    if (act) qy = qy.eq('action', act)
    qy.then(({ data, error }) => { if (error) setError(errMsg(error)); setRows((data as Entry[]) ?? []) })
  }, [period, who, mod, act])

  const shown = useMemo(() => rows.filter((e) => matches(q, e.user_name, e.label, MODULES[e.table_name ?? '']?.label, describe(e))), [rows, q])

  return (
    <div>
      <ErrorBox error={error} />
      <p className="mb-4 text-sm text-slate-500">{owner ? 'Semua perubahan data dan login oleh seluruh pengguna.' : 'Perubahan data dan login yang Anda lakukan.'} Jurnal otomatis tidak dicatat di sini; lihat dokumen sumbernya.</p>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari nama dokumen, pengguna, isi perubahan…" shown={shown.length} total={rows.length}
        onReset={who || mod || act || period.preset !== '7hari' ? () => { setWho(''); setMod(''); setAct(''); setPeriod({ ...ALL_TIME, preset: '7hari' }) } : undefined}
        onExport={() => downloadExcel('riwayat-aktivitas', 'Riwayat Aktivitas', [
          { header: 'Waktu', value: (e) => new Date(e.at).toLocaleString('id-ID'), width: 20 },
          { header: 'Pengguna', value: (e) => e.user_name, width: 20 },
          { header: 'Aksi', value: (e) => ACTION[e.action]?.label ?? e.action, width: 10 },
          { header: 'Modul', value: (e) => MODULES[e.table_name ?? '']?.label ?? e.table_name, width: 16 },
          { header: 'Data', value: (e) => e.label, width: 30 },
          { header: 'Perubahan', value: (e) => describe(e), width: 70 },
        ], shown, 'Riwayat Aktivitas')}>
        <PeriodFilter value={period} onChange={setPeriod} label="Waktu" />
        {owner && <Pick label="Pengguna" all="Semua pengguna" value={who} onChange={setWho} options={users.map((u) => [u.id, u.full_name] as const)} />}
        <Pick label="Modul" all="Semua modul" value={mod} onChange={setMod} options={Object.entries(MODULES).map(([k, m]) => [k, m.label] as const)} />
        <Pick label="Aksi" all="Semua aksi" value={act} onChange={setAct} options={Object.entries(ACTION).map(([k, a]) => [k, a.label] as const)} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th w-44">Waktu</th><th className="th w-40">Pengguna</th><th className="th w-28">Aksi</th><th className="th w-36">Modul</th><th className="th">Data & perubahan</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.slice(0, 500).map((e) => {
              const a = ACTION[e.action] ?? ACTION.update
              const m = MODULES[e.table_name ?? '']
              const link = e.action !== 'delete' && e.record_id && m?.link ? m.link(e.record_id) : null
              return (
                <tr key={e.id} className="align-top">
                  <td className="td whitespace-nowrap text-xs text-slate-500">{new Date(e.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td className="td text-sm font-semibold">{e.user_name ?? '-'}</td>
                  <td className="td"><Badge cls={a.cls}><a.icon size={11} className="mr-1 inline" />{a.label}</Badge></td>
                  <td className="td text-sm">{m?.label ?? e.table_name}</td>
                  <td className="td text-sm">
                    {link ? <Link className="font-semibold text-brand" to={link}>{e.label ?? '(tanpa nama)'}</Link> : <span className="font-semibold">{e.label ?? ''}</span>}
                    {(e.action === 'update' || e.action === 'mcp') && <div className={`mt-0.5 text-xs text-slate-500 ${e.action === 'mcp' ? 'break-all font-mono' : ''}`}>{describe(e)}</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {shown.length === 0 && <Empty>Belum ada aktivitas pada filter ini.</Empty>}
        {shown.length > 500 && <p className="p-4 text-xs text-slate-500">Menampilkan 500 dari {shown.length}. Persempit filter atau download Excel untuk semuanya.</p>}
      </div>
    </div>
  )
}
