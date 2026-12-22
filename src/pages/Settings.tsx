import { NavLink, Navigate, useParams } from 'react-router-dom'
import { BookOpenCheck, Bot, Building2, DatabaseBackup, History, KanbanSquare, Package, Palette, SlidersHorizontal, UserCircle, Users } from 'lucide-react'
import { isOwner, isSuperadmin, useAuth } from '../lib/auth'
import { PageHeader } from '../components/ui'
import CompanyTab from './settings/CompanyTab'
import GeneralTab from './settings/GeneralTab'
import StagesTab from './settings/StagesTab'
import UsersTab from './settings/UsersTab'
import AuditTab from './settings/AuditTab'
import AppearanceTab from './settings/AppearanceTab'
import AccountTab from './settings/AccountTab'
import ModulesTab from './settings/ModulesTab'
import BackupTab from './settings/BackupTab'
import AiAccessTab from './settings/AiAccessTab'
import ProductAccountsTab from './settings/ProductAccountsTab'

const TABS = [
  { key: 'perusahaan', label: 'Perusahaan & Dokumen', icon: Building2, owner: true, el: CompanyTab },
  { key: 'umum', label: 'Umum & Bisnis', icon: SlidersHorizontal, owner: true, el: GeneralTab },
  { key: 'akun-produk', label: 'Akun Produk', icon: BookOpenCheck, owner: true, el: ProductAccountsTab },
  { key: 'tahapan', label: 'Tahapan CRM & WO', icon: KanbanSquare, owner: true, el: StagesTab },
  { key: 'pengguna', label: 'Pengguna & Akses', icon: Users, owner: true, el: UsersTab },
  { key: 'backup', label: 'Backup Data', icon: DatabaseBackup, owner: true, el: BackupTab },
  { key: 'akses-ai', label: 'Akses AI', icon: Bot, owner: true, el: AiAccessTab },
  { key: 'modul', label: 'Modul & Paket', icon: Package, owner: true, super: true, el: ModulesTab },
  { key: 'riwayat', label: 'Riwayat Aktivitas', icon: History, owner: false, el: AuditTab },
  { key: 'tampilan', label: 'Tampilan', icon: Palette, owner: false, el: AppearanceTab },
  { key: 'akun', label: 'Akun Saya', icon: UserCircle, owner: false, el: AccountTab },
] as const

export default function Settings() {
  const { user } = useAuth()
  const { tab } = useParams()
  const tabs = TABS.filter((t) => (!t.owner || isOwner(user)) && (!('super' in t) || isSuperadmin(user)))
  const active = tabs.find((t) => t.key === tab)
  if (!active) return <Navigate to={`/pengaturan/${tabs[0].key}`} replace />
  const Tab = active.el
  return (
    <div>
      <PageHeader title="Pengaturan" subtitle={isOwner(user) ? 'Profil perusahaan, aturan bisnis, tahapan, pengguna, riwayat aktivitas, dan tampilan.' : 'Tampilan, akun, dan riwayat aktivitas Anda.'} />
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <nav className="card h-fit p-2">
          {tabs.map((t) => (
            <NavLink key={t.key} to={`/pengaturan/${t.key}`}
              className={({ isActive }) => `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm ${isActive ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              <t.icon size={16} />{t.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0"><Tab /></div>
      </div>
    </div>
  )
}
