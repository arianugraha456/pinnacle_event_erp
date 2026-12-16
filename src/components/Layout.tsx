import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'
import { Logo } from './Logo'

const NAV = [
  { to: '/', label: 'Dashboard', icon: '◧', end: true },
  { section: 'CRM' },
  { to: '/leads', label: 'Lead', icon: '◎' },
  { to: '/kontak', label: 'Kontak / Mitra', icon: '☺' },
  { section: 'Penjualan' },
  { to: '/quotation', label: 'Quotation', icon: '✎' },
  { to: '/sales-order', label: 'Sales Order', icon: '▤' },
  { to: '/invoice', label: 'Invoice', icon: '₹' },
  { section: 'Master' },
  { to: '/produk', label: 'Produk', icon: '▦' },
] as const

export default function Layout() {
  const { user, signOut } = useAuth()
  return (
    <div className="flex min-h-full">
      <aside className="sidebar-gradient no-print fixed inset-y-0 left-0 flex w-60 flex-col text-white">
        <div className="flex items-end gap-2 px-6 pb-4 pt-6">
          <Logo className="h-[108px] w-[128px]" />
          <span className="mb-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white">ERP</span>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {NAV.map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-white/60">{n.section}</div>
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
                <span className="w-4 text-center">{n.icon}</span>
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="m-3 rounded-2xl bg-white/15 p-4 backdrop-blur">
          <div className="text-sm font-medium">{user?.full_name}</div>
          <div className="mb-3 text-xs text-white/75">{ROLE_LABEL[user?.role ?? '']}</div>
          <button onClick={signOut} className="text-xs text-white/80 hover:text-white">Keluar →</button>
        </div>
      </aside>
      <main className="ml-60 flex-1 p-8 print:ml-0 print:p-0">
        <Outlet />
      </main>
    </div>
  )
}
