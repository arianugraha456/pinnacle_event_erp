import { Logo } from './Logo'
import { useCompany } from './PrintDoc'

// Letterhead for printed reports (Laba Rugi, Neraca). Same look as the PrintDoc template.
export function DocHeader({ title, number }: { title: string; number: string }) {
  const c = useCompany()
  const contact = [c?.phone, c?.email, c?.website].filter(Boolean).join('  ·  ')
  return (
    <div className="mb-8">
      <div className="flex items-start justify-between gap-8">
        <div>
          <Logo className="h-[64px] w-[76px] text-brand" />
          <div className="mt-2 text-[8.5pt] leading-relaxed text-slate-500">
            {c?.address && <div className="max-w-[78mm] whitespace-pre-line">{c.address}</div>}
            {contact && <div>{contact}</div>}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[22pt] font-semibold uppercase leading-none tracking-[0.18em] text-ink">{title}</div>
          <div className="mt-2 text-[10pt] font-semibold text-brand">{number}</div>
        </div>
      </div>
      <div className="mt-5 flex h-[3px]"><div className="w-3/4 bg-brand" /><div className="w-1/4 bg-lime" /></div>
    </div>
  )
}
