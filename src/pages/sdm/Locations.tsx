import { useCallback, useEffect, useState } from 'react'
import { Crosshair, MapPin, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Empty, ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg } from '../../lib/format'
import { parseLatLng, type HrLocation } from '../../lib/hr'

type Draft = { id?: string; name: string; coords: string; radius_m: string; is_active: boolean }
const BLANK: Draft = { name: '', coords: '', radius_m: '100', is_active: true }

export function myPosition() {
  return new Promise<{ lat: number; lng: number; accuracy: number } | null>((ok) => {
    if (!navigator.geolocation) return ok(null)
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => ok(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  })
}

export function LocationsModal({ open, onClose, geofenceOn }: { open: boolean; onClose: () => void; geofenceOn: boolean }) {
  const [rows, setRows] = useState<HrLocation[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('hr_locations').select('*').order('name')
    if (error) setError(errMsg(error)); else setRows((data as HrLocation[]) ?? [])
  }, [])
  useEffect(() => { if (open) { load(); setDraft(null); setError(null) } }, [open, load])

  const here = async () => {
    setBusy(true)
    const p = await myPosition()
    setBusy(false)
    if (!p) return setError('Lokasi tidak terbaca. Izinkan akses lokasi di browser.')
    setError(p.accuracy > 100 ? `Akurasi GPS perangkat ini ±${Math.round(p.accuracy)} m. Untuk titik yang tepat, tempel tautan Google Maps kantor.` : null)
    setDraft((d) => d && { ...d, coords: `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` })
  }
  const save = async () => {
    if (!draft) return
    const c = parseLatLng(draft.coords)
    if (!draft.name.trim()) return setError('Isi nama lokasi.')
    if (!c) return setError('Koordinat tidak terbaca. Tempel tautan Google Maps (yang memuat angka koordinat) atau tulis seperti -6.200000, 106.816666.')
    const radius = Number(draft.radius_m)
    if (!(radius >= 20 && radius <= 5000)) return setError('Radius 20 sampai 5000 meter.')
    setBusy(true)
    const row = { name: draft.name.trim(), lat: c.lat, lng: c.lng, radius_m: Math.round(radius), is_active: draft.is_active }
    const { error } = draft.id ? await supabase.from('hr_locations').update(row).eq('id', draft.id) : await supabase.from('hr_locations').insert(row)
    setBusy(false)
    if (error) return setError(errMsg(error))
    setDraft(null); setError(null); load()
  }
  const remove = async (l: HrLocation) => {
    if (!confirm(`Hapus lokasi "${l.name}"?`)) return
    const { error } = await supabase.from('hr_locations').delete().eq('id', l.id)
    if (error) setError(errMsg(error)); else load()
  }
  const active = rows.filter((r) => r.is_active).length

  return (
    <Modal title="Lokasi absen" open={open} onClose={onClose} wide>
      <p className="mb-4 text-sm text-slate-600">
        Karyawan hanya bisa absen masuk/pulang sendiri bila berada di dalam radius salah satu lokasi aktif.
        Karyawan bertanda "Boleh absen di luar lokasi kantor" (SDM → Karyawan → Pekerjaan) dan absen yang Anda catat di halaman ini tidak dibatasi.
      </p>
      {!geofenceOn && <div className="mb-3 rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Pembatasan lokasi sedang dimatikan di Payroll → Pengaturan (Absen hanya di lokasi kantor = 0). Lokasi tetap dicatat.</div>}
      {geofenceOn && active === 0 && <div className="mb-3 rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Belum ada lokasi aktif, jadi absen belum dibatasi.</div>}
      <ErrorBox error={error} />
      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100">
        {rows.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <MapPin size={18} className={l.is_active ? 'text-brand' : 'text-slate-300'} />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{l.name}{!l.is_active && <span className="ml-2 text-xs font-normal text-slate-400">nonaktif</span>}</div>
              <div className="text-xs text-slate-500">Radius {l.radius_m} m · <a className="text-brand hover:underline" href={`https://maps.google.com/?q=${l.lat},${l.lng}`} target="_blank" rel="noreferrer">{Number(l.lat).toFixed(6)}, {Number(l.lng).toFixed(6)}</a></div>
            </div>
            <button className="btn btn-ghost px-2.5" aria-label="Ubah" onClick={() => setDraft({ id: l.id, name: l.name, coords: `${l.lat}, ${l.lng}`, radius_m: String(l.radius_m), is_active: l.is_active })}><Pencil size={15} /></button>
            <button className="btn btn-ghost px-2.5 text-rose-600" aria-label="Hapus" onClick={() => remove(l)}><Trash2 size={15} /></button>
          </div>
        ))}
        {rows.length === 0 && <Empty>Belum ada lokasi kantor.</Empty>}
      </div>

      {draft ? (
        <div className="mt-4 rounded-2xl bg-slate-50 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nama lokasi"><input className="input" value={draft.name} placeholder="Kantor Pusat" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="Radius (meter)"><input className="input" type="number" min="20" max="5000" step="10" value={draft.radius_m} onChange={(e) => setDraft({ ...draft, radius_m: e.target.value })} /></Field>
            <Field label="Koordinat atau tautan Google Maps" className="sm:col-span-2">
              <div className="flex gap-2">
                <input className="input" value={draft.coords} placeholder="-6.200000, 106.816666  atau  https://www.google.com/maps/@-6.2,106.81,17z" onChange={(e) => setDraft({ ...draft, coords: e.target.value })} />
                <button type="button" className="btn btn-ghost shrink-0" disabled={busy} onClick={here}><Crosshair size={15} />Posisi saya</button>
              </div>
            </Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />Aktif</label>
          </div>
          <p className="mt-2 text-xs text-slate-500">Di Google Maps: tekan lama titik kantor, salin angka koordinatnya, lalu tempel di sini. Radius 100–150 m cocok untuk satu gedung; GPS di dalam ruangan bisa meleset 20–50 m.</p>
          <div className="mt-3 flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={() => { setDraft(null); setError(null) }}>Batal</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>Simpan lokasi</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-primary mt-4" onClick={() => setDraft({ ...BLANK })}><Plus size={16} />Tambah lokasi</button>
      )}
    </Modal>
  )
}
