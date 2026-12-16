import { NavLink, Outlet } from 'react-router-dom'
import { isOwner, useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'
import { Logo } from './Logo'
import { ExportDialog } from './ExportDialog'
import { BookOpen, Boxes, Gauge, ClipboardList, Factory, FileText, LayoutDashboard, LogOut, Receipt, ShoppingCart, Scale, Settings, Target, TrendingUp, Users, Wallet } from 'lucide-react'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { section: 'CRM' },
  { to: '/kontak', label: 'Kontak / Mitra', icon: Users },
  { to: '/leads', label: 'Lead', icon: Target },
  { section: 'Penjualan' },
  { to: '/quotation', label: 'Quotation', icon: FileText },
  { to: '/sales-order', label: 'Sales Order', icon: ClipboardList },
  { to: '/invoice', label: 'Invoice', icon: Receipt },
  { section: 'Produksi' },
  { to: '/work-order', label: 'Work Order', icon: Factory },
  { to: '/kapasitas', label: 'Kapasitas & Tim', icon: Gauge },
  { section: 'Pembelian & Stok' },
  { to: '/purchase-order', label: 'Purchase Order', icon: ShoppingCart },
  { to: '/produk', label: 'Produk & Stok', icon: Boxes },
  { section: 'Keuangan', owner: true },
  { to: '/keuangan/kas', label: 'Kas, Bank & Biaya', icon: Wallet, owner: true },
  { to: '/keuangan/laba-rugi', label: 'Laba Rugi', icon: TrendingUp, owner: true },
  { to: '/keuangan/neraca', label: 'Neraca', icon: Scale, owner: true },
  { to: '/keuangan/jurnal', label: 'Jurnal & Akun', icon: BookOpen, owner: true },
] as const

const initials = (name?: string) => (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')

export default function Layout() {
  const { user, signOut } = useAuth()
  return (
    <div className="flex min-h-full">
      <aside className="sidebar-gradient no-print fixed inset-y-0 left-0 flex w-60 flex-col text-white">
        <div className="flex items-end gap-2 px-6 pb-3 pt-5">
          <Logo className="h-[64px] w-[76px]" />
          <span className="mb-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white">ERP</span>
        </div>
        <nav className="sidebar-scroll flex-1 space-y-0.5 overflow-y-auto px-3 pb-2">
          {NAV.filter((n) => !('owner' in n) || isOwner(user)).map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-4 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-wider text-white/55">{n.section}</div>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                end={'end' in n ? n.end : false}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-full px-4 py-[5px] text-[13.5px] leading-5 transition ${
                    isActive ? 'bg-white font-medium text-brand shadow-sm' : 'text-white/85 hover:bg-white/15 hover:text-white'
                  }`
                }
              >
                <n.icon size={17} strokeWidth={1.8} />
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="m-3 flex items-center gap-2 rounded-2xl bg-white/10 py-2 pl-2.5 pr-1">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lime text-[11px] font-semibold text-ink">{initials(user?.full_name)}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium leading-tight">{user?.full_name}</div>
            <div className="text-[11px] text-white/65">{ROLE_LABEL[user?.role ?? '']}</div>
          </div>
          <NavLink to="/pengaturan" title="Pengaturan" aria-label="Pengaturan"
            className={({ isActive }) => `flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${isActive ? 'bg-white text-brand' : 'text-white/80 hover:bg-white/15 hover:text-white'}`}>
            <Settings size={15} />
          </NavLink>
          <button onClick={signOut} title="Keluar" aria-label="Keluar" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/80 transition hover:bg-white/15 hover:text-white">
            <LogOut size={15} />
          </button>
        </div>
      </aside>
      <main className="ml-60 flex-1 p-8 print:ml-0 print:p-0">
        <Outlet />
      </main>
      <ExportDialog />
    </div>
  )
}
