import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ErrorBox } from '../../components/ui'
import { Logo } from '../../components/Logo'
import { loadCompany } from '../../components/PrintDoc'
import { errMsg } from '../../lib/format'

const MAX_W = 600, MAX_H = 200

// read an image file, scale it down, and (optionally) turn a black background transparent
async function prepare(file: File, dropBlack: boolean): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('File bukan gambar yang bisa dibaca')); i.src = url })
    const k = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight)
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0, w, h)
    if (dropBlack) {
      const d = g.getImageData(0, 0, w, h); const px = d.data
      for (let i = 0; i < px.length; i += 4) {
        const m = Math.max(px[i], px[i + 1], px[i + 2])
        // near black becomes transparent; dark edge pixels fade so the outline stays smooth
        const a = m <= 30 ? 0 : m >= 90 ? 255 : Math.round(((m - 30) / 60) * 255)
        px[i + 3] = Math.min(px[i + 3], a)
      }
      g.putImageData(d, 0, 0)
    }
    return c.toDataURL('image/png')
  } finally { URL.revokeObjectURL(url) }
}

export function SidebarLogoCard({ owner }: { owner: boolean }) {
  const [current, setCurrent] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dropBlack, setDropBlack] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => { loadCompany().then((c) => setCurrent(c?.sidebar_logo ?? null)) }, [])
  useEffect(() => {
    if (!file) return
    setError(null)
    prepare(file, dropBlack).then(setDraft, (e) => setError(errMsg(e)))
  }, [file, dropBlack])

  const store = async (v: string | null) => {
    setBusy(true); setError(null)
    const { error } = await supabase.from('company_profile').update({ sidebar_logo: v, updated_at: new Date().toISOString() }).eq('id', true)
    setBusy(false)
    if (error) return setError(errMsg(error))
    await loadCompany(true)
    setCurrent(v); setDraft(null); setFile(null); setSaved(true)
    // the sidebar reads the logo once; reload so it shows at once
    setTimeout(() => window.location.reload(), 400)
  }

  const shown = draft ?? current
  return (
    <div className="card mt-6 space-y-4 p-6">
      <div>
        <h2 className="font-semibold">Logo sidebar</h2>
        <p className="text-sm text-slate-500">Logo di bagian atas menu kiri. Pakai logo horizontal berwarna putih. PNG, JPG atau SVG; otomatis dikecilkan.</p>
      </div>
      <ErrorBox error={error} />
      <div className="flex flex-wrap items-center gap-6">
        <div className="sidebar-gradient flex h-[88px] w-[224px] flex-none items-center justify-center px-5">
          {shown ? <img src={shown} alt="Pratinjau logo" className="max-h-[52px] max-w-full object-contain" /> : <Logo variant="horizontal" className="h-[44px] text-white" />}
        </div>
        <div className="space-y-2 text-sm">
          <div className="text-slate-500">{draft ? 'Pratinjau logo baru (belum disimpan)' : current ? 'Logo yang dipakai sekarang' : 'Logo bawaan Pinnacle Event'}</div>
          {owner && (
            <>
              <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" disabled={busy}
                onChange={(e) => { setSaved(false); setFile(e.target.files?.[0] ?? null) }} className="block text-sm" />
              <label className="flex items-center gap-2"><input type="checkbox" checked={dropBlack} onChange={(e) => setDropBlack(e.target.checked)} />Hilangkan latar hitam (jadi transparan)</label>
              <div className="flex flex-wrap gap-2">
                {draft && <button className="btn btn-primary" disabled={busy} onClick={() => store(draft)}>Simpan logo</button>}
                {draft && <button className="btn btn-ghost" disabled={busy} onClick={() => { setDraft(null); setFile(null) }}>Batal</button>}
                {!draft && current && <button className="btn btn-ghost" disabled={busy} onClick={() => store(null)}>Kembalikan logo bawaan</button>}
                {saved && <span className="self-center text-slate-500">Tersimpan ✓</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
