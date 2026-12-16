-- CRM & Sales automation
-- * quotation status + revision
-- * app_settings (dp_percent, dp_due_days)
-- * automatic document numbering (QT/SO/INV)
-- * line totals and header totals recomputed from items
-- * DP invoice created automatically when a sales order is created,
--   and its amount follows the SO total while still unpaid
-- * create_so_from_quotation() RPC (security invoker, so RLS applies)

-- 1. Quotation status ---------------------------------------------------------
do $$ begin
  create type public.quotation_status as enum ('draft', 'sent', 'accepted', 'rejected');
exception when duplicate_object then null; end $$;

alter table public.quotations
  add column if not exists status public.quotation_status not null default 'draft',
  add column if not exists revision integer not null default 0,
  add column if not exists updated_at timestamptz not null default now();

alter table public.sales_orders
  add column if not exists discount numeric not null default 0;

-- 2. Settings -------------------------------------------------------------------
create table if not exists public.app_settings (
  key text primary key,
  value numeric not null,
  description text,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;

create policy app_settings_select_active_users on public.app_settings
  for select to authenticated using ((select private.app_role()) is not null);
create policy app_settings_owner_all on public.app_settings
  for all to authenticated
  using ((select private.has_role(array['owner'::public.user_role])))
  with check ((select private.has_role(array['owner'::public.user_role])));

insert into public.app_settings (key, value, description) values
  ('dp_percent', 50, 'Persentase DP dari total Sales Order'),
  ('dp_due_days', 7, 'Jatuh tempo invoice DP (hari sejak SO dibuat)'),
  ('pelunasan_due_days', 7, 'Jatuh tempo invoice pelunasan (hari sejak terbit)')
on conflict (key) do nothing;

-- 3. Document numbering ----------------------------------------------------------
create table if not exists private.doc_counters (
  prefix text not null,
  period text not null,
  last_value integer not null default 0,
  primary key (prefix, period)
);

create or replace function private.next_doc_number(p_prefix text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_period text := to_char(now() at time zone 'Asia/Jakarta', 'YYYY/MM');
  v_n integer;
begin
  insert into private.doc_counters as c (prefix, period, last_value)
  values (p_prefix, v_period, 1)
  on conflict (prefix, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_n;
  return p_prefix || '/' || v_period || '/' || lpad(v_n::text, 4, '0');
end $$;

create or replace function private.assign_doc_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'quotations' then
    if coalesce(new.quotation_number, '') = '' then
      new.quotation_number := private.next_doc_number('QT');
    end if;
  elsif tg_table_name = 'sales_orders' then
    if coalesce(new.so_number, '') = '' then
      new.so_number := private.next_doc_number('SO');
    end if;
  elsif tg_table_name = 'invoices' then
    if coalesce(new.invoice_number, '') = '' then
      new.invoice_number := private.next_doc_number(
        case when new.invoice_type = 'dp' then 'INV-DP' else 'INV-PL' end);
    end if;
  end if;
  return new;
end $$;

create trigger trg_quotations_number before insert on public.quotations
  for each row execute function private.assign_doc_number();
create trigger trg_sales_orders_number before insert on public.sales_orders
  for each row execute function private.assign_doc_number();
create trigger trg_invoices_number before insert on public.invoices
  for each row execute function private.assign_doc_number();

-- 4. Totals ---------------------------------------------------------------------
create or replace function private.set_line_total()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.line_total := round(coalesce(new.qty, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end $$;

create trigger trg_quotation_items_line_total before insert or update on public.quotation_items
  for each row execute function private.set_line_total();
create trigger trg_sales_order_items_line_total before insert or update on public.sales_order_items
  for each row execute function private.set_line_total();

-- header total = subtotal - discount (quotations) / sum(items) - discount (SO)
create or replace function private.set_header_total()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'quotations' then
    new.total := greatest(coalesce(new.subtotal, 0) - coalesce(new.discount, 0), 0);
  else
    new.total := greatest(
      coalesce((select sum(i.line_total) from public.sales_order_items i
                where i.sales_order_id = new.id), 0) - coalesce(new.discount, 0), 0);
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger trg_quotations_total before insert or update on public.quotations
  for each row execute function private.set_header_total();
create trigger trg_sales_orders_total before insert or update on public.sales_orders
  for each row execute function private.set_header_total();

create or replace function private.recompute_parent_total()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'quotation_items' then
    update public.quotations q
      set subtotal = coalesce((select sum(i.line_total) from public.quotation_items i
                               where i.quotation_id = q.id), 0)
      where q.id in (new.quotation_id, old.quotation_id);
  else
    -- touching the row re-runs set_header_total
    update public.sales_orders s set updated_at = now()
      where s.id in (new.sales_order_id, old.sales_order_id);
  end if;
  return null;
end $$;

create trigger trg_quotation_items_parent after insert or update or delete on public.quotation_items
  for each row execute function private.recompute_parent_total();
create trigger trg_sales_order_items_parent after insert or update or delete on public.sales_order_items
  for each row execute function private.recompute_parent_total();

-- 5. Automatic DP invoice ---------------------------------------------------------
create or replace function private.sync_dp_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pct numeric := coalesce((select value from public.app_settings where key = 'dp_percent'), 50);
  v_days integer := coalesce((select value from public.app_settings where key = 'dp_due_days'), 7)::integer;
  v_amount numeric := round(new.total * v_pct / 100, 0);
begin
  if new.status = 'cancelled' then
    return null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.invoices (sales_order_id, invoice_type, amount, due_date)
    values (new.id, 'dp', v_amount, (now() at time zone 'Asia/Jakarta')::date + v_days)
    on conflict do nothing;
  elsif new.total is distinct from old.total then
    update public.invoices i set amount = v_amount, updated_at = now()
      where i.sales_order_id = new.id and i.invoice_type = 'dp' and i.status = 'unpaid';
  end if;
  return null;
end $$;

create trigger trg_sales_orders_dp_invoice after insert or update on public.sales_orders
  for each row execute function private.sync_dp_invoice();

-- 6. RPC: create SO from quotation -------------------------------------------------
create or replace function public.create_so_from_quotation(
  p_quotation_id uuid, p_event_date date default null, p_drive_link text default null)
returns uuid language plpgsql security invoker set search_path = '' as $$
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

  insert into public.sales_orders (quotation_id, lead_id, contact_id, so_number, status, event_date, drive_link, discount)
  values (q.id, q.lead_id, q.contact_id, '', 'confirmed', coalesce(v_event, p_event_date), p_drive_link, q.discount)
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

revoke execute on function public.create_so_from_quotation(uuid, date, text) from public, anon;
grant execute on function public.create_so_from_quotation(uuid, date, text) to authenticated;
