import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ErrorBox } from '../../components/ui'
import { errMsg } from '../../lib/format'

const DOCS: [string, string][] = [['QT', 'Quotation'], ['SO', 'Sales Order'], ['INV-DP', 'Invoice DP'], ['INV-PL', 'Invoice Pelunasan'], ['PO', 'Purchase Order'], ['WO', 'Work Order (SPK)']]
const RESET: [string, string][] = [['month', 'Tiap bulan'], ['year', 'Tiap tahun'], ['never', 'Tidak pernah']]

interface Row { doc: string; code: string; format: string; digits: number; reset: string; next: string; was: string }

const example = (r: Row) => {
  const d = new Date(), y = String(d.getFullYear())
  const parts: Record<string, string> = { KODE: r.code, TAHUN: y, TH: y.slice(2), BULAN: String(d.getMonth() + 1).padStart(2, '0'), NO: (r.next || '1').padStart(r.digits, '0') }
  return r.format.replace(/\{(KODE|TAHUN|TH|BULAN|NO)\}/g, (_m, k: string) => parts[k])
}

export default function NumberingTab() {
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const load = async () => {
    const [a, b] = await Promise.all([supabase.from('doc_numbering').select('*'), supabase.rpc('doc_next_numbers')])
    if (a.error || b.error) return setError(errMsg(a.error ?? b.error))
    const next = new Map(((b.data ?? []) as { doc: string; next: number }[]).map((x) => [x.doc, String(x.next)]))
    setRows(DOCS.map(([doc]) => {
      const r = (a.data as Row[]).find((x) => x.doc === doc)!
      return { ...r, next: next.get(doc) ?? '1', was: next.get(doc) ?? '1' }
    }))
  }
  useEffect(() => { load() }, [])

  const set = (doc: string, patch: Partial<Row>) => { setSaved(null); setRows((rs) => rs.map((r) => (r.doc === doc ? { ...r, ...patch } : r))) }

  const save = async (r: Row) => {
    setError(null); setSaved(null)
    const { error } = await supabase.from('doc_numbering').update({ code: r.code.trim(), format: r.format.trim(), digits: r.digits, reset: r.reset }).eq('doc', r.doc)
    if (error) return setError(error.code === '23514' ? 'Format tidak sah: harus memuat {NO}; bila nomor diulang tiap tahun sertakan {TAHUN}, tiap bulan sertakan {TAHUN} dan {BULAN}. Kode hanya huruf, angka, dan tanda hubung.' : errMsg(error))
    if (r.next !== r.was) {
      const x = await supabase.rpc('doc_set_next', { p_doc: r.doc, p_next: Number(r.next) })
      if (x.error) return setError(errMsg(x.error))
    }
    await load(); setSaved(r.doc)
  }

  return (
    <div className="space-y-4">
      <div className="card p-5 text-sm text-slate-600">
        Atur bentuk nomor dokumen. Bagian yang bisa dipakai: <b>{'{KODE} {TAHUN} {TH} {BULAN} {NO}'}</b>. Nomor dokumen yang sudah ada tidak berubah, dan nomor yang sudah dipakai akan dilewati.
      </div>
      <ErrorBox error={error} />
      {rows.map((r) => (
        <form key={r.doc} className="card p-5 text-sm" onSubmit={(e) => { e.preventDefault(); save(r) }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <b>{DOCS.find((d) => d[0] === r.doc)![1]}</b>
            <span className="text-slate-500">Contoh berikutnya: <b className="text-ink" data-example={r.doc}>{example(r)}</b></span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-[90px_1fr_80px_140px_120px]">
            <label>Kode<input className="input mt-1 w-full" value={r.code} onChange={(e) => set(r.doc, { code: e.target.value })} /></label>
            <label>Format<input className="input mt-1 w-full" value={r.format} onChange={(e) => set(r.doc, { format: e.target.value })} /></label>
            <label>Digit<input className="input mt-1 w-full" type="number" min={1} max={8} value={r.digits} onChange={(e) => set(r.doc, { digits: Number(e.target.value) })} /></label>
            <label>Mulai lagi<select className="input mt-1 w-full" value={r.reset} onChange={(e) => set(r.doc, { reset: e.target.value })}>{RESET.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Nomor berikutnya<input className="input mt-1 w-full" type="number" min={1} value={r.next} onChange={(e) => set(r.doc, { next: e.target.value })} /></label>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button className="btn btn-primary">Simpan</button>
            {saved === r.doc && <span className="text-slate-500">Tersimpan.</span>}
          </div>
        </form>
      ))}
    </div>
  )
}
