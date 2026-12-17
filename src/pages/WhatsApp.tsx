import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BellRing, Bot, FileText, MessagesSquare, Smartphone } from 'lucide-react'
import { canSell, isOwner, useAuth } from '../lib/auth'
import { accColor, accountState, loadAccounts, phoneLabel, useInterval, type WaAccount } from '../lib/wa'
import { Inbox } from './whatsapp/Inbox'
import { FollowUp } from './whatsapp/FollowUp'
import { Numbers } from './whatsapp/Numbers'
import { AutoReplies } from './whatsapp/AutoReplies'
import { Templates } from './whatsapp/Templates'

const TABS = [
  { key: 'chat', label: 'Percakapan', icon: MessagesSquare, owner: false },
  { key: 'followup', label: 'Follow-up lead', icon: BellRing, owner: false },
  { key: 'nomor', label: 'Nomor', icon: Smartphone, owner: true },
  { key: 'otomatis', label: 'Balasan otomatis', icon: Bot, owner: true },
  { key: 'template', label: 'Template', icon: FileText, owner: true },
] as const

export default function WhatsApp() {
  const { user } = useAuth()
  const owner = isOwner(user)
  const [params, setParams] = useSearchParams()
  const [accounts, setAccounts] = useState<WaAccount[]>([])
  const [startChat, setStartChat] = useState<string | null>(null)
  const [due, setDue] = useState<number | null>(null)
  const tabs = TABS.filter((t) => !t.owner || owner)
  const tab = tabs.find((t) => t.key === params.get('tab'))?.key ?? 'chat'
  const go = (k: string) => setParams(k === 'chat' ? {} : { tab: k }, { replace: true })

  const reload = useCallback(() => { loadAccounts().then(setAccounts) }, [])
  useInterval(reload, 5000)
  const openChat = useCallback((id: string) => { setStartChat(id); setParams({}, { replace: true }) }, [setParams])
  const started = useCallback(() => setStartChat(null), [])

  if (!canSell(user)) return <div className="card p-10 text-center text-sm text-slate-500">WhatsApp hanya bisa dibuka oleh Owner dan Sales.</div>

  return (
    <div className="space-y-4">
      {/* banner */}
      <div className="sidebar-gradient relative overflow-hidden rounded-3xl p-5 text-white shadow-lg sm:p-6">
        <div className="pointer-events-none absolute -right-10 -top-16 h-52 w-52 rounded-full bg-lime/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-sky-400/30 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold sm:text-2xl">WhatsApp</h1>
            <p className="mt-1 max-w-xl text-sm text-white/75">Semua nomor bisnis dalam satu kotak masuk, balasan otomatis, follow-up lead, dan kirim dokumen langsung dari ERP.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {accounts.map((a) => {
              const st = accountState(a)
              return (
                <button key={a.id} onClick={() => owner && go('nomor')}
                  className="flex items-center gap-2 rounded-2xl bg-white/12 px-3 py-2 text-left backdrop-blur transition hover:bg-white/20">
                  <span className={`h-8 w-1.5 rounded-full ${accColor(a).dot}`} />
                  <span>
                    <span className="block text-xs font-semibold">{a.label}</span>
                    <span className="flex items-center gap-1.5 text-[11px] text-white/75"><span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />{a.status === 'online' && a.phone ? phoneLabel(a.phone) : st.label}</span>
                  </span>
                </button>
              )
            })}
            {accounts.length === 0 && <span className="rounded-2xl bg-white/12 px-3 py-2 text-xs">Belum ada nomor{owner ? ': buka tab Nomor' : ''}</span>}
          </div>
        </div>
      </div>

      {/* tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => go(t.key)}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition ${tab === t.key ? 'bg-brand text-white shadow-sm' : 'bg-white text-slate-600 shadow-sm hover:text-brand'}`}>
            <t.icon size={16} />{t.label}
            {t.key === 'followup' && due ? <span className={`rounded-full px-1.5 text-[11px] font-semibold ${tab === t.key ? 'bg-white text-brand' : 'bg-lime text-ink'}`}>{due}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'chat' && <Inbox accounts={accounts} startChat={startChat} onStarted={started} />}
      {tab === 'followup' && <FollowUp accounts={accounts} onOpenChat={openChat} onCount={setDue} />}
      {tab === 'nomor' && <Numbers accounts={accounts} reload={reload} />}
      {tab === 'otomatis' && <AutoReplies accounts={accounts} />}
      {tab === 'template' && <Templates />}
    </div>
  )
}
