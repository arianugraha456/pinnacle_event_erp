// User guide (Panduan) content. Shown at /panduan, filtered per role and per module:
// a section or block tied to a module that the Super Admin switched off is hidden for the client.
// {tokens} are filled with live settings when the page renders (see Guide.tsx).
// **bold** is the only inline markup.
import { GUIDE_PATHS } from './guidePaths'

export type Role = 'owner' | 'sales' | 'production'

interface Common { only?: Role[]; needs?: string }
export type Block = Common & (
  | { t: 'p'; text: string }
  | { t: 'steps'; title?: string; items: string[] }
  | { t: 'list'; title?: string; items: string[] }
  | { t: 'tip' | 'warn' | 'info'; text: string }
  | { t: 'table'; title?: string; head: string[]; rows: string[][] }
  | { t: 'faq'; items: [string, string][] }
  | { t: 'video'; title: string; src: string; text?: string }
)

export interface Section {
  id: string
  group: string
  title: string
  summary: string
  module?: string
  roles: Role[]
  access?: Partial<Record<Role, string>>
  blocks: Block[]
}

const ALL: Role[] = ['owner', 'sales', 'production']
const O: Role[] = ['owner']

export const GUIDE: Section[] = [
  // ───────────────────────── Dasar
  {
    id: 'mulai', group: 'Dasar', title: 'Mulai di sini', roles: ALL,
    summary: 'Cara masuk, peran pengguna, navigasi menu, dan fitur yang sama di semua halaman.',
    blocks: [
      { t: 'video', title: 'Mengenal tampilan ERP', src: '/tutorial/00-mengenal-tampilan.mp4', text: 'Menu di kiri, profil di kanan atas, dan panduan di setiap halaman.' },
      { t: 'steps', title: 'Masuk ke ERP', items: [
        'Buka alamat ERP **pinnacle-erp.up.railway.app** di browser (Chrome, Edge, Safari atau Firefox), di komputer maupun HP.',
        'Isi **Email** dan **Password** yang diberikan Owner. Klik ikon **mata** di kolom password untuk melihat apa yang Anda ketik.',
        'Jawab **Verifikasi** (soal penjumlahan kecil) untuk membuktikan Anda bukan robot, lalu klik **Masuk**.',
        'Biarkan **Ingat saya di perangkat ini** tercentang agar tidak perlu login lagi setiap membuka ERP. Hapus centangnya di komputer bersama/umum: Anda akan keluar otomatis saat tab browser ditutup.',
        'Setelah masuk, Anda langsung berada di **Dashboard**.',
        'Ganti password awal Anda: klik nama Anda di kanan atas → **Pengaturan → Akun Saya → Ganti password** (minimal 8 karakter).',
      ] },
      { t: 'tip', text: 'Salah password **5 kali** berturut-turut membuat tombol Masuk menunggu **30 detik** sebelum bisa dicoba lagi. Di perangkat yang diingat, tekan **Keluar** di menu profil bila ingin mengakhiri sesi.' },
      { t: 'info', text: '**Lupa password?** Password tidak bisa direset sendiri. Hubungi Owner; Owner membuat password baru di Pengaturan → Penggunaes → ikon Reset password.' },
      { t: 'table', title: 'Tiga peran pengguna', head: ['Peran', 'Untuk siapa', 'Pekerjaan utama'], rows: [
        ['Owner', 'Pemilik / manajemen', 'Semua menu, termasuk Keuangan, Pengaturan, pencatatan pembayaran, dan pengguna'],
        ['Sales', 'Tim penjualan', 'Opportunities, Outbound, Customers, Quotation, Sales Order (konfirmasi pesanan, ajukan izin produksi, serahkan barang), melihat Invoice'],
        ['Produksi', 'Tim produksi & gudang', 'Work Order, Kapasitas & Tim, PO stok, Produk & Stok'],
        ['Peran lain', 'Dibuat Owner', 'Mis. Admin Keuangan, Gudang, Desainer: hak per menu diatur sendiri oleh Owner'],
      ] },
      { t: 'p', text: 'Peran Sales dan Produksi bawaan bisa **melihat** data penjualan dan produksi supaya koordinasi mudah, tetapi hanya bisa **mengubah** bagian yang menjadi tugasnya. Owner bisa mengubah hak ini, membuat peran baru, atau memberi hak khusus per orang. Aturan ini dijaga oleh sistem, bukan hanya oleh tampilan. Rincian lengkapnya ada di Pengaturan → Peran & Hak Akses (khusus Owner).' },
      { t: 'list', title: 'Navigasi', items: [
        '**Komputer:** menu ada di sisi kiri, dikelompokkan per bagian (CRM, Penjualan, Produksi, dan seterusnya). Satu klik langsung membuka halaman; menu halaman yang sedang dibuka berwarna hijau.',
        '**Profil di kanan atas:** klik nama Anda untuk membuka **Panduan**, **Pengaturan** dan **Keluar**. Ikon **?** di sebelahnya membuka panduan halaman yang sedang dibuka.',
        '**HP / tablet:** ketuk ikon **☰** di kiri atas untuk membuka menu. Di kanan atas ada ikon **?** (panduan halaman ini) dan lingkaran inisial nama Anda (Panduan, Pengaturan, Keluar).',
        'Menu yang tampil menyesuaikan peran Anda dan paket ERP perusahaan. Menu yang tidak termasuk paket tidak tampil.',
      ] },
      { t: 'list', title: 'Fitur yang sama di setiap daftar', items: [
        '**Kolom cari:** ketik nama customer, nomor dokumen, produk, dan lain-lain; daftar langsung tersaring.',
        '**Filter periode:** pilih mis. Hari ini, Minggu ini, Bulan ini, Bulan lalu, 30 hari terakhir, Kuartal ini, Tahun ini, atau **Pilih tanggal…**. Di beberapa halaman ada pilihan **Berdasarkan tanggal** (misalnya tanggal dibuat, jatuh tempo, atau tanggal event).',
        '**Reset filter:** muncul bila ada filter aktif; klik untuk kembali ke tampilan semua data.',
        '**Download Excel:** mengunduh data yang **sedang tampil** (sesuai pencarian & filter). Anda bisa memilih kolom, judul, dan baris TOTAL. Pilihan diingat untuk unduhan berikutnya.',
        '**Cetak / PDF:** dokumen (Penawaran, Invoice, PO, SPK, SO, Surat Jalan, laporan) memakai kop perusahaan. Untuk PDF, pilih **Save as PDF / Simpan sebagai PDF** di jendela cetak browser.',
        '**Tracking pesanan:** di halaman Quotation, Sales Order, Invoice, Work Order dan PO proyek ada strip alur pesanan. Klik salah satu tahap untuk membuka dokumennya.',
      ] },
      { t: 'tip', text: 'Atur tampilan sesuai selera di **Pengaturan → Tampilan**: tema Terang / Gelap / Ikuti perangkat, ukuran teks, dan kerapatan tabel. Pengaturan ini tersimpan di akun Anda dan ikut di perangkat lain.' },
    ],
  },
  {
    id: 'alur', group: 'Dasar', title: 'Alur kerja: dari Prospect sampai order selesai', roles: ALL,
    summary: 'Gambaran besar satu pesanan, siapa mengerjakan apa, dan aturan yang dijaga sistem.',
    blocks: [
      { t: 'table', head: ['#', 'Langkah', 'Siapa', 'Di menu'], rows: [
        ['1', '**Prospect / Opportunity**: catat kontak, Channel, dan Sales PIC', 'Sales', 'Opportunities'],
        ['2', 'Gali kebutuhan: produk, jumlah, spesifikasi, deadline. Penawaran cukup lewat WhatsApp; buat **Quotation** hanya bila diperlukan', 'Sales', 'Opportunities (Quotation bila perlu)'],
        ['3', 'Negosiasi: setiap follow-up punya PIC dan tanggal tindak lanjut berikutnya. Hasilnya **Lost** (isi alasan) atau **Deal**', 'Sales', 'Opportunities'],
        ['4', 'Deal → klik **Buat Order** langsung dari Opportunity atau Customer (atau **Diterima → Buat Draft SO** dari quotation). Terbentuk **Draft Sales Order**', 'Sales', 'Opportunities, Customers, Sales Order'],
        ['5', 'Di Draft SO: terima desain dari pelanggan, cek kelengkapan pesanan & kesiapan file. Bila belum lengkap, perbaiki lalu cek ulang. Siapkan salinan desain final dan isi **versi desain**', 'Sales', 'Sales Order'],
        ['6', '**Konfirmasi Pesanan & Persetujuan Desain**: pelanggan menyetujui produk, spesifikasi, jumlah, harga, deadline dan versi desain final. Bila pelanggan minta perubahan, kembali ke langkah 5. Setelah setuju, simpan **bukti persetujuan** → SO terkonfirmasi, **Opportunity Won**', 'Sales', 'Sales Order'],
        ['7', 'Otomatis: **invoice DP** terbit dan **Work Order** dibuat dengan status **Menunggu Izin Produksi** (data dari SO, tanpa input ulang)', 'Sistem', 'Invoice, Work Order'],
        ['8', 'Normal: DP sesuai kesepakatan terverifikasi (cocokkan mutasi) → WO **Siap Produksi**. Pengecualian: DP belum/kurang → Sales klik **Ajukan produksi tanpa menunggu DP** → Owner **setujui** atau **tolak** (produksi ditahan, follow up DP)', 'Owner / Sales', 'Mutasi Bank, Sales Order'],
        ['9', 'Produksi → **QC & Packing**. QC tidak lolos → kembali ke Produksi untuk diperbaiki lalu QC ulang. QC lolos (jumlah & spesifikasi sesuai, packing selesai) → **Produk Jadi**', 'Produksi', 'Work Order'],
        ['10', '**Tagih sisa pembayaran**: invoice pelunasan terbit otomatis saat Produk Jadi (bisa diterbitkan lebih awal). Penyerahan **ditahan** sampai semua tagihan lunas terverifikasi. Order partnership: kewajiban **follow** juga harus dicek dulu', 'Sales / Owner', 'Sales Order, Mutasi Bank'],
        ['11', '**Serahkan Barang**: *Diambil* (catat penerima & bukti serah terima) atau *Dikirim* (catat kurir & resi, lalu **Konfirmasi Barang Diterima**) → **Order Selesai**', 'Sales', 'Sales Order'],
        ['12', 'Partnership dengan kewajiban konten: follow up konten & collab, PIC partnership diingatkan di Dashboard sampai **Konten tayang & collab aktif** → **Partnership Selesai**', 'Sales (PIC partnership)', 'Sales Order, Dashboard'],
      ] },
      { t: 'list', title: 'Aturan yang dijaga sistem', items: [
        'Termin: **DP** (jatuh tempo {dpDue} hari sejak pesanan dikonfirmasi) dan **Pelunasan** (jatuh tempo {pelDue} hari sejak ditagih). DP diatur **per quotation / SO**: persen (default {dp}%), nominal rupiah, atau **tanpa DP**.',
        'Selama **Draft**, belum ada invoice dan Work Order. Isi pesanan (item, harga, diskon, desain final) **terkunci** setelah pelanggan menyetujui; bila pelanggan minta perubahan, Owner klik **Kembalikan ke Draft** (hanya bila belum ada pembayaran dan produksi belum mulai).',
        'Work Order keluar dari status **Menunggu Izin Produksi** hanya bila: persetujuan pelanggan tercatat **dan** DP terverifikasi, pesanan tanpa DP, **atau** Owner menyetujui permohonan produksi tanpa menunggu DP. Alasan menunggu tampil jelas: **Menunggu DP** atau **Menunggu Persetujuan Owner**.',
        'Izin Owner mencatat: order, alasan permohonan, nilai yang sudah terverifikasi dan sisa tagihan, nama Owner dan waktu keputusan, serta tanggal komitmen pembayaran pelanggan. Izin **hanya membuka produksi**: invoice tetap ditagih dan barang tidak diserahkan sebelum lunas.',
        '**Produk Jadi** hanya lewat QC yang lolos; tombol pindah tahap tidak bisa melewati QC.',
        '**Barang baru bisa diserahkan** bila Produk Jadi, PO maklun sudah diterima, semua invoice lunas terverifikasi, dan (order partnership) follow sudah dicek.',
        'Pembayaran **tidak diketik di invoice**. Semua uang masuk/keluar dicatat sebagai mutasi bank lalu dicocokkan ke invoice, PO, atau akun.',
        'Akuntansi: semua invoice pelanggan dicatat sebagai **Uang Muka Pelanggan** sampai barang diserahkan; saat diserahkan, seluruh nilai pesanan diakui sebagai pendapatan.',
        'Stok tidak boleh minus; stok bertambah dari PO yang diterima dan berkurang saat dipakai produksi atau diserahkan.',
      ] },
      { t: 'tip', text: 'Menu **Tracking Pesanan** menampilkan posisi setiap pesanan di alur ini, lengkap dengan tanggal tiap tahap dan tanda bila terlambat.' },
    ],
  },
  {
    id: 'video', group: 'Dasar', title: 'Video tutorial', roles: ALL,
    summary: 'Video bersuara langkah demi langkah: dari Opportunity sampai order selesai.',
    blocks: [
      { t: 'p', text: 'Tonton berurutan untuk memahami satu pesanan dari awal sampai selesai. Data di video adalah contoh.' },
      { t: 'info', text: 'Video direkam sebelum menu CRM diperbarui: menu "Lead" sekarang **Opportunities** dan "Kontak / Mitra" menjadi **Customers**.' },
      { t: 'video', title: 'Mengenal tampilan ERP', src: '/tutorial/00-mengenal-tampilan.mp4', text: 'Menu di kiri, profil di kanan atas, dan panduan di setiap halaman.' },
      { t: 'video', title: 'Mencatat lead baru dan membuat order', src: '/tutorial/01-lead-dan-buat-order.mp4', text: 'Lead baru, isi kebutuhan pelanggan, lalu **+ Buat Order** menjadi Draft Sales Order.' },
      { t: 'video', title: 'Melengkapi Draft dan konfirmasi pesanan', src: '/tutorial/02-draft-dan-konfirmasi-pesanan.mp4', text: 'Isi item, desain final dan DP, lalu **Konfirmasi Pesanan & Persetujuan Desain**.' },
      { t: 'video', title: 'Izin produksi tanpa menunggu DP', src: '/tutorial/03-izin-produksi.mp4', text: 'Sales mengajukan, Owner menyetujui atau menolak.' },
      { t: 'video', title: 'Work Order sampai Produk Jadi', src: '/tutorial/04-work-order-dan-qc.mp4', text: 'Mulai produksi, QC & packing, Produk Jadi.' },
      { t: 'video', title: 'Pelunasan dan serah terima barang', src: '/tutorial/05-serah-terima-barang.mp4', text: 'Serahkan barang (diambil / dikirim) dan konfirmasi diterima.' },
      { t: 'video', only: O, title: 'Mengganti logo sidebar', src: '/tutorial/06-ganti-logo-sidebar.mp4' },
    ],
  },
  {
    id: 'dashboard', group: 'Dasar', title: 'Dashboard', roles: ALL,
    summary: 'Ringkasan bisnis dan daftar pekerjaan yang perlu ditindaklanjuti hari ini.',
    blocks: [
      { t: 'list', title: 'Isi Dashboard', items: [
        '**CRM:** Acquisition, Retention, Opportunity dan Sales Activity dihitung otomatis. Owner melihat seluruh bisnis atau per karyawan; karyawan melihat kinerjanya sendiri.',
        '**Angka utama:** Penjualan bulan ini, Penawaran terbuka, Tagihan belum dibayar, dan Beban produksi 10 hari ke depan.',
        '**Perlu tindakan:** daftar pekerjaan tertunda (Opportunity perlu ditindaklanjuti, invoice lewat jatuh tempo, Draft SO menunggu persetujuan pelanggan, permohonan produksi tanpa DP untuk Owner, Menunggu DP, WO di QC, WO terlambat, PO maklun belum diterima, produk jadi belum lunas, follow partnership belum dicek, pesanan siap diserahkan, kiriman menunggu diterima, konten partnership belum tayang, stok di bawah titik pesan ulang, WO belum ada PIC). Klik baris untuk langsung membuka daftarnya.',
        '**Penjualan 6 bulan** (lanyard vs maklun), **Profitabilitas proyek** (proyek dengan margin di bawah 40% ditandai), **Customer terbesar**, **Status produksi**, **Funnel Opportunities**, dan **Tagihan yang harus ditagih**.',
      ] },
      { t: 'list', only: O, title: 'Khusus Owner', items: [
        '**Keuangan bulan ini:** pendapatan (pesanan diserahkan), HPP, margin kotor, beban operasional, laba bersih, serta saldo kas & bank, piutang, utang supplier dan persediaan.',
        '**Arus kas bulan ini** dengan proyeksi saldo 30 hari, dan grafik **Arus kas 6 bulan**.',
        'Perlu tindakan juga memuat **Utang supplier belum dibayar** dan **Mutasi bank belum dicocokkan**.',
        '**Pengingat backup** muncul bila backup data terakhir sudah lebih dari 30 hari.',
      ] },
      { t: 'tip', text: 'Jadikan "Perlu tindakan" sebagai daftar kerja harian: bila daftarnya kosong ("Semua beres"), tidak ada pekerjaan yang tertunda.' },
    ],
  },

  // ───────────────────────── CRM
  {
    id: 'tasks', group: 'CRM', title: 'My Tasks', module: 'tasks', roles: ALL,
    summary: 'Pekerjaan Anda dari semua modul: Overdue, Due Today, dan Upcoming sampai Sabtu minggu ini.',
    blocks: [
      { t: 'list', items: [
        '**Tugas otomatis** muncul dari jadwal follow-up, Outbound, Reminder Retention, keputusan Retention, dan Work Order yang ada PIC-nya. Tugas itu **selesai sendiri** saat tindakannya dicatat di modul asal (mis. Skip Reminder menutup tugas tanpa menambah KPI).',
        '**Tugas manual:** klik **+ Tugas**, isi nama, deskripsi, PIC, deadline, prioritas, dan lampiran (link). Centang kotaknya bila selesai.',
        'Memberi tugas ke orang lain hanya untuk Owner atau peran yang diberi hak **Beri tugas ke orang lain**. Owner bisa melihat tugas semua orang lewat pilihan **Lihat tugas**.',
      ] },
    ],
  },
  {
    id: 'leads', group: 'CRM', title: 'Opportunities', module: 'leads', roles: ALL,
    summary: 'Peluang transaksi dari Prospect sampai Won / Lost, dalam tampilan Kanban atau List.',
    access: { owner: 'Kelola', sales: 'Tambah, ubah, pindah tahap, isi riwayat', production: 'Lihat' },
    blocks: [
      { t: 'table', title: 'Istilah', head: ['Istilah', 'Arti'], rows: [
        ['Prospect', 'Kontak masuk yang kebutuhannya belum diketahui. Belum dihitung sebagai Opportunity'],
        ['Opportunity', 'Peluang transaksi yang kebutuhannya sudah jelas'],
        ['Customer', 'Sudah melakukan pembayaran pertama yang diverifikasi'],
        ['Account', 'Hubungan bisnis jangka panjang yang menyatukan Customer dan transaksi lintas periode'],
      ] },
      { t: 'steps', title: 'Mencatat Prospect atau Opportunity', items: [
        'Klik **+ Prospect / Opportunity**, pilih **Customer / kontak** (atau **+ Baru**).',
        'Kebutuhan belum jelas: biarkan tahap **Prospect**. Sudah jelas: pilih **Inquiry**, lalu isi produk, estimasi nilai, Channel, Contact Method.',
        'Klik **Simpan**. Sales PIC terisi otomatis.',
      ] },
      { t: 'list', title: 'Aturan perpindahan', items: [
        'Prospect → Inquiry dipindah manual. Inquiry ↔ Negotiation manual.',
        'Setiap Quotation dan Draft SO terhubung ke satu Opportunity. Bila customer punya beberapa yang aktif, pilih yang sesuai; bila belum ada, tulis kebutuhannya dan Opportunity dibuat sekaligus. Prospect yang diarsipkan harus diaktifkan lagi dulu.',
        'Menjadi **Order Confirmation** otomatis saat Draft SO dibuat, dan **Won** otomatis saat SO dikonfirmasi. Keduanya tidak bisa digeser manual.',
        '**Lost** wajib diisi alasan dan tidak bisa selama masih ada Sales Order aktif. Prospect tidak bisa Lost: **arsipkan** (bisa diaktifkan lagi).',
        'Tahap saat ini: **{leadStages}**.',
      ] },
      { t: 'list', title: 'Follow-up', items: [
        'Buka kartu → **Riwayat & follow-up** → isi update dan tanggal tindak lanjut. Tanggal itu muncul di My Tasks.',
        '**Perlu tindakan:** lewat SLA, follow-up terlambat, atau lebih dari {idle} hari tanpa update.',
      ] },
      { t: 'info', text: '**Active Pipeline Value** hanya menjumlah Inquiry, Negotiation dan Order Confirmation.' },
    ],
  },
  {
    id: 'outbound', group: 'CRM', title: 'Outbound', module: 'outbound', roles: ALL,
    summary: 'Pendekatan proaktif: Acquisition (calon baru) dan Retention (Account yang pernah membeli).',
    access: { owner: 'Kelola', sales: 'Catat pendekatan', production: 'Lihat' },
    blocks: [
      { t: 'steps', title: 'Satu siklus pendekatan', items: [
        'Buat target (**+ Target Acquisition**) atau tunggu reminder Retention.',
        'Buka barisnya → **Catat pendekatan pertama**. Inilah yang dihitung 1 KPI Outbound.',
        'Lanjutkan dengan **Catat Follow-up** atau **Direspons** (tidak menambah KPI).',
        'Bila kebutuhan sudah jelas, klik **Jadi Opportunity**: data tidak perlu diketik ulang. Bila tidak, klik **Tutup**.',
      ] },
      { t: 'list', title: 'Retention', items: [
        'Saat order pertama suatu Account **selesai** (lunas, diserahkan, kewajiban partnership beres), muncul tugas **Tentukan Retention**: aktifkan atau pilih tidak perlu.',
        'Pola: **Recurring** (siklus berulang), **Interval** (dihitung dari order selesai terakhir), **Custom** (tanggal tertentu). Satu Account punya satu pengaturan dan satu reminder aktif.',
        '**Reschedule** hanya memindah reminder ini, **Skip Reminder** melewati siklus ini, **Edit Settings** mengubah pola. Keduanya tidak menambah KPI.',
        'Reminder yang lewat tanggal tetap **Overdue** sampai ditindak. Bila Account punya Opportunity aktif, tampil di reminder.',
      ] },
      { t: 'tip', only: O, text: 'Target harian, jarak dan jumlah maksimal follow-up diatur di **Pengaturan → CRM**. Selama belum ditetapkan, biarkan kosong.' },
    ],
  },
  {
    id: 'kontak', group: 'CRM', title: 'Customers & Accounts', module: 'kontak', roles: ALL,
    summary: 'Customer terbentuk otomatis setelah pembayaran pertama; Account menyatukan riwayat lintas periode.',
    access: { owner: 'Kelola', sales: 'Tambah & ubah', production: 'Lihat' },
    blocks: [
      { t: 'list', items: [
        'Customer dan Account **tidak bisa ditambah manual**; terbentuk setelah pembayaran pertama diverifikasi. Identitas diisi bertahap; **sebelum Draft SO** wajib ada kontak dengan **nama dan No. WhatsApp**, dan **sebelum konfirmasi SO** wajib memilih **Account lama atau Account baru**.',
        'Tab **Customers**: klik baris untuk mengelola kontak (bisa lebih dari satu; yang tidak aktif dikeluarkan tanpa menghapus riwayat). Filter **Calon (belum bayar)** menampilkan kontak yang belum menjadi Customer.',
        'Tab **Accounts**: mis. Account FISIPHORIA berisi Customer FISIPHORIA 2023, 2024, dan seterusnya. Di detail Account ada Customer Type, Segment, Sales PIC, revenue, riwayat Opportunity, Outbound, SO, invoice, dan Retention.',
        'Ganti **Sales PIC** di detail Account (Owner): Opportunity aktif, Outbound berjalan dan reminder ikut pindah; riwayat lama tetap. Pindah massal ada di **Pengaturan → CRM**.',
        'Supplier dikelola di **Purchase Order → tab Supplier**.',
      ] },
    ],
  },

  {
    id: 'quotation', group: 'Penjualan', title: 'Quotation (penawaran)', module: 'quotation', roles: ALL,
    summary: 'Penawaran harga ke customer, kirim, revisi selama negosiasi, lalu terima atau tolak.',
    access: { owner: 'Kelola', sales: 'Buat, ubah, revisi, terima/tolak', production: 'Lihat' },
    blocks: [
      { t: 'steps', title: 'Membuat quotation', items: [
        'Dari **Opportunities → + Quotation**, atau dari menu Quotation → **+ Quotation Baru** → pilih customer → **Buat** (otomatis tertaut ke Opportunity aktif customer itu).',
        'Tambahkan item dengan **+ Tambah baris**: pilih **Produk**, sesuaikan **Deskripsi**, isi **Qty** dan **Harga**.',
        'Isi **Diskon** (bila ada), **Berlaku sampai**, dan **Catatan / syarat**.',
        'Klik **Simpan**. Status masih **Draft** dan masih bisa diubah.',
        'Klik **Cetak / PDF** untuk mengirim ke customer, lalu **Tandai Terkirim**.',
      ] },
      { t: 'steps', title: 'Revisi harga atau item', items: [
        'Quotation yang sudah **Terkirim** tidak bisa diubah langsung. Klik **Buat Revisi**.',
        'Versi baru dibuat dengan nomor berakhiran **-R1**, **-R2**, dan seterusnya. Versi lama ditandai **Direvisi** dan tetap tersimpan di **Histori penawaran**.',
      ] },
      { t: 'p', text: 'Quotation **tidak wajib**. Bila penawaran cukup lewat WhatsApp, langsung klik **+ Buat Order** di Opportunities atau Customers.' },
      { t: 'steps', title: 'Customer setuju', items: [
        'Buka quotation versi terbaru → klik **Diterima → Buat SO**.',
        'Isi **Tanggal event** dan **Link Google Drive** (desain dari pelanggan), lalu **Buat Draft SO**.',
        'Terbentuk **Draft Sales Order** dengan item & DP yang sama. Lanjutkan cek desain dan **Konfirmasi Pesanan & Persetujuan Desain** di halaman SO; saat itu Opportunity menjadi **Won**, invoice DP terbit dan Work Order dibuat.',
      ] },
      { t: 'list', items: [
        'Bila customer menolak, klik **Ditolak**.',
        'Status quotation: **Draft → Terkirim → Diterima / Ditolak**, atau **Direvisi** bila sudah diganti versi baru.',
        'Filter **Masa berlaku** membantu menemukan penawaran yang akan atau sudah kedaluwarsa.',
      ] },
      { t: 'tip', text: 'Atur **Uang muka (DP)** di bawah Total: **Persen**, **Nominal (Rp)**, atau **Tanpa DP**. Penawaran tercetak otomatis menampilkan nominal DP yang dibutuhkan untuk mulai produksi.' },
    ],
  },
  {
    id: 'sales-order', group: 'Penjualan', title: 'Sales Order (SO)', module: 'sales-order', roles: ALL,
    summary: 'Pesanan dari Draft sampai Order Selesai: persetujuan desain, izin produksi, tagihan, penyerahan dan partnership.',
    access: { owner: 'Kelola, izin produksi, kembalikan ke Draft', sales: 'Buat, konfirmasi, ajukan izin, serahkan', production: 'Lihat' },
    blocks: [
      { t: 'video', title: 'Melengkapi Draft dan konfirmasi pesanan', src: '/tutorial/02-draft-dan-konfirmasi-pesanan.mp4', text: 'Isi item, desain final dan DP, lalu **Konfirmasi Pesanan & Persetujuan Desain**.' },
      { t: 'video', title: 'Izin produksi tanpa menunggu DP', src: '/tutorial/03-izin-produksi.mp4', text: 'Sales mengajukan, Owner menyetujui atau menolak.' },
      { t: 'video', title: 'Pelunasan dan serah terima barang', src: '/tutorial/05-serah-terima-barang.mp4', text: 'Serahkan barang (diambil / dikirim) dan konfirmasi diterima.' },
      { t: 'p', text: 'SO dibuat dengan **+ Buat Order** (dari menu Sales Order, Opportunities atau Customers) atau dari quotation yang diterima, dan selalu dimulai sebagai **Draft**. Kolom **Tahap** di daftar: Draft, Menunggu DP / Menunggu Persetujuan Owner, Produksi / siap diserahkan, Dikirim, Order Selesai.' },
      { t: 'steps', title: 'Draft → konfirmasi pesanan', items: [
        'Isi item (produk, spesifikasi di deskripsi, jumlah, harga), **Deadline**, **File desain final** dan **Versi desain final**, lalu **Simpan**. Checklist di atas halaman menunjukkan apa yang belum lengkap.',
        'Kirim ringkasan pesanan & desain final ke pelanggan. Bila pelanggan minta perubahan, perbaiki lalu kirim ulang.',
        'Setelah pelanggan setuju, klik **Konfirmasi Pesanan & Persetujuan Desain**, pilih cara persetujuan (WhatsApp / email / tanda tangan), isi **bukti persetujuan** (link screenshot / dokumen), lalu konfirmasi.',
        'Otomatis: Opportunity menjadi **Won**, invoice DP terbit, Work Order dibuat dengan status **Menunggu Izin Produksi**, dan isi pesanan terkunci.',
      ] },
      { t: 'steps', title: 'Izin produksi', items: [
        'Normal: setelah DP sesuai kesepakatan terverifikasi (dicocokkan di Mutasi Bank), status berubah menjadi **Siap Produksi** dengan sendirinya.',
        'DP belum dibayar atau kurang, tetapi produksi perlu dimulai: klik **Ajukan produksi tanpa menunggu DP**, isi **alasan** dan **tanggal komitmen pembayaran**. Sistem mencatat nilai yang sudah terverifikasi dan sisa tagihan.',
        'Owner klik **Tinjau permohonan** → **Setujui produksi** atau **Tolak** (wajib isi alasan; produksi ditahan dan DP di-follow up).',
        'Izin hanya membuka produksi: invoice tetap ditagih dan barang tidak diserahkan sebelum lunas.',
      ] },
      { t: 'steps', title: 'Tagih sisa & serahkan barang', items: [
        'Invoice pelunasan terbit otomatis saat semua WO menjadi **Produk Jadi**. Bisa juga diterbitkan lebih awal dengan **Tagih sisa pembayaran**.',
        'Panel **Penyerahan barang** menampilkan syarat: izin produksi, Produk Jadi, barang maklun diterima, tagihan pelunasan terbit, **semua invoice lunas terverifikasi**, dan (partnership) **follow sudah dicek**.',
        'Klik **Serahkan Barang** → **Diambil pelanggan** (isi nama penerima & bukti serah terima: langsung **Order Selesai**) atau **Dikirim lewat kurir** (isi kurir & nomor resi).',
        'Untuk barang yang dikirim, setelah sampai klik **Konfirmasi Barang Diterima** (nama penerima & bukti) → **Order Selesai**.',
      ] },
      { t: 'steps', title: 'Order partnership', items: [
        'Centang **Order partnership**, pilih **PIC partnership**, tentukan kewajiban **follow** dan/atau **konten & collab**, serta **batas konten tayang**. Klik **Simpan**.',
        'Sebelum serah terima: cek follow pelanggan lalu klik **Follow sudah dicek**.',
        'Setelah Order Selesai: follow up konten & collab. Dashboard mengingatkan PIC sampai konten tayang. Isi link konten lalu klik **Konten tayang & collab aktif** → **Partnership Selesai**.',
      ] },
      { t: 'list', items: [
        '**Kembalikan ke Draft** (Owner): bila pelanggan minta perubahan setelah menyetujui. Hanya bila belum ada pembayaran dan produksi belum mulai; pesanan perlu disetujui ulang.',
        '**Batalkan SO** hanya bisa selama belum ada pembayaran dan barang belum diserahkan.',
        '**Uang muka (DP)** (persen / nominal / tanpa DP) bisa diubah selama belum ada pembayaran.',
        '**HPP & Margin proyek:** bahan baku (WO), PO maklun proyek, barang dari stok, total HPP dan margin kotor. **Cetak SO** dan **Surat Jalan** (berisi kurir & resi) untuk dokumen fisik.',
      ] },
      { t: 'warn', text: 'Tombol **Serahkan Barang** abu-abu? Lihat checklist di panel Penyerahan barang: biasanya invoice belum lunas terverifikasi atau WO belum lolos QC.' },
    ],
  },
  {
    id: 'invoice', group: 'Penjualan', title: 'Invoice', module: 'invoice', roles: ALL,
    summary: 'Tagihan DP dan Pelunasan (terbit otomatis) beserta status pembayarannya.',
    access: { owner: 'Kelola & cocokkan pembayaran', sales: 'Lihat & cetak', production: 'Lihat' },
    blocks: [
      { t: 'list', items: [
        'Invoice **tidak diketik manual**. **Invoice DP** terbit saat pesanan dikonfirmasi pelanggan; **invoice Pelunasan** terbit saat semua WO menjadi Produk Jadi atau saat Sales klik **Tagih sisa pembayaran**.',
        'Status: **Belum Dibayar**, **Dibayar Sebagian**, **Lunas**. Invoice lunas tercetak dengan cap **LUNAS**.',
        'Filter **Termin** (DP / Pelunasan) dan **Jatuh tempo** (lewat jatuh tempo / 7 hari ke depan) membantu penagihan.',
        'Di halaman invoice: **Cetak / PDF** dan **Lihat SO**. Rekening tujuan pembayaran diambil dari Pengaturan → Perusahaan & Dokumen.',
      ] },
      { t: 'steps', only: O, title: 'Mencatat pembayaran (Owner)', items: [
        'Pembayaran tidak diketik di invoice. Catat atau upload uang masuk di **Mutasi Bank**.',
        'Di panel **Pembayaran** invoice, klik **Cocokkan** lalu pilih mutasi uang masuk yang belum dicocokkan, atau **Catat mutasi baru**.',
        'Isi **Jumlah yang dicocokkan** (bisa sebagian), lalu **Cocokkan**. Status invoice berubah otomatis.',
        'Salah cocok? Klik ikon batalkan pada baris pembayaran; mutasinya kembali "belum dicocokkan".',
      ] },
      { t: 'info', only: ['sales', 'production'], text: 'Pencatatan dan pencocokan pembayaran dilakukan Owner di menu Mutasi Bank. Anda bisa memantau statusnya di sini.' },
    ],
  },
  {
    id: 'tracking', group: 'Penjualan', title: 'Tracking Pesanan', module: 'tracking', roles: ALL,
    summary: 'Satu baris per pesanan dari lead sampai lunas, lengkap dengan tanggal tiap tahap.',
    access: { owner: 'Lihat', sales: 'Lihat', production: 'Lihat' },
    blocks: [
      { t: 'list', items: [
        'Tahapan: Opportunity → Quotation (bila ada) → Sales Order (Draft → disetujui) → Invoice DP → Izin Produksi → Produksi & QC → PO maklun → Pelunasan → Penyerahan → Order Selesai → Partnership (bila ada).',
        'Klik baris untuk melihat detail tiap tahap (tanggal & jam), lalu klik tahap untuk membuka dokumennya.',
        'Tahap yang terlambat diberi tanda. Gunakan filter **Status**, **Tahap sekarang** dan **Periode**.',
        'Quotation yang masih terbuka juga ikut tampil, jadi peluang yang belum menjadi SO tetap terpantau.',
      ] },
      { t: 'tip', text: 'Saat customer menanyakan pesanannya, cari nama customer atau nomor dokumen di sini untuk menjawab posisi pesanan dengan cepat.' },
    ],
  },

  // ───────────────────────── Produksi
  {
    id: 'work-order', group: 'Produksi', title: 'Work Order (WO)', module: 'work-order', roles: ALL,
    summary: 'Perintah produksi untuk SO yang siap produksi: tahap, tim, bahan, SPK dan HPP.',
    access: { owner: 'Kelola', sales: 'Lihat', production: 'Kelola' },
    blocks: [
      { t: 'video', title: 'Work Order sampai Produk Jadi', src: '/tutorial/04-work-order-dan-qc.mp4', text: 'Mulai produksi, QC & packing, Produk Jadi.' },
      { t: 'steps', title: 'Membuat WO', items: [
        'Klik **+ Work Order** (atau **Buat Work Order** di halaman SO).',
        'Biasanya tidak perlu: WO **dibuat otomatis** saat pesanan dikonfirmasi pelanggan. Tombol ini untuk WO tambahan.',
        'Pilih **Sales Order** yang sudah dikonfirmasi pelanggan.',
        'Isi **Target selesai**, pilih **Tim produksi** (boleh lebih dari satu orang), dan **Catatan produksi** (mis. warna tali navy, kait oval, packing per 50 pcs).',
        'Klik **Buat WO**, lalu **Cetak SPK** untuk lembar kerja di lantai produksi.',
      ] },
      { t: 'p', text: 'Tahapan WO: **Menunggu Izin Produksi** (tampil dengan alasan: Menunggu DP / Menunggu Persetujuan Owner) → **{woStages}**. Klik **Mulai Produksi** setelah izin terbit, lalu **Lanjut ke QC & Packing**.' },
      { t: 'steps', title: 'QC & Packing', items: [
        'Di tahap QC & Packing, centang **Jumlah sesuai pesanan**, **Spesifikasi & desain sesuai**, dan **Packing selesai**.',
        'Semua sesuai → **QC lolos · Produk Jadi**. Invoice pelunasan terbit otomatis bila semua WO pesanan itu sudah Produk Jadi.',
        'Ada yang tidak sesuai → tulis temuan lalu **QC tidak lolos · perbaiki produksi**: WO kembali ke Produksi, lalu QC ulang. Riwayat mencatat temuannya.',
      ] },
      { t: 'steps', title: 'Mencatat pemakaian bahan baku', items: [
        'Di bagian **Pemakaian bahan baku**, pilih bahan dan isi qty, lalu **Catat**.',
        'Stok bahan berkurang otomatis dan biayanya menjadi HPP pesanan.',
        'Salah catat? Klik **Hapus** pada barisnya; stok bahan kembali dan HPP-nya terhapus.',
      ] },
      { t: 'list', items: [
        'Tampilan **Papan** (per tahap) atau **Tabel**. Filter **Tim**, **Tahap**, dan **Ketepatan** (terlambat).',
        'WO yang melewati target diberi label **Terlambat**.',
        '**Info WO:** ubah target, tim, link desain dan catatan, lalu **Simpan info**.',
        '**HPP & margin:** nilai SO, bahan baku, maklun/barang jadi, total HPP dan margin.',
        '**Riwayat** mencatat setiap perubahan tahap.',
      ] },
      { t: 'warn', text: 'Bahan baku harus terdaftar sebagai produk bertipe **Bahan baku** di Produk & Stok dan stoknya cukup. Stok tidak boleh minus.' },
    ],
  },
  {
    id: 'kapasitas', group: 'Produksi', title: 'Kapasitas & Tim', module: 'kapasitas', roles: ALL,
    summary: 'Beban produksi dibanding kapasitas tim, per produk dan per orang, dan antrian pesanan.',
    access: { owner: 'Kelola', sales: 'Lihat', production: 'Kelola' },
    blocks: [
      { t: 'list', title: 'Membaca halaman ini', items: [
        '**Beban 10 hari kerja ke depan** dibanding kapasitas tim: **Aman**, **Hampir penuh** (di atas 80%), atau **Overload** (di atas 100%).',
        '**Antrian kerja:** berapa hari kerja sampai order baru paling cepat bisa mulai. Gunakan ini untuk menjawab customer soal waktu pengerjaan.',
        'Grafik **Beban harian vs kapasitas** dan ringkasan **Per minggu**.',
        '**Pesanan dalam antrian produksi:** semua WO berjalan, termasuk SO yang siap produksi tapi belum dibuatkan WO ("Buat WO dulu").',
      ] },
      { t: 'steps', title: 'Menyiapkan data kapasitas', items: [
        'Klik **Anggota tim** untuk menambah anggota: **Nama**, **Posisi / keahlian**, **Kapasitas standar (pcs / hari)**, **Catatan**, dan centang **Aktif**.',
        'Di tabel **Kapasitas per produk**, isi **Kapasitas tim (pcs/hari)** untuk setiap produk produksi sendiri. Bila kosong, dipakai jumlah kapasitas standar anggota tim.',
        'Tentukan tim untuk setiap WO di daftar pesanan supaya beban per orang terhitung.',
      ] },
      { t: 'list', items: [
        'Sisa pekerjaan dihitung dari qty × (100% − progres tahap WO). Progres tiap tahap diatur Owner di Pengaturan → Tahapan.',
        'Hari Minggu libur; hari Sabtu ikut libur bila hari kerja diatur 5 hari. Saat ini: **{workdays} hari kerja per minggu**.',
      ] },
      { t: 'p', only: O, text: 'Owner bisa mengubah hari kerja lewat tombol **Pengaturan** di halaman ini.' },
    ],
  },

  // ───────────────────────── Pembelian & Stok
  {
    id: 'purchase-order', group: 'Pembelian & Stok', title: 'Purchase Order (PO)', module: 'purchase-order', roles: ALL,
    summary: 'Pembelian ke supplier: PO stok untuk restock, PO proyek untuk barang maklun satu pesanan.',
    access: { owner: 'Kelola', sales: 'Lihat', production: 'PO stok: buat, pesan, terima barang' },
    blocks: [
      { t: 'table', title: 'Dua jenis PO', head: ['Jenis', 'Kapan dipakai', 'Saat barang diterima'], rows: [
        ['**PO Stok**', 'Restock bahan / barang rutin. Tidak menunggu DP. Bisa dibuat Produksi & Owner', 'Stok bertambah; harga pokok dihitung ulang (rata-rata bergerak)'],
        ['**PO Proyek**', 'Barang maklun / pesanan khusus untuk **satu SO**. Butuh SO siap produksi. Perlu hak Purchase Order: Penuh (Owner selalu bisa)', 'Biayanya langsung menjadi HPP pesanan itu; stok gudang tidak berubah'],
      ] },
      { t: 'steps', title: 'Membuat PO', items: [
        'Klik **PO Baru** (PO proyek juga bisa dari halaman SO → **Buat PO Proyek**).',
        'Pilih **Jenis PO**, **Sales Order** (untuk PO proyek), **Supplier**, **Perkiraan barang datang** dan **Catatan**, lalu **Buat PO**.',
        'Di halaman PO, tambah barang dengan **+ Tambah baris**: pilih **Produk**, isi **Qty** dan **Harga beli**, lalu **Simpan**.',
        'Cetak / PDF bila perlu, lalu klik **Tandai Dipesan** setelah PO dikirim ke supplier.',
        'Saat barang datang dan sudah dicek, klik **Barang Diterima**.',
      ] },
      { t: 'list', items: [
        'Status: **Draft → Dipesan → Diterima**, atau **Dibatalkan** (tombol **Batalkan**).',
        'Kartu ringkasan: **Menunggu barang datang**, **Nilai PO dalam pesanan**, dan **Utang ke supplier**.',
        'PO proyek yang belum Diterima **menahan pengiriman** SO-nya.',
      ] },
      { t: 'steps', only: O, title: 'Membayar supplier (Owner)', items: [
        'Catat atau upload uang keluar di **Mutasi Bank**.',
        'Cocokkan mutasi itu ke PO yang sudah Diterima (tab **PO supplier**), atau dari panel **Pembayaran** di halaman PO.',
        'Uang muka sebelum barang datang dibiarkan sebagai mutasi keluar yang belum dicocokkan; cocokkan setelah PO diterima.',
      ] },
    ],
  },
  {
    id: 'produk', group: 'Pembelian & Stok', title: 'Produk & Stok', module: 'produk', roles: ALL,
    summary: 'Daftar produk, stok, akun akuntansi per barang, nilai persediaan, kartu stok, dan penyesuaian stok.',
    access: { owner: 'Kelola', sales: 'Lihat', production: 'Tambah/ubah produk, sesuaikan stok' },
    blocks: [
      { t: 'steps', title: 'Impor SKU dari file', items: [
        'Klik **Impor SKU** dan pilih file Excel/CSV berkolom **SKU, Nama, Tipe, Satuan** (opsional **Harga pokok**, **Reorder di**).',
        'Periksa pratinjau: SKU ganda, kolom kosong dan satuan tidak dikenal harus diperbaiki di file dulu.',
        'Klik **Impor**. Mengimpor ulang hanya memperbarui SKU yang sama. Stok awal diisi terpisah lewat **Sesuaikan**.',
      ] },
      { t: 'table', title: 'Jenis produk', head: ['Tipe', 'Contoh', 'Stok dipantau?'], rows: [
        ['Produksi sendiri', 'Lanyard / tali yang dibuat per pesanan', 'Tidak (dibuat per pesanan, butuh WO)'],
        ['Maklun', 'Gelang, ID card, pin, aksesoris dari supplier', 'Ya'],
        ['Bahan baku', 'Tali, kait, tinta, plastik packing', 'Ya (dipakai di WO)'],
        ['Jasa', 'Desain, ongkir, layanan tambahan', 'Tidak (tanpa stok, WO, atau PO)'],
      ] },
      { t: 'steps', title: 'Menambah produk', items: [
        'Klik **+ Produk**.',
        'Isi **SKU**, **Nama**, **Tipe**, **Satuan**, **Harga pokok / satuan**, dan **Reorder point (stok minimum)**.',
        'Centang **Stok reguler** untuk barang yang rutin distok. Matikan untuk barang ad-hoc yang hanya dibeli per pesanan lewat PO proyek.',
        'Klik **Simpan**.',
      ] },
      { t: 'steps', title: 'Stok awal & stok opname', items: [
        'Pada baris produk, klik **Sesuaikan**.',
        'Isi **Perubahan qty** (angka positif menambah, negatif mengurangi) dan **Alasan** (mis. Stok awal, Penyesuaian stok opname).',
        'Klik **Simpan**. Penyesuaian tercatat di riwayat dan jurnal.',
        'Alasan yang diawali **Stok awal** dicatat sebagai modal awal (3-1000). Selain itu, selisihnya masuk **akun selisih stok** produk.',
      ] },
      { t: 'table', title: 'Akun akuntansi per barang', head: ['Akun', 'Dipakai saat'], rows: [
        ['Akun pendapatan', 'Invoice pelunasan terbit dan pengakuan DP saat barang dikirim (dibagi per produk sesuai nilai barisnya)'],
        ['Akun HPP', 'Bahan dipakai di WO, barang stok dikirim, atau PO proyek diterima'],
        ['Akun persediaan', 'Nilai stok: bertambah saat PO stok diterima, berkurang saat dipakai / dikirim'],
        ['Akun selisih stok', 'Penyesuaian / stok opname (selain stok awal)'],
      ] },
      { t: 'list', only: O, items: [
        'Klik nama produk → bagian **Akun akuntansi**. Kosongkan untuk memakai default jenis produknya (**Pengaturan → Akun Produk**).',
        'Mengganti akun persediaan otomatis memindahkan nilai stok yang ada ke akun baru dengan jurnal, jadi Neraca tetap cocok.',
        'Perubahan akun berlaku untuk transaksi berikutnya; jurnal lama tidak diubah.',
      ] },
      { t: 'list', title: 'Nilai persediaan & kartu stok', items: [
        'Tab **Nilai persediaan & akun**: nilai stok per akun persediaan dibandingkan saldo buku besar (harus **cocok**), lalu tiap produk dengan stok, harga pokok, nilai, dan keempat akunnya. Bisa difilter dan diunduh ke Excel.',
        '**Kartu stok** (di tiap baris): semua pergerakan barang (PO diterima, pemakaian WO, pengiriman SO, penyesuaian) dengan saldo berjalan.',
      ] },
      { t: 'list', items: [
        'Filter **Kondisi stok**: **Perlu reorder**, **Overstock**, **Tidak bergerak 90 hari**.',
        'Klik **Buat PO stok untuk barang menipis** untuk membuat PO berisi barang yang stoknya di bawah reorder point.',
        'Nilai persediaan dihitung dari stok × harga pokok rata-rata.',
      ] },
    ],
  },

  // ───────────────────────── SDM (HRIS)
  {
    id: 'sdm', group: 'SDM', title: 'Ringkasan SDM', module: 'sdm', roles: O,
    summary: 'Kehadiran hari ini, pengajuan yang menunggu, kontrak berakhir dan ulang tahun.',
    blocks: [
      { t: 'list', items: [
        'Jumlah karyawan hadir hari ini dan per departemen.',
        '**Cuti / izin menunggu**, **Lembur menunggu**, dan **Kasbon belum lunas**: klik untuk memproses.',
        '**Absensi hari ini** (siapa belum absen / tidak masuk), **Kontrak berakhir ≤ 30 hari**, dan **Ulang tahun bulan ini**.',
      ] },
    ],
  },
  {
    id: 'sdm-karyawan', group: 'SDM', title: 'Karyawan', module: 'sdm/karyawan', roles: O,
    summary: 'Data pribadi, pekerjaan, gaji & BPJS, dan rekening karyawan.',
    blocks: [
      { t: 'steps', items: [
        'Klik **Tambah karyawan**.',
        'Tab **Data pribadi:** nama, jenis kelamin, status PTKP, alamat, kontak darurat.',
        'Tab **Pekerjaan:** jabatan, departemen, jenis karyawan, tanggal masuk, **Akun ERP** (agar bisa absen & melihat slip sendiri), anggota tim produksi, jatah cuti, dan **Boleh absen di luar lokasi kantor** (untuk sales lapangan).',
        'Tab **Gaji & BPJS:** gaji pokok / upah harian, tunjangan, keikutsertaan BPJS dan PPh 21.',
        'Tab **Rekening & catatan:** bank dan nomor rekening untuk transfer gaji.',
      ] },
      { t: 'warn', text: 'Status PTKP dan data gaji memengaruhi perhitungan PPh 21 dan BPJS. Pastikan benar sebelum menghitung payroll.' },
    ],
  },
  {
    id: 'sdm-absensi', group: 'SDM', title: 'Absensi', module: 'sdm/absensi', roles: O,
    summary: 'Absensi harian, rekap bulanan, dan lokasi absen.',
    blocks: [
      { t: 'list', items: [
        '**Harian:** pilih tanggal, isi status tiap karyawan (hadir, izin, sakit, alpha, dan lain-lain), jam masuk/pulang. **Tandai sisanya hadir** mempercepat pengisian.',
        '**Rekap bulanan:** hadir, izin, alpha, telat per karyawan, bisa diunduh Excel.',
        'Karyawan yang punya akun ERP absen sendiri dari **Absen & Slip Saya**.',
      ] },
      { t: 'steps', title: 'Membatasi absen di lokasi kantor', items: [
        'Klik **Lokasi absen** → **Tambah lokasi**.',
        'Isi **Nama lokasi**, **Radius (meter)**, dan koordinat atau tautan Google Maps (atau klik **Posisi saya** saat berada di lokasi).',
        'Klik **Simpan lokasi**. Selama ada lokasi aktif, absen mandiri di luar radius ditolak.',
      ] },
      { t: 'info', text: 'Karyawan yang dicentang "Boleh absen di luar lokasi kantor" tidak dibatasi. Pembatasan bisa dimatikan sementara di Payroll → Pengaturan.' },
    ],
  },
  {
    id: 'sdm-cuti', group: 'SDM', title: 'Cuti & Izin', module: 'sdm/cuti', roles: O,
    summary: 'Pengajuan cuti/izin, saldo cuti tahunan, dan hari libur.',
    blocks: [
      { t: 'list', items: [
        'Pengajuan dari karyawan masuk ke daftar: klik **Setujui** atau **Tolak**. **Batalkan persetujuan** bisa untuk cuti yang belum lewat.',
        '**Catat cuti / izin** untuk mencatat atas nama karyawan (bisa langsung disetujui). Hanya hari kerja yang dihitung.',
        'Tabel saldo: jatah, terpakai, sisa cuti tahunan per karyawan.',
        'Isi **hari libur** (tanggal & nama libur) setiap awal tahun supaya absensi, cuti dan lembur terhitung benar.',
      ] },
    ],
  },
  {
    id: 'sdm-lembur', group: 'SDM', title: 'Lembur', module: 'sdm/lembur', roles: O,
    summary: 'Pengajuan dan pencatatan lembur, otomatis masuk payroll.',
    blocks: [
      { t: 'list', items: [
        '**Setujui** atau **Tolak** pengajuan lembur, atau **Catat lembur** sendiri (tanggal, jumlah jam, hari kerja/libur, pekerjaan).',
        'Lembur yang disetujui otomatis masuk payroll bulan itu. Upah per jam = 1/173 upah sebulan (Kepmen 102/2004).',
      ] },
    ],
  },
  {
    id: 'sdm-kasbon', group: 'SDM', title: 'Kasbon', module: 'sdm/kasbon', roles: O,
    summary: 'Pinjaman karyawan dan cicilannya.',
    blocks: [
      { t: 'steps', items: [
        'Klik **Kasbon baru**: pilih karyawan, tanggal, jumlah, cicilan per bulan, dan keperluan.',
        'Uangnya keluar lewat rekening: di **Mutasi Bank**, cocokkan mutasi keluar itu ke akun **1-1600 Piutang Karyawan (Kasbon)**.',
        'Cicilan dipotong otomatis saat payroll diposting, atau gunakan **Bayar tunai**.',
      ] },
    ],
  },
  {
    id: 'sdm-payroll', group: 'SDM', title: 'Payroll', module: 'sdm/payroll', roles: O,
    summary: 'Gaji bulanan lengkap dengan BPJS, PPh 21, slip gaji dan jurnal.',
    blocks: [
      { t: 'steps', items: [
        'Pilih **Periode gaji**, lalu klik **Hitung gaji periode ini**.',
        'Buka periode → periksa tiap karyawan. Klik baris untuk menambah **Bonus / insentif**, **Pendapatan lain** (THR, rapel), **Potongan lain**, dan catatan slip.',
        'Klik **Hitung ulang** bila data absensi, lembur atau karyawan berubah.',
        'Bila sudah benar, klik **Posting** dan isi tanggal bayar. Jurnal gaji tercatat dan cicilan kasbon terpotong.',
        'Unduh **Excel transfer bank** untuk transfer gaji. Saat gaji ditransfer, cocokkan mutasi keluarnya di Mutasi Bank ke **2-1500 Utang Gaji**; setoran BPJS ke **2-1600** dan PPh 21 ke **2-1700**.',
      ] },
      { t: 'warn', text: 'Periode yang sudah diposting terkunci. Gunakan **Batalkan posting** bila perlu mengubah (hanya bila periode setelahnya belum diposting). Pastikan tarif BPJS dan PPh 21 di **Pengaturan** sudah dicek akuntan Anda.' },
    ],
  },
  {
    id: 'sdm-saya', group: 'SDM', title: 'Absen & Slip Saya', module: 'sdm/saya', roles: ALL,
    summary: 'Absen masuk/pulang dari HP, pengajuan cuti & lembur, dan slip gaji pribadi.',
    blocks: [
      { t: 'steps', items: [
        'Buka **Absen & Slip Saya**, lalu klik **Absen masuk** saat tiba dan **Absen pulang** saat selesai. Izinkan akses lokasi di browser.',
        'Bila absen ditolak karena lokasi, pastikan Anda berada di area kantor dan GPS HP aktif dengan sinyal baik.',
        'Ajukan cuti atau izin lewat **Ajukan cuti / izin**, dan lembur lewat **Ajukan lembur**. Pengajuan yang belum diputuskan bisa **Batalkan**.',
        'Slip gaji muncul setelah payroll diposting; klik **Cetak / simpan PDF**.',
      ] },
      { t: 'info', text: 'Bila muncul pesan akun belum terhubung, minta Owner menghubungkan akun Anda di SDM → Karyawan → Pekerjaan → Akun ERP.' },
    ],
  },

  // ───────────────────────── Keuangan
  {
    id: 'mutasi', group: 'Keuangan', title: 'Mutasi Bank & pencocokan', module: 'keuangan/mutasi', roles: O,
    summary: 'Semua uang masuk & keluar dicatat di sini, lalu dicocokkan ke invoice, PO, atau akun.',
    blocks: [
      { t: 'p', text: 'Prinsipnya: **setiap uang masuk atau keluar = satu baris mutasi** (KM = masuk, KK = keluar). Baris itu lalu **dicocokkan** ke dokumen atau akun yang sesuai. Jurnal dibuat otomatis.' },
      { t: 'steps', title: 'Cara 1: Upload mutasi dari internet banking (disarankan)', items: [
        'Unduh mutasi rekening dari internet banking dalam format **Excel (.xlsx)** atau **.csv**.',
        'Klik **Upload mutasi**, pilih **Rekening**, lalu pilih file.',
        'Periksa pratinjau. Bila kolom belum terbaca benar, atur **Baris judul** dan **Nominal ditulis sebagai** (kolom Debet & Kredit terpisah / satu kolom + DB/CR / satu kolom bertanda).',
        'Baris yang sudah pernah diupload ditandai **(sudah ada)** dan dilewati otomatis. Klik tombol **Upload … mutasi**.',
        'Butuh contoh format? Klik **Unduh template**.',
      ] },
      { t: 'steps', title: 'Cara 2: Catat satu mutasi manual', items: [
        'Klik **Baru**, pilih **Uang masuk** atau **Uang keluar**.',
        'Isi **Tanggal**, **Nominal**, **Rekening**, kontak (bila diketahui), **Keterangan** (seperti di mutasi bank) dan **No. referensi**.',
        'Klik **Simpan**. Saldo rekening langsung berubah.',
      ] },
      { t: 'steps', title: 'Mencocokkan mutasi', items: [
        'Klik baris yang berstatus **Belum dicocokkan**.',
        'Tab **Invoice customer** (uang masuk) atau **PO supplier** (uang keluar): centang dokumennya, atau klik **Isi otomatis**, periksa nominal, lalu **Cocokkan**. Satu mutasi boleh untuk beberapa dokumen.',
        'Tab **Pendapatan / akun lain** atau **Biaya / akun lain**: untuk yang bukan pembayaran invoice/PO, mis. biaya admin bank, gaji, sewa, listrik, bunga, setoran modal, prive. Pilih **Akun**, isi **Nominal** dan catatan, lalu **Cocokkan**.',
        'Tab **Transfer antar rekening**: untuk pindah dana antar rekening sendiri (setor/tarik tunai, pindah bank). Bila mutasi pasangannya ada di rekening lain, sistem menyarankannya.',
      ] },
      { t: 'list', title: 'Saran otomatis', items: [
        'Sistem menyarankan pasangan yang cocok: dari **nomor dokumen** di keterangan (paling yakin), dari **kontak dengan nominal yang sama**, atau dokumen tertua kontak itu.',
        'Tombol **Cocokkan otomatis (n)** menerapkan saran yang yakin sekaligus. Hasilnya tetap bisa dibatalkan per baris.',
        'Saran yang kurang yakin hanya ditampilkan dengan tombol **Cocokkan** per baris; periksa dulu sebelum diklik.',
      ] },
      { t: 'list', title: 'Koreksi', items: [
        'Salah cocok: buka baris → batalkan pencocokan (ikon silang). Mutasi kembali "Belum dicocokkan".',
        'Salah nominal/tanggal: **Ubah** (setelah pencocokannya dibatalkan). Mutasi ganda: **Hapus**; jurnalnya ikut terhapus.',
      ] },
      { t: 'tip', text: 'Upload dan cocokkan mutasi **minimal 2–3 kali seminggu**. Dengan begitu status DP cepat berubah, produksi bisa segera mulai, dan laporan keuangan selalu terkini.' },
    ],
  },
  {
    id: 'kas', group: 'Keuangan', title: 'Rekening & Kas', module: 'keuangan/kas', roles: O,
    summary: 'Saldo tiap rekening, cek dengan rekening koran, arus kas, proyeksi, biaya, dan transfer.',
    blocks: [
      { t: 'list', items: [
        '**Total kas & bank** dan **Saldo menurut buku (jurnal)** tiap rekening.',
        '**Isi saldo dari rekening koran →**: masukkan saldo akhir di bank per tanggal tertentu. Sistem menampilkan selisihnya dengan saldo buku.',
        '**Laporan arus kas** per periode (bisa **Download Excel**): operasi, investasi, pendanaan, dan yang belum diklasifikasikan.',
        '**Proyeksi kas 90 hari**, **Prioritas penagihan**, **Tren arus kas 12 bulan** (rata-rata masuk/keluar, daya tahan kas).',
        '**Arus kas per rekening** dan **Biaya operasional per akun**.',
      ] },
      { t: 'steps', title: 'Transfer antar rekening (setor/tarik tunai, pindah bank)', items: [
        'Klik **Transfer antar rekening**.',
        'Pilih **Dari rekening** dan **Ke rekening**, isi **Tanggal**, **Jumlah** dan catatan.',
        'Klik **Simpan transfer**. Transfer bisa dibatalkan dari daftar transfer.',
      ] },
      { t: 'steps', title: 'Menambah rekening', items: [
        'Klik **Tambah rekening**: isi **Nama rekening**, **Bank**, **No. rekening**, dan **Saldo awal** (opsional).',
        'Saldo awal dicatat sebagai setoran Modal Pemilik.',
      ] },
      { t: 'warn', text: 'Bila saldo buku berbeda dengan rekening koran, biasanya ada mutasi yang belum diupload, tercatat ganda, atau salah nominal. Cek di Mutasi Bank.' },
    ],
  },
  {
    id: 'laba-rugi', group: 'Keuangan', title: 'Laba Rugi', module: 'keuangan/laba-rugi', roles: O,
    summary: 'Pendapatan, HPP, laba kotor, beban, dan laba bersih per periode.',
    blocks: [
      { t: 'list', items: [
        'Pilih periode. Laporan disusun otomatis dari jurnal: **Pendapatan**, **Harga pokok penjualan**, **Laba kotor**, **Beban operasional**, **Laba (rugi) bersih**.',
        '**Pendapatan diakui saat barang dikirim** (bukan saat DP diterima). DP yang masuk sebelum pengiriman dicatat sebagai Uang Muka Pelanggan.',
        'HPP = bahan baku dari WO + PO maklun proyek + barang dari stok.',
        'Klik nama akun untuk membuka **buku besar** akun itu (dengan saldo berjalan dan tautan ke dokumen asal).',
        'Grafik **Laba bersih 12 bulan**, **Download Excel**, dan **Cetak / PDF** dengan kop perusahaan.',
      ] },
      { t: 'info', text: '**Cek saldo laba rugi** membandingkan angka akun utama dengan dokumen sumbernya. Selisih 0 berarti cocok. Bila ada selisih, klik untuk melihat penyebabnya.' },
    ],
  },
  {
    id: 'neraca', group: 'Keuangan', title: 'Neraca', module: 'keuangan/neraca', roles: O,
    summary: 'Posisi aset, kewajiban dan ekuitas per tanggal.',
    blocks: [
      { t: 'list', items: [
        'Pilih tanggal. Neraca menampilkan **Aset lancar** (kas & bank, piutang, persediaan), **Aset tetap**, **Kewajiban** (utang usaha, uang muka pelanggan, utang lainnya) dan **Ekuitas** (modal, laba ditahan, laba tahun berjalan).',
        '**TOTAL ASET** harus sama dengan **TOTAL KEWAJIBAN & EKUITAS**.',
        '**Cek saldo neraca**: piutang vs invoice belum lunas, uang muka vs DP pesanan belum terkirim, bank vs rekening koran, dan total debit = kredit.',
        'Klik akun untuk buku besar; tersedia **Excel** dan **Cetak / PDF**.',
      ] },
    ],
  },
  {
    id: 'jurnal', group: 'Keuangan', title: 'Jurnal & Akun', module: 'keuangan/jurnal', roles: O,
    summary: 'Semua jurnal (otomatis & manual) dan daftar akun (COA).',
    blocks: [
      { t: 'p', text: 'Hampir semua jurnal **dibuat otomatis** dari transaksi: invoice, pencocokan mutasi, penerimaan PO, pemakaian bahan WO, pengiriman, dan penyesuaian stok. Jurnal manual hanya untuk hal di luar itu.' },
      { t: 'steps', title: 'Jurnal manual (setoran modal, prive, pembelian aset, koreksi)', items: [
        'Klik **+ Jurnal Manual**.',
        'Isi **Tanggal** dan **Keterangan** (mis. Setoran modal awal).',
        'Isi baris **Akun** dengan **Debit** atau **Kredit**; tambah baris dengan **+ baris**. Total debit harus sama dengan total kredit.',
        'Klik **Simpan Jurnal**.',
      ] },
      { t: 'list', items: [
        'Filter **Tanggal**, **Sumber** dan **Akun**; **Download Excel**.',
        'Tab **Akun**: daftar akun beserta saldonya. Klik **+ Akun** untuk menambah akun baru (Kode, Tipe, Nama), mis. 6-7000 untuk jenis biaya baru.',
        'Jurnal yang bisa dihapus: jurnal manual, jurnal mutasi (dengan menghapus mutasinya), dan jurnal pencocokan (dengan membatalkan pencocokannya).',
        'Jurnal penerimaan PO, pemakaian bahan WO, barang keluar SO, dan penyesuaian stok **dikunci**. Koreksi lewat dokumen asalnya.',
      ] },
    ],
  },

  // ───────────────────────── Sistem
  {
    id: 'pengaturan', group: 'Sistem', title: 'Pengaturan', roles: ALL,
    summary: 'Dibuka dari nama Anda di kanan atas. Profil perusahaan & logo, aturan bisnis, akun produk, tahapan, pengguna, backup, akses AI, riwayat, tampilan dan akun.',
    blocks: [
      { t: 'video', only: O, title: 'Mengganti logo sidebar', src: '/tutorial/06-ganti-logo-sidebar.mp4' },
      { t: 'table', only: O, title: 'Tab Owner (sebagian bisa dibuka peran lain bila diberi hak)', head: ['Tab', 'Isi'], rows: [
        ['Perusahaan & Dokumen', 'Kop surat, rekening pembayaran, dan syarat yang tercetak di Penawaran, Invoice, PO, SPK dan Surat Jalan; **Logo sidebar** (logo di atas menu kiri)'],
        ['Akun Produk', 'Akun default per jenis produk: pendapatan, HPP, persediaan, dan selisih stok'],
        ['Umum & Bisnis', 'Persentase DP default (saat ini {dp}%), jatuh tempo invoice DP ({dpDue} hari) & pelunasan ({pelDue} hari), batas Opportunity tanpa update ({idle} hari), hari kerja per minggu ({workdays}), dan buka/tutup pendaftaran akun'],
        ['CRM', 'Master Data Customer Segment, Channel, Contact Method; target & follow-up Outbound; pindah Sales PIC massal'],
        ['Tahapan CRM & WO', 'Nama, warna dan SLA tahap Opportunity (kolomnya tetap); urutan, tambah tahap dan Progres (%) untuk WO'],
        ['Pengguna', 'Buat akun, pilih peran, aktif/nonaktifkan, reset password, setujui pendaftar, dan **hak khusus** per orang'],
        ['Peran & Hak Akses', 'Buat, ubah, duplikat dan hapus peran; atur hak tiap menu: **Tidak ada / Lihat / Ubah / Penuh**'],
        ['Backup Data', 'Unduh seluruh data ERP menjadi satu file; lakukan minimal sebulan sekali'],
        ['Akses AI', 'Sambungkan aplikasi AI (misalnya Claude) agar bisa menjawab pertanyaan dari data ERP, **lihat saja**; daftar aplikasi yang diizinkan dan tombol **Cabut akses**'],
      ] },
      { t: 'steps', only: O, title: 'Menambah pengguna baru', items: [
        'Pengaturan → **Pengguna** → **Buat akun**.',
        'Isi **Nama lengkap**, **Email login**, **No. WhatsApp**, pilih **Peran**, dan **Password awal** (klik **Acak** untuk membuat otomatis).',
        'Klik **Buat akun**, lalu **Salin** data login dan kirimkan ke orangnya. Minta ia mengganti password setelah masuk.',
      ] },
      { t: 'steps', only: O, title: 'Mengganti logo sidebar', items: [
        'Pengaturan → **Perusahaan & Dokumen** → bagian **Logo sidebar** (paling bawah).',
        'Pilih file logo horizontal berwarna putih (PNG, JPG, SVG atau WEBP). Ukurannya dikecilkan otomatis.',
        'Bila logonya berlatar hitam, biarkan **Hilangkan latar hitam** tercentang supaya latarnya transparan. Periksa pratinjau dengan warna sidebar.',
        'Klik **Simpan logo**. Logo langsung tampil untuk semua pengguna. **Kembalikan logo bawaan** memakai logo Pinnacle Event lagi.',
      ] },
      { t: 'table', only: O, title: 'Tingkat hak akses per menu', head: ['Tingkat', 'Artinya'], rows: [
        ['**Tidak ada**', 'Menu tidak tampil dan datanya tidak bisa dibuka'],
        ['**Lihat**', 'Bisa membuka dan membaca, tanpa mengubah (halaman bertanda "Mode lihat saja")'],
        ['**Ubah**', 'Bisa menambah dan mengubah data'],
        ['**Penuh**', 'Seperti Ubah, ditambah menghapus dan tindakan khusus (mis. kembalikan SO ke Draft, PO proyek)'],
        ['**Hak khusus**', '**Izinkan produksi tanpa DP** dan **Lihat HPP & margin**: Ya / Tidak'],
      ] },
      { t: 'steps', only: O, title: 'Membuat peran baru (contoh: Admin Keuangan)', items: [
        'Pengaturan → **Peran & Hak Akses** → **Peran baru** (atau pilih peran yang mirip lalu **Duplikat**).',
        'Isi **Nama peran** dan **Keterangan**. Pilih **Jenis dasar** (Sales atau Produksi); ini hanya untuk isi Panduan dan daftar tim.',
        'Atur hak tiap menu: mis. Keuangan → Mutasi Bank **Ubah**, Laba Rugi **Lihat**; Produksi → Work Order **Tidak ada**. Tombol **Kosongkan / Lihat semua / Penuh semua** mengatur satu kelompok sekaligus.',
        'Klik **Buat peran**. Lalu di **Pengguna**, klik ikon pensil pada orangnya dan pilih peran tersebut.',
      ] },
      { t: 'steps', only: O, title: 'Memberi hak khusus ke satu orang', items: [
        'Pengaturan → **Pengguna** → klik ikon **penggeser** (Hak khusus) di baris orangnya.',
        'Biarkan **Ikuti peran** untuk hak yang sama dengan perannya; pilih tingkat lain untuk menambah atau mengurangi hak orang ini saja.',
        'Klik **Simpan**. Orang tersebut perlu membuka ulang halaman. Di daftar pengguna muncul tanda **+ hak khusus**.',
      ] },
      { t: 'info', only: O, text: 'Hak akses dijaga oleh **database**, bukan hanya menyembunyikan menu: tombol yang tidak diizinkan pun akan ditolak. Peran bawaan (Sales, Produksi) tidak bisa dihapus; peran yang masih dipakai harus dikosongkan dulu. Hanya Owner yang bisa membuat Owner baru, mengubah akun Owner, dan mengatur peran.' },
      { t: 'warn', only: O, text: 'Akun **tidak dihapus** agar riwayatnya tetap utuh. Bila karyawan keluar, klik Ubah lalu hilangkan centang **Aktif (bisa login)**.' },
      { t: 'steps', only: O, title: 'Backup data bulanan', items: [
        'Pengaturan → **Backup Data** → **Unduh backup sekarang**.',
        'Tunggu sampai selesai. File **backup-erp-TANGGAL.json** terunduh.',
        'Simpan file ke Google Drive atau penyimpanan aman lain. Jangan dibagikan sembarangan.',
      ] },
      { t: 'steps', only: O, title: 'Menyambungkan AI ke data ERP (lihat saja)', items: [
        'Pengaturan → **Akses AI** → klik **Salin** pada alamat konektor.',
        'Di aplikasi AI (contoh Claude: **Settings → Connectors → Add custom connector**), tempel alamat itu, lalu **Connect**.',
        'Masuk dengan akun **Owner**, periksa nama aplikasinya, lalu klik **Izinkan lihat saja**.',
        'Tanyakan misalnya "piutang mana yang lewat jatuh tempo?". Setiap pemakaian tercatat di **Riwayat Aktivitas** dengan aksi **Dibaca AI**.',
      ] },
      { t: 'info', only: O, text: 'AI hanya bisa **membaca**; database menolak setiap perubahan. Data SDM/gaji dan password tidak ikut. Untuk memutus, buka **Akses AI** → **Cabut akses**.' },
      { t: 'table', title: 'Tab untuk semua pengguna', head: ['Tab', 'Isi'], rows: [
        ['Riwayat Aktivitas', 'Siapa mengubah apa dan kapan. Owner melihat semua pengguna; pengguna lain melihat aktivitasnya sendiri. Filter waktu, pengguna, modul, aksi; bisa Excel'],
        ['Tampilan', 'Tema Terang / Gelap / Ikuti perangkat, ukuran teks, kerapatan tabel'],
        ['Akun Saya', 'Ubah nama & No. WhatsApp (**Simpan profil**) dan **Ganti password**'],
      ] },
    ],
  },

  // ───────────────────────── Bantuan
  {
    id: 'rutinitas', group: 'Bantuan', title: 'Rutinitas kerja yang disarankan', roles: ALL,
    summary: 'Checklist harian, mingguan dan bulanan supaya data selalu rapi dan akurat.',
    blocks: [
      { t: 'list', only: ['sales'], title: 'Sales: setiap hari', items: [
        'Buka **Dashboard → Perlu tindakan** dan kartu **Perlu tindakan** di Opportunities, juga **My Tasks**.',
        'Catat setiap Prospect baru di hari yang sama, lengkap dengan Channel.',
        'Setelah menghubungi customer, isi **Riwayat & tindak lanjut** dan tanggal tindak lanjut berikutnya.',
        'Tandai quotation **Terkirim** setelah dikirim; klik **Diterima → Buat SO** begitu customer setuju (atau **+ Buat Order** dari Opportunity bila tanpa quotation).',
        'Pantau **Invoice** lewat jatuh tempo dan ingatkan customer.',
      ] },
      { t: 'list', only: ['production'], title: 'Produksi: setiap hari', items: [
        'Cek **Dashboard**: SO siap produksi tanpa WO, WO terlambat, stok di bawah titik pesan ulang.',
        'Buat WO untuk SO yang DP-nya lunas dan tentukan timnya.',
        'Majukan tahap WO sesuai keadaan nyata, dan catat bahan baku yang dipakai pada hari itu juga.',
        'Klik **Barang Diterima** di PO begitu barang datang dan sudah dicek.',
        'Lihat **Kapasitas & Tim** sebelum menyanggupi tanggal ke Sales.',
      ] },
      { t: 'list', only: O, title: 'Owner: setiap hari / 2–3 kali seminggu', items: [
        'Upload mutasi bank dan cocokkan semua baris **Belum dicocokkan**, terutama DP (supaya produksi bisa mulai).',
        'Cek **Perlu tindakan** di Dashboard.',
      ] },
      { t: 'list', only: O, title: 'Owner: setiap bulan', items: [
        'Isi saldo rekening koran di **Rekening & Kas** dan pastikan selisihnya 0.',
        'Periksa **Laba Rugi** dan **Neraca**, termasuk **Cek saldo** (semua selisih 0).',
        'Lakukan **Backup Data** dan simpan filenya di Google Drive.',
        'Tinjau **Riwayat Aktivitas** dan nonaktifkan akun karyawan yang sudah keluar.',
      ] },
      { t: 'list', only: O, title: 'Owner: setiap awal tahun', items: [
        'Tinjau persentase DP, jatuh tempo, dan tahapan di Pengaturan.',
      ] },
      { t: 'list', only: O, needs: 'sdm/cuti', items: [
        'Isi hari libur nasional & cuti bersama di **SDM → Cuti & Izin**.',
      ] },
    ],
  },
  {
    id: 'faq', group: 'Bantuan', title: 'Pertanyaan & masalah umum', roles: ALL,
    summary: 'Penyebab dan solusi kendala yang paling sering terjadi.',
    blocks: [
      { t: 'faq', items: [
        ['Tombol "Buat Work Order" / "Buat PO Proyek" tidak muncul atau SO tidak ada di pilihan.', 'DP pesanan itu belum lunas. Owner perlu mencatat transfer DP di Mutasi Bank dan mencocokkannya ke invoice DP. Setelah itu SO berlabel "DP Lunas · siap produksi".'],
        ['Tombol "Serahkan Barang" tidak bisa diklik.', 'Lihat checklist Penyerahan barang di halaman SO: Produk Jadi (QC lolos), PO maklun diterima, tagihan pelunasan terbit, semua invoice lunas terverifikasi, dan follow partnership sudah dicek.'],
        ['WO tidak bisa mulai produksi.', 'WO masih Menunggu Izin Produksi: DP belum terverifikasi atau permohonan tanpa DP belum disetujui Owner. Alasannya tertulis di WO dan SO.'],
        ['Quotation tidak bisa diubah.', 'Quotation yang sudah Terkirim dikunci. Klik "Buat Revisi" untuk membuat versi baru; versi lama tetap tersimpan.'],
        ['Item atau harga di Sales Order terkunci.', 'Item SO terkunci setelah DP dibayar agar tagihan tetap konsisten. Bila memang harus berubah, hubungi Owner.'],
        ['Muncul pesan stok tidak cukup / tidak boleh minus.', 'Stok di sistem kurang dari yang dipakai. Terima PO yang barangnya sudah datang, atau lakukan penyesuaian stok (stok opname) di Produk & Stok.'],
        ['Di mana mencatat pembayaran customer atau supplier?', 'Bukan di invoice/PO. Owner mencatat atau mengupload mutasi di Mutasi Bank, lalu mencocokkannya ke invoice atau PO.'],
        ['Saldo bank di ERP berbeda dengan rekening koran.', 'Biasanya ada mutasi yang belum diupload, tercatat ganda, atau salah nominal. Isi saldo rekening koran di Rekening & Kas untuk melihat selisihnya, lalu cek Mutasi Bank.'],
        ['Jurnal tidak bisa dihapus.', 'Jurnal otomatis dari PO, WO, pengiriman dan penyesuaian stok dikunci. Perbaiki dari dokumen asalnya (mis. hapus pemakaian bahan di WO, atau batalkan pencocokan mutasi).'],
        ['Menu tertentu tidak tampil atau muncul "Menu ini belum aktif".', 'Menu menyesuaikan peran Anda dan paket ERP perusahaan. Hubungi Owner; untuk menambah fitur paket, Owner menghubungi penyedia ERP.'],
        ['Lupa password.', 'Hubungi Owner untuk reset password. Setelah masuk, segera ganti di Pengaturan → Akun Saya.'],
        ['Di mana tombol Keluar dan Pengaturan?', 'Klik nama Anda di **kanan atas** layar (di HP: lingkaran inisial di kanan atas). Di situ ada Panduan, Pengaturan dan Keluar.'],
        ['Data yang saya cari tidak tampil di daftar.', 'Cek kolom cari dan filter periode/status yang aktif. Klik "Reset filter" untuk menampilkan semua data.'],
      ] },
    ],
  },
  {
    id: 'istilah', group: 'Bantuan', title: 'Daftar istilah', roles: ALL,
    summary: 'Arti singkatan dan istilah yang dipakai di ERP.',
    blocks: [
      { t: 'table', head: ['Istilah', 'Arti'], rows: [
        ['Opportunity', 'Peluang transaksi dengan kebutuhan yang sudah jelas'],
        ['SLA', 'Batas hari maksimal Opportunity boleh berada di satu tahap'],
        ['Quotation (QT)', 'Surat penawaran harga ke customer'],
        ['Sales Order (SO)', 'Pesanan yang sudah disetujui customer'],
        ['DP', 'Uang muka sesuai kesepakatan (default {dp}%); terverifikasi → WO Siap Produksi'],
        ['Izin produksi', 'Persetujuan Owner untuk mulai produksi sebelum DP terverifikasi'],
        ['Produk Jadi', 'WO lolos QC: jumlah & spesifikasi sesuai, packing selesai'],
        ['Order Selesai', 'Barang sudah diterima pelanggan (diambil atau dikirim & dikonfirmasi)'],
        ['Pelunasan', 'Sisa tagihan setelah DP, terbit saat barang dikirim'],
        ['Invoice', 'Tagihan ke customer (DP atau Pelunasan)'],
        ['Work Order (WO) / SPK', 'Perintah kerja produksi untuk satu SO; SPK adalah lembar cetaknya'],
        ['Purchase Order (PO)', 'Pesanan pembelian ke supplier'],
        ['Maklun', 'Barang yang dibuat atau dibeli dari pihak lain (gelang, ID card, pin, aksesoris)'],
        ['HPP', 'Harga Pokok Penjualan: biaya bahan, maklun, dan barang stok untuk pesanan'],
        ['Margin kotor', 'Nilai penjualan dikurangi HPP'],
        ['Reorder point', 'Stok minimum; di bawah angka ini barang perlu dipesan ulang'],
        ['Mutasi', 'Satu baris uang masuk/keluar di rekening bank atau kas'],
        ['Pencocokan (rekonsiliasi)', 'Menghubungkan mutasi ke invoice, PO, atau akun sehingga status dan jurnal terbentuk'],
        ['Piutang', 'Tagihan ke customer yang belum dibayar'],
        ['Utang usaha', 'Kewajiban bayar ke supplier atas barang yang sudah diterima'],
        ['Uang muka pelanggan', 'DP yang sudah ditagih tetapi pesanannya belum dikirim'],
        ['Buku besar', 'Rincian semua transaksi satu akun dengan saldo berjalan'],
        ['COA / Akun', 'Daftar akun keuangan (kas, piutang, pendapatan, biaya, dll.)'],
      ] },
    ],
  },
]

// The guide section that explains a page (for the contextual "?" link).
export { sectionForPath } from './guidePaths'

if (import.meta.env.DEV) {
  const want = GUIDE.filter((s) => s.module).map((s) => `${s.module}=${s.id}`).sort().join()
  if (want !== GUIDE_PATHS.map(([m, id]) => `${m}=${id}`).sort().join()) console.warn('guidePaths.ts is out of step with the modules in guide.ts')
}
