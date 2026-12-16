import { Logo } from './Logo'

export function DocHeader({ title, number }: { title: string; number: string }) {
  return (
    <div className="mb-8 flex items-start justify-between border-b-4 border-brand pb-6">
      <div>
        <Logo className="h-[108px] w-[128px] text-ink" />
        <div className="mt-2 text-xs text-slate-500">Lanyard, Gelang & Merchandise Event</div>
      </div>
      <div className="text-right">
        <div className="text-2xl font-semibold uppercase tracking-wide text-brand">{title}</div>
        <div className="text-sm text-slate-500">{number}</div>
      </div>
    </div>
  )
}
