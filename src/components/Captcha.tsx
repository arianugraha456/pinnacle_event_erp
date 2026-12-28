import { useEffect, useRef, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'

// Login captcha.
// - With VITE_TURNSTILE_SITE_KEY set: Cloudflare Turnstile. Its token goes to Supabase Auth (captchaToken), which checks it
//   on the server once captcha is switched on in Supabase (Authentication → Attack Protection → Turnstile + secret key).
// - Without it: a small sum to answer. This only stops simple form-filling bots in the browser; it is not checked by the server.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined

interface TurnstileApi {
  render: (el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; 'expired-callback': () => void; 'error-callback': () => void; language?: string; theme?: string }) => string
  remove: (id?: string) => void
}
declare global { interface Window { turnstile?: TurnstileApi } }

let scriptLoad: Promise<void> | null = null
function loadTurnstile() {
  scriptLoad ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => { scriptLoad = null; reject(new Error('Captcha gagal dimuat')) }
    document.head.appendChild(s)
  })
  return scriptLoad
}

export const captchaServer = !!SITE_KEY

/** Calls onToken with a token (Turnstile) or 'ok' (sum answered), and null when it is no longer valid.
 *  Give it a new `key` to ask again (e.g. after a failed login). */
export function Captcha({ onToken }: { onToken: (t: string | null) => void }) {
  return SITE_KEY ? <Turnstile siteKey={SITE_KEY} onToken={onToken} /> : <SumCheck onToken={onToken} />
}

function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (t: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const id = useRef<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let gone = false
    loadTurnstile().then(() => {
      if (gone || !box.current || !window.turnstile) return
      id.current = window.turnstile.render(box.current, {
        sitekey: siteKey, language: 'id',
        callback: (t) => onToken(t), 'expired-callback': () => onToken(null), 'error-callback': () => onToken(null),
      })
    }).catch(() => setFailed(true))
    return () => { gone = true; if (id.current) window.turnstile?.remove(id.current); id.current = null }
  }, [siteKey, onToken])
  return (
    <div className="mb-4">
      <div ref={box} className="min-h-[65px]" />
      {failed && <p className="text-xs text-red-600">Captcha gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.</p>}
    </div>
  )
}

const newSum = () => { const a = 2 + Math.floor(Math.random() * 8), b = 1 + Math.floor(Math.random() * 9); return { a, b } }

function SumCheck({ onToken }: { onToken: (t: string | null) => void }) {
  const [q, setQ] = useState(newSum)
  const [v, setV] = useState('')
  const ok = v !== '' && Number(v) === q.a + q.b
  const answer = (raw: string) => { const x = raw.replace(/\D/g, '').slice(0, 2); setV(x); onToken(x !== '' && Number(x) === q.a + q.b ? 'ok' : null) }
  const again = () => { setQ(newSum()); setV(''); onToken(null) }
  return (
    <div className="mb-4">
      <label className="label" htmlFor="captcha">Verifikasi: berapa {q.a} + {q.b}?</label>
      <div className="flex gap-2">
        <input id="captcha" className="input" inputMode="numeric" autoComplete="off" required value={v} onChange={(e) => answer(e.target.value)} />
        <span className={`flex w-11 flex-none items-center justify-center rounded-xl border ${ok ? 'border-lime bg-lime/20 text-ink' : 'border-slate-200 text-slate-300'}`} aria-hidden><ShieldCheck size={18} /></span>
        <button type="button" className="btn btn-ghost flex-none px-3" onClick={again} aria-label="Ganti soal" title="Ganti soal"><RefreshCw size={16} /></button>
      </div>
    </div>
  )
}
