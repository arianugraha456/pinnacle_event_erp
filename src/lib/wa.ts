import { useEffect, useRef } from 'react'
import { supabase } from './supabase'

export interface WaAccount {
  id: string; label: string; color: string; status: string; qr: string | null; phone: string | null
  command: string | null; heartbeat_at: string | null; created_at: string
}
export interface WaChat {
  id: string; account_id: string; jid: string; phone: string | null; name: string | null; contact_id: string | null
  last_message: string | null; last_message_at: string | null; unread: number
  contacts: { name: string; organization_name: string | null } | null
}
export interface WaMsg {
  id: string; direction: 'in' | 'out'; body: string; status: string; error: string | null; at: string
  auto: boolean; media_name: string | null; app_users: { full_name: string } | null
}
export interface WaTemplate { id: string; kind: 'followup' | 'document' | 'quick'; stage: string | null; doc_type: string | null; title: string; body: string; sort: number }
export interface WaRule { id: string; account_id: string | null; kind: 'greeting' | 'keyword' | 'away'; keywords: string[]; reply: string; active: boolean; sort: number }

export const ACCOUNT_COLORS: Record<string, { label: string; dot: string; chip: string; ring: string }> = {
  brand: { label: 'Biru', dot: 'bg-brand', chip: 'bg-brand-20 text-brand', ring: 'ring-brand' },
  lime: { label: 'Lime', dot: 'bg-lime', chip: 'bg-lime-20 text-ink', ring: 'ring-lime' },
  sky: { label: 'Langit', dot: 'bg-sky-400', chip: 'bg-sky-100 text-sky-800', ring: 'ring-sky-400' },
  amber: { label: 'Jingga', dot: 'bg-amber-400', chip: 'bg-amber-100 text-amber-800', ring: 'ring-amber-400' },
  rose: { label: 'Mawar', dot: 'bg-rose-400', chip: 'bg-rose-100 text-rose-800', ring: 'ring-rose-400' },
  night: { label: 'Gelap', dot: 'bg-night', chip: 'bg-night text-lime', ring: 'ring-night' },
}
export const accColor = (a?: { color: string } | null) => ACCOUNT_COLORS[a?.color ?? 'brand'] ?? ACCOUNT_COLORS.brand

export const DOC_TYPES: Record<string, string> = {
  so: 'Sales Order', invoice_dp: 'Invoice DP', invoice_pelunasan: 'Invoice Pelunasan', surat_jalan: 'Surat Jalan',
}

// the server reports every 5 s; older than this = not running
const STALE_MS = 45_000
export const live = (a: WaAccount | null | undefined) => !!a?.heartbeat_at && Date.now() - new Date(a.heartbeat_at).getTime() < STALE_MS
export const online = (a: WaAccount | null | undefined) => live(a) && a?.status === 'online'
export function accountState(a: WaAccount) {
  if (a.command === 'remove') return { label: 'Dihapus…', dot: 'bg-slate-300' }
  if (!live(a)) return { label: 'Layanan tidak aktif', dot: 'bg-slate-300' }
  if (a.status === 'online') return { label: 'Tersambung', dot: 'bg-emerald-500' }
  if (a.status === 'qr') return { label: 'Menunggu scan QR', dot: 'bg-amber-400 animate-pulse' }
  if (a.status === 'logged_out') return { label: 'Belum tersambung', dot: 'bg-slate-400' }
  return { label: 'Menyambungkan…', dot: 'bg-amber-400 animate-pulse' }
}

export const phoneLabel = (p: string | null | undefined) => (p ? '+' + p.replace(/^(\d{2})(\d{3})(\d{4})(\d+)$/, '$1 $2-$3-$4') : '')
export const chatTitle = (c: WaChat) => c.contacts?.organization_name || c.contacts?.name || c.name || phoneLabel(c.phone) || 'Tanpa nama'
export const initial = (s: string) => s.replace(/^\+/, '').slice(0, 1).toUpperCase()

// {nama}, {produk}, {nomor}, ... ; unknown placeholders are left as typed
export const fillTemplate = (body: string, vars: Record<string, string | null | undefined>) =>
  body.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : m))
export const PLACEHOLDERS = '{nama} {produk} {tanggal_acara} {nomor} {total} {sisa} {jatuh_tempo}'

export function useInterval(fn: () => void, ms: number) {
  const ref = useRef(fn)
  useEffect(() => { ref.current = fn }, [fn])
  useEffect(() => {
    ref.current()
    const t = setInterval(() => ref.current(), ms)
    return () => clearInterval(t)
  }, [ms])
}

export const loadAccounts = async () =>
  ((await supabase.from('wa_accounts').select('*').order('created_at')).data as WaAccount[] | null) ?? []

// Renders the page's printed document (PrintDoc, A4) to a PDF and returns it as base64.
// The libraries load only when a document is actually sent.
export async function printDocToPdf(): Promise<string> {
  const src = document.querySelector('.print-doc')
  if (!src) throw new Error('Dokumen cetak tidak ditemukan di halaman ini')
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')])
  const holder = document.createElement('div')
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;box-sizing:border-box;padding:14mm 15mm 16mm;background:#fff;z-index:-1'
  const clone = src.cloneNode(true) as HTMLElement
  clone.className = 'print-doc'
  clone.style.display = 'block'
  holder.appendChild(clone)
  document.body.appendChild(holder)
  try {
    await document.fonts?.ready
    const img = await toJpeg(holder, { quality: 0.9, pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true,
      // the holder sits off-screen; render it in place or the image comes out blank
      style: { position: 'static', left: '0', top: '0' } })
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
    const w = 210
    const h = (holder.offsetHeight / holder.offsetWidth) * w
    for (let y = 0; y < h - 1; y += 297) {
      if (y > 0) pdf.addPage()
      pdf.addImage(img, 'JPEG', 0, -y, w, h)
    }
    return pdf.output('datauristring').split(',')[1]
  } finally {
    holder.remove()
  }
}
