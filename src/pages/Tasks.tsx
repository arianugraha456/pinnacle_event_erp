import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth, can, isOwner } from '../lib/auth'
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader } from '../components/ui'
import { Pick } from '../components/filters'
import { errMsg, PRIORITIES, tanggal } from '../lib/format'
import { todayISO, useUsers } from '../lib/crm'

interface Task {
  kind: 'manual' | 'followup' | 'outbound' | 'retention' | 'retention_setup' | 'work_order'
  id: string; title: string; detail: string | null; due: string; user_id: string | null; user_name: string | null
  priority: 'low' | 'medium' | 'high'; link: string | null; attachment_url: string | null
}
const KIND = { manual: 'Manual', followup: 'Follow-up', outbound: 'Outbound', retention: 'Retention', retention_setup: 'Retention', work_order: 'Produksi' }

export default function Tasks() {
  const { user } = useAuth()
  const owner = isOwner(user)
  const assign = owner || can(user, 'tugas')
  const { users, name: userName } = useUsers()
  const [who, setWho] = useState('')
  const [rows, setRows] = useState<Task[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const blank = { title: '', description: '', assignee_id: '', due_date: todayISO(), priority: 'medium', attachment_url: '' }
  const [f, setF] = useState(blank)

  const load = useCallback(() => {
    supabase.rpc('my_tasks', { p_user: who && who !== 'all' ? who : null, p_all: who === 'all' }).then(({ data, error }) => {
      if (error) setError(errMsg(error))
      setRows((data as Task[]) ?? [])
    })
  }, [who])
  useEffect(load, [load])

  const create = async (e: FormEvent) => {
    e.preventDefault(); setError(null)
    const { error } = await supabase.from('tasks').insert({
      title: f.title.trim(), description: f.description || null, assignee_id: f.assignee_id || user!.id, due_date: f.due_date,
      priority: f.priority, attachment_url: f.attachment_url.trim() || null,
    })
    if (error) return setError(errMsg(error))
    setAdding(false); setF(blank); load()
  }
  const done = async (t: Task) => {
    const { error } = await supabase.rpc('task_done', { p_id: t.id })
    if (error) setError(errMsg(error)); else load()
  }

  const today = todayISO()
  const groups = [
    ['Overdue', (rows ?? []).filter((t) => t.due < today)],
    ['Due Today', (rows ?? []).filter((t) => t.due === today)],
    ['Upcoming', (rows ?? []).filter((t) => t.due > today)],
  ] as const
  const showWho = !!who

  return (
    <div>
      <PageHeader title="My Tasks" subtitle="Sampai Sabtu minggu ini. Tugas CRM selesai sendiri saat tindakannya dicatat."
        actions={<>
          {owner && <Pick label="Lihat tugas" all="Tugas saya" value={who} onChange={setWho}
            options={[['all', 'Semua orang'], ...users.filter((u) => u.is_active).map((u) => [u.id, u.full_name] as const)]} />}
          <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Tugas</button>
        </>} />
      <ErrorBox error={error} />
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map(([label, list]) => (
          <section key={label} className="card p-4">
            <h2 className="mb-3 flex items-center justify-between text-sm font-semibold">{label}
              <Badge cls={label === 'Overdue' && list.length ? 'bg-night text-lime' : 'bg-slate-100 text-ink'}>{list.length}</Badge></h2>
            {list.length === 0 && <Empty>{rows ? 'Tidak ada tugas.' : 'Memuat…'}</Empty>}
            <ul className="divide-y divide-slate-100">
              {list.map((t) => (
                <li key={t.kind + t.id} className="flex items-start gap-3 py-2.5 text-sm">
                  {t.kind === 'manual' && (t.user_id === user?.id || owner)
                    ? <button aria-label={`Selesaikan ${t.title}`} title="Selesai" className="mt-0.5 rounded border border-slate-300 p-0.5 text-transparent hover:border-brand hover:text-brand" onClick={() => done(t)}><Check size={14} /></button>
                    : <span className="mt-0.5 w-[20px]" />}
                  <div className="min-w-0 flex-1">
                    {t.link ? <Link to={t.link} className="font-medium hover:text-brand">{t.title}</Link> : <span className="font-medium">{t.title}</span>}
                    {t.detail && <div className="text-xs text-slate-500">{t.detail}</div>}
                    <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-500">
                      <span>{KIND[t.kind]}</span><span>· {tanggal(t.due)}</span>
                      {t.priority === 'high' && <span className="font-semibold text-brand">· {PRIORITIES.find((p) => p.key === t.priority)?.label}</span>}
                      {showWho && <span>· {t.user_name ?? userName(t.user_id)}</span>}
                      {t.attachment_url && /^https?:\/\//i.test(t.attachment_url) && <a className="text-brand" href={t.attachment_url} target="_blank" rel="noreferrer">· Lampiran</a>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Modal title="Tugas baru" open={adding} onClose={() => setAdding(false)}>
        <form onSubmit={create} className="space-y-3">
          <Field label="Nama tugas *"><input className="input" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Deskripsi"><textarea className="input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="PIC">
              <select className="input" value={f.assignee_id} disabled={!assign} onChange={(e) => setF({ ...f, assignee_id: e.target.value })}>
                <option value="">Saya sendiri</option>
                {assign && users.filter((u) => u.is_active && u.id !== user?.id).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            </Field>
            <Field label="Deadline *"><input className="input" type="date" required value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
            <Field label="Prioritas">
              <select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
                {PRIORITIES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </Field>
            <Field label="Lampiran (link, opsional)"><input className="input" type="url" placeholder="https://…" value={f.attachment_url} onChange={(e) => setF({ ...f, attachment_url: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end gap-2"><button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Batal</button><button className="btn btn-primary">Simpan</button></div>
        </form>
      </Modal>
    </div>
  )
}
