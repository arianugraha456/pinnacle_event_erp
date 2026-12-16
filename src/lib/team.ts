import { supabase } from './supabase'

/** Make a WO's team equal to `next`. */
export async function saveWoTeam(woId: string, prev: string[], next: string[]) {
  const add = next.filter((x) => !prev.includes(x))
  const del = prev.filter((x) => !next.includes(x))
  if (del.length) {
    const { error } = await supabase.from('work_order_staff').delete().eq('work_order_id', woId).in('staff_id', del)
    if (error) return error
  }
  if (add.length) {
    const { error } = await supabase.from('work_order_staff').insert(add.map((staff_id) => ({ work_order_id: woId, staff_id })))
    if (error) return error
  }
  return null
}
