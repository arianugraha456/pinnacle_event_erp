import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, FileSpreadsheet, Pencil, Plus, Trash2, Undo2, Upload, Wand2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, ErrorBox, Field, ListToolbar, matches, Modal } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { OwnerOnly } from '../components/Owner'
import { ALL_TIME, inPeriod, type Period } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { balances } from '../lib/finance'
import { ACCOUNT_BLOCKED, allocate, allocateAccount, cardStatus, docLink, loadAllocations, unallocate } from '../lib/cash'
import { suggest, type OpenDoc, type Party, type Suggestion } from '../lib/match'
import { guessMapping, readGrid, toLines, type Grid, type Line, type Mapping } from '../lib/statement'
import { errMsg, rupiah, tanggal } from '../lib/format'
import type { Allocation, CashCard } from '../lib/types'

interface Bank { id: string; name: string; coa_id: string }
interface Account { id: string; code: string; name: string; type: string }

const PAGE = 50
const today = () => new Date().toISOString().slice(0, 10)
const blank = (dir: 'in' | 'out', bank = '') => ({ id: '', direction: dir, bank_account_id: bank, contact_id: '', trx_date: today(), amount: '', reference: '', description: '' })
const signed = (c: Pick<CashCard, 'direction' | 'amount'>) => (c.direction === 'in' ? c.amount : -c.amount)
const money = (v: number) => (v < 0 ? `-${rupiah(-v)}` : rupiah(v))
const days = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 864e5
const free = (l: CashCard) => !l.transfer_id && l.allocation_count === 0
/** Opposite, still unmatched line of the same amount on another own account, newest-closest first. */
const transferCandidates = (l: CashCard, lines: CashCard[], bank?: string, maxDays = 7) =>
  lines.filter((o) => o.id !== l.id && o.bank_account_id !== l.bank_account_id && (!bank || o.bank_account_id === bank)
    && o.direction !== l.direction && o.amount === l.amount && free(o) && days(o.trx_date, l.trx_date) <= maxDays)
    .sort((a, b) => days(a.trx_date, l.trx_date) - days(b.trx_date, l.trx_date))
const matchTransfer = (line: string, bank: string, other: string | null) => supabase.rpc('match_transfer', { p_line: line, p_bank: bank, p_other: other })

export default function CashCards() {
  const [params, setParams] = useSearchParams()
  const [lines, setLines] = useState<CashCard[]>([])
  const [allocs, setAllocs] = useState<Allocation[]>([])
  const [docs, setDocs] = useState<OpenDoc[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [bal, setBal] = useState<Record<string, number>>({})
  const [parties, setParties] = useState<Party[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null)
  const [upload, setUpload] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [bank, setBank] = useState('')
  const [dir, setDir] = useState('')
  const [status, setStatus] = useState('')
  const [period, setPeriod] = useState<Period>(ALL_TIME)
  const [page, setPage] = useState(0)
  const openRef = useRef<HTMLTableRowElement | null>(null)
  const jump = useRef<string | null>(null)

  const party = useCallback((id: string | null) => { const p = parties.find((x) => x.id === id); return p ? p.organization_name || p.name : '' }, [parties])

  const load = useCallback(async () => {
    const [{ data: c }, a, inv, po, b] = await Promise.all([
      supabase.from('v_cash_transactions').select('*').order('trx_date', { ascending: false }).order('created_at', { ascending: false }).limit(5000),
      loadAllocations(),
      supabase.from('invoices').select('id, invoice_number, invoice_type, amount, amount_paid, due_date, sales_orders(so_number, contact_id)').neq('status', 'paid').order('due_date'),
      supabase.from('purchase_orders').select('id, po_number, kind, total, amount_paid, received_at, supplier_id, sales_orders(so_number)').eq('status', 'received').is('paid_at', null).order('received_at'),
      balances(null, null).catch(() => []),
    ])
    setLines(((c as CashCard[]) ?? []).map((x) => ({ ...x, amount: Number(x.amount), allocated: Number(x.allocated), remaining: Number(x.remaining) })))
    setAllocs(a)
    type Inv = { id: string; invoice_number: string; invoice_type: string; amount: number; amount_paid: number; due_date: string | null; sales_orders: { so_number: string; contact_id: string } | null }
    type Po = { id: string; po_number: string; kind: string; total: number; amount_paid: number; received_at: string | null; supplier_id: string; sales_orders: { so_number: string } | null }
    setDocs([
      ...((inv.data ?? []) as unknown as Inv[]).map((i) => ({ kind: 'invoice' as const, id: i.id, number: i.invoice_number, contact_id: i.sales_orders?.contact_id ?? null, party: '',
        ref: `${i.invoice_type === 'dp' ? 'DP' : 'Pelunasan'} · ${i.sales_orders?.so_number ?? ''}`, date: i.due_date, outstanding: Number(i.amount) - Number(i.amount_paid) })),
      ...((po.data ?? []) as unknown as Po[]).map((p) => ({ kind: 'po' as const, id: p.id, number: p.po_number, contact_id: p.supplier_id, party: '',
        ref: p.kind === 'project' ? `Maklun · ${p.sales_orders?.so_number ?? ''}` : 'Stok', date: p.received_at?.slice(0, 10) ?? null, outstanding: Number(p.total) - Number(p.amount_paid) })),
    ])
    setBal(Object.fromEntries(b.map((x) => [x.account_id, x.balance])))
  }, [])

  useEffect(() => {
    load()
    supabase.from('bank_accounts').select('id, name, coa_id').order('created_at').then(({ data }) => setBanks((data as Bank[]) ?? []))
    supabase.from('contacts').select('id, name, organization_name, type').order('organization_name').then(({ data }) => setParties((data as Party[]) ?? []))
    supabase.from('chart_of_accounts').select('id, code, name, type').eq('is_active', true).order('code').then(({ data }) => setAccounts((data as Account[]) ?? []))
  }, [load])

  // deep links: ?new=in&contact=..&amount=..  and  ?card=<id>
  useEffect(() => {
    const n = params.get('new'); const card = params.get('card'); const bk = params.get('bank'); const qq = params.get('q')
    if (bk !== null || qq !== null) {
      if (bk !== null) setBank(bk)
      if (qq !== null) setQ(qq)
      setPage(0); setParams({}, { replace: true })
    } else if (n === 'in' || n === 'out') {
      setForm({ ...blank(n), contact_id: params.get('contact') ?? '', amount: params.get('amount') && params.get('amount') !== '0' ? params.get('amount')! : '' })
      setParams({}, { replace: true })
    } else if (card) {
      setOpen(card); jump.current = card; setParams({}, { replace: true })
    }
  }, [params, setParams])
  useEffect(() => { if (form && !form.bank_account_id && banks[0]) setForm((f) => f && ({ ...f, bank_account_id: bank || banks[0].id })) }, [form, banks, bank])

  const docsNamed = useMemo(() => docs.map((d) => ({ ...d, party: party(d.contact_id) })), [docs, party])
  const byLine = useMemo(() => {
    const m = new Map<string, Allocation[]>()
    for (const a of allocs) m.set(a.cash_transaction_id, [...(m.get(a.cash_transaction_id) ?? []), a])
    return m
  }, [allocs])
  const hints = useMemo(() => {
    const m = new Map<string, Suggestion>()
    for (const l of lines) { if (l.remaining > 0) { const s = suggest(l, docsNamed, parties); if (s?.picks.length) m.set(l.id, s) } }
    return m
  }, [lines, docsNamed, parties])
  const tHints = useMemo(() => {
    const m = new Map<string, CashCard>()
    for (const l of lines) if (free(l) && !hints.has(l.id)) { const c = transferCandidates(l, lines, undefined, 3); if (c.length) m.set(l.id, c[0]) }
    return m
  }, [lines, hints])
  const bankName = useCallback((id: string) => banks.find((b) => b.id === id)?.name ?? '-', [banks])
  const blockedCoa = useMemo(() => new Set(banks.map((b) => b.coa_id)), [banks])
  const counterAccounts = accounts.filter((a) => !ACCOUNT_BLOCKED.includes(a.code) && !blockedCoa.has(a.id))

  const inBank = lines.filter((l) => !bank || l.bank_account_id === bank)
  const shown = inBank.filter((l) => (!dir || l.direction === dir) && (!status || cardStatus(l).key === status) && inPeriod(l.trx_date, period)
    && matches(q, l.trx_number, l.reference, l.description, party(l.contact_id), l.amount, ...(byLine.get(l.id) ?? []).map((a) => a.doc_number)))
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const cur = Math.min(page, pages - 1)
  const slice = shown.slice(cur * PAGE, cur * PAGE + PAGE)
  const unmatched = inBank.filter((l) => l.remaining > 0)
  const autoable = unmatched.filter((l) => { const h = hints.get(l.id); return h && h.confidence !== 'low' })
  const balance = bank ? bal[banks.find((b) => b.id === bank)?.coa_id ?? ''] ?? 0 : banks.reduce((s, b) => s + (bal[b.coa_id] ?? 0), 0)

  // jump once to the page of a deep-linked or freshly saved line
  useEffect(() => {
    const id = jump.current
    if (!id) return
    const i = shown.findIndex((l) => l.id === id)
    if (i < 0) return
    if (Math.floor(i / PAGE) !== cur) { setPage(Math.floor(i / PAGE)); return }
    jump.current = null
    setTimeout(() => openRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
  }, [shown, cur])

  const save = async () => {
    if (!form) return
    setError(null)
    if (form.direction === 'out') {
      const b = banks.find((x) => x.id === form.bank_account_id)
      const before = form.id ? lines.find((l) => l.id === form.id) : null
      const avail = (bal[b?.coa_id ?? ''] ?? 0) + (before && before.direction === 'out' && before.bank_account_id === form.bank_account_id ? before.amount : 0)
      if (Number(form.amount) > avail && !confirm(`Nominal ${rupiah(Number(form.amount))} melebihi saldo ${b?.name ?? 'rekening'} (${rupiah(avail)}). Saldo akan minus. Yakin nominalnya benar?`)) return
    }
    const row = { direction: form.direction, bank_account_id: form.bank_account_id, contact_id: form.contact_id || null, trx_date: form.trx_date,
      amount: Number(form.amount), reference: form.reference.trim() || null, description: form.description.trim() || null }
    const res = form.id
      ? await supabase.from('cash_transactions').update(row).eq('id', form.id).select().single()
      : await supabase.from('cash_transactions').insert(row).select().single()
    if (res.error) return setError(errMsg(res.error))
    setForm(null)
    await load()
    if (res.data) { setOpen(res.data.id); jump.current = res.data.id }
  }
  const remove = async (l: CashCard) => {
    if (!confirm(`Hapus mutasi ${l.trx_number} (${money(signed(l))})? Jurnalnya ikut terhapus.`)) return
    const { error } = await supabase.from('cash_transactions').delete().eq('id', l.id)
    if (error) return setError(errMsg(error))
    setOpen(null); load()
  }
  const undoAll = async (l: CashCard) => {
    const list = byLine.get(l.id) ?? []
    if (!confirm(`Batalkan pencocokan ${l.trx_number} ke ${list.map((a) => a.doc_number).join(', ')}? Dokumennya kembali belum dibayar.`)) return
    for (const a of list) { const { error } = await unallocate(a); if (error) { setError(errMsg(error)); break } }
    load()
  }
  const apply = async (l: CashCard, s: Suggestion) => {
    if (!l.contact_id && s.contact_id) await supabase.from('cash_transactions').update({ contact_id: s.contact_id }).eq('id', l.id)
    for (const p of s.picks) { const { error } = await allocate(p.doc.kind, l.id, p.doc.id, p.amount); if (error) return `${l.trx_number} → ${p.doc.number}: ${errMsg(error)}` }
    return null
  }
  const applyTransfer = async (l: CashCard, o: CashCard) => {
    setError(null)
    const { error } = await matchTransfer(l.id, o.bank_account_id, o.id)
    if (error) setError(errMsg(error))
    load()
  }
  const applyOne = async (l: CashCard, s: Suggestion) => { setError(null); const e = await apply(l, s); if (e) setError(e); load() }
  const autoAll = async () => {
    if (!confirm(`Cocokkan otomatis ${autoable.length} mutasi berdasarkan no. dokumen di keterangan, atau kontak dengan nominal yang sama? Hasilnya tetap bisa dibatalkan per baris.`)) return
    setBusy(true); setError(null)
    const errs: string[] = []
    for (const l of autoable) { const e = await apply(l, hints.get(l.id)!); if (e) errs.push(e) }
    setBusy(false)
    if (errs.length) setError(errs.join(' · '))
    load()
  }
  const edit = (l: CashCard) => setForm({ id: l.id, direction: l.direction, bank_account_id: l.bank_account_id, contact_id: l.contact_id ?? '', trx_date: l.trx_date,
    amount: String(l.amount), reference: l.reference ?? '', description: l.description ?? '' })
  const setContact = async (l: CashCard, id: string) => {
    const { error } = await supabase.from('cash_transactions').update({ contact_id: id || null }).eq('id', l.id)
    if (error) return setError(errMsg(error))
    load()
  }

  const partyOptions = (d: 'in' | 'out') => parties.filter((p) => (d === 'in' ? p.type !== 'supplier' : p.type !== 'customer'))
  const filtered = !!(dir || status || period.preset)

  return (
    <OwnerOnly>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" onClick={() => setForm(blank('in', bank))}><Plus size={16} />Baru</button>
        <button className="btn btn-ghost" onClick={() => setUpload(true)}><Upload size={16} />Upload mutasi</button>
        <div className="leading-tight">
          <div className="text-xs font-semibold text-brand">Keuangan</div>
          <h1 className="text-lg font-semibold">Mutasi Bank &amp; Pencocokan</h1>
        </div>
        {autoable.length > 0 && <button className="btn btn-lime ml-auto" disabled={busy} onClick={autoAll}><Wand2 size={16} />{busy ? 'Mencocokkan…' : `Cocokkan otomatis (${autoable.length})`}</button>}
      </div>
      <ErrorBox error={error} />

      <div className="mb-4 flex flex-wrap gap-2">
        {[{ id: '', name: 'Semua rekening', coa_id: '' }, ...banks].map((b) => {
          const n = lines.filter((l) => (!b.id || l.bank_account_id === b.id) && l.remaining > 0).length
          return (
            <button key={b.id} onClick={() => { setBank(b.id); setPage(0) }}
              className={`rounded-xl border px-3.5 py-2 text-left text-sm transition ${bank === b.id ? 'border-brand bg-white ring-2 ring-brand/20' : 'border-slate-200 bg-white/60 hover:border-brand'}`}>
              <div className="font-semibold">{b.name}</div>
              <div className="text-xs text-slate-500">{b.id ? rupiah(bal[b.coa_id] ?? 0) : rupiah(banks.reduce((s, x) => s + (bal[x.coa_id] ?? 0), 0))}{n ? <> · <span className="font-semibold text-amber-600">{n} belum cocok</span></> : null}</div>
            </button>
          )
        })}
      </div>

      <ListToolbar q={q} onQ={(v) => { setQ(v); setPage(0) }} placeholder="Cari kontak, keterangan, referensi, no. invoice/PO, nominal…" shown={shown.length} total={inBank.length}
        onReset={filtered ? () => { setDir(''); setStatus(''); setPeriod(ALL_TIME) } : undefined}
        onExport={() => downloadExcel('mutasi-bank', 'Mutasi', [
          { header: 'Tanggal', value: (c) => c.trx_date, type: 'date' },
          { header: 'No.', value: (c) => c.trx_number, width: 18 },
          { header: 'Rekening', value: (c) => bankName(c.bank_account_id), width: 18 },
          { header: 'Kontak', value: (c) => party(c.contact_id), width: 26 },
          { header: 'Keterangan', value: (c) => c.description, width: 36 },
          { header: 'Referensi', value: (c) => c.reference, width: 16 },
          { header: 'Masuk', value: (c) => (c.direction === 'in' ? c.amount : null), type: 'money' },
          { header: 'Keluar', value: (c) => (c.direction === 'out' ? c.amount : null), type: 'money' },
          { header: 'Belum dicocokkan', value: (c) => c.remaining, type: 'money' },
          { header: 'Dicocokkan ke', value: (c) => (byLine.get(c.id) ?? []).map((a) => `${a.doc_number} (${a.amount})`).join(', '), width: 40 },
        ], shown, 'Mutasi Bank & Pencocokan')}>
        <Pick label="Status" all="Semua status" value={status} onChange={(v) => { setStatus(v); setPage(0) }} options={[['open', 'Belum dicocokkan'], ['partial', 'Sebagian'], ['done', 'Cocok']]} />
        <Pick label="Arah" all="Masuk & keluar" value={dir} onChange={(v) => { setDir(v); setPage(0) }} options={[['in', 'Uang masuk'], ['out', 'Uang keluar']]} />
        <PeriodFilter value={period} onChange={(p) => { setPeriod(p); setPage(0) }} label="Tanggal" />
      </ListToolbar>

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div>
            <div className="text-base font-semibold">Saldo saat ini{bank ? ` · ${bankName(bank)}` : ''}</div>
            <div className="text-xs text-slate-500">
              {unmatched.length ? <><b className="text-amber-600">{unmatched.length} mutasi belum dicocokkan</b> · {rupiah(unmatched.reduce((s, l) => s + l.remaining, 0))}</> : 'Semua mutasi sudah dicocokkan'}
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-xl font-semibold text-brand">{rupiah(balance)}</div>
            <div className="flex items-center gap-1 text-sm text-slate-500">
              <span className="mr-1">{shown.length ? `${cur * PAGE + 1}-${Math.min(shown.length, cur * PAGE + PAGE)} / ${shown.length}` : '0 / 0'}</span>
              <button className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40" disabled={cur === 0} onClick={() => setPage(cur - 1)} aria-label="Sebelumnya"><ChevronLeft size={15} /></button>
              <button className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} aria-label="Berikutnya"><ChevronRight size={15} /></button>
            </div>
          </div>
        </div>

        {slice.length === 0 ? <Empty>{lines.length ? 'Tidak ada mutasi pada filter ini.' : 'Belum ada mutasi. Klik "Upload mutasi" untuk memasukkan mutasi dari internet banking, atau "Baru" untuk mencatat satu per satu.'}</Empty> : (
          <table className="w-full text-sm">
            <tbody>
              {slice.map((l) => {
                const list = byLine.get(l.id) ?? []
                const hint = hints.get(l.id)
                const th = tHints.get(l.id)
                const isOpen = open === l.id
                return (
                  <Fragment key={l.id}>
                    <tr ref={isOpen ? openRef : undefined} onClick={() => setOpen(isOpen ? null : l.id)}
                      className={`cursor-pointer border-b border-slate-100 align-middle transition hover:bg-slate-50 ${isOpen ? 'bg-brand-20/30' : ''}`}>
                      <td className="w-20 whitespace-nowrap py-3 pl-5 pr-2 text-slate-600">{tanggal(l.trx_date).replace(/ \d{4}$/, '')}</td>
                      <td className="py-3 pr-4">
                        <span className="font-semibold text-brand">{party(l.contact_id) || <span className="font-normal text-slate-400">Tanpa kontak</span>}</span>{' '}
                        <span className="text-slate-700">{l.description || ''}</span>
                        <div className="text-[11px] text-slate-400">{l.trx_number}{!bank ? ` · ${bankName(l.bank_account_id)}` : ''}{l.reference ? ` · Ref ${l.reference}` : ''}</div>
                      </td>
                      <td className="w-[32%] py-3 pr-3" onClick={(e) => e.stopPropagation()}>
                        {list.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <CheckCircle2 size={17} className={`shrink-0 ${l.remaining > 0 ? 'text-amber-500' : 'text-lime-600'}`} />
                            <span className="text-slate-600">{list.map((a, i) => <Fragment key={a.id}>{i > 0 && ', '}<Link to={docLink(a)} className="hover:text-brand hover:underline">{a.kind === 'account' ? a.doc_number?.split(' ')[0] : a.doc_number}</Link></Fragment>)}</span>
                            {l.remaining > 0 && <span className="rounded-full bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-700">sisa {rupiah(l.remaining)}</span>}
                            {l.transfer_id
                              ? <Link to="/keuangan/kas" className="rounded-full bg-slate-100 px-1.5 text-[11px] font-semibold text-slate-600 hover:bg-brand-20">Transfer</Link>
                              : <button className="text-slate-400 hover:text-ink" title="Batalkan pencocokan" onClick={() => undoAll(l)}><Undo2 size={14} /></button>}
                          </div>
                        ) : hint ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Wand2 size={15} className="shrink-0 text-brand" />
                            <span className="text-slate-600" title={hint.reason}>{hint.picks.map((p) => p.doc.number).join(', ')}</span>
                            <button className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${hint.confidence === 'low' ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-brand text-white hover:bg-brand/90'}`}
                              onClick={() => applyOne(l, hint)} title={hint.reason}>Cocokkan</button>
                          </div>
                        ) : th ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <ArrowLeftRight size={15} className="shrink-0 text-brand" />
                            <span className="text-slate-600" title={`${th.trx_number} · ${tanggal(th.trx_date)}`}>Transfer {l.direction === 'out' ? 'ke' : 'dari'} {bankName(th.bank_account_id)}</span>
                            <button className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200" onClick={() => applyTransfer(l, th)}
                              title={`Pasangkan dengan ${th.trx_number} (${tanggal(th.trx_date)})`}>Cocokkan</button>
                          </div>
                        ) : (
                          <span className="flex items-center gap-1.5 text-slate-400"><CircleDashed size={15} />Belum dicocokkan</span>
                        )}
                      </td>
                      <td className={`w-40 whitespace-nowrap py-3 pr-2 text-right font-semibold ${l.direction === 'out' ? 'text-red-600' : 'text-ink'}`}>{money(signed(l))}</td>
                      <td className="w-10 py-3 pr-4 text-right text-slate-400"><ChevronDown size={17} className={`inline transition ${isOpen ? 'rotate-180 text-brand' : ''}`} /></td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-slate-200 bg-slate-50/70">
                        <td colSpan={5} className="px-5 py-4">
                          <MatchPanel line={l} lines={lines} banks={banks} allocs={list} docs={docsNamed} accounts={counterAccounts} hint={hint} bankName={bankName} party={party}
                            parties={partyOptions(l.direction)} onContact={(id) => setContact(l, id)} onEdit={() => edit(l)} onDelete={() => remove(l)} onChanged={load} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal title={form?.id ? 'Ubah mutasi' : 'Mutasi baru'} open={!!form} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-4">
            <div className="flex gap-2">
              {(['in', 'out'] as const).map((d) => (
                <button key={d} disabled={!!form.id && (byLine.get(form.id)?.length ?? 0) > 0} onClick={() => setForm({ ...form, direction: d, contact_id: '' })}
                  className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${form.direction === d ? 'border-brand ring-2 ring-brand/30' : 'border-slate-200'}`}>{d === 'in' ? 'Uang masuk' : 'Uang keluar'}</button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Tanggal"><input className="input" type="date" value={form.trx_date} onChange={(e) => setForm({ ...form, trx_date: e.target.value })} /></Field>
              <Field label="Nominal (Rp)"><input className="input" type="number" min="1" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            </div>
            <Field label="Rekening">
              <select className="input" value={form.bank_account_id} onChange={(e) => setForm({ ...form, bank_account_id: e.target.value })}>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label={form.direction === 'in' ? 'Dari (opsional)' : 'Ke (opsional)'}>
              <select className="input" value={form.contact_id} onChange={(e) => setForm({ ...form, contact_id: e.target.value })}>
                <option value="">Belum diketahui</option>
                {partyOptions(form.direction).map((p) => <option key={p.id} value={p.id}>{p.organization_name || p.name}{p.organization_name ? ` · ${p.name}` : ''}</option>)}
              </select>
            </Field>
            <Field label="Keterangan"><input className="input" placeholder="seperti di mutasi bank, mis. TRF DP INV-DP/2026/12/0031" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label="No. referensi (opsional)"><input className="input" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
            <p className="text-xs text-slate-500">Saldo rekening langsung berubah. Setelah disimpan, cocokkan mutasi ini ke invoice, PO, atau akun lain.</p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setForm(null)}>Batal</button>
          <button className="btn btn-primary" disabled={!form || !Number(form.amount) || !form.bank_account_id} onClick={save}>Simpan</button>
        </div>
      </Modal>

      {upload && <UploadStatement banks={banks} defaultBank={bank || banks[0]?.id || ''} existing={lines} onClose={() => setUpload(false)}
        onDone={async (bankId) => { setUpload(false); setBank(bankId); setStatus('open'); setPage(0); await load() }} />}
    </OwnerOnly>
  )
}

/* ---------- expanded row: details + matching ---------- */

function MatchPanel({ line, lines, banks, allocs, docs, accounts, hint, bankName, party, parties, onContact, onEdit, onDelete, onChanged }: {
  line: CashCard; lines: CashCard[]; banks: Bank[]; allocs: Allocation[]; docs: OpenDoc[]; accounts: Account[]; hint?: Suggestion
  bankName: (id: string) => string; party: (id: string | null) => string; parties: Party[]
  onContact: (id: string) => void; onEdit: () => void; onDelete: () => void; onChanged: () => Promise<void> | void
}) {
  const kind = line.direction === 'in' ? 'invoice' : 'po'
  const [tab, setTab] = useState<'doc' | 'account' | 'transfer'>('doc')
  const otherBanks = banks.filter((b) => b.id !== line.bank_account_id)
  const [tf, setTf] = useState(() => { const c = transferCandidates(line, lines)[0]; return { bank: c?.bank_account_id ?? otherBanks[0]?.id ?? '', other: c?.id ?? '' } })
  const cands = tf.bank ? transferCandidates(line, lines, tf.bank, 31) : []
  const [amt, setAmt] = useState<Record<string, string>>(() => Object.fromEntries((hint?.picks ?? []).map((p) => [p.doc.id, String(p.amount)])))
  const [q, setQ] = useState('')
  const [onlySame, setOnlySame] = useState(!!line.contact_id)
  const [acc, setAcc] = useState({ account_id: '', amount: String(line.remaining), note: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const pool = docs.filter((d) => d.kind === kind)
  const chosen = Object.entries(amt).filter(([, v]) => Number(v) > 0)
  const total = chosen.reduce((s, [, v]) => s + Number(v), 0)
  const left = line.remaining - total
  const list = pool.filter((d) => (!onlySame || !line.contact_id || d.contact_id === line.contact_id || amt[d.id]) && matches(q, d.number, d.party, d.ref, d.outstanding))
    .sort((a, b) => Number(!!amt[b.id]) - Number(!!amt[a.id]) || Number(b.contact_id === line.contact_id) - Number(a.contact_id === line.contact_id))

  const toggle = (d: OpenDoc) => setAmt((m) => {
    const n = { ...m }
    if (Number(n[d.id]) > 0) delete n[d.id]
    else { const free = line.remaining - Object.entries(n).reduce((s, [, v]) => s + Number(v), 0); if (free > 0) n[d.id] = String(Math.min(d.outstanding, free)) }
    return n
  })
  const auto = () => {
    let free = line.remaining
    const n: Record<string, string> = {}
    for (const d of list) { if (free <= 0) break; const v = Math.min(d.outstanding, free); n[d.id] = String(v); free -= v }
    setAmt(n)
  }
  const saveDocs = async () => {
    setBusy(true); setError(null)
    const picked = chosen.map(([id]) => pool.find((d) => d.id === id)!).filter(Boolean)
    const contacts = new Set(picked.map((d) => d.contact_id))
    if (!line.contact_id && contacts.size === 1 && picked[0].contact_id) await supabase.from('cash_transactions').update({ contact_id: picked[0].contact_id }).eq('id', line.id)
    for (const [id, v] of chosen) {
      const { error } = await allocate(kind, line.id, id, Number(v))
      if (error) { setError(`${pool.find((d) => d.id === id)?.number}: ${errMsg(error)}`); break }
    }
    setBusy(false); setAmt({})
    await onChanged()
  }
  const saveAccount = async () => {
    setBusy(true); setError(null)
    const { error } = await allocateAccount(line.id, acc.account_id, Number(acc.amount), acc.note.trim() || null)
    setBusy(false)
    if (error) return setError(errMsg(error))
    setAcc({ account_id: '', amount: '', note: '' })
    await onChanged()
  }
  const saveTransfer = async () => {
    setBusy(true); setError(null)
    const { error } = await matchTransfer(line.id, tf.bank, tf.other || null)
    setBusy(false)
    if (error) return setError(errMsg(error))
    await onChanged()
  }
  const cancelTransfer = async () => {
    if (!confirm('Batalkan transfer ini? Mutasi dari rekening koran kembali "belum dicocokkan"; mutasi pasangan yang dibuat otomatis dihapus.')) return
    const { error } = await supabase.rpc('cancel_transfer', { p_transfer: line.transfer_id })
    if (error) return setError(errMsg(error))
    await onChanged()
  }
  const undo = async (a: Allocation) => {
    if (!confirm(`Batalkan pencocokan ke ${a.doc_number} (${rupiah(a.amount)})?`)) return
    const { error } = await unallocate(a)
    if (error) return setError(errMsg(error))
    onChanged()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      <div className="space-y-2.5 text-sm">
        <div><div className="label">{line.trx_number}</div><div className={`text-lg font-semibold ${line.direction === 'out' ? 'text-red-600' : ''}`}>{money(signed(line))}</div></div>
        <div><div className="label">Tanggal · rekening</div>{tanggal(line.trx_date)} · {bankName(line.bank_account_id)}</div>
        <div>
          <div className="label">{line.direction === 'in' ? 'Dari' : 'Ke'}</div>
          <select className="input mt-0.5 py-1.5" value={line.contact_id ?? ''} onChange={(e) => onContact(e.target.value)}>
            <option value="">Belum diketahui</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.organization_name || p.name}</option>)}
          </select>
        </div>
        {line.description && <div><div className="label">Keterangan</div><div className="break-words">{line.description}</div></div>}
        {line.reference && <div><div className="label">Referensi</div>{line.reference}</div>}
        <div><div className="label">Belum dicocokkan</div><div className={`font-semibold ${line.remaining > 0 ? 'text-amber-600' : 'text-lime-700'}`}>{rupiah(line.remaining)}</div></div>
        {line.transfer_id ? (
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            <div>Transfer antar rekening{(() => { const o = lines.find((x) => x.transfer_id === line.transfer_id && x.id !== line.id); return o ? ` ${line.direction === 'out' ? 'ke' : 'dari'} ${bankName(o.bank_account_id)} (${o.trx_number})` : '' })()}.</div>
            <button className="mt-1.5 font-semibold text-red-600 hover:underline" onClick={cancelTransfer}>Batalkan transfer</button>
          </div>
        ) : <div className="flex gap-1 pt-1">
          <button className="btn btn-ghost px-3 py-1.5 text-xs" onClick={onEdit}><Pencil size={13} />Ubah</button>
          {allocs.length === 0 && <button className="btn btn-ghost px-3 py-1.5 text-xs text-red-600" onClick={onDelete}><Trash2 size={13} />Hapus</button>}
        </div>}
      </div>

      <div className="min-w-0">
        <ErrorBox error={error} />
        {allocs.length > 0 && (
          <div className="mb-3 rounded-xl border border-slate-200 bg-white">
            <div className="label border-b border-slate-100 px-3 py-2">Sudah dicocokkan</div>
            {allocs.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                <span className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0 text-lime-600" />
                  <Link to={docLink(a)} className="truncate font-semibold text-brand">{a.doc_number}</Link>
                  <span className="text-xs text-slate-400">{a.kind === 'invoice' ? 'Invoice' : a.kind === 'po' ? 'PO' : a.note || 'Akun'}</span>
                </span>
                <span className="flex items-center gap-2 whitespace-nowrap">{rupiah(a.amount)}{!line.transfer_id && <button className="text-slate-400 hover:text-ink" title="Batalkan" onClick={() => undo(a)}><Undo2 size={14} /></button>}</span>
              </div>
            ))}
          </div>
        )}

        {line.remaining > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center gap-1 border-b border-slate-100 px-2 pt-2">
              {([['doc', kind === 'invoice' ? 'Invoice customer' : 'PO supplier'], ['account', line.direction === 'in' ? 'Pendapatan / akun lain' : 'Biaya / akun lain'],
                ...(allocs.length === 0 && otherBanks.length ? [['transfer', 'Transfer antar rekening']] as const : [])] as const).map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 pb-2 text-sm font-semibold ${tab === k ? 'border-brand text-brand' : 'border-transparent text-slate-500 hover:text-ink'}`}>{label}</button>
              ))}
              {hint && tab === 'doc' && <span className="ml-auto pb-2 pr-2 text-[11px] text-slate-500"><Wand2 size={12} className="mr-1 inline text-brand" />Saran: {hint.reason}</span>}
            </div>

            {tab === 'transfer' ? (
              <div className="space-y-3 p-3 text-sm">
                <p className="text-xs text-slate-500">
                  Uang {line.direction === 'out' ? 'keluar dari' : 'masuk ke'} {bankName(line.bank_account_id)} ini {line.direction === 'out' ? 'pindah ke' : 'berasal dari'} rekening/kas sendiri (setor tunai, tarik tunai, pindah dana).
                  Pasangkan dengan mutasinya di rekening lawan, atau buat otomatis bila rekening koran lawannya belum diupload. Tidak memengaruhi laba rugi.
                </p>
                <Field label={line.direction === 'out' ? 'Ke rekening' : 'Dari rekening'}>
                  <select className="input max-w-sm" value={tf.bank} onChange={(e) => { const c = transferCandidates(line, lines, e.target.value, 31)[0]; setTf({ bank: e.target.value, other: c?.id ?? '' }) }}>
                    {otherBanks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
                <div className="rounded-lg border border-slate-100">
                  {cands.map((o) => (
                    <label key={o.id} className={`flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0 ${tf.other === o.id ? 'bg-brand-20/30' : ''}`}>
                      <input type="radio" name={`tf-${line.id}`} checked={tf.other === o.id} onChange={() => setTf({ ...tf, other: o.id })} />
                      <span className="w-28 whitespace-nowrap text-slate-600">{tanggal(o.trx_date)}</span>
                      <span className="min-w-0 flex-1 truncate">{o.description || o.trx_number}<span className="ml-1 text-xs text-slate-400">{o.trx_number}</span></span>
                      <span className={`whitespace-nowrap font-semibold ${o.direction === 'out' ? 'text-red-600' : ''}`}>{money(signed(o))}</span>
                    </label>
                  ))}
                  <label className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${!tf.other ? 'bg-brand-20/30' : ''} ${cands.length ? 'border-t border-slate-100' : ''}`}>
                    <input type="radio" name={`tf-${line.id}`} checked={!tf.other} onChange={() => setTf({ ...tf, other: '' })} />
                    <span>Buat mutasi {line.direction === 'out' ? 'masuk' : 'keluar'} {rupiah(line.amount)} di {bankName(tf.bank)} tanggal {tanggal(line.trx_date)}</span>
                  </label>
                </div>
                {!cands.length && <p className="text-xs text-slate-500">Tidak ada mutasi {line.direction === 'out' ? 'masuk' : 'keluar'} {rupiah(line.amount)} yang belum dicocokkan di {bankName(tf.bank)} (±31 hari).</p>}
                {line.remaining < line.amount && <p className="text-xs font-semibold text-amber-700">Mutasi ini sudah dicocokkan sebagian; batalkan pencocokannya dulu.</p>}
                <div className="flex justify-end"><button className="btn btn-primary" disabled={busy || !tf.bank || line.remaining < line.amount} onClick={saveTransfer}><ArrowLeftRight size={15} />Cocokkan sebagai transfer</button></div>
              </div>
            ) : tab === 'doc' ? (
              <div className="p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <input className="input max-w-xs py-1.5" placeholder={`Cari ${kind === 'invoice' ? 'invoice, SO, customer' : 'PO, SO, supplier'}, nominal…`} value={q} onChange={(e) => setQ(e.target.value)} />
                  {line.contact_id && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={onlySame} onChange={(e) => setOnlySame(e.target.checked)} />Hanya {party(line.contact_id)}</label>}
                  <button className="btn btn-ghost ml-auto px-3 py-1.5 text-xs" onClick={auto}><Wand2 size={13} />Isi otomatis</button>
                </div>
                <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-100">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50"><tr>
                      <th className="th w-8" /><th className="th">{kind === 'invoice' ? 'Invoice' : 'PO'}</th><th className="th">{kind === 'invoice' ? 'Customer' : 'Supplier'}</th>
                      <th className="th">{kind === 'invoice' ? 'Jatuh tempo' : 'Diterima'}</th><th className="th text-right">Sisa tagihan</th><th className="th w-40 text-right">Dicocokkan</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {list.map((d) => (
                        <tr key={d.id} className={Number(amt[d.id]) > 0 ? 'bg-brand-20/30' : ''}>
                          <td className="px-3"><input type="checkbox" checked={Number(amt[d.id]) > 0} onChange={() => toggle(d)} /></td>
                          <td className="td"><div className="font-semibold">{d.number}</div><div className="text-xs text-slate-500">{d.ref}</div></td>
                          <td className="td">{d.party}{d.contact_id === line.contact_id && line.contact_id && <span className="ml-1 rounded-full bg-lime px-1.5 text-[10px]">sama</span>}</td>
                          <td className="td whitespace-nowrap">{tanggal(d.date)}</td>
                          <td className="td text-right">{rupiah(d.outstanding)}</td>
                          <td className="px-2 py-1.5"><input className="input py-1 text-right" type="number" min="0" max={d.outstanding} value={amt[d.id] ?? ''} placeholder="0"
                            onChange={(e) => setAmt({ ...amt, [d.id]: e.target.value })} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {list.length === 0 && <Empty>{kind === 'invoice' ? 'Tidak ada invoice terbuka' : 'Tidak ada PO diterima yang belum lunas'}{onlySame && line.contact_id ? ' untuk kontak ini. Hilangkan centang "Hanya …" untuk melihat semua.' : '.'}</Empty>}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className={`text-sm ${left < 0 ? 'font-semibold text-red-600' : 'text-slate-500'}`}>{chosen.length} dokumen · {rupiah(total)} · sisa mutasi {rupiah(left)}</span>
                  <button className="btn btn-primary" disabled={busy || !chosen.length || left < 0} onClick={saveDocs}><CheckCircle2 size={15} />Cocokkan {chosen.length ? rupiah(total) : ''}</button>
                </div>
              </div>
            ) : (
              <div className="grid gap-3 p-3 sm:grid-cols-[1fr_160px]">
                <Field label="Akun">
                  <select className="input" value={acc.account_id} onChange={(e) => setAcc({ ...acc, account_id: e.target.value })}>
                    <option value="">Pilih akun…</option>
                    {accounts.filter((a) => (line.direction === 'in' ? a.type !== 'expense' : a.type !== 'revenue')).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                  </select>
                </Field>
                <Field label="Nominal"><input className="input text-right" type="number" min="1" max={line.remaining} value={acc.amount} onChange={(e) => setAcc({ ...acc, amount: e.target.value })} /></Field>
                <Field label="Catatan (opsional)"><input className="input" placeholder={line.direction === 'in' ? 'mis. bunga bank, setoran modal' : 'mis. biaya admin, gaji Desember'} value={acc.note} onChange={(e) => setAcc({ ...acc, note: e.target.value })} /></Field>
                <div className="flex items-end"><button className="btn btn-primary w-full" disabled={busy || !acc.account_id || !(Number(acc.amount) > 0) || Number(acc.amount) > line.remaining} onClick={saveAccount}><CheckCircle2 size={15} />Cocokkan</button></div>
                <p className="text-xs text-slate-500 sm:col-span-2">Untuk mutasi yang bukan pembayaran invoice/PO: biaya admin, gaji, sewa, bunga, setoran modal, prive, dll. Penjualan tetap lewat invoice.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/* ---------- upload a statement from internet banking ---------- */

function UploadStatement({ banks, defaultBank, existing, onClose, onDone }: {
  banks: Bank[]; defaultBank: string; existing: CashCard[]; onClose: () => void; onDone: (bankId: string) => void
}) {
  const [bankId, setBankId] = useState(defaultBank)
  const [file, setFile] = useState<string>('')
  const [grid, setGrid] = useState<Grid | null>(null)
  const [map, setMap] = useState<Mapping | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [skip, setSkip] = useState<Record<number, boolean>>({})

  const pickFile = async (f: File | undefined) => {
    if (!f) return
    setError(null); setFile(f.name); setSkip({})
    try {
      const g = await readGrid(f)
      setGrid(g)
      const m = guessMapping(g)
      setMap(m ?? { header: 0, date: 0, desc: 1, ref: -1, mode: 'split', debit: 2, credit: 3, amount: 2, flag: -1 })
      if (!m) setError('Baris judul kolom tidak ditemukan otomatis. Atur kolomnya di bawah.')
    } catch (e) { setGrid(null); setError(`File tidak bisa dibaca: ${errMsg(e)}`) }
  }

  const parsed = useMemo(() => (grid && map ? toLines(grid, map) : { lines: [], bad: [] }), [grid, map])
  const dupKey = (b: string, l: { date?: string; trx_date?: string; direction: string; amount: number; description?: string | null }) =>
    `${b}|${l.date ?? l.trx_date}|${l.direction}|${Number(l.amount).toFixed(2)}|${(l.description ?? '').trim().toLowerCase()}`
  const have = useMemo(() => new Set(existing.map((e) => dupKey(e.bank_account_id, e))), [existing])
  const rows = parsed.lines.map((l) => ({ ...l, dup: have.has(dupKey(bankId, l)) }))
  const take = rows.filter((r) => !r.dup && !skip[r.row])
  const headers = grid && map ? (grid[map.header] ?? []).map((c, i) => `${String.fromCharCode(65 + (i % 26))} · ${String(c ?? '').slice(0, 24) || '(kosong)'}`) : []

  const doImport = async () => {
    setBusy(true); setError(null)
    const payload = take.map((r) => ({ direction: r.direction, bank_account_id: bankId, trx_date: r.date, amount: r.amount,
      description: r.description || null, reference: r.reference || null }))
    // in date order so KM/KK numbers follow the statement
    payload.sort((a, b) => a.trx_date.localeCompare(b.trx_date))
    for (let i = 0; i < payload.length; i += 200) {
      const { error } = await supabase.from('cash_transactions').insert(payload.slice(i, i + 200))
      if (error) { setBusy(false); return setError(`Gagal di baris ${i + 1}: ${errMsg(error)}`) }
    }
    setBusy(false)
    onDone(bankId)
  }

  const template = async () => {
    await downloadExcel('template-mutasi-bank', 'Mutasi', [
      { header: 'Tanggal', value: (r: { d: string }) => r.d, type: 'date' },
      { header: 'Keterangan', value: (r: { k: string }) => r.k, width: 44 },
      { header: 'Referensi', value: (r: { r: string }) => r.r, width: 16 },
      { header: 'Masuk', value: (r: { m: number | null }) => r.m, type: 'money' },
      { header: 'Keluar', value: (r: { o: number | null }) => r.o, type: 'money' },
    ] as never, [
      { d: today(), k: 'TRF DP INV-DP/2026/12/0031 BEM UNIV CONTOH', r: 'TRF8812', m: 5000000, o: null },
      { d: today(), k: 'BIAYA ADM', r: '', m: null, o: 6500 },
    ] as never, undefined, { pick: false, totals: false })
  }

  const col = (label: string, key: keyof Mapping, optional = false) => map && (
    <Field label={label}>
      <select className="input py-1.5" value={map[key] as number} onChange={(e) => setMap({ ...map, [key]: Number(e.target.value) })}>
        {optional && <option value={-1}>(tidak ada)</option>}
        {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </select>
    </Field>
  )

  return (
    <Modal title="Upload mutasi bank" open onClose={onClose} wide>
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr]">
        <Field label="Rekening">
          <select className="input" value={bankId} onChange={(e) => setBankId(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        </Field>
        <Field label="File mutasi (Excel .xlsx atau .csv dari internet banking)">
          <label className="input flex cursor-pointer items-center gap-2 text-slate-500 hover:border-brand">
            <FileSpreadsheet size={16} /><span className="truncate">{file || 'Pilih file…'}</span>
            <input type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>
        </Field>
      </div>
      <p className="mt-2 text-xs text-slate-500">Bisa langsung file mutasi BCA, Mandiri, BRI, BNI, dll. Sistem mencari baris judul kolom, lalu membaca tanggal, keterangan, dan nominal (kolom Debet/Kredit, atau Jumlah dengan DB/CR). Format lain? <button className="font-semibold text-brand hover:underline" onClick={template}>Unduh template</button>.</p>
      <ErrorBox error={error} />

      {grid && map && (
        <>
          <div className="mt-4 rounded-xl bg-slate-50 p-3">
            <div className="label mb-2">Kolom (judul kolom di baris {map.header + 1})</div>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              <Field label="Baris judul">
                <input className="input py-1.5" type="number" min={1} max={grid.length} value={map.header + 1} onChange={(e) => setMap({ ...map, header: Math.max(0, Number(e.target.value) - 1) })} />
              </Field>
              {col('Tanggal', 'date')}
              {col('Keterangan', 'desc')}
              {col('Referensi', 'ref', true)}
              <div className="sm:col-span-2"><Field label="Nominal ditulis sebagai">
                <select className="input py-1.5" value={map.mode} onChange={(e) => setMap({ ...map, mode: e.target.value as Mapping['mode'] })}>
                  <option value="split">Kolom Debet & Kredit terpisah</option>
                  <option value="flag">Satu kolom + kolom DB/CR</option>
                  <option value="signed">Satu kolom (+ masuk, − keluar, atau akhiran CR/DB)</option>
                </select>
              </Field></div>
              {map.mode === 'split' && <>{col('Debet (uang keluar)', 'debit')}{col('Kredit (uang masuk)', 'credit')}</>}
              {map.mode !== 'split' && col('Nominal', 'amount')}
              {map.mode === 'flag' && col('Kolom DB/CR', 'flag')}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
            <b>{rows.length} baris terbaca</b>
            <span className="text-slate-500">{rows.filter((r) => r.direction === 'in').length} masuk ({rupiah(rows.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0))}) · {rows.filter((r) => r.direction === 'out').length} keluar ({rupiah(rows.filter((r) => r.direction === 'out').reduce((s, r) => s + r.amount, 0))})</span>
            {rows.some((r) => r.dup) && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{rows.filter((r) => r.dup).length} sudah ada, dilewati</span>}
            {parsed.bad.length > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700" title={parsed.bad.map((b) => `Baris ${b.row}: ${b.reason}`).join('\n')}>{parsed.bad.length} baris tidak terbaca</span>}
          </div>
          <div className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50"><tr><th className="th w-8" /><th className="th">Tanggal</th><th className="th">Keterangan</th><th className="th text-right">Nominal</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 300).map((r: Line & { dup: boolean }) => (
                  <tr key={r.row} className={r.dup || skip[r.row] ? 'text-slate-400' : ''}>
                    <td className="px-3"><input type="checkbox" disabled={r.dup} checked={!r.dup && !skip[r.row]} onChange={() => setSkip({ ...skip, [r.row]: !skip[r.row] })} /></td>
                    <td className="td whitespace-nowrap">{tanggal(r.date)}</td>
                    <td className="td">{r.description}{r.reference && <span className="text-xs text-slate-400"> · {r.reference}</span>}{r.dup && <span className="ml-1 text-xs">(sudah ada)</span>}</td>
                    <td className={`td whitespace-nowrap text-right font-semibold ${r.direction === 'out' && !r.dup ? 'text-red-600' : ''}`}>{r.direction === 'out' ? '-' : ''}{rupiah(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <Empty>Belum ada baris yang terbaca. Periksa pilihan kolom di atas.</Empty>}
          </div>
        </>
      )}

      <div className="mt-5 flex items-center justify-between">
        <span className="text-xs text-slate-500">Setelah diupload, mutasi muncul sebagai "Belum dicocokkan" dan sistem menyarankan invoice/PO yang cocok.</span>
        <div className="flex gap-2">
          <button className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn btn-primary whitespace-nowrap" disabled={busy || !take.length || !bankId} onClick={doImport}><Upload size={15} />{busy ? 'Mengupload…' : `Upload ${take.length} mutasi`}</button>
        </div>
      </div>
    </Modal>
  )
}
