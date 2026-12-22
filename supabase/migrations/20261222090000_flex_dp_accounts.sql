-- Flexible down payment + accounts per product.
--
-- 1. DP per Quotation / Sales Order: a percentage, a fixed amount, or no DP at all.
--    "Syarat mulai produksi" per SO: DP lunas (default), DP dibayar sebagian, or released by the Owner
--    without waiting for the DP. sales_orders.production_ready holds the result; Work Order, project PO
--    and delivery check that one flag (private.require_dp_paid).
-- 2. Accounts per product: income, HPP (cost of goods), inventory valuation and stock adjustment.
--    Empty on the product = the default for its product type (Pengaturan > Akun Produk).
--    Every stock and sales journal now takes its accounts from the product; journals with several
--    products are split per account.
-- 3. Monitoring: inventory value per product and per account against the ledger, and a stock card.

-- ============================================================================================
-- 1. Flexible DP
-- ============================================================================================

alter table public.quotations
  add column dp_type text not null default 'percent' check (dp_type in ('percent', 'amount', 'none')),
  add column dp_value numeric;
alter table public.sales_orders
  add column dp_type text not null default 'percent' check (dp_type in ('percent', 'amount', 'none')),
  add column dp_value numeric,
  add column start_rule text not null default 'dp_paid' check (start_rule in ('dp_paid', 'dp_partial', 'released')),
  add column production_ready boolean not null default false,
  add column released_by uuid references public.app_users(id),
  add column released_at timestamptz,
  add column release_note text;

comment on column public.sales_orders.dp_type is 'percent: dp_value persen dari total; amount: dp_value rupiah; none: tanpa DP';
comment on column public.sales_orders.start_rule is 'Syarat mulai produksi: dp_paid (DP lunas), dp_partial (DP sudah dibayar sebagian), released (diizinkan Owner tanpa menunggu DP)';
comment on column public.sales_orders.production_ready is 'Boleh dibuat Work Order / PO proyek / dikirim. Diisi otomatis oleh database.';

-- existing documents keep the percentage that applied to them
update public.quotations set dp_value = coalesce((select value from public.app_settings where key = 'dp_percent'), 50);
update public.sales_orders so set dp_value = coalesce(
  (select round(i.amount / nullif(so.total, 0) * 100, 2) from public.invoices i where i.sales_order_id = so.id and i.invoice_type = 'dp'),
  (select value from public.app_settings where key = 'dp_percent'), 50);

create or replace function private.dp_amount(p_type text, p_value numeric, p_total numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'none' then 0::numeric
    when 'amount' then least(greatest(coalesce(p_value, 0), 0), greatest(coalesce(p_total, 0), 0))
    else round(greatest(coalesce(p_total, 0), 0) * least(greatest(coalesce(p_value, 0), 0), 100) / 100, 0)
  end
$$;

-- check DP fields; only the Owner may change the start rule; production_ready is written by the database only
-- security invoker on purpose: current_user tells a user's own edit (authenticated) from the database's own updates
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
    select coalesce(sum(amount_paid), 0) into v_paid from public.invoices
      where sales_order_id = new.id and invoice_type = 'dp';
    if v_paid > 0 then
      raise exception 'DP % sudah dibayar, nominal DP tidak bisa diubah lagi', new.so_number;
    end if;
    if new.delivered_at is not null then
      raise exception 'Sales Order % sudah dikirim, DP tidak bisa diubah', new.so_number;
    end if;
  end if;

  if current_user = 'authenticated' and pg_trigger_depth() = 1 then
    if tg_op = 'INSERT' then
      new.production_ready := false;
    elsif new.production_ready is distinct from old.production_ready then
      raise exception 'Status siap produksi diatur otomatis';
    end if;
    if ((tg_op = 'INSERT' and new.start_rule <> 'dp_paid') or (tg_op = 'UPDATE' and (new.start_rule is distinct from old.start_rule
        or new.released_by is distinct from old.released_by or new.released_at is distinct from old.released_at)))
       and private.app_role() is distinct from 'owner' then
      raise exception 'Hanya Owner yang boleh mengubah syarat mulai produksi';
    end if;
  end if;

  if new.start_rule = 'released' and (tg_op = 'INSERT' or old.start_rule is distinct from 'released') then
    new.released_at := now();
    new.released_by := private.current_app_user();
  elsif new.start_rule <> 'released' then
    new.released_at := null;
    new.released_by := null;
  end if;
  return new;
end $$;
create trigger trg_sales_orders_dp_rules before insert or update on public.sales_orders
  for each row execute function private.so_dp_rules();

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
  v := s.status <> 'cancelled' and (
         s.start_rule = 'released'
      or d.id is null or d.amount <= 0
      or d.status = 'paid'
      or (s.start_rule = 'dp_partial' and d.amount_paid > 0));
  update public.sales_orders set production_ready = v, dp_reconciled = coalesce(d.status = 'paid', false)
    where id = p_so and (production_ready is distinct from v or dp_reconciled is distinct from coalesce(d.status = 'paid', false));
end $$;

-- keep the DP invoice in step with the SO: create, resize or remove it while nothing has been paid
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
  if new.status <> 'cancelled' and new.delivered_at is null then
    select * into d from public.invoices where sales_order_id = new.id and invoice_type = 'dp';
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

create or replace function private.sync_dp_reconciled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.invoice_type = 'dp' then perform private.refresh_production_ready(new.sales_order_id); end if;
  return null;
end $$;
drop trigger if exists trg_invoices_sync_dp on public.invoices;
create trigger trg_invoices_sync_dp after insert or update of status, amount, amount_paid on public.invoices
  for each row execute function private.sync_dp_reconciled();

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
  if s.status = 'cancelled' then raise exception 'Sales Order % dibatalkan', s.so_number; end if;
  if not s.production_ready then
    raise exception 'Sales Order % belum boleh diproduksi: %. Owner bisa mengubah "Syarat mulai produksi" di halaman Sales Order.',
      s.so_number, case s.start_rule when 'dp_partial' then 'DP belum dibayar sama sekali' else 'DP belum lunas' end;
  end if;
end $$;

-- the quotation's DP terms travel to the Sales Order
create or replace function public.create_so_from_quotation(p_quotation_id uuid, p_event_date date default null, p_drive_link text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  q public.quotations%rowtype;
  v_so uuid;
  v_event date;
begin
  select * into q from public.quotations where id = p_quotation_id;
  if not found then
    raise exception 'Quotation tidak ditemukan';
  end if;
  if exists (select 1 from public.sales_orders s where s.quotation_id = q.id and s.status <> 'cancelled') then
    raise exception 'Quotation % sudah punya Sales Order', q.quotation_number;
  end if;
  if not exists (select 1 from public.quotation_items i where i.quotation_id = q.id) then
    raise exception 'Quotation belum punya item';
  end if;

  select coalesce(p_event_date, l.event_date) into v_event from public.leads l where l.id = q.lead_id;

  insert into public.sales_orders (quotation_id, lead_id, contact_id, so_number, status, event_date, drive_link, discount, dp_type, dp_value)
  values (q.id, q.lead_id, q.contact_id, '', 'confirmed', coalesce(v_event, p_event_date), p_drive_link, q.discount, q.dp_type, q.dp_value)
  returning id into v_so;

  insert into public.sales_order_items (sales_order_id, product_id, description, qty, unit_price)
  select v_so, i.product_id, i.description, i.qty, i.unit_price
  from public.quotation_items i where i.quotation_id = q.id;

  update public.quotations set status = 'accepted' where id = q.id;
  update public.quotations set status = 'rejected'
    where lead_id = q.lead_id and id <> q.id and status in ('draft', 'sent');
  if q.lead_id is not null then
    update public.leads set stage = 'won', updated_at = now() where id = q.lead_id;
  end if;
  return v_so;
end $$;

-- a revision keeps the DP terms
create or replace function public.revise_quotation(p_quotation_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare q public.quotations%rowtype; v_new uuid; v_root uuid;
begin
  select * into q from public.quotations where id = p_quotation_id;
  if not found then raise exception 'Quotation tidak ditemukan'; end if;
  if q.status::text in ('accepted', 'rejected', 'revised') then
    raise exception 'Quotation % berstatus %, tidak bisa direvisi', q.quotation_number, q.status;
  end if;
  v_root := coalesce(q.parent_id, q.id);
  insert into public.quotations (lead_id, contact_id, quotation_number, valid_until, discount, notes, status, revision, parent_id, dp_type, dp_value)
  values (q.lead_id, q.contact_id,
          regexp_replace(q.quotation_number, '-R[0-9]+$', '') || '-R' || (q.revision + 1),
          greatest(coalesce(q.valid_until, current_date), current_date + 14), q.discount, q.notes, 'draft', q.revision + 1, v_root,
          q.dp_type, q.dp_value)
  returning id into v_new;
  insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
  select v_new, i.product_id, i.description, i.qty, i.unit_price from public.quotation_items i where i.quotation_id = q.id;
  update public.quotations set status = 'revised' where id = q.id;
  return v_new;
end $$;

create or replace function private.quotation_dp_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.dp_type = 'percent' and new.dp_value is null then
    new.dp_value := coalesce((select value from public.app_settings where key = 'dp_percent'), 50);
  end if;
  if new.dp_type = 'percent' and (new.dp_value < 0 or new.dp_value > 100) then raise exception 'Persentase DP harus 0 sampai 100'; end if;
  if new.dp_type = 'amount' and coalesce(new.dp_value, -1) < 0 then raise exception 'Nominal DP harus diisi (0 atau lebih)'; end if;
  return new;
end $$;
create trigger trg_quotations_dp_rules before insert or update on public.quotations
  for each row execute function private.quotation_dp_rules();

update public.sales_orders so set production_ready = (so.status <> 'cancelled' and (
  not exists (select 1 from public.invoices i where i.sales_order_id = so.id and i.invoice_type = 'dp' and i.amount > 0)
  or exists (select 1 from public.invoices i where i.sales_order_id = so.id and i.invoice_type = 'dp' and i.status = 'paid')));

-- ============================================================================================
-- 2. Accounts per product
-- ============================================================================================

create table public.product_type_accounts (
  product_type public.product_type primary key,
  income_account_id uuid not null references public.chart_of_accounts(id),
  cogs_account_id uuid not null references public.chart_of_accounts(id),
  valuation_account_id uuid not null references public.chart_of_accounts(id),
  adjustment_account_id uuid not null references public.chart_of_accounts(id),
  updated_at timestamptz not null default now()
);
comment on table public.product_type_accounts is 'Akun default per jenis produk. Produk yang kolom akunnya kosong memakai akun di sini.';

insert into public.product_type_accounts (product_type, income_account_id, cogs_account_id, valuation_account_id, adjustment_account_id)
select t, private.coa('4-1000'), private.coa(case when t = 'raw_material' then '5-1000' else '5-2000' end),
       private.coa('1-1400'), private.coa('6-8000')
from unnest(enum_range(null::public.product_type)) t;

alter table public.products
  add column income_account_id uuid references public.chart_of_accounts(id),
  add column cogs_account_id uuid references public.chart_of_accounts(id),
  add column valuation_account_id uuid references public.chart_of_accounts(id),
  add column adjustment_account_id uuid references public.chart_of_accounts(id);
comment on column public.products.income_account_id is 'Akun pendapatan. Kosong = default jenis produk.';
comment on column public.products.cogs_account_id is 'Akun HPP / beban saat barang dipakai atau dijual. Kosong = default jenis produk.';
comment on column public.products.valuation_account_id is 'Akun persediaan (nilai stok). Kosong = default jenis produk.';
comment on column public.products.adjustment_account_id is 'Akun selisih / penyesuaian stok. Kosong = default jenis produk.';

alter table public.product_type_accounts enable row level security;
create policy product_type_accounts_select on public.product_type_accounts for select to authenticated
  using ((select private.app_role()) is not null);
create policy product_type_accounts_owner on public.product_type_accounts for update to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
grant select, update on public.product_type_accounts to authenticated;
grant all on public.product_type_accounts to service_role;
create trigger trg_product_type_accounts_audit after insert or delete or update on public.product_type_accounts
  for each row execute function private.audit_row();

-- the account a product posts to; p_kind: income, cogs, valuation, adjustment
create or replace function private.product_account(p_product uuid, p_kind text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case p_kind when 'income' then coalesce(p.income_account_id, d.income_account_id)
                        when 'cogs' then coalesce(p.cogs_account_id, d.cogs_account_id)
                        when 'valuation' then coalesce(p.valuation_account_id, d.valuation_account_id)
                        else coalesce(p.adjustment_account_id, d.adjustment_account_id) end
       from public.products p left join public.product_type_accounts d on d.product_type = p.product_type
      where p.id = p_product),
    (select case p_kind when 'income' then d.income_account_id when 'cogs' then d.cogs_account_id
                        when 'valuation' then d.valuation_account_id else d.adjustment_account_id end
       from public.product_type_accounts d where d.product_type = 'manufactured'),
    private.coa(case p_kind when 'income' then '4-1000' when 'cogs' then '5-2000' when 'valuation' then '1-1400' else '6-8000' end))
$$;

-- an account must be active and of the right kind
create or replace function private.check_product_account(p_account uuid, p_kind text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare a public.chart_of_accounts;
begin
  if p_account is null then return; end if;
  select * into a from public.chart_of_accounts where id = p_account;
  if not found or not a.is_active then raise exception 'Akun tidak ditemukan atau tidak aktif'; end if;
  if p_kind = 'income' and a.type <> 'revenue' then raise exception 'Akun pendapatan harus akun tipe Pendapatan (4-xxxx), bukan %', a.code; end if;
  if p_kind = 'cogs' and a.type <> 'expense' then raise exception 'Akun HPP harus akun tipe Beban (5-xxxx / 6-xxxx), bukan %', a.code; end if;
  if p_kind = 'valuation' and a.type <> 'asset' then raise exception 'Akun persediaan harus akun tipe Aset (1-xxxx), bukan %', a.code; end if;
  if p_kind = 'valuation' and (a.code in ('1-1100', '1-1200', '1-1300', '1-1500', '1-1900')
     or exists (select 1 from public.bank_accounts b where b.coa_id = a.id)) then
    raise exception 'Akun % tidak bisa dipakai sebagai akun persediaan', a.code;
  end if;
  if p_kind = 'adjustment' and a.type not in ('expense', 'revenue') then raise exception 'Akun selisih stok harus akun Beban atau Pendapatan, bukan %', a.code; end if;
end $$;

-- several journal lines at once; p_lines: [{"account": uuid, "debit": n, "credit": n, "memo": text}]
create or replace function private.post_journal_lines(p_source_type text, p_source_id uuid, p_date date, p_description text, p_lines jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entry uuid; v_d numeric; v_c numeric;
begin
  delete from public.journal_entries where source_type = p_source_type and source_id = p_source_id;
  select coalesce(sum((l->>'debit')::numeric), 0), coalesce(sum((l->>'credit')::numeric), 0) into v_d, v_c
    from jsonb_array_elements(coalesce(p_lines, '[]')) l;
  if v_d = 0 and v_c = 0 then return; end if;
  if v_d <> v_c then raise exception 'Jurnal % tidak seimbang (debit %, kredit %)', p_description, v_d, v_c; end if;
  insert into public.journal_entries (entry_date, description, source_type, source_id)
  values (p_date, p_description, p_source_type, p_source_id) returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit, memo)
  select v_entry, (l->>'account')::uuid, sum(coalesce((l->>'debit')::numeric, 0)), sum(coalesce((l->>'credit')::numeric, 0)), max(l->>'memo')
    from jsonb_array_elements(p_lines) l
   where coalesce((l->>'debit')::numeric, 0) <> 0 or coalesce((l->>'credit')::numeric, 0) <> 0
   group by (l->>'account')::uuid, (l->>'debit')::numeric > 0;
end $$;

-- split p_amount over accounts by weight; the rounding rest goes to the largest part
create or replace function private.split_lines(p_parts jsonb, p_amount numeric, p_side text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare v_total numeric; v_out jsonb := '[]'; v_done numeric := 0; v_n int; r record; v_amt numeric; i int := 0;
begin
  select coalesce(sum((x->>'weight')::numeric), 0), count(*) into v_total, v_n from jsonb_array_elements(p_parts) x;
  if v_n = 0 or coalesce(p_amount, 0) = 0 then return '[]'; end if;
  for r in select x->>'account' account, (x->>'weight')::numeric weight, x->>'memo' memo
             from jsonb_array_elements(p_parts) x order by (x->>'weight')::numeric, x->>'account' loop
    i := i + 1;
    if i = v_n then v_amt := p_amount - v_done;
    elsif v_total = 0 then v_amt := round(p_amount / v_n, 2);
    else v_amt := round(p_amount * r.weight / v_total, 2); end if;
    v_done := v_done + v_amt;
    v_out := v_out || jsonb_build_array(jsonb_build_object('account', r.account,
      'debit', case when p_side = 'debit' then v_amt else 0 end, 'credit', case when p_side = 'credit' then v_amt else 0 end, 'memo', r.memo));
  end loop;
  return v_out;
end $$;

-- revenue accounts of a Sales Order, weighted by line totals
create or replace function private.so_income_parts(p_so uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('account', acc, 'weight', wt)), '[]')
  from (select private.product_account(i.product_id, 'income') acc, sum(i.line_total) wt
          from public.sales_order_items i where i.sales_order_id = p_so group by 1) x
$$;

create or replace function private.post_invoice_gl(p_inv uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare i public.invoices; s public.sales_orders; v_cust text; v_desc text; v_parts jsonb;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then perform private.unpost_journal('invoice', p_inv); return; end if;
  select * into s from public.sales_orders where id = i.sales_order_id;
  if s.status = 'cancelled' and coalesce(i.amount_paid, 0) = 0 then perform private.unpost_journal('invoice', p_inv); return; end if;
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  v_desc := case when i.invoice_type = 'dp' then 'Invoice DP ' else 'Invoice pelunasan ' end || i.invoice_number || ' · ' || coalesce(v_cust, '');
  if i.invoice_type = 'dp' then
    perform private.post_journal('invoice', i.id, (i.created_at at time zone 'Asia/Jakarta')::date, v_desc,
      private.coa('1-1300'), private.coa('2-1400'), i.amount);
  else
    v_parts := private.so_income_parts(s.id);
    if v_parts = '[]' then v_parts := jsonb_build_array(jsonb_build_object('account', private.product_account(null, 'income'), 'weight', 1)); end if;
    perform private.post_journal_lines('invoice', i.id, (i.created_at at time zone 'Asia/Jakarta')::date, v_desc,
      jsonb_build_array(jsonb_build_object('account', private.coa('1-1300'), 'debit', i.amount, 'credit', 0))
      || private.split_lines(v_parts, i.amount, 'credit'));
  end if;
end $$;

create or replace function private.post_so_revenue(p_so uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders; v_dp numeric; v_cust text; v_parts jsonb;
begin
  select * into s from public.sales_orders where id = p_so;
  if not found or s.delivered_at is null or s.status = 'cancelled' then perform private.unpost_journal('so_revenue', p_so); return; end if;
  select coalesce(sum(amount), 0) into v_dp from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  v_parts := private.so_income_parts(p_so);
  if v_parts = '[]' then v_parts := jsonb_build_array(jsonb_build_object('account', private.product_account(null, 'income'), 'weight', 1)); end if;
  perform private.post_journal_lines('so_revenue', p_so, (s.delivered_at at time zone 'Asia/Jakarta')::date,
    'Pengakuan pendapatan DP ' || s.so_number || ' (barang dikirim) · ' || coalesce(v_cust, ''),
    jsonb_build_array(jsonb_build_object('account', private.coa('2-1400'), 'debit', v_dp, 'credit', 0))
    || private.split_lines(v_parts, v_dp, 'credit'));
end $$;

create or replace function private.gl_material_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_wo text; v_item text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('wo_material', old.id); return null; end if;
  select wo_number into v_wo from public.work_orders where id = new.work_order_id;
  select name into v_item from public.products where id = new.product_id;
  perform private.post_journal('wo_material', new.id, (new.recorded_at at time zone 'Asia/Jakarta')::date,
    'Pemakaian ' || coalesce(v_item, '') || ' · ' || coalesce(v_wo, ''),
    private.product_account(new.product_id, 'cogs'), private.product_account(new.product_id, 'valuation'), new.line_cost);
  return null;
end $$;

-- Positive adjustments named "Stok awal..." are opening stock (credit Modal Pemilik, as before);
-- any other difference goes to the product's adjustment account.
create or replace function private.gl_stock_adjustment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_cost numeric; v_item text; v_value numeric; v_desc text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('stock_adjustment', old.id); return null; end if;
  select unit_cost, name into v_cost, v_item from public.products where id = new.product_id;
  v_value := round(new.qty_change * coalesce(v_cost, 0), 2);
  v_desc := 'Stok ' || coalesce(v_item, '') || ' · ' || new.reason;
  if v_value >= 0 then
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date, v_desc,
      private.product_account(new.product_id, 'valuation'),
      case when new.reason ilike 'stok awal%' then private.coa('3-1000') else private.product_account(new.product_id, 'adjustment') end,
      v_value);
  else
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date, v_desc,
      private.product_account(new.product_id, 'adjustment'), private.product_account(new.product_id, 'valuation'), -v_value);
  end if;
  return null;
end $$;

create or replace function private.post_po_receipt(p_po uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare po public.purchase_orders; v_sup text; v_parts jsonb;
begin
  select * into po from public.purchase_orders where id = p_po;
  select coalesce(c.organization_name, c.name) into v_sup from public.contacts c where c.id = po.supplier_id;
  select coalesce(jsonb_agg(jsonb_build_object('account', acc, 'weight', wt)), '[]') into v_parts
    from (select private.product_account(i.product_id, case when po.kind = 'project' then 'cogs' else 'valuation' end) acc, sum(i.line_total) wt
            from public.purchase_order_items i where i.purchase_order_id = p_po group by 1) x;
  if v_parts = '[]' then
    v_parts := jsonb_build_array(jsonb_build_object('account', private.coa(case when po.kind = 'project' then '5-2000' else '1-1400' end), 'weight', 1));
  end if;
  perform private.post_journal_lines('po_receipt', po.id, (po.received_at at time zone 'Asia/Jakarta')::date,
    case when po.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || po.po_number || ' · ' || coalesce(v_sup, ''),
    private.split_lines(v_parts, po.total, 'debit')
    || jsonb_build_array(jsonb_build_object('account', private.coa('2-1100'), 'debit', 0, 'credit', po.total)));
end $$;

create or replace function private.po_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare r record; v_stock numeric; v_cost numeric;
begin
  if new.status = 'received' and (tg_op = 'INSERT' or old.status is distinct from 'received') then
    for r in select i.* from public.purchase_order_items i where i.purchase_order_id = new.id loop
      if new.kind = 'stock' then
        select current_stock, unit_cost into v_stock, v_cost from public.products where id = r.product_id for update;
        if coalesce(v_stock, 0) + r.qty > 0 then
          update public.products
            set unit_cost = round((greatest(v_stock, 0) * v_cost + r.qty * r.unit_cost) / (greatest(v_stock, 0) + r.qty), 2)
            where id = r.product_id;
        end if;
        perform private.move_stock(r.product_id, r.qty);
      end if;
      update public.purchase_order_items set received = true where id = r.id;
    end loop;
    perform private.post_po_receipt(new.id);
  elsif tg_op = 'UPDATE' and new.status = 'received' and (new.received_at is distinct from old.received_at or new.po_number is distinct from old.po_number) then
    perform private.post_po_receipt(new.id);
  end if;
  return null;
end $$;

create or replace function private.deliver_sales_order(p_so uuid, p_at timestamptz, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare s public.sales_orders%rowtype; r record; v_issue uuid; v_inv uuid; v_dp numeric; v_open text;
  v_days integer := coalesce((select value from public.app_settings where key = 'pelunasan_due_days'), 7)::integer;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if not found then raise exception 'Sales Order tidak ditemukan'; end if;
  if s.status = 'cancelled' then raise exception 'Sales Order dibatalkan'; end if;
  if s.delivered_at is not null then raise exception 'Sales Order % sudah dikirim', s.so_number; end if;
  perform private.require_dp_paid(p_so);
  if exists (select 1 from public.sales_order_items i join public.products p on p.id = i.product_id
             where i.sales_order_id = p_so and p.product_type = 'manufactured')
     and not exists (select 1 from public.work_orders w where w.sales_order_id = p_so and w.stage = 'selesai') then
    raise exception 'Work Order untuk % belum selesai', s.so_number;
  end if;
  select string_agg(po_number, ', ') into v_open from public.purchase_orders
    where sales_order_id = p_so and kind = 'project' and status in ('draft', 'ordered');
  if v_open is not null then
    raise exception 'PO proyek % belum diterima. Barang maklun harus datang dulu sebelum dikirim.', v_open;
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

  select id into v_inv from public.invoices where sales_order_id = p_so and invoice_type = 'pelunasan';
  if v_inv is null then
    select coalesce(sum(amount), 0) into v_dp from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
    if s.total - v_dp > 0 then
      insert into public.invoices (sales_order_id, invoice_number, invoice_type, amount, due_date, created_at)
      values (p_so, '', 'pelunasan', s.total - v_dp, (p_at at time zone 'Asia/Jakarta')::date + v_days, p_at)
      returning id into v_inv;
    end if;
  end if;
  return v_inv;
end $$;

-- Changing where a product's stock is valued moves its current value to the new account,
-- so the ledger keeps matching the stock.
create or replace function private.move_valuation(p_product uuid, p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare p public.products; v numeric;
begin
  if p_from is not distinct from p_to then return; end if;
  select * into p from public.products where id = p_product;
  if p.product_type = 'manufactured' then return; end if;
  v := round(greatest(p.current_stock, 0) * p.unit_cost, 2);
  if v = 0 then return; end if;
  perform private.post_journal('valuation_move', gen_random_uuid(), (now() at time zone 'Asia/Jakarta')::date,
    'Pindah akun persediaan ' || p.sku || ' · ' || p.name, p_to, p_from, v);
end $$;

-- security invoker on purpose: current_user tells a user's own edit (authenticated) from the database's own updates
create or replace function private.products_accounts_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and current_user = 'authenticated'
     and (new.income_account_id is distinct from old.income_account_id or new.cogs_account_id is distinct from old.cogs_account_id
       or new.valuation_account_id is distinct from old.valuation_account_id or new.adjustment_account_id is distinct from old.adjustment_account_id)
     and private.app_role() is distinct from 'owner' then
    raise exception 'Hanya Owner yang boleh mengubah akun produk';
  end if;
  if tg_op = 'INSERT' and current_user = 'authenticated' and private.app_role() is distinct from 'owner'
     and coalesce(new.income_account_id, new.cogs_account_id, new.valuation_account_id, new.adjustment_account_id) is not null then
    raise exception 'Hanya Owner yang boleh mengisi akun produk';
  end if;
  perform private.check_product_account(new.income_account_id, 'income');
  perform private.check_product_account(new.cogs_account_id, 'cogs');
  perform private.check_product_account(new.valuation_account_id, 'valuation');
  perform private.check_product_account(new.adjustment_account_id, 'adjustment');
  return new;
end $$;
create trigger trg_products_accounts_rules before insert or update on public.products
  for each row execute function private.products_accounts_rules();

create or replace function private.products_valuation_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_old uuid; v_new uuid;
begin
  if new.valuation_account_id is not distinct from old.valuation_account_id and new.product_type = old.product_type then return null; end if;
  v_old := coalesce(old.valuation_account_id, (select valuation_account_id from public.product_type_accounts where product_type = old.product_type));
  v_new := coalesce(new.valuation_account_id, (select valuation_account_id from public.product_type_accounts where product_type = new.product_type));
  perform private.move_valuation(new.id, v_old, v_new);
  return null;
end $$;
create trigger trg_products_valuation_moved after update of valuation_account_id, product_type on public.products
  for each row execute function private.products_valuation_moved();

create or replace function private.type_accounts_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare r record;
begin
  perform private.check_product_account(new.income_account_id, 'income');
  perform private.check_product_account(new.cogs_account_id, 'cogs');
  perform private.check_product_account(new.valuation_account_id, 'valuation');
  perform private.check_product_account(new.adjustment_account_id, 'adjustment');
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.valuation_account_id is distinct from old.valuation_account_id then
    for r in select id from public.products where product_type = new.product_type and valuation_account_id is null loop
      perform private.move_valuation(r.id, old.valuation_account_id, new.valuation_account_id);
    end loop;
  end if;
  return new;
end $$;
create trigger trg_product_type_accounts_rules before insert or update on public.product_type_accounts
  for each row execute function private.type_accounts_rules();

-- ============================================================================================
-- 3. Checks and monitoring
-- ============================================================================================

-- account ids in use for one kind, defaults included
create or replace function private.accounts_in_use(p_kind text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct a), '{}') from (
    select case p_kind when 'income' then income_account_id when 'cogs' then cogs_account_id
                       when 'valuation' then valuation_account_id else adjustment_account_id end a from public.product_type_accounts
    union all
    select case p_kind when 'income' then income_account_id when 'cogs' then cogs_account_id
                       when 'valuation' then valuation_account_id else adjustment_account_id end from public.products
    union all
    select private.coa(case p_kind when 'income' then '4-1000' when 'cogs' then '5-1000' when 'valuation' then '1-1400' else '6-8000' end)
    union all
    select private.coa('5-2000') where p_kind = 'cogs'
  ) x where a is not null
$$;

create or replace function private.codes(p_ids uuid[])
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(string_agg(code, ', ' order by code), '') from public.chart_of_accounts where id = any(p_ids)
$$;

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
    union all select 20, '2-1400', 'Uang Muka Pelanggan', 'Invoice DP dari pesanan yang belum dikirim',
      (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where i.invoice_type = 'dp' and so.delivered_at is null and not (so.status = 'cancelled' and i.amount_paid = 0)), '/sales-order'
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
  select 10, private.codes(acc.inc), 'Pendapatan Penjualan', (select coalesce(sum(v), 0) from mv where mv.id = any(acc.inc)), 'Nilai pesanan yang dikirim di periode ini + mutasi bank ke akun pendapatan',
    x.v, (select coalesce(sum(v), 0) from mv where mv.id = any(acc.inc)) - x.v, '/sales-order'
  from acc cross join lateral (select (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where so.status <> 'cancelled' and so.delivered_at is not null
          and (so.delivered_at at time zone 'Asia/Jakarta')::date between p_from and p_to
          and (i.invoice_type = 'dp' or (i.created_at at time zone 'Asia/Jakarta')::date between p_from and p_to))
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

-- inventory value per product with its accounts
create or replace function public.inventory_valuation()
returns table(product_id uuid, sku text, name text, product_type public.product_type, uom public.uom_type, qty numeric, unit_cost numeric,
              value numeric, reorder_point numeric, low_stock boolean,
              valuation_code text, valuation_name text, income_code text, cogs_code text, adjustment_code text, custom_accounts boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.sku, p.name, p.product_type, p.uom, p.current_stock, p.unit_cost,
         case when p.product_type = 'manufactured' then 0 else round(greatest(p.current_stock, 0) * p.unit_cost, 2) end,
         p.reorder_point, p.product_type not in ('manufactured', 'service') and p.reorder_point > 0 and p.current_stock <= p.reorder_point,
         va.code, va.name, ia.code, ca.code, aa.code,
         coalesce(p.income_account_id, p.cogs_account_id, p.valuation_account_id, p.adjustment_account_id) is not null
  from public.products p
  left join public.chart_of_accounts va on va.id = private.product_account(p.id, 'valuation')
  left join public.chart_of_accounts ia on ia.id = private.product_account(p.id, 'income')
  left join public.chart_of_accounts ca on ca.id = private.product_account(p.id, 'cogs')
  left join public.chart_of_accounts aa on aa.id = private.product_account(p.id, 'adjustment')
  where private.app_role() is not null
  order by p.sku
$$;

-- inventory value per account against the ledger
create or replace function public.inventory_by_account()
returns table(account_id uuid, code text, name text, products integer, stock_value numeric, book numeric, diff numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with st as (
    select private.product_account(p.id, 'valuation') acc, count(*) n,
           coalesce(round(sum(case when p.product_type = 'manufactured' then 0 else greatest(p.current_stock, 0) * p.unit_cost end), 2), 0) v
    from public.products p group by 1
  ), ids as (select unnest(private.accounts_in_use('valuation')) acc)
  select a.id, a.code, a.name, coalesce(st.n, 0)::int, coalesce(st.v, 0), bk.v, bk.v - coalesce(st.v, 0)
  from ids join public.chart_of_accounts a on a.id = ids.acc
  left join st on st.acc = ids.acc
  cross join lateral (select coalesce(sum(l.debit - l.credit), 0) v from public.journal_lines l where l.account_id = a.id) bk
  where private.app_role() is not null
  order by a.code
$$;

-- stock card: every movement of one product with the running quantity
create or replace function public.stock_card(p_product uuid)
returns table(moved_at timestamptz, kind text, ref text, link text, qty_in numeric, qty_out numeric, unit_cost numeric, balance numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with m as (
    select po.received_at t, 'Penerimaan PO' k, po.po_number r, '/purchase-order/' || po.id l, i.qty q, i.unit_cost c, 1 o
      from public.purchase_order_items i join public.purchase_orders po on po.id = i.purchase_order_id
     where i.product_id = p_product and po.kind = 'stock' and po.status = 'received'
    union all
    select u.recorded_at, 'Pemakaian WO', w.wo_number, '/work-order/' || w.id, -u.qty_used, u.unit_cost, 2
      from public.wo_material_usage u join public.work_orders w on w.id = u.work_order_id where u.product_id = p_product
    union all
    select x.issued_at, 'Pengiriman SO', s.so_number, '/sales-order/' || s.id, -x.qty, x.unit_cost, 3
      from public.so_stock_issues x join public.sales_orders s on s.id = x.sales_order_id where x.product_id = p_product
    union all
    select a.created_at, 'Penyesuaian', a.reason, null, a.qty_change, null, 4
      from public.stock_adjustments a where a.product_id = p_product
  )
  select t, k, r, l, greatest(q, 0), greatest(-q, 0), c, sum(q) over (order by t, o, r rows unbounded preceding)
  from m where private.app_role() is not null
  order by t, o, r
$$;

-- ============================================================================================
-- grants
-- ============================================================================================
revoke all on function private.dp_amount(text, numeric, numeric) from public, anon;
revoke all on function private.so_dp_rules() from public, anon;
revoke all on function private.refresh_production_ready(uuid) from public, anon, authenticated, service_role;
revoke all on function private.quotation_dp_rules() from public, anon, authenticated, service_role;
revoke all on function private.product_account(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.check_product_account(uuid, text) from public, anon;
grant execute on function private.check_product_account(uuid, text) to authenticated;
revoke all on function private.post_journal_lines(text, uuid, date, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.split_lines(jsonb, numeric, text) from public, anon, authenticated, service_role;
revoke all on function private.so_income_parts(uuid) from public, anon, authenticated, service_role;
revoke all on function private.post_po_receipt(uuid) from public, anon, authenticated, service_role;
revoke all on function private.move_valuation(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.products_accounts_rules() from public, anon;
revoke all on function private.products_valuation_moved() from public, anon, authenticated, service_role;
revoke all on function private.type_accounts_rules() from public, anon, authenticated, service_role;
revoke all on function private.accounts_in_use(text) from public, anon;
revoke all on function private.codes(uuid[]) from public, anon;
grant execute on function private.accounts_in_use(text) to authenticated;
grant execute on function private.codes(uuid[]) to authenticated;
grant execute on function private.dp_amount(text, numeric, numeric) to authenticated;
revoke all on function public.inventory_valuation() from public, anon;
revoke all on function public.inventory_by_account() from public, anon;
revoke all on function public.stock_card(uuid) from public, anon;
grant execute on function public.inventory_valuation() to authenticated, service_role;
grant execute on function public.inventory_by_account() to authenticated, service_role;
grant execute on function public.stock_card(uuid) to authenticated, service_role;

-- read-only AI access (if installed) may read the new table too
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'erp_mcp_reader') then
    grant select on public.product_type_accounts to erp_mcp_reader;
    create policy mcp_reader_select on public.product_type_accounts for select to erp_mcp_reader using (true);
  end if;
end $$;

-- so_dp_rules runs as the signed-in user and stamps released_by (already granted on the live project)
grant execute on function private.current_app_user() to authenticated;
