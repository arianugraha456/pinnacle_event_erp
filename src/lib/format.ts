export const rupiah = (n: number | null | undefined) =>
  'Rp' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(n ?? 0))

export const tanggal = (d: string | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '-'

/** Date with time (local), e.g. "16 Des 2026 14.05". A plain date (yyyy-mm-dd) shows no time. */
export const tanggalJam = (d: string | null | undefined) =>
  !d ? '-' : d.length <= 10 ? tanggal(d)
    : new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d))

export const errMsg = (e: unknown) => {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: string }).message)
  return String(e)
}

// Workflow stages (CRM leads and Work Orders) are configurable in Pengaturan → Tahapan (table workflow_stages).
// These arrays hold the defaults and are refilled in place from the database at login (lib/stages.ts).
export interface Stage {
  key: string; label: string; hint: string | null; color: string; sort_order: number
  sla_days: number | null; progress: number | null; is_system: boolean
}
// group 'brand' = Pinnacle brand palette; 'extra' = additional colours outside the brand guideline (for stage labels only)
export const STAGE_COLORS: Record<string, { label: string; cls: string; bar: string; group: 'brand' | 'extra' }> = {
  abu: { label: 'Abu-abu', cls: 'bg-slate-100 text-ink', bar: 'bg-slate-300', group: 'brand' },
  'abu-tua': { label: 'Abu-abu tua', cls: 'bg-slate-500 text-white', bar: 'bg-slate-500', group: 'brand' },
  'biru-muda': { label: 'Biru muda', cls: 'bg-brand-20 text-brand', bar: 'bg-brand-40', group: 'brand' },
  'biru-sedang': { label: 'Biru sedang', cls: 'bg-brand-60 text-white', bar: 'bg-brand-60', group: 'brand' },
  biru: { label: 'Biru', cls: 'bg-brand text-white', bar: 'bg-brand', group: 'brand' },
  'biru-tua': { label: 'Biru tua', cls: 'bg-brand-dark text-white', bar: 'bg-brand-dark', group: 'brand' },
  'lime-muda': { label: 'Lime muda', cls: 'bg-lime-20 text-ink', bar: 'bg-lime-60', group: 'brand' },
  'lime-sedang': { label: 'Lime sedang', cls: 'bg-lime-60 text-ink', bar: 'bg-lime-60', group: 'brand' },
  lime: { label: 'Lime', cls: 'bg-lime text-ink', bar: 'bg-lime', group: 'brand' },
  hitam: { label: 'Hitam', cls: 'bg-night text-lime', bar: 'bg-night', group: 'brand' },
  merah: { label: 'Merah', cls: 'bg-[#FDE2E2] text-[#9B1C1C]', bar: 'bg-[#E53E3E]', group: 'extra' },
  oranye: { label: 'Oranye', cls: 'bg-[#FFE8D5] text-[#9A3412]', bar: 'bg-[#F97316]', group: 'extra' },
  kuning: { label: 'Kuning', cls: 'bg-[#FEF6C7] text-[#854D0E]', bar: 'bg-[#EAB308]', group: 'extra' },
  hijau: { label: 'Hijau', cls: 'bg-[#DCFCE7] text-[#166534]', bar: 'bg-[#22C55E]', group: 'extra' },
  tosca: { label: 'Tosca', cls: 'bg-[#CCFBF1] text-[#115E59]', bar: 'bg-[#14B8A6]', group: 'extra' },
  ungu: { label: 'Ungu', cls: 'bg-[#EDE4FF] text-[#5B21B6]', bar: 'bg-[#8B5CF6]', group: 'extra' },
  pink: { label: 'Pink', cls: 'bg-[#FCE4F1] text-[#9D174D]', bar: 'bg-[#EC4899]', group: 'extra' },
  cokelat: { label: 'Cokelat', cls: 'bg-[#F1E6DA] text-[#6B3F1D]', bar: 'bg-[#A16207]', group: 'extra' },
}
const st = (key: string, label: string, color: string, sort_order: number, extra: Partial<Stage> = {}): Stage =>
  ({ key, label, color, sort_order, hint: null, sla_days: null, progress: null, is_system: false, ...extra })
export const STAGES: Stage[] = [
  st('new', 'Prospect', 'abu', 10, { sla_days: 1, is_system: true }), st('follow_up', 'Inquiry', 'biru-muda', 20, { sla_days: 3, is_system: true }),
  st('negotiation', 'Negotiation', 'biru', 30, { sla_days: 7, is_system: true }), st('order_confirmation', 'Order Confirmation', 'biru', 40, { sla_days: 3, is_system: true }),
  st('won', 'Won', 'lime', 90, { is_system: true }), st('lost', 'Lost', 'hitam', 99, { is_system: true }),
]
export const WO_STAGES: Stage[] = [
  st('persiapan', 'Siap Produksi', 'abu', 10, { progress: 0, is_system: true, hint: 'Desain final & bahan siap; menunggu dikerjakan' }),
  st('produksi', 'Produksi', 'biru', 20, { progress: 40, is_system: true, hint: 'Cetak / sablon / jahit' }),
  st('qc', 'QC & Packing', 'biru-muda', 80, { progress: 80, is_system: true, hint: 'Cek jumlah & spesifikasi, QC, packing' }),
  st('selesai', 'Produk Jadi', 'lime', 90, { progress: 100, is_system: true, hint: 'Jumlah & spesifikasi sesuai, QC lolos, packing selesai' }),
]
export function setStages(kind: 'lead' | 'wo', rows: Stage[]) {
  const target = kind === 'lead' ? STAGES : WO_STAGES
  if (rows.length) target.splice(0, target.length, ...[...rows].sort((a, b) => a.sort_order - b.sort_order))
}
/** open lead stages = everything except won / lost */
export const isOpenLead = (stage: string) => stage !== 'won' && stage !== 'lost'
export const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s
export const leadStage = (s: string) => STAGES.find((x) => x.key === s)
export const leadStageCls = (s: string) => STAGE_COLORS[leadStage(s)?.color ?? 'abu']?.cls ?? STAGE_COLORS.abu.cls
export const woStage = (s: string) => WO_STAGES.find((x) => x.key === s)
const woStageCls = (s: string) => STAGE_COLORS[woStage(s)?.color ?? 'abu']?.cls ?? STAGE_COLORS.abu.cls
/** WO stage -> class, kept as a record-like lookup for existing callers */
export const STAGE_CLS: Record<string, string> = new Proxy({}, { get: (_t, k) => woStageCls(String(k)) })

export const SOURCES = [
  { key: 'instagram', label: 'Instagram' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'referral', label: 'Referral' },
  { key: 'website', label: 'Website' },
  { key: 'other', label: 'Lainnya' },
] as const

export const PRIORITIES = [
  { key: 'low', label: 'Rendah' },
  { key: 'medium', label: 'Sedang' },
  { key: 'high', label: 'Tinggi' },
] as const

export const QUOTATION_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  sent: { label: 'Terkirim', cls: 'bg-brand-20 text-brand' },
  accepted: { label: 'Diterima', cls: 'bg-lime text-ink' },
  rejected: { label: 'Ditolak', cls: 'bg-night text-white' },
  revised: { label: 'Direvisi', cls: 'bg-slate-100 text-slate-500' },
}

export const INVOICE_STATUS: Record<string, { label: string; cls: string }> = {
  unpaid: { label: 'Belum Dibayar', cls: 'bg-slate-100 text-ink' },
  partial: { label: 'Dibayar Sebagian', cls: 'bg-brand-20 text-brand' },
  paid: { label: 'Lunas', cls: 'bg-lime text-ink' },
}

export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', sales: 'Sales', production: 'Produksi' }

export const woStageLabel = (s: string) => WO_STAGES.find((x) => x.key === s)?.label ?? s

export const angka = (n: number | null | undefined) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n ?? 0))

export const PRODUCT_TYPE: Record<string, string> = { manufactured: 'Produksi sendiri', maklun: 'Maklun', service: 'Jasa', raw_material: 'Bahan baku' }

export const PO_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  ordered: { label: 'Dipesan', cls: 'bg-brand-20 text-brand' },
  received: { label: 'Diterima', cls: 'bg-lime text-ink' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-night text-white' },
}
export const PO_KIND: Record<string, string> = { stock: 'PO Stok', project: 'PO Proyek' }

export const CUSTOMER_CATEGORIES = ['Organisasi kampus', 'Sekolah', 'Perusahaan', 'Event organizer', 'Komunitas', 'Instansi / yayasan', 'Lainnya'] as const
