import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Pencil, Trash2, Undo2, Wand2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { OwnerOnly } from '../components/Owner'
import { ALL_TIME, inPeriod, type Period } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { allocate, cardStatus, DIRECTION, docLink, loadAllocations, unallocate } from '../lib/cash'
import { errMsg, rupiah, tanggal } from '../lib/format'
import type { Allocation, CashCard } from '../lib/types'

interface Bank { id: string; name: string }
interface Party { id: string; name: string; organization_name: string | null; type: string }
interface Doc { id: string; number: string; contact_id: string | null; party: string; ref: string; date: string | null; outstanding: number }

const today = () => new Date().toISOString().slice(0, 10)
const blank = (dir: 'in' | 'out') => ({ id: '', direction: dir, bank_account_id: '', contact_id: '', trx_date: today(), amount: '', reference: '', description: '' })

export default function CashCards() {
  const [params, setParams] = useSearchParams()
  const [cards, setCards] = useState<CashCard[]>([])
  const [allocs, setAllocs] = useState<Allocation[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [parties, setParties] = useState<Party[]>([])
  const [open, setOpen] = useState({ ar: 0, arN: 0, ap: 0, apN: 0 })
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null)
  const [rec, setRec] = useState<CashCard | null>(null)
  const [q, setQ] = useState('')
  const [dir, setDir] = useState('')
  const [status, setStatus] = useState('')
  const [bank, setBank] = useState('')
  const [period, setPeriod] = useState<Period>(ALL_TIME)
  const [limit, setLimit] = useState(60)
  const [focus, setFocus] = useState<string | null>(null)
  const focusRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    const [{ data: c }, a, inv, po] = await Promise.all([
      supabase.from('v_cash_transactions').select('*').order('trx_date', { ascending: false }).order('created_at', { ascending: false }).limit(3000),
      loadAllocations(),
      supabase.from('invoices').select('amount, amount_paid').neq('status', 'paid'),
      supabase.from('purchase_orders').select('total, amount_paid').eq('status', 'received').is('paid_at', null),
    ])
    setCards(((c as CashCard[]) ?? []).map((x) => ({ ...x, amount: Number(x.amount), allocated: Number(x.allocated), remaining: Number(x.remaining) })))
    setAllocs(a)
    const ar = (inv.data ?? []).reduce((s, i) => s + Number(i.amount) - Number(i.amount_paid), 0)
    const ap = (po.data ?? []).reduce((s, p) => s + Number(p.total) - Number(p.amount_paid), 0)
    setOpen({ ar, arN: inv.data?.length ?? 0, ap, apN: po.data?.length ?? 0 })
  }, [])

  useEffect(() => {
    load()
    supabase.from('bank_accounts').select('id, name').order('created_at').then(({ data }) => setBanks(data ?? []))
    supabase.from('contacts').select('id, name, organization_name, type').order('organization_name').then(({ data }) => setParties((data as Party[]) ?? []))
  }, [load])

  // deep links: ?new=in&contact=..&amount=..  and  ?card=<id>
  useEffect(() => {
    const n = params.get('new'); const card = params.get('card')
    if (n === 'in' || n === 'out') {
      setForm({ ...blank(n), contact_id: params.get('contact') ?? '', amount: params.get('amount') && params.get('amount') !== '0' ? params.get('amount')! : '' })
      setParams({}, { replace: true })
    } else if (card) {
      setFocus(card); setLimit(3000); setParams({}, { replace: true })
    }
  }, [params, setParams])
  useEffect(() => { if (focus && cards.length) setTimeout(() => focusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50) }, [focus, cards.length])
  useEffect(() => { if (form && !form.bank_account_id && banks[0]) setForm((f) => f && ({ ...f, bank_account_id: banks[0].id })) }, [form, banks])

  const party = useCallback((id: string | null) => { const p = parties.find((x) => x.id === id); return p ? p.organization_name || p.name : '' }, [parties])
  const bankName = useCallback((id: string) => banks.find((b) => b.id === id)?.name ?? '-', [banks])
  const byCard = useMemo(() => {
    const m = new Map<string, Allocation[]>()
    for (const a of allocs) m.set(a.cash_transaction_id, [...(m.get(a.cash_transaction_id) ?? []), a])
    return m
  }, [allocs])

  const shown = cards.filter((c) => (!dir || c.direction === dir) && (!status || cardStatus(c).key === status) && (!bank || c.bank_account_id === bank)
    && inPeriod(c.trx_date, period)
    && matches(q, c.trx_number, c.reference, c.description, party(c.contact_id), c.amount, ...(byCard.get(c.id) ?? []).map((a) => a.doc_number)))
  const unIn = cards.filter((c) => c.direction === 'in' && c.remaining > 0)
  const unOut = cards.filter((c) => c.direction === 'out' && c.remaining > 0)

  const save = async () => {
    if (!form) return
    setError(null)
    const row = { direction: form.direction, bank_account_id: form.bank_account_id, contact_id: form.contact_id || null, trx_date: form.trx_date,
      amount: Number(form.amount), reference: form.reference.trim() || null, description: form.description.trim() || null }
    const res = form.id
      ? await supabase.from('cash_transactions').update(row).eq('id', form.id).select().single()
      : await supabase.from('cash_transactions').insert(row).select().single()
    if (res.error) return setError(errMsg(res.error))
    setForm(null)
    await load()
    if (!form.id && res.data) { setFocus(res.data.id); setRec({ ...(res.data as CashCard), allocated: 0, remaining: Number(res.data.amount), allocation_count: 0 }) }
  }
  const remove = async (c: CashCard) => {
    if (!confirm(`Hapus kartu ${c.trx_number} (${rupiah(c.amount)})? Jurnal kartu ini ikut terhapus.`)) return
    const { error } = await supabase.from('cash_transactions').delete().eq('id', c.id)
    if (error) return setError(errMsg(error))
    load()
  }
  const edit = (c: CashCard) => setForm({ id: c.id, direction: c.direction, bank_account_id: c.bank_account_id, contact_id: c.contact_id ?? '', trx_date: c.trx_date,
    amount: String(c.amount), reference: c.reference ?? '', description: c.description ?? '' })

  const partyOptions = parties.filter((p) => !form || (form.direction === 'in' ? p.type !== 'supplier' : p.type !== 'customer'))

  return (
    <OwnerOnly>
      <PageHeader title="Mutasi & Rekonsiliasi"
        subtitle="Setiap uang masuk/keluar dicatat sebagai kartu, lalu direkonsiliasi ke invoice atau PO. Satu kartu bisa untuk beberapa dokumen, dan satu dokumen bisa dibayar dari beberapa kartu."
        actions={<>
          <button className="btn btn-lime" onClick={() => setForm(blank('in'))}><ArrowDownLeft size={16} />Dana Masuk</button>
          <button className="btn btn-primary" onClick={() => setForm(blank('out'))}><ArrowUpRight size={16} />Dana Keluar</button>
        </>} />
      <ErrorBox error={error} />

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {([
          ['Dana masuk belum dialokasikan', unIn.reduce((s, c) => s + c.remaining, 0), `${unIn.length} kartu perlu direkonsiliasi`, () => { setDir('in'); setStatus('') ; setQ('') }],
          ['Dana keluar belum dialokasikan', unOut.reduce((s, c) => s + c.remaining, 0), `${unOut.length} kartu (termasuk uang muka supplier)`, () => { setDir('out'); setStatus(''); setQ('') }],
          ['Piutang belum dibayar', open.ar, `${open.arN} invoice`, null],
          ['Utang supplier belum dibayar', open.ap, `${open.apN} PO sudah diterima`, null],
        ] as const).map(([label, v, sub, onClick]) => {
          const inner = <><div className="text-xs font-semibold text-slate-500">{label}</div><div className="mt-1 text-xl font-semibold">{rupiah(v)}</div><div className="mt-1 text-xs text-slate-500">{sub}</div></>
          return onClick
            ? <button key={label} className="card p-4 text-left transition hover:border-brand" onClick={onClick}>{inner}</button>
            : <Link key={label} to={label.startsWith('Piutang') ? '/invoice' : '/purchase-order'} className="card block p-4 transition hover:border-brand">{inner}</Link>
        })}
      </div>

      <ListToolbar q={q} onQ={setQ} placeholder="Cari no. kartu, referensi, kontak, no. invoice/PO, nominal…" shown={shown.length} total={cards.length}
        onReset={dir || status || bank || period.preset ? () => { setDir(''); setStatus(''); setBank(''); setPeriod(ALL_TIME) } : undefined}
        onExport={() => downloadExcel('mutasi-kas', 'Mutasi', [
          { header: 'No. kartu', value: (c) => c.trx_number, width: 18 },
          { header: 'Arah', value: (c) => DIRECTION[c.direction].label, width: 12 },
          { header: 'Tanggal', value: (c) => c.trx_date, type: 'date' },
          { header: 'Rekening', value: (c) => bankName(c.bank_account_id), width: 18 },
          { header: 'Kontak', value: (c) => party(c.contact_id), width: 26 },
          { header: 'Referensi', value: (c) => c.reference, width: 16 },
          { header: 'Keterangan', value: (c) => c.description, width: 30 },
          { header: 'Nominal', value: (c) => c.amount, type: 'money' },
          { header: 'Teralokasi', value: (c) => c.allocated, type: 'money' },
          { header: 'Sisa', value: (c) => c.remaining, type: 'money' },
          { header: 'Status', value: (c) => cardStatus(c).label, width: 18 },
          { header: 'Dokumen', value: (c) => (byCard.get(c.id) ?? []).map((a) => `${a.doc_number} (${a.amount})`).join(', '), width: 40 },
        ], shown, 'Mutasi Kas & Rekonsiliasi')}>
        <Pick label="Arah" all="Masuk & keluar" value={dir} onChange={setDir} options={[['in', 'Dana masuk'], ['out', 'Dana keluar']]} />
        <Pick label="Status" all="Semua status" value={status} onChange={setStatus} options={[['open', 'Belum dialokasikan'], ['partial', 'Sebagian'], ['done', 'Terekonsiliasi']]} />
        <Pick label="Rekening" all="Semua rekening" value={bank} onChange={setBank} options={banks.map((b) => [b.id, b.name] as const)} />
        <PeriodFilter value={period} onChange={setPeriod} label="Tanggal" />
      </ListToolbar>

      {shown.length === 0 ? <div className="card"><Empty>Belum ada kartu pada filter ini.</Empty></div> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.slice(0, limit).map((c) => {
            const st = cardStatus(c)
            const list = byCard.get(c.id) ?? []
            const pct = c.amount ? Math.min(100, (c.allocated / c.amount) * 100) : 0
            return (
              <div key={c.id} ref={focus === c.id ? focusRef : undefined}
                className={`card flex flex-col p-4 ${focus === c.id ? 'ring-2 ring-brand' : ''} ${c.direction === 'in' ? 'border-l-4 border-l-lime' : 'border-l-4 border-l-night'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${DIRECTION[c.direction].cls}`}>
                        {c.direction === 'in' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}{DIRECTION[c.direction].short}</span>
                      <span className="text-sm font-semibold">{c.trx_number}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{tanggal(c.trx_date)} · {bankName(c.bank_account_id)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-semibold">{rupiah(c.amount)}</div>
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                  </div>
                </div>
                <div className="mt-3 text-sm font-medium">{party(c.contact_id) || <span className="text-slate-400">Tanpa kontak</span>}</div>
                {(c.reference || c.description) && <div className="text-xs text-slate-500">{[c.reference && `Ref ${c.reference}`, c.description].filter(Boolean).join(' · ')}</div>}
                <div className="mt-3">
                  <div className="h-1.5 rounded-full bg-slate-100"><div className={`h-1.5 rounded-full ${c.direction === 'in' ? 'bg-lime' : 'bg-brand'}`} style={{ width: `${pct}%` }} /></div>
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500"><span>Teralokasi {rupiah(c.allocated)}</span><span>Sisa <b className="text-ink">{rupiah(c.remaining)}</b></span></div>
                </div>
                {list.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {list.map((a) => <Link key={a.id} to={docLink(a)} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-ink hover:bg-brand-20" title={rupiah(a.amount)}>{a.doc_number}</Link>)}
                  </div>
                )}
                <div className="mt-auto flex items-center justify-end gap-1 pt-3">
                  <button className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink" title="Ubah" onClick={() => edit(c)}><Pencil size={14} /></button>
                  {c.allocation_count === 0 && <button className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink" title="Hapus" onClick={() => remove(c)}><Trash2 size={14} /></button>}
                  <button className={`btn px-3 py-1.5 text-xs ${c.remaining > 0 ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setRec(c)}><ArrowLeftRight size={13} />{c.remaining > 0 ? 'Rekonsiliasi' : 'Lihat'}</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {shown.length > limit && <div className="mt-4 text-center"><button className="btn btn-ghost" onClick={() => setLimit(limit + 60)}>Tampilkan lebih banyak ({shown.length - limit} lagi)</button></div>}

      <Modal title={form?.id ? 'Ubah kartu' : `Catat ${form ? DIRECTION[form.direction].label : ''}`} open={!!form} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-4">
            {!form.id && (
              <div className="flex gap-2">
                {(['in', 'out'] as const).map((d) => (
                  <button key={d} onClick={() => setForm({ ...form, direction: d, contact_id: '' })}
                    className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${form.direction === d ? 'border-brand ring-2 ring-brand/30' : 'border-slate-200'}`}>{DIRECTION[d].label}</button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Tanggal"><input className="input" type="date" value={form.trx_date} onChange={(e) => setForm({ ...form, trx_date: e.target.value })} /></Field>
              <Field label="Nominal (Rp)"><input className="input" type="number" min="1" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            </div>
            <Field label={form.direction === 'in' ? 'Masuk ke rekening' : 'Keluar dari rekening'}>
              <select className="input" value={form.bank_account_id} onChange={(e) => setForm({ ...form, bank_account_id: e.target.value })}>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label={form.direction === 'in' ? 'Dari customer (opsional)' : 'Ke supplier (opsional)'}>
              <select className="input" value={form.contact_id} onChange={(e) => setForm({ ...form, contact_id: e.target.value })}>
                <option value="">Belum diketahui</option>
                {partyOptions.map((p) => <option key={p.id} value={p.id}>{p.organization_name || p.name}{p.organization_name ? ` · ${p.name}` : ''}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="No. referensi / bukti"><input className="input" placeholder="mis. no. transfer" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
              <Field label="Keterangan"><input className="input" placeholder={form.direction === 'in' ? 'mis. transfer DP BEM' : 'mis. bayar tali lanyard'} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            </div>
            <p className="text-xs text-slate-500">{form.direction === 'in'
              ? 'Dana langsung masuk saldo rekening dan tercatat sebagai "Dana masuk belum dialokasikan" sampai direkonsiliasi ke invoice.'
              : 'Dana langsung keluar dari saldo rekening dan tercatat sebagai "Dana keluar belum dialokasikan" (uang muka) sampai direkonsiliasi ke PO.'}</p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setForm(null)}>Batal</button>
          <button className="btn btn-primary" disabled={!form || !Number(form.amount) || !form.bank_account_id} onClick={save}>{form?.id ? 'Simpan' : 'Simpan & rekonsiliasi'}</button>
        </div>
      </Modal>

      {rec && <ReconcileCard card={cards.find((c) => c.id === rec.id) ?? rec} allocs={byCard.get(rec.id) ?? []} party={party} bankName={bankName}
        onClose={() => setRec(null)} onChanged={load} />}
    </OwnerOnly>
  )
}

function ReconcileCard({ card, allocs, party, bankName, onClose, onChanged }: {
  card: CashCard; allocs: Allocation[]; party: (id: string | null) => string; bankName: (id: string) => string; onClose: () => void; onChanged: () => Promise<void> | void
}) {
  const kind = card.direction === 'in' ? 'invoice' : 'po'
  const [docs, setDocs] = useState<Doc[]>([])
  const [amt, setAmt] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [onlySame, setOnlySame] = useState(!!card.contact_id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (kind === 'invoice') {
      supabase.from('invoices').select('id, invoice_number, invoice_type, amount, amount_paid, due_date, sales_orders(so_number, contact_id)').neq('status', 'paid').order('due_date')
        .then(({ data }) => setDocs(((data ?? []) as unknown as { id: string; invoice_number: string; invoice_type: string; amount: number; amount_paid: number; due_date: string | null; sales_orders: { so_number: string; contact_id: string } | null }[])
          .map((i) => ({ id: i.id, number: i.invoice_number, contact_id: i.sales_orders?.contact_id ?? null, party: party(i.sales_orders?.contact_id ?? null),
            ref: `${i.invoice_type === 'dp' ? 'DP' : 'Pelunasan'} · ${i.sales_orders?.so_number ?? ''}`, date: i.due_date, outstanding: Number(i.amount) - Number(i.amount_paid) }))))
    } else {
      supabase.from('purchase_orders').select('id, po_number, kind, total, amount_paid, received_at, supplier_id, sales_orders(so_number)').eq('status', 'received').is('paid_at', null).order('received_at')
        .then(({ data }) => setDocs(((data ?? []) as unknown as { id: string; po_number: string; kind: string; total: number; amount_paid: number; received_at: string | null; supplier_id: string; sales_orders: { so_number: string } | null }[])
          .map((p) => ({ id: p.id, number: p.po_number, contact_id: p.supplier_id, party: party(p.supplier_id),
            ref: p.kind === 'project' ? `Maklun · ${p.sales_orders?.so_number ?? ''}` : 'Stok', date: p.received_at?.slice(0, 10) ?? null, outstanding: Number(p.total) - Number(p.amount_paid) }))))
    }
  }, [kind, party])

  const chosen = Object.entries(amt).filter(([, v]) => Number(v) > 0)
  const total = chosen.reduce((s, [, v]) => s + Number(v), 0)
  const left = card.remaining - total
  const list = docs.filter((d) => (!onlySame || !card.contact_id || d.contact_id === card.contact_id) && matches(q, d.number, d.party, d.ref))
    .sort((a, b) => Number(b.contact_id === card.contact_id) - Number(a.contact_id === card.contact_id))

  const toggle = (d: Doc) => setAmt((m) => {
    const n = { ...m }
    if (Number(n[d.id]) > 0) delete n[d.id]
    else { const free = card.remaining - Object.entries(n).reduce((s, [, v]) => s + Number(v), 0); if (free > 0) n[d.id] = String(Math.min(d.outstanding, free)) }
    return n
  })
  const auto = () => {
    let free = card.remaining
    const n: Record<string, string> = {}
    for (const d of list) { if (free <= 0) break; const v = Math.min(d.outstanding, free); n[d.id] = String(v); free -= v }
    setAmt(n)
  }
  const save = async () => {
    setBusy(true); setError(null)
    for (const [id, v] of chosen) {
      const { error } = await allocate(kind, card.id, id, Number(v))
      if (error) { setError(`${docs.find((d) => d.id === id)?.number}: ${errMsg(error)}`); break }
    }
    setBusy(false); setAmt({})
    await onChanged()
    onClose()
  }
  const undo = async (a: Allocation) => {
    if (!confirm(`Batalkan rekonsiliasi ke ${a.doc_number} (${rupiah(a.amount)})?`)) return
    const { error } = await unallocate(a)
    if (error) return setError(errMsg(error))
    onChanged()
  }

  return (
    <Modal title={`Rekonsiliasi ${card.trx_number}`} open onClose={onClose} wide>
      <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-4">
        <div><div className="label">{DIRECTION[card.direction].label}</div><div className="font-semibold">{rupiah(card.amount)}</div></div>
        <div><div className="label">Tanggal · rekening</div>{tanggal(card.trx_date)} · {bankName(card.bank_account_id)}</div>
        <div><div className="label">{card.direction === 'in' ? 'Dari' : 'Ke'}</div>{party(card.contact_id) || '-'}</div>
        <div><div className="label">Sisa dana</div><div className={`font-semibold ${left < 0 ? 'text-red-600' : 'text-brand'}`}>{rupiah(left)}</div></div>
      </div>
      <ErrorBox error={error} />
      {allocs.length > 0 && (
        <div className="mb-4">
          <div className="label mb-1">Sudah direkonsiliasi</div>
          {allocs.map((a) => (
            <div key={a.id} className="flex items-center justify-between border-b border-slate-100 py-1.5 text-sm">
              <Link to={docLink(a)} className="font-semibold text-brand">{a.doc_number}</Link>
              <span className="flex items-center gap-2">{rupiah(a.amount)}<button className="text-slate-400 hover:text-ink" title="Batalkan" onClick={() => undo(a)}><Undo2 size={14} /></button></span>
            </div>
          ))}
        </div>
      )}
      {card.remaining > 0 ? (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input className="input max-w-xs py-1.5" placeholder={`Cari ${kind === 'invoice' ? 'invoice, SO, customer' : 'PO, SO, supplier'}…`} value={q} onChange={(e) => setQ(e.target.value)} />
            {card.contact_id && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={onlySame} onChange={(e) => setOnlySame(e.target.checked)} />Hanya {party(card.contact_id)}</label>}
            <button className="btn btn-ghost ml-auto px-3 py-1.5 text-xs" onClick={auto}><Wand2 size={13} />Isi otomatis</button>
          </div>
          <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50"><tr>
                <th className="th w-8" /><th className="th">{kind === 'invoice' ? 'Invoice' : 'PO'}</th><th className="th">{kind === 'invoice' ? 'Customer' : 'Supplier'}</th>
                <th className="th">{kind === 'invoice' ? 'Jatuh tempo' : 'Diterima'}</th><th className="th text-right">Sisa tagihan</th><th className="th w-40 text-right">Direkonsiliasi</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((d) => (
                  <tr key={d.id} className={Number(amt[d.id]) > 0 ? 'bg-brand-20/30' : ''}>
                    <td className="px-3"><input type="checkbox" checked={Number(amt[d.id]) > 0} onChange={() => toggle(d)} /></td>
                    <td className="td"><div className="font-semibold">{d.number}</div><div className="text-xs text-slate-500">{d.ref}</div></td>
                    <td className="td">{d.party}{d.contact_id === card.contact_id && card.contact_id && <span className="ml-1 rounded-full bg-lime px-1.5 text-[10px]">sama</span>}</td>
                    <td className="td whitespace-nowrap">{tanggal(d.date)}</td>
                    <td className="td text-right">{rupiah(d.outstanding)}</td>
                    <td className="px-2 py-1.5"><input className="input py-1 text-right" type="number" min="0" max={d.outstanding} value={amt[d.id] ?? ''} placeholder="0"
                      onChange={(e) => setAmt({ ...amt, [d.id]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 && <Empty>{kind === 'invoice' ? 'Tidak ada invoice terbuka' : 'Tidak ada PO diterima yang belum lunas'}{onlySame ? ' untuk kontak ini. Hilangkan centang "Hanya …" untuk melihat semua.' : '.'}</Empty>}
          </div>
          <div className="mt-5 flex items-center justify-between">
            <span className="text-sm text-slate-500">{chosen.length} dokumen · {rupiah(total)}</span>
            <div className="flex gap-2">
              <button className="btn btn-ghost" onClick={onClose}>Tutup</button>
              <button className="btn btn-primary" disabled={busy || !chosen.length || left < 0} onClick={save}>Rekonsiliasi {chosen.length ? rupiah(total) : ''}</button>
            </div>
          </div>
        </>
      ) : <div className="flex justify-end"><button className="btn btn-ghost" onClick={onClose}>Tutup</button></div>}
    </Modal>
  )
}
