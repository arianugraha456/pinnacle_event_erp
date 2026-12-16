// Suggest what an unmatched bank statement line pays, like a bank-matching screen:
//   1. document numbers written in the description/reference (high confidence)
//   2. the line's customer/supplier (set, or recognised from the description) with an exact amount (medium)
//   3. one single open document anywhere with exactly that amount (low: shown, never auto-applied)
import { squash } from './cash'
import type { CashCard } from './types'

export interface OpenDoc { kind: 'invoice' | 'po'; id: string; number: string; contact_id: string | null; party: string; ref: string; date: string | null; outstanding: number }
export interface Party { id: string; name: string; organization_name: string | null; type: string }
export interface Suggestion {
  confidence: 'high' | 'medium' | 'low'
  reason: string
  contact_id: string | null
  picks: { doc: OpenDoc; amount: number }[]
}

export function detectContact(text: string, parties: Party[], dir: 'in' | 'out'): string | null {
  const t = squash(text)
  if (!t) return null
  let best: { id: string; len: number } | null = null
  for (const p of parties) {
    if (dir === 'in' ? p.type === 'supplier' : p.type === 'customer') continue
    for (const n of [p.organization_name, p.name]) {
      const k = squash(n).replace(/^(PT|CV|UD|TB|TOKO)/, '')
      if (k.length >= 5 && t.includes(k) && (!best || k.length > best.len)) best = { id: p.id, len: k.length }
    }
  }
  return best?.id ?? null
}

function fill(line: Pick<CashCard, 'remaining'>, docs: OpenDoc[]) {
  let free = line.remaining
  const picks: Suggestion['picks'] = []
  for (const d of docs) { if (free <= 0) break; const v = Math.min(d.outstanding, free); if (v > 0) { picks.push({ doc: d, amount: v }); free -= v } }
  return picks
}

export function suggest(line: CashCard, docs: OpenDoc[], parties: Party[]): Suggestion | null {
  if (line.remaining <= 0) return null
  const kind = line.direction === 'in' ? 'invoice' : 'po'
  const pool = docs.filter((d) => d.kind === kind && d.outstanding > 0)
  const text = `${line.description ?? ''} ${line.reference ?? ''}`
  const t = squash(text)

  // 1. document numbers in the text, also when written without separators or without the prefix's dashes
  const named = t ? pool.filter((d) => { const n = squash(d.number); return n.length >= 6 && t.includes(n) }) : []
  if (named.length) {
    const picks = fill(line, named)
    const contacts = new Set(named.map((d) => d.contact_id))
    return { confidence: 'high', reason: 'No. dokumen disebut di keterangan', picks, contact_id: line.contact_id ?? (contacts.size === 1 ? named[0].contact_id : null) }
  }

  // 2. same customer/supplier, exact amount (one document, or all of them together)
  const contact = line.contact_id ?? detectContact(text, parties, line.direction)
  if (contact) {
    const mine = pool.filter((d) => d.contact_id === contact).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
    const exact = mine.filter((d) => Math.abs(d.outstanding - line.remaining) < 1)
    if (exact.length) return { confidence: 'medium', reason: line.contact_id ? 'Kontak & nominal sama' : 'Nama kontak dikenali & nominal sama', contact_id: contact, picks: [{ doc: exact[0], amount: line.remaining }] }
    const sum = mine.reduce((s, d) => s + d.outstanding, 0)
    if (mine.length > 1 && Math.abs(sum - line.remaining) < 1) return { confidence: 'medium', reason: 'Melunasi semua tagihan kontak ini', contact_id: contact, picks: fill(line, mine) }
    if (mine.length) return { confidence: 'low', reason: 'Tagihan terlama kontak ini', contact_id: contact, picks: fill(line, mine) }
  }

  // 3. a single open document with exactly this amount
  const same = pool.filter((d) => Math.abs(d.outstanding - line.remaining) < 1)
  if (same.length === 1) return { confidence: 'low', reason: 'Nominal sama persis', contact_id: same[0].contact_id, picks: [{ doc: same[0], amount: line.remaining }] }
  return null
}
