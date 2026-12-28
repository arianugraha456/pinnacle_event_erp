import { FLAG_LABEL, LEVEL_HELP, LEVEL_LABEL, PERM_GROUPS, isFlag, type Level, type PermItem, type Perms } from '../lib/access'

const TONE: Record<Level, string> = {
  0: 'bg-slate-100 text-slate-500',
  1: 'bg-slate-200 text-ink',
  2: 'bg-brand text-white',
  3: 'bg-lime text-ink',
}

/** A row of buttons for one right. `inherit` (the role's value) adds an "Ikuti peran" option, used for personal overrides. */
export function LevelPicker({ item, value, onChange, inherit, disabled }: {
  item: PermItem; value: number | undefined; onChange: (v: number | undefined) => void; inherit?: number; disabled?: boolean
}) {
  const flag = isFlag(item)
  const label = (l: Level) => (flag ? FLAG_LABEL[l] : LEVEL_LABEL[l])
  const shown = (value ?? inherit ?? 0) as Level
  return (
    <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={item.label}>
      {inherit !== undefined && (
        <button type="button" role="radio" aria-checked={value === undefined} disabled={disabled} onClick={() => onChange(undefined)}
          className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${value === undefined ? 'bg-night text-white' : 'text-slate-500 hover:bg-slate-100'}`}
          title="Pakai hak dari peran">Ikuti peran ({label(inherit as Level)})</button>
      )}
      {item.levels.map((l) => {
        const on = value === l || (inherit === undefined && shown === l)
        return (
          <button key={l} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(l)}
            title={flag ? undefined : LEVEL_HELP[l] + (l === 3 && item.full ? ` (${item.full})` : '')}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${on ? TONE[l] + ' shadow-sm' : 'text-slate-500 hover:bg-slate-100'}`}>
            {label(l)}
          </button>
        )
      })}
    </div>
  )
}

/** All rights grouped, each with its picker. */
export function PermMatrix({ perms, onChange, base, disabled }: {
  perms: Perms; onChange: (p: Perms) => void; base?: Perms; disabled?: boolean
}) {
  const set = (k: string, v: number | undefined) => {
    const next = { ...perms }
    if (v === undefined || (!base && v === 0)) delete next[k]; else next[k] = v
    onChange(next)
  }
  return (
    <div className="@container divide-y divide-slate-100 rounded-2xl border border-slate-200">
      {PERM_GROUPS.map((g) => (
        <div key={g.title}>
          <div className="flex items-center justify-between bg-slate-50/70 px-4 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-brand">{g.title}</span>
            {!disabled && !base && (
              <span className="flex gap-2 text-[11px] text-slate-500">
                <button type="button" className="hover:text-ink" onClick={() => onChange(Object.fromEntries(Object.entries(perms).filter(([k]) => !g.items.some((i) => i.key === k))))}>Kosongkan</button>
                <button type="button" className="hover:text-ink" onClick={() => onChange({ ...perms, ...Object.fromEntries(g.items.map((i) => [i.key, 1])) })}>Lihat semua</button>
                <button type="button" className="hover:text-ink" onClick={() => onChange({ ...perms, ...Object.fromEntries(g.items.map((i) => [i.key, i.levels[i.levels.length - 1]])) })}>Penuh semua</button>
              </span>
            )}
          </div>
          {g.items.map((it) => {
            const v = perms[it.key]
            const eff = (v ?? base?.[it.key] ?? 0) as number
            return (
              <div key={it.key} className="flex flex-col gap-2 px-4 py-2.5 @3xl:flex-row @3xl:items-center @3xl:justify-between">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{it.label}</div>
                  <div className="text-xs text-slate-500">{it.desc}{eff === 3 && it.full ? ` · Penuh: ${it.full}` : ''}</div>
                </div>
                <LevelPicker item={it} value={base ? v : (v ?? 0)} inherit={base ? (base[it.key] ?? 0) : undefined} disabled={disabled} onChange={(x) => set(it.key, x)} />
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
