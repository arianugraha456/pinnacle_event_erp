import type { ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { level, useAuth } from '../lib/auth'

/** Opens a page only with the right `perm`. With "Lihat" only, the page shows read-only (its primary buttons are hidden;
 *  the database refuses changes anyway). */
export function Need({ perm, children, text }: { perm: string; children: ReactNode; text?: string }) {
  const { user } = useAuth()
  const lv = level(user, perm)
  if (lv < 1) return <div className="card p-10 text-center text-sm text-slate-500">{text ?? 'Anda belum punya akses ke menu ini. Minta Owner menambahkannya di Pengaturan → Peran & Hak Akses.'}</div>
  if (lv === 1) return (
    <div className="view-only">
      <div className="mb-4 flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-xs text-slate-600"><Eye size={14} />Mode lihat saja: Anda bisa membuka data di menu ini, tetapi tidak mengubahnya.</div>
      {children}
    </div>
  )
  return <>{children}</>
}
