import { useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { applyAppearance, readAppearance, type Appearance } from '../../lib/theme'

const THEMES = [
  { key: 'light', label: 'Terang', icon: Sun, preview: 'bg-[#F1F3F7]' },
  { key: 'dark', label: 'Gelap', icon: Moon, preview: 'bg-[#0B1020]' },
  { key: 'system', label: 'Ikuti perangkat', icon: Monitor, preview: 'bg-gradient-to-r from-[#F1F3F7] to-[#0B1020]' },
] as const

export default function AppearanceTab() {
  const { user } = useAuth()
  const [a, setA] = useState<Appearance>(readAppearance())
  const [saved, setSaved] = useState(false)
  const set = async (p: Partial<Appearance>) => {
    const next = { ...a, ...p }
    setA(next); applyAppearance(next); setSaved(false)
    await supabase.rpc('update_my_profile', { p_preferences: { ...(user?.preferences ?? {}), appearance: next } })
    setSaved(true)
  }
  const opt = <K extends keyof Appearance>(k: K, v: Appearance[K], label: string, sub: string) => (
    <button key={String(v)} onClick={() => set({ [k]: v } as Partial<Appearance>)}
      className={`rounded-xl border p-3 text-left text-sm ${a[k] === v ? 'border-brand ring-2 ring-brand/30' : 'border-slate-200 hover:border-slate-400'}`}>
      <div className="font-semibold">{label}</div><div className="text-xs text-slate-500">{sub}</div>
    </button>
  )
  return (
    <div className="card space-y-8 p-6">
      <div>
        <h2 className="font-semibold">Tema</h2>
        <p className="mb-3 text-xs text-slate-500">Hanya untuk tampilan Anda. Dokumen cetak dan PDF selalu memakai tema terang.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {THEMES.map((t) => (
            <button key={t.key} onClick={() => set({ theme: t.key })}
              className={`overflow-hidden rounded-xl border text-left ${a.theme === t.key ? 'border-brand ring-2 ring-brand/30' : 'border-slate-200 hover:border-slate-400'}`}>
              <div className={`h-16 ${t.preview}`}><div className="flex h-full gap-2 p-3"><div className="w-8 rounded bg-[#0B2A72]" /><div className="flex-1 rounded bg-white/70" /></div></div>
              <div className="flex items-center gap-2 p-3 text-sm font-semibold"><t.icon size={15} />{t.label}</div>
            </button>
          ))}
        </div>
      </div>
      <div>
        <h2 className="mb-3 font-semibold">Ukuran teks</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {opt('size', 'small', 'Kecil', 'Lebih banyak data di layar')}
          {opt('size', 'normal', 'Normal', 'Bawaan')}
          {opt('size', 'large', 'Besar', 'Lebih mudah dibaca')}
        </div>
      </div>
      <div>
        <h2 className="mb-3 font-semibold">Kerapatan tabel</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {opt('density', 'normal', 'Normal', 'Baris lega')}
          {opt('density', 'compact', 'Rapat', 'Lebih banyak baris terlihat')}
        </div>
      </div>
      {saved && <p className="text-xs text-slate-500">Tersimpan di akun Anda, ikut terbawa saat login di perangkat lain.</p>}
    </div>
  )
}
