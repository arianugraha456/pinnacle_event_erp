import type { ReactNode } from 'react'
import { isOwner, useAuth } from '../lib/auth'

export function OwnerOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  if (!isOwner(user)) return <div className="card p-10 text-center text-sm text-slate-500">Laporan keuangan hanya bisa dibuka oleh Owner.</div>
  return <>{children}</>
}
