import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, CircleHelp, LogOut, Settings } from 'lucide-react'
import { isSuperadmin, useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'

// User profile in the top-right header: name, role, Panduan, Pengaturan, Keluar (moved out of the sidebar).
export function UserMenu({ help, compact }: { help: string; compact?: boolean }) {
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const click = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', click)
    window.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', click); window.removeEventListener('keydown', key) }
  }, [open])
  const role = isSuperadmin(user) ? 'Super Admin' : ROLE_LABEL[user?.role ?? '']
  const initials = (user?.full_name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
  const item = 'flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-ink hover:bg-slate-50'
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Profil pengguna"
        className={compact ? 'rounded-full p-1 hover:bg-white/15' : 'flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 hover:bg-white'}>
        <span className={`grid h-8 w-8 place-items-center rounded-full text-xs font-semibold ${compact ? 'bg-white/20 text-white' : 'bg-brand text-white'}`}>{initials}</span>
        {!compact && (
          <span className="text-left leading-tight">
            <span className="block max-w-48 truncate text-sm font-medium text-ink">{user?.full_name}</span>
            <span className="block text-xs text-slate-500">{role}</span>
          </span>
        )}
        {!compact && <ChevronDown size={16} className="text-slate-500" />}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-2xl border border-slate-100 bg-white py-1 shadow-xl">
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="truncate text-sm font-medium text-ink">{user?.full_name}</div>
            <div className="text-xs text-slate-500">{role}</div>
          </div>
          <Link role="menuitem" to={help} onClick={() => setOpen(false)} className={item}><CircleHelp size={16} />Panduan</Link>
          <Link role="menuitem" to="/pengaturan" onClick={() => setOpen(false)} className={item}><Settings size={16} />Pengaturan</Link>
          <button role="menuitem" onClick={() => { setOpen(false); signOut() }} className={item}><LogOut size={16} />Keluar</button>
        </div>
      )}
    </div>
  )
}
