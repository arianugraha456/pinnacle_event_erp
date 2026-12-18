import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'

// Modules switched off by the Super Admin (paid add-ons). No row in app_modules = on.
let off: ReadonlySet<string> = new Set()
const subs = new Set<() => void>()

export async function loadModules() {
  const { data } = await supabase.from('app_modules').select('key, enabled')
  off = new Set(((data ?? []) as { key: string; enabled: boolean }[]).filter((r) => !r.enabled).map((r) => r.key))
  subs.forEach((f) => f())
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useModulesOff = () => useSyncExternalStore(subscribe, () => off)

// a module is usable when it is on, or for the Super Admin (who still sees switched-off modules)
export const useModuleOn = (key: string, superadmin: boolean) => {
  const o = useModulesOff()
  return superadmin || !o.has(key)
}
