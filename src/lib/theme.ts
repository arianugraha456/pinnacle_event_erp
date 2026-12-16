// Appearance preferences: kept in localStorage (so the login page matches) and in app_users.preferences (follows the user).
export interface Appearance { theme: 'light' | 'dark' | 'system'; size: 'small' | 'normal' | 'large'; density: 'normal' | 'compact' }
export const DEFAULT_APPEARANCE: Appearance = { theme: 'light', size: 'normal', density: 'normal' }
const KEY = 'pinnacle-appearance'

export function readAppearance(): Appearance {
  try { return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULT_APPEARANCE }
}

let media: MediaQueryList | null = null
const sync = () => applyAppearance(readAppearance(), false)

export function applyAppearance(a: Appearance, persist = true) {
  if (persist) localStorage.setItem(KEY, JSON.stringify(a))
  const root = document.documentElement
  media ??= window.matchMedia('(prefers-color-scheme: dark)')
  media.removeEventListener('change', sync)
  if (a.theme === 'system') media.addEventListener('change', sync)
  root.classList.toggle('dark', a.theme === 'dark' || (a.theme === 'system' && media.matches))
  root.dataset.size = a.size
  root.dataset.density = a.density
}
