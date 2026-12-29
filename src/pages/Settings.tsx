import type { ComponentType } from 'react'
import { NavLink, Navigate, useParams } from 'react-router-dom'
import { BookOpenCheck, Bot, Building2, DatabaseBackup, History, KanbanSquare, Package, Palette, ShieldCheck, SlidersHorizontal, Hash, UserCircle, Users, Target } from 'lucide-react'
import { can, isOwner, isSuperadmin, useAuth } from '../lib/auth'
import type { AppUser } from '../lib/types'
import { PageHeader } from '../components/ui'
import CompanyTab from './settings/CompanyTab'
import GeneralTab from './settings/GeneralTab'
import CrmTab from './settings/CrmTab'
import StagesTab from './settings/StagesTab'
import UsersTab from './settings/UsersTab'
import AuditTab from './settings/AuditTab'
import AppearanceTab from './settings/AppearanceTab'
import AccountTab from './settings/AccountTab'
import ModulesTab from './settings/ModulesTab'
import BackupTab from './settings/BackupTab'
import AiAccessTab from './settings/AiAccessTab'
import ProductAccountsTab from './settings/ProductAccountsTab'
import RolesTab from './settings/RolesTab'
import NumberingTab from './settings/NumberingTab'

// who sees a tab: the Owner always; others by their rights (null = everyone)
type Who = (u: AppUser | null) => boolean
const owner: Who = (u) => isOwner(u)
const right = (k: string, min = 1): Who => (u) => can(u, k, min)
const everyone: Who = () => true
const TABS: { key: string; label: string; icon: typeof Users; who: Who; super?: boolean; el: ComponentType }[] = [
  { key: 'perusahaan', label: 'Perusahaan & Dokumen', icon: Building2, who: right('pengaturan', 2), el: CompanyTab },
  { key: 'umum', label: 'Umum & Bisnis', icon: SlidersHorizontal, who: right('pengaturan', 2), el: GeneralTab },
  { key: 'penomoran', label: 'Penomoran', icon: Hash, who: right('pengaturan', 2), el: NumberingTab },
  { key: 'akun-produk', label: 'Akun Produk', icon: BookOpenCheck, who: right('pengaturan', 2), el: ProductAccountsTab },
  { key: 'crm', label: 'CRM', icon: Target, who: right('pengaturan', 2), el: CrmTab },
  { key: 'tahapan', label: 'Tahapan CRM & WO', icon: KanbanSquare, who: right('pengaturan', 2), el: StagesTab },
  { key: 'pengguna', label: 'Pengguna', icon: Users, who: right('pengguna'), el: UsersTab },
  { key: 'peran', label: 'Peran & Hak Akses', icon: ShieldCheck, who: owner, el: RolesTab },
  { key: 'backup', label: 'Backup Data', icon: DatabaseBackup, who: right('backup'), el: BackupTab },
  { key: 'akses-ai', label: 'Akses AI', icon: Bot, who: owner, el: AiAccessTab },
  { key: 'modul', label: 'Modul & Paket', icon: Package, who: owner, super: true, el: ModulesTab },
  { key: 'riwayat', label: 'Riwayat Aktivitas', icon: History, who: everyone, el: AuditTab },
  { key: 'tampilan', label: 'Tampilan', icon: Palette, who: everyone, el: AppearanceTab },
  { key: 'akun', label: 'Akun Saya', icon: UserCircle, who: everyone, el: AccountTab },
]

export default function Settings() {
  const { user } = useAuth()
  const { tab } = useParams()
  const tabs = TABS.filter((t) => t.who(user) && (!t.super || isSuperadmin(user)))
  const active = tabs.find((t) => t.key === tab)
  if (!active) return <Navigate to={`/pengaturan/${tabs[0].key}`} replace />
  const Tab = active.el
  return (
    <div>
      <PageHeader title="Pengaturan" subtitle={isOwner(user) ? 'Profil perusahaan, aturan bisnis, tahapan, pengguna, peran & hak akses, riwayat aktivitas, dan tampilan.' : 'Tampilan, akun, dan riwayat aktivitas Anda.'} />
      <div className="grid gap-6 wide:grid-cols-[220px_1fr]">
        <nav className="card flex h-fit min-w-0 flex-wrap gap-1 p-2 wide:flex-col wide:flex-nowrap">
          {tabs.map((t) => (
            <NavLink key={t.key} to={`/pengaturan/${t.key}`}
              className={({ isActive }) => `flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm ${isActive ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              <t.icon size={16} />{t.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0"><Tab /></div>
      </div>
    </div>
  )
}
