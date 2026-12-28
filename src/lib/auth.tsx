import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/auth-js'
import { supabase } from './supabase'
import type { AppUser } from './types'
import { applyAppearance, DEFAULT_APPEARANCE, readAppearance, type Appearance } from './theme'
import { LEGACY_PERMS, type Perms } from './access'

interface AuthState {
  session: Session | null
  user: AppUser | null
  loading: boolean
  signOut: () => Promise<void>
  refresh: () => void
}

const AuthContext = createContext<AuthState>({ session: null, user: null, loading: true, signOut: async () => {}, refresh: () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<AppUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [initialized, setInitialized] = useState(false)
  const [tick, setTick] = useState(0)
  const lastUid = useRef<string | null>(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setInitialized(true) })
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!initialized) return
    let cancelled = false
    const uid = session?.user.id
    if (!uid) {
      lastUid.current = null
      setUser(null)
      setLoading(false)
      return
    }
    if (lastUid.current !== uid) setLoading(true)
    lastUid.current = uid
    const one = (cols: string) => supabase.from('app_users').select(cols).eq('auth_user_id', uid).eq('is_active', true).maybeSingle()
    one('*, access_roles(name, perms)')
      // before the access migration the embed does not exist: fall back to the fixed roles
      .then((r) => (r.error ? one('*') : r))
      .then(({ data }) => {
        if (cancelled) return
        const row = data as unknown as (AppUser & { access_roles?: { name: string; perms: Perms } | null }) | null
        const u: AppUser | null = row ? (() => {
          const { access_roles: ar, ...rest } = row
          const perms = row.role === 'owner' ? {} : { ...(ar?.perms ?? LEGACY_PERMS[row.role] ?? {}), ...(row.perm_overrides ?? {}) }
          return { ...rest, perms, role_name: row.role === 'owner' ? undefined : ar?.name }
        })() : null
        setUser(u)
        const pref = u?.preferences?.appearance as Partial<Appearance> | undefined
        if (pref) applyAppearance({ ...DEFAULT_APPEARANCE, ...readAppearance(), ...pref })
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [session?.user.id, initialized, tick])

  const signOut = async () => { await supabase.rpc('log_event', { p_action: 'logout' }); await supabase.auth.signOut() }
  const refresh = () => setTick((t) => t + 1)

  return <AuthContext.Provider value={{ session, user, loading, signOut, refresh }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

export const isOwner = (u: AppUser | null) => u?.role === 'owner'
/** The user's level (0-3) on a right; the Owner has everything. */
export const level = (u: AppUser | null, key: string): number => (!u ? 0 : u.role === 'owner' ? 3 : Number(u.perms?.[key] ?? 0))
/** At least `min` on one of the keys (1 lihat, 2 ubah, 3 penuh). */
export const can = (u: AppUser | null, key: string | string[], min = 1) => (Array.isArray(key) ? key : [key]).some((k) => level(u, k) >= min)
/** Name of the user's role as shown in the app. */
export const roleName = (u: { role: string; is_superadmin?: boolean; role_name?: string } | null) =>
  !u ? '' : u.is_superadmin ? 'Super Admin' : u.role === 'owner' ? 'Owner' : u.role_name ?? (u.role === 'production' ? 'Produksi' : 'Sales')
// the ERP provider: an Owner who can also switch modules on/off for the client
export const isSuperadmin = (u: AppUser | null) => u?.role === 'owner' && !!u.is_superadmin
