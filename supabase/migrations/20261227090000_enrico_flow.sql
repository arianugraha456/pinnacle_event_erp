-- Order flow revised by Enrico (Pinnacle):
--
-- Lead → (quotation optional) → Draft SO → order & design approval by the customer → SO confirmed (lead Won)
-- → invoice DP + WO "Menunggu Izin Produksi" → Siap Produksi (DP verified, or Owner approval of a request)
-- → Produksi → QC & Packing (pass/fail) → Produk Jadi → final invoice → handover only when everything is
-- paid (and, for partnership orders, the follow obligation is verified) → picked up / shipped → received
-- = Order Selesai → partnership content tracked separately until Partnership Selesai.
--
-- Accounting: every customer invoice is booked to Uang Muka Pelanggan (2-1400) until the goods are handed
-- over; at handover the whole order value moves to the product income accounts.

-- ============================================================================================
-- 1. Columns
-- ============================================================================================

alter table public.leads
  add column qty_estimate numeric,
  add column spec_notes text;
comment on column public.leads.qty_estimate is 'Perkiraan jumlah yang dibutuhkan pelanggan';
comment on column public.leads.spec_notes is 'Spesifikasi yang diminta pelanggan';

alter table public.sales_orders
  add column sales_id uuid references public.app_users(id),
  add column notes text,
  add column design_version text,
  add column confirmed_at timestamptz,
  add column approved_at timestamptz,
  add column approval_channel text check (approval_channel in ('whatsapp', 'email', 'tanda_tangan', 'lainnya')),
  add column approval_proof text,
  add column approval_note text,
  add column approval_by uuid references public.app_users(id),
  add column approval_snapshot jsonb,
  add column release_status text not null default 'none' check (release_status in ('none', 'requested', 'approved', 'rejected')),
  add column release_requested_by uuid references public.app_users(id),
  add column release_requested_at timestamptz,
  add column release_commit_date date,
  add column release_paid numeric(14,2),
  add column release_remaining numeric(14,2),
  add column release_decision_note text,
  add column handover_method text check (handover_method in ('diambil', 'dikirim')),
  add column courier text,
  add column tracking_no text,
  add column received_at timestamptz,
  add column receiver_name text,
  add column receipt_proof text,
  add column is_partnership boolean not null default false,
  add column partner_pic uuid references public.app_users(id),
  add column follow_required boolean not null default true,
  add column follow_verified_at timestamptz,
  add column follow_verified_by uuid references public.app_users(id),
  add column follow_note text,
  add column content_required boolean not null default true,
  add column content_due date,
  add column content_link text,
  add column content_done_at timestamptz,
  add column content_done_by uuid references public.app_users(id),
  add column content_note text;

comment on column public.sales_orders.approved_at is 'Pelanggan menyetujui pesanan & desain final (produk, spesifikasi, jumlah, harga, deadline, versi desain)';
comment on column public.sales_orders.approval_snapshot is 'Isi pesanan saat disetujui pelanggan';
comment on column public.sales_orders.release_status is 'Izin produksi tanpa menunggu DP: none, requested (menunggu Owner), approved, rejected';
comment on column public.sales_orders.received_at is 'Barang diterima pelanggan = Order Selesai';

-- existing orders were confirmed before this flow: keep them working
update public.sales_orders so set
  confirmed_at = so.created_at,
  approved_at = case when so.status = 'confirmed' then so.created_at end,
  approval_channel = case when so.status = 'confirmed' then 'lainnya' end,
  approval_note = case when so.status = 'confirmed' then 'Pesanan dibuat sebelum alur konfirmasi & persetujuan desain' end,
  design_version = case when so.drive_link is not null then 'v1' end,
  sales_id = (select l.sales_id from public.leads l where l.id = so.lead_id),
  release_status = case when so.start_rule = 'released' then 'approved' else 'none' end,
  received_at = so.delivered_at;

alter table public.work_orders
  add column qc_qty_ok boolean not null default false,
  add column qc_spec_ok boolean not null default false,
  add column qc_packing_done boolean not null default false,
  add column qc_passed_at timestamptz,
  add column qc_by uuid references public.app_users(id),
  add column qc_note text,
  add column qc_fail_count integer not null default 0;
update public.work_orders set qc_qty_ok = true, qc_spec_ok = true, qc_packing_done = true, qc_passed_at = coalesce(finished_at, updated_at)
  where stage = 'selesai';

alter table public.wo_stage_logs add column note text;

-- WO stages: Siap Produksi → Produksi → QC & Packing → Produk Jadi
-- ("Menunggu Izin Produksi" is shown while the Sales Order is not yet allowed to start)
update public.work_orders set stage = 'qc' where stage = 'finishing';
delete from public.workflow_stages where kind = 'wo' and key = 'finishing';
update public.workflow_stages set label = 'Siap Produksi', hint = 'Desain final & bahan siap; menunggu dikerjakan' where kind = 'wo' and key = 'persiapan';
update public.workflow_stages set label = 'Produk Jadi', hint = 'Jumlah & spesifikasi sesuai, QC lolos, packing selesai' where kind = 'wo' and key = 'selesai';
insert into public.workflow_stages (kind, key, label, hint, sort_order, color, progress, is_system)
values ('wo', 'qc', 'QC & Packing', 'Cek jumlah & spesifikasi, QC, packing', 80, 'biru-muda', 80, true)
on conflict do nothing;
-- inserted rows start as non-system (guard); mark the stages the rules depend on
update public.workflow_stages set is_system = true where kind = 'wo' and key in ('persiapan', 'produksi', 'qc', 'selesai');

-- ============================================================================================
-- 2. Rules on Sales Orders
-- ============================================================================================

-- DP rules (start_rule is replaced by release_status)
create or replace function private.so_dp_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_paid numeric;
begin
  if new.dp_type = 'percent' and new.dp_value is null then
    new.dp_value := coalesce((select value from public.app_settings where key = 'dp_percent'), 50);
  end if;
  if new.dp_type = 'percent' and (new.dp_value < 0 or new.dp_value > 100) then
    raise exception 'Persentase DP harus 0 sampai 100';
  end if;
  if new.dp_type = 'amount' and coalesce(new.dp_value, -1) < 0 then
    raise exception 'Nominal DP harus diisi (0 atau lebih)';
  end if;
  if tg_op = 'UPDATE' and (new.dp_type is distinct from old.dp_type or new.dp_value is distinct from old.dp_value) then
    select coalesce(sum(amount_paid), 0) into v_paid from public.invoices where sales_order_id = new.id;
    if v_paid > 0 then raise exception 'DP % sudah dibayar, nominal DP tidak bisa diubah lagi', new.so_number; end if;
    if exists (select 1 from public.invoices where sales_order_id = new.id and invoice_type = 'pelunasan') then
      raise exception 'Tagihan pelunasan % sudah terbit, DP tidak bisa diubah lagi', new.so_number;
    end if;
    if new.delivered_at is not null then raise exception 'Sales Order % sudah diserahkan, DP tidak bisa diubah', new.so_number; end if;
  end if;
  return new;
end $$;

-- What a user may change directly. Status steps, approvals, production permission, handover and
-- partnership verification go through the functions below (security definer), which this check lets through.
create or replace function private.so_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'Sales Order baru selalu dimulai sebagai Draft'; end if;
    new.production_ready := false; new.release_status := 'none';
    new.approved_at := null; new.confirmed_at := null; new.delivered_at := null; new.received_at := null;
    return new;
  end if;
  if new.status is distinct from old.status and not (new.status = 'cancelled' and old.status in ('draft', 'confirmed')) then
    raise exception 'Status Sales Order diubah lewat tombol Konfirmasi / Kembalikan ke Draft';
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if old.delivered_at is not null then raise exception 'Sales Order yang sudah diserahkan tidak bisa dibatalkan'; end if;
    if exists (select 1 from public.invoices where sales_order_id = old.id and amount_paid > 0) then
      raise exception 'Sales Order % sudah ada pembayaran, tidak bisa dibatalkan', old.so_number;
    end if;
  end if;
  if new.production_ready is distinct from old.production_ready then raise exception 'Status siap produksi diatur otomatis'; end if;
  if (new.release_status, new.released_by, new.released_at, new.release_note, new.release_commit_date, new.release_requested_by,
      new.release_requested_at, new.release_paid, new.release_remaining, new.release_decision_note)
     is distinct from
     (old.release_status, old.released_by, old.released_at, old.release_note, old.release_commit_date, old.release_requested_by,
      old.release_requested_at, old.release_paid, old.release_remaining, old.release_decision_note) then
    raise exception 'Izin produksi diajukan dan diputuskan lewat tombol di halaman Sales Order';
  end if;
  if (new.approved_at, new.approval_channel, new.approval_proof, new.approval_note, new.approval_by, new.approval_snapshot, new.confirmed_at)
     is distinct from (old.approved_at, old.approval_channel, old.approval_proof, old.approval_note, old.approval_by, old.approval_snapshot, old.confirmed_at) then
    raise exception 'Persetujuan pelanggan dicatat lewat tombol Konfirmasi Pesanan';
  end if;
  if (new.delivered_at, new.delivered_by, new.handover_method, new.courier, new.tracking_no, new.received_at, new.receiver_name, new.receipt_proof)
     is distinct from (old.delivered_at, old.delivered_by, old.handover_method, old.courier, old.tracking_no, old.received_at, old.receiver_name, old.receipt_proof) then
    raise exception 'Penyerahan barang dicatat lewat tombol Serahkan / Konfirmasi Diterima';
  end if;
  if (new.follow_verified_at, new.follow_verified_by, new.content_done_at, new.content_done_by)
     is distinct from (old.follow_verified_at, old.follow_verified_by, old.content_done_at, old.content_done_by) then
    raise exception 'Kewajiban partnership diverifikasi lewat tombol di halaman Sales Order';
  end if;
  if old.status <> 'draft' and (new.discount is distinct from old.discount or new.contact_id is distinct from old.contact_id
     or new.design_version is distinct from old.design_version or new.drive_link is distinct from old.drive_link) then
    raise exception 'Pesanan % sudah dikonfirmasi pelanggan. Kembalikan ke Draft dulu untuk mengubah isi pesanan.', old.so_number;
  end if;
  return new;
end $$;
create trigger trg_sales_orders_guard before insert or update on public.sales_orders
  for each row execute function private.so_guard();

-- the order content is what the customer approved: items change only while the SO is a draft
create or replace function private.so_items_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_status public.so_status; v_no text;
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  select status, so_number into v_status, v_no from public.sales_orders where id = coalesce(new.sales_order_id, old.sales_order_id);
  if v_status is distinct from 'draft' then
    raise exception 'Item % terkunci karena pesanan sudah dikonfirmasi pelanggan. Owner bisa mengembalikannya ke Draft.', v_no;
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_sales_order_items_guard before insert or update or delete on public.sales_order_items
  for each row execute function private.so_items_guard();

-- Siap produksi: confirmed with the customer's approval, and the agreed DP verified or the Owner's approval
create or replace function private.refresh_production_ready(p_so uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders; d public.invoices; v boolean;
begin
  select * into s from public.sales_orders where id = p_so;
  if not found then return; end if;
  select * into d from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
  v := s.status = 'confirmed' and s.approved_at is not null and (
         s.release_status = 'approved'
      or private.dp_amount(s.dp_type, s.dp_value, s.total) = 0
      or d.status = 'paid');
  update public.sales_orders set production_ready = v, dp_reconciled = coalesce(d.status = 'paid', false)
    where id = p_so and (production_ready is distinct from v or dp_reconciled is distinct from coalesce(d.status = 'paid', false));
end $$;

-- why production may not start yet (null = it may)
create or replace function private.release_blocker(p_so uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.status = 'cancelled' then 'Sales Order dibatalkan'
    when s.status = 'draft' then 'Menunggu konfirmasi pesanan & persetujuan desain'
    when s.production_ready then null
    when s.release_status = 'requested' then 'Menunggu Persetujuan Owner'
    else 'Menunggu DP' end
  from public.sales_orders s where s.id = p_so
$$;

create or replace function private.require_dp_paid(p_sales_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders;
begin
  select * into s from public.sales_orders where id = p_sales_order_id;
  if not found then raise exception 'Sales Order tidak ditemukan'; end if;
  if not s.production_ready then
    raise exception 'Sales Order % belum boleh diproduksi: %.', s.so_number, private.release_blocker(s.id);
  end if;
end $$;

-- DP invoice: none while draft; created at confirmation; resized while unpaid
create or replace function private.sync_dp_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer := coalesce((select value from public.app_settings where key = 'dp_due_days'), 7)::integer;
  v_amount numeric := private.dp_amount(new.dp_type, new.dp_value, new.total);
  d public.invoices;
begin
  select * into d from public.invoices where sales_order_id = new.id and invoice_type = 'dp';
  if new.status = 'draft' then
    if d.id is not null and d.amount_paid = 0 and not exists (select 1 from public.payments p where p.invoice_id = d.id) then
      delete from public.invoices where id = d.id;
    end if;
  elsif new.status = 'confirmed' and new.delivered_at is null then
    if d.id is null then
      if v_amount > 0 then
        insert into public.invoices (sales_order_id, invoice_type, amount, due_date)
        values (new.id, 'dp', v_amount, (now() at time zone 'Asia/Jakarta')::date + v_days)
        on conflict do nothing;
      end if;
    elsif d.amount_paid = 0 and not exists (select 1 from public.payments p where p.invoice_id = d.id) then
      if v_amount = 0 then
        delete from public.invoices where id = d.id;
      elsif d.amount <> v_amount then
        update public.invoices set amount = v_amount, updated_at = now() where id = d.id;
      end if;
    end if;
  end if;
  perform private.refresh_production_ready(new.id);
  return null;
end $$;

-- WO can be made for a confirmed order (it then waits for production permission)
create or replace function private.gate_work_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders;
begin
  if tg_op = 'INSERT' or new.sales_order_id is distinct from old.sales_order_id then
    select * into s from public.sales_orders where id = new.sales_order_id;
    if s.status is distinct from 'confirmed' then
      raise exception 'Work Order hanya untuk Sales Order yang sudah dikonfirmasi pelanggan';
    end if;
  end if;
  return new;
end $$;

-- WO stage rules
create or replace function private.wo_stage_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.stage <> 'persiapan' then perform private.require_dp_paid(new.sales_order_id); end if;
  elsif new.stage is distinct from old.stage then
    if new.stage <> 'persiapan' then perform private.require_dp_paid(new.sales_order_id); end if;
    if new.stage = 'selesai' and new.qc_passed_at is null then
      raise exception 'WO % belum lolos QC. Isi hasil QC di tahap QC & Packing dulu.', new.wo_number;
    end if;
    if new.stage <> 'selesai' then new.qc_passed_at := null; end if;
  end if;
  return new;
end $$;
create trigger trg_work_orders_stage_rules before insert or update on public.work_orders
  for each row execute function private.wo_stage_rules();

-- materials are used only once production may start
create or replace function private.wo_usage_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_so uuid;
begin
  select sales_order_id into v_so from public.work_orders where id = new.work_order_id;
  perform private.require_dp_paid(v_so);
  return new;
end $$;
create trigger trg_wo_usage_gate before insert on public.wo_material_usage
  for each row execute function private.wo_usage_gate();

-- final invoice ("tagih sisa pembayaran")
create or replace function private.issue_final_invoice(p_so uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders; v_inv uuid; v_billed numeric;
  v_days integer := coalesce((select value from public.app_settings where key = 'pelunasan_due_days'), 7)::integer;
begin
  select * into s from public.sales_orders where id = p_so;
  if s.status <> 'confirmed' then return null; end if;
  select id into v_inv from public.invoices where sales_order_id = p_so and invoice_type = 'pelunasan';
  if v_inv is not null then return v_inv; end if;
  select coalesce(sum(amount), 0) into v_billed from public.invoices where sales_order_id = p_so;
  if s.total - v_billed <= 0 then return null; end if;
  insert into public.invoices (sales_order_id, invoice_number, invoice_type, amount, due_date)
  values (p_so, '', 'pelunasan', s.total - v_billed, (now() at time zone 'Asia/Jakarta')::date + v_days)
  returning id into v_inv;
  return v_inv;
end $$;

-- Produk Jadi on every WO of the order → bill the rest
create or replace function private.wo_done_bill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stage = 'selesai' and old.stage is distinct from 'selesai'
     and not exists (select 1 from public.work_orders w where w.sales_order_id = new.sales_order_id and w.stage <> 'selesai') then
    perform private.issue_final_invoice(new.sales_order_id);
  end if;
  return null;
end $$;
create trigger trg_work_orders_done_bill after update of stage on public.work_orders
  for each row execute function private.wo_done_bill();

-- ============================================================================================
-- 3. Actions
-- ============================================================================================

create or replace function private.require_role(p_roles public.user_role[])
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v uuid := private.current_app_user();
begin
  if v is null or not private.has_role(p_roles) then raise exception 'Tidak punya akses untuk tindakan ini'; end if;
  return v;
end $$;

-- "Buat Order" straight from a lead or a customer, without a quotation
create or replace function public.create_draft_order(p_contact uuid default null, p_lead uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); l public.leads; v_so uuid;
begin
  if p_lead is not null then
    select * into l from public.leads where id = p_lead;
    if not found then raise exception 'Lead tidak ditemukan'; end if;
    if l.stage = 'lost' then raise exception 'Lead sudah Lost'; end if;
  end if;
  if coalesce(p_contact, l.contact_id) is null then raise exception 'Pilih pelanggan dulu'; end if;
  insert into public.sales_orders (lead_id, contact_id, so_number, status, event_date, sales_id, notes)
  values (p_lead, coalesce(p_contact, l.contact_id), '', 'draft', l.event_date, coalesce(l.sales_id, v_user),
          nullif(concat_ws(E'\n', l.product_interest, case when l.qty_estimate is not null then 'Perkiraan jumlah: ' || l.qty_estimate end, l.spec_notes), ''))
  returning id into v_so;
  return v_so;
end $$;

-- an accepted quotation becomes a Draft SO (lead becomes Won only when the order is confirmed)
create or replace function public.create_so_from_quotation(p_quotation_id uuid, p_event_date date default null, p_drive_link text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]);
  q public.quotations%rowtype; v_so uuid; v_event date; v_sales uuid;
begin
  select * into q from public.quotations where id = p_quotation_id;
  if not found then raise exception 'Quotation tidak ditemukan'; end if;
  if exists (select 1 from public.sales_orders s where s.quotation_id = q.id and s.status <> 'cancelled') then
    raise exception 'Quotation % sudah punya Sales Order', q.quotation_number;
  end if;
  if not exists (select 1 from public.quotation_items i where i.quotation_id = q.id) then raise exception 'Quotation belum punya item'; end if;
  select coalesce(p_event_date, l.event_date), l.sales_id into v_event, v_sales from public.leads l where l.id = q.lead_id;

  insert into public.sales_orders (quotation_id, lead_id, contact_id, so_number, status, event_date, drive_link, discount, dp_type, dp_value, sales_id)
  values (q.id, q.lead_id, q.contact_id, '', 'draft', coalesce(v_event, p_event_date), p_drive_link, q.discount, q.dp_type, q.dp_value, coalesce(v_sales, v_user))
  returning id into v_so;
  insert into public.sales_order_items (sales_order_id, product_id, description, qty, unit_price)
  select v_so, i.product_id, i.description, i.qty, i.unit_price from public.quotation_items i where i.quotation_id = q.id;

  update public.quotations set status = 'accepted' where id = q.id;
  update public.quotations set status = 'rejected' where lead_id = q.lead_id and id <> q.id and status in ('draft', 'sent');
  if q.lead_id is not null then
    update public.leads set stage = 'negotiation', updated_at = now() where id = q.lead_id and stage in ('new', 'follow_up');
  end if;
  return v_so;
end $$;

-- Konfirmasi Pesanan & Persetujuan Desain
create or replace function public.confirm_sales_order(p_so uuid, p_channel text, p_proof text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); s public.sales_orders; v_missing text[] := '{}';
begin
  select * into s from public.sales_orders where id = p_so for update;
  if not found then raise exception 'Sales Order tidak ditemukan'; end if;
  if s.status <> 'draft' then raise exception 'Sales Order % bukan Draft', s.so_number; end if;
  if not exists (select 1 from public.sales_order_items where sales_order_id = p_so) then v_missing := v_missing || 'item pesanan'::text; end if;
  if exists (select 1 from public.sales_order_items where sales_order_id = p_so and (qty <= 0 or unit_price <= 0)) then
    v_missing := v_missing || 'jumlah & harga tiap item'::text;
  end if;
  if s.event_date is null then v_missing := v_missing || 'deadline / tanggal event'::text; end if;
  if coalesce(trim(s.drive_link), '') = '' then v_missing := v_missing || 'link desain final'::text; end if;
  if coalesce(trim(s.design_version), '') = '' then v_missing := v_missing || 'versi desain'::text; end if;
  if p_channel is null then v_missing := v_missing || 'cara pelanggan menyetujui'::text; end if;
  if coalesce(trim(p_proof), '') = '' then v_missing := v_missing || 'bukti persetujuan'::text; end if;
  if cardinality(v_missing) > 0 then raise exception 'Belum lengkap: %', array_to_string(v_missing, ', '); end if;

  update public.sales_orders set
    status = 'confirmed', confirmed_at = now(), approved_at = now(), approval_by = v_user,
    approval_channel = p_channel, approval_proof = trim(p_proof), approval_note = nullif(trim(coalesce(p_note, '')), ''),
    approval_snapshot = jsonb_build_object(
      'total', s.total, 'discount', s.discount, 'deadline', s.event_date, 'design_link', s.drive_link, 'design_version', s.design_version,
      'dp_type', s.dp_type, 'dp_value', s.dp_value,
      'items', (select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'description', i.description, 'qty', i.qty,
                                                    'unit_price', i.unit_price, 'line_total', i.line_total) order by i.description)
                  from public.sales_order_items i where i.sales_order_id = p_so))
  where id = p_so;

  if s.lead_id is not null then update public.leads set stage = 'won', updated_at = now() where id = s.lead_id and stage <> 'won'; end if;

  -- products made in-house get their Work Order now, waiting for production permission
  if exists (select 1 from public.sales_order_items i join public.products p on p.id = i.product_id
             where i.sales_order_id = p_so and p.product_type = 'manufactured')
     and not exists (select 1 from public.work_orders where sales_order_id = p_so) then
    insert into public.work_orders (sales_order_id, wo_number, stage, drive_link, target_date)
    values (p_so, '', 'persiapan', s.drive_link, s.event_date);
  end if;
end $$;

-- Owner: back to Draft to change an approved order (nothing paid, production not started)
create or replace function public.reopen_sales_order(p_so uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner']::public.user_role[]); s public.sales_orders;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if s.status <> 'confirmed' then raise exception 'Hanya Sales Order terkonfirmasi yang bisa dikembalikan ke Draft'; end if;
  if s.delivered_at is not null then raise exception 'Barang sudah diserahkan'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Isi alasan'; end if;
  if exists (select 1 from public.invoices where sales_order_id = p_so and amount_paid > 0) then
    raise exception 'Sudah ada pembayaran untuk % sehingga tidak bisa dikembalikan ke Draft', s.so_number;
  end if;
  if exists (select 1 from public.work_orders w where w.sales_order_id = p_so
             and (w.stage <> 'persiapan' or exists (select 1 from public.wo_material_usage u where u.work_order_id = w.id))) then
    raise exception 'Produksi % sudah berjalan', s.so_number;
  end if;
  if exists (select 1 from public.purchase_orders where sales_order_id = p_so and status <> 'cancelled') then
    raise exception 'Ada PO proyek untuk %; batalkan dulu', s.so_number;
  end if;
  delete from public.work_orders where sales_order_id = p_so;
  delete from public.invoices where sales_order_id = p_so and invoice_type = 'pelunasan';
  update public.sales_orders set status = 'draft', confirmed_at = null, approved_at = null, approval_by = null, approval_channel = null,
    approval_proof = null, approval_snapshot = null,
    approval_note = 'Dikembalikan ke Draft: ' || trim(p_reason),
    release_status = 'none', released_by = null, released_at = null, release_note = null, release_commit_date = null,
    release_requested_by = null, release_requested_at = null, release_paid = null, release_remaining = null, release_decision_note = null
  where id = p_so;
end $$;

-- request to start production before the DP is verified
create or replace function public.request_production_release(p_so uuid, p_reason text, p_commit_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); s public.sales_orders; v_paid numeric;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if s.status <> 'confirmed' then raise exception 'Konfirmasi pesanan & persetujuan desain dulu'; end if;
  if s.production_ready then raise exception 'Sales Order % sudah siap produksi', s.so_number; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Isi alasan permohonan'; end if;
  if p_commit_date is null then raise exception 'Isi tanggal komitmen pembayaran pelanggan'; end if;
  select coalesce(sum(amount_paid), 0) into v_paid from public.invoices where sales_order_id = p_so;
  update public.sales_orders set release_status = 'requested', release_note = trim(p_reason), release_commit_date = p_commit_date,
    release_requested_by = v_user, release_requested_at = now(), release_paid = v_paid, release_remaining = s.total - v_paid,
    released_by = null, released_at = null, release_decision_note = null
  where id = p_so;
end $$;

-- Owner decides
create or replace function public.decide_production_release(p_so uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner']::public.user_role[]); s public.sales_orders; v_paid numeric;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if s.release_status <> 'requested' then raise exception 'Tidak ada permohonan izin produksi yang menunggu'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Isi alasan penolakan'; end if;
  select coalesce(sum(amount_paid), 0) into v_paid from public.invoices where sales_order_id = p_so;
  update public.sales_orders set release_status = case when p_approve then 'approved' else 'rejected' end,
    released_by = v_user, released_at = now(), release_decision_note = nullif(trim(coalesce(p_note, '')), ''),
    release_paid = v_paid, release_remaining = s.total - v_paid
  where id = p_so;
end $$;

-- QC result
create or replace function public.record_wo_qc(p_wo uuid, p_qty_ok boolean, p_spec_ok boolean, p_packing_done boolean, p_pass boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'production']::public.user_role[]); w public.work_orders;
begin
  select * into w from public.work_orders where id = p_wo for update;
  if w.stage <> 'qc' then raise exception 'WO % belum di tahap QC & Packing', w.wo_number; end if;
  if p_pass then
    if not (p_qty_ok and p_spec_ok and p_packing_done) then
      raise exception 'Produk Jadi butuh jumlah sesuai, spesifikasi sesuai, dan packing selesai';
    end if;
    update public.work_orders set qc_qty_ok = true, qc_spec_ok = true, qc_packing_done = true, qc_by = v_user,
      qc_note = nullif(trim(coalesce(p_note, '')), ''), qc_passed_at = now(), stage = 'selesai' where id = p_wo;
    update public.wo_stage_logs set note = coalesce('QC lolos. ' || nullif(trim(coalesce(p_note, '')), ''), 'QC lolos')
      where id = (select id from public.wo_stage_logs where work_order_id = p_wo order by changed_at desc limit 1);
  else
    if coalesce(trim(p_note), '') = '' then raise exception 'Tulis temuan QC yang harus diperbaiki'; end if;
    update public.work_orders set qc_qty_ok = p_qty_ok, qc_spec_ok = p_spec_ok, qc_packing_done = p_packing_done, qc_by = v_user,
      qc_note = trim(p_note), qc_fail_count = qc_fail_count + 1, stage = 'produksi' where id = p_wo;
    update public.wo_stage_logs set note = 'QC tidak lolos, perbaikan produksi: ' || trim(p_note)
      where id = (select id from public.wo_stage_logs where work_order_id = p_wo order by changed_at desc limit 1);
  end if;
end $$;

-- "Tagih sisa pembayaran"
create or replace function public.issue_final_invoice(p_so uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); s public.sales_orders; v uuid;
begin
  select * into s from public.sales_orders where id = p_so;
  if s.status <> 'confirmed' then raise exception 'Sales Order belum dikonfirmasi'; end if;
  v := private.issue_final_invoice(p_so);
  if v is null then raise exception 'Tidak ada sisa tagihan untuk %', s.so_number; end if;
  return v;
end $$;

-- partnership obligations
create or replace function public.verify_partnership(p_so uuid, p_kind text, p_note text default null, p_link text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); s public.sales_orders;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if not s.is_partnership then raise exception 'Bukan order partnership'; end if;
  if p_kind = 'follow' then
    update public.sales_orders set follow_verified_at = now(), follow_verified_by = v_user,
      follow_note = coalesce(nullif(trim(coalesce(p_note, '')), ''), follow_note) where id = p_so;
  elsif p_kind = 'content' then
    if s.received_at is null then raise exception 'Konten partnership dicek setelah order selesai'; end if;
    if coalesce(trim(coalesce(p_link, s.content_link)), '') = '' then raise exception 'Isi link konten yang sudah tayang'; end if;
    update public.sales_orders set content_done_at = now(), content_done_by = v_user, content_link = coalesce(nullif(trim(coalesce(p_link, '')), ''), content_link),
      content_note = coalesce(nullif(trim(coalesce(p_note, '')), ''), content_note) where id = p_so;
  else
    raise exception 'Jenis kewajiban tidak dikenal';
  end if;
end $$;

-- Handover: only when everything is paid (and the partnership follow obligation is verified)
drop function if exists public.deliver_sales_order(uuid);
create or replace function private.deliver_sales_order(p_so uuid, p_at timestamptz, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders%rowtype; r record; v_issue uuid; v_open text; v_billed numeric; v_paid numeric;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if not found then raise exception 'Sales Order tidak ditemukan'; end if;
  if s.status <> 'confirmed' then raise exception 'Sales Order % belum dikonfirmasi atau dibatalkan', s.so_number; end if;
  if s.delivered_at is not null then raise exception 'Sales Order % sudah diserahkan', s.so_number; end if;
  if exists (select 1 from public.work_orders w where w.sales_order_id = p_so and w.stage <> 'selesai')
     or (exists (select 1 from public.sales_order_items i join public.products p on p.id = i.product_id
                 where i.sales_order_id = p_so and p.product_type = 'manufactured')
         and not exists (select 1 from public.work_orders w where w.sales_order_id = p_so)) then
    raise exception 'Produk % belum jadi: Work Order belum lolos QC', s.so_number;
  end if;
  select string_agg(po_number, ', ') into v_open from public.purchase_orders
    where sales_order_id = p_so and kind = 'project' and status in ('draft', 'ordered');
  if v_open is not null then raise exception 'PO proyek % belum diterima. Barang maklun harus datang dulu.', v_open; end if;
  select coalesce(sum(amount), 0), coalesce(sum(amount_paid), 0) into v_billed, v_paid from public.invoices where sales_order_id = p_so;
  if v_billed < s.total then raise exception 'Tagihan pelunasan % belum diterbitkan', s.so_number; end if;
  if v_paid < s.total or exists (select 1 from public.invoices where sales_order_id = p_so and status <> 'paid') then
    raise exception 'Penyerahan ditahan: tagihan % belum lunas terverifikasi (terbayar % dari %)', s.so_number, v_paid, s.total;
  end if;
  if s.is_partnership and s.follow_required and s.follow_verified_at is null then
    raise exception 'Penyerahan ditahan: kewajiban follow partnership % belum diverifikasi', s.so_number;
  end if;

  for r in select i.product_id, sum(i.qty) qty, p.unit_cost, p.name
           from public.sales_order_items i join public.products p on p.id = i.product_id
           where i.sales_order_id = p_so and p.product_type not in ('manufactured', 'service')
             and not exists (select 1 from public.purchase_order_items pi join public.purchase_orders po on po.id = pi.purchase_order_id
                             where po.sales_order_id = p_so and po.kind = 'project' and po.status = 'received'
                               and pi.product_id = i.product_id)
           group by i.product_id, p.unit_cost, p.name loop
    perform private.move_stock(r.product_id, -r.qty);
    insert into public.so_stock_issues (sales_order_id, product_id, qty, unit_cost, line_cost, issued_at)
    values (p_so, r.product_id, r.qty, r.unit_cost, round(r.qty * r.unit_cost, 2), p_at) returning id into v_issue;
    perform private.post_journal('so_issue', v_issue, (p_at at time zone 'Asia/Jakarta')::date,
      'Pengiriman ' || r.name || ' · ' || s.so_number,
      private.product_account(r.product_id, 'cogs'), private.product_account(r.product_id, 'valuation'), round(r.qty * r.unit_cost, 2));
  end loop;

  update public.sales_orders set delivered_at = p_at, delivered_by = p_user where id = p_so;
  return p_so;
end $$;

create or replace function public.handover_sales_order(p_so uuid, p_method text, p_courier text default null, p_tracking text default null,
                                                     p_receiver text default null, p_proof text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]);
begin
  if p_method = 'diambil' then
    if coalesce(trim(p_receiver), '') = '' then raise exception 'Isi nama penerima barang'; end if;
  elsif p_method = 'dikirim' then
    if coalesce(trim(p_courier), '') = '' or coalesce(trim(p_tracking), '') = '' then raise exception 'Isi kurir dan nomor resi'; end if;
  else
    raise exception 'Pilih metode penyerahan: diambil atau dikirim';
  end if;
  perform private.deliver_sales_order(p_so, now(), v_user);
  update public.sales_orders set handover_method = p_method, courier = nullif(trim(coalesce(p_courier, '')), ''),
    tracking_no = nullif(trim(coalesce(p_tracking, '')), ''),
    receiver_name = case when p_method = 'diambil' then trim(p_receiver) end,
    receipt_proof = case when p_method = 'diambil' then nullif(trim(coalesce(p_proof, '')), '') end,
    received_at = case when p_method = 'diambil' then now() end
  where id = p_so;
end $$;

-- shipped goods arrived
create or replace function public.confirm_so_receipt(p_so uuid, p_receiver text, p_proof text default null, p_at timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid := private.require_role(array['owner', 'sales']::public.user_role[]); s public.sales_orders;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if s.delivered_at is null then raise exception 'Barang belum diserahkan ke kurir'; end if;
  if s.received_at is not null then raise exception 'Penerimaan sudah dicatat'; end if;
  if coalesce(trim(p_receiver), '') = '' then raise exception 'Isi nama penerima'; end if;
  update public.sales_orders set received_at = coalesce(p_at, now()), receiver_name = trim(p_receiver),
    receipt_proof = nullif(trim(coalesce(p_proof, '')), '') where id = p_so;
end $$;

-- ============================================================================================
-- 4. Accounting: invoices are customer advances until handover
-- ============================================================================================

create or replace function private.post_invoice_gl(p_inv uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare i public.invoices; s public.sales_orders; v_cust text;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then perform private.unpost_journal('invoice', p_inv); return; end if;
  select * into s from public.sales_orders where id = i.sales_order_id;
  if s.status = 'cancelled' and coalesce(i.amount_paid, 0) = 0 then perform private.unpost_journal('invoice', p_inv); return; end if;
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  perform private.post_journal('invoice', i.id, (i.created_at at time zone 'Asia/Jakarta')::date,
    case when i.invoice_type = 'dp' then 'Invoice DP ' else 'Invoice pelunasan ' end || i.invoice_number || ' · ' || coalesce(v_cust, ''),
    private.coa('1-1300'), private.coa('2-1400'), i.amount);
end $$;

create or replace function private.post_so_revenue(p_so uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders; v_billed numeric; v_cust text; v_parts jsonb;
begin
  select * into s from public.sales_orders where id = p_so;
  if not found or s.delivered_at is null or s.status = 'cancelled' then perform private.unpost_journal('so_revenue', p_so); return; end if;
  select coalesce(sum(amount), 0) into v_billed from public.invoices where sales_order_id = p_so;
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  v_parts := private.so_income_parts(p_so);
  if v_parts = '[]' then v_parts := jsonb_build_array(jsonb_build_object('account', private.product_account(null, 'income'), 'weight', 1)); end if;
  perform private.post_journal_lines('so_revenue', p_so, (s.delivered_at at time zone 'Asia/Jakarta')::date,
    'Pengakuan pendapatan ' || s.so_number || ' (barang diserahkan) · ' || coalesce(v_cust, ''),
    jsonb_build_array(jsonb_build_object('account', private.coa('2-1400'), 'debit', v_billed, 'credit', 0))
    || private.split_lines(v_parts, v_billed, 'credit'));
end $$;

create or replace function private.gl_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.unpost_journal('invoice', old.id);
    perform private.post_so_revenue(old.sales_order_id);
    return null;
  end if;
  if tg_op = 'UPDATE' and new.amount = old.amount and new.created_at = old.created_at
     and new.invoice_number = old.invoice_number and new.sales_order_id = old.sales_order_id
     and (new.amount_paid > 0) = (old.amount_paid > 0) then
    return null;
  end if;
  perform private.post_invoice_gl(new.id);
  perform private.post_so_revenue(new.sales_order_id);
  return null;
end $$;

-- re-post every invoice and every handed-over order on the new basis (same totals, same dates)
do $$ declare r record; begin
  for r in select id from public.invoices loop perform private.post_invoice_gl(r.id); end loop;
  for r in select id from public.sales_orders where delivered_at is not null loop perform private.post_so_revenue(r.id); end loop;
end $$;

-- checks: Uang Muka Pelanggan = every invoice of orders not handed over yet; revenue = orders handed over
create or replace function public.balance_checks()
returns table(sort integer, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
language sql
stable
set search_path = ''
as $$
  with b as (select a.code, a.id, coalesce(sum(case when a.type in ('asset', 'expense') then l.debit - l.credit else l.credit - l.debit end), 0) v
             from public.chart_of_accounts a left join public.journal_lines l on l.account_id = a.id group by a.code, a.id),
  bk as (select code, v from b),
  inv as (select private.accounts_in_use('valuation') ids),
  x as (
    select 10 s, '1-1300' c, 'Piutang Usaha' lbl, 'Sisa tagihan invoice yang belum dibayar' src,
      (select coalesce(sum(i.amount - i.amount_paid), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where not (so.status = 'cancelled' and i.amount_paid = 0)) amt, '/invoice' lnk
    union all select 20, '2-1400', 'Uang Muka Pelanggan', 'Invoice (DP & pelunasan) dari pesanan yang belum diserahkan',
      (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where so.delivered_at is null and not (so.status = 'cancelled' and i.amount_paid = 0)), '/sales-order'
    union all select 30, '2-1100', 'Utang Usaha', 'PO diterima yang belum dibayar',
      (select coalesce(sum(total - amount_paid), 0) from public.purchase_orders where status = 'received'), '/purchase-order'
    union all select 50, '2-1300', 'Dana Masuk Belum Dialokasikan', 'Mutasi masuk yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'in'), '/keuangan/mutasi'
    union all select 60, '1-1500', 'Dana Keluar Belum Dialokasikan', 'Mutasi keluar yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'out'), '/keuangan/mutasi'
    union all select 70, '1-1900', 'Dana dalam Perjalanan', 'Transfer antar rekening harus selalu nol', 0, '/keuangan/kas'
  )
  select x.s, x.c, x.lbl, coalesce(bk.v, 0), x.src, x.amt, coalesce(bk.v, 0) - x.amt, x.lnk from x left join bk on bk.code = x.c
  union all
  select 40, private.codes(inv.ids), 'Persediaan', (select coalesce(sum(b.v), 0) from b where b.id = any(inv.ids)),
    'Stok × harga pokok rata-rata di Produk & Stok (semua akun persediaan)', st.v, (select coalesce(sum(b.v), 0) from b where b.id = any(inv.ids)) - st.v, '/produk?tab=nilai'
  from inv cross join (select coalesce(round(sum(greatest(current_stock, 0) * unit_cost), 2), 0) v from public.products where product_type <> 'manufactured') st
  union all
  select 80 + row_number() over (order by ba.created_at)::int, a.code, ba.name, bookv.v,
         'Saldo rekening koran per ' || to_char(ba.statement_date, 'DD-MM-YYYY'), ba.statement_balance, bookv.v - ba.statement_balance, '/keuangan/kas'
  from public.bank_accounts ba join public.chart_of_accounts a on a.id = ba.coa_id
  cross join lateral (select coalesce(sum(l.debit - l.credit), 0) v from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
                      where l.account_id = ba.coa_id and e.entry_date <= ba.statement_date) bookv
  where ba.statement_balance is not null and ba.statement_date is not null
  union all
  select 99, 'D=K', 'Total debit = total kredit', (select coalesce(sum(debit), 0) from public.journal_lines), 'Total kredit semua jurnal',
         (select coalesce(sum(credit), 0) from public.journal_lines), (select coalesce(sum(debit - credit), 0) from public.journal_lines), '/keuangan/jurnal'
  order by 1
$$;

create or replace function public.pnl_checks(p_from date, p_to date)
returns table(sort integer, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
language sql
stable
set search_path = ''
as $$
  with mv as (
    select a.id, a.code, a.type, coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit else l.debit - l.credit end), 0) v
    from public.chart_of_accounts a
    left join public.journal_lines l on l.account_id = a.id
      and exists (select 1 from public.journal_entries e where e.id = l.entry_id and e.entry_date between p_from and p_to)
    group by a.id, a.code, a.type
  ),
  acc as (select private.accounts_in_use('income') inc, private.accounts_in_use('cogs') cogs, private.accounts_in_use('adjustment') adj)
  select 10, private.codes(acc.inc), 'Pendapatan Penjualan', (select coalesce(sum(v), 0) from mv where mv.id = any(acc.inc)), 'Nilai pesanan yang diserahkan di periode ini + mutasi bank ke akun pendapatan',
    x.v, (select coalesce(sum(v), 0) from mv where mv.id = any(acc.inc)) - x.v, '/sales-order'
  from acc cross join lateral (select (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where so.status <> 'cancelled' and so.delivered_at is not null
          and (so.delivered_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
       + (select coalesce(sum(cl.amount), 0) from public.cash_account_lines cl join public.cash_transactions t on t.id = cl.cash_transaction_id
            where cl.account_id = any(acc.inc) and t.trx_date between p_from and p_to) v) x
  union all
  select 20, private.codes(acc.cogs), 'HPP (bahan, maklun, barang terjual)', (select coalesce(sum(v), 0) from mv where mv.id = any(acc.cogs)),
    'Pemakaian bahan di WO + PO proyek diterima + barang stok yang dikirim',
    x.v, (select coalesce(sum(v), 0) from mv where mv.id = any(acc.cogs)) - x.v, '/purchase-order'
  from acc cross join lateral (select (select coalesce(sum(line_cost), 0) from public.wo_material_usage where (recorded_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
             + (select coalesce(sum(total), 0) from public.purchase_orders where kind = 'project' and status = 'received'
                  and (received_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
             + (select coalesce(sum(line_cost), 0) from public.so_stock_issues where (issued_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
             + (select coalesce(sum(cl.amount), 0) from public.cash_account_lines cl join public.cash_transactions t on t.id = cl.cash_transaction_id
                  where cl.account_id = any(acc.cogs) and t.trx_date between p_from and p_to) v) x
  union all
  select 40, '6-xxxx', 'Beban operasional',
    (select coalesce(sum(v), 0) from mv where code like '6-%' and not mv.id = any(acc.cogs || acc.adj)), 'Mutasi bank yang dicocokkan ke akun biaya',
    x.v, (select coalesce(sum(v), 0) from mv where code like '6-%' and not mv.id = any(acc.cogs || acc.adj)) - x.v, '/keuangan/kas'
  from acc cross join lateral (select coalesce(sum(cl.amount), 0) v from public.cash_account_lines cl join public.cash_transactions t on t.id = cl.cash_transaction_id
        join public.chart_of_accounts a on a.id = cl.account_id
        where a.code like '6-%' and not a.id = any(acc.cogs || acc.adj) and t.trx_date between p_from and p_to) x
  order by 1
$$;

-- ============================================================================================
-- 5. start_rule is replaced by release_status
-- ============================================================================================
alter table public.sales_orders drop column start_rule;
select private.refresh_production_ready(id) from public.sales_orders;

-- ============================================================================================
-- grants
-- ============================================================================================
revoke all on function private.so_guard() from public, anon;
revoke all on function private.so_items_guard() from public, anon;
revoke all on function private.release_blocker(uuid) from public, anon, authenticated, service_role;
revoke all on function private.wo_stage_rules() from public, anon, authenticated, service_role;
revoke all on function private.wo_usage_gate() from public, anon, authenticated, service_role;
revoke all on function private.issue_final_invoice(uuid) from public, anon, authenticated, service_role;
revoke all on function private.wo_done_bill() from public, anon, authenticated, service_role;
revoke all on function private.require_role(public.user_role[]) from public, anon, authenticated, service_role;
revoke all on function public.create_draft_order(uuid, uuid) from public, anon;
revoke all on function public.create_so_from_quotation(uuid, date, text) from public, anon;
revoke all on function public.confirm_sales_order(uuid, text, text, text) from public, anon;
revoke all on function public.reopen_sales_order(uuid, text) from public, anon;
revoke all on function public.request_production_release(uuid, text, date) from public, anon;
revoke all on function public.decide_production_release(uuid, boolean, text) from public, anon;
revoke all on function public.record_wo_qc(uuid, boolean, boolean, boolean, boolean, text) from public, anon;
revoke all on function public.issue_final_invoice(uuid) from public, anon;
revoke all on function public.verify_partnership(uuid, text, text, text) from public, anon;
revoke all on function public.handover_sales_order(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.confirm_so_receipt(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.create_draft_order(uuid, uuid) to authenticated;
grant execute on function public.create_so_from_quotation(uuid, date, text) to authenticated;
grant execute on function public.confirm_sales_order(uuid, text, text, text) to authenticated;
grant execute on function public.reopen_sales_order(uuid, text) to authenticated;
grant execute on function public.request_production_release(uuid, text, date) to authenticated;
grant execute on function public.decide_production_release(uuid, boolean, text) to authenticated;
grant execute on function public.record_wo_qc(uuid, boolean, boolean, boolean, boolean, text) to authenticated;
grant execute on function public.issue_final_invoice(uuid) to authenticated;
grant execute on function public.verify_partnership(uuid, text, text, text) to authenticated;
grant execute on function public.handover_sales_order(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.confirm_so_receipt(uuid, text, text, timestamptz) to authenticated;
