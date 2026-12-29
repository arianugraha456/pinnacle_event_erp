// Rights per menu. The database enforces the same keys (private.can_any): this file only describes them and hides what a user may not use.
// Levels: 0 tidak ada · 1 lihat · 2 ubah (tambah & ubah) · 3 penuh (juga hapus & tindakan khusus).
export type Level = 0 | 1 | 2 | 3
export type Perms = Record<string, number>

export interface PermItem { key: string; label: string; desc: string; levels: Level[]; full?: string }
export interface PermGroup { title: string; items: PermItem[] }

export const LEVEL_LABEL: Record<Level, string> = { 0: 'Tidak ada', 1: 'Lihat', 2: 'Ubah', 3: 'Penuh' }
export const FLAG_LABEL: Record<Level, string> = { 0: 'Tidak', 1: 'Ya', 2: 'Ya', 3: 'Ya' }
export const LEVEL_HELP: Record<Level, string> = {
  0: 'Menu tidak tampil dan datanya tidak bisa dibuka.',
  1: 'Bisa membuka dan membaca, tanpa mengubah.',
  2: 'Bisa menambah dan mengubah data.',
  3: 'Seperti Ubah, ditambah menghapus dan tindakan khusus.',
}
export const isFlag = (it: PermItem) => it.levels.length === 2 && it.levels[1] === 1

const ALL: Level[] = [0, 1, 2, 3]
export const PERM_GROUPS: PermGroup[] = [
  { title: 'CRM', items: [
    { key: 'leads', label: 'Opportunities & Outbound', desc: 'Papan peluang, follow-up, outbound & retention', levels: ALL, full: 'hapus data, ubah catatan orang lain' },
    { key: 'kontak', label: 'Customers & Accounts', desc: 'Customer, Account, kontak, supplier', levels: ALL, full: 'hapus kontak & Account' },
    { key: 'tugas', label: 'Beri tugas ke orang lain', desc: 'Membuat tugas manual di My Tasks untuk karyawan lain', levels: [0, 1] },
  ] },
  { title: 'Penjualan', items: [
    { key: 'quotation', label: 'Quotation', desc: 'Buat, kirim, revisi, terima/tolak', levels: ALL, full: 'hapus quotation' },
    { key: 'sales-order', label: 'Sales Order', desc: 'SO, konfirmasi, desain, pengiriman, serah terima', levels: ALL, full: 'kembalikan SO ke Draft, hapus SO' },
    { key: 'invoice', label: 'Invoice', desc: 'DP & pelunasan, cetak', levels: ALL, full: 'hapus invoice' },
    { key: 'tracking', label: 'Tracking Pesanan', desc: 'Alur Opportunity sampai pelunasan', levels: [0, 1] },
  ] },
  { title: 'Produksi', items: [
    { key: 'work-order', label: 'Work Order', desc: 'Buat WO, pindah tahap, QC, catat bahan', levels: ALL, full: 'hapus WO' },
    { key: 'kapasitas', label: 'Kapasitas & Tim', desc: 'Anggota tim, kapasitas per produk', levels: [0, 1, 2] },
  ] },
  { title: 'Pembelian & Stok', items: [
    { key: 'purchase-order', label: 'Purchase Order', desc: 'PO stok, terima barang', levels: ALL, full: 'PO proyek (maklun), hapus PO' },
    { key: 'produk', label: 'Produk & Stok', desc: 'Data produk, penyesuaian stok, kartu stok', levels: ALL, full: 'hapus produk' },
  ] },
  { title: 'SDM', items: [
    { key: 'sdm', label: 'Karyawan & Absensi', desc: 'Karyawan, absensi, cuti, lembur, kasbon', levels: ALL, full: 'hapus data SDM' },
    { key: 'sdm/payroll', label: 'Payroll', desc: 'Gaji, BPJS, PPh 21, slip, posting', levels: [0, 1, 2] },
  ] },
  { title: 'Keuangan', items: [
    { key: 'keuangan/mutasi', label: 'Mutasi Bank', desc: 'Catat/upload mutasi, cocokkan ke invoice, PO, akun', levels: ALL, full: 'hapus mutasi' },
    { key: 'keuangan/kas', label: 'Rekening & Kas', desc: 'Rekening, saldo bank, transfer, biaya', levels: ALL, full: 'hapus rekening & mutasi' },
    { key: 'keuangan/laba-rugi', label: 'Laba Rugi', desc: 'Laporan laba rugi', levels: [0, 1] },
    { key: 'keuangan/neraca', label: 'Neraca', desc: 'Neraca & nilai persediaan', levels: [0, 1] },
    { key: 'keuangan/jurnal', label: 'Jurnal & Akun', desc: 'Jurnal manual, daftar akun', levels: ALL, full: 'hapus jurnal & akun' },
  ] },
  { title: 'Sistem', items: [
    { key: 'pengaturan', label: 'Pengaturan perusahaan', desc: 'Kop & dokumen, aturan bisnis, akun produk, tahapan', levels: [0, 2] },
    { key: 'pengguna', label: 'Pengguna', desc: 'Buat akun, setujui pendaftar, pilih peran, reset password (bukan akun Owner)', levels: [0, 1, 2] },
    { key: 'backup', label: 'Backup data', desc: 'Unduh salinan seluruh data', levels: [0, 1] },
    { key: 'riwayat', label: 'Riwayat semua pengguna', desc: 'Tanpa ini hanya melihat riwayat sendiri', levels: [0, 1] },
  ] },
  { title: 'Hak khusus', items: [
    { key: 'izin-produksi', label: 'Izinkan produksi tanpa DP', desc: 'Menyetujui permintaan produksi sebelum DP lunas', levels: [0, 1] },
    { key: 'hpp', label: 'Lihat HPP & margin', desc: 'Biaya bahan, maklun dan margin per pesanan', levels: [0, 1] },
  ] },
]
export const PERM_ITEMS = PERM_GROUPS.flatMap((g) => g.items)

// what the two fixed roles could do before roles became editable (used until the database has access_roles)
export const LEGACY_PERMS: Record<string, Perms> = {
  sales: { kontak: 2, leads: 2, quotation: 2, 'sales-order': 2, invoice: 2, tracking: 1, 'work-order': 1, kapasitas: 1, 'purchase-order': 1, produk: 1, hpp: 1 },
  production: { kontak: 1, leads: 1, quotation: 1, 'sales-order': 1, invoice: 1, tracking: 1, 'work-order': 2, kapasitas: 2, 'purchase-order': 2, produk: 2, hpp: 1 },
}

// the right that guards a menu path (module key = path without '/'); null = open to every signed-in user
export const permKeyOf = (moduleKey: string | null): string | null => {
  if (!moduleKey) return null
  if (moduleKey === 'sdm/saya' || moduleKey === 'tasks') return null
  if (moduleKey === 'outbound') return 'leads'
  if (moduleKey === 'sdm/payroll') return 'sdm/payroll'
  if (moduleKey === 'sdm' || moduleKey.startsWith('sdm/')) return 'sdm'
  return moduleKey
}

export interface AccessRole { id: string; name: string; description: string | null; base_role: 'sales' | 'production'; perms: Perms; is_system: boolean }

/** Short summary like "Lead: Ubah · Sales Order: Penuh · +3". */
export function permSummary(perms: Perms, max = 4) {
  const on = PERM_ITEMS.filter((i) => (perms[i.key] ?? 0) > 0)
  if (!on.length) return 'Belum ada hak'
  const txt = on.slice(0, max).map((i) => `${i.label}: ${isFlag(i) ? 'Ya' : LEVEL_LABEL[(perms[i.key] ?? 0) as Level]}`).join(' · ')
  return on.length > max ? `${txt} · +${on.length - max} lagi` : txt
}
