import { supabase } from './supabase'

// When the Owner last downloaded a data backup (Pengaturan → Backup Data); reminded after 30 days.
export const REMIND_DAYS = 30

export async function lastBackupAt(): Promise<Date | null> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'last_backup_at').maybeSingle()
  const s = Number(data?.value ?? 0)
  return s > 0 ? new Date(s * 1000) : null
}

export const backupDue = (last: Date | null) => !last || Date.now() - last.getTime() > REMIND_DAYS * 86400000
