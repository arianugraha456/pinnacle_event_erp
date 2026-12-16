export function DocHeader({ title, number }: { title: string; number: string }) {
  return (
    <div className="mb-8 flex items-start justify-between border-b-4 border-brand pb-6">
      <div className="flex items-center gap-3">
        <img src="/favicon.svg" className="h-12 w-12" alt="" />
        <div>
          <div className="text-lg font-semibold">Pinnacle Event</div>
          <div className="text-xs text-slate-500">Lanyard, Gelang & Merchandise Event</div>
        </div>
      </div>
      <div className="text-right">
        <div className="text-2xl font-semibold uppercase tracking-wide text-brand">{title}</div>
        <div className="text-sm text-slate-500">{number}</div>
      </div>
    </div>
  )
}
