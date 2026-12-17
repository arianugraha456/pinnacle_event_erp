import type { ReactNode } from 'react'
import { isOwner, useAuth } from '../lib/auth'

export function OwnerOnly({ children, text = 'Laporan keuangan hanya bisa dibuka oleh Owner.' }: { children: ReactNode; text?: string }) {
  const { user } = useAuth()
  if (!isOwner(user)) return <div className="card p-10 text-center text-sm text-slate-500">{text}</div>
  return <>{children}</>
}
