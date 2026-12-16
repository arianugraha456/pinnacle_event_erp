import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Plus, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { allocate, DIRECTION, loadAllocations, unallocate } from '../lib/cash'
import { errMsg, rupiah, tanggal } from '../lib/format'
import type { Allocation, CashCard } from '../lib/types'
import { ErrorBox, Modal } from './ui'

interface Props {
  kind: 'invoice' | 'po'
  docId: string
  contactId: string | null
  outstanding: number
  owner: boolean
  /** why reconciliation is not possible yet (e.g. PO not received) */
  blocked?: string | null
  onChanged: () => void
}

/** Payments of an invoice or PO: the cash cards reconciled to it, and reconciling a card from here. */
export function ReconcilePanel({ kind, docId, contactId, outstanding, owner, blocked, onChanged }: Props) {
  const dir = kind === 'invoice' ? 'in' : 'out'
  const [rows, setRows] = useState<Allocation[]>([])
  const [banks, setBanks] = useState<{ id: string; name: string }[]>([])
  const [open, setOpen] = useState(false)
  const [cards, setCards] = useState<(CashCard & { contacts?: { name: string; organization_name: string | null } | null })[]>([])
  const [pick, setPick] = useState<{ id: string; amount: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    loadAllocations(kind === 'invoice' ? { invoiceId: docId } : { poId: docId }).then(setRows)
  }, [kind, docId])
  useEffect(() => {
    load()
    supabase.from('bank_accounts').select('id, name').then(({ data }) => setBanks(data ?? []))
  }, [load])

  const start = async () => {
    setError(null); setPick(null); setOpen(true)
    const { data } = await supabase.from('v_cash_transactions').select('*')
      .eq('direction', dir).gt('remaining', 0).order('trx_date', { ascending: false }).limit(300)
    const list = (data as typeof cards) ?? []
    const ids = [...new Set(list.map((c) => c.contact_id).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: cs } = await supabase.from('contacts').select('id, name, organization_name').in('id', ids)
      for (const c of list) c.contacts = cs?.find((x) => x.id === c.contact_id) ?? null
    }
    list.sort((a, b) => Number(b.contact_id === contactId) - Number(a.contact_id === contactId))
    setCards(list)
  }
  const choose = (c: CashCard) => setPick({ id: c.id, amount: String(Math.min(Number(c.remaining), outstanding)) })
  const save = async () => {
    if (!pick) return
    setError(null)
    const { error } = await allocate(kind, pick.id, docId, Number(pick.amount))
    if (error) return setError(errMsg(error))
    setOpen(false); load(); onChanged()
  }
  const undo = async (a: Allocation) => {
    if (!confirm(`Batalkan rekonsiliasi ${a.trx_number} sebesar ${rupiah(a.amount)}? Dananya kembali menjadi belum dialokasikan di kartu tersebut.`)) return
    const { error } = await unallocate(a)
    if (error) return setError(errMsg(error))
    load(); onChanged()
  }
  const bank = (id?: string) => banks.find((b) => b.id === id)?.name ?? '-'
  const newCardLink = `/keuangan/mutasi?new=${dir}${contactId ? `&contact=${contactId}` : ''}&amount=${Math.max(outstanding, 0)}`

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Pembayaran</h2>
        {owner && outstanding > 0 && !blocked && (
          <button className="btn btn-lime px-3 py-1.5 text-xs" onClick={start}><ArrowLeftRight size={14} />Rekonsiliasi</button>
        )}
      </div>
      <ErrorBox error={error} />
      {rows.length === 0 && <p className="text-sm text-slate-400">Belum ada dana yang direkonsiliasi.</p>}
      {rows.map((a) => (
        <div key={a.id} className="mb-2 flex items-start justify-between gap-2 border-b border-slate-100 pb-2 text-sm">
          <div>
            <Link to={`/keuangan/mutasi?card=${a.cash_transaction_id}`} className="font-semibold text-brand">{a.trx_number}</Link>
            <div className="text-xs text-slate-500">{tanggal(a.trx_date)} · {bank(a.bank_account_id)}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-medium">{rupiah(a.amount)}</span>
            {owner && <button className="text-slate-400 hover:text-ink" title="Batalkan rekonsiliasi" onClick={() => undo(a)}><Undo2 size={14} /></button>}
          </div>
        </div>
      ))}
      {blocked && <p className="mt-2 text-xs text-slate-500">{blocked}</p>}
      {!owner && <p className="mt-2 text-xs text-slate-500">Pencatatan dan rekonsiliasi dana dilakukan oleh Owner di menu Mutasi & Rekonsiliasi.</p>}
      {owner && outstanding > 0 && !blocked && (
        <p className="mt-2 text-xs text-slate-500">Pembayaran tidak dicatat langsung di sini. Catat dananya sebagai kartu {DIRECTION[dir].label}, lalu rekonsiliasi ke dokumen ini.</p>
      )}

      <Modal title={`Rekonsiliasi dari kartu ${DIRECTION[dir].label}`} open={open} onClose={() => setOpen(false)} wide>
        <p className="mb-3 text-sm text-slate-500">Sisa tagihan <b className="text-ink">{rupiah(outstanding)}</b>. Pilih kartu yang masih punya sisa dana. Kartu dari {kind === 'invoice' ? 'customer' : 'supplier'} yang sama ditampilkan paling atas.</p>
        <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200">
          {cards.length === 0 && <p className="p-4 text-sm text-slate-500">Tidak ada kartu {DIRECTION[dir].label.toLowerCase()} yang masih punya sisa dana.</p>}
          {cards.map((c) => (
            <label key={c.id} className={`flex cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-sm last:border-0 ${pick?.id === c.id ? 'bg-brand-20/40' : 'hover:bg-slate-50'}`}>
              <input type="radio" name="card" checked={pick?.id === c.id} onChange={() => choose(c)} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{c.trx_number} {c.contact_id === contactId && contactId && <span className="ml-1 rounded-full bg-lime px-2 py-0.5 text-[10px]">pihak sama</span>}</div>
                <div className="truncate text-xs text-slate-500">{tanggal(c.trx_date)} · {bank(c.bank_account_id)} · {c.contacts?.organization_name || c.contacts?.name || 'tanpa kontak'}{c.reference ? ` · ${c.reference}` : ''}</div>
              </div>
              <div className="text-right"><div className="font-semibold">{rupiah(c.remaining)}</div><div className="text-xs text-slate-400">dari {rupiah(c.amount)}</div></div>
            </label>
          ))}
        </div>
        {pick && (
          <div className="mt-4 flex items-end gap-3">
            <label className="flex-1"><span className="label">Jumlah yang direkonsiliasi (Rp)</span>
              <input className="input" type="number" min="1" value={pick.amount} onChange={(e) => setPick({ ...pick, amount: e.target.value })} /></label>
          </div>
        )}
        <div className="mt-5 flex items-center justify-between gap-2">
          <Link to={newCardLink} className="flex items-center gap-1 text-sm font-semibold text-brand"><Plus size={14} />Buat kartu {DIRECTION[dir].label.toLowerCase()} baru</Link>
          <div className="flex gap-2">
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>Batal</button>
            <button className="btn btn-primary" disabled={!pick || !Number(pick.amount)} onClick={save}>Rekonsiliasi</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
