import { PERIOD_LABEL, type Period, type PeriodPreset } from '../lib/period'

/** Period dropdown; "Pilih tanggal…" shows from/to inputs. */
export function PeriodFilter({ value, onChange, label = 'Periode' }: { value: Period; onChange: (p: Period) => void; label?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input w-auto" aria-label={label} title={label} value={value.preset}
        onChange={(e) => onChange({ ...value, preset: e.target.value as PeriodPreset })}>
        {(Object.keys(PERIOD_LABEL) as PeriodPreset[]).map((k) => <option key={k} value={k}>{k === '' ? `${label}: semua` : PERIOD_LABEL[k]}</option>)}
      </select>
      {value.preset === 'custom' && (
        <>
          <input className="input w-auto" type="date" aria-label="Dari tanggal" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <span className="text-xs text-slate-500">s/d</span>
          <input className="input w-auto" type="date" aria-label="Sampai tanggal" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </>
      )}
    </div>
  )
}

/** Small dropdown filter; "" = all. */
export function Pick({ value, onChange, all, options, label }: {
  value: string; onChange: (v: string) => void; all: string; label: string; options: (readonly [string, string])[]
}) {
  return (
    <select className="input w-auto" aria-label={label} title={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{all}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
}
