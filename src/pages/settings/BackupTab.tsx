import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, DatabaseBackup, Download } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ErrorBox } from '../../components/ui'
import { angka, errMsg, tanggalJam } from '../../lib/format'
import { backupDue, lastBackupAt } from '../../lib/backup'
import DataReset from './DataReset'

// Owner: download all business data as one JSON file, to keep in Google Drive or on a laptop.
// The free Supabase plan keeps no downloadable backups, so this is the safety net.
const PAGE = 1000

interface TableInfo { table_name: string; row_count: number }

export default function BackupTab() {
  const [tables, setTables] = useState<TableInfo[] | null>(null)
  const [last, setLast] = useState<Date | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number; table: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  const load = async () => {
    const { data, error } = await supabase.rpc('backup_tables')
    if (error) setError(errMsg(error))
    else setTables((data ?? []) as TableInfo[])
    setLast(await lastBackupAt())
  }
  useEffect(() => { load() }, [])

  const totalRows = (tables ?? []).reduce((a, t) => a + Number(t.row_count), 0)

  const run = async () => {
    if (!tables) return
    setError(null); setOk(null)
    const out: Record<string, unknown[]> = {}
    let done = 0
    try {
      for (const t of tables) {
        const rows: unknown[] = []
        for (let off = 0; ; off += PAGE) {
          setProgress({ done, total: totalRows, table: t.table_name })
          const { data, error } = await supabase.rpc('backup_table', { p_table: t.table_name, p_offset: off, p_limit: PAGE })
          if (error) throw error
          const page = (data ?? []) as unknown[]
          rows.push(...page)
          done += page.length
          if (page.length < PAGE) break
        }
        out[t.table_name] = rows
      }
      const now = new Date()
      const file = {
        app: 'Pinnacle Event ERP',
        format: 1,
        created_at: now.toISOString(),
        counts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])),
        tables: out,
      }
      const blob = new Blob([JSON.stringify(file)], { type: 'application/json' })
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `backup-erp-${day}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10000)
      await supabase.rpc('backup_mark')
      setOk(`Backup selesai: ${angka(done)} baris dari ${tables.length} tabel (${blob.size < 1048576 ? `${Math.max(1, Math.round(blob.size / 1024))} KB` : `${(blob.size / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`}). Simpan file ${a.download} ke Google Drive.`)
      setLast(await lastBackupAt())
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setProgress(null)
    }
  }

  const due = backupDue(last)
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <div className="space-y-4">
      <div className="card p-5 text-sm">
        <div className="mb-1 flex items-center gap-2 text-base font-semibold"><DatabaseBackup size={18} /> Backup Data</div>
        <p className="text-slate-600">
          Unduh seluruh data ERP (kontak, Opportunity, quotation, invoice, jurnal, kas, stok, pengguna, dan lainnya) menjadi satu file.
          Lakukan <b>minimal sebulan sekali</b> dan simpan filenya di Google Drive atau laptop. Paket database gratis tidak menyimpan backup yang bisa diunduh,
          jadi file inilah cadangan Anda bila terjadi masalah.
        </p>

        <div className={`mt-4 flex items-start gap-2 rounded-xl p-3 ${due ? 'bg-amber-50 text-amber-900' : 'bg-lime/30 text-ink'}`}>
          {due ? <AlertTriangle size={18} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={18} className="mt-0.5 shrink-0" />}
          <div>
            {last ? <>Backup terakhir: <b>{tanggalJam(last.toISOString())}</b>.</> : <>Belum pernah membuat backup.</>}
            {due && <> Sudah waktunya membuat backup baru.</>}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button className="btn btn-primary" onClick={run} disabled={!tables || !!progress}>
            <Download size={16} /> {progress ? 'Menyiapkan backup…' : 'Unduh backup sekarang'}
          </button>
          {tables && <span className="text-xs text-slate-500">{tables.length} tabel · {angka(totalRows)} baris</span>}
        </div>

        {progress && (
          <div className="mt-3">
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand transition-all" style={{ width: `${pct}%` }} /></div>
            <div className="mt-1 text-xs text-slate-500">{pct}% · {progress.table}</div>
          </div>
        )}
        {ok && <div className="mt-3 rounded-xl bg-lime/30 p-3 text-ink">{ok}</div>}
        <div className="mt-3"><ErrorBox error={error} /></div>
      </div>

      <div className="card p-5 text-sm text-slate-600">
        <div className="mb-1 font-semibold text-ink">Catatan</div>
        <ul className="list-disc space-y-1 pl-5">
          <li>File backup berisi data penting perusahaan. Simpan di tempat aman dan jangan dibagikan sembarangan.</li>
          <li>File unggahan (lampiran dokumen, gambar) tidak ikut di file ini.</li>
          <li>Password dan kunci rahasia sistem sengaja tidak ikut.</li>
          <li>Untuk mengembalikan data dari backup, hubungi developer dan kirimkan filenya.</li>
        </ul>
      </div>

      {tables && tables.length > 0 && (
        <details className="card p-5 text-sm">
          <summary className="cursor-pointer font-semibold">Isi backup ({tables.length} tabel)</summary>
          <div className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {tables.map((t) => (
              <div key={t.table_name} className="flex justify-between border-b border-slate-100 py-1">
                <span className="font-mono text-xs">{t.table_name}</span><span className="text-xs text-slate-500">{angka(t.row_count)}</span>
              </div>
            ))}
          </div>
        </details>
      )}

      <DataReset lastBackup={last} />
    </div>
  )
}
