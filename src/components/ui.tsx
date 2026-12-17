import { useEffect, useState, type ReactNode } from 'react'
import { FileSpreadsheet, Search } from 'lucide-react'

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="no-print mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Badge({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{children}</span>
}

export function Modal({ title, open, onClose, children, wide, full }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode; wide?: boolean; full?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className={`no-print fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-night/50 p-2 sm:p-4 ${full ? 'pt-4 sm:pt-6' : 'pt-6 sm:pt-16'}`} onMouseDown={onClose}>
      <div className={`card w-full ${full ? 'max-w-[min(1400px,96vw)]' : wide ? 'max-w-3xl' : 'max-w-lg'} p-4 shadow-xl sm:p-6`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="text-slate-400 hover:text-ink" onClick={onClose} aria-label="Tutup">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null
  return <div role="alert" className="mb-4 rounded-xl border-l-4 border-lime bg-night px-4 py-3 text-sm text-white">{error}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-12 text-center text-sm text-slate-400">{children}</div>
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className ?? ''}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  )
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: boolean }) {
  return (
    <div className={`card p-5 ${accent ? 'brand-gradient border-transparent text-white' : ''}`}>
      <div className={`text-xs font-medium ${accent ? 'text-white/70' : 'text-slate-500'}`}>{label}</div>
      <div className="mt-2 text-2xl font-semibold">{value}</div>
    </div>
  )
}

// Search: every word typed must appear somewhere in the given fields (case-insensitive).
export function matches(q: string, ...fields: unknown[]) {
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fields.map((f) => (f ?? '').toString().toLowerCase()).join(' ')
  return words.every((w) => hay.includes(w))
}

// Search box + optional filters + result count + Excel download, above a list.
export function ListToolbar({ q, onQ, placeholder, shown, total, onExport, onReset, children }: {
  q: string; onQ: (v: string) => void; placeholder: string; shown: number; total: number
  onExport?: () => Promise<void> | void; onReset?: () => void; children?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-3">
      <div className="relative w-full max-w-sm">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className="input pl-9 pr-8" type="search" placeholder={placeholder} value={q} onChange={(e) => onQ(e.target.value)} aria-label="Cari" />
        {q && <button className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-ink" onClick={() => onQ('')} aria-label="Hapus pencarian">✕</button>}
      </div>
      {children}
      <span className="text-xs text-slate-500">{shown === total ? `${total} data` : `${shown} dari ${total} data`}</span>
      {onReset && <button className="text-xs font-semibold text-brand hover:underline" onClick={onReset}>Reset filter</button>}
      {onExport && (
        <button className="btn btn-ghost ml-auto" disabled={busy || shown === 0} onClick={async () => { setBusy(true); try { await onExport() } finally { setBusy(false) } }}>
          <FileSpreadsheet size={16} />{busy ? 'Menyiapkan…' : 'Download Excel'}
        </button>
      )}
    </div>
  )
}
