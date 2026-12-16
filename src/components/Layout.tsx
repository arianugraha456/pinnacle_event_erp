import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'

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
      <aside className="no-print fixed inset-y-0 left-0 flex w-60 flex-col bg-ink text-white">
        <div className="flex items-center gap-3 px-6 py-6">
          <img src="/favicon.svg" className="h-9 w-9" alt="" />
          <div>
            <div className="text-sm font-semibold leading-tight">Pinnacle Event</div>
            <div className="text-xs text-lime">ERP</div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {NAV.map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-white/40">{n.section}</div>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                end={'end' in n ? n.end : false}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                    isActive ? 'bg-brand font-medium text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <span className="w-4 text-center">{n.icon}</span>
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="border-t border-white/10 p-4">
          <div className="text-sm font-medium">{user?.full_name}</div>
          <div className="mb-3 text-xs text-lime">{ROLE_LABEL[user?.role ?? '']}</div>
          <button onClick={signOut} className="text-xs text-white/60 hover:text-white">Keluar →</button>
        </div>
      </aside>
      <main className="ml-60 flex-1 p-8 print:ml-0 print:p-0">
        <Outlet />
      </main>
    </div>
  )
}
