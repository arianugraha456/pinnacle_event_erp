-- Company profile used on printed documents (letterhead, payment instructions, terms).
-- Single row (id = true). Any app user can read it; only the owner can change it.
create table public.company_profile (
  id boolean primary key default true check (id),
  name text not null default 'Pinnacle Event',
  tagline text default 'Lanyard, Gelang & Merchandise Event',
  address text,
  phone text,
  email text,
  website text,
  npwp text,
  bank_info text,            -- payment instructions printed on invoices, one line per account
  quotation_terms text,      -- printed under quotations
  invoice_notes text,        -- printed under invoices
  po_terms text,             -- printed under purchase orders
  signer_name text,          -- name under the signature line
  signer_title text,
  updated_at timestamptz not null default now()
);

alter table public.company_profile enable row level security;

create policy company_profile_select on public.company_profile for select to authenticated
  using ((select private.app_role()) is not null);
create policy company_profile_owner_update on public.company_profile for update to authenticated
  using ((select private.has_role(array['owner'::user_role])))
  with check ((select private.has_role(array['owner'::user_role])));

grant select, update on public.company_profile to authenticated;

insert into public.company_profile (id, quotation_terms, invoice_notes, po_terms, signer_title) values (true,
  E'Harga berlaku 14 hari sejak tanggal penawaran.\nDP 50% dibayar untuk memulai produksi; pelunasan setelah barang dikirim.\nProduksi dimulai setelah DP diterima dan desain disetujui.\nHarga belum termasuk ongkos kirim, kecuali disebutkan lain.',
  E'Mohon cantumkan nomor invoice pada berita transfer.\nKonfirmasi pembayaran dengan mengirim bukti transfer ke admin.',
  E'Mohon cantumkan nomor PO pada surat jalan dan invoice supplier.\nBarang yang tidak sesuai spesifikasi akan dikembalikan.',
  'Owner');
