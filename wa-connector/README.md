# Penghubung WhatsApp – Pinnacle Event ERP

Program kecil yang dijalankan di **PC kantor**. Selama jendelanya terbuka, WhatsApp bisnis tersambung ke ERP (menu **WhatsApp**): chat masuk tersimpan di ERP dan balasan yang diketik di ERP terkirim. Saat PC mati atau jendela ditutup, WhatsApp di ERP berstatus *Offline*; balasan yang diketik menunggu dan terkirim saat program menyala lagi.

## Pasang (sekali saja)
1. Pasang **Node.js versi LTS** dari https://nodejs.org (klik Next sampai selesai).
2. Salin folder `wa-connector` ini ke PC, misalnya ke `Dokumen\wa-connector`.
3. Klik dua kali **`start-whatsapp.bat`**. Pertama kali, program memasang komponennya (butuh internet, 1–2 menit).
4. Masukkan **email dan password akun Owner** ERP di jendela hitam itu. Login disimpan, jadi berikutnya tidak ditanya lagi.
5. Buka ERP → menu **WhatsApp**. Kode QR muncul. Di HP: WhatsApp → **Perangkat tertaut** → **Tautkan perangkat** → scan.
6. Selesai. Biarkan jendela program tetap terbuka (boleh di-minimize).

## Pemakaian harian
- Nyalakan PC, klik dua kali `start-whatsapp.bat`. Tidak perlu scan lagi.
- Agar otomatis menyala saat PC hidup: tekan `Win + R`, ketik `shell:startup`, lalu taruh *shortcut* `start-whatsapp.bat` di folder yang terbuka.
- Untuk memutus WhatsApp: tombol **Putuskan** di ERP, atau dari HP (Perangkat tertaut → keluar).

## Penting
- Folder `data` berisi kunci WhatsApp dan login ERP. **Jangan dibagikan atau disalin ke orang lain**: siapa pun yang memegangnya bisa memakai WhatsApp tersebut. Untuk mencabut, putuskan perangkat dari HP.
- Ini bukan jalur resmi WhatsApp Business API. Untuk balas-balasan chat biasa aman, tetapi hindari kirim pesan massal ke banyak nomor baru agar nomor tidak dibatasi WhatsApp.
- Saat ini hanya teks. Gambar, dokumen dan pesan suara tampil sebagai keterangan seperti `[Gambar]`; buka di HP untuk melihatnya.
- Chat grup dan status tidak dimasukkan ke ERP.
