import { NavLink, Outlet } from 'react-router-dom'
import { isOwner, useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'
import { Logo } from './Logo'
import { ExportDialog } from './ExportDialog'
import { ArrowLeftRight, BookOpen, Route as RouteIcon, Boxes, Gauge, ClipboardList, Factory, FileText, LayoutDashboard, LogOut, Receipt, ShoppingCart, Scale, Settings, Target, TrendingUp, Users, Wallet } from 'lucide-react'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { section: 'CRM' },
  { to: '/kontak', label: 'Kontak / Mitra', icon: Users },
  { to: '/leads', label: 'Lead', icon: Target },
  { section: 'Penjualan' },
  { to: '/quotation', label: 'Quotation', icon: FileText },
  { to: '/sales-order', label: 'Sales Order', icon: ClipboardList },
  { to: '/invoice', label: 'Invoice', icon: Receipt },
  { to: '/tracking', label: 'Tracking Pesanan', icon: RouteIcon },
  { section: 'Produksi' },
  { to: '/work-order', label: 'Work Order', icon: Factory },
  { to: '/kapasitas', label: 'Kapasitas & Tim', icon: Gauge },
  { section: 'Pembelian & Stok' },
  { to: '/purchase-order', label: 'Purchase Order', icon: ShoppingCart },
  { to: '/produk', label: 'Produk & Stok', icon: Boxes },
  { section: 'Keuangan', owner: true },
  { to: '/keuangan/mutasi', label: 'Mutasi & Rekonsiliasi', icon: ArrowLeftRight, owner: true },
  { to: '/keuangan/kas', label: 'Kas, Bank & Biaya', icon: Wallet, owner: true },
  { to: '/keuangan/laba-rugi', label: 'Laba Rugi', icon: TrendingUp, owner: true },
  { to: '/keuangan/neraca', label: 'Neraca', icon: Scale, owner: true },
  { to: '/keuangan/jurnal', label: 'Jurnal & Akun', icon: BookOpen, owner: true },
] as const

export default function Layout() {
  const { user, signOut } = useAuth()
  return (
    <div className="flex min-h-full">
      <aside className="sidebar-gradient no-print fixed inset-y-0 left-0 flex w-60 flex-col text-white">
        <div className="flex items-end gap-2 px-6 pb-3 pt-5">
          <Logo className="h-[108px] w-[128px]" />
          <span className="mb-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white">ERP</span>
        </div>
        <nav className="sidebar-scroll flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.filter((n) => !('owner' in n) || isOwner(user)).map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-white/60">{n.section}</div>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                end={'end' in n ? n.end : false}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-full px-4 py-2 text-sm transition ${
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
        <div className="m-3 rounded-2xl bg-white/15 p-4 backdrop-blur">
          <div className="text-sm font-medium">{user?.full_name}</div>
          <div className="mb-3 text-xs text-white/75">{ROLE_LABEL[user?.role ?? '']}</div>
          <div className="flex items-center gap-4">
            <NavLink to="/pengaturan" className={({ isActive }) => `text-xs hover:text-white ${isActive ? 'font-semibold text-white' : 'text-white/80'}`}>
              <Settings size={13} className="mr-1 inline" />Pengaturan
            </NavLink>
            <button onClick={signOut} className="text-xs text-white/80 hover:text-white"><LogOut size={13} className="mr-1 inline" />Keluar</button>
          </div>
        </div>
      </aside>
      <main className="ml-60 flex-1 p-8 print:ml-0 print:p-0">
        <Outlet />
      </main>
      <ExportDialog />
    </div>
  )
}
