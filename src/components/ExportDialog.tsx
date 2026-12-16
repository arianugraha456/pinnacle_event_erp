import { useState, useSyncExternalStore } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { pickStore, saveExcluded, savedExcluded, type PickRequest } from '../lib/exportPicker'
import { Modal } from './ui'

/** Column chooser shown before every Excel download. Remembers the choice per export. */
export function ExportDialog() {
  const req = useSyncExternalStore(pickStore.subscribe, pickStore.get)
  return req ? <Picker key={req.id} req={req} /> : null
}

function Picker({ req }: { req: PickRequest }) {
  const [sel, setSel] = useState<boolean[]>(() => { const ex = new Set(savedExcluded(req.fileBase)); return req.headers.map((h) => !ex.has(h)) })
  const [withTitle, setWithTitle] = useState(true)
  const [withTotals, setWithTotals] = useState(true)
  const n = sel.filter(Boolean).length
  const all = (v: boolean) => setSel(req.headers.map(() => v))
  const go = () => {
    saveExcluded(req.fileBase, req.headers.filter((_, i) => !sel[i]))
    pickStore.finish({ columns: req.headers.map((_, i) => i).filter((i) => sel[i]), withTitle, withTotals })
  }
  return (
    <Modal title={`Download Excel · ${req.sheet}`} open onClose={() => pickStore.finish(null)} wide>
      <p className="mb-3 text-sm text-slate-500">{req.rows} baris sesuai filter saat ini. Pilih kolom yang ingin diekspor; pilihan ini diingat untuk unduhan berikutnya.</p>
      <div className="mb-3 flex gap-3 text-xs">
        <button className="font-semibold text-brand hover:underline" onClick={() => all(true)}>Pilih semua</button>
        <button className="font-semibold text-brand hover:underline" onClick={() => all(false)}>Kosongkan</button>
        <span className="ml-auto text-slate-500">{n} dari {req.headers.length} kolom</span>
      </div>
      <div className="grid max-h-[50vh] grid-cols-2 gap-x-6 gap-y-1 overflow-y-auto rounded-xl border border-slate-100 p-3 md:grid-cols-3">
        {req.headers.map((h, i) => (
          <label key={h + i} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
            <input type="checkbox" checked={!!sel[i]} onChange={(e) => setSel(sel.map((v, j) => (j === i ? e.target.checked : v)))} />
            {h}
          </label>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-5 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={withTitle} onChange={(e) => setWithTitle(e.target.checked)} />Judul & tanggal unduh di atas tabel</label>
        {req.hasTotals && <label className="flex items-center gap-2"><input type="checkbox" checked={withTotals} onChange={(e) => setWithTotals(e.target.checked)} />Baris TOTAL</label>}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={() => pickStore.finish(null)}>Batal</button>
        <button className="btn btn-primary" disabled={n === 0} onClick={go}><FileSpreadsheet size={16} />Download {n} kolom</button>
      </div>
    </Modal>
  )
}
