import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { AppUser } from './types'

interface AuthState {
  session: Session | null
  user: AppUser | null
  loading: boolean
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState>({ session: null, user: null, loading: true, signOut: async () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<AppUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [initialized, setInitialized] = useState(false)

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
      setUser(null)
      setLoading(false)
      return
    }
    setLoading(true)
    supabase
      .from('app_users')
      .select('*')
      .eq('auth_user_id', uid)
      .eq('is_active', true)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        setUser((data as AppUser) ?? null)
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [session?.user.id, initialized])

  const signOut = async () => { await supabase.auth.signOut() }

  return <AuthContext.Provider value={{ session, user, loading, signOut }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

export const canSell = (u: AppUser | null) => u?.role === 'owner' || u?.role === 'sales'
export const isOwner = (u: AppUser | null) => u?.role === 'owner'
export const canProduce = (u: AppUser | null) => u?.role === 'owner' || u?.role === 'production'
