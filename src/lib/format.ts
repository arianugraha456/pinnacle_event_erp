export const rupiah = (n: number | null | undefined) =>
  'Rp' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(n ?? 0))

export const tanggal = (d: string | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '-'

export const errMsg = (e: unknown) => {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: string }).message)
  return String(e)
}

export const STAGES = [
  { key: 'new', label: 'Lead Baru' },
  { key: 'follow_up', label: 'Follow Up' },
  { key: 'negotiation', label: 'Negosiasi' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
] as const

export const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s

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
  rejected: { label: 'Ditolak', cls: 'bg-ink text-white' },
  revised: { label: 'Direvisi', cls: 'bg-slate-100 text-slate-500' },
}

export const INVOICE_STATUS: Record<string, { label: string; cls: string }> = {
  unpaid: { label: 'Belum Dibayar', cls: 'bg-slate-100 text-ink' },
  partial: { label: 'Dibayar Sebagian', cls: 'bg-brand-20 text-brand' },
  paid: { label: 'Lunas', cls: 'bg-lime text-ink' },
}

export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', sales: 'Sales', production: 'Produksi' }

export const WO_STAGES = [
  { key: 'persiapan', label: 'Persiapan', hint: 'Cek desain, siapkan bahan & PO' },
  { key: 'produksi', label: 'Produksi', hint: 'Cetak / sablon / jahit' },
  { key: 'finishing', label: 'Finishing', hint: 'Pasang aksesoris, QC, packing' },
  { key: 'selesai', label: 'Selesai', hint: 'Siap kirim / diambil' },
] as const

export const woStageLabel = (s: string) => WO_STAGES.find((x) => x.key === s)?.label ?? s

export const angka = (n: number | null | undefined) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n ?? 0))

export const PRODUCT_TYPE: Record<string, string> = { manufactured: 'Produksi sendiri', maklun: 'Maklun', raw_material: 'Bahan baku' }

export const PO_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  ordered: { label: 'Dipesan', cls: 'bg-brand-20 text-brand' },
  received: { label: 'Diterima', cls: 'bg-lime text-ink' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-ink text-white' },
}
export const PO_KIND: Record<string, string> = { stock: 'PO Stok', project: 'PO Proyek' }

export const CUSTOMER_CATEGORIES = ['Organisasi kampus', 'Sekolah', 'Perusahaan', 'Event organizer', 'Komunitas', 'Instansi / yayasan', 'Lainnya'] as const
