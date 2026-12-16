# Pinnacle Event ERP

ERP untuk Pinnacle Event (lanyard, gelang, merchandise event). Modul saat ini: **CRM & Sales**.

Alur: Lead → Quotation (negosiasi/revisi) → Diterima → Sales Order → Invoice DP otomatis →
Owner catat pembayaran (rekonsiliasi) → DP lunas membuka PO proyek & Work Order → Invoice Pelunasan.

## Stack
- React + Vite + TypeScript + Tailwind CSS
- Supabase (Postgres + Auth + RLS). Frontend hanya memakai **publishable key**; semua hak akses dijaga RLS & trigger di database.
- Hosting: Railway (1 service static, `serve`).

## Menjalankan lokal
```bash
cp .env.example .env.local   # isi publishable key
npm install
npm run dev
```

## Deploy (Railway)
Railway menjalankan `npm run build` lalu `npm start`. Set variable service:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

## Database
Migration ada di `supabase/migrations/`:
- `20261216_rls_roles_and_dp_gating.sql`: role (owner/sales/production), RLS, gating DP untuk PO proyek & WO.
- `20261216120000_crm_sales_automation.sql`: status & revisi quotation, penomoran otomatis
  (`QT/`, `SO/`, `INV-DP/`, `INV-PL/` + `YYYY/MM/0001`), total dihitung dari item,
  invoice DP otomatis saat SO dibuat (persen di tabel `app_settings`, default 50%, jatuh tempo 7 hari),
  dan RPC `create_so_from_quotation`.

## Role
| Role | Akses |
|---|---|
| Owner | Semua, termasuk catat pembayaran / rekonsiliasi |
| Sales | Lihat semua; kelola kontak, lead, quotation, SO, terbitkan invoice. Tidak bisa rekonsiliasi atau proses WO |
| Produksi | Lihat semua; kelola produk, PO, WO |
