import { X } from 'lucide-react'

export interface TeamOption { id: string; name: string; daily_capacity?: number; is_active?: boolean }

/** Pick several production staff: chips with a remove button, plus a dropdown to add one more. */
export function TeamPicker({ staff, value, onChange, disabled, compact }: {
  staff: TeamOption[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean; compact?: boolean
}) {
  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? '?'
  const free = staff.filter((s) => s.is_active !== false && !value.includes(s.id))
  if (disabled) return <span>{value.length ? value.map(name).join(', ') : '-'}</span>
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((id) => (
        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-brand-20 px-2.5 py-0.5 text-xs font-semibold text-brand-dark">
          {name(id)}
          <button type="button" aria-label={`Hapus ${name(id)}`} className="hover:text-ink" onClick={() => onChange(value.filter((x) => x !== id))}><X size={12} /></button>
        </span>
      ))}
      {free.length > 0 && (
        <select className={`input ${compact ? 'w-36 py-1 text-xs' : 'w-44 py-1.5'}`} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">{value.length ? '+ Tambah orang' : 'Pilih tim…'}</option>
          {free.map((s) => <option key={s.id} value={s.id}>{s.name}{s.daily_capacity !== undefined ? ` · ${s.daily_capacity} pcs/hari` : ''}</option>)}
        </select>
      )}
      {!value.length && !free.length && <span className="text-xs text-slate-500">Belum ada anggota tim aktif</span>}
    </div>
  )
}
