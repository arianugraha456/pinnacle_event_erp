-- Pinnacle Event ERP: database baseline.
-- Generated from the live catalog on 2026-12-17; it replaces the earlier step-by-step migrations
-- (still in git history). Running this on an empty Supabase project gives the same schema,
-- functions, triggers, RLS policies, grants and setup data (chart of accounts, stages,
-- settings, company profile, bank accounts, 45 master SKUs). Demo transactions: supabase/seed/demo_seed.sql.

set check_function_bodies = false;
set client_min_messages = warning;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ============ types ============
create type public.contact_type as enum ('customer', 'supplier', 'both');
create type public.lead_source as enum ('instagram', 'referral', 'website', 'whatsapp', 'other');
create type public.lead_priority as enum ('low', 'medium', 'high');
create type public.lead_stage as enum ('new', 'follow_up', 'negotiation', 'won', 'lost');
create type public.so_status as enum ('draft', 'confirmed', 'cancelled');
create type public.invoice_type as enum ('dp', 'pelunasan');
create type public.invoice_status as enum ('unpaid', 'partial', 'paid');
create type public.po_status as enum ('draft', 'ordered', 'received', 'cancelled');
create type public.po_kind as enum ('stock', 'project');
create type public.wo_stage as enum ('persiapan', 'produksi', 'finishing', 'selesai');
create type public.product_type as enum ('manufactured', 'maklun', 'raw_material', 'service');
create type public.uom_type as enum ('pcs', 'meter', 'roll', 'kg', 'gram', 'lusin', 'set', 'unit');
create type public.user_role as enum ('owner', 'sales', 'production');
create type public.coa_type as enum ('asset', 'liability', 'equity', 'revenue', 'expense');
create type public.quotation_status as enum ('draft', 'sent', 'accepted', 'rejected', 'revised');

-- ============ functions ============
CREATE OR REPLACE FUNCTION private.app_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select u.role from public.app_users u
  where u.auth_user_id = auth.uid() and u.is_active
$function$;

CREATE OR REPLACE FUNCTION private.has_role(roles user_role[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(private.app_role() = any(roles), false)
$function$;

CREATE OR REPLACE FUNCTION private.guard_reconcile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then
    return new;
  end if;
  if private.app_role() = 'owner' then
    return new;
  end if;
  if tg_table_name = 'invoices' then
    if tg_op = 'INSERT' and (new.status <> 'unpaid' or coalesce(new.amount_paid,0) <> 0) then
      raise exception 'Hanya owner yang boleh mencatat pembayaran invoice';
    elsif tg_op = 'UPDATE' and (new.status is distinct from old.status
                                or new.amount_paid is distinct from old.amount_paid) then
      raise exception 'Hanya owner yang boleh reconcile invoice';
    end if;
  elsif tg_table_name = 'sales_orders' then
    if (tg_op = 'INSERT' and new.dp_reconciled)
       or (tg_op = 'UPDATE' and new.dp_reconciled is distinct from old.dp_reconciled) then
      raise exception 'Hanya owner yang boleh reconcile DP';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.sync_invoice_from_payments()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_invoice uuid := coalesce(new.invoice_id, old.invoice_id);
        v_paid numeric; v_amount numeric;
begin
  select coalesce(sum(p.amount),0) into v_paid from public.payments p where p.invoice_id = v_invoice;
  select i.amount into v_amount from public.invoices i where i.id = v_invoice;
  update public.invoices i set amount_paid = v_paid,
    status = case when v_paid >= v_amount then 'paid'::public.invoice_status
                  when v_paid > 0 then 'partial'::public.invoice_status
                  else 'unpaid'::public.invoice_status end,
    updated_at = now()
  where i.id = v_invoice;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.sync_dp_reconciled()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.invoice_type = 'dp' then
    update public.sales_orders so set dp_reconciled = (new.status = 'paid'), updated_at = now()
    where so.id = new.sales_order_id and so.dp_reconciled is distinct from (new.status = 'paid');
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.require_dp_paid(p_sales_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (
    select 1 from public.invoices i
    where i.sales_order_id = p_sales_order_id and i.invoice_type = 'dp' and i.status = 'paid'
  ) then
    raise exception 'Invoice DP untuk sales order ini belum reconciled. WO / PO proyek belum bisa dibuat.';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.gate_work_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' or new.sales_order_id is distinct from old.sales_order_id then
    perform private.require_dp_paid(new.sales_order_id);
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.gate_project_po()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.kind = 'project' and (tg_op = 'INSERT'
       or new.kind is distinct from old.kind
       or new.sales_order_id is distinct from old.sales_order_id) then
    perform private.require_dp_paid(new.sales_order_id);
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.next_doc_number(p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_period text := to_char(now() at time zone 'Asia/Jakarta', 'YYYY/MM');
  v_n integer;
begin
  insert into private.doc_counters as c (prefix, period, last_value)
  values (p_prefix, v_period, 1)
  on conflict (prefix, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_n;
  return p_prefix || '/' || v_period || '/' || lpad(v_n::text, 4, '0');
end $function$;

CREATE OR REPLACE FUNCTION private.assign_doc_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'quotations' then
    if coalesce(new.quotation_number, '') = '' then new.quotation_number := private.next_doc_number('QT'); end if;
  elsif tg_table_name = 'sales_orders' then
    if coalesce(new.so_number, '') = '' then new.so_number := private.next_doc_number('SO'); end if;
  elsif tg_table_name = 'invoices' then
    if coalesce(new.invoice_number, '') = '' then
      new.invoice_number := private.next_doc_number(case when new.invoice_type = 'dp' then 'INV-DP' else 'INV-PL' end);
    end if;
  elsif tg_table_name = 'work_orders' then
    if coalesce(new.wo_number, '') = '' then new.wo_number := private.next_doc_number('WO'); end if;
  elsif tg_table_name = 'purchase_orders' then
    if coalesce(new.po_number, '') = '' then new.po_number := private.next_doc_number('PO'); end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.set_line_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.line_total := round(coalesce(new.qty, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.set_header_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.recompute_parent_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'quotation_items' then
    update public.quotations q
      set subtotal = coalesce((select sum(i.line_total) from public.quotation_items i
                               where i.quotation_id = q.id), 0)
      where q.id in (new.quotation_id, old.quotation_id);
  else
    update public.sales_orders s set updated_at = now()
      where s.id in (new.sales_order_id, old.sales_order_id);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.sync_dp_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.create_so_from_quotation(p_quotation_id uuid, p_event_date date DEFAULT NULL::date, p_drive_link text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.wo_stage_timestamps()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.stage <> 'persiapan' and new.started_at is null then new.started_at := now(); end if;
  if new.stage = 'selesai' and new.finished_at is null then new.finished_at := now(); end if;
  if new.stage <> 'selesai' then new.finished_at := null; end if;
  new.updated_at := now();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.wo_log_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid := (select u.id from public.app_users u where u.auth_user_id = auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.wo_stage_logs (work_order_id, from_stage, to_stage, changed_by) values (new.id, null, new.stage, v_user);
  elsif new.stage is distinct from old.stage then
    insert into public.wo_stage_logs (work_order_id, from_stage, to_stage, changed_by) values (new.id, old.stage, new.stage, v_user);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.wo_usage_cost()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(new.unit_cost, 0) = 0 then
    select p.unit_cost into new.unit_cost from public.products p where p.id = new.product_id;
  end if;
  new.unit_cost := coalesce(new.unit_cost, 0);
  new.line_cost := round(new.qty_used * new.unit_cost, 2);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.move_stock(p_product uuid, p_delta numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_stock numeric; v_type public.product_type; v_name text;
begin
  select current_stock, product_type, name into v_stock, v_type, v_name
    from public.products where id = p_product for update;
  if v_type is null or v_type in ('manufactured', 'service') then return; end if;
  if v_stock + p_delta < 0 then
    raise exception 'Stok % tidak cukup (tersedia %, butuh %)', v_name, v_stock, -p_delta;
  end if;
  update public.products set current_stock = v_stock + p_delta, updated_at = now() where id = p_product;
end $function$;

CREATE OR REPLACE FUNCTION private.wo_usage_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform private.move_stock(old.product_id, old.qty_used); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform private.move_stock(new.product_id, -new.qty_used); end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.stock_adjustment_apply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.move_stock(new.product_id, new.qty_change);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.coa(p_code text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select id from public.chart_of_accounts where code = p_code
$function$;

CREATE OR REPLACE FUNCTION private.bank_account_coa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n integer; v_code text;
begin
  if new.coa_id is null then
    select count(*) + 1 into v_n from public.chart_of_accounts where code like '1-12__' and code <> '1-1200';
    v_code := '1-12' || lpad(v_n::text, 2, '0');
    insert into public.chart_of_accounts (code, name, type, parent_id, is_system)
    values (v_code, 'Bank ' || new.name, 'asset', private.coa('1-1200'), true)
    returning id into new.coa_id;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.post_journal(p_source_type text, p_source_id uuid, p_date date, p_description text, p_debit uuid, p_credit uuid, p_amount numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entry uuid;
begin
  delete from public.journal_entries where source_type = p_source_type and source_id = p_source_id;
  if coalesce(p_amount, 0) = 0 then return; end if;
  insert into public.journal_entries (entry_date, description, source_type, source_id)
  values (p_date, p_description, p_source_type, p_source_id) returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (v_entry, case when p_amount > 0 then p_debit else p_credit end, abs(p_amount), 0),
    (v_entry, case when p_amount > 0 then p_credit else p_debit end, 0, abs(p_amount));
end $function$;

CREATE OR REPLACE FUNCTION private.unpost_journal(p_source_type text, p_source_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.journal_entries where source_type = p_source_type and source_id = p_source_id
$function$;

CREATE OR REPLACE FUNCTION private.cash_coa(p_bank uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select coa_id from public.bank_accounts where id = p_bank), private.coa('1-1200'))
$function$;

CREATE OR REPLACE FUNCTION private.gl_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if new.invoice_type = 'dp' then perform private.post_so_revenue(new.sales_order_id); end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.gl_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_inv text; v_cust text; v_trx text; v_date date;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('payment', old.id); return null; end if;
  select i.invoice_number, coalesce(c.organization_name, c.name) into v_inv, v_cust
    from public.invoices i join public.sales_orders s on s.id = i.sales_order_id
    join public.contacts c on c.id = s.contact_id where i.id = new.invoice_id;
  select trx_number, trx_date into v_trx, v_date from public.cash_transactions where id = new.cash_transaction_id;
  perform private.post_journal('payment', new.id, coalesce(v_date, (new.paid_at at time zone 'Asia/Jakarta')::date),
    'Pelunasan piutang ' || coalesce(v_inv, '') || ' dari ' || coalesce(v_trx, '') || ' · ' || coalesce(v_cust, ''),
    private.coa('2-1300'), private.coa('1-1300'), new.amount);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.gl_material_usage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_wo text; v_item text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('wo_material', old.id); return null; end if;
  select wo_number into v_wo from public.work_orders where id = new.work_order_id;
  select name into v_item from public.products where id = new.product_id;
  perform private.post_journal('wo_material', new.id, (new.recorded_at at time zone 'Asia/Jakarta')::date,
    'Pemakaian ' || coalesce(v_item, '') || ' · ' || coalesce(v_wo, ''),
    private.coa('5-1000'), private.coa('1-1400'), new.line_cost);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.gl_stock_adjustment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_cost numeric; v_item text; v_value numeric;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('stock_adjustment', old.id); return null; end if;
  select unit_cost, name into v_cost, v_item from public.products where id = new.product_id;
  v_value := round(new.qty_change * coalesce(v_cost, 0), 2);
  if v_value >= 0 then
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || coalesce(v_item, '') || ' · ' || new.reason, private.coa('1-1400'), private.coa('3-1000'), v_value);
  else
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || coalesce(v_item, '') || ' · ' || new.reason, private.coa('6-8000'), private.coa('1-1400'), -v_value);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.create_manual_journal(p_date date, p_description text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_entry uuid; v_d numeric; v_c numeric;
begin
  if not private.has_role(array['owner'::public.user_role]) then
    raise exception 'Hanya owner yang boleh membuat jurnal';
  end if;
  select coalesce(sum((l->>'debit')::numeric), 0), coalesce(sum((l->>'credit')::numeric), 0)
    into v_d, v_c from jsonb_array_elements(p_lines) l;
  if v_d = 0 or v_d <> v_c then
    raise exception 'Jurnal tidak seimbang: debit % vs kredit %', v_d, v_c;
  end if;
  insert into public.journal_entries (entry_date, description, source_type, created_by)
  values (p_date, p_description, 'manual', (select id from public.app_users where auth_user_id = auth.uid()))
  returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit, memo)
  select v_entry, (l->>'account_id')::uuid, coalesce((l->>'debit')::numeric, 0), coalesce((l->>'credit')::numeric, 0), l->>'memo'
  from jsonb_array_elements(p_lines) l;
  return v_entry;
end $function$;

CREATE OR REPLACE FUNCTION public.account_balances(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(account_id uuid, code text, name text, type coa_type, debit numeric, credit numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select a.id, a.code, a.name, a.type,
         coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0),
         case when a.type in ('asset', 'expense') then coalesce(sum(l.debit - l.credit), 0)
              else coalesce(sum(l.credit - l.debit), 0) end
  from public.chart_of_accounts a
  left join public.journal_lines l on l.account_id = a.id
    and exists (select 1 from public.journal_entries e where e.id = l.entry_id
                and (p_from is null or e.entry_date >= p_from) and (p_to is null or e.entry_date <= p_to))
  group by a.id, a.code, a.name, a.type
  order by a.code
$function$;

CREATE OR REPLACE FUNCTION public.monthly_profit(p_months integer DEFAULT 12)
 RETURNS TABLE(month date, revenue numeric, cogs numeric, expense numeric, net numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with m as (
    select generate_series(date_trunc('month', (now() at time zone 'Asia/Jakarta')::date) - make_interval(months => p_months - 1),
                           date_trunc('month', (now() at time zone 'Asia/Jakarta')::date), interval '1 month')::date as month
  ), t as (
    select date_trunc('month', e.entry_date)::date as month, a.type, a.code, sum(l.debit) d, sum(l.credit) c
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    join public.chart_of_accounts a on a.id = l.account_id
    where a.type in ('revenue', 'expense')
    group by 1, 2, 3
  )
  select m.month,
    coalesce(sum(t.c - t.d) filter (where t.type = 'revenue'), 0),
    coalesce(sum(t.d - t.c) filter (where t.type = 'expense' and t.code like '5-%'), 0),
    coalesce(sum(t.d - t.c) filter (where t.type = 'expense' and t.code not like '5-%'), 0),
    coalesce(sum(t.c - t.d) filter (where t.type = 'revenue'), 0) - coalesce(sum(t.d - t.c) filter (where t.type = 'expense'), 0)
  from m left join t on t.month = m.month
  group by m.month order by m.month
$function$;

CREATE OR REPLACE FUNCTION public.revise_quotation(p_quotation_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.po_item_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.po_header_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.purchase_orders p
    set total = coalesce((select sum(i.line_total) from public.purchase_order_items i where i.purchase_order_id = p.id), 0),
        updated_at = now()
    where p.id in (new.purchase_order_id, old.purchase_order_id);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.po_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_api boolean := auth.uid() is not null and pg_trigger_depth() = 1;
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
end $function$;

CREATE OR REPLACE FUNCTION private.po_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; v_stock numeric; v_cost numeric; v_sup text; v_debit uuid;
begin
  select coalesce(c.organization_name, c.name) into v_sup from public.contacts c where c.id = new.supplier_id;
  if new.kind = 'project' then v_debit := private.coa('5-2000'); else v_debit := private.coa('1-1400'); end if;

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
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      case when new.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  elsif tg_op = 'UPDATE' and new.status = 'received' and (new.received_at is distinct from old.received_at or new.po_number is distinct from old.po_number) then
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      case when new.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.pay_purchase_order(p_po uuid, p_bank_account uuid, p_paid_at timestamp with time zone DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare po public.purchase_orders; v_trx uuid;
begin
  if private.app_role() is distinct from 'owner' then raise exception 'Hanya owner yang boleh membayar PO'; end if;
  select * into po from public.purchase_orders where id = p_po;
  if po.status is distinct from 'received' then raise exception 'PO harus berstatus diterima sebelum dibayar'; end if;
  if po.total - po.amount_paid <= 0 then return; end if;
  insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_at)
  values ('out', p_bank_account, po.supplier_id, (p_paid_at at time zone 'Asia/Jakarta')::date, po.total - po.amount_paid, 'Bayar ' || po.po_number, p_paid_at)
  returning id into v_trx;
  insert into public.purchase_payments (purchase_order_id, cash_transaction_id, amount) values (p_po, v_trx, po.total - po.amount_paid);
end $function$;

CREATE OR REPLACE FUNCTION private.deliver_sales_order(p_so uuid, p_at timestamp with time zone, p_user uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.deliver_sales_order(p_so uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if private.app_role() is null then raise exception 'Tidak punya akses'; end if;
  return private.deliver_sales_order(p_so, now(), (select u.id from public.app_users u where u.auth_user_id = auth.uid()));
end $function$;

CREATE OR REPLACE FUNCTION private.current_app_user()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select u.id from public.app_users u where u.auth_user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION private.workflow_stages_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'Tahap "%" adalah tahap sistem dan tidak bisa dihapus', old.label; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.is_system and (new.key <> old.key or new.kind <> old.kind or not new.is_system) then
    raise exception 'Kode tahap sistem tidak bisa diubah (nama boleh diganti)';
  end if;
  if tg_op = 'INSERT' then new.is_system := false; end if;
  new.updated_at := now();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.lead_activity_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not new.is_system then
    update public.leads
       set last_activity_at = greatest(last_activity_at, new.created_at),
           next_follow_up = new.next_action_date
     where id = new.lead_id;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.leads_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    new.stage_changed_at := coalesce(new.created_at, now()); new.last_activity_at := coalesce(new.created_at, now());
  elsif new.stage is distinct from old.stage then
    new.stage_changed_at := now(); new.last_activity_at := now();
  end if;
  new.updated_at := now();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.leads_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from text; v_to text;
begin
  if tg_op = 'INSERT' then
    insert into public.lead_activities (lead_id, kind, note, is_system, created_at)
    values (new.id, 'sistem', 'Lead dibuat', true, new.created_at);
  elsif new.stage is distinct from old.stage then
    select label into v_from from public.workflow_stages where kind = 'lead' and key = old.stage;
    select label into v_to from public.workflow_stages where kind = 'lead' and key = new.stage;
    insert into public.lead_activities (lead_id, kind, note, is_system)
    values (new.id, 'tahap', 'Tahap: ' || coalesce(v_from, old.stage) || ' → ' || coalesce(v_to, new.stage)
              || case when new.stage = 'lost' and new.lost_reason is not null then ' (' || new.lost_reason || ')' else '' end, true);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.audit_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  d jsonb := '{}'::jsonb;
  k text;
  ignore text[] := array['updated_at', 'stage_kind', 'last_activity_at', 'last_seen_at'];
  v_uid uuid; v_name text;
begin
  if tg_table_name = 'journal_entries' and coalesce(r ->> 'source_type', '') <> 'manual' then return null; end if;
  if tg_table_name = 'products' then ignore := ignore || array['current_stock', 'unit_cost']; end if;
  if tg_table_name = 'bank_accounts' then ignore := ignore || array['current_balance']; end if;
  if tg_table_name = 'invoices' then ignore := ignore || array['amount_paid', 'status']; end if;
  if tg_table_name = 'purchase_orders' then ignore := ignore || array['amount_paid', 'paid_at', 'paid_bank_account_id']; end if;
  if tg_table_name = 'payments' then ignore := ignore || array['paid_at', 'bank_account_id']; end if;
  if tg_table_name in ('quotations', 'sales_orders') then ignore := ignore || array['subtotal', 'total']; end if;

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (ignore)) and (o -> k) is distinct from (n -> k) then
        d := d || jsonb_build_object(k, jsonb_build_array(o -> k, n -> k));
      end if;
    end loop;
    if d = '{}'::jsonb then return null; end if;
  elsif tg_op = 'DELETE' then
    d := o;
  else
    d := null;
  end if;

  select u.id, u.full_name into v_uid, v_name from public.app_users u where u.auth_user_id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, table_name, record_id, label, changes)
  values (v_uid, coalesce(v_name, case when auth.uid() is null then 'Sistem' else 'Tidak dikenal' end), lower(tg_op), tg_table_name,
          coalesce(r ->> 'id', r ->> 'key', r ->> 'code'),
          coalesce(r ->> 'trx_number', r ->> 'so_number', r ->> 'quotation_number', r ->> 'invoice_number', r ->> 'po_number', r ->> 'wo_number',
                   r ->> 'sku', r ->> 'full_name', r ->> 'organization_name', r ->> 'name', r ->> 'label', r ->> 'description',
                   r ->> 'key', r ->> 'reason', r ->> 'product_interest',
                   case when r ? 'amount' then 'Rp' || (r ->> 'amount') end),
          d);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.log_event(p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid; v_name text;
begin
  if p_action not in ('login', 'logout') then raise exception 'Aksi tidak dikenal'; end if;
  select u.id, u.full_name into v_uid, v_name from public.app_users u where u.auth_user_id = auth.uid();
  if v_uid is null then return; end if;
  insert into public.audit_log (user_id, user_name, action, table_name, record_id, label)
  values (v_uid, v_name, p_action, 'app_users', v_uid::text, v_name);
  update public.app_users set last_seen_at = now() where id = v_uid;
end $function$;

CREATE OR REPLACE FUNCTION private.app_users_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.role = 'owner' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.is_active)
     and not exists (select 1 from public.app_users u where u.role = 'owner' and u.is_active and u.id <> old.id) then
    raise exception 'Harus ada minimal satu Owner aktif';
  end if;
  if tg_op = 'UPDATE' and old.auth_user_id = auth.uid() and (new.role <> old.role or not new.is_active) then
    raise exception 'Anda tidak bisa mengubah peran atau menonaktifkan akun Anda sendiri';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;

CREATE OR REPLACE FUNCTION public.update_my_profile(p_full_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_preferences jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.app_users
     set full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
         phone = case when p_phone is null then phone else nullif(trim(p_phone), '') end,
         preferences = coalesce(p_preferences, preferences)
   where auth_user_id = auth.uid();
end $function$;

CREATE OR REPLACE FUNCTION public.admin_users()
 RETURNS TABLE(id uuid, auth_user_id uuid, full_name text, role user_role, is_active boolean, email text, phone text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone, last_seen_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  return query
    select u.id, u.auth_user_id, u.full_name, u.role, u.is_active, coalesce(u.email, a.email::text), u.phone, u.created_at,
           a.last_sign_in_at, u.last_seen_at
      from public.app_users u left join auth.users a on a.id = u.auth_user_id
     order by u.is_active desc, u.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.registration_open()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select value = 1 from public.app_settings where key = 'allow_registration'), false)
$function$;

CREATE OR REPLACE FUNCTION private.on_auth_user_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(new.raw_app_meta_data ->> 'created_by_admin', '') = 'true'
     or exists (select 1 from public.app_users u where u.auth_user_id = new.id) then
    return new;
  end if;
  if not public.registration_open() then
    raise exception 'Pendaftaran akun sedang ditutup. Hubungi Owner.';
  end if;
  insert into public.account_requests (auth_user_id, email, full_name, phone, note)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'phone', new.raw_user_meta_data ->> 'note')
  on conflict (auth_user_id) do nothing;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.decide_account_request(p_id uuid, p_approve boolean, p_role user_role DEFAULT 'sales'::user_role, p_full_name text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.account_requests%rowtype;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  select * into r from public.account_requests where id = p_id for update;
  if not found then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'pending' then raise exception 'Permintaan ini sudah diproses'; end if;
  if p_approve then
    insert into public.app_users (auth_user_id, full_name, role, is_active, email, phone)
    values (r.auth_user_id, coalesce(nullif(trim(p_full_name), ''), r.full_name, r.email), p_role, true, r.email, r.phone);
  end if;
  update public.account_requests set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now(), decided_by = private.current_app_user() where id = p_id;
end $function$;

CREATE OR REPLACE FUNCTION private.next_doc_number_at(p_prefix text, p_date date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_period text := to_char(p_date, 'YYYY/MM'); v_n integer;
begin
  insert into private.doc_counters as c (prefix, period, last_value) values (p_prefix, v_period, 1)
  on conflict (prefix, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_n;
  return p_prefix || '/' || v_period || '/' || lpad(v_n::text, 4, '0');
end $function$;

CREATE OR REPLACE FUNCTION private.cash_allocated(p_trx uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select sum(amount) from public.payments where cash_transaction_id = p_trx), 0)
       + coalesce((select sum(amount) from public.purchase_payments where cash_transaction_id = p_trx), 0)
       + coalesce((select sum(amount) from public.cash_account_lines where cash_transaction_id = p_trx), 0)
$function$;

CREATE OR REPLACE FUNCTION private.cash_trx_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_alloc numeric;
begin
  if tg_op = 'DELETE' then
    if private.cash_allocated(old.id) > 0 then
      raise exception 'Kartu % sudah direkonsiliasi. Batalkan rekonsiliasinya dulu sebelum menghapus.', old.trx_number;
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if coalesce(new.trx_number, '') = '' then
      new.trx_number := private.next_doc_number_at(case new.direction when 'in' then 'KM' else 'KK' end, new.trx_date);
    end if;
    return new;
  end if;
  v_alloc := private.cash_allocated(new.id);
  if v_alloc > 0 and new.direction is distinct from old.direction then
    raise exception 'Arah kartu yang sudah direkonsiliasi tidak bisa diubah';
  end if;
  if new.amount < v_alloc then
    raise exception 'Nominal tidak boleh lebih kecil dari yang sudah direkonsiliasi (Rp%)', v_alloc;
  end if;
  new.updated_at := now();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.cash_trx_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_who text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('cash', old.id); return null; end if;
  select coalesce(c.organization_name, c.name) into v_who from public.contacts c where c.id = new.contact_id;
  if new.direction = 'in' then
    perform private.post_journal('cash', new.id, new.trx_date,
      'Dana masuk ' || new.trx_number || coalesce(' · ' || v_who, '') || coalesce(' · ' || nullif(new.description, ''), ''),
      private.cash_coa(new.bank_account_id), private.coa('2-1300'), new.amount);
  else
    perform private.post_journal('cash', new.id, new.trx_date,
      'Dana keluar ' || new.trx_number || coalesce(' · ' || v_who, '') || coalesce(' · ' || nullif(new.description, ''), ''),
      private.coa('1-1500'), private.cash_coa(new.bank_account_id), new.amount);
  end if;
  if tg_op = 'UPDATE' and (new.trx_date is distinct from old.trx_date or new.bank_account_id is distinct from old.bank_account_id
                           or new.trx_number is distinct from old.trx_number or new.description is distinct from old.description) then
    update public.payments set amount = amount where cash_transaction_id = new.id;
    update public.purchase_payments set amount = amount where cash_transaction_id = new.id;
    update public.cash_account_lines set amount = amount where cash_transaction_id = new.id;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.payments_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.cash_transactions; v_alloc numeric; v_left numeric;
begin
  if new.cash_transaction_id is null then
    raise exception 'Pembayaran dicatat sebagai kartu Dana Masuk (menu Kas & Rekonsiliasi), lalu direkonsiliasi ke invoice';
  end if;
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  if t.direction <> 'in' then raise exception 'Kartu Dana Keluar tidak bisa direkonsiliasi ke invoice'; end if;
  new.bank_account_id := t.bank_account_id;
  new.paid_at := (t.trx_date + time '12:00') at time zone 'Asia/Jakarta';
  new.recorded_by := coalesce(new.recorded_by, private.current_app_user());
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa dana kartu % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  select i.amount - coalesce((select sum(p.amount) from public.payments p where p.invoice_id = i.id and p.id <> new.id), 0)
    into v_left from public.invoices i where i.id = new.invoice_id;
  if new.amount > v_left then
    raise exception 'Melebihi sisa tagihan invoice (sisa Rp%)', v_left;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.purchase_payments_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.cash_transactions; po public.purchase_orders; v_alloc numeric; v_left numeric;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  if t.direction <> 'out' then raise exception 'Kartu Dana Masuk tidak bisa direkonsiliasi ke PO'; end if;
  select * into po from public.purchase_orders where id = new.purchase_order_id for update;
  if po.status <> 'received' then
    raise exception 'PO % belum diterima. Dana tetap tercatat sebagai Dana Keluar belum dialokasikan sampai barang diterima.', po.po_number;
  end if;
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa dana kartu % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  v_left := po.total - coalesce((select sum(q.amount) from public.purchase_payments q where q.purchase_order_id = po.id and q.id <> new.id), 0);
  if new.amount > v_left then
    raise exception 'Melebihi sisa tagihan PO (sisa Rp%)', v_left;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.sync_po_paid(p_po uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_paid numeric; v_total numeric; v_date date; v_bank uuid;
begin
  select coalesce(sum(q.amount), 0) into v_paid from public.purchase_payments q where q.purchase_order_id = p_po;
  select total into v_total from public.purchase_orders where id = p_po;
  select t.trx_date, t.bank_account_id into v_date, v_bank
    from public.purchase_payments q join public.cash_transactions t on t.id = q.cash_transaction_id
    where q.purchase_order_id = p_po order by t.trx_date desc, q.created_at desc limit 1;
  update public.purchase_orders set amount_paid = v_paid,
    paid_at = case when v_paid >= v_total and v_paid > 0 then (v_date + time '12:00') at time zone 'Asia/Jakarta' end,
    paid_bank_account_id = case when v_paid >= v_total and v_paid > 0 then v_bank end
  where id = p_po and (amount_paid is distinct from v_paid
    or paid_at is distinct from case when v_paid >= v_total and v_paid > 0 then (v_date + time '12:00') at time zone 'Asia/Jakarta' end);
end $function$;

CREATE OR REPLACE FUNCTION private.purchase_payments_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_po uuid := coalesce(new.purchase_order_id, old.purchase_order_id);
        v_num text; v_sup text; v_trx text; v_date date;
begin
  if tg_op = 'DELETE' then
    perform private.unpost_journal('po_alloc', old.id);
  else
    select po.po_number, coalesce(c.organization_name, c.name) into v_num, v_sup
      from public.purchase_orders po join public.contacts c on c.id = po.supplier_id where po.id = new.purchase_order_id;
    select trx_number, trx_date into v_trx, v_date from public.cash_transactions where id = new.cash_transaction_id;
    perform private.post_journal('po_alloc', new.id, v_date,
      'Rekonsiliasi ' || coalesce(v_trx, '') || ' → ' || coalesce(v_num, '') || ' · ' || coalesce(v_sup, ''),
      private.coa('2-1100'), private.coa('1-1500'), new.amount);
  end if;
  if tg_op = 'UPDATE' and old.purchase_order_id <> new.purchase_order_id then
    perform private.sync_po_paid(old.purchase_order_id);
  end if;
  perform private.sync_po_paid(v_po);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.receive_invoice_payment(p_invoice uuid, p_bank uuid, p_amount numeric, p_paid_at timestamp with time zone DEFAULT now(), p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_trx uuid; v_contact uuid; v_num text;
begin
  if private.app_role() is distinct from 'owner' then raise exception 'Hanya owner yang boleh mencatat dana masuk'; end if;
  select s.contact_id, i.invoice_number into v_contact, v_num
    from public.invoices i join public.sales_orders s on s.id = i.sales_order_id where i.id = p_invoice;
  insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_at)
  values ('in', p_bank, v_contact, (p_paid_at at time zone 'Asia/Jakarta')::date, p_amount, coalesce(p_note, 'Pembayaran ' || v_num), p_paid_at)
  returning id into v_trx;
  insert into public.payments (invoice_id, bank_account_id, amount, paid_at, cash_transaction_id, notes)
  values (p_invoice, p_bank, p_amount, p_paid_at, v_trx, p_note);
  return v_trx;
end $function$;

CREATE OR REPLACE FUNCTION private.cash_account_lines_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.cash_transactions; v_alloc numeric; v_code text;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  select code into v_code from public.chart_of_accounts where id = new.account_id and is_active;
  if v_code is null then raise exception 'Akun tidak ditemukan atau tidak aktif'; end if;
  if v_code = '1-1900' and coalesce(current_setting('app.transfer', true), '') <> 'on' then
    raise exception 'Akun 1-1900 hanya dipakai lewat "Transfer antar rekening".';
  end if;
  if v_code in ('1-1200', '1-1300', '1-1500', '2-1100', '2-1300', '2-1400', '4-1000')
     or exists (select 1 from public.bank_accounts b where b.coa_id = new.account_id) then
    raise exception 'Akun % tidak bisa dipakai di sini. Piutang & penjualan lewat invoice, utang supplier lewat PO, dan akun kas/bank tidak bisa jadi lawan mutasi.', v_code;
  end if;
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa mutasi % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.cash_account_lines_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.cash_transactions; v_acc text; v_desc text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('cash_acct', old.id); return null; end if;
  select * into t from public.cash_transactions where id = new.cash_transaction_id;
  select code || ' ' || name into v_acc from public.chart_of_accounts where id = new.account_id;
  v_desc := 'Rekonsiliasi ' || t.trx_number || ' → ' || coalesce(v_acc, '')
            || coalesce(' · ' || nullif(coalesce(new.note, t.description), ''), '');
  if t.direction = 'in' then
    perform private.post_journal('cash_acct', new.id, t.trx_date, v_desc, private.coa('2-1300'), new.account_id, new.amount);
  else
    perform private.post_journal('cash_acct', new.id, t.trx_date, v_desc, new.account_id, private.coa('1-1500'), new.amount);
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.post_invoice_gl(p_inv uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i public.invoices; s public.sales_orders; v_cust text;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then perform private.unpost_journal('invoice', p_inv); return; end if;
  select * into s from public.sales_orders where id = i.sales_order_id;
  if s.status = 'cancelled' and coalesce(i.amount_paid, 0) = 0 then perform private.unpost_journal('invoice', p_inv); return; end if;
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  perform private.post_journal('invoice', i.id, (i.created_at at time zone 'Asia/Jakarta')::date,
    case when i.invoice_type = 'dp' then 'Invoice DP ' else 'Invoice pelunasan ' end || i.invoice_number || ' · ' || coalesce(v_cust, ''),
    private.coa('1-1300'), case when i.invoice_type = 'dp' then private.coa('2-1400') else private.coa('4-1000') end, i.amount);
end $function$;

CREATE OR REPLACE FUNCTION private.post_so_revenue(p_so uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.sales_orders; v_dp numeric; v_cust text;
begin
  select * into s from public.sales_orders where id = p_so;
  if not found or s.delivered_at is null or s.status = 'cancelled' then perform private.unpost_journal('so_revenue', p_so); return; end if;
  select coalesce(sum(amount), 0) into v_dp from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  perform private.post_journal('so_revenue', p_so, (s.delivered_at at time zone 'Asia/Jakarta')::date,
    'Pengakuan pendapatan DP ' || s.so_number || ' (barang dikirim) · ' || coalesce(v_cust, ''),
    private.coa('2-1400'), private.coa('4-1000'), v_dp);
end $function$;

CREATE OR REPLACE FUNCTION private.gl_sales_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
  if new.delivered_at is distinct from old.delivered_at or new.status is distinct from old.status
     or new.so_number is distinct from old.so_number or new.contact_id is distinct from old.contact_id then
    perform private.post_so_revenue(new.id);
    for r in select id from public.invoices where sales_order_id = new.id loop perform private.post_invoice_gl(r.id); end loop;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.transfer_between_accounts(p_from uuid, p_to uuid, p_date date, p_amount numeric, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_out uuid; v_in uuid; v_from text; v_to text;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh mencatat transfer'; end if;
  if p_from = p_to then raise exception 'Rekening asal dan tujuan harus berbeda'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Nominal harus lebih dari 0'; end if;
  select name into v_from from public.bank_accounts where id = p_from;
  select name into v_to from public.bank_accounts where id = p_to;
  if v_from is null or v_to is null then raise exception 'Rekening tidak ditemukan'; end if;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
  values ('out', p_from, p_date, p_amount, 'Transfer ke ' || v_to || coalesce(' · ' || nullif(p_note, ''), ''), true) returning id into v_out;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
  values ('in', p_to, p_date, p_amount, 'Transfer dari ' || v_from || coalesce(' · ' || nullif(p_note, ''), ''), true) returning id into v_in;
  return private.link_transfer(v_out, v_in);
end $function$;

CREATE OR REPLACE FUNCTION public.cancel_transfer(p_transfer uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh membatalkan transfer'; end if;
  delete from public.cash_account_lines where cash_transaction_id in (select id from public.cash_transactions where transfer_id = p_transfer);
  delete from public.cash_transactions where transfer_id = p_transfer and transfer_auto;
  update public.cash_transactions set transfer_id = null where transfer_id = p_transfer;
end $function$;

CREATE OR REPLACE FUNCTION public.account_ledger(p_account uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(entry_id uuid, entry_date date, description text, source_type text, source_id uuid, debit numeric, credit numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with acc as (select type in ('asset', 'expense') as debit_side from public.chart_of_accounts where id = p_account),
  open as (
    select coalesce(sum(case when (select debit_side from acc) then l.debit - l.credit else l.credit - l.debit end), 0) v
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and p_from is not null and e.entry_date < p_from
  ),
  rows as (
    select e.id, e.entry_date, e.description, e.source_type, e.source_id, l.debit, l.credit, e.created_at,
           case when (select debit_side from acc) then l.debit - l.credit else l.credit - l.debit end as delta
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and (p_from is null or e.entry_date >= p_from) and (p_to is null or e.entry_date <= p_to)
  )
  select entry_id, entry_date, description, source_type, source_id, debit, credit, balance from (
    select 0::bigint seq, null::uuid entry_id, p_from entry_date, 'Saldo awal'::text description, null::text source_type, null::uuid source_id,
           null::numeric debit, null::numeric credit, (select v from open) balance
    union all
    select row_number() over (order by entry_date, created_at, id), id, entry_date, description, source_type, source_id, debit, credit,
           (select v from open) + sum(delta) over (order by entry_date, created_at, id)
    from rows
  ) z order by seq
$function$;

CREATE OR REPLACE FUNCTION public.balance_checks()
 RETURNS TABLE(sort integer, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with b as (select a.code, a.id, coalesce(sum(case when a.type in ('asset', 'expense') then l.debit - l.credit else l.credit - l.debit end), 0) v
             from public.chart_of_accounts a left join public.journal_lines l on l.account_id = a.id group by a.code, a.id),
  bk as (select code, v from b),
  x as (
    select 10 s, '1-1300' c, 'Piutang Usaha' lbl, 'Sisa tagihan invoice yang belum dibayar' src,
      (select coalesce(sum(i.amount - i.amount_paid), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where not (so.status = 'cancelled' and i.amount_paid = 0)) amt, '/invoice' lnk
    union all select 20, '2-1400', 'Uang Muka Pelanggan', 'Invoice DP dari pesanan yang belum dikirim',
      (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where i.invoice_type = 'dp' and so.delivered_at is null and not (so.status = 'cancelled' and i.amount_paid = 0)), '/sales-order'
    union all select 30, '2-1100', 'Utang Usaha', 'PO diterima yang belum dibayar',
      (select coalesce(sum(total - amount_paid), 0) from public.purchase_orders where status = 'received'), '/purchase-order'
    union all select 40, '1-1400', 'Persediaan Bahan Baku', 'Stok × harga pokok rata-rata di Produk & Stok',
      (select coalesce(round(sum(greatest(current_stock, 0) * unit_cost), 2), 0) from public.products where product_type <> 'manufactured'), '/produk'
    union all select 50, '2-1300', 'Dana Masuk Belum Dialokasikan', 'Mutasi masuk yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'in'), '/keuangan/mutasi'
    union all select 60, '1-1500', 'Dana Keluar Belum Dialokasikan', 'Mutasi keluar yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'out'), '/keuangan/mutasi'
    union all select 70, '1-1900', 'Dana dalam Perjalanan', 'Transfer antar rekening harus selalu nol', 0, '/keuangan/kas'
  )
  select x.s, x.c, x.lbl, coalesce(bk.v, 0), x.src, x.amt, coalesce(bk.v, 0) - x.amt, x.lnk from x left join bk on bk.code = x.c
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
$function$;

CREATE OR REPLACE FUNCTION public.pnl_checks(p_from date, p_to date)
 RETURNS TABLE(sort integer, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with mv as (
    select a.code, a.type, coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit else l.debit - l.credit end), 0) v
    from public.chart_of_accounts a
    left join public.journal_lines l on l.account_id = a.id
      and exists (select 1 from public.journal_entries e where e.id = l.entry_id and e.entry_date between p_from and p_to)
    group by a.code, a.type
  )
  select 10, '4-1000', 'Pendapatan Penjualan', (select v from mv where code = '4-1000'), 'Nilai pesanan yang dikirim di periode ini',
    x.v, (select v from mv where code = '4-1000') - x.v, '/sales-order'
  from (select coalesce(sum(i.amount), 0) v from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where so.status <> 'cancelled' and so.delivered_at is not null
          and (so.delivered_at at time zone 'Asia/Jakarta')::date between p_from and p_to
          and (i.invoice_type = 'dp' or (i.created_at at time zone 'Asia/Jakarta')::date between p_from and p_to)) x
  union all
  select 20, '5-1000', 'HPP Bahan Baku', (select v from mv where code = '5-1000'), 'Pemakaian bahan di Work Order',
    x.v, (select v from mv where code = '5-1000') - x.v, '/work-order'
  from (select coalesce(sum(line_cost), 0) v from public.wo_material_usage where (recorded_at at time zone 'Asia/Jakarta')::date between p_from and p_to) x
  union all
  select 30, '5-2000', 'HPP Maklun / Pembelian Proyek', (select v from mv where code = '5-2000'), 'PO maklun diterima + barang stok yang dikirim',
    x.v, (select v from mv where code = '5-2000') - x.v, '/purchase-order'
  from (select (select coalesce(sum(total), 0) from public.purchase_orders where kind = 'project' and status = 'received'
                  and (received_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
             + (select coalesce(sum(line_cost), 0) from public.so_stock_issues where (issued_at at time zone 'Asia/Jakarta')::date between p_from and p_to) v) x
  union all
  select 40, '6-xxxx', 'Beban operasional', (select coalesce(sum(v), 0) from mv where code like '6-%' and code <> '6-8000'), 'Mutasi bank yang dicocokkan ke akun biaya',
    x.v, (select coalesce(sum(v), 0) from mv where code like '6-%' and code <> '6-8000') - x.v, '/keuangan/kas'
  from (select coalesce(sum(cl.amount), 0) v from public.cash_account_lines cl join public.cash_transactions t on t.id = cl.cash_transaction_id
        join public.chart_of_accounts a on a.id = cl.account_id
        where a.code like '6-%' and a.code <> '6-8000' and t.trx_date between p_from and p_to) x
  order by 1
$function$;

CREATE OR REPLACE FUNCTION private.link_transfer(p_out uuid, p_in uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := gen_random_uuid(); v_coa uuid := private.coa('1-1900'); v_amt numeric;
begin
  select amount into v_amt from public.cash_transactions where id = p_out;
  update public.cash_transactions set transfer_id = v_id where id in (p_out, p_in);
  perform set_config('app.transfer', 'on', true);
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note) values
    (p_out, v_coa, v_amt, 'Transfer antar rekening'), (p_in, v_coa, v_amt, 'Transfer antar rekening');
  perform set_config('app.transfer', '', true);
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.match_transfer(p_line uuid, p_bank uuid, p_other uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare l public.cash_transactions; o public.cash_transactions; v_this text; v_that text; v_other uuid;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh mencocokkan mutasi'; end if;
  select * into l from public.cash_transactions where id = p_line for update;
  if l.id is null then raise exception 'Mutasi tidak ditemukan'; end if;
  if l.transfer_id is not null then raise exception 'Mutasi % sudah tercatat sebagai transfer', l.trx_number; end if;
  if private.cash_allocated(l.id) > 0 then raise exception 'Mutasi % sudah dicocokkan sebagian. Batalkan pencocokannya dulu.', l.trx_number; end if;
  if p_bank = l.bank_account_id then raise exception 'Rekening lawan harus berbeda'; end if;
  select name into v_this from public.bank_accounts where id = l.bank_account_id;
  select name into v_that from public.bank_accounts where id = p_bank;
  if v_that is null then raise exception 'Rekening lawan tidak ditemukan'; end if;

  if p_other is not null then
    select * into o from public.cash_transactions where id = p_other for update;
    if o.id is null or o.bank_account_id <> p_bank then raise exception 'Mutasi pasangan tidak ada di rekening %', v_that; end if;
    if o.direction = l.direction then raise exception 'Mutasi pasangan harus berlawanan arah'; end if;
    if o.amount <> l.amount then raise exception 'Nominal pasangan (Rp%) harus sama dengan Rp%', o.amount, l.amount; end if;
    if o.transfer_id is not null or private.cash_allocated(o.id) > 0 then raise exception 'Mutasi pasangan % sudah dicocokkan', o.trx_number; end if;
    v_other := o.id;
  else
    insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
    values (case when l.direction = 'out' then 'in' else 'out' end, p_bank, l.trx_date, l.amount,
            case when l.direction = 'out' then 'Transfer dari ' else 'Transfer ke ' end || v_this || ' · ' || l.trx_number, true)
    returning id into v_other;
  end if;

  return case when l.direction = 'out' then private.link_transfer(l.id, v_other) else private.link_transfer(v_other, l.id) end;
end $function$;

-- ============ tables ============
create table public.app_users (
  id uuid default gen_random_uuid() not null,
  auth_user_id uuid,
  full_name text not null,
  role user_role default 'sales'::user_role not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  email text,
  phone text,
  preferences jsonb default '{}'::jsonb not null,
  last_seen_at timestamp with time zone
);
create table public.contacts (
  id uuid default gen_random_uuid() not null,
  name text not null,
  type contact_type default 'customer'::contact_type not null,
  organization_name text,
  phone text,
  email text,
  address text,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.products (
  id uuid default gen_random_uuid() not null,
  sku text not null,
  name text not null,
  product_type product_type not null,
  uom uom_type default 'pcs'::uom_type not null,
  is_stocked boolean default true not null,
  current_stock numeric(14,2) default 0 not null,
  unit_cost numeric(14,2) default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  reorder_point numeric default 0 not null,
  daily_capacity numeric
);
create table public.chart_of_accounts (
  id uuid default gen_random_uuid() not null,
  code text not null,
  name text not null,
  type coa_type not null,
  parent_id uuid,
  is_active boolean default true not null,
  is_system boolean default false not null
);
create table public.bank_accounts (
  id uuid default gen_random_uuid() not null,
  name text not null,
  bank_name text,
  account_number text,
  coa_id uuid,
  created_at timestamp with time zone default now() not null,
  statement_balance numeric(16,2),
  statement_date date
);
create table public.leads (
  id uuid default gen_random_uuid() not null,
  contact_id uuid,
  sales_id uuid,
  source lead_source default 'other'::lead_source not null,
  priority lead_priority default 'medium'::lead_priority not null,
  stage text default 'new'::text not null,
  event_date date,
  product_interest text,
  estimated_value numeric(14,2),
  lost_reason text,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  customer_category text,
  stage_kind text generated always as ('lead'::text) stored,
  last_activity_at timestamp with time zone default now() not null,
  stage_changed_at timestamp with time zone default now() not null,
  next_follow_up date
);
create table public.quotations (
  id uuid default gen_random_uuid() not null,
  lead_id uuid,
  contact_id uuid not null,
  quotation_number text not null,
  valid_until date,
  subtotal numeric(14,2) default 0 not null,
  discount numeric(14,2) default 0 not null,
  total numeric(14,2) default 0 not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  status quotation_status default 'draft'::quotation_status not null,
  revision integer default 0 not null,
  updated_at timestamp with time zone default now() not null,
  parent_id uuid
);
create table public.quotation_items (
  id uuid default gen_random_uuid() not null,
  quotation_id uuid not null,
  product_id uuid,
  description text not null,
  qty numeric(14,2) default 1 not null,
  unit_price numeric(14,2) default 0 not null,
  line_total numeric(14,2) default 0 not null
);
create table public.sales_orders (
  id uuid default gen_random_uuid() not null,
  quotation_id uuid,
  lead_id uuid,
  contact_id uuid not null,
  so_number text not null,
  status so_status default 'draft'::so_status not null,
  event_date date,
  drive_link text,
  total numeric(14,2) default 0 not null,
  dp_reconciled boolean default false not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  discount numeric default 0 not null,
  delivered_at timestamp with time zone,
  delivered_by uuid
);
create table public.sales_order_items (
  id uuid default gen_random_uuid() not null,
  sales_order_id uuid not null,
  product_id uuid,
  description text not null,
  qty numeric(14,2) default 1 not null,
  unit_price numeric(14,2) default 0 not null,
  line_total numeric(14,2) default 0 not null
);
create table public.invoices (
  id uuid default gen_random_uuid() not null,
  sales_order_id uuid not null,
  invoice_number text not null,
  invoice_type invoice_type not null,
  amount numeric(14,2) not null,
  amount_paid numeric(14,2) default 0 not null,
  status invoice_status default 'unpaid'::invoice_status not null,
  due_date date,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.payments (
  id uuid default gen_random_uuid() not null,
  invoice_id uuid not null,
  bank_account_id uuid,
  amount numeric(14,2) not null,
  paid_at timestamp with time zone default now() not null,
  recorded_by uuid,
  notes text,
  created_at timestamp with time zone default now() not null,
  cash_transaction_id uuid not null
);
create table public.purchase_orders (
  id uuid default gen_random_uuid() not null,
  po_number text not null,
  kind po_kind default 'stock'::po_kind not null,
  sales_order_id uuid,
  supplier_id uuid not null,
  status po_status default 'draft'::po_status not null,
  total numeric(14,2) default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  notes text,
  expected_date date,
  ordered_at timestamp with time zone,
  received_at timestamp with time zone,
  cancelled_at timestamp with time zone,
  paid_at timestamp with time zone,
  paid_bank_account_id uuid,
  created_by uuid,
  amount_paid numeric(14,2) default 0 not null
);
create table public.purchase_order_items (
  id uuid default gen_random_uuid() not null,
  purchase_order_id uuid not null,
  product_id uuid not null,
  qty numeric(14,2) default 1 not null,
  unit_cost numeric(14,2) default 0 not null,
  line_total numeric(14,2) default 0 not null,
  received boolean default false not null
);
create table public.work_orders (
  id uuid default gen_random_uuid() not null,
  sales_order_id uuid not null,
  wo_number text not null,
  stage text default 'persiapan'::text not null,
  drive_link text,
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  target_date date,
  assigned_to uuid,
  notes text,
  stage_kind text generated always as ('wo'::text) stored
);
create table public.wo_material_usage (
  id uuid default gen_random_uuid() not null,
  work_order_id uuid not null,
  product_id uuid not null,
  qty_used numeric(14,2) not null,
  unit_cost numeric(14,2) not null,
  line_cost numeric(14,2) not null,
  recorded_at timestamp with time zone default now() not null
);
create table public.app_settings (
  key text not null,
  value numeric not null,
  description text,
  updated_at timestamp with time zone default now() not null
);
create table private.doc_counters (
  prefix text not null,
  period text not null,
  last_value integer default 0 not null
);
create table public.wo_stage_logs (
  id uuid default gen_random_uuid() not null,
  work_order_id uuid not null,
  from_stage text,
  to_stage text not null,
  changed_by uuid,
  changed_at timestamp with time zone default now() not null
);
create table public.stock_adjustments (
  id uuid default gen_random_uuid() not null,
  product_id uuid not null,
  qty_change numeric not null,
  reason text not null,
  recorded_by uuid,
  created_at timestamp with time zone default now() not null
);
create table public.journal_entries (
  id uuid default gen_random_uuid() not null,
  entry_date date default ((now() AT TIME ZONE 'Asia/Jakarta'::text))::date not null,
  description text not null,
  source_type text default 'manual'::text not null,
  source_id uuid,
  created_by uuid,
  created_at timestamp with time zone default now() not null
);
create table public.journal_lines (
  id uuid default gen_random_uuid() not null,
  entry_id uuid not null,
  account_id uuid not null,
  debit numeric default 0 not null,
  credit numeric default 0 not null,
  memo text
);
create table public.so_stock_issues (
  id uuid default gen_random_uuid() not null,
  sales_order_id uuid not null,
  product_id uuid not null,
  qty numeric not null,
  unit_cost numeric default 0 not null,
  line_cost numeric default 0 not null,
  issued_at timestamp with time zone default now() not null
);
create table public.production_staff (
  id uuid default gen_random_uuid() not null,
  name text not null,
  position text,
  daily_capacity numeric default 300 not null,
  is_active boolean default true not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);
create table public.company_profile (
  id boolean default true not null,
  name text default 'Pinnacle Event'::text not null,
  tagline text default 'Lanyard, Gelang & Merchandise Event'::text,
  address text,
  phone text,
  email text,
  website text,
  npwp text,
  bank_info text,
  quotation_terms text,
  invoice_notes text,
  po_terms text,
  signer_name text,
  signer_title text,
  updated_at timestamp with time zone default now() not null
);
create table public.staff_product_capacity (
  staff_id uuid not null,
  product_id uuid not null,
  daily_capacity numeric not null,
  updated_at timestamp with time zone default now() not null
);
create table public.work_order_staff (
  work_order_id uuid not null,
  staff_id uuid not null,
  created_at timestamp with time zone default now() not null
);
create table public.workflow_stages (
  kind text not null,
  key text not null,
  label text not null,
  hint text,
  sort_order integer default 0 not null,
  color text default 'abu'::text not null,
  sla_days integer,
  progress integer,
  is_system boolean default false not null,
  updated_at timestamp with time zone default now() not null
);
create table public.lead_activities (
  id uuid default gen_random_uuid() not null,
  lead_id uuid not null,
  kind text default 'catatan'::text not null,
  note text not null,
  next_action text,
  next_action_date date,
  is_system boolean default false not null,
  created_by uuid default private.current_app_user(),
  created_at timestamp with time zone default now() not null
);
create table public.audit_log (
  id bigint generated always as identity not null,
  at timestamp with time zone default now() not null,
  user_id uuid,
  user_name text,
  action text not null,
  table_name text,
  record_id text,
  label text,
  changes jsonb
);
create table public.account_requests (
  id uuid default gen_random_uuid() not null,
  auth_user_id uuid not null,
  email text not null,
  full_name text,
  phone text,
  note text,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  decided_at timestamp with time zone,
  decided_by uuid
);
create table public.cash_transactions (
  id uuid default gen_random_uuid() not null,
  trx_number text,
  direction text not null,
  bank_account_id uuid not null,
  contact_id uuid,
  trx_date date default ((now() AT TIME ZONE 'Asia/Jakarta'::text))::date not null,
  amount numeric(14,2) not null,
  reference text,
  description text,
  created_by uuid default private.current_app_user(),
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  transfer_id uuid,
  transfer_auto boolean default false not null
);
create table public.purchase_payments (
  id uuid default gen_random_uuid() not null,
  purchase_order_id uuid not null,
  cash_transaction_id uuid not null,
  amount numeric(14,2) not null,
  created_by uuid default private.current_app_user(),
  created_at timestamp with time zone default now() not null
);
create table public.cash_account_lines (
  id uuid default gen_random_uuid() not null,
  cash_transaction_id uuid not null,
  account_id uuid not null,
  amount numeric(14,2) not null,
  note text,
  created_by uuid default private.current_app_user(),
  created_at timestamp with time zone default now() not null
);

-- ============ constraints ============
alter table public.app_users add constraint app_users_pkey PRIMARY KEY (id);
alter table public.app_users add constraint app_users_auth_user_id_key UNIQUE (auth_user_id);
alter table public.contacts add constraint contacts_pkey PRIMARY KEY (id);
alter table public.products add constraint products_daily_capacity_check CHECK ((daily_capacity >= (0)::numeric));
alter table public.products add constraint products_pkey PRIMARY KEY (id);
alter table public.products add constraint products_sku_key UNIQUE (sku);
alter table public.chart_of_accounts add constraint chart_of_accounts_pkey PRIMARY KEY (id);
alter table public.chart_of_accounts add constraint chart_of_accounts_code_key UNIQUE (code);
alter table public.bank_accounts add constraint bank_accounts_pkey PRIMARY KEY (id);
alter table public.leads add constraint leads_pkey PRIMARY KEY (id);
alter table public.quotations add constraint quotations_pkey PRIMARY KEY (id);
alter table public.quotations add constraint quotations_quotation_number_key UNIQUE (quotation_number);
alter table public.quotation_items add constraint quotation_items_pkey PRIMARY KEY (id);
alter table public.sales_orders add constraint sales_orders_pkey PRIMARY KEY (id);
alter table public.sales_orders add constraint sales_orders_so_number_key UNIQUE (so_number);
alter table public.sales_order_items add constraint sales_order_items_pkey PRIMARY KEY (id);
alter table public.invoices add constraint invoices_pkey PRIMARY KEY (id);
alter table public.invoices add constraint invoices_invoice_number_key UNIQUE (invoice_number);
alter table public.payments add constraint payments_pkey PRIMARY KEY (id);
alter table public.purchase_orders add constraint purchase_orders_project_needs_so CHECK (((kind <> 'project'::po_kind) OR (sales_order_id IS NOT NULL)));
alter table public.purchase_orders add constraint purchase_orders_pkey PRIMARY KEY (id);
alter table public.purchase_orders add constraint purchase_orders_po_number_key UNIQUE (po_number);
alter table public.purchase_order_items add constraint purchase_order_items_pkey PRIMARY KEY (id);
alter table public.work_orders add constraint work_orders_pkey PRIMARY KEY (id);
alter table public.work_orders add constraint work_orders_wo_number_key UNIQUE (wo_number);
alter table public.wo_material_usage add constraint wo_material_usage_pkey PRIMARY KEY (id);
alter table public.app_settings add constraint app_settings_pkey PRIMARY KEY (key);
alter table private.doc_counters add constraint doc_counters_pkey PRIMARY KEY (prefix, period);
alter table public.wo_stage_logs add constraint wo_stage_logs_pkey PRIMARY KEY (id);
alter table public.stock_adjustments add constraint stock_adjustments_pkey PRIMARY KEY (id);
alter table public.journal_entries add constraint journal_entries_pkey PRIMARY KEY (id);
alter table public.journal_lines add constraint journal_lines_credit_check CHECK ((credit >= (0)::numeric));
alter table public.journal_lines add constraint journal_lines_debit_check CHECK ((debit >= (0)::numeric));
alter table public.journal_lines add constraint journal_lines_pkey PRIMARY KEY (id);
alter table public.so_stock_issues add constraint so_stock_issues_pkey PRIMARY KEY (id);
alter table public.production_staff add constraint production_staff_daily_capacity_check CHECK ((daily_capacity >= (0)::numeric));
alter table public.production_staff add constraint production_staff_pkey PRIMARY KEY (id);
alter table public.company_profile add constraint company_profile_id_check CHECK (id);
alter table public.company_profile add constraint company_profile_pkey PRIMARY KEY (id);
alter table public.staff_product_capacity add constraint staff_product_capacity_daily_capacity_check CHECK ((daily_capacity >= (0)::numeric));
alter table public.staff_product_capacity add constraint staff_product_capacity_pkey PRIMARY KEY (staff_id, product_id);
alter table public.work_order_staff add constraint work_order_staff_pkey PRIMARY KEY (work_order_id, staff_id);
alter table public.workflow_stages add constraint workflow_stages_key_check CHECK ((key ~ '^[a-z0-9_]+$'::text));
alter table public.workflow_stages add constraint workflow_stages_kind_check CHECK ((kind = ANY (ARRAY['lead'::text, 'wo'::text])));
alter table public.workflow_stages add constraint workflow_stages_label_check CHECK ((length(TRIM(BOTH FROM label)) > 0));
alter table public.workflow_stages add constraint workflow_stages_progress_check CHECK (((progress IS NULL) OR ((progress >= 0) AND (progress <= 100))));
alter table public.workflow_stages add constraint workflow_stages_sla_days_check CHECK (((sla_days IS NULL) OR (sla_days >= 0)));
alter table public.workflow_stages add constraint workflow_stages_pkey PRIMARY KEY (kind, key);
alter table public.lead_activities add constraint lead_activities_kind_check CHECK ((kind = ANY (ARRAY['catatan'::text, 'telepon'::text, 'whatsapp'::text, 'email'::text, 'meeting'::text, 'kunjungan'::text, 'quotation'::text, 'tahap'::text, 'sistem'::text])));
alter table public.lead_activities add constraint lead_activities_note_check CHECK ((length(TRIM(BOTH FROM note)) > 0));
alter table public.lead_activities add constraint lead_activities_pkey PRIMARY KEY (id);
alter table public.audit_log add constraint audit_log_action_check CHECK ((action = ANY (ARRAY['insert'::text, 'update'::text, 'delete'::text, 'login'::text, 'logout'::text])));
alter table public.audit_log add constraint audit_log_pkey PRIMARY KEY (id);
alter table public.account_requests add constraint account_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));
alter table public.account_requests add constraint account_requests_pkey PRIMARY KEY (id);
alter table public.account_requests add constraint account_requests_auth_user_id_key UNIQUE (auth_user_id);
alter table public.cash_transactions add constraint cash_transactions_amount_check CHECK ((amount > (0)::numeric));
alter table public.cash_transactions add constraint cash_transactions_direction_check CHECK ((direction = ANY (ARRAY['in'::text, 'out'::text])));
alter table public.cash_transactions add constraint cash_transactions_pkey PRIMARY KEY (id);
alter table public.cash_transactions add constraint cash_transactions_trx_number_key UNIQUE (trx_number);
alter table public.purchase_payments add constraint purchase_payments_amount_check CHECK ((amount > (0)::numeric));
alter table public.purchase_payments add constraint purchase_payments_pkey PRIMARY KEY (id);
alter table public.cash_account_lines add constraint cash_account_lines_amount_check CHECK ((amount > (0)::numeric));
alter table public.cash_account_lines add constraint cash_account_lines_pkey PRIMARY KEY (id);
alter table public.chart_of_accounts add constraint chart_of_accounts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES chart_of_accounts(id);
alter table public.bank_accounts add constraint bank_accounts_coa_id_fkey FOREIGN KEY (coa_id) REFERENCES chart_of_accounts(id);
alter table public.leads add constraint leads_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id);
alter table public.leads add constraint leads_sales_id_fkey FOREIGN KEY (sales_id) REFERENCES app_users(id);
alter table public.leads add constraint leads_stage_fk FOREIGN KEY (stage_kind, stage) REFERENCES workflow_stages(kind, key);
alter table public.quotations add constraint quotations_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id);
alter table public.quotations add constraint quotations_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id);
alter table public.quotations add constraint quotations_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES quotations(id) ON DELETE SET NULL;
alter table public.quotation_items add constraint quotation_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.quotation_items add constraint quotation_items_quotation_id_fkey FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;
alter table public.sales_orders add constraint sales_orders_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id);
alter table public.sales_orders add constraint sales_orders_delivered_by_fkey FOREIGN KEY (delivered_by) REFERENCES app_users(id);
alter table public.sales_orders add constraint sales_orders_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id);
alter table public.sales_orders add constraint sales_orders_quotation_id_fkey FOREIGN KEY (quotation_id) REFERENCES quotations(id);
alter table public.sales_order_items add constraint sales_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.sales_order_items add constraint sales_order_items_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id) ON DELETE CASCADE;
alter table public.invoices add constraint invoices_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id);
alter table public.payments add constraint payments_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id);
alter table public.payments add constraint payments_cash_transaction_id_fkey FOREIGN KEY (cash_transaction_id) REFERENCES cash_transactions(id);
alter table public.payments add constraint payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id);
alter table public.payments add constraint payments_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES app_users(id);
alter table public.purchase_orders add constraint purchase_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id);
alter table public.purchase_orders add constraint purchase_orders_paid_bank_account_id_fkey FOREIGN KEY (paid_bank_account_id) REFERENCES bank_accounts(id);
alter table public.purchase_orders add constraint purchase_orders_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id);
alter table public.purchase_orders add constraint purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES contacts(id);
alter table public.purchase_order_items add constraint purchase_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.purchase_order_items add constraint purchase_order_items_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE;
alter table public.work_orders add constraint work_orders_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES app_users(id);
alter table public.work_orders add constraint work_orders_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id);
alter table public.work_orders add constraint work_orders_stage_fk FOREIGN KEY (stage_kind, stage) REFERENCES workflow_stages(kind, key);
alter table public.wo_material_usage add constraint wo_material_usage_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.wo_material_usage add constraint wo_material_usage_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE;
alter table public.wo_stage_logs add constraint wo_stage_logs_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES app_users(id);
alter table public.wo_stage_logs add constraint wo_stage_logs_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE;
alter table public.stock_adjustments add constraint stock_adjustments_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.stock_adjustments add constraint stock_adjustments_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES app_users(id);
alter table public.journal_entries add constraint journal_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id);
alter table public.journal_lines add constraint journal_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id);
alter table public.journal_lines add constraint journal_lines_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE;
alter table public.so_stock_issues add constraint so_stock_issues_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id);
alter table public.so_stock_issues add constraint so_stock_issues_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id) ON DELETE CASCADE;
alter table public.staff_product_capacity add constraint staff_product_capacity_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.staff_product_capacity add constraint staff_product_capacity_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES production_staff(id) ON DELETE CASCADE;
alter table public.work_order_staff add constraint work_order_staff_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES production_staff(id) ON DELETE CASCADE;
alter table public.work_order_staff add constraint work_order_staff_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE;
alter table public.lead_activities add constraint lead_activities_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;
alter table public.lead_activities add constraint lead_activities_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE;
alter table public.audit_log add constraint audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE SET NULL;
alter table public.account_requests add constraint account_requests_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.account_requests add constraint account_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES app_users(id) ON DELETE SET NULL;
alter table public.cash_transactions add constraint cash_transactions_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id);
alter table public.cash_transactions add constraint cash_transactions_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
alter table public.cash_transactions add constraint cash_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id);
alter table public.purchase_payments add constraint purchase_payments_cash_transaction_id_fkey FOREIGN KEY (cash_transaction_id) REFERENCES cash_transactions(id);
alter table public.purchase_payments add constraint purchase_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id);
alter table public.purchase_payments add constraint purchase_payments_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id);
alter table public.cash_account_lines add constraint cash_account_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id);
alter table public.cash_account_lines add constraint cash_account_lines_cash_transaction_id_fkey FOREIGN KEY (cash_transaction_id) REFERENCES cash_transactions(id);
alter table public.cash_account_lines add constraint cash_account_lines_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_users(id);

-- ============ indexes ============
CREATE INDEX idx_so_contact ON public.sales_orders USING btree (contact_id);
CREATE INDEX idx_invoices_so ON public.invoices USING btree (sales_order_id);
CREATE UNIQUE INDEX invoices_one_per_type_per_so ON public.invoices USING btree (sales_order_id, invoice_type);
CREATE INDEX wo_stage_logs_wo_idx ON public.wo_stage_logs USING btree (work_order_id);
CREATE INDEX wo_material_usage_wo_idx ON public.wo_material_usage USING btree (work_order_id);
CREATE INDEX work_orders_so_idx ON public.work_orders USING btree (sales_order_id);
CREATE INDEX stock_adjustments_product_idx ON public.stock_adjustments USING btree (product_id);
CREATE INDEX journal_entries_source_idx ON public.journal_entries USING btree (source_type, source_id);
CREATE INDEX journal_entries_date_idx ON public.journal_entries USING btree (entry_date);
CREATE INDEX journal_lines_entry_idx ON public.journal_lines USING btree (entry_id);
CREATE INDEX journal_lines_account_idx ON public.journal_lines USING btree (account_id);
CREATE INDEX quotations_parent_id_idx ON public.quotations USING btree (parent_id);
CREATE INDEX purchase_orders_sales_order_id_idx ON public.purchase_orders USING btree (sales_order_id);
CREATE INDEX purchase_orders_supplier_id_idx ON public.purchase_orders USING btree (supplier_id);
CREATE INDEX purchase_order_items_po_idx ON public.purchase_order_items USING btree (purchase_order_id);
CREATE INDEX purchase_order_items_product_idx ON public.purchase_order_items USING btree (product_id);
CREATE INDEX so_stock_issues_so_idx ON public.so_stock_issues USING btree (sales_order_id);
CREATE INDEX so_stock_issues_product_idx ON public.so_stock_issues USING btree (product_id);
CREATE INDEX staff_product_capacity_product_idx ON public.staff_product_capacity USING btree (product_id);
CREATE INDEX work_order_staff_staff_id_idx ON public.work_order_staff USING btree (staff_id);
CREATE INDEX idx_leads_stage ON public.leads USING btree (stage);
CREATE INDEX idx_leads_last_activity ON public.leads USING btree (last_activity_at);
CREATE INDEX idx_lead_activities_lead ON public.lead_activities USING btree (lead_id, created_at DESC);
CREATE INDEX idx_lead_activities_created_by ON public.lead_activities USING btree (created_by);
CREATE INDEX idx_audit_log_at ON public.audit_log USING btree (at DESC);
CREATE INDEX idx_audit_log_record ON public.audit_log USING btree (table_name, record_id);
CREATE INDEX cash_transactions_date_idx ON public.cash_transactions USING btree (trx_date);
CREATE INDEX cash_transactions_contact_idx ON public.cash_transactions USING btree (contact_id);
CREATE INDEX cash_transactions_bank_idx ON public.cash_transactions USING btree (bank_account_id);
CREATE INDEX payments_cash_transaction_idx ON public.payments USING btree (cash_transaction_id);
CREATE INDEX purchase_payments_po_idx ON public.purchase_payments USING btree (purchase_order_id);
CREATE INDEX purchase_payments_trx_idx ON public.purchase_payments USING btree (cash_transaction_id);
CREATE INDEX cash_account_lines_trx_idx ON public.cash_account_lines USING btree (cash_transaction_id);
CREATE INDEX cash_account_lines_account_idx ON public.cash_account_lines USING btree (account_id);
CREATE INDEX cash_transactions_transfer_idx ON public.cash_transactions USING btree (transfer_id);

-- ============ views ============
create view public.v_sales_order_hpp with (security_invoker=true) as
 SELECT so.id AS sales_order_id,
    so.so_number,
    COALESCE(m.cost, (0)::numeric) AS material_cost,
    COALESCE(po.cost, (0)::numeric) AS maklun_cost,
    COALESCE(g.cost, (0)::numeric) AS goods_cost,
    ((COALESCE(m.cost, (0)::numeric) + COALESCE(po.cost, (0)::numeric)) + COALESCE(g.cost, (0)::numeric)) AS total_hpp,
    COALESCE(po.open_count, (0)::bigint) AS po_open
   FROM (((sales_orders so
     LEFT JOIN ( SELECT wo.sales_order_id,
            sum(u.line_cost) AS cost
           FROM (work_orders wo
             JOIN wo_material_usage u ON ((u.work_order_id = wo.id)))
          GROUP BY wo.sales_order_id) m ON ((m.sales_order_id = so.id)))
     LEFT JOIN ( SELECT purchase_orders.sales_order_id,
            sum(purchase_orders.total) FILTER (WHERE (purchase_orders.status <> 'cancelled'::po_status)) AS cost,
            count(*) FILTER (WHERE (purchase_orders.status = ANY (ARRAY['draft'::po_status, 'ordered'::po_status]))) AS open_count
           FROM purchase_orders
          WHERE (purchase_orders.kind = 'project'::po_kind)
          GROUP BY purchase_orders.sales_order_id) po ON ((po.sales_order_id = so.id)))
     LEFT JOIN ( SELECT so_stock_issues.sales_order_id,
            sum(so_stock_issues.line_cost) AS cost
           FROM so_stock_issues
          GROUP BY so_stock_issues.sales_order_id) g ON ((g.sales_order_id = so.id)));
create view public.v_cash_transactions with (security_invoker=true) as
 SELECT t.id,
    t.trx_number,
    t.direction,
    t.bank_account_id,
    t.contact_id,
    t.trx_date,
    t.amount,
    t.reference,
    t.description,
    t.created_by,
    t.created_at,
    t.updated_at,
    t.transfer_id,
    t.transfer_auto,
    COALESCE(a.allocated, (0)::numeric) AS allocated,
    (t.amount - COALESCE(a.allocated, (0)::numeric)) AS remaining,
    COALESCE(a.n, (0)::bigint) AS allocation_count
   FROM (cash_transactions t
     LEFT JOIN LATERAL ( SELECT sum(x.amount) AS allocated,
            count(*) AS n
           FROM ( SELECT p.amount
                   FROM payments p
                  WHERE (p.cash_transaction_id = t.id)
                UNION ALL
                 SELECT q.amount
                   FROM purchase_payments q
                  WHERE (q.cash_transaction_id = t.id)
                UNION ALL
                 SELECT l.amount
                   FROM cash_account_lines l
                  WHERE (l.cash_transaction_id = t.id)) x) a ON (true));

-- ============ triggers ============
CREATE TRIGGER on_auth_user_created_request AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.on_auth_user_created();
CREATE TRIGGER trg_app_users_audit AFTER INSERT OR DELETE OR UPDATE ON public.app_users FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_app_users_guard BEFORE DELETE OR UPDATE ON public.app_users FOR EACH ROW EXECUTE FUNCTION private.app_users_guard();
CREATE TRIGGER trg_contacts_audit AFTER INSERT OR DELETE OR UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_products_audit AFTER INSERT OR DELETE OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_chart_of_accounts_audit AFTER INSERT OR DELETE OR UPDATE ON public.chart_of_accounts FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_bank_accounts_audit AFTER INSERT OR DELETE OR UPDATE ON public.bank_accounts FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_bank_accounts_coa BEFORE INSERT ON public.bank_accounts FOR EACH ROW EXECUTE FUNCTION private.bank_account_coa();
CREATE TRIGGER trg_leads_after AFTER INSERT OR UPDATE OF stage ON public.leads FOR EACH ROW EXECUTE FUNCTION private.leads_after();
CREATE TRIGGER trg_leads_audit AFTER INSERT OR DELETE OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_leads_before BEFORE INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.leads_before();
CREATE TRIGGER trg_quotations_audit AFTER INSERT OR DELETE OR UPDATE ON public.quotations FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_quotations_number BEFORE INSERT ON public.quotations FOR EACH ROW EXECUTE FUNCTION private.assign_doc_number();
CREATE TRIGGER trg_quotations_total BEFORE INSERT OR UPDATE ON public.quotations FOR EACH ROW EXECUTE FUNCTION private.set_header_total();
CREATE TRIGGER trg_quotation_items_line_total BEFORE INSERT OR UPDATE ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION private.set_line_total();
CREATE TRIGGER trg_quotation_items_parent AFTER INSERT OR DELETE OR UPDATE ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION private.recompute_parent_total();
CREATE TRIGGER trg_sales_orders_audit AFTER INSERT OR DELETE OR UPDATE ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_sales_orders_dp_invoice AFTER INSERT OR UPDATE ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.sync_dp_invoice();
CREATE TRIGGER trg_sales_orders_gl AFTER UPDATE ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.gl_sales_order();
CREATE TRIGGER trg_sales_orders_guard_reconcile BEFORE INSERT OR UPDATE ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.guard_reconcile_columns();
CREATE TRIGGER trg_sales_orders_number BEFORE INSERT ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.assign_doc_number();
CREATE TRIGGER trg_sales_orders_total BEFORE INSERT OR UPDATE ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION private.set_header_total();
CREATE TRIGGER trg_sales_order_items_line_total BEFORE INSERT OR UPDATE ON public.sales_order_items FOR EACH ROW EXECUTE FUNCTION private.set_line_total();
CREATE TRIGGER trg_sales_order_items_parent AFTER INSERT OR DELETE OR UPDATE ON public.sales_order_items FOR EACH ROW EXECUTE FUNCTION private.recompute_parent_total();
CREATE TRIGGER trg_invoices_audit AFTER INSERT OR DELETE OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_invoices_gl AFTER INSERT OR DELETE OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.gl_invoice();
CREATE TRIGGER trg_invoices_guard_reconcile BEFORE INSERT OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.guard_reconcile_columns();
CREATE TRIGGER trg_invoices_number BEFORE INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.assign_doc_number();
CREATE TRIGGER trg_invoices_sync_dp AFTER INSERT OR UPDATE OF status ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.sync_dp_reconciled();
CREATE TRIGGER trg_payments_audit AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_payments_before BEFORE INSERT OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.payments_before();
CREATE TRIGGER trg_payments_gl AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.gl_payment();
CREATE TRIGGER trg_payments_sync_invoice AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_from_payments();
CREATE TRIGGER trg_purchase_orders_after AFTER INSERT OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION private.po_after();
CREATE TRIGGER trg_purchase_orders_audit AFTER INSERT OR DELETE OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_purchase_orders_before BEFORE INSERT OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION private.po_before();
CREATE TRIGGER trg_purchase_orders_number BEFORE INSERT ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION private.assign_doc_number();
CREATE TRIGGER trg_purchase_orders_require_dp BEFORE INSERT OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION private.gate_project_po();
CREATE TRIGGER trg_po_items_header AFTER INSERT OR DELETE OR UPDATE ON public.purchase_order_items FOR EACH ROW EXECUTE FUNCTION private.po_header_total();
CREATE TRIGGER trg_po_items_total BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_order_items FOR EACH ROW EXECUTE FUNCTION private.po_item_total();
CREATE TRIGGER trg_work_orders_audit AFTER INSERT OR DELETE OR UPDATE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_work_orders_log_stage AFTER INSERT OR UPDATE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION private.wo_log_stage();
CREATE TRIGGER trg_work_orders_number BEFORE INSERT ON public.work_orders FOR EACH ROW EXECUTE FUNCTION private.assign_doc_number();
CREATE TRIGGER trg_work_orders_require_dp BEFORE INSERT OR UPDATE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION private.gate_work_order();
CREATE TRIGGER trg_work_orders_stage_ts BEFORE INSERT OR UPDATE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION private.wo_stage_timestamps();
CREATE TRIGGER trg_wo_material_usage_gl AFTER INSERT OR DELETE OR UPDATE ON public.wo_material_usage FOR EACH ROW EXECUTE FUNCTION private.gl_material_usage();
CREATE TRIGGER trg_wo_usage_cost BEFORE INSERT OR UPDATE ON public.wo_material_usage FOR EACH ROW EXECUTE FUNCTION private.wo_usage_cost();
CREATE TRIGGER trg_wo_usage_stock AFTER INSERT OR DELETE OR UPDATE ON public.wo_material_usage FOR EACH ROW EXECUTE FUNCTION private.wo_usage_stock();
CREATE TRIGGER trg_app_settings_audit AFTER INSERT OR DELETE OR UPDATE ON public.app_settings FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_stock_adjustments_apply AFTER INSERT ON public.stock_adjustments FOR EACH ROW EXECUTE FUNCTION private.stock_adjustment_apply();
CREATE TRIGGER trg_stock_adjustments_audit AFTER INSERT OR DELETE OR UPDATE ON public.stock_adjustments FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_stock_adjustments_gl AFTER INSERT OR DELETE ON public.stock_adjustments FOR EACH ROW EXECUTE FUNCTION private.gl_stock_adjustment();
CREATE TRIGGER trg_journal_entries_audit AFTER INSERT OR DELETE OR UPDATE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_production_staff_audit AFTER INSERT OR DELETE OR UPDATE ON public.production_staff FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_company_profile_audit AFTER INSERT OR DELETE OR UPDATE ON public.company_profile FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_workflow_stages_audit AFTER INSERT OR DELETE OR UPDATE ON public.workflow_stages FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_workflow_stages_guard BEFORE INSERT OR DELETE OR UPDATE ON public.workflow_stages FOR EACH ROW EXECUTE FUNCTION private.workflow_stages_guard();
CREATE TRIGGER trg_lead_activities_after AFTER INSERT ON public.lead_activities FOR EACH ROW EXECUTE FUNCTION private.lead_activity_after();
CREATE TRIGGER trg_cash_transactions_after AFTER INSERT OR DELETE OR UPDATE ON public.cash_transactions FOR EACH ROW EXECUTE FUNCTION private.cash_trx_after();
CREATE TRIGGER trg_cash_transactions_audit AFTER INSERT OR DELETE OR UPDATE ON public.cash_transactions FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_cash_transactions_before BEFORE INSERT OR DELETE OR UPDATE ON public.cash_transactions FOR EACH ROW EXECUTE FUNCTION private.cash_trx_before();
CREATE TRIGGER trg_purchase_payments_after AFTER INSERT OR DELETE OR UPDATE ON public.purchase_payments FOR EACH ROW EXECUTE FUNCTION private.purchase_payments_after();
CREATE TRIGGER trg_purchase_payments_audit AFTER INSERT OR DELETE OR UPDATE ON public.purchase_payments FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_purchase_payments_before BEFORE INSERT OR UPDATE ON public.purchase_payments FOR EACH ROW EXECUTE FUNCTION private.purchase_payments_before();
CREATE TRIGGER trg_cash_account_lines_after AFTER INSERT OR DELETE OR UPDATE ON public.cash_account_lines FOR EACH ROW EXECUTE FUNCTION private.cash_account_lines_after();
CREATE TRIGGER trg_cash_account_lines_audit AFTER INSERT OR DELETE OR UPDATE ON public.cash_account_lines FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER trg_cash_account_lines_before BEFORE INSERT OR UPDATE ON public.cash_account_lines FOR EACH ROW EXECUTE FUNCTION private.cash_account_lines_before();

-- ============ row level security ============
alter table public.app_users enable row level security;
alter table public.contacts enable row level security;
alter table public.products enable row level security;
alter table public.chart_of_accounts enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.leads enable row level security;
alter table public.quotations enable row level security;
alter table public.quotation_items enable row level security;
alter table public.sales_orders enable row level security;
alter table public.sales_order_items enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.work_orders enable row level security;
alter table public.wo_material_usage enable row level security;
alter table public.app_settings enable row level security;
alter table public.wo_stage_logs enable row level security;
alter table public.stock_adjustments enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
alter table public.so_stock_issues enable row level security;
alter table public.production_staff enable row level security;
alter table public.company_profile enable row level security;
alter table public.staff_product_capacity enable row level security;
alter table public.work_order_staff enable row level security;
alter table public.workflow_stages enable row level security;
alter table public.lead_activities enable row level security;
alter table public.audit_log enable row level security;
alter table public.account_requests enable row level security;
alter table public.cash_transactions enable row level security;
alter table public.purchase_payments enable row level security;
alter table public.cash_account_lines enable row level security;
create policy "account_requests_owner" on public.account_requests as permissive for select to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "app_settings_owner_all" on public.app_settings as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "app_settings_select_active_users" on public.app_settings as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "app_users_owner_all" on public.app_users as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "app_users_select_active_users" on public.app_users as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "app_users_select_self" on public.app_users as permissive for select to authenticated
  using ((auth_user_id = ( SELECT auth.uid() AS uid)));
create policy "audit_log_select" on public.audit_log as permissive for select to authenticated
  using ((( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role) OR (user_id = ( SELECT private.current_app_user() AS current_app_user))));
create policy "bank_accounts_owner_all" on public.bank_accounts as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "bank_accounts_select_active_users" on public.bank_accounts as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "cash_account_lines_owner_all" on public.cash_account_lines as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "cash_account_lines_select_active_users" on public.cash_account_lines as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "cash_transactions_owner_all" on public.cash_transactions as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "cash_transactions_select_active_users" on public.cash_transactions as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "chart_of_accounts_owner_all" on public.chart_of_accounts as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "chart_of_accounts_select_active_users" on public.chart_of_accounts as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "company_profile_owner_update" on public.company_profile as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "company_profile_select" on public.company_profile as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "contacts_owner_all" on public.contacts as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "contacts_sales_insert" on public.contacts as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "contacts_sales_update" on public.contacts as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "contacts_select_active_users" on public.contacts as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "invoices_owner_all" on public.invoices as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "invoices_sales_insert" on public.invoices as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "invoices_sales_update" on public.invoices as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "invoices_select_active_users" on public.invoices as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "journal_entries_owner_all" on public.journal_entries as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "journal_lines_owner_all" on public.journal_lines as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "lead_activities_delete" on public.lead_activities as permissive for delete to authenticated
  using (((NOT is_system) AND (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role) OR (created_by = ( SELECT private.current_app_user() AS current_app_user)))));
create policy "lead_activities_insert" on public.lead_activities as permissive for insert to authenticated
  with check ((( SELECT private.has_role(ARRAY['owner'::user_role, 'sales'::user_role]) AS has_role) AND (NOT is_system)));
create policy "lead_activities_select" on public.lead_activities as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "lead_activities_update" on public.lead_activities as permissive for update to authenticated
  using (((NOT is_system) AND (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role) OR (created_by = ( SELECT private.current_app_user() AS current_app_user)))))
  with check ((NOT is_system));
create policy "leads_owner_all" on public.leads as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "leads_sales_insert" on public.leads as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "leads_sales_update" on public.leads as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "leads_select_active_users" on public.leads as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "payments_owner_all" on public.payments as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "payments_select_active_users" on public.payments as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "production_staff_select" on public.production_staff as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "production_staff_write" on public.production_staff as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role));
create policy "products_owner_all" on public.products as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "products_production_insert" on public.products as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "products_production_update" on public.products as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "products_select_active_users" on public.products as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "purchase_order_items_owner_all" on public.purchase_order_items as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "purchase_order_items_production_delete" on public.purchase_order_items as permissive for delete to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "purchase_order_items_production_insert" on public.purchase_order_items as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "purchase_order_items_production_update" on public.purchase_order_items as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "purchase_order_items_select_active_users" on public.purchase_order_items as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "purchase_orders_owner_all" on public.purchase_orders as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "purchase_orders_production_insert" on public.purchase_orders as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "purchase_orders_production_update" on public.purchase_orders as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "purchase_orders_select_active_users" on public.purchase_orders as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "purchase_payments_owner_all" on public.purchase_payments as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "purchase_payments_select_active_users" on public.purchase_payments as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "quotation_items_owner_all" on public.quotation_items as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "quotation_items_sales_delete" on public.quotation_items as permissive for delete to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "quotation_items_sales_insert" on public.quotation_items as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "quotation_items_sales_update" on public.quotation_items as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "quotation_items_select_active_users" on public.quotation_items as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "quotations_owner_all" on public.quotations as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "quotations_sales_insert" on public.quotations as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "quotations_sales_update" on public.quotations as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "quotations_select_active_users" on public.quotations as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "sales_order_items_owner_all" on public.sales_order_items as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "sales_order_items_sales_delete" on public.sales_order_items as permissive for delete to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "sales_order_items_sales_insert" on public.sales_order_items as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "sales_order_items_sales_update" on public.sales_order_items as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "sales_order_items_select_active_users" on public.sales_order_items as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "sales_orders_owner_all" on public.sales_orders as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "sales_orders_sales_insert" on public.sales_orders as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "sales_orders_sales_update" on public.sales_orders as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['sales'::user_role]) AS has_role));
create policy "sales_orders_select_active_users" on public.sales_orders as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "so_stock_issues_select" on public.so_stock_issues as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "staff_product_capacity_select" on public.staff_product_capacity as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "staff_product_capacity_write" on public.staff_product_capacity as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role));
create policy "stock_adjustments_insert_owner_production" on public.stock_adjustments as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role));
create policy "stock_adjustments_select_active_users" on public.stock_adjustments as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "wo_material_usage_owner_all" on public.wo_material_usage as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "wo_material_usage_production_delete" on public.wo_material_usage as permissive for delete to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "wo_material_usage_production_insert" on public.wo_material_usage as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "wo_material_usage_production_update" on public.wo_material_usage as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "wo_material_usage_select_active_users" on public.wo_material_usage as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "wo_stage_logs_select_active_users" on public.wo_stage_logs as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "work_order_staff_select" on public.work_order_staff as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "work_order_staff_write" on public.work_order_staff as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role, 'production'::user_role]) AS has_role));
create policy "work_orders_owner_all" on public.work_orders as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "work_orders_production_insert" on public.work_orders as permissive for insert to authenticated
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "work_orders_production_update" on public.work_orders as permissive for update to authenticated
  using (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['production'::user_role]) AS has_role));
create policy "work_orders_select_active_users" on public.work_orders as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));
create policy "workflow_stages_owner" on public.workflow_stages as permissive for all to authenticated
  using (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role))
  with check (( SELECT private.has_role(ARRAY['owner'::user_role]) AS has_role));
create policy "workflow_stages_select" on public.workflow_stages as permissive for select to authenticated
  using ((( SELECT private.app_role() AS app_role) IS NOT NULL));

-- ============ grants ============
revoke all on public.app_users from public, anon, authenticated, service_role;
grant all on public.app_users to anon;
grant all on public.app_users to authenticated;
grant all on public.app_users to service_role;
revoke all on public.contacts from public, anon, authenticated, service_role;
grant all on public.contacts to anon;
grant all on public.contacts to authenticated;
grant all on public.contacts to service_role;
revoke all on public.products from public, anon, authenticated, service_role;
grant all on public.products to anon;
grant all on public.products to authenticated;
grant all on public.products to service_role;
revoke all on public.chart_of_accounts from public, anon, authenticated, service_role;
grant all on public.chart_of_accounts to anon;
grant all on public.chart_of_accounts to authenticated;
grant all on public.chart_of_accounts to service_role;
revoke all on public.bank_accounts from public, anon, authenticated, service_role;
grant all on public.bank_accounts to anon;
grant all on public.bank_accounts to authenticated;
grant all on public.bank_accounts to service_role;
revoke all on public.leads from public, anon, authenticated, service_role;
grant all on public.leads to anon;
grant all on public.leads to authenticated;
grant all on public.leads to service_role;
revoke all on public.quotations from public, anon, authenticated, service_role;
grant all on public.quotations to anon;
grant all on public.quotations to authenticated;
grant all on public.quotations to service_role;
revoke all on public.quotation_items from public, anon, authenticated, service_role;
grant all on public.quotation_items to anon;
grant all on public.quotation_items to authenticated;
grant all on public.quotation_items to service_role;
revoke all on public.sales_orders from public, anon, authenticated, service_role;
grant all on public.sales_orders to anon;
grant all on public.sales_orders to authenticated;
grant all on public.sales_orders to service_role;
revoke all on public.sales_order_items from public, anon, authenticated, service_role;
grant all on public.sales_order_items to anon;
grant all on public.sales_order_items to authenticated;
grant all on public.sales_order_items to service_role;
revoke all on public.invoices from public, anon, authenticated, service_role;
grant all on public.invoices to anon;
grant all on public.invoices to authenticated;
grant all on public.invoices to service_role;
revoke all on public.payments from public, anon, authenticated, service_role;
grant all on public.payments to anon;
grant all on public.payments to authenticated;
grant all on public.payments to service_role;
revoke all on public.purchase_orders from public, anon, authenticated, service_role;
grant all on public.purchase_orders to anon;
grant all on public.purchase_orders to authenticated;
grant all on public.purchase_orders to service_role;
revoke all on public.purchase_order_items from public, anon, authenticated, service_role;
grant all on public.purchase_order_items to anon;
grant all on public.purchase_order_items to authenticated;
grant all on public.purchase_order_items to service_role;
revoke all on public.work_orders from public, anon, authenticated, service_role;
grant all on public.work_orders to anon;
grant all on public.work_orders to authenticated;
grant all on public.work_orders to service_role;
revoke all on public.wo_material_usage from public, anon, authenticated, service_role;
grant all on public.wo_material_usage to anon;
grant all on public.wo_material_usage to authenticated;
grant all on public.wo_material_usage to service_role;
revoke all on public.app_settings from public, anon, authenticated, service_role;
grant all on public.app_settings to anon;
grant all on public.app_settings to authenticated;
grant all on public.app_settings to service_role;
revoke all on private.doc_counters from public, anon, authenticated, service_role;
revoke all on public.wo_stage_logs from public, anon, authenticated, service_role;
grant all on public.wo_stage_logs to anon;
grant all on public.wo_stage_logs to authenticated;
grant all on public.wo_stage_logs to service_role;
revoke all on public.stock_adjustments from public, anon, authenticated, service_role;
grant all on public.stock_adjustments to anon;
grant all on public.stock_adjustments to authenticated;
grant all on public.stock_adjustments to service_role;
revoke all on public.journal_entries from public, anon, authenticated, service_role;
grant all on public.journal_entries to anon;
grant all on public.journal_entries to authenticated;
grant all on public.journal_entries to service_role;
revoke all on public.journal_lines from public, anon, authenticated, service_role;
grant all on public.journal_lines to anon;
grant all on public.journal_lines to authenticated;
grant all on public.journal_lines to service_role;
revoke all on public.so_stock_issues from public, anon, authenticated, service_role;
grant all on public.so_stock_issues to anon;
grant all on public.so_stock_issues to authenticated;
grant all on public.so_stock_issues to service_role;
revoke all on public.production_staff from public, anon, authenticated, service_role;
grant all on public.production_staff to anon;
grant all on public.production_staff to authenticated;
grant all on public.production_staff to service_role;
revoke all on public.company_profile from public, anon, authenticated, service_role;
grant all on public.company_profile to anon;
grant all on public.company_profile to authenticated;
grant all on public.company_profile to service_role;
revoke all on public.staff_product_capacity from public, anon, authenticated, service_role;
grant all on public.staff_product_capacity to anon;
grant all on public.staff_product_capacity to authenticated;
grant all on public.staff_product_capacity to service_role;
revoke all on public.work_order_staff from public, anon, authenticated, service_role;
grant all on public.work_order_staff to anon;
grant all on public.work_order_staff to authenticated;
grant all on public.work_order_staff to service_role;
revoke all on public.workflow_stages from public, anon, authenticated, service_role;
grant all on public.workflow_stages to anon;
grant all on public.workflow_stages to authenticated;
grant all on public.workflow_stages to service_role;
revoke all on public.lead_activities from public, anon, authenticated, service_role;
grant all on public.lead_activities to anon;
grant all on public.lead_activities to authenticated;
grant all on public.lead_activities to service_role;
revoke all on public.audit_log from public, anon, authenticated, service_role;
grant all on public.audit_log to anon;
grant all on public.audit_log to authenticated;
grant all on public.audit_log to service_role;
revoke all on public.account_requests from public, anon, authenticated, service_role;
grant all on public.account_requests to anon;
grant all on public.account_requests to authenticated;
grant all on public.account_requests to service_role;
revoke all on public.cash_transactions from public, anon, authenticated, service_role;
grant all on public.cash_transactions to anon;
grant all on public.cash_transactions to authenticated;
grant all on public.cash_transactions to service_role;
revoke all on public.purchase_payments from public, anon, authenticated, service_role;
grant all on public.purchase_payments to anon;
grant all on public.purchase_payments to authenticated;
grant all on public.purchase_payments to service_role;
revoke all on public.cash_account_lines from public, anon, authenticated, service_role;
grant all on public.cash_account_lines to anon;
grant all on public.cash_account_lines to authenticated;
grant all on public.cash_account_lines to service_role;
revoke all on public.v_sales_order_hpp from public, anon, authenticated, service_role;
grant all on public.v_sales_order_hpp to anon;
grant all on public.v_sales_order_hpp to authenticated;
grant all on public.v_sales_order_hpp to service_role;
revoke all on public.v_cash_transactions from public, anon, authenticated, service_role;
grant all on public.v_cash_transactions to anon;
grant all on public.v_cash_transactions to authenticated;
grant all on public.v_cash_transactions to service_role;
revoke all on function private.app_role() from public, anon, authenticated, service_role;
grant all on function private.app_role() to authenticated;
revoke all on function private.has_role(user_role[]) from public, anon, authenticated, service_role;
grant all on function private.has_role(user_role[]) to authenticated;
revoke all on function private.guard_reconcile_columns() from public, anon, authenticated, service_role;
revoke all on function private.sync_invoice_from_payments() from public, anon, authenticated, service_role;
revoke all on function private.sync_dp_reconciled() from public, anon, authenticated, service_role;
revoke all on function private.require_dp_paid(uuid) from public, anon, authenticated, service_role;
revoke all on function private.gate_work_order() from public, anon, authenticated, service_role;
revoke all on function private.gate_project_po() from public, anon, authenticated, service_role;
revoke all on function private.next_doc_number(text) from public, anon, authenticated, service_role;
revoke all on function private.assign_doc_number() from public, anon, authenticated, service_role;
revoke all on function private.set_line_total() from public, anon, authenticated, service_role;
revoke all on function private.set_header_total() from public, anon, authenticated, service_role;
revoke all on function private.recompute_parent_total() from public, anon, authenticated, service_role;
revoke all on function private.sync_dp_invoice() from public, anon, authenticated, service_role;
revoke all on function create_so_from_quotation(uuid,date,text) from public, anon, authenticated, service_role;
grant all on function create_so_from_quotation(uuid,date,text) to authenticated;
grant all on function create_so_from_quotation(uuid,date,text) to service_role;
revoke all on function private.wo_stage_timestamps() from public, anon, authenticated, service_role;
revoke all on function private.wo_log_stage() from public, anon, authenticated, service_role;
revoke all on function private.wo_usage_cost() from public, anon, authenticated, service_role;
revoke all on function private.move_stock(uuid,numeric) from public, anon, authenticated, service_role;
revoke all on function private.wo_usage_stock() from public, anon, authenticated, service_role;
revoke all on function private.stock_adjustment_apply() from public, anon, authenticated, service_role;
revoke all on function private.coa(text) from public, anon, authenticated, service_role;
revoke all on function private.bank_account_coa() from public, anon, authenticated, service_role;
revoke all on function private.post_journal(text,uuid,date,text,uuid,uuid,numeric) from public, anon, authenticated, service_role;
revoke all on function private.unpost_journal(text,uuid) from public, anon, authenticated, service_role;
revoke all on function private.cash_coa(uuid) from public, anon, authenticated, service_role;
revoke all on function private.gl_invoice() from public, anon, authenticated, service_role;
revoke all on function private.gl_payment() from public, anon, authenticated, service_role;
revoke all on function private.gl_material_usage() from public, anon, authenticated, service_role;
revoke all on function private.gl_stock_adjustment() from public, anon, authenticated, service_role;
revoke all on function create_manual_journal(date,text,jsonb) from public, anon, authenticated, service_role;
grant all on function create_manual_journal(date,text,jsonb) to authenticated;
grant all on function create_manual_journal(date,text,jsonb) to service_role;
revoke all on function account_balances(date,date) from public, anon, authenticated, service_role;
grant all on function account_balances(date,date) to authenticated;
grant all on function account_balances(date,date) to service_role;
revoke all on function monthly_profit(integer) from public, anon, authenticated, service_role;
grant all on function monthly_profit(integer) to authenticated;
grant all on function monthly_profit(integer) to service_role;
revoke all on function revise_quotation(uuid) from public, anon, authenticated, service_role;
grant all on function revise_quotation(uuid) to authenticated;
grant all on function revise_quotation(uuid) to service_role;
revoke all on function private.po_item_total() from public, anon, authenticated, service_role;
revoke all on function private.po_header_total() from public, anon, authenticated, service_role;
revoke all on function private.po_before() from public, anon, authenticated, service_role;
revoke all on function private.po_after() from public, anon, authenticated, service_role;
revoke all on function pay_purchase_order(uuid,uuid,timestamp with time zone) from public, anon, authenticated, service_role;
grant all on function pay_purchase_order(uuid,uuid,timestamp with time zone) to authenticated;
grant all on function pay_purchase_order(uuid,uuid,timestamp with time zone) to service_role;
revoke all on function private.deliver_sales_order(uuid,timestamp with time zone,uuid) from public, anon, authenticated, service_role;
grant all on function private.deliver_sales_order(uuid,timestamp with time zone,uuid) to authenticated;
revoke all on function deliver_sales_order(uuid) from public, anon, authenticated, service_role;
grant all on function deliver_sales_order(uuid) to authenticated;
grant all on function deliver_sales_order(uuid) to service_role;
revoke all on function private.current_app_user() from public, anon, authenticated, service_role;
revoke all on function private.workflow_stages_guard() from public, anon, authenticated, service_role;
revoke all on function private.lead_activity_after() from public, anon, authenticated, service_role;
revoke all on function private.leads_before() from public, anon, authenticated, service_role;
revoke all on function private.leads_after() from public, anon, authenticated, service_role;
revoke all on function private.audit_row() from public, anon, authenticated, service_role;
revoke all on function log_event(text) from public, anon, authenticated, service_role;
grant all on function log_event(text) to authenticated;
grant all on function log_event(text) to service_role;
revoke all on function private.app_users_guard() from public, anon, authenticated, service_role;
revoke all on function update_my_profile(text,text,jsonb) from public, anon, authenticated, service_role;
grant all on function update_my_profile(text,text,jsonb) to authenticated;
grant all on function update_my_profile(text,text,jsonb) to service_role;
revoke all on function admin_users() from public, anon, authenticated, service_role;
grant all on function admin_users() to authenticated;
grant all on function admin_users() to service_role;
revoke all on function registration_open() from public, anon, authenticated, service_role;
grant all on function registration_open() to public;
grant all on function registration_open() to anon;
grant all on function registration_open() to authenticated;
grant all on function registration_open() to service_role;
revoke all on function private.on_auth_user_created() from public, anon, authenticated, service_role;
revoke all on function decide_account_request(uuid,boolean,user_role,text) from public, anon, authenticated, service_role;
grant all on function decide_account_request(uuid,boolean,user_role,text) to authenticated;
grant all on function decide_account_request(uuid,boolean,user_role,text) to service_role;
revoke all on function private.next_doc_number_at(text,date) from public, anon, authenticated, service_role;
revoke all on function private.cash_allocated(uuid) from public, anon, authenticated, service_role;
revoke all on function private.cash_trx_before() from public, anon, authenticated, service_role;
revoke all on function private.cash_trx_after() from public, anon, authenticated, service_role;
revoke all on function private.payments_before() from public, anon, authenticated, service_role;
revoke all on function private.purchase_payments_before() from public, anon, authenticated, service_role;
revoke all on function private.sync_po_paid(uuid) from public, anon, authenticated, service_role;
revoke all on function private.purchase_payments_after() from public, anon, authenticated, service_role;
revoke all on function receive_invoice_payment(uuid,uuid,numeric,timestamp with time zone,text) from public, anon, authenticated, service_role;
grant all on function receive_invoice_payment(uuid,uuid,numeric,timestamp with time zone,text) to public;
grant all on function receive_invoice_payment(uuid,uuid,numeric,timestamp with time zone,text) to anon;
grant all on function receive_invoice_payment(uuid,uuid,numeric,timestamp with time zone,text) to authenticated;
grant all on function receive_invoice_payment(uuid,uuid,numeric,timestamp with time zone,text) to service_role;
revoke all on function private.cash_account_lines_before() from public, anon, authenticated, service_role;
revoke all on function private.cash_account_lines_after() from public, anon, authenticated, service_role;
revoke all on function private.post_invoice_gl(uuid) from public, anon, authenticated, service_role;
revoke all on function private.post_so_revenue(uuid) from public, anon, authenticated, service_role;
revoke all on function private.gl_sales_order() from public, anon, authenticated, service_role;
revoke all on function transfer_between_accounts(uuid,uuid,date,numeric,text) from public, anon, authenticated, service_role;
grant all on function transfer_between_accounts(uuid,uuid,date,numeric,text) to authenticated;
grant all on function transfer_between_accounts(uuid,uuid,date,numeric,text) to service_role;
revoke all on function cancel_transfer(uuid) from public, anon, authenticated, service_role;
grant all on function cancel_transfer(uuid) to authenticated;
grant all on function cancel_transfer(uuid) to service_role;
revoke all on function account_ledger(uuid,date,date) from public, anon, authenticated, service_role;
grant all on function account_ledger(uuid,date,date) to public;
grant all on function account_ledger(uuid,date,date) to authenticated;
grant all on function account_ledger(uuid,date,date) to service_role;
revoke all on function balance_checks() from public, anon, authenticated, service_role;
grant all on function balance_checks() to public;
grant all on function balance_checks() to authenticated;
grant all on function balance_checks() to service_role;
revoke all on function pnl_checks(date,date) from public, anon, authenticated, service_role;
grant all on function pnl_checks(date,date) to public;
grant all on function pnl_checks(date,date) to authenticated;
grant all on function pnl_checks(date,date) to service_role;
revoke all on function private.link_transfer(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function match_transfer(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant all on function match_transfer(uuid,uuid,uuid) to authenticated;
grant all on function match_transfer(uuid,uuid,uuid) to service_role;

-- ============ comments ============
comment on column public.products.daily_capacity is 'Team production capacity for this product, pcs per working day (manufactured products).';

-- ============ setup data ============
insert into public.chart_of_accounts (id, code, name, type, parent_id, is_active, is_system) values
('b7760d1e-8376-4f79-b587-c4eaca498f24','1-1100','Kas Tunai','asset',NULL,true,true),
('c643b2ea-631c-4d7c-b44b-d2731275f769','1-1200','Bank','asset',NULL,true,true),
('db1218b2-414c-4570-890a-a7f8f80da462','1-1201','Bank BCA Operasional','asset','c643b2ea-631c-4d7c-b44b-d2731275f769',true,true),
('0b33030e-6df0-4a0a-9081-81710ff2ee23','1-1202','Bank Mandiri','asset','c643b2ea-631c-4d7c-b44b-d2731275f769',true,true),
('b2b439b6-77c1-4b51-b3ee-890aecc764bb','1-1300','Piutang Usaha','asset',NULL,true,true),
('16e33977-47ee-419b-be6b-d36e8f3e9b42','1-1400','Persediaan Bahan Baku','asset',NULL,true,true),
('693072dc-d64a-46af-bb19-b690cb41c5a0','1-1410','Persediaan Barang Proyek (maklun)','asset',NULL,true,true),
('daff3af3-95a0-49df-a660-7df48dd39057','1-1500','Dana Keluar Belum Dialokasikan','asset',NULL,true,true),
('ad6841a1-a582-4b47-9916-5d6108c41526','1-1900','Dana dalam Perjalanan (Transfer Antar Rekening)','asset',NULL,true,true),
('273cb902-2cc9-44c3-8d7b-aecaaae335ea','1-2100','Peralatan Produksi','asset',NULL,true,false),
('cc769ae1-769f-46df-9a8f-bee8dcedad3d','2-1100','Utang Usaha','liability',NULL,true,true),
('30798dd8-0d25-4f68-ba50-070d31ecc22f','2-1200','Utang Lain-lain','liability',NULL,true,false),
('ab2c04c8-5dab-4338-9287-b43d07535a4f','2-1300','Dana Masuk Belum Dialokasikan','liability',NULL,true,true),
('fa83d2b1-2767-4bcc-9d01-d5294e473909','2-1400','Uang Muka Pelanggan','liability',NULL,true,true),
('cb08fa1b-7ad0-48c2-abd0-0b79d5336526','3-1000','Modal Pemilik','equity',NULL,true,true),
('9885589c-07ba-455d-a54c-adcc69903d5b','3-2000','Prive Pemilik','equity',NULL,true,false),
('6a0b1e9f-fcc5-463e-b646-45d7fe40c699','3-3000','Laba Ditahan','equity',NULL,true,true),
('df17e20d-f5b2-408e-a9ca-2d3c3fa4d60a','4-1000','Pendapatan Penjualan','revenue',NULL,true,true),
('808ce910-95f0-4d64-ac88-8755d4164c44','4-9000','Pendapatan Lain-lain','revenue',NULL,true,false),
('031882b6-16c7-463a-a5fe-68b4ed3a7276','5-1000','HPP Bahan Baku','expense',NULL,true,true),
('97b51377-c0ef-4100-8aaf-20511d58637b','5-2000','HPP Maklun / Pembelian Proyek','expense',NULL,true,false),
('e38ea955-8fa4-4c44-aafc-f41f1d72e375','6-1000','Beban Gaji & Upah','expense',NULL,true,false),
('7511c93a-09c5-48c2-b12a-7eb034f29192','6-2000','Beban Sewa','expense',NULL,true,false),
('fbe64efb-9a99-4f86-b20c-b809e4c283b0','6-3000','Beban Pengiriman & Transport','expense',NULL,true,false),
('4861e0de-4aac-45b9-8a6b-07ccae04f916','6-4000','Beban Pemasaran','expense',NULL,true,false),
('48f09a36-aab4-4da3-8669-1df6e53398bd','6-5000','Beban Listrik, Air & Internet','expense',NULL,true,false),
('63d994bc-ea0f-42ab-a327-eab2ffbea98a','6-6000','Beban Perlengkapan Kantor','expense',NULL,true,false),
('6cc649e2-547f-4561-b20d-b93b2e12ea0b','6-8000','Beban Selisih Persediaan','expense',NULL,true,true),
('af16a6b1-d713-4555-8d60-9c5134c07697','6-9000','Beban Lain-lain','expense',NULL,true,true);

insert into public.workflow_stages (kind, key, label, hint, sort_order, color, sla_days, progress, is_system) values
('lead','new','Lead Baru','Lead masuk, belum dihubungi',10,'abu',1,NULL,true),
('lead','hot_lead_o2jg','Hot Lead','Lead masuk dengan potensi won tinggi',20,'lime-muda',5,NULL,false),
('lead','follow_up','Follow Up','Sudah dihubungi, menunggu kebutuhan / desain',25,'biru-muda',3,NULL,false),
('lead','negotiation','Negosiasi','Quotation dikirim, negosiasi harga',30,'biru',7,NULL,false),
('lead','won','Won','Deal, quotation diterima',90,'lime',NULL,NULL,true),
('lead','lost','Lost','Tidak jadi order',99,'hitam',NULL,NULL,true),
('wo','persiapan','Persiapan','Cek desain, siapkan bahan & PO',10,'abu',NULL,0,true),
('wo','produksi','Produksi','Cetak / sablon / jahit',20,'biru',NULL,40,false),
('wo','finishing','Finishing','Pasang aksesoris, QC, packing',30,'biru-muda',NULL,80,false),
('wo','selesai','Selesai','Siap kirim / diambil',90,'lime',NULL,100,true);

insert into public.app_settings (key, value, description) values
('allow_registration',0,'Pendaftaran akun mandiri dari halaman login: 1 = dibuka (perlu persetujuan Owner), 0 = ditutup'),
('capacity_per_staff',0,'Kapasitas produksi: 0 = per produk (tim), 1 = per orang per produk'),
('dp_due_days',7,'Jatuh tempo invoice DP (hari sejak SO dibuat)'),
('dp_percent',50,'Persentase DP dari total Sales Order'),
('lead_idle_days',3,'Lead terbuka tanpa update lebih dari sekian hari ditandai perlu ditindaklanjuti'),
('pelunasan_due_days',7,'Jatuh tempo invoice pelunasan (hari sejak terbit)'),
('work_days_per_week',6,'Hari kerja produksi per minggu (untuk hitung kapasitas)');

insert into public.company_profile (id, name, tagline, signer_title, quotation_terms, invoice_notes, po_terms) values
(true, 'Pinnacle Event', 'Lanyard, Gelang & Merchandise Event', 'Pinnacle Event',
 E'Harga berlaku 14 hari sejak tanggal penawaran.\nDP 50% dibayar untuk memulai produksi; pelunasan setelah barang dikirim.\nProduksi dimulai setelah DP diterima dan desain disetujui.\nHarga belum termasuk ongkos kirim, kecuali disebutkan lain.',
 E'Mohon cantumkan nomor invoice pada berita transfer.\nKonfirmasi pembayaran dengan mengirim bukti transfer ke admin.',
 E'Mohon cantumkan nomor PO pada surat jalan dan invoice supplier.\nBarang yang tidak sesuai spesifikasi akan dikembalikan.');

insert into public.bank_accounts (name, bank_name, account_number, coa_id) values
('Kas Tunai', NULL, NULL, 'b7760d1e-8376-4f79-b587-c4eaca498f24'),
('BCA Operasional', 'BCA', '5270 8812 34', 'db1218b2-414c-4570-890a-a7f8f80da462'),
('Mandiri', 'Mandiri', '137 00 1928 4455', '0b33030e-6df0-4a0a-9081-81710ff2ee23');

-- Pinnacle master SKU (client sheet "Master SKU", 45 items). Produksi sendiri = lanyard strap based; Jasa = ADD-xxx; the rest is maklun.
insert into public.products (sku, name, product_type, uom, is_stocked) values
  ('LAN001', 'Paket ID Card + Lanyard · Casing akrilik, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN002', 'Paket ID Card + Lanyard · Casing akrilik, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN003', 'Paket ID Card + Lanyard · Casing plastik, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN004', 'Paket ID Card + Lanyard · Casing plastik, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN005', 'ID Card · Casing akrilik', 'maklun', 'pcs', false),
  ('LAN006', 'ID Card · Casing plastik', 'maklun', 'pcs', false),
  ('LAN007', 'ID Card · Tanpa casing', 'maklun', 'pcs', false),
  ('LAN008', 'Tali Lanyard · Lebar 2 cm, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN009', 'Tali Lanyard · Lebar 2 cm, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN010', 'Tali Lanyard · Lebar 2.5 cm, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN011', 'Tali Lanyard · Lebar 2.5 cm, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN012', 'Casing ID Card · Casing akrilik', 'maklun', 'pcs', false),
  ('LAN013', 'Casing ID Card · Casing plastik', 'maklun', 'pcs', false),
  ('TIC001', 'Tiket Gelang Kertas · Dengan laminasi, dengan perforasi', 'maklun', 'pcs', false),
  ('TIC002', 'Tiket Gelang Kertas · Dengan laminasi, tanpa perforasi', 'maklun', 'pcs', false),
  ('TIC003', 'Tiket Gelang Kertas · Tanpa laminasi, dengan perforasi', 'maklun', 'pcs', false),
  ('TIC004', 'Tiket Gelang Kertas · Tanpa laminasi, tanpa perforasi', 'maklun', 'pcs', false),
  ('TIC005', 'Add-on Foil · Foil pada tiket gelang kertas', 'maklun', 'pcs', false),
  ('TIC006', 'Add-on Emboss · Emboss pada tiket gelang kertas', 'maklun', 'pcs', false),
  ('TIC007', 'Add-on QR Code · QR Code pada tiket gelang kertas dan tiket offline', 'maklun', 'pcs', false),
  ('TIC008', 'Tiket Gelang Lanyard · Lebar 1.5 cm, cetak 1 sisi', 'manufactured', 'pcs', false),
  ('TIC009', 'Tiket Gelang Lanyard · Lebar 1.5 cm, cetak 2 sisi', 'manufactured', 'pcs', false),
  ('TIC010', 'Tiket Gelang Lanyard · Lebar 2 cm, cetak 1 sisi', 'manufactured', 'pcs', false),
  ('TIC011', 'Tiket Gelang Lanyard · Lebar 2 cm, cetak 2 sisi', 'manufactured', 'pcs', false),
  ('TIC012', 'Tag PVC QR Code · Tag PVC QR Code untuk tiket gelang lanyard', 'maklun', 'pcs', false),
  ('TIC013', 'Tiket Offline · Cutting standar', 'maklun', 'pcs', false),
  ('TIC014', 'Add-on Cutting Custom · Cutting custom untuk tiket offline', 'maklun', 'pcs', false),
  ('MERCH001', 'Pin Akrilik · 3 × 3 cm', 'maklun', 'pcs', false),
  ('MERCH002', 'Pin Akrilik · 4 × 4 cm', 'maklun', 'pcs', false),
  ('MERCH003', 'Gantungan Kunci Akrilik · 5 × 5 cm', 'maklun', 'pcs', false),
  ('MERCH004', 'Gantungan Kunci Lanyard · Dengan snaphook', 'manufactured', 'pcs', false),
  ('MERCH005', 'Sticker Pack · Die cut, A5', 'maklun', 'pcs', false),
  ('MERCH006', 'Kipas Tangan · Gagang lurus', 'maklun', 'pcs', false),
  ('MERCH007', 'Kipas Tangan · Gagang kerang', 'maklun', 'pcs', false),
  ('PACK001', 'Packaging Flipbook · Standard cutting', 'maklun', 'pcs', false),
  ('PACK002', 'Packaging Flipbook · Laser cutting', 'maklun', 'pcs', false),
  ('PACK003', 'Packaging Passport · Portrait', 'maklun', 'pcs', false),
  ('PACK004', 'Packaging Passport · Landscape', 'maklun', 'pcs', false),
  ('PACK005', 'Packaging Fashion ID · Standard cutting', 'maklun', 'pcs', false),
  ('PACK006', 'Packaging Postcard · Portrait', 'maklun', 'pcs', false),
  ('PACK007', 'Packaging Postcard · Landscape', 'maklun', 'pcs', false),
  ('PACK008', 'Packaging Care Sheet · Standard cutting', 'maklun', 'pcs', false),
  ('ADD001', 'Jasa Desain · Pembuatan desain produk', 'service', 'pcs', false),
  ('ADD002', 'Additional Layout Fee · Kuantitas di bawah minimum per desain', 'service', 'pcs', false),
  ('ADD003', 'Express Production · Percepatan waktu produksi', 'service', 'pcs', false)
on conflict (sku) do update set name = excluded.name, product_type = excluded.product_type;

reset check_function_bodies;
