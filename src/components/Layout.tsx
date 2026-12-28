import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { can, isSuperadmin, useAuth } from '../lib/auth'
import { permKeyOf } from '../lib/access'
import { NAV, moduleKey } from '../lib/nav'
import { useModulesOff } from '../lib/modules'
import { Logo } from './Logo'
import { ExportDialog } from './ExportDialog'
import { CircleHelp, EyeOff, Menu, X } from 'lucide-react'
import { UserMenu } from './UserMenu'
import { useCompany } from './PrintDoc'
import { sectionForPath } from '../lib/guidePaths'


// Desktop and tablet landscape (≥1024px): fixed sidebar. Phone and tablet portrait: top bar + slide-in menu.
export default function Layout() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const current = NAV.filter((n) => 'to' in n && (n.to === '/' ? pathname === '/' : pathname === n.to || pathname.startsWith(n.to + '/')))
    .sort((a, b) => ('to' in b ? b.to.length : 0) - ('to' in a ? a.to.length : 0))[0]
  const title = current && 'label' in current ? current.label : pathname.startsWith('/pengaturan') ? 'Pengaturan' : pathname.startsWith('/panduan') ? 'Panduan' : 'Pinnacle Event'
  const close = () => setOpen(false)
  // the guide opens at the section that explains the current page
  const help = pathname.startsWith('/panduan') ? '/panduan' : `/panduan${sectionForPath(pathname) ? '#' + sectionForPath(pathname) : ''}`
  const off = useModulesOff()
  const company = useCompany()
  const superadmin = isSuperadmin(user)
  // menu for this user: role filter, then modules switched off (the Super Admin still sees them, marked)
  const items = NAV.filter((n) => !('to' in n) || ((() => { const k = permKeyOf(n.to === '/' ? null : moduleKey(n.to)); return !k || can(user, k) })()
    && (superadmin || !off.has(moduleKey(n.to)))))
  const menu = items.filter((n, i) => !('section' in n) || (i + 1 < items.length && !('section' in items[i + 1])))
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
        <Link to={help} className="ml-auto rounded-full p-2 hover:bg-white/15" aria-label="Panduan halaman ini" title="Panduan halaman ini"><CircleHelp size={21} /></Link>
        <UserMenu help={help} compact />
      </header>
      {open && <div className="no-print fixed inset-0 z-40 bg-night/50 lg:hidden" onClick={close} aria-hidden />}
      <aside className={`sidebar sidebar-gradient no-print fixed inset-y-0 left-0 z-50 flex w-[224px] min-w-[224px] shrink-0 box-border flex-col text-[#F1F6F9] transition-transform duration-200 lg:translate-none lg:transition-none ${open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`}>
        <button className="absolute right-2 top-2 p-2 text-white/80 hover:text-white lg:hidden" onClick={close} aria-label="Tutup menu"><X size={20} /></button>
        <Link to="/" onClick={close} className="flex h-[96px] flex-none items-center px-6">
          {company?.sidebar_logo
            ? <img src={company.sidebar_logo} alt={company.name || 'Logo'} className="max-h-[56px] max-w-full object-contain object-left" />
            : <Logo variant="horizontal" className="h-[46px] text-white" />}
        </Link>
        <nav className="sidebar-scroll flex-1 overflow-y-auto pb-8">
          {menu.map((n, i) =>
            'section' in n ? (
              <div key={i} className="px-4 pb-1.5 pt-5 text-[11px] font-bold uppercase leading-4 tracking-[0.08em] text-white/55">{n.section}</div>
            ) : (
              <NavLink key={n.to} to={n.to} end={'end' in n ? n.end : false} onClick={close} className="side-link">
                <span className="side-icon"><n.icon size={18} strokeWidth={1.5} absoluteStrokeWidth /></span>
                <span className="truncate">{n.label}</span>
                {off.has(moduleKey(n.to)) && <EyeOff size={13} className="ml-auto !h-[13px] !w-[13px] opacity-70" aria-label="Disembunyikan dari client" />}
              </NavLink>
            ),
          )}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 px-4 pb-8 pt-[4.5rem] sm:px-6 lg:ml-[224px] lg:px-8 lg:pb-8 lg:pt-3 print:ml-0 print:p-0">
        <div className="no-print mb-3 hidden items-center justify-end gap-1 lg:flex">
          <Link to={help} className="rounded-full p-2 text-slate-500 hover:bg-white hover:text-brand" aria-label="Panduan halaman ini" title="Panduan halaman ini"><CircleHelp size={20} /></Link>
          <UserMenu help={help} />
        </div>
        <Outlet />
      </main>
      <ExportDialog />
    </div>
  )
}
