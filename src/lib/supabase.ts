// A slim Supabase client: only auth, the database (PostgREST) and one call to an Edge Function.
// supabase-js would also bundle realtime, storage and the functions client, which the app never uses.
// It behaves like createClient(): same session storage key, same headers, same token handling.
import { AuthClient } from '@supabase/auth-js'
import { PostgrestClient } from '@supabase/postgrest-js'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string

if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY belum diset')
}

const base = url.replace(/\/$/, '')

// "Ingat saya": the login stays in this browser (localStorage, kept after closing it and refreshed automatically)
// or only until the tab is closed (sessionStorage). Remembered unless the user unticks it.
const REMEMBER = 'erp-remember'
const remembered = () => { try { return localStorage.getItem(REMEMBER) !== '0' } catch { return true } }
export const setRemember = (on: boolean) => { try { localStorage.setItem(REMEMBER, on ? '1' : '0') } catch { /* private mode */ } }
export const isRemembered = remembered
const storage = {
  getItem: (k: string) => localStorage.getItem(k) ?? sessionStorage.getItem(k),
  setItem: (k: string, v: string) => {
    if (remembered()) { localStorage.setItem(k, v); sessionStorage.removeItem(k) } else { sessionStorage.setItem(k, v); localStorage.removeItem(k) }
  },
  removeItem: (k: string) => { localStorage.removeItem(k); sessionStorage.removeItem(k) },
}

const auth = new AuthClient({
  url: `${base}/auth/v1`,
  headers: { Authorization: `Bearer ${key}`, apikey: key },
  storageKey: `sb-${new URL(base).hostname.split('.')[0]}-auth-token`,
  autoRefreshToken: true,
  persistSession: true,
  storage,
  detectSessionInUrl: true,
  flowType: 'implicit',
})

// every request carries the signed-in user's token; without a session the database gets the public key
const withAuth = (keyAsBearer: boolean): typeof fetch => async (input, init) => {
  const { data } = await auth.getSession()
  const headers = new Headers(init?.headers)
  if (!headers.has('apikey')) headers.set('apikey', key)
  const bearer = data.session?.access_token ?? (keyAsBearer ? key : null)
  if (!headers.has('Authorization') && bearer) headers.set('Authorization', `Bearer ${bearer}`)
  return fetch(input, { ...init, headers })
}

const db = new PostgrestClient(`${base}/rest/v1`, { fetch: withAuth(true) })
const fnFetch = withAuth(!key.startsWith('sb_'))

class FunctionsHttpError extends Error {
  context: Response
  constructor(context: Response) { super('Edge Function returned a non-2xx status code'); this.name = 'FunctionsHttpError'; this.context = context }
}

export const supabase = {
  auth,
  from: db.from.bind(db),
  rpc: db.rpc.bind(db),
  functions: {
    async invoke(name: string, { body }: { body?: unknown } = {}) {
      try {
        const res = await fnFetch(`${base}/functions/v1/${name}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
        })
        if (!res.ok) return { data: null, error: new FunctionsHttpError(res) }
        const type = res.headers.get('Content-Type') ?? ''
        return { data: type.includes('json') ? await res.json() : await res.text(), error: null }
      } catch (e) {
        return { data: null, error: e as Error }
      }
    },
  },
}
