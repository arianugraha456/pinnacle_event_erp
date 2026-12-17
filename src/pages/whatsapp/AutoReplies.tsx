import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Clock, Hand, KeyRound, Moon, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ErrorBox, Field, Modal } from '../../components/ui'
import { errMsg } from '../../lib/format'
import type { WaAccount, WaRule } from '../../lib/wa'

const KINDS = {
  greeting: { label: 'Salam pembuka', icon: Hand, desc: 'Dikirim saat customer memulai percakapan (chat sepi sekian jam).' },
  keyword: { label: 'Kata kunci', icon: KeyRound, desc: 'Dikirim bila pesan mengandung salah satu kata. Maks. sekali per 6 jam per chat.' },
  away: { label: 'Di luar jam kerja', icon: Moon, desc: 'Dikirim bila pesan masuk di luar jam kerja, menggantikan salam pembuka.' },
} as const
const SETTINGS = [
  { key: 'wa_work_start', label: 'Jam kerja mulai', suffix: '.00 WIB' },
  { key: 'wa_work_end', label: 'Jam kerja selesai', suffix: '.00 WIB' },
  { key: 'wa_greeting_gap_hours', label: 'Salam pembuka bila chat sepi', suffix: 'jam' },
]

// Owner: automatic replies. They run in the database when a message arrives, also while nobody has the ERP open.
export function AutoReplies({ accounts }: { accounts: WaAccount[] }) {
  const [rules, setRules] = useState<WaRule[]>([])
  const [settings, setSettings] = useState<Record<string, number>>({})
  const [edit, setEdit] = useState<Partial<WaRule> | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([
      supabase.from('wa_rules').select('*').order('kind').order('sort'),
      supabase.from('app_settings').select('key, value').in('key', [...SETTINGS.map((x) => x.key), 'work_days_per_week']),
    ])
    setRules((r.data as WaRule[]) ?? [])
    setSettings(Object.fromEntries(((s.data as { key: string; value: number }[]) ?? []).map((x) => [x.key, Number(x.value)])))
  }, [])
  useEffect(() => { load() }, [load])

  const saveSetting = async (key: string, value: number) => {
    setSettings((s) => ({ ...s, [key]: value }))
    const { error } = await supabase.from('app_settings').update({ value }).eq('key', key)
    setError(error ? errMsg(error) : null)
  }
  const toggle = async (r: WaRule) => {
    const { error } = await supabase.from('wa_rules').update({ active: !r.active }).eq('id', r.id)
    setError(error ? errMsg(error) : null); load()
  }
  const remove = async (r: WaRule) => {
    if (!confirm('Hapus balasan otomatis ini?')) return
    const { error } = await supabase.from('wa_rules').delete().eq('id', r.id)
    setError(error ? errMsg(error) : null); load()
  }
  const days = settings.work_days_per_week ?? 6

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="card p-5">
        <div className="mb-3 flex items-center gap-2 font-semibold"><Clock size={17} className="text-brand" />Jam kerja</div>
        <div className="grid gap-4 sm:grid-cols-3">
          {SETTINGS.map((s) => (
            <Field key={s.key} label={s.label}>
              <div className="flex items-center gap-2">
                <input type="number" min={0} max={s.key === 'wa_greeting_gap_hours' ? 168 : 24} className="input w-24" value={settings[s.key] ?? ''}
                  onChange={(e) => setSettings((x) => ({ ...x, [s.key]: Number(e.target.value) }))} onBlur={(e) => saveSetting(s.key, Number(e.target.value))} />
                <span className="text-xs text-slate-500">{s.suffix}</span>
              </div>
            </Field>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">Hari kerja: {days >= 7 ? 'setiap hari' : days === 6 ? 'Senin–Sabtu' : days === 5 ? 'Senin–Jumat' : `${days} hari pertama dalam seminggu`} (diatur di Pengaturan → Umum & Bisnis). Pesan lama yang ikut tersinkron tidak pernah dibalas otomatis.</p>
      </div>

      {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => {
        const K = KINDS[k]
        const list = rules.filter((r) => r.kind === k)
        return (
          <div key={k} className="card p-5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold"><K.icon size={17} className="text-brand" />{K.label}</div>
              <button className="btn btn-ghost !py-1.5 text-xs" onClick={() => setEdit({ kind: k, active: true, keywords: [] })}><Plus size={14} />Tambah</button>
            </div>
            <p className="mb-3 text-xs text-slate-500">{K.desc}</p>
            {list.length === 0 && <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">Belum ada.</div>}
            <div className="space-y-2">
              {list.map((r) => (
                <div key={r.id} className={`rounded-2xl border p-3 ${r.active ? 'border-slate-100' : 'border-dashed border-slate-200 opacity-60'}`}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      {r.kind === 'keyword' && <div className="mb-1.5 flex flex-wrap gap-1">{r.keywords.map((w) => <span key={w} className="rounded-full bg-brand-20 px-2 py-0.5 text-[11px] font-semibold text-brand">{w}</span>)}</div>}
                      <div className="whitespace-pre-wrap text-sm">{r.reply}</div>
                      <div className="mt-1 text-[11px] text-slate-400">{r.account_id ? `Hanya ${accounts.find((a) => a.id === r.account_id)?.label ?? 'nomor terhapus'}` : 'Semua nomor'}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <label className="flex cursor-pointer items-center" title={r.active ? 'Aktif' : 'Nonaktif'}>
                        <input type="checkbox" className="peer sr-only" checked={r.active} onChange={() => toggle(r)} />
                        <span className={`relative h-6 w-11 rounded-full transition ${r.active ? 'bg-brand' : 'bg-slate-200'}`}>
                          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${r.active ? 'left-[22px]' : 'left-0.5'}`} />
                        </span>
                      </label>
                      <button className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-ink" onClick={() => setEdit(r)} aria-label="Ubah"><Pencil size={15} /></button>
                      <button className="rounded-full p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600" onClick={() => remove(r)} aria-label="Hapus"><Trash2 size={15} /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      <RuleForm value={edit} accounts={accounts} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />
    </div>
  )
}

function RuleForm({ value, accounts, onClose, onSaved }: { value: Partial<WaRule> | null; accounts: WaAccount[]; onClose: () => void; onSaved: () => void }) {
  const [reply, setReply] = useState('')
  const [keywords, setKeywords] = useState('')
  const [account, setAccount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<Partial<WaRule> | null>(null)
  if (value !== key) { setKey(value); setReply(value?.reply ?? ''); setKeywords((value?.keywords ?? []).join(', ')); setAccount(value?.account_id ?? ''); setError(null) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const row = {
      kind: value!.kind, reply: reply.trim(), account_id: account || null, active: value?.active ?? true,
      keywords: value?.kind === 'keyword' ? keywords.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [],
    }
    if (value?.kind === 'keyword' && row.keywords.length === 0) return setError('Isi minimal satu kata kunci')
    const { error } = value?.id ? await supabase.from('wa_rules').update(row).eq('id', value.id) : await supabase.from('wa_rules').insert(row)
    if (error) return setError(errMsg(error))
    onSaved()
  }
  const K = value?.kind ? KINDS[value.kind] : null
  return (
    <Modal title={`${value?.id ? 'Ubah' : 'Tambah'} balasan: ${K?.label ?? ''}`} open={!!value} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        {value?.kind === 'keyword' && (
          <Field label="Kata kunci * (pisahkan dengan koma)"><input className="input" placeholder="harga, pricelist, berapa" value={keywords} onChange={(e) => setKeywords(e.target.value)} /></Field>
        )}
        <Field label="Balasan *"><textarea className="input" required rows={6} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
        <p className="-mt-2 text-xs text-slate-500">Gunakan <code className="rounded bg-slate-100 px-1">{'{nama}'}</code> untuk nama customer.</p>
        {accounts.length > 1 && (
          <Field label="Berlaku untuk">
            <select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="">Semua nomor</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>Hanya {a.label}</option>)}
            </select>
          </Field>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn btn-primary">Simpan</button>
        </div>
      </form>
    </Modal>
  )
}
