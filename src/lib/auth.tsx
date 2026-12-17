import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/auth-js'
import { supabase } from './supabase'
import type { AppUser } from './types'
import { applyAppearance, DEFAULT_APPEARANCE, readAppearance, type Appearance } from './theme'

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
    supabase
      .from('app_users')
      .select('*')
      .eq('auth_user_id', uid)
      .eq('is_active', true)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        const u = (data as AppUser) ?? null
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

export const canSell = (u: AppUser | null) => u?.role === 'owner' || u?.role === 'sales'
export const isOwner = (u: AppUser | null) => u?.role === 'owner'
export const canProduce = (u: AppUser | null) => u?.role === 'owner' || u?.role === 'production'
// the ERP provider: an Owner who can also switch modules on/off for the client
export const isSuperadmin = (u: AppUser | null) => u?.role === 'owner' && !!u.is_superadmin
