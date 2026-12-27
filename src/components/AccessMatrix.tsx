import { Check, Eye, Minus } from 'lucide-react'

type Cell = 'full' | 'view' | 'none' | string
interface Row { area: string; desc: string; owner: Cell; sales: Cell; production: Cell }

/** What each role may do. Mirrors the database rules (RLS + triggers), which are what actually enforce it. */
const GROUPS: { title: string; rows: Row[] }[] = [
  { title: 'CRM', rows: [
    { area: 'Kontak / Mitra', desc: 'Customer & supplier', owner: 'full', sales: 'Tambah & ubah (tidak hapus)', production: 'view' },
    { area: 'Lead', desc: 'Papan lead, umur & SLA, riwayat tindak lanjut', owner: 'full', sales: 'Tambah, ubah, pindah tahap, isi riwayat', production: 'view' },
    { area: 'WhatsApp', desc: 'Chat customer dari ERP: beberapa nomor, balasan otomatis, follow-up lead, kirim dokumen', owner: 'full', sales: 'Chat, follow-up lead, kirim dokumen', production: 'none' },
  ] },
  { title: 'Penjualan', rows: [
    { area: 'Quotation', desc: 'Buat, kirim, revisi, terima/tolak', owner: 'full', sales: 'Buat, ubah, revisi', production: 'view' },
    { area: 'Sales Order', desc: 'SO, link desain, pengiriman', owner: 'full', sales: 'Buat, ubah, tandai terkirim', production: 'view' },
    { area: 'Invoice', desc: 'DP & pelunasan (terbit otomatis)', owner: 'full', sales: 'Lihat & cetak', production: 'view' },
    { area: 'Status pembayaran invoice', desc: 'Rekonsiliasi dana ke invoice', owner: 'full', sales: 'Lihat status', production: 'none' },
    { area: 'Tracking pesanan', desc: 'Lead → quotation → SO → produksi → pelunasan', owner: 'view', sales: 'view', production: 'view' },
  ] },
  { title: 'Produksi', rows: [
    { area: 'Work Order', desc: 'Buat WO (setelah DP lunas), pindah tahap, catat bahan', owner: 'full', sales: 'view', production: 'full' },
    { area: 'Kapasitas & tim', desc: 'Anggota tim, kapasitas per produk, tim per WO', owner: 'full', sales: 'view', production: 'full' },
  ] },
  { title: 'Pembelian & stok', rows: [
    { area: 'PO stok', desc: 'Pesan bahan, terima barang', owner: 'full', sales: 'view', production: 'Buat, pesan, terima barang' },
    { area: 'PO maklun (proyek)', desc: 'Pembelian untuk satu SO, langsung jadi HPP', owner: 'full', sales: 'view', production: 'view' },
    { area: 'Produk & stok', desc: 'Data produk, penyesuaian stok', owner: 'full', sales: 'view', production: 'Tambah/ubah produk, sesuaikan stok' },
  ] },
  { title: 'Keuangan', rows: [
    { area: 'Mutasi bank & pencocokan', desc: 'Upload/catat mutasi, cocokkan ke invoice, PO, atau akun', owner: 'full', sales: 'none', production: 'none' },
    { area: 'Kas, bank & biaya', desc: 'Rekening, saldo awal, catat biaya', owner: 'full', sales: 'none', production: 'none' },
    { area: 'Laporan & jurnal', desc: 'Laba rugi, neraca, jurnal, daftar akun', owner: 'full', sales: 'none', production: 'none' },
  ] },
  { title: 'Sistem', rows: [
    { area: 'Perusahaan, aturan bisnis, tahapan', desc: 'Kop & syarat dokumen, % DP, jatuh tempo, SLA, tahapan', owner: 'full', sales: 'none', production: 'none' },
    { area: 'Pengguna & akses', desc: 'Buat akun, setujui pendaftar, peran, reset password', owner: 'full', sales: 'none', production: 'none' },
    { area: 'Riwayat aktivitas', desc: 'Siapa mengubah apa dan kapan', owner: 'Semua pengguna', sales: 'Milik sendiri', production: 'Milik sendiri' },
    { area: 'Tampilan & akun saya', desc: 'Tema, ukuran teks, profil, password', owner: 'full', sales: 'full', production: 'full' },
  ] },
]

function CellView({ v }: { v: Cell }) {
  if (v === 'full') return <span className="inline-flex items-center gap-1 rounded-full bg-lime px-2 py-0.5 text-[11px] font-semibold text-ink"><Check size={11} strokeWidth={3} />Kelola</span>
  if (v === 'view') return <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"><Eye size={11} />Lihat</span>
  if (v === 'none') return <span className="text-slate-300"><Minus size={14} /></span>
  return <span className="inline-block rounded-lg bg-brand-20 px-2 py-0.5 text-[11px] leading-snug text-brand">{v}</span>
}

export function AccessMatrix() {
  return (
    <section className="card overflow-hidden">
      <div className="p-6 pb-3">
        <h2 className="font-semibold">Hak akses per peran</h2>
        <p className="text-xs text-slate-500">Aturan ini dijaga langsung oleh database, bukan hanya disembunyikan di tampilan: pengguna tanpa hak tetap ditolak walau mencoba lewat jalur lain.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead className="bg-slate-50"><tr>
            <th className="th">Area</th><th className="th w-44 text-center">Owner</th><th className="th w-44 text-center">Sales</th><th className="th w-44 text-center">Produksi</th>
          </tr></thead>
          {GROUPS.map((g) => (
            <tbody key={g.title} className="divide-y divide-slate-100">
              <tr><td colSpan={4} className="bg-slate-50/60 px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-brand">{g.title}</td></tr>
              {g.rows.map((r) => (
                <tr key={r.area}>
                  <td className="td"><div className="text-sm font-semibold">{r.area}</div><div className="text-xs text-slate-500">{r.desc}</div></td>
                  <td className="td text-center"><CellView v={r.owner} /></td>
                  <td className="td text-center"><CellView v={r.sales} /></td>
                  <td className="td text-center"><CellView v={r.production} /></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="grid gap-4 border-t border-slate-100 p-6 text-xs text-slate-600 md:grid-cols-2">
        <div><b className="text-ink">Aturan alur yang berlaku untuk semua peran</b>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>Work Order dan PO maklun baru bisa dibuat setelah invoice DP lunas.</li>
            <li>Pesanan dikonfirmasi setelah pelanggan menyetujui pesanan & desain final. Produksi mulai setelah DP terverifikasi atau izin Owner. Barang baru diserahkan setelah Produk Jadi (QC lolos) dan seluruh tagihan lunas terverifikasi.</li>
            <li>Uang masuk/keluar dicatat sebagai mutasi bank, lalu dicocokkan ke invoice, PO, atau akun biaya/pendapatan (Owner).</li>
          </ul>
        </div>
        <div><b className="text-ink">Akun</b>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>Harus selalu ada minimal satu Owner aktif.</li>
            <li>Tidak ada yang bisa mengubah peran atau menonaktifkan akunnya sendiri.</li>
            <li>Akun tidak dihapus agar riwayatnya tetap utuh; nonaktifkan bila orangnya sudah tidak bekerja.</li>
          </ul>
        </div>
      </div>
    </section>
  )
}
