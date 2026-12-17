import { useState, type ComponentType } from 'react'
import { supabase } from '../../lib/supabase'
import { loadModules, useModulesOff } from '../../lib/modules'
import { NAV, moduleKey } from '../../lib/nav'
import { ErrorBox } from '../../components/ui'
import { errMsg } from '../../lib/format'

// Super Admin only: switch menus on/off for the client (paid add-ons).
export default function ModulesTab() {
  const off = useModulesOff()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const toggle = async (key: string, enabled: boolean) => {
    setBusy(key)
    const { error } = await supabase.rpc('set_module', { p_key: key, p_enabled: enabled })
    setError(error ? errMsg(error) : null)
    await loadModules()
    setBusy(null)
  }

  const groups: { section: string; items: { key: string; label: string; icon: ComponentType<{ size?: number; className?: string }> }[] }[] = []
  for (const n of NAV) {
    if ('section' in n) groups.push({ section: n.section, items: [] })
    else if (n.to !== '/') groups[groups.length - 1].items.push({ key: moduleKey(n.to), label: n.label, icon: n.icon })
  }
  const active = groups.reduce((s, g) => s + g.items.filter((i) => !off.has(i.key)).length, 0)
  const total = groups.reduce((s, g) => s + g.items.length, 0)

  return (
    <div className="space-y-4">
      <div className="card p-5 text-sm">
        <div className="mb-1 text-base font-semibold">Modul &amp; Paket</div>
        <p className="text-slate-600">
          Matikan menu yang tidak termasuk paket client. Menu yang mati hilang dari sidebar semua pengguna client (juga Owner) dan tidak bisa dibuka lewat link.
          Anda sebagai Super Admin tetap melihatnya, ditandai ikon mata dicoret. Dashboard dan Pengaturan selalu aktif. Data yang sudah ada tidak dihapus.
        </p>
        <p className="mt-2 text-xs text-slate-500">{active} dari {total} modul aktif.</p>
      </div>
      <ErrorBox error={error} />
      {groups.filter((g) => g.items.length).map((g) => (
        <div key={g.section} className="card p-2">
          <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.section}</div>
          {g.items.map(({ key, label, icon: Icon }) => {
            const on = !off.has(key)
            return (
              <label key={key} className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm hover:bg-slate-50">
                <Icon size={17} className={on ? 'text-brand' : 'text-slate-300'} />
                <span className={`flex-1 ${on ? '' : 'text-slate-400'}`}>{label}</span>
                <span className={`text-xs ${on ? 'text-slate-500' : 'text-slate-400'}`}>{on ? 'Aktif' : 'Disembunyikan'}</span>
                <input type="checkbox" className="peer sr-only" checked={on} disabled={busy === key} onChange={(e) => toggle(key, e.target.checked)} />
                <span className={`relative h-6 w-11 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40 ${on ? 'bg-brand' : 'bg-slate-200'} ${busy === key ? 'opacity-50' : ''}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
                </span>
              </label>
            )
          })}
        </div>
      ))}
    </div>
  )
}
