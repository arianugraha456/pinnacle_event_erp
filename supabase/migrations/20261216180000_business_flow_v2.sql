-- Business flow v2 (aria's "ALUR BISNIS DETAIL", 2026-12-16)
-- 1. Lead customer category
-- 2. Quotation revisions as new versions (history kept)
-- 3. Reorder point; stock tracked for every non-manufactured product
-- 4. Purchase Orders: stock / project, draft -> ordered -> received | cancelled,
--    receipt adds stock with moving average cost and posts Dr Persediaan / Cr Utang Usaha,
--    supplier payment (owner only) posts Dr Utang Usaha / Cr Kas-Bank. Project PO owner only.
-- 5. Delivery of a sales order: issues non-manufactured goods from stock (HPP), creates the Pelunasan invoice
-- 6. Revenue recognised when an invoice is paid (payment posts Dr Kas-Bank / Cr Pendapatan)
-- 7. HPP view includes goods issued on delivery

-- 1 ---------------------------------------------------------------------------------
alter table public.leads add column if not exists customer_category text;

-- 2 ---------------------------------------------------------------------------------
alter type public.quotation_status add value if not exists 'revised';
alter table public.quotations add column if not exists parent_id uuid references public.quotations(id) on delete set null;
create index if not exists quotations_parent_id_idx on public.quotations(parent_id);

create or replace function public.revise_quotation(p_quotation_id uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare q public.quotations%rowtype; v_new uuid; v_root uuid;
begin
  select * into q from public.quotations where id = p_quotation_id;
  if not found then raise exception 'Quotation tidak ditemukan'; end if;
  if q.status::text in ('accepted', 'rejected', 'revised') then
    raise exception 'Quotation % berstatus %, tidak bisa direvisi', q.quotation_number, q.status;
  end if;
  v_root := coalesce(q.parent_id, q.id);
  insert into public.quotations (lead_id, contact_id, quotation_number, valid_until, discount, notes, status, revision, parent_id)
  values (q.lead_id, q.contact_id,
          regexp_replace(q.quotation_number, '-R[0-9]+$', '') || '-R' || (q.revision + 1),
          greatest(coalesce(q.valid_until, current_date), current_date + 14), q.discount, q.notes, 'draft', q.revision + 1, v_root)
  returning id into v_new;
  insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
  select v_new, i.product_id, i.description, i.qty, i.unit_price from public.quotation_items i where i.quotation_id = q.id;
  update public.quotations set status = 'revised' where id = q.id;
  return v_new;
end $$;
revoke execute on function public.revise_quotation(uuid) from public, anon;
grant execute on function public.revise_quotation(uuid) to authenticated;

-- 3 ---------------------------------------------------------------------------------
alter table public.products add column if not exists reorder_point numeric not null default 0;

-- Lanyard (manufactured) is made to order and never held as finished stock.
-- Every other product (raw material, maklun) is tracked and cannot go below zero.
create or replace function private.move_stock(p_product uuid, p_delta numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_stock numeric; v_type public.product_type; v_name text;
begin
  select current_stock, product_type, name into v_stock, v_type, v_name
    from public.products where id = p_product for update;
  if v_type is null or v_type = 'manufactured' then return; end if;
  if v_stock + p_delta < 0 then
    raise exception 'Stok % tidak cukup (tersedia %, butuh %)', v_name, v_stock, -p_delta;
  end if;
  update public.products set current_stock = v_stock + p_delta, updated_at = now() where id = p_product;
end $$;

-- 4 ---------------------------------------------------------------------------------
alter table public.purchase_orders
  add column if not exists notes text,
  add column if not exists expected_date date,
  add column if not exists ordered_at timestamptz,
  add column if not exists received_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_bank_account_id uuid references public.bank_accounts(id),
  add column if not exists created_by uuid references public.app_users(id);
create index if not exists purchase_orders_sales_order_id_idx on public.purchase_orders(sales_order_id);
create index if not exists purchase_orders_supplier_id_idx on public.purchase_orders(supplier_id);
create index if not exists purchase_order_items_po_idx on public.purchase_order_items(purchase_order_id);
create index if not exists purchase_order_items_product_idx on public.purchase_order_items(product_id);

-- item line total + header total
create or replace function private.po_item_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status public.po_status;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    select status into v_status from public.purchase_orders where id = new.purchase_order_id;
  else
    select status into v_status from public.purchase_orders where id = old.purchase_order_id;
  end if;
  if pg_trigger_depth() = 1 and v_status in ('received', 'cancelled') then
    raise exception 'Item PO yang sudah % tidak bisa diubah', v_status;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.line_total := round(coalesce(new.qty, 0) * coalesce(new.unit_cost, 0), 2);
  return new;
end $$;
drop trigger if exists trg_po_items_total on public.purchase_order_items;
create trigger trg_po_items_total before insert or update or delete on public.purchase_order_items
  for each row execute function private.po_item_total();

create or replace function private.po_header_total()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.purchase_orders p
    set total = coalesce((select sum(i.line_total) from public.purchase_order_items i where i.purchase_order_id = p.id), 0),
        updated_at = now()
    where p.id in (new.purchase_order_id, old.purchase_order_id);
  return null;
end $$;
drop trigger if exists trg_po_items_header on public.purchase_order_items;
create trigger trg_po_items_header after insert or update or delete on public.purchase_order_items
  for each row execute function private.po_header_total();

-- status rules, timestamps, owner-only payment columns, project PO owner-only
create or replace function private.po_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_api boolean := current_user = 'authenticated' and pg_trigger_depth() = 1;
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, (select u.id from public.app_users u where u.auth_user_id = auth.uid()));
    if new.kind = 'project' and new.sales_order_id is null then
      raise exception 'PO proyek wajib terhubung ke Sales Order';
    end if;
    if new.kind = 'stock' then new.sales_order_id := null; end if;
    if v_api and new.kind = 'project' and private.app_role() is distinct from 'owner' then
      raise exception 'PO proyek hanya bisa dibuat oleh Owner';
    end if;
    if new.status <> 'draft' and new.status <> 'ordered' then
      raise exception 'PO baru harus berstatus draft atau ordered';
    end if;
    if new.status = 'ordered' then new.ordered_at := coalesce(new.ordered_at, now()); end if;
    if v_api and (new.paid_at is not null or new.paid_bank_account_id is not null) then
      raise exception 'Hanya owner yang boleh mencatat pembayaran PO';
    end if;
    return new;
  end if;

  if v_api and (new.kind is distinct from old.kind or new.sales_order_id is distinct from old.sales_order_id)
     and (new.kind = 'project' or old.kind = 'project') and private.app_role() is distinct from 'owner' then
    raise exception 'PO proyek hanya bisa diubah oleh Owner';
  end if;
  if new.kind = 'project' and new.sales_order_id is null then
    raise exception 'PO proyek wajib terhubung ke Sales Order';
  end if;
  if v_api and (new.paid_at is distinct from old.paid_at or new.paid_bank_account_id is distinct from old.paid_bank_account_id)
     and private.app_role() is distinct from 'owner' then
    raise exception 'Hanya owner yang boleh mencatat pembayaran PO';
  end if;
  if new.status is distinct from old.status then
    if old.status in ('received', 'cancelled') then
      raise exception 'PO yang sudah % tidak bisa diubah statusnya', old.status;
    end if;
    if new.status = 'draft' then raise exception 'PO tidak bisa dikembalikan ke draft'; end if;
    if new.status = 'ordered' then new.ordered_at := coalesce(new.ordered_at, now()); end if;
    if new.status = 'received' then
      if not exists (select 1 from public.purchase_order_items i where i.purchase_order_id = new.id) then
        raise exception 'PO belum punya item';
      end if;
      new.ordered_at := coalesce(new.ordered_at, now());
      new.received_at := coalesce(new.received_at, now());
    end if;
    if new.status = 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now()); end if;
  elsif old.status in ('received', 'cancelled') and (new.kind is distinct from old.kind
        or new.sales_order_id is distinct from old.sales_order_id or new.supplier_id is distinct from old.supplier_id) then
    raise exception 'PO yang sudah % tidak bisa diubah', old.status;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_purchase_orders_before on public.purchase_orders;
create trigger trg_purchase_orders_before before insert or update on public.purchase_orders
  for each row execute function private.po_before();

-- receipt: stock in at moving average cost + journal; payment: journal
create or replace function private.po_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; v_stock numeric; v_cost numeric; v_sup text;
begin
  select coalesce(c.organization_name, c.name) into v_sup from public.contacts c where c.id = new.supplier_id;
  if new.status = 'received' and (tg_op = 'INSERT' or old.status is distinct from 'received') then
    for r in select i.* from public.purchase_order_items i where i.purchase_order_id = new.id loop
      select current_stock, unit_cost into v_stock, v_cost from public.products where id = r.product_id for update;
      if coalesce(v_stock, 0) + r.qty > 0 then
        update public.products
          set unit_cost = round((greatest(v_stock, 0) * v_cost + r.qty * r.unit_cost) / (greatest(v_stock, 0) + r.qty), 2)
          where id = r.product_id;
      end if;
      perform private.move_stock(r.product_id, r.qty);
      update public.purchase_order_items set received = true where id = r.id;
    end loop;
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      'Penerimaan ' || new.po_number || ' · ' || coalesce(v_sup, ''), private.coa('1-1400'), private.coa('2-1100'), new.total);
  elsif tg_op = 'UPDATE' and new.status = 'received' and new.received_at is distinct from old.received_at then
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      'Penerimaan ' || new.po_number || ' · ' || coalesce(v_sup, ''), private.coa('1-1400'), private.coa('2-1100'), new.total);
  end if;

  if new.paid_at is not null and (tg_op = 'INSERT' or old.paid_at is distinct from new.paid_at
       or old.paid_bank_account_id is distinct from new.paid_bank_account_id or old.total is distinct from new.total) then
    perform private.post_journal('po_payment', new.id, (new.paid_at at time zone 'Asia/Jakarta')::date,
      'Bayar ' || new.po_number || ' · ' || coalesce(v_sup, ''), private.coa('2-1100'), private.cash_coa(new.paid_bank_account_id), new.total);
  elsif tg_op = 'UPDATE' and new.paid_at is null and old.paid_at is not null then
    perform private.unpost_journal('po_payment', new.id);
  end if;
  return null;
end $$;
drop trigger if exists trg_purchase_orders_after on public.purchase_orders;
create trigger trg_purchase_orders_after after insert or update on public.purchase_orders
  for each row execute function private.po_after();

create or replace function public.pay_purchase_order(p_po uuid, p_bank_account uuid, p_paid_at timestamptz default now())
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if private.app_role() is distinct from 'owner' then raise exception 'Hanya owner yang boleh membayar PO'; end if;
  if not exists (select 1 from public.purchase_orders where id = p_po and status = 'received') then
    raise exception 'PO harus berstatus diterima sebelum dibayar';
  end if;
  update public.purchase_orders set paid_at = p_paid_at, paid_bank_account_id = p_bank_account where id = p_po;
end $$;
revoke execute on function public.pay_purchase_order(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.pay_purchase_order(uuid, uuid, timestamptz) to authenticated;

-- production may remove items from a draft/ordered PO
drop policy if exists purchase_order_items_production_delete on public.purchase_order_items;
create policy purchase_order_items_production_delete on public.purchase_order_items
  for delete to authenticated using ((select private.has_role(array['production'::public.user_role])));

-- 5 ---------------------------------------------------------------------------------
alter table public.sales_orders
  add column if not exists delivered_at timestamptz,
  add column if not exists delivered_by uuid references public.app_users(id);

create table if not exists public.so_stock_issues (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete cascade,
  product_id uuid not null references public.products(id),
  qty numeric not null,
  unit_cost numeric not null default 0,
  line_cost numeric not null default 0,
  issued_at timestamptz not null default now()
);
create index if not exists so_stock_issues_so_idx on public.so_stock_issues(sales_order_id);
create index if not exists so_stock_issues_product_idx on public.so_stock_issues(product_id);
alter table public.so_stock_issues enable row level security;
drop policy if exists so_stock_issues_select on public.so_stock_issues;
create policy so_stock_issues_select on public.so_stock_issues
  for select to authenticated using ((select private.app_role()) is not null);
-- rows are only written by deliver_sales_order (security definer)

create or replace function private.deliver_sales_order(p_so uuid, p_at timestamptz, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.sales_orders%rowtype; r record; v_issue uuid; v_inv uuid; v_dp numeric;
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

  for r in select i.product_id, sum(i.qty) qty, p.unit_cost, p.name
           from public.sales_order_items i join public.products p on p.id = i.product_id
           where i.sales_order_id = p_so and p.product_type <> 'manufactured'
           group by i.product_id, p.unit_cost, p.name loop
    perform private.move_stock(r.product_id, -r.qty);
    insert into public.so_stock_issues (sales_order_id, product_id, qty, unit_cost, line_cost, issued_at)
    values (p_so, r.product_id, r.qty, r.unit_cost, round(r.qty * r.unit_cost, 2), p_at) returning id into v_issue;
    perform private.post_journal('so_issue', v_issue, (p_at at time zone 'Asia/Jakarta')::date,
      'Pengiriman ' || r.name || ' · ' || s.so_number, private.coa('5-2000'), private.coa('1-1400'), round(r.qty * r.unit_cost, 2));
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
revoke execute on function private.deliver_sales_order(uuid, timestamptz, uuid) from public, anon;
grant execute on function private.deliver_sales_order(uuid, timestamptz, uuid) to authenticated;

create or replace function public.deliver_sales_order(p_so uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  if private.app_role() is null then raise exception 'Tidak punya akses'; end if;
  return private.deliver_sales_order(p_so, now(), (select u.id from public.app_users u where u.auth_user_id = auth.uid()));
end $$;
revoke execute on function public.deliver_sales_order(uuid) from public, anon;
grant execute on function public.deliver_sales_order(uuid) to authenticated;

-- 6 ---------------------------------------------------------------------------------
create or replace function private.gl_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- revenue is recognised on payment; invoices themselves are not journalled
  perform private.unpost_journal('invoice', coalesce(new.id, old.id));
  return null;
end $$;

create or replace function private.gl_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_inv text; v_cust text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('payment', old.id); return null; end if;
  select i.invoice_number, coalesce(c.organization_name, c.name) into v_inv, v_cust
    from public.invoices i join public.sales_orders s on s.id = i.sales_order_id
    join public.contacts c on c.id = s.contact_id where i.id = new.invoice_id;
  perform private.post_journal('payment', new.id, (new.paid_at at time zone 'Asia/Jakarta')::date,
    'Pembayaran ' || coalesce(v_inv, '') || ' · ' || coalesce(v_cust, ''),
    private.cash_coa(new.bank_account_id), private.coa('4-1000'), new.amount);
  return null;
end $$;

do $$
declare r record;
begin
  for r in select id from public.invoices loop perform private.unpost_journal('invoice', r.id); end loop;
end $$;
update public.payments set amount = amount;

-- 7 ---------------------------------------------------------------------------------
drop view if exists public.v_sales_order_hpp;
create view public.v_sales_order_hpp with (security_invoker = true) as
select so.id as sales_order_id, so.so_number,
  coalesce(m.cost, 0) as material_cost,
  coalesce(g.cost, 0) as goods_cost,
  coalesce(m.cost, 0) + coalesce(g.cost, 0) as total_hpp
from public.sales_orders so
left join (select wo.sales_order_id, sum(u.line_cost) cost from public.work_orders wo
           join public.wo_material_usage u on u.work_order_id = wo.id group by 1) m on m.sales_order_id = so.id
left join (select sales_order_id, sum(line_cost) cost from public.so_stock_issues group by 1) g on g.sales_order_id = so.id;
grant select on public.v_sales_order_hpp to authenticated;
