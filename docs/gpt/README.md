# ChatGPT baca-saja untuk Pinnacle Event ERP

Client bisa bertanya ke ChatGPT tentang data ERP (penjualan, piutang, utang, produksi, lead, kas, laba rugi, produk) dengan angka terbaru. ChatGPT hanya bisa MEMBACA laporan ringkas; tidak bisa mengubah atau menghapus apa pun, dan tidak menerima nomor HP, e-mail atau alamat kontak.

## Cara kerja
ChatGPT (Custom GPT, Action) → edge function `gpt-report` (cek API key) → fungsi database `public.gpt_report` (STABLE, hanya bisa dijalankan oleh server).

## 1. Buat API key (sekali, oleh pemilik ERP)
1. Buat kunci acak minimal 32 karakter, misalnya dari password manager.
2. Supabase Dashboard → project ERP → Edge Functions → Secrets → tambah `GPT_REPORT_KEY` = kunci tadi.
3. Berikan kunci itu ke client lewat jalur pribadi (jangan di grup chat).

## 2. Buat Custom GPT (oleh client, di akun ChatGPT-nya)
1. ChatGPT → Explore GPTs → Create → tab Configure.
2. Name: `Pinnacle ERP`. Instructions: salin isi `INSTRUKSI_GPT.md`.
3. Actions → Create new action → Schema: salin isi `openapi.yaml`.
4. Authentication → API Key → Auth Type: Custom → Custom Header Name: `X-API-Key` → API Key: kunci dari langkah 1.
5. Privacy policy (diminta jika GPT dibagikan): isi URL ERP atau kebijakan privasi perusahaan.
6. Simpan dengan pilihan "Only me" (jangan "Anyone with the link" atau GPT Store), lalu coba: "Bagaimana penjualan bulan ini?"

Catatan: membuat Custom GPT dengan Actions membutuhkan langganan ChatGPT berbayar; data yang ditanyakan dikirim ke OpenAI.

## Mencabut atau mengganti akses
Ganti nilai `GPT_REPORT_KEY` di Supabase (Edge Functions → Secrets). Kunci lama langsung tidak berlaku; berikan kunci baru ke client jika aksesnya diteruskan.

## Laporan yang tersedia
`ringkasan`, `penjualan`, `piutang`, `utang`, `produksi`, `lead`, `kas`, `laba_rugi`, `produk` — parameter `from`/`to` (YYYY-MM-DD) untuk periode. Logika ada di `supabase/migrations/20261217180000_gpt_report.sql`.
