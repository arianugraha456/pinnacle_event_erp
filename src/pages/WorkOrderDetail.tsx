import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, ExternalLink, Printer, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { DocFlow } from '../components/DocFlow'
import { useAuth, can } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, PageHeader } from '../components/ui'
import { TeamPicker } from '../components/TeamPicker'
import { saveWoTeam } from '../lib/team'
import { openPreview, PrintDoc, PrintItems, PrintNote, PrintSignatures } from '../components/PrintDoc'
import { angka, errMsg, rupiah, tanggal, WO_STAGES, woStageLabel } from '../lib/format'
import { isLate, STAGE_CLS } from './WorkOrders'
import { waitReason } from '../components/DpEditor'
import type { Staff } from '../lib/capacity'
import type { Contact, Item, MaterialUsage, Product, SalesOrder, WorkOrder } from '../lib/types'
import SearchSelect from '../components/SearchSelect'

interface StageLog { id: string; from_stage: string | null; to_stage: string; changed_at: string; note?: string | null; app_users?: { full_name: string } | null }

export default function WorkOrderDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const [wo, setWo] = useState<WorkOrder | null>(null)
  const [so, setSo] = useState<SalesOrder | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [usage, setUsage] = useState<MaterialUsage[]>([])
  const [logs, setLogs] = useState<StageLog[]>([])
  const [materials, setMaterials] = useState<Product[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [hppView, setHppView] = useState<{ material_cost: number; maklun_cost: number; goods_cost: number; total_hpp: number } | null>(null)
  const [form, setForm] = useState({ target_date: '', notes: '', drive_link: '' })
  const [use, setUse] = useState({ product_id: '', qty: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [qc, setQc] = useState({ qty: false, spec: false, pack: false, note: '' })
  const editable = can(user, 'work-order', 2)

  const load = useCallback(async () => {
    // the work order with its order, customer and items, plus usage and history, in one round trip
    const [{ data }, { data: u }, { data: l }] = await Promise.all([
      supabase.from('work_orders').select('*, app_users!assigned_to(full_name), work_order_staff(staff_id), sales_orders(*, contacts(*), sales_order_items(*))').eq('id', id!).single(),
      supabase.from('wo_material_usage').select('*, products(name, sku, uom)').eq('work_order_id', id!).order('recorded_at'),
      supabase.from('wo_stage_logs').select('*, app_users(full_name)').eq('work_order_id', id!).order('changed_at'),
    ])
    if (!data) return
    const { sales_orders: so, ...w } = data as WorkOrder & { sales_orders: SalesOrder & { contacts: Contact; sales_order_items: Item[] } }
    const { contacts: c, sales_order_items: its, ...s } = so
    supabase.from('v_sales_order_hpp').select('material_cost, maklun_cost, goods_cost, total_hpp').eq('sales_order_id', s.id).maybeSingle()
      .then(({ data: h }) => setHppView(h as typeof hppView))
    setSo(s as SalesOrder)
    setContact(c)
    setItems([...(its ?? [])].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))) // same order as .order('id')
    setUsage((u as MaterialUsage[]) ?? [])
    setLogs((l as StageLog[]) ?? [])
    setForm({ target_date: w.target_date ?? '', notes: w.notes ?? '', drive_link: w.drive_link ?? '' })
    setWo(w)
  }, [id])

  const loadMaterials = useCallback(() => {
    supabase.from('products').select('*').eq('product_type', 'raw_material').order('name').then(({ data }) => setMaterials((data as Product[]) ?? []))
  }, [])

  useEffect(() => {
    load()
    loadMaterials()
    supabase.from('production_staff').select('*').order('name').then(({ data }) => setStaff((data as Staff[]) ?? []))
  }, [load, loadMaterials])

  if (!wo || !so) return <div className="text-sm text-slate-400">Memuat…</div>

  const idx = WO_STAGES.findIndex((s) => s.key === wo.stage)
  const next = WO_STAGES[idx + 1]
  const prev = WO_STAGES[idx - 1]
  const material = usage.reduce((a, u) => a + Number(u.line_cost), 0)
  const maklun = Number(hppView?.maklun_cost ?? 0) + Number(hppView?.goods_cost ?? 0)
  const hpp = material + maklun
  const revenue = Number(so.total)
  const margin = revenue - hpp
  // Siap Produksi starts when the WO is made; older WOs may have no log row for it
  const enteredAt = (stage: string) => logs.filter((l) => l.to_stage === stage).at(-1)
    ?? (stage === 'persiapan' ? { id: 'created', from_stage: null, to_stage: stage, changed_at: wo.created_at, app_users: (wo as { app_users?: { full_name: string } | null }).app_users ?? null } : undefined)
  const waiting = waitReason(so)
  // Produk Jadi is reached only through a passed QC; the Owner/production cannot click past QC
  const nextBtn = next && next.key !== 'selesai' && !(waiting && wo.stage === 'persiapan') ? next : null
  const prevBtn = prev && wo.stage !== 'selesai' ? prev : null

  const run = async (fn: () => PromiseLike<{ error: unknown }>) => {
    setBusy(true)
    setError(null)
    const { error } = await fn()
    if (error) setError(errMsg(error))
    await Promise.all([load(), loadMaterials()])
    setBusy(false)
  }

  const recordQc = (pass: boolean) => run(async () => {
    const r = await supabase.rpc('record_wo_qc', { p_wo: wo.id, p_qty_ok: qc.qty, p_spec_ok: qc.spec, p_packing_done: qc.pack, p_pass: pass, p_note: qc.note || null })
    if (!r.error) setQc({ qty: false, spec: false, pack: false, note: '' })
    return r
  })
  const moveStage = (stage: string) => run(() => supabase.from('work_orders').update({ stage }).eq('id', wo.id))
  const saveInfo = () => run(() => supabase.from('work_orders').update({
    target_date: form.target_date || null, notes: form.notes || null, drive_link: form.drive_link || null,
  }).eq('id', wo.id))
  const team = (wo.work_order_staff ?? []).map((x) => x.staff_id)
  const saveTeam = (ids: string[]) => run(async () => ({ error: await saveWoTeam(wo.id, team, ids) }))
  const addUsage = () => run(async () => {
    const r = await supabase.from('wo_material_usage').insert({ work_order_id: wo.id, product_id: use.product_id, qty_used: Number(use.qty), unit_cost: 0, line_cost: 0 })
    if (!r.error) setUse({ product_id: '', qty: '' })
    return r
  })
  const removeUsage = (u: MaterialUsage) => run(() => supabase.from('wo_material_usage').delete().eq('id', u.id))
  const selected = materials.find((m) => m.id === use.product_id)

  return (
    <div>
      <PageHeader
        title={wo.wo_number}
        subtitle={`${contact?.organization_name || contact?.name || ''} · ${so.so_number}`}
        actions={<>
          {waiting && wo.stage === 'persiapan'
            ? <Badge cls="bg-amber-100 text-amber-900 self-center">Menunggu Izin Produksi · {waiting}</Badge>
            : <Badge cls={`${STAGE_CLS[wo.stage]} self-center`}>{woStageLabel(wo.stage)}</Badge>}
          {isLate(wo) && <Badge cls="bg-night text-lime self-center">Terlambat</Badge>}
          <button className="btn btn-ghost" onClick={openPreview}><Printer size={16} />Pratinjau SPK</button>
          {editable && prevBtn && <button className="btn btn-ghost" disabled={busy} onClick={() => moveStage(prevBtn.key)}><ArrowLeft size={16} />{prevBtn.label}</button>}
          {editable && nextBtn && (
            <button className="btn btn-primary" disabled={busy} onClick={() => moveStage(nextBtn.key)}>
              {wo.stage === 'persiapan' ? <>Mulai Produksi<ArrowRight size={16} /></> : <>Lanjut ke {nextBtn.label}<ArrowRight size={16} /></>}
            </button>
          )}
        </>}
      />
      <ErrorBox error={error} />
      <DocFlow soId={so.id} current={wo.id} version={wo} />
      {waiting && wo.stage === 'persiapan' && (
        <div className="no-print mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <b>Menunggu Izin Produksi · {waiting}.</b>{' '}
          {waiting === 'Menunggu DP'
            ? 'Produksi dimulai setelah DP sesuai kesepakatan terverifikasi. Bila perlu mulai lebih dulu, Sales bisa mengajukan "Produksi tanpa menunggu DP" di halaman Sales Order untuk diputuskan Owner.'
            : 'Permohonan produksi tanpa menunggu DP sedang menunggu keputusan Owner.'}{' '}
          <Link className="font-semibold underline" to={`/sales-order/${so.id}`}>Buka Sales Order</Link>
        </div>
      )}
      {wo.stage === 'qc' && (
        <div className="card no-print mb-6 p-6">
          <h2 className="mb-1 font-semibold">QC & Packing</h2>
          <p className="mb-4 text-xs text-slate-500">Produk Jadi = jumlah sesuai, spesifikasi sesuai, QC lolos, dan packing selesai. Bila tidak lolos, WO kembali ke Produksi untuk diperbaiki lalu di-QC ulang.{wo.qc_fail_count ? ` Sudah ${wo.qc_fail_count}× tidak lolos.` : ''}</p>
          {wo.qc_note && wo.qc_fail_count ? <p className="mb-3 rounded-lg bg-slate-50 p-3 text-sm">Temuan QC terakhir: {wo.qc_note}</p> : null}
          {editable ? (
            <div className="space-y-3">
              <div className="grid gap-2 md:grid-cols-3">
                {([['qty', 'Jumlah sesuai pesanan'], ['spec', 'Spesifikasi & desain sesuai'], ['pack', 'Packing selesai']] as const).map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm">
                    <input type="checkbox" checked={qc[k]} onChange={(e) => setQc({ ...qc, [k]: e.target.checked })} />{l}
                  </label>
                ))}
              </div>
              <Field label="Catatan QC (wajib bila tidak lolos)">
                <textarea className="input" rows={2} value={qc.note} onChange={(e) => setQc({ ...qc, note: e.target.value })} placeholder="mis. 5 pcs warna tali tidak sesuai" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-lime" disabled={busy || !(qc.qty && qc.spec && qc.pack)} onClick={() => recordQc(true)}><Check size={16} />QC lolos · Produk Jadi</button>
                <button className="btn btn-danger" disabled={busy || !qc.note.trim()} onClick={() => recordQc(false)}>QC tidak lolos · perbaiki produksi</button>
              </div>
            </div>
          ) : <p className="text-sm text-slate-500">Menunggu tim produksi mengisi hasil QC.</p>}
        </div>
      )}

      {/* stepper */}
      <div className="card no-print mb-6 p-6">
        <ol className="grid grid-cols-2 gap-x-2 gap-y-4 md:grid-cols-4">
          {WO_STAGES.map((s, i) => {
            const done = i < idx || wo.stage === 'selesai'
            const current = i === idx && wo.stage !== 'selesai'
            const log = enteredAt(s.key)
            return (
              <li key={s.key} className="relative">
                <div className={`h-1.5 rounded-full ${done ? 'bg-lime' : current ? 'bg-brand' : 'bg-slate-100'}`} />
                <div className="mt-3 flex items-center gap-2">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${done ? 'bg-lime text-ink' : current ? 'bg-brand text-white' : 'bg-slate-100 text-slate-500'}`}>
                    {done ? <Check size={14} /> : i + 1}
                  </span>
                  <span className={`text-sm font-semibold ${current ? 'text-brand' : ''}`}>{s.label}</span>
                </div>
                <div className="mt-1 pl-8 text-xs text-slate-500">
                  {log ? <>{tanggal(log.changed_at)}{log.app_users?.full_name ? ` · ${log.app_users.full_name}` : ''}</> : s.hint}
                </div>
              </li>
            )
          })}
        </ol>
      </div>

      <div className="grid gap-6 wide:grid-cols-3">
        <div className="space-y-6 wide:col-span-2">
          <div className="card print-area p-6">
            <h2 className="mb-4 font-semibold">Yang harus diproduksi</h2>
            <table className="w-full">
              <thead className="bg-slate-50"><tr><th className="th">Deskripsi</th><th className="th text-right">Qty</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => <tr key={it.id}><td className="td">{it.description}</td><td className="td text-right font-semibold">{angka(it.qty)}</td></tr>)}
              </tbody>
            </table>
            <div className="mt-4 grid gap-4 text-sm md:grid-cols-3">
              <div><div className="label">Tanggal event</div>{tanggal(so.event_date)}</div>
              <div><div className="label">Target selesai</div>{tanggal(wo.target_date)}</div>
              <div><div className="label">Desain</div>{wo.drive_link ? <a className="inline-flex items-center gap-1 text-brand" href={wo.drive_link} target="_blank" rel="noreferrer">Buka Google Drive <ExternalLink size={13} /></a> : '-'}</div>
            </div>
            {wo.notes && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm">{wo.notes}</p>}
          </div>

          <div className="card no-print p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">Pemakaian bahan baku</h2>
              <span className="text-xs text-slate-500">Mengurangi stok otomatis dan menjadi HPP</span>
            </div>
            <table className="w-full">
              <thead className="bg-slate-50"><tr>
                <th className="th">Bahan</th><th className="th text-right">Qty</th><th className="th text-right">Harga pokok</th><th className="th text-right">Biaya</th>{editable && <th className="th w-10" />}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {usage.map((u) => (
                  <tr key={u.id}>
                    <td className="td">{u.products?.name} <span className="text-xs text-slate-400">{u.products?.sku}</span></td>
                    <td className="td text-right">{angka(u.qty_used)} {u.products?.uom}</td>
                    <td className="td text-right">{rupiah(u.unit_cost)}</td>
                    <td className="td text-right font-semibold">{rupiah(u.line_cost)}</td>
                    {editable && <td className="td text-center"><button className="text-slate-400 hover:text-ink" aria-label="Hapus" disabled={busy} onClick={() => removeUsage(u)}><Trash2 size={15} /></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {usage.length === 0 && <Empty>Belum ada bahan yang dicatat.</Empty>}
            {editable && (
              <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl bg-slate-50 p-4">
                <Field label="Bahan baku" className="min-w-56 flex-1">
                  <SearchSelect value={use.product_id} onChange={(v) => setUse({ ...use, product_id: v })} placeholder="Cari bahan…"
                    options={materials.map((m) => ({ value: m.id, label: m.name, hint: `${m.sku} · stok ${angka(m.current_stock)} ${m.uom}` }))} />
                </Field>
                <Field label={`Qty${selected ? ` (${selected.uom})` : ''}`} className="w-32">
                  <input className="input" type="number" min="0" step="any" value={use.qty} onChange={(e) => setUse({ ...use, qty: e.target.value })} />
                </Field>
                <button className="btn btn-primary" disabled={busy || !use.product_id || !Number(use.qty)} onClick={addUsage}>Catat</button>
                {materials.length === 0 && <p className="w-full text-xs text-slate-500">Belum ada produk bertipe bahan baku. Tambahkan di menu Produk & Stok.</p>}
              </div>
            )}
          </div>
        </div>

        <div className="no-print space-y-6">
          <div className="card p-6">
            <h2 className="mb-4 font-semibold">HPP & margin</h2>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Nilai SO</span><span>{rupiah(revenue)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Bahan baku (WO ini)</span><span>{rupiah(material)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Maklun / barang jadi</span><span>{rupiah(maklun)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Total HPP</span><span>{rupiah(hpp)}</span></div>
              <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold"><span>Margin kotor</span><span>{rupiah(margin)}</span></div>
              <div className="flex justify-between text-xs text-slate-500"><span>Margin %</span><span>{revenue ? angka((margin / revenue) * 100) : 0}%</span></div>
            </div>
            <Link to={`/sales-order/${so.id}`} className="mt-4 inline-block text-sm text-brand">Lihat Sales Order →</Link>
          </div>

          <div className="card p-6">
            <h2 className="mb-4 font-semibold">Info WO</h2>
            <div className="space-y-3">
              <Field label="Target selesai">
                <input className="input" type="date" disabled={!editable} value={form.target_date} onChange={(e) => setForm({ ...form, target_date: e.target.value })} />
              </Field>
              <Field label="Tim produksi">
                <TeamPicker staff={staff} value={team} disabled={!editable || busy} onChange={saveTeam} />
              </Field>
              <Field label="Link desain (Google Drive)">
                <input className="input" type="url" disabled={!editable} value={form.drive_link} onChange={(e) => setForm({ ...form, drive_link: e.target.value })} />
              </Field>
              <Field label="Catatan produksi">
                <textarea className="input" rows={3} disabled={!editable} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
              {editable && <button className="btn btn-ghost w-full" disabled={busy} onClick={saveInfo}>Simpan info</button>}
            </div>
          </div>

          <div className="card p-6">
            <h2 className="mb-4 font-semibold">Riwayat</h2>
            <ol className="space-y-3 border-l-2 border-slate-100 pl-4 text-sm">
              {logs.map((l) => (
                <li key={l.id}>
                  <div className="font-semibold">{l.from_stage ? `${woStageLabel(l.from_stage)} → ${woStageLabel(l.to_stage)}` : 'WO dibuat'}</div>
                  {l.note && <div className="text-xs">{l.note}</div>}
                  <div className="text-xs text-slate-500">{new Date(l.changed_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}{l.app_users?.full_name ? ` · ${l.app_users.full_name}` : ''}</div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      <PrintDoc
        title="SPK Produksi"
        number={wo.wo_number}
        footnote="Surat Perintah Kerja · simpan bersama barang sampai QC selesai."
        parties={[{ label: 'Pesanan', name: contact?.organization_name || contact?.name, lines: [`Sales Order ${so.so_number}`, wo.drive_link ? `Desain: ${wo.drive_link}` : 'Desain: belum ada link'] }]}
        meta={[
          ['Tanggal SPK', tanggal(wo.created_at)],
          ['Target selesai', tanggal(wo.target_date)],
          ['Tanggal event', tanggal(so.event_date)],
          ['Tim produksi', team.map((t) => staff.find((x) => x.id === t)?.name ?? '?').join(', ') || '-'],
          ['Tahap saat ini', woStageLabel(wo.stage)],
        ]}
      >
        <div className="doc-label mb-2">Yang harus diproduksi</div>
        <PrintItems prices={false} rows={items.map((it) => ({ desc: it.description, qty: Number(it.qty), unit: 'pcs' }))}
          extra={{ label: 'QC ✓', render: () => <span className="inline-block h-[4.5mm] w-[4.5mm] rounded-sm border border-ink align-middle" /> }} />

        {usage.length > 0 && (
          <div className="doc-avoid mt-6">
            <div className="doc-label mb-2">Bahan baku yang dipakai</div>
            <PrintItems prices={false} qtyLabel="Dipakai" rows={usage.map((u) => ({ desc: u.products?.name ?? '-', sub: u.products?.sku, qty: Number(u.qty_used), unit: u.products?.uom }))} />
          </div>
        )}

        <div className="doc-avoid mt-6">
          <div className="doc-label mb-2">Checklist tahapan</div>
          <table className="doc-table">
            <thead><tr><th className="w-[9mm]">✓</th><th>Tahap</th><th>Yang dikerjakan</th><th className="w-[30mm]">Tanggal</th><th className="w-[34mm]">Paraf</th></tr></thead>
            <tbody>
              {WO_STAGES.map((st, i) => {
                const log = enteredAt(st.key)
                const done = i <= idx
                return (
                  <tr key={st.key}>
                    <td><span className={`inline-block h-[4.5mm] w-[4.5mm] rounded-sm border border-ink text-center text-[8pt] leading-[4.5mm] ${done ? 'bg-night text-white' : ''}`}>{done ? '✓' : ''}</span></td>
                    <td className="font-semibold">{st.label}</td>
                    <td className="text-slate-600">{st.hint}</td>
                    <td>{log ? tanggal(log.changed_at) : ''}</td>
                    <td />
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-6"><PrintNote title="Catatan produksi" text={wo.notes} /></div>
        <PrintSignatures blocks={[
          { label: 'Dibuat oleh,', name: null, title: 'Admin / Owner' },
          { label: 'Dikerjakan oleh,', name: team.map((t) => staff.find((x) => x.id === t)?.name ?? '?').join(', ') || null, title: 'Tim produksi' },
          { label: 'Diperiksa (QC),', name: null, title: 'Quality control' },
        ]} />
      </PrintDoc>
    </div>
  )
}
