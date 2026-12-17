import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { canSell, isOwner, useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'
import { Logo } from './Logo'
import { ExportDialog } from './ExportDialog'
import { ArrowLeftRight, BookOpen, Route as RouteIcon, Boxes, Gauge, ClipboardList, Factory, FileText, LayoutDashboard, LogOut, Menu, MessageCircle, Receipt, ShoppingCart, Scale, Settings, Target, TrendingUp, Users, Wallet, X } from 'lucide-react'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { section: 'CRM' },
  { to: '/kontak', label: 'Kontak / Mitra', icon: Users },
  { to: '/leads', label: 'Lead', icon: Target },
  { to: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, sell: true },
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
  { to: '/keuangan/mutasi', label: 'Mutasi Bank', icon: ArrowLeftRight, owner: true },
  { to: '/keuangan/kas', label: 'Rekening & Kas', icon: Wallet, owner: true },
  { to: '/keuangan/laba-rugi', label: 'Laba Rugi', icon: TrendingUp, owner: true },
  { to: '/keuangan/neraca', label: 'Neraca', icon: Scale, owner: true },
  { to: '/keuangan/jurnal', label: 'Jurnal & Akun', icon: BookOpen, owner: true },
] as const

// Desktop and tablet landscape (≥1024px): fixed sidebar. Phone and tablet portrait: top bar + slide-in menu.
export default function Layout() {
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const current = NAV.filter((n) => 'to' in n).find((n) => 'to' in n && (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)))
  const title = current && 'label' in current ? current.label : pathname.startsWith('/pengaturan') ? 'Pengaturan' : 'Pinnacle Event'
  const close = () => setOpen(false)
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', h)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = '' }
  }, [open])
  return (
    <div className="flex min-h-full">
      <header className="sidebar-gradient no-print fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 px-3 text-white lg:hidden">
        <button className="rounded-full p-2 hover:bg-white/15" onClick={() => setOpen(true)} aria-label="Buka menu"><Menu size={22} /></button>
        <Logo variant="mark" className="h-7 w-7" />
        <span className="truncate text-sm font-medium">{title}</span>
      </header>
      {open && <div className="no-print fixed inset-0 z-40 bg-night/50 lg:hidden" onClick={close} aria-hidden />}
      <aside className={`sidebar-gradient no-print fixed inset-y-0 left-0 z-50 flex w-64 flex-col text-white transition-transform duration-200 lg:w-60 lg:translate-x-0 ${open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`}>
        <button className="absolute right-3 top-3 rounded-full p-2 text-white/80 hover:bg-white/15 lg:hidden" onClick={close} aria-label="Tutup menu"><X size={20} /></button>
        <div className="flex items-end gap-2 px-6 pb-2 pt-4 lg:pb-3 lg:pt-5">
          <Logo className="h-[76px] w-[90px] lg:h-[108px] lg:w-[128px]" />
          <span className="mb-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white">ERP</span>
        </div>
        <nav className="sidebar-scroll flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.filter((n) => (!('owner' in n) || isOwner(user)) && (!('sell' in n) || canSell(user))).map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-white/60">{n.section}</div>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                end={'end' in n ? n.end : false}
                onClick={close}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm transition lg:py-2 ${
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
            <NavLink to="/pengaturan" onClick={close} className={({ isActive }) => `text-xs hover:text-white ${isActive ? 'font-semibold text-white' : 'text-white/80'}`}>
              <Settings size={13} className="mr-1 inline" />Pengaturan
            </NavLink>
            <button onClick={signOut} className="text-xs text-white/80 hover:text-white"><LogOut size={13} className="mr-1 inline" />Keluar</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 pb-8 pt-[4.5rem] sm:px-6 lg:ml-60 lg:p-8 print:ml-0 print:p-0">
        <Outlet />
      </main>
      <ExportDialog />
    </div>
  )
}
