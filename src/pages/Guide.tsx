import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { AlertTriangle, EyeOff, Info, Lightbulb, PlayCircle, Printer, Search, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isSuperadmin, useAuth, can, roleName } from '../lib/auth'
import { permKeyOf } from '../lib/access'
import { useModulesOff } from '../lib/modules'
import { STAGES, WO_STAGES, ROLE_LABEL } from '../lib/format'
import { GUIDE, type Block, type Role, type Section } from '../lib/guide'
import { PageHeader } from '../components/ui'

// User guide, tailored to the reader: only the menus their role and the company's package include.
const ROLES: Role[] = ['owner', 'sales', 'production']

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i} className="font-semibold text-ink">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>)
}

const blockText = (b: Block): string => {
  switch (b.t) {
    case 'p': case 'tip': case 'warn': case 'info': return b.text
    case 'steps': case 'list': return [b.title ?? '', ...b.items].join(' ')
    case 'table': return [b.title ?? '', ...b.head, ...b.rows.flat()].join(' ')
    case 'faq': return b.items.flat().join(' ')
    case 'video': return [b.title, b.text ?? ''].join(' ')
  }
}

function BlockView({ b, fill }: { b: Block; fill: (s: string) => string }) {
  const T = (s: string) => inline(fill(s))
  const title = 'title' in b && b.title ? <div className="mb-2 font-semibold text-ink">{T(b.title)}</div> : null
  switch (b.t) {
    case 'p': return <p className="leading-relaxed">{T(b.text)}</p>
    case 'steps': return (
      <div>{title}
        <ol className="space-y-2">
          {b.items.map((it, i) => (
            <li key={i} className="flex gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">{i + 1}</span>
              <span className="leading-relaxed">{T(it)}</span>
            </li>
          ))}
        </ol>
      </div>
    )
    case 'list': return (
      <div>{title}
        <ul className="list-disc space-y-1.5 pl-5 leading-relaxed">{b.items.map((it, i) => <li key={i}>{T(it)}</li>)}</ul>
      </div>
    )
    case 'tip': case 'warn': case 'info': {
      const S = { tip: ['bg-lime/30 text-ink', Lightbulb, 'Tips'], warn: ['bg-amber-50 text-amber-900', AlertTriangle, 'Perhatian'], info: ['bg-brand-20/60 text-ink', Info, 'Info'] } as const
      const [cls, Icon, label] = S[b.t]
      return <div className={`flex gap-3 rounded-xl p-3 ${cls}`}><Icon size={18} className="mt-0.5 shrink-0" /><div className="leading-relaxed"><span className="font-semibold">{label}: </span>{T(b.text)}</div></div>
    }
    case 'table': return (
      <div>{title}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50"><tr>{b.head.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="td whitespace-normal align-top leading-relaxed">{T(c)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      </div>
    )
    case 'video': return (
      <div className="no-print">
        <div className="mb-2 flex items-center gap-2 font-semibold text-ink"><PlayCircle size={18} className="text-brand" />Video: {T(b.title)}</div>
        {b.text && <p className="mb-2 leading-relaxed">{T(b.text)}</p>}
        <video controls preload="metadata" playsInline className="w-full max-w-3xl rounded-xl border border-slate-200 bg-night" src={`${b.src}#t=2`} />
      </div>
    )
    case 'faq': return (
      <div className="space-y-2">
        {b.items.map(([q, a], i) => (
          <details key={i} className="rounded-xl border border-slate-200 p-3 open:bg-slate-50" open>
            <summary className="cursor-pointer font-semibold text-ink">{T(q)}</summary>
            <p className="mt-2 leading-relaxed">{T(a)}</p>
          </details>
        ))}
      </div>
    )
  }
}

export default function Guide() {
  const { user } = useAuth()
  const superadmin = isSuperadmin(user)
  const role = (user?.role ?? 'sales') as Role
  const off = useModulesOff()
  const { hash } = useLocation()
  const [q, setQ] = useState('')
  const [settings, setSettings] = useState<Record<string, number>>({})

  useEffect(() => {
    supabase.from('app_settings').select('key, value').then(({ data }) => {
      setSettings(Object.fromEntries(((data ?? []) as { key: string; value: number }[]).map((r) => [r.key, Number(r.value)])))
    })
  }, [])

  const fill = useMemo(() => {
    const v: Record<string, string> = {
      dp: String(settings.dp_percent ?? 50),
      dpDue: String(settings.dp_due_days ?? 7),
      pelDue: String(settings.pelunasan_due_days ?? 7),
      idle: String(settings.lead_idle_days ?? 3),
      workdays: String(settings.work_days_per_week ?? 6),
      leadStages: STAGES.map((s) => s.label).join(' → '),
      woStages: WO_STAGES.map((s) => s.label).join(' → '),
    }
    return (s: string) => s.replace(/\{(dp|dpDue|pelDue|idle|workdays|leadStages|woStages)\}/g, (_m, k: string) => v[k])
  }, [settings])

  const moduleOn = (key?: string) => !key || superadmin || !off.has(key)
  const blockOn = (b: Block) => (!b.only || b.only.includes(role)) && moduleOn(b.needs)

  // sections for this reader: role, package, then the search
  const sections = useMemo(() => {
    // a menu's section follows the reader's rights; general sections follow the role
    const mine = GUIDE.filter((s) => { const k = permKeyOf(s.module ?? null); return (k ? can(user, k) : s.roles.includes(role)) && moduleOn(s.module) })
      .map((s) => ({ ...s, blocks: s.blocks.filter(blockOn) }))
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return mine
    return mine.filter((s) => {
      const text = fill([s.title, s.summary, ...s.blocks.map(blockText)].join(' ')).toLowerCase()
      return words.every((w) => text.includes(w))
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, user, off, superadmin, q, fill])

  const groups = useMemo(() => {
    const g: { name: string; items: Section[] }[] = []
    for (const s of sections) {
      const last = g[g.length - 1]
      if (last && last.name === s.group) last.items.push(s)
      else g.push({ name: s.group, items: [s] })
    }
    return g
  }, [sections])

  // open at the section of the page the reader came from (#id)
  useEffect(() => {
    const id = decodeURIComponent(hash.replace('#', ''))
    if (!id) return
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150)
    return () => clearTimeout(t)
  }, [hash])

  const go = (id: string) => {
    history.replaceState(null, '', `#${id}`)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div>
      <PageHeader title="Panduan Penggunaan"
        subtitle={`Disusun untuk peran ${roleName(user)}: hanya menu yang bisa Anda pakai yang dijelaskan.`}
        actions={<button className="btn btn-ghost no-print" onClick={() => window.print()}><Printer size={16} />Cetak panduan</button>} />

      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="no-print lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)] lg:overflow-y-auto">
          <div className="card p-3">
            <div className="relative mb-2">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9 pr-8" placeholder="Cari di panduan…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari di panduan" />
              {q && <button className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-ink" onClick={() => setQ('')} aria-label="Hapus pencarian"><X size={15} /></button>}
            </div>
            <details className="lg:hidden" open={!!q}>
              <summary className="cursor-pointer px-2 py-1 text-sm font-semibold">Daftar isi ({sections.length})</summary>
              <Toc groups={groups} go={go} off={off} />
            </details>
            <div className="hidden lg:block"><Toc groups={groups} go={go} off={off} /></div>
          </div>
        </aside>

        <div className="min-w-0 space-y-6">
          {q && <div className="text-sm text-slate-500">{sections.length ? `${sections.length} bagian berisi "${q}".` : `Tidak ada bagian yang berisi "${q}".`}</div>}
          {groups.map((g) => (
            <div key={g.name} className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{g.name}</div>
              {g.items.map((s) => (
                <section key={s.id} id={s.id} className="card guide-section scroll-mt-20 p-5 text-sm text-slate-700 sm:p-6 lg:scroll-mt-6">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-ink">{s.title}</h2>
                    {s.module && off.has(s.module) && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500"><EyeOff size={11} />Nonaktif untuk client</span>}
                  </div>
                  <p className="mb-4 text-slate-500">{fill(s.summary)}</p>
                  {s.access && (
                    <div className="mb-4 flex flex-wrap gap-2 text-xs">
                      {ROLES.filter((r) => s.access?.[r]).map((r) => (
                        <span key={r} className={`rounded-full px-2.5 py-1 ${r === role ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600'}`}>
                          {ROLE_LABEL[r]}{r === role ? ' (Anda)' : ''}: {s.access![r]}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="space-y-5">
                    {s.blocks.map((b, i) => <BlockView key={i} b={b} fill={fill} />)}
                  </div>
                </section>
              ))}
            </div>
          ))}
          {!sections.length && !q && <div className="card p-6 text-sm text-slate-500">Belum ada panduan untuk menu Anda.</div>}
          <p className="pb-4 text-center text-xs text-slate-400">Masih bingung? Hubungi Owner atau penyedia ERP Anda.</p>
        </div>
      </div>
    </div>
  )
}

function Toc({ groups, go, off }: { groups: { name: string; items: Section[] }[]; go: (id: string) => void; off: ReadonlySet<string> }) {
  return (
    <nav className="mt-1 space-y-3">
      {groups.map((g) => (
        <div key={g.name}>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.name}</div>
          {g.items.map((s) => (
            <button key={s.id} onClick={() => go(s.id)} className="flex w-full items-center gap-1 rounded-lg px-2 py-1.5 text-left text-sm text-slate-600 hover:bg-slate-50 hover:text-ink">
              <span className="truncate">{s.title}</span>
              {s.module && off.has(s.module) && <EyeOff size={12} className="ml-auto shrink-0 text-slate-400" />}
            </button>
          ))}
        </div>
      ))}
    </nav>
  )
}
