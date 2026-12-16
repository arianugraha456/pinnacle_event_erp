import { useCallback, useEffect, useState } from 'react'
import { Landmark, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Empty, ErrorBox, Field, ListToolbar, matches, Modal, PageHeader } from '../components/ui'
import { PeriodFilter, Pick } from '../components/filters'
import { ALL_TIME, inPeriod } from '../lib/period'
import { downloadExcel } from '../lib/excel'
import { OwnerOnly } from '../components/Owner'
import { balances, iso, type Balance } from '../lib/finance'
import { errMsg, rupiah, tanggal } from '../lib/format'

interface Bank { id: string; name: string; bank_name: string | null; account_number: string | null; coa_id: string }
interface Coa { id: string; code: string; name: string; type: string }
interface Expense { id: string; description: string; amount: number; expense_date: string; coa_id: string | null; bank_account_id: string | null }

export default function CashExpenses() {
  const { user } = useAuth()
  const [banks, setBanks] = useState<Bank[]>([])
  const [bal, setBal] = useState<Balance[]>([])
  const [coa, setCoa] = useState<Coa[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [addBank, setAddBank] = useState(false)
  const [bankForm, setBankForm] = useState({ name: '', bank_name: '', account_number: '', opening: '' })
  const [addExp, setAddExp] = useState(false)
  const [exp, setExp] = useState({ expense_date: iso(new Date()), description: '', coa_id: '', bank_account_id: '', amount: '' })
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(ALL_TIME)
  const [fCoa, setFCoa] = useState('')
  const [fBank, setFBank] = useState('')

  const load = useCallback(async () => {
    const [{ data: b }, { data: c }, { data: e }, bl] = await Promise.all([
      supabase.from('bank_accounts').select('*').order('created_at'),
      supabase.from('chart_of_accounts').select('*').order('code'),
      supabase.from('expenses').select('*').order('expense_date', { ascending: false }).limit(2000),
      balances(null, null),
    ])
    setBanks((b as Bank[]) ?? [])
    setCoa((c as Coa[]) ?? [])
    setExpenses((e as Expense[]) ?? [])
    setBal(bl)
  }, [])
  useEffect(() => { load().catch((e) => setError(errMsg(e))) }, [load])

  const balanceOf = (coaId: string) => bal.find((b) => b.account_id === coaId)?.balance ?? 0
  const unassignedBank = bal.find((b) => b.code === '1-1200')?.balance ?? 0
  const totalCash = banks.reduce((a, b) => a + balanceOf(b.coa_id), 0) + unassignedBank
  const expenseAccounts = coa.filter((c) => c.type === 'expense' && !c.code.startsWith('5-'))
  const coaName = (id: string | null) => coa.find((c) => c.id === id)?.name ?? 'Beban Lain-lain'
  const bankName = (id: string | null) => banks.find((b) => b.id === id)?.name ?? 'Bank'
  const monthStart = iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const monthExp = expenses.filter((e) => e.expense_date >= monthStart).reduce((a, e) => a + Number(e.amount), 0)

  const saveBank = async () => {
    setError(null)
    const { data, error } = await supabase.from('bank_accounts')
      .insert({ name: bankForm.name, bank_name: bankForm.bank_name || null, account_number: bankForm.account_number || null }).select().single()
    if (error) return setError(errMsg(error))
    if (Number(bankForm.opening)) {
      const modal = coa.find((c) => c.code === '3-1000')
      const { error: e2 } = await supabase.rpc('create_manual_journal', {
        p_date: iso(new Date()), p_description: `Saldo awal ${bankForm.name}`,
        p_lines: [{ account_id: (data as Bank).coa_id, debit: Number(bankForm.opening), credit: 0 }, { account_id: modal?.id, debit: 0, credit: Number(bankForm.opening) }],
      })
      if (e2) setError(errMsg(e2))
    }
    setAddBank(false)
    setBankForm({ name: '', bank_name: '', account_number: '', opening: '' })
    load()
  }

  const saveExpense = async () => {
    setError(null)
    const { error } = await supabase.from('expenses').insert({
      expense_date: exp.expense_date, description: exp.description, coa_id: exp.coa_id || null,
      bank_account_id: exp.bank_account_id || null, amount: Number(exp.amount), recorded_by: user?.id,
    })
    if (error) return setError(errMsg(error))
    setAddExp(false)
    setExp({ ...exp, description: '', amount: '' })
    load()
  }

  const removeExpense = async (e: Expense) => {
    if (!window.confirm(`Hapus biaya "${e.description}"?`)) return
    const { error } = await supabase.from('expenses').delete().eq('id', e.id)
    if (error) setError(errMsg(error))
    load()
  }

  const shownExp = expenses.filter((e) => inPeriod(e.expense_date, period) && (!fCoa || e.coa_id === fCoa) && (!fBank || e.bank_account_id === fBank) && matches(q, e.description, coaName(e.coa_id), bankName(e.bank_account_id)))

  return (
    <OwnerOnly>
      <PageHeader title="Kas, Bank & Biaya" subtitle="Saldo rekening dari jurnal; biaya operasional otomatis masuk Laba Rugi"
        actions={<>
          <button className="btn btn-ghost" onClick={() => setAddBank(true)}><Landmark size={16} />Rekening</button>
          <button className="btn btn-primary" onClick={() => { setExp((p) => ({ ...p, bank_account_id: p.bank_account_id || banks[0]?.id || '', coa_id: p.coa_id || expenseAccounts[0]?.id || '' })); setAddExp(true) }}><Plus size={16} />Catat Biaya</button>
        </>} />
      <ErrorBox error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="card brand-gradient border-transparent p-5 text-white">
          <div className="text-xs font-semibold text-white/70">Total kas & bank</div>
          <div className="mt-2 text-2xl font-semibold tracking-tight">{rupiah(totalCash)}</div>
          <div className="mt-1 text-xs text-white/80">Biaya bulan ini {rupiah(monthExp)}</div>
        </div>
        {banks.map((b) => (
          <div key={b.id} className="card p-5">
            <div className="text-xs font-semibold text-slate-500">{b.name}{b.bank_name ? ` · ${b.bank_name}` : ''}</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight">{rupiah(balanceOf(b.coa_id))}</div>
            <div className="mt-1 text-xs text-slate-500">{b.account_number ?? coa.find((c) => c.id === b.coa_id)?.code}</div>
          </div>
        ))}
        {unassignedBank !== 0 && (
          <div className="card p-5">
            <div className="text-xs font-semibold text-slate-500">Bank (belum dipilih rekening)</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight">{rupiah(unassignedBank)}</div>
            <div className="mt-1 text-xs text-slate-500">Pembayaran tanpa rekening tujuan</div>
          </div>
        )}
      </div>

      <h2 className="mb-3 text-[15px] font-semibold">Biaya operasional</h2>
      <ListToolbar q={q} onQ={setQ} placeholder="Cari keterangan, akun beban, rekening…" shown={shownExp.length} total={expenses.length}
        onExport={() => downloadExcel('biaya-operasional', 'Biaya', [
          { header: 'Tanggal', value: (e) => e.expense_date, type: 'date' },
          { header: 'Keterangan', value: (e) => e.description, width: 40 },
          { header: 'Akun beban', value: (e) => coaName(e.coa_id), width: 30 },
          { header: 'Dibayar dari', value: (e) => bankName(e.bank_account_id), width: 20 },
          { header: 'Jumlah', value: (e) => e.amount, type: 'money' },
        ], shownExp, 'Biaya Operasional')}
        onReset={period.preset || fCoa || fBank ? () => { setPeriod(ALL_TIME); setFCoa(''); setFBank('') } : undefined}>
        <PeriodFilter value={period} onChange={setPeriod} label="Tanggal" />
        <Pick label="Akun beban" all="Semua akun beban" value={fCoa} onChange={setFCoa}
          options={[...new Set(expenses.map((e) => e.coa_id).filter((x): x is string => !!x))].map((id) => [id, coaName(id)] as const)} />
        <Pick label="Rekening" all="Semua rekening" value={fBank} onChange={setFBank} options={banks.map((b) => [b.id, b.name] as const)} />
      </ListToolbar>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">Tanggal</th><th className="th">Keterangan</th><th className="th">Akun beban</th><th className="th">Dibayar dari</th><th className="th text-right">Jumlah</th><th className="th w-10" /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shownExp.map((e) => (
              <tr key={e.id} className="hover:bg-slate-50">
                <td className="td">{tanggal(e.expense_date)}</td><td className="td font-semibold">{e.description}</td>
                <td className="td">{coaName(e.coa_id)}</td><td className="td">{bankName(e.bank_account_id)}</td>
                <td className="td text-right font-semibold">{rupiah(e.amount)}</td>
                <td className="td"><button className="text-slate-400 hover:text-ink" aria-label="Hapus" onClick={() => removeExpense(e)}><Trash2 size={15} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {expenses.length === 0 && <Empty>Belum ada biaya. Catat gaji, sewa, ongkir, iklan, dll agar Laba Rugi akurat.</Empty>}
      </div>

      <Modal title="Catat Biaya" open={addExp} onClose={() => setAddExp(false)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Tanggal"><input className="input" type="date" value={exp.expense_date} onChange={(e) => setExp({ ...exp, expense_date: e.target.value })} /></Field>
          <Field label="Jumlah (Rp)"><input className="input" type="number" min="0" value={exp.amount} onChange={(e) => setExp({ ...exp, amount: e.target.value })} /></Field>
          <Field label="Keterangan" className="col-span-2"><input className="input" placeholder="mis. Gaji operator produksi Desember" value={exp.description} onChange={(e) => setExp({ ...exp, description: e.target.value })} /></Field>
          <Field label="Akun beban"><select className="input" value={exp.coa_id} onChange={(e) => setExp({ ...exp, coa_id: e.target.value })}>
            {expenseAccounts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></Field>
          <Field label="Dibayar dari"><select className="input" value={exp.bank_account_id} onChange={(e) => setExp({ ...exp, bank_account_id: e.target.value })}>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAddExp(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!exp.description || !Number(exp.amount)} onClick={saveExpense}>Simpan</button>
        </div>
      </Modal>

      <Modal title="Tambah Rekening" open={addBank} onClose={() => setAddBank(false)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Nama rekening"><input className="input" placeholder="mis. BCA Operasional" value={bankForm.name} onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })} /></Field>
          <Field label="Bank"><input className="input" placeholder="BCA" value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} /></Field>
          <Field label="No. rekening"><input className="input" value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} /></Field>
          <Field label="Saldo awal (opsional)"><input className="input" type="number" min="0" value={bankForm.opening} onChange={(e) => setBankForm({ ...bankForm, opening: e.target.value })} /></Field>
        </div>
        <p className="mt-3 text-xs text-slate-500">Saldo awal dicatat sebagai setoran Modal Pemilik.</p>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setAddBank(false)}>Batal</button>
          <button className="btn btn-primary" disabled={!bankForm.name} onClick={saveBank}>Simpan</button>
        </div>
      </Modal>
    </OwnerOnly>
  )
}
