const { chromium } = require('playwright')
const fs = require('fs')
const { seed } = require('./emu.cjs')
const { session } = require('./rec.cjs')

const path = require('path')
const DB_FILE = path.join(process.env.TUT_OUT || path.join(__dirname, 'out'), 'db.json')
const only = process.argv.slice(2)

const V = {
  async v1(br, db) {
    const s = await session(br, db, 'u-sales', 'v1'); const p = s.p
    await s.login('/')
    await s.title('Tutorial 1 · Sales', 'Mencatat lead baru dan membuat order', 'Dari calon pelanggan sampai Draft Sales Order')
    await s.step('Setiap calon pelanggan dicatat sebagai **lead**. Buka menu **Lead** di sidebar kiri.', () => s.click(p.locator('aside').getByRole('link', { name: 'Lead', exact: true })))
    await s.step('Klik tombol **+ Lead Baru**.', () => s.click(p.getByRole('button', { name: '+ Lead Baru' })))
    await s.step('Pilih pelanggan. Ketik namanya, lalu klik pada daftar. Bila pelanggan belum terdaftar, klik **+ Baru** untuk menambah kontak.',
      () => s.search(p.getByPlaceholder('Cari kontak…'), 'Harapan', 'SMA Harapan Bangsa'))
    await s.step('Pilih **sumber** lead, misalnya dari Instagram, lalu **prioritas** lead ini.', async () => {
      await s.pick(s.field('Sumber').locator('select'), 'Instagram'); await s.pick(s.field('Prioritas').locator('select'), 'Tinggi').catch(() => {})
    })
    await s.step('Isi **produk yang diminati**, **perkiraan jumlah**, dan **spesifikasi** yang diminta pelanggan.', async () => {
      await s.type(s.field('Produk yang diminati').locator('input'), 'Lanyard sublim 2cm untuk wisuda')
      await s.type(s.field('Perkiraan jumlah').locator('input'), '200')
      await s.type(s.field('Spesifikasi yang diminta').locator('input'), 'full print 2 sisi, kait oval, warna biru')
    })
    await s.step('Isi **estimasi nilai** dan **deadline** atau tanggal acara.', async () => {
      await s.type(s.field('Estimasi nilai').locator('input'), '2500000')
      await s.click(s.field('Deadline / tanggal event').locator('input')); await s.field('Deadline / tanggal event').locator('input').fill('2027-01-20')
    })
    await s.step('Penawaran cukup lewat WhatsApp. **Quotation** hanya dibuat bila pelanggan memintanya, lewat tombol **+ Quotation (bila perlu)**.',
      () => s.point(p.getByRole('button', { name: '+ Quotation (bila perlu)' })))
    await s.step('Setelah pelanggan **deal**, klik **+ Buat Order**. Lead tersimpan dan **Draft Sales Order** langsung dibuat dari data lead ini.',
      () => s.click(p.getByRole('button', { name: '+ Buat Order' })), 900)
    await s.step('Draft Sales Order sudah terbentuk. Isi pesanan masih bisa diubah selama statusnya **Draft**.', () => s.point(p.getByText('Draft').first()))
    await s.step('Lanjutkan ke tutorial berikutnya: melengkapi Draft dan konfirmasi pesanan dengan pelanggan.', null, 800)
    return s.end('01-lead-dan-buat-order')
  },

  async v0(br, db) {
    const s = await session(br, db, 'u-sales', 'v0'); const p = s.p
    await s.login('/')
    await s.title('Tutorial 0 · Semua pengguna', 'Mengenal tampilan ERP', 'Menu di kiri, profil di kanan atas, dan panduan di setiap halaman')
    await s.step('Semua menu ada di **sidebar kiri**, dikelompokkan per bagian: CRM, Penjualan, Produksi, dan seterusnya.', () => s.point(p.locator('aside').getByText('Penjualan', { exact: true })))
    await s.step('Cukup satu klik untuk membuka halaman. Menu halaman yang sedang dibuka berwarna **hijau**.', () => s.click(p.locator('aside').getByRole('link', { name: 'Sales Order', exact: true })))
    await s.step('Nama dan peran Anda ada di **kanan atas**. Klik nama Anda untuk membuka **Panduan**, **Pengaturan**, dan **Keluar**.', () => s.click(p.getByRole('button', { name: 'Profil pengguna' }).last()))
    await s.step('Ikon **tanda tanya** di sebelahnya membuka panduan untuk halaman yang sedang dibuka.', async () => { await p.keyboard.press('Escape'); await s.point(p.getByRole('link', { name: 'Panduan halaman ini' }).last()) })
    await s.step('Di setiap daftar ada **kolom cari**, **filter periode**, dan tombol **Download Excel**.', () => s.point(p.getByRole('button', { name: /Download Excel/ })))
    await s.step('Di HP, ketuk ikon tiga garis di kiri atas untuk membuka menu. Selamat bekerja!', null, 800)
    return s.end('00-mengenal-tampilan')
  },
  async v2(br, db) {
    const so = db.sales_orders[db.sales_orders.length - 1]
    const s = await session(br, db, 'u-sales', 'v2'); const p = s.p
    await s.login('/sales-order/' + so.id)
    await s.title('Tutorial 2 · Sales', 'Melengkapi Draft dan konfirmasi pesanan', 'Pesanan dan desain final disetujui pelanggan, lalu SO terkonfirmasi')
    await s.step('Ini halaman **Draft Sales Order**. Checklist di atas menunjukkan data yang masih kurang.', () => s.point(p.getByText('Draft · cek kelengkapan pesanan & desain')))
    await s.step('Tambahkan item pesanan. Klik **+ Tambah baris**, lalu cari dan pilih produknya.', async () => {
      await s.click(p.getByRole('button', { name: '+ Tambah baris' }))
      await s.search(p.getByPlaceholder('Cari produk…').last(), 'Lanyard', 'Lanyard sublim 2cm')
    })
    await s.step('Lengkapi deskripsi dengan spesifikasinya, lalu isi **jumlah** dan **harga satuan**.', async () => {
      const row = p.locator('tbody tr').filter({ has: p.getByPlaceholder('Cari produk…') }).last()
      const desc = row.locator('input:not([type=number])').last()
      await s.click(desc); await desc.press('End'); await desc.pressSequentially(', full print 2 sisi, kait oval', { delay: 45 })
      await s.type(row.locator('input[type=number]').nth(0), '200')
      await s.type(row.locator('input[type=number]').nth(1), '12500')
    })
    await s.step('Pastikan **deadline** sudah benar. Isi link **file desain final** di Google Drive dan **versi desain final**.', async () => {
      await s.type(s.field('File desain final').locator('input'), 'https://drive.google.com/desain-lanyard-smahb')
      await s.type(s.field('Versi desain final').locator('input'), 'v2 final 28/12')
    })
    await s.step('Atur **uang muka**: persen, nominal, atau tanpa DP. Bawaannya 50 persen. Lalu klik **Simpan**.', async () => {
      await s.point(p.getByText('Uang muka (DP) sesuai kesepakatan')); await s.click(p.getByRole('button', { name: 'Simpan' }))
    }, 900)
    await s.step('Kirim ringkasan pesanan dan desain final ke pelanggan. Bila pelanggan minta perubahan, perbaiki dulu lalu kirim ulang.', () => s.point(p.getByText('Draft · cek kelengkapan pesanan & desain')))
    await s.step('Setelah pelanggan setuju, klik **Konfirmasi Pesanan & Persetujuan Desain**.', () => s.click(p.getByRole('button', { name: 'Konfirmasi Pesanan & Persetujuan Desain' })))
    await s.step('Pilih cara pelanggan menyetujui, lalu isi **bukti persetujuan**, misalnya link screenshot chat WhatsApp.', async () => {
      await s.point(s.field('Disetujui melalui').locator('select'))
      await s.type(p.getByPlaceholder('https://drive.google.com/… atau keterangan'), 'https://drive.google.com/ss-setuju-wa')
    })
    await s.step('Klik **Pelanggan sudah setuju, Konfirmasi SO**.', () => s.click(p.getByRole('button', { name: /Pelanggan sudah setuju/ })), 1200)
    await s.step('Selesai. Lead otomatis menjadi **Won**, **invoice DP** terbit, dan **Work Order** dibuat dengan status **Menunggu Izin Produksi**.', () => s.point(p.getByText(/Menunggu Izin Produksi/).first()))
    await s.step('Isi pesanan kini terkunci. Bila pelanggan minta perubahan, Owner bisa **mengembalikan ke Draft** selama belum ada pembayaran.', null, 800)
    return s.end('02-draft-dan-konfirmasi-pesanan')
  },
  async v3(br, db) {
    const so = db.sales_orders[db.sales_orders.length - 1]
    const s = await session(br, db, 'u-sales', 'v3'); const p = s.p
    await s.login('/sales-order/' + so.id)
    await s.title('Tutorial 3 · Sales dan Owner', 'Izin produksi', 'Normal: menunggu DP terverifikasi. Pengecualian: izin Owner')
    await s.step('Produksi dimulai setelah **DP terverifikasi**, yaitu setelah Owner mencocokkan pembayaran di Mutasi Bank. Statusnya lalu berubah sendiri menjadi **Siap Produksi**.', () => s.point(p.getByText(/Menunggu DP/).first()))
    await s.step('Bila produksi harus mulai sebelum DP dibayar, klik **Ajukan produksi tanpa menunggu DP**.', () => s.click(p.getByRole('button', { name: 'Ajukan produksi tanpa menunggu DP' })))
    await s.step('Tulis **alasan** permohonan dan **tanggal komitmen pembayaran** pelanggan. Lalu klik **Kirim ke Owner**.', async () => {
      await s.type(s.field('Alasan permohonan').locator('textarea'), 'Deadline mepet, pelanggan lama, DP dijanjikan Senin')
      await s.click(s.field('Tanggal komitmen pembayaran').locator('input')); await s.field('Tanggal komitmen pembayaran').locator('input').fill('2027-01-04')
      await s.click(p.getByRole('button', { name: 'Kirim ke Owner' }))
    }, 900)
    await s.step('Sekarang Owner membuka ERP. Permohonan muncul di **Dashboard** bagian Perlu tindakan.', () => s.become('u-owner', '/'))
    await s.step('Owner membuka Sales Order tersebut, lalu klik **Tinjau permohonan**.', async () => {
      await p.goto('http://localhost:5175/sales-order/' + so.id); await p.waitForTimeout(1200)
      await s.click(p.getByRole('button', { name: 'Tinjau permohonan' }))
    })
    await s.step('Owner melihat alasan, nilai yang sudah dibayar, sisa tagihan, dan tanggal komitmen. Klik **Setujui produksi**, atau **Tolak** dengan alasan.', async () => {
      await s.type(s.field('Catatan keputusan').locator('input'), 'Disetujui, DP ditagih Senin')
      await s.click(p.getByRole('button', { name: 'Setujui produksi' }))
    }, 1000)
    await s.step('Work Order kini **Siap Produksi**. Izin ini hanya membuka produksi: invoice tetap ditagih dan barang tidak diserahkan sebelum lunas.', null, 800)
    return s.end('03-izin-produksi')
  },
  async v4(br, db) {
    const so = db.sales_orders[db.sales_orders.length - 1]; const wo = db.work_orders.find((w) => w.sales_order_id === so.id)
    const s = await session(br, db, 'u-prod', 'v4'); const p = s.p
    await s.login('/work-order')
    await s.title('Tutorial 4 · Produksi', 'Work Order sampai Produk Jadi', 'Produksi, QC dan packing')
    await s.step('Buka menu **Work Order**. Papan menunjukkan posisi setiap pesanan: Menunggu Izin Produksi, Siap Produksi, Produksi, QC dan Packing, Produk Jadi.', () => s.point(p.getByText('Siap Produksi').first()))
    await s.step('Klik Work Order yang siap dikerjakan.', () => s.click(p.getByText(wo.wo_number).first()), 900)
    await s.step('Periksa desain, jumlah, dan target selesai. Lalu klik **Mulai Produksi**.', () => s.click(p.getByRole('button', { name: /Mulai Produksi/ })), 900)
    await s.step('Pemakaian bahan baku dicatat di bagian **Pemakaian bahan**, supaya stok dan biaya produksi akurat.', () => s.point(p.getByText(/Pemakaian bahan/).first()))
    await s.step('Setelah produksi selesai, klik **Lanjut ke QC dan Packing**.', () => s.click(p.getByRole('button', { name: /Lanjut ke QC/ })), 900)
    await s.step('Cek hasilnya: centang **jumlah sesuai**, **spesifikasi sesuai**, dan **packing selesai**.', async () => {
      for (const l of ['Jumlah sesuai pesanan', 'Spesifikasi & desain sesuai', 'Packing selesai']) await s.click(p.getByText(l, { exact: true }))
    })
    await s.step('Bila ada yang tidak sesuai, tulis temuannya lalu klik **QC tidak lolos**. Work Order kembali ke Produksi untuk diperbaiki.', () => s.point(p.getByRole('button', { name: /QC tidak lolos/ })))
    await s.step('Bila semuanya sesuai, klik **QC lolos, Produk Jadi**.', () => s.click(p.getByRole('button', { name: /QC lolos/ })), 1000)
    await s.step('Produk Jadi. Sistem otomatis menerbitkan **invoice pelunasan** untuk sisa pembayaran.', null, 800)
    return s.end('04-work-order-dan-qc')
  },
  async v5(br, db) {
    const so = db.sales_orders[db.sales_orders.length - 1]
    for (const i of db.invoices.filter((x) => x.sales_order_id === so.id)) Object.assign(i, { amount_paid: i.amount, status: 'paid' })
    require('./emu.cjs').refreshReady(db, so)
    const s = await session(br, db, 'u-sales', 'v5'); const p = s.p
    await s.login('/sales-order/' + so.id)
    await s.title('Tutorial 5 · Sales', 'Pelunasan dan serah terima barang', 'Barang diserahkan hanya bila semua tagihan lunas')
    await s.step('Pembayaran pelanggan dicocokkan Owner di **Mutasi Bank**. Di sini terlihat DP dan pelunasan sudah **lunas**.', () => s.point(p.getByText('Pembayaran').first()))
    await s.step('Panel **Penyerahan barang** menampilkan syaratnya. Bila semua sudah terpenuhi, tombol **Serahkan Barang** aktif.', () => s.point(p.getByRole('button', { name: 'Serahkan Barang' })))
    await s.step('Klik **Serahkan Barang**.', () => s.click(p.getByRole('button', { name: 'Serahkan Barang' })))
    await s.step('Pilih **Diambil pelanggan** atau **Dikirim lewat kurir**. Di contoh ini barang dikirim.', () => s.click(p.getByRole('button', { name: 'Dikirim lewat kurir' })))
    await s.step('Isi nama **kurir** dan **nomor resi**, lalu klik **Serahkan**.', async () => {
      await s.type(s.field('Kurir / ekspedisi').locator('input'), 'JNE')
      await s.type(s.field('Nomor resi').locator('input'), 'JNE1234567890')
      await s.click(p.getByRole('button', { name: 'Serahkan', exact: true }))
    }, 1000)
    await s.step('Setelah barang sampai, klik **Konfirmasi Barang Diterima**.', () => s.click(p.getByRole('button', { name: 'Konfirmasi Barang Diterima' })))
    await s.step('Isi **nama penerima** dan bukti terima, lalu klik **Diterima, Order Selesai**.', async () => {
      await s.type(s.field('Nama penerima').locator('input'), 'Ibu Dewi Lestari')
      await s.type(s.field('Bukti terima').locator('input'), 'https://drive.google.com/foto-terima')
      await s.click(p.getByRole('button', { name: /Diterima · Order Selesai/ }))
    }, 1000)
    await s.step('Pesanan berstatus **Order Selesai**. Bila barang diambil langsung, cukup isi nama penerima dan bukti serah terima: pesanan langsung selesai.', null, 900)
    return s.end('05-serah-terima-barang')
  },
  async v6(br, db) {
    const s = await session(br, db, 'u-owner', 'v6'); const p = s.p
    await s.login('/')
    await s.title('Tutorial 6 · Owner', 'Mengganti logo sidebar', 'Logo di atas menu kiri bisa diganti sendiri')
    await s.step('Klik nama Anda di kanan atas, lalu pilih **Pengaturan**.', async () => {
      await s.click(p.getByRole('button', { name: 'Profil pengguna' }).last()); await s.click(p.getByRole('menuitem', { name: 'Pengaturan' }))
    }, 900)
    await s.step('Di tab **Perusahaan dan Dokumen**, gulir ke bagian **Logo sidebar** paling bawah.', () => s.point(p.getByRole('heading', { name: 'Logo sidebar' })))
    await s.step('Klik **pilih file**, lalu pilih logo horizontal berwarna putih.', async () => {
      await s.point(p.locator('input[type=file]')); await p.locator('input[type=file]').setInputFiles(path.join(__dirname, 'logo-hitam.png')); await p.waitForTimeout(800)
    })
    await s.step('Bila logonya berlatar hitam, biarkan **Hilangkan latar hitam** tercentang. Periksa pratinjau dengan warna sidebar.', () => s.point(p.getByText('Hilangkan latar hitam (jadi transparan)')))
    await s.step('Klik **Simpan logo**. Logo langsung tampil untuk semua pengguna.', () => s.click(p.getByRole('button', { name: 'Simpan logo' })), 2500)
    await s.step('Untuk kembali ke logo awal, klik **Kembalikan logo bawaan**.', null, 800)
    return s.end('06-ganti-logo-sidebar')
  },
}

;(async () => {
  const br = await chromium.launch({ args: ['--lang=id-ID'] })
  let db = fs.existsSync(DB_FILE) && only.length && !['v0','v1'].includes(only[0]) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed()
  for (const k of only.length ? only : Object.keys(V)) {
    const r = await V[k](br, db)
    console.log(k, r.file, 'errors:', JSON.stringify(r.errs))
    fs.writeFileSync(DB_FILE, JSON.stringify(db))
  }
  await br.close()
})()
