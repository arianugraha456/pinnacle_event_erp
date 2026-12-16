import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { Logo } from './Logo'

// A4 print template shared by every printed document (quotation, invoice, PO, SPK, surat jalan, reports).
// It is only visible when printing; while it is on the page, the rest of the page is hidden in print (see index.css).

export interface CompanyProfile {
  name: string; tagline: string | null; address: string | null; phone: string | null; email: string | null
  website: string | null; npwp: string | null; bank_info: string | null
  quotation_terms: string | null; invoice_notes: string | null; po_terms: string | null
  signer_name: string | null; signer_title: string | null
}

let cache: Promise<CompanyProfile | null> | null = null
export const loadCompany = (fresh = false) => {
  if (!cache || fresh) cache = Promise.resolve(supabase.from('company_profile').select('*').maybeSingle()).then(({ data }) => (data as CompanyProfile) ?? null)
  return cache
}
export function useCompany() {
  const [c, setC] = useState<CompanyProfile | null>(null)
  useEffect(() => { loadCompany().then(setC) }, [])
  return c
}

const lines = (t: string | null | undefined) => (t ?? '').split('\n').map((s) => s.trim()).filter(Boolean)

export interface Party { label: string; name?: string | null; lines?: (string | null | undefined)[] }

export function PrintDoc({ title, number, meta = [], parties = [], children, stamp, footnote }: {
  title: string; number?: string; meta?: [string, ReactNode][]; parties?: Party[]
  children: ReactNode; stamp?: string; footnote?: string
}) {
  const c = useCompany()
  const contact = [c?.phone, c?.email, c?.website].filter(Boolean).join('  ·  ')
  return (
    <div className="print-doc hidden print:block">
      <div className="doc-page relative text-[10pt] leading-snug text-ink">
        {/* letterhead */}
        <div className="flex items-start justify-between gap-8">
          <div>
            <Logo className="h-[64px] w-[76px] text-brand" />
            <div className="mt-2 text-[8.5pt] leading-relaxed text-slate-500">
              {c?.address && <div className="max-w-[78mm] whitespace-pre-line">{c.address}</div>}
              {contact && <div>{contact}</div>}
              {c?.npwp && <div>NPWP {c.npwp}</div>}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[22pt] font-semibold uppercase leading-none tracking-[0.18em] text-ink">{title}</div>
            {number && <div className="mt-2 text-[10pt] font-semibold text-brand">{number}</div>}
            {stamp && <div className="doc-stamp">{stamp}</div>}
          </div>
        </div>
        <div className="mt-5 flex h-[3px]"><div className="w-3/4 bg-brand" /><div className="w-1/4 bg-lime" /></div>

        {/* parties + meta */}
        {(parties.length > 0 || meta.length > 0) && (
          <div className="mt-6 flex gap-8">
            <div className="flex flex-1 gap-8">
              {parties.map((p) => (
                <div key={p.label} className="min-w-0 flex-1">
                  <div className="doc-label">{p.label}</div>
                  {p.name && <div className="mt-1 font-semibold">{p.name}</div>}
                  {(p.lines ?? []).filter(Boolean).map((l, i) => <div key={i} className="whitespace-pre-line text-slate-600">{l}</div>)}
                </div>
              ))}
            </div>
            {meta.length > 0 && (
              <table className="w-[72mm] shrink-0 self-start text-[9pt]">
                <tbody>
                  {meta.map(([k, v]) => (
                    <tr key={k} className="border-b border-slate-100 last:border-0">
                      <td className="py-1 pr-3 text-slate-500">{k}</td>
                      <td className="py-1 text-right font-semibold">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <div className="mt-7">{children}</div>

        {/* footer */}
        <div className="doc-footer">
          <span>{c?.name ?? 'Pinnacle Event'}{c?.tagline ? ` · ${c.tagline}` : ''}</span>
          <span>{footnote ?? 'Dokumen ini dibuat oleh sistem Pinnacle Event ERP.'}</span>
        </div>
      </div>
    </div>
  )
}

export interface PrintRow { desc: string; sub?: string | null; qty?: number | string; unit?: string | null; price?: number; total?: number }

const fmt = (n: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(n)
const rp = (n: number) => (n < 0 ? '− ' : '') + 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.abs(n))

export function PrintItems({ rows, prices = true, qtyLabel = 'Qty', extra }: {
  rows: PrintRow[]; prices?: boolean; qtyLabel?: string; extra?: { label: string; render: (r: PrintRow, i: number) => ReactNode }
}) {
  return (
    <table className="doc-table">
      <thead>
        <tr>
          <th className="w-[9mm]">No</th>
          <th>Deskripsi</th>
          <th className="w-[24mm] text-right">{qtyLabel}</th>
          {prices && <th className="w-[30mm] text-right">Harga satuan</th>}
          {prices && <th className="w-[32mm] text-right">Jumlah</th>}
          {extra && <th className="w-[26mm] text-center">{extra.label}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="text-slate-400">{i + 1}</td>
            <td><div className="font-semibold">{r.desc}</div>{r.sub && <div className="text-[8.5pt] text-slate-500">{r.sub}</div>}</td>
            <td className="text-right tabular-nums">{typeof r.qty === 'number' ? fmt(r.qty) : r.qty}{r.unit ? ` ${r.unit}` : ''}</td>
            {prices && <td className="text-right tabular-nums">{rp(Number(r.price ?? 0))}</td>}
            {prices && <td className="text-right font-semibold tabular-nums">{rp(Number(r.total ?? 0))}</td>}
            {extra && <td className="text-center">{extra.render(r, i)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function PrintSummary({ notes, rows, grand }: {
  notes?: ReactNode; rows: [string, number | string][]; grand?: [string, number]
}) {
  return (
    <div className="doc-avoid mt-5 flex items-start justify-between gap-10">
      <div className="min-w-0 flex-1 text-[9pt]">{notes}</div>
      <div className="w-[80mm] shrink-0 text-[9.5pt]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between border-b border-slate-100 py-1.5">
            <span className="text-slate-500">{k}</span><span className="tabular-nums">{typeof v === 'number' ? rp(v) : v}</span>
          </div>
        ))}
        {grand && (
          <div className="mt-2 flex items-center justify-between rounded-md bg-night px-3 py-2.5 text-white">
            <span className="text-[9pt] uppercase tracking-[0.12em] text-white/70">{grand[0]}</span>
            <span className="text-[13pt] font-semibold tabular-nums">{rp(grand[1])}</span>
          </div>
        )}
      </div>
    </div>
  )
}

export function PrintNote({ title, text, children }: { title: string; text?: string | null; children?: ReactNode }) {
  const ls = lines(text)
  if (!ls.length && !children) return null
  return (
    <div className="doc-avoid mb-4">
      <div className="doc-label mb-1">{title}</div>
      {ls.length > 1 ? (
        <ol className="list-decimal space-y-0.5 pl-4 text-slate-600">{ls.map((l, i) => <li key={i}>{l}</li>)}</ol>
      ) : ls.length === 1 ? <p className="text-slate-600">{ls[0]}</p> : null}
      {children}
    </div>
  )
}

export function PrintSignatures({ blocks }: { blocks: { label: string; name?: string | null; title?: string | null }[] }) {
  return (
    <div className={`doc-avoid mt-10 flex gap-8 ${blocks.length === 1 ? 'justify-end' : 'justify-between'}`}>
      {blocks.map((b) => (
        <div key={b.label} className="w-[52mm] text-center text-[9pt]">
          <div className="text-slate-500">{b.label}</div>
          <div className="mt-[22mm] border-t border-ink pt-1.5 font-semibold">{b.name || ' '}</div>
          {b.title && <div className="text-[8.5pt] text-slate-500">{b.title}</div>}
        </div>
      ))}
    </div>
  )
}

export const companyLines = lines
