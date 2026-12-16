import { supabase } from './supabase'
import { setStages, type Stage } from './format'

let loaded: Promise<void> | null = null

/** Load workflow_stages into STAGES / WO_STAGES. Cached; pass fresh = true after editing stages. */
export function loadStages(fresh = false) {
  if (!loaded || fresh) {
    loaded = (async () => {
      const { data } = await supabase.from('workflow_stages').select('*').order('sort_order')
      const rows = (data as (Stage & { kind: string })[]) ?? []
      setStages('lead', rows.filter((r) => r.kind === 'lead'))
      setStages('wo', rows.filter((r) => r.kind === 'wo'))
    })()
  }
  return loaded
}
